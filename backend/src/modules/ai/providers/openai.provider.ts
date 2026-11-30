import {
  IAIProvider,
  AIGenerateResponse,
  AIMessage,
  AITool,
  AIProviderConfig,
} from './ai-provider.interface.js';
import { abortSignalContext } from '../services/abort-context.js';
import { AiEmptyResponseError } from '../errors/ai-empty-response.error.js';

/**
 * Billed tokens of a chat/completions answer. prompt_tokens includes the cached part
 * (prompt_tokens_details.cached_tokens, billed cheaper); completion_tokens includes reasoning
 * tokens. OpenRouter adds usage.cost (USD), the real price of the call.
 */
export function readOpenAiUsage(data: any): AIGenerateResponse['usage'] {
  const u = data?.usage || {};
  const prompt = Number(u.prompt_tokens) || 0;
  const completion = Number(u.completion_tokens) || 0;
  const cached = Number(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens) || 0;
  const cost = Number(u.cost);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: Number(u.total_tokens) || prompt + completion,
    ...(cached ? { cachedTokens: cached } : {}),
    ...(typeof u.cost === 'number' && Number.isFinite(cost) && cost >= 0 ? { costUsd: cost } : {}),
    ...(data?.choices?.[0]?.finish_reason ? { finishReason: String(data.choices[0].finish_reason) } : {}),
  };
}

export class OpenAIProvider implements IAIProvider {
  constructor(private readonly config: AIProviderConfig) {}

  async generateText(
    prompt: string | AIMessage[],
    systemPrompt?: string,
    tools?: AITool[],
    forceJson?: boolean,
    toolChoice?: any,
  ): Promise<AIGenerateResponse> {
    let messages: AIMessage[] = [];
    if (systemPrompt || this.config.systemPrompt) {
      messages.push({
        role: 'system',
        content: systemPrompt || this.config.systemPrompt || '',
      });
    }

    if (Array.isArray(prompt)) {
      // `raw` is our own flag (AI Agent turns), not an OpenAI message field.
      messages = messages.concat(prompt.map(({ raw: _raw, ...m }) => m));
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    const body: any = {
      model: this.config.model,
      messages,
      temperature: 0.1,
    };
    if (tools && tools.length > 0) {
      body.tools = tools;
    }
    const baseUrl = this.config.baseUrl || 'https://api.openai.com/v1';
    const isGroq = baseUrl.includes('groq');

    if (forceJson) {
      if (isGroq && tools && tools.length > 0) {
        // Groq does not support json_object combined with tools.
        // We rely entirely on a strict system prompt override.
        if (messages.length > 0) {
          messages[0].content +=
            '\n\nCRITICAL: You MUST output ONLY raw valid JSON. Do not include markdown blocks like ```json or any conversational text. Just the raw JSON object.';
        }
      } else {
        body.response_format = { type: 'json_object' };
      }
    }

    const abortSignal = abortSignalContext.getStore();
    const signals = [AbortSignal.timeout(180000)];
    if (abortSignal) signals.push(abortSignal);
    const combinedSignal = AbortSignal.any(signals);

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`OpenAI Error: ${errText}`);
    }

    const data: any = await response.json();
    const msg = data.choices[0].message;

    return {
      text: msg.content || '',
      toolCalls: msg.tool_calls,
      usage: readOpenAiUsage(data),
    };
  }

  async generateStructured<T>(
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const messages = [];
    const sysPrompt = systemPrompt || this.config.systemPrompt;
    if (sysPrompt) {
      messages.push({
        role: 'system',
        content: sysPrompt,
      });
    }
    messages.push({ role: 'user', content: prompt });

    const baseUrl = this.config.baseUrl || 'https://api.openai.com/v1';
    const isGroq = baseUrl.includes('groq');

    if (isGroq) {
      messages.unshift({
        role: 'system',
        content: `You MUST return ONLY raw valid JSON that satisfies this schema: ${JSON.stringify(schema)}. Do not include markdown blocks or any other text.`,
      });
    }

    const requestBody: any = {
      model: this.config.model,
      messages,
    };

    if (isGroq) {
      requestBody.response_format = { type: 'json_object' };
    } else {
      requestBody.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'structured_output',
          schema: schema,
          strict: false,
        },
      };
    }

    const abortSignal = abortSignalContext.getStore();
    const signals = [AbortSignal.timeout(180000)];
    if (abortSignal) signals.push(abortSignal);
    const combinedSignal = AbortSignal.any(signals);

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`OpenAI Error: ${err}`);
    }

    const data = await response.json();
    const usage = readOpenAiUsage(data);
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new AiEmptyResponseError(
        `OpenAI returned no structured output (finish_reason=${data.choices?.[0]?.finish_reason ?? 'none'})`,
        { reason: 'empty', finishReason: data.choices?.[0]?.finish_reason },
        usage,
      );
    }
    let parsed: T;
    try {
      parsed = JSON.parse(content) as T;
    } catch {
      throw new AiEmptyResponseError(
        'OpenAI structured output is not JSON',
        { reason: 'not_json', sample: content.slice(0, 200) },
        usage,
      );
    }

    return { data: parsed, usage };
  }

  async generateEmbedding(text: string, model?: string): Promise<number[]> {
    const baseUrl = this.config.baseUrl || 'https://api.openai.com/v1';
    const isGroq = baseUrl.includes('groq');
    const embedModel =
      model || (isGroq ? 'nomic-embed-text-v1.5' : 'text-embedding-3-large');
    const response = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        input: text,
        model: embedModel,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`OpenAI Embedding Error: ${err}`);
    }

    const data = await response.json();
    const embedding = data.data?.[0]?.embedding;
    if (!embedding || !Array.isArray(embedding)) {
      throw new Error(
        `Failed to generate OpenAI embedding: ${JSON.stringify(data)}`,
      );
    }
    return embedding;
  }
}
