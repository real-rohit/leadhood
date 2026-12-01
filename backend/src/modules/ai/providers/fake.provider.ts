import type {
  AIGenerateResponse,
  AIMessage,
  AIProviderConfig,
  AITool,
  IAIProvider,
} from './ai-provider.interface.js';
import { inferLanguageFromText } from '../utils/resolve-reply-language.util.js';

/**
 * Deterministic stand-in for a real model (R10 smoke suite, docs/ai-smoke.md).
 *
 * Switched on only by `AI_FAKE_PROVIDER=true` outside production (see `isFakeProviderEnabled`).
 * It never calls the network and never costs anything. Its behaviour is simple on purpose so a
 * run of the reply engine is repeatable:
 *   - a customer price question with `search_products` available → one `search_products` call
 *     first, then a reply that quotes a figure only when the tool result carried one;
 *   - every other turn → a short reply in the customer's script (Hinglish / Hindi / English);
 *   - `generateStructured` → a value built from the JSON schema's defaults / first enum entry;
 *   - `generateEmbedding` → a fixed-length vector derived from the text's hash.
 */
export class FakeProvider implements IAIProvider {
  static readonly MODEL = 'fake-deterministic';

  constructor(private readonly config: AIProviderConfig) {}

  async generateText(
    prompt: string | AIMessage[],
    _systemPrompt?: string,
    tools?: AITool[],
    _forceJson?: boolean,
    toolChoice?: 'auto' | 'none',
  ): Promise<AIGenerateResponse> {
    const messages: AIMessage[] = Array.isArray(prompt)
      ? prompt
      : [{ role: 'user', content: prompt }];
    const plan = planFakeReply(messages, tools, toolChoice);
    const usage = fakeUsage(JSON.stringify(messages), plan.text);
    if (plan.toolCall) {
      return {
        text: '',
        toolCalls: [
          {
            id: `fake_call_${usage.promptTokens}`,
            type: 'function',
            function: {
              name: plan.toolCall.name,
              arguments: JSON.stringify(plan.toolCall.args),
            },
          },
        ],
        usage,
      };
    }
    return { text: plan.text, usage };
  }

  async generateStructured<T>(
    prompt: string,
    schema: Record<string, any>,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const data = defaultFromJsonSchema(schema) as T;
    return { data, usage: fakeUsage(prompt, JSON.stringify(data)) };
  }

  async generateEmbedding(text: string): Promise<number[]> {
    return fakeEmbedding(text, FAKE_EMBEDDING_DIMENSIONS);
  }
}

export const FAKE_EMBEDDING_DIMENSIONS = 3072;

/** `AI_FAKE_PROVIDER=true` and not production: the only way the fake provider is used. */
export function isFakeProviderEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.AI_FAKE_PROVIDER === 'true' && env.NODE_ENV !== 'production';
}

const PRICE_ASK_RE =
  /\b(price|prices|rate|rates|cost|costing|quote|quotation|kitna|kitne|kitni|bhav|daam|dam|kimat|keemat)\b|₹|rs\.?\s*\d|कीमत|दाम|भाव|रेट/i;

