import type Anthropic from '@anthropic-ai/sdk';
import type { HuntLlm } from './hunt.agent.js';

/**
 * Gemini as the hunt agent's brain, behind the same interface as Claude: the agent loop sends
 * Messages-API-shaped requests (system, tools, tool_use / tool_result turns, JSON output schema)
 * and gets Messages-API-shaped answers back. Uses the Gemini REST API (generateContent) with the
 * key in the x-goog-api-key header, never in the URL.
 *
 * Gemini 3 returns a thoughtSignature on function-call parts that must be sent back unchanged on
 * the next turn; the original parts ride along on the first content block (__geminiParts) so the
 * next request rebuilds the model turn exactly.
 */

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
/**
 * Tried in order. A model Google retired (404), overloaded (503) or out of the key's quota (429)
 * falls through to the next. Checked live on 2026-11-30 with a free AI Studio key: 2.5 Flash is
 * retired for new keys, the newest Flash models often answer 503 "high demand", Pro is not in the
 * free quota, and 3 Flash preview and the Flash-Lite models answer.
 */
export const GEMINI_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
];
const TIMEOUT_MS = 45_000;
/** The model that answered last, tried first for a while (skips models that keep answering 503). */
let lastGood: { model: string; until: number } | null = null;
const STICKY_MS = 15 * 60_000;

/** Test hook. */
export function resetGeminiModelMemory() {
  lastGood = null;
}

type Msgs = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Block = Record<string, any>;

/** JSON Schema → the OpenAPI subset Gemini accepts (no additionalProperties; enums only on strings). */
export function geminiSchema(s: any): any {
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  if (s.type) out.type = s.type;
  if (s.description) out.description = s.description;
  if (Array.isArray(s.enum) && s.type === 'string') out.enum = s.enum.map(String);
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, geminiSchema(v)]));
  if (Array.isArray(s.required) && s.required.length) out.required = s.required;
  if (s.items) out.items = geminiSchema(s.items);
  return out;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b: any) => (b?.type === 'text' ? b.text : '')).join('');
  return '';
}

/** Messages-API request → Gemini generateContent body. */
export function toGeminiBody(params: Msgs): any {
  const toolNames = new Map<string, string>();
  const contents: any[] = [];
  for (const m of params.messages as any[]) {
    if (typeof m.content === 'string') {
      contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] });
      continue;
    }
    const blocks = (m.content ?? []) as Block[];
    if (m.role === 'assistant') {
      const raw = blocks.find((b) => Array.isArray(b?.__geminiParts))?.__geminiParts;
      for (const b of blocks) if (b.type === 'tool_use') toolNames.set(b.id, b.name);
      if (raw) {
        contents.push({ role: 'model', parts: raw });
        continue;
      }
      const parts: any[] = [];
      for (const b of blocks) {
        if (b.type === 'text' && b.text) parts.push({ text: b.text });
        if (b.type === 'tool_use') parts.push({ functionCall: { name: b.name, args: b.input ?? {} } });
      }
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }
    const parts: any[] = [];
    for (const b of blocks) {
      if (b.type === 'text' && b.text) parts.push({ text: b.text });
      if (b.type === 'tool_result') {
        const raw = textOf(b.content);
        let response: any;
        try {
          response = JSON.parse(raw);
        } catch {
          response = { text: raw };
        }
        if (!response || typeof response !== 'object' || Array.isArray(response)) response = { result: response };
        if (b.is_error) response = { error: true, ...response };
        parts.push({ functionResponse: { name: toolNames.get(b.tool_use_id) ?? 'tool', response } });
      }
    }
    if (parts.length) contents.push({ role: 'user', parts });
  }

  const system = typeof params.system === 'string' ? params.system : textOf(params.system);
  const body: any = { contents, generationConfig: { maxOutputTokens: Math.min(params.max_tokens ?? 8192, 32768) } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const tools = (params.tools ?? []) as any[];
  if (tools.length) {
    body.tools = [
      { functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.input_schema) })) },
    ];
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
  }
  const format = (params as any).output_config?.format;
  if (format?.type === 'json_schema') {
    body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.responseSchema = geminiSchema(format.schema);
  }
  return body;
}

/** Gemini answer → a Messages-API-shaped message (text and tool_use blocks, stop_reason). */
export function fromGemini(data: any, model: string): Anthropic.Beta.Messages.BetaMessage {
  const cand = data?.candidates?.[0];
  const parts: any[] = cand?.content?.parts ?? [];
  const content: Block[] = [];
  let n = 0;
  for (const p of parts) {
    if (p.thought) continue;
    if (typeof p.text === 'string' && p.text.trim()) content.push({ type: 'text', text: p.text, citations: null });
    if (p.functionCall?.name) content.push({ type: 'tool_use', id: `gm_${Date.now().toString(36)}_${n++}`, name: p.functionCall.name, input: p.functionCall.args ?? {} });
  }
  if (!content.length) content.push({ type: 'text', text: '', citations: null });
  // Keep the exact parts (thought signatures included) for the next turn.
  if (parts.length) Object.defineProperty(content[0], '__geminiParts', { value: parts, enumerable: true });
  const reason = String(cand?.finishReason ?? 'STOP');
  const stop_reason =
    content.some((b) => b.type === 'tool_use')
      ? 'tool_use'
      : reason === 'MAX_TOKENS'
        ? 'max_tokens'
        : /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(reason) || data?.promptFeedback?.blockReason
          ? 'refusal'
          : 'end_turn';
  return {
    id: `gemini_${Date.now().toString(36)}`,
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: data?.usageMetadata?.promptTokenCount ?? 0, output_tokens: data?.usageMetadata?.candidatesTokenCount ?? 0 },
  } as unknown as Anthropic.Beta.Messages.BetaMessage;
}

/** Gemini with the GEMINI_API_KEY env var (or GEMINI_MODEL to pin a model). */
export function geminiLlm(fetchFn: typeof fetch = fetch): HuntLlm {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');
  const pinned = (process.env.GEMINI_MODEL || '').trim();
  return {
    create: async (params) => {
      const body = JSON.stringify(toGeminiBody(params));
      let lastError = 'Gemini did not answer';
      const sticky = lastGood && lastGood.until > Date.now() ? lastGood.model : null;
      const models = pinned ? [pinned] : sticky ? [sticky, ...GEMINI_MODELS.filter((m) => m !== sticky)] : GEMINI_MODELS;
      for (const model of models) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          let res: Response;
          try {
            res = await fetchFn(`${BASE}/${model}:generateContent`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
              body,
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
          } catch (err: any) {
            lastError = `Gemini not reachable: ${err?.name || 'error'}`;
            continue;
          }
          if (res.ok) {
            lastGood = { model, until: Date.now() + STICKY_MS };
            return fromGemini(await res.json(), model);
          }
          const text = (await res.text().catch(() => '')).slice(0, 300);
          lastError = `Gemini HTTP ${res.status}: ${text}`;
          // Retired (404), overloaded (503) or out of quota (429): move on to the next model.
          if (res.status === 404 || res.status === 503 || res.status === 429) break;
          if (res.status === 401 || res.status === 403 || res.status === 400) throw new Error(`Gemini api key or request refused (${res.status}): ${text}`);
          if (res.status >= 500) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          throw new Error(lastError);
        }
      }
      throw new Error(lastError);
    },
  };
}