/** A figure the tool result carried: `"price": 85`, `₹85`, `Rs 85`, `85/sqft`. */
const TOOL_PRICE_RE =
  /(?:"price[A-Za-z_]*"\s*:\s*"?|₹\s*|rs\.?\s*)(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:\/|per)\s*(?:sq\.?\s*ft|sqft|sft)/i;

export type FakeReplyPlan = {
  text: string;
  toolCall?: { name: string; args: Record<string, unknown> };
};

/** Pure: what the fake model answers for this conversation state. */
export function planFakeReply(
  messages: AIMessage[],
  tools?: AITool[],
  /** Same contract as the real providers: 'none' = this round must answer in text, no tool call. */
  toolChoice?: 'auto' | 'none',
): FakeReplyPlan {
  const lastUserIdx = findLastIndex(messages, (m) => m.role === 'user');
  const customerText =
    lastUserIdx >= 0 ? extractCustomerText(messages[lastUserIdx].content) : '';
  const toolResultsAfterUser = messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === 'tool');
  const language = inferLanguageFromText(customerText) || 'hinglish';
  const asksPrice = PRICE_ASK_RE.test(customerText);
  const canSearch =
    !!tools?.some((t) => t.function?.name === 'search_products') &&
    toolChoice !== 'none';

  if (asksPrice && canSearch && toolResultsAfterUser.length === 0) {
    return {
      text: '',
      toolCall: {
        name: 'search_products',
        args: { query: customerText.slice(0, 80) },
      },
    };
  }

  let price: string | null = null;
  for (const tr of toolResultsAfterUser) {
    if (tr.name && tr.name !== 'search_products') continue;
    const m = TOOL_PRICE_RE.exec(tr.content || '');
    if (m) {
      price = m[1] || m[2];
      break;
    }
  }

  const message = asksPrice
    ? priceReply(language, price)
    : plainReply(language);
  return { text: JSON.stringify({ message, images: [] }) };
}

function priceReply(language: string, price: string | null): string {
  if (price) {
    if (language === 'hindi')
      return `जी, इसका रेट ₹${price} प्रति sqft है। आपको कितना sqft चाहिए?`;
    if (language === 'english')
      return `Sure. The rate is Rs ${price} per sqft. How many sqft do you need?`;
    return `Ji, iska rate ₹${price} per sqft hai. Aapko kitna sqft chahiye?`;
  }
  if (language === 'hindi')
    return 'जी, मैं रेट देख कर बताती हूँ। आपको कौन सा पत्थर चाहिए?';
  if (language === 'english')
    return 'Sure, let me check the rate for you. Which stone are you looking for?';
  return 'Ji, main rate check karke batati hoon. Aapko kaunsa stone chahiye?';
}

function plainReply(language: string): string {
  if (language === 'hindi')
    return 'जी, ज़रूर। आपको कौन सा पत्थर चाहिए और किस शहर में?';
  if (language === 'english')
    return 'Sure. Which stone are you looking for, and for which city?';
  return 'Ji bilkul. Aapko kaunsa stone chahiye aur kis city mein?';
}

/** The reply loop wraps the customer line in [CUSTOMER_MESSAGE] blocks; take the text inside. */
export function extractCustomerText(content: string | null): string {
  if (!content) return '';
  const m = /\[CUSTOMER_MESSAGE\]\s*([\s\S]*?)\s*\[\/CUSTOMER_MESSAGE\]/i.exec(
    content,
  );
  return (m ? m[1] : content).trim();
}

function findLastIndex<T>(arr: T[], pred: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i;
  return -1;
}

function fakeUsage(input: string, output: string): AIGenerateResponse['usage'] {
  const promptTokens = Math.ceil(input.length / 4);
  const completionTokens = Math.ceil(output.length / 4);
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
  };
}

/** Pure: a value that satisfies a JSON schema — defaults, first enum entry, empty containers. */
export function defaultFromJsonSchema(
  schema: Record<string, any> | undefined,
  depth = 0,
): unknown {
  if (!schema || depth > 8) return null;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  const variants = schema.anyOf || schema.oneOf;
  if (Array.isArray(variants) && variants.length)
    return defaultFromJsonSchema(variants[0], depth + 1);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(schema.properties || {})) {
        out[key] = defaultFromJsonSchema(sub as Record<string, any>, depth + 1);
      }
      return out;
    }
    case 'array':
      return [];
    case 'string':
      return '';
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return false;
    case 'null':
      return null;
    default:
      return schema.properties
        ? defaultFromJsonSchema({ ...schema, type: 'object' }, depth)
        : null;
  }
}

/** Pure: same text → same unit vector. */
export function fakeEmbedding(text: string, dimensions: number): number[] {
  const out = new Array<number>(dimensions);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    const v = (h / 0xffffffff) * 2 - 1;
    out[i] = v;
    norm += v * v;
  }
  norm = Math.sqrt(norm) || 1;
  return out.map((v) => v / norm);
}
