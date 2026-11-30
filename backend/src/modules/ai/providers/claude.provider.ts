import {
  IAIProvider,
  AIProviderConfig,
  AIGenerateResponse,
  AIMessage,
  AIStreamHandlers,
  AITool,
  AIToolCall,
} from './ai-provider.interface.js';
import { abortSignalContext } from '../services/abort-context.js';
import { AiEmptyResponseError } from '../errors/ai-empty-response.error.js';
import { formatGeminiSystemNote } from './gemini.provider.js';
import {
  splitCacheablePrompt,
  stripCacheBreak,
} from '../utils/prompt-cache-split.util.js';

const API_URL = 'https://api.anthropic.com/v1/messages';

/**
 * JSON body with lone UTF-16 surrogates replaced by U+FFFD. A text cut mid-emoji (e.g. a chat message
 * sliced to N chars) leaves half a surrogate pair; JSON.stringify writes it as "\\ud83d" and the API
 * rejects the whole request ("unexpected end of hex escape", 2026-11-04 vendor check).
 */
export function wellFormedJson(body: unknown): string {
  return JSON.stringify(body, (_k, v) =>
    typeof v === 'string' ? v.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD') : v,
  );
}
const MAX_TOKENS = 16000;

/** Appended to the system prompt when the caller wants JSON back (forceJson). */
export const CLAUDE_JSON_INSTRUCTION =
  'Reply with one valid JSON object only. No markdown fences, no text before or after it.';

/**
 * Claude Messages API (owner request 2026-11-02: text work on Claude Haiku 5.5, photos / audio /
 * embeddings stay on Gemini). Sends the same turns GeminiProvider sends — CRM system notes and
 * customer messages wrapped the same way, tool calls and their results paired by id — so a
 * prompt tuned on Gemini reads the same here. The static part of a cache-split system prompt
 * (§10ai) is marked for Claude's prompt cache.
 */
export class ClaudeProvider implements IAIProvider {
  constructor(private readonly config: AIProviderConfig) {}

  async generateText(
    prompt: string | AIMessage[],
    systemPrompt?: string,
    tools?: AITool[],
    forceJson?: boolean,
    toolChoice?: 'auto' | 'none',
  ): Promise<AIGenerateResponse> {
    const body = this.textBody(prompt, systemPrompt, tools, forceJson, toolChoice);
    const data = await this.send(body);
    const { text, toolCalls } = readClaudeContent(data.content);
    return {
      text: forceJson && !toolCalls.length ? extractJsonText(text) : text,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: readClaudeUsage(data.usage, data.stop_reason),
    };
  }

  /**
   * generateText with `stream: true`: reply text goes to `handlers.onText` while Claude writes it.
   * Retries happen only before the first byte (same rules as send()); a broken stream throws.
   */
  async generateTextStream(
    prompt: string | AIMessage[],
    systemPrompt: string | undefined,
    tools: AITool[] | undefined,
    handlers: AIStreamHandlers,
  ): Promise<AIGenerateResponse & { stopReason?: string | null }> {
    const body = { ...this.textBody(prompt, systemPrompt, tools, false), stream: true };
    const response = await this.request(body);
    if (!response.body) throw new Error('Claude Error: empty stream');
    const acc = new ClaudeStreamAccumulator();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const onText = (delta: string) => {
      try {
        handlers.onText?.(delta);
      } catch {
        /* listener gone */
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
        let cut = buffer.indexOf('\n\n');
        while (cut >= 0) {
          const frame = parseSseFrame(buffer.slice(0, cut));
          buffer = buffer.slice(cut + 2);
          if (frame) {
            const delta = acc.push(frame.event, frame.data);
            if (delta) onText(delta);
          }
          cut = buffer.indexOf('\n\n');
        }
      }
    } finally {
      reader.cancel().catch(() => undefined);
    }
    const out = acc.result();
    if (out.stopReason === 'refusal') {
      throw Object.assign(new Error('Claude Error: refusal'), { usage: readClaudeUsage(out.usage, out.stopReason) });
    }
    const { text, toolCalls } = readClaudeContent(out.content);
    return {
      text,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: readClaudeUsage(out.usage, out.stopReason),
      stopReason: out.stopReason,
    };
  }

  private textBody(
    prompt: string | AIMessage[],
    systemPrompt: string | undefined,
    tools: AITool[] | undefined,
    forceJson: boolean | undefined,
    toolChoice?: 'auto' | 'none',
  ): Record<string, any> {
    const body: Record<string, any> = {
      model: this.config.model,
      max_tokens: MAX_TOKENS,
      messages: buildClaudeMessages(prompt),
    };
    // Caches the conversation so far for the next tool-loop round. Only on chats / tool loops:
    // a one-off check would pay the 1.25x cache write and never read it back.
    if (tools?.length || Array.isArray(prompt)) body.cache_control = { type: 'ephemeral' };
    if (this.config.effort) body.output_config = { effort: this.config.effort };
    // R1: the text-only round keeps the same tools and the same static system block (the cached
    // prefix is tools → system); only tool_choice and the JSON block AFTER the cache break change.
    const textOnly = !tools?.length || toolChoice === 'none';
    const system = buildClaudeSystem(systemPrompt || this.config.systemPrompt, forceJson && textOnly);
    if (system) body.system = system;
    if (tools?.length) {
      body.tools = tools.map(toClaudeTool);
      if (toolChoice === 'none') body.tool_choice = { type: 'none' };
    }
    return body;
  }

  async generateStructured<T>(
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const system = buildClaudeSystem(systemPrompt || this.config.systemPrompt, false);
    const body: Record<string, any> = {
      model: this.config.model,
      max_tokens: MAX_TOKENS,
      messages: [{ role: 'user', content: prompt }],
      output_config: {
        format: { type: 'json_schema', schema: closeObjectSchemas(schema) },
        ...(this.config.effort ? { effort: this.config.effort } : {}),
      },
    };
    if (system) body.system = system;

    let data: any;
    try {
      data = await this.send(body);
    } catch (err: any) {
      // A schema the structured-output check rejects: ask for the JSON in words instead.
      if (!String(err?.message || '').includes('400')) throw err;
      delete body.output_config;
      body.system = buildClaudeSystem(
        `${stripCacheBreak(systemPrompt || this.config.systemPrompt || '')}\n\nJSON schema to follow:\n${JSON.stringify(schema)}`,
        true,
      );
      data = await this.send(body);
    }
    const { text } = readClaudeContent(data.content);
    const json = extractJsonText(text);
    const billed = readClaudeUsage(data.usage, data.stop_reason);
    if (!json?.trim()) {
      throw new AiEmptyResponseError(
        'Claude returned no structured output',
        { reason: 'empty', stopReason: data.stop_reason },
        billed,
      );
    }
    let parsed: T;
    try {
      parsed = JSON.parse(json) as T;
    } catch {
      throw new AiEmptyResponseError(
        'Claude structured output is not JSON',
        { reason: 'not_json', sample: json.slice(0, 200) },
        billed,
      );
    }
    return {
      data: parsed,
      usage: readClaudeUsage(data.usage, data.stop_reason),
    };
  }

  /**
   * Structured output with pictures (key frames, contact sheets) in the same user turn. Claude
   * takes images only, never video or audio (Video Studio: Gemini watches, Claude decides).
   */
  async generateStructuredWithImages<T>(
    prompt: string,
    images: Array<{ mimeType: string; base64: string }>,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const system = buildClaudeSystem(
      `${stripCacheBreak(systemPrompt || this.config.systemPrompt || '')}\n\nJSON schema to follow:\n${JSON.stringify(schema)}`,
      true,
    );
    const content: any[] = images.slice(0, 20).map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
    }));
    content.push({ type: 'text', text: prompt });
    const body: Record<string, any> = {
      model: this.config.model,
      max_tokens: MAX_TOKENS,
      messages: [{ role: 'user', content }],
      ...(this.config.effort ? { output_config: { effort: this.config.effort } } : {}),
    };
    if (system) body.system = system;
    const data = await this.send(body);
    const { text } = readClaudeContent(data.content);
    const json = extractJsonText(text);
    const billed = readClaudeUsage(data.usage, data.stop_reason);
    if (!json?.trim()) {
      throw new AiEmptyResponseError(
        'Claude returned no structured output',
        { reason: 'empty', stopReason: data.stop_reason },
        billed,
      );
    }
    try {
      return { data: JSON.parse(json) as T, usage: billed };
    } catch {
      throw new AiEmptyResponseError(
        'Claude structured output is not JSON',
        { reason: 'not_json', sample: json.slice(0, 200) },
        billed,
      );
    }
  }

  async generateEmbedding(): Promise<number[]> {
    throw new Error('ClaudeProvider does not support embeddings generation.');
  }

  /**
   * Chat brain v3 (P4): one Messages call with a body the caller built itself (strict tools,
   * output_config, cache blocks, thinking blocks passed back). Same HTTP retries as every call.
   * Returns the response JSON whole and does NOT throw on stop_reason "refusal": the caller reads
   * stop_reason before it reads content.
   */
  async sendMessages(body: Record<string, any>): Promise<any> {
    const response = await this.request({
      ...body,
      model: body.model || this.config.model,
    });
    return response.json();
  }

  /** One API call, retried on rate limits and overloads (429 / 529 / 5xx). */
  private async send(body: Record<string, any>): Promise<any> {
    const response = await this.request(body);
    const data = await response.json();
    if (data.stop_reason === 'refusal') {
      // Lets the caller's fallback provider answer instead. The refused call is still billed: its
      // usage goes with the error so the cost is logged.
      throw Object.assign(new Error(`Claude Error: refusal (${data.stop_details?.category ?? 'no category'})`), {
        usage: readClaudeUsage(data.usage, data.stop_reason),
      });
    }
    return data;
  }

  /** The HTTP call with retries; resolves with an ok response (body unread). */
  private async request(body: Record<string, any>): Promise<Response> {
    const abortSignal = abortSignalContext.getStore();
    const signals = [AbortSignal.timeout(180000)];
    if (abortSignal) signals.push(abortSignal);
    const combinedSignal = AbortSignal.any(signals);

    const maxRetries = 4;
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: wellFormedJson(body),
        signal: combinedSignal,
      });
      if (response.ok) return response;
      const errText = await response.text();
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxRetries || combinedSignal.aborted) {
        throw new Error(`Claude Error ${response.status}: ${errText.slice(0, 500)}`);
      }
      const retryAfter = Number(response.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 20000)
        : 500 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

/** System blocks: a cache-split prompt's static part carries the cache breakpoint. */
export function buildClaudeSystem(
  systemPrompt: string | undefined,
  wantJson: boolean | undefined,
): Array<Record<string, any>> | undefined {
  const blocks: Array<Record<string, any>> = [];
  const split = splitCacheablePrompt(systemPrompt);
  if (split) {
    if (split.staticPart.trim()) {
      blocks.push({ type: 'text', text: split.staticPart, cache_control: { type: 'ephemeral' } });
    }
    if (split.dynamicPart.trim()) blocks.push({ type: 'text', text: split.dynamicPart });
  } else if (systemPrompt?.trim()) {
    blocks.push({ type: 'text', text: systemPrompt });
  }
  if (wantJson) blocks.push({ type: 'text', text: CLAUDE_JSON_INSTRUCTION });
  return blocks.length ? blocks : undefined;
}

/**
 * CRM turns → Claude messages. Same wrapping as GeminiProvider: each distinct system note once,
 * as a [SYSTEM_ALERT] user turn; customer text as [CUSTOMER_MESSAGE] unless `raw`. A tool call
 * without its result (or a result without its call) becomes plain text, because Claude rejects
 * unpaired tool blocks.
 */
export function buildClaudeMessages(prompt: string | AIMessage[]): Array<Record<string, any>> {
  if (!Array.isArray(prompt)) return [{ role: 'user', content: prompt }];

  const seenSystemNotes = new Set<string>();
  let lastUserIndex = -1;
  prompt.forEach((m, i) => {
    if (m.role === 'user' && m.content) lastUserIndex = i;
  });
  let lastCustomerMessage: string | null = null;

  const turns: Array<{ role: 'user' | 'assistant'; content: any[] }> = [];
  const push = (role: 'user' | 'assistant', blocks: any[]) => {
    if (!blocks.length) return;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else turns.push({ role, content: [...blocks] });
  };

  for (const [index, m] of prompt.entries()) {
    if (m.role === 'user' || m.role === 'system') {
      if (!m.content) continue;
      let text = m.content;
      if (m.role === 'system') {
        if (seenSystemNotes.has(m.content)) continue;
        seenSystemNotes.add(m.content);
        text = formatGeminiSystemNote(m.content, index < lastUserIndex, lastCustomerMessage);
      } else {
        lastCustomerMessage = m.content;
        text = (m as any).raw ? m.content : `[CUSTOMER_MESSAGE]\n"${m.content}"`;
      }
      push('user', [{ type: 'text', text }]);
    } else if (m.role === 'assistant') {
      const blocks: any[] = [];
      // Thinking blocks are NOT sent back. Claude binds each one to the exact request prefix; the
      // reply loop changes that prefix between rounds (forced tools-free retry, system notes, a
      // fallback model's turns), and any mismatch is a 400 "bound to a different conversation"
      // (prod 2026-11-03: 115 failed turns, whole-turn retries, customers left without a reply).
      // Omitting them is allowed and only costs the model its earlier private reasoning.
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const tc of m.tool_calls || []) {
        blocks.push({
          type: 'tool_use',
          id: claudeToolId(tc.id),
          name: tc.function.name,
          input: parseArgs(tc.function.arguments),
        });
      }
      push('assistant', blocks);
    } else if (m.role === 'tool') {
      if (m.tool_call_id) {
        push('user', [
          { type: 'tool_result', tool_use_id: claudeToolId(m.tool_call_id), content: m.content || '' },
        ]);
      } else {
        push('user', [{ type: 'text', text: `[TOOL RESULT ${m.name || 'tool'}]\n${m.content || ''}` }]);
      }
    }
  }

  return pairToolBlocks(turns);
}

/** Keeps only tool_use / tool_result blocks that have their partner in the next turn. */
function pairToolBlocks(
  turns: Array<{ role: 'user' | 'assistant'; content: any[] }>,
): Array<Record<string, any>> {
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn.role === 'assistant') {
      const next = turns[i + 1];
      const answered = new Set(
        next?.role === 'user'
          ? next.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id)
          : [],
      );
      turn.content = turn.content.map((b) =>
        b.type === 'tool_use' && !answered.has(b.id)
          ? { type: 'text', text: `[Called tool ${b.name} with ${JSON.stringify(b.input)}]` }
          : b,
      );
      // Thinking blocks are only valid in front of a tool call.
      if (!turn.content.some((b) => b.type === 'tool_use')) {
        turn.content = turn.content.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
      }
    } else {
      const prev = turns[i - 1];
      const asked = new Set(
        prev?.role === 'assistant'
          ? prev.content.filter((b) => b.type === 'tool_use').map((b) => b.id)
          : [],
      );
      turn.content = turn.content.map((b) =>
        b.type === 'tool_result' && !asked.has(b.tool_use_id)
          ? { type: 'text', text: `[TOOL RESULT]\n${typeof b.content === 'string' ? b.content : JSON.stringify(b.content)}` }
          : b,
      );
      // Tool results must come first in their turn.
      turn.content.sort(
        (a, b) => Number(b.type === 'tool_result') - Number(a.type === 'tool_result'),
      );
    }
  }
  const out = turns.filter((t) => t.content.length > 0);
  if (out[0]?.role === 'assistant') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: '[Conversation so far]' }] });
  }
  if (!out.length) out.push({ role: 'user', content: [{ type: 'text', text: '(no message)' }] });
  return out;
}

export function toClaudeTool(t: AITool): Record<string, any> {
  const params = t.function.parameters;
  return {
    name: t.function.name,
    description: t.function.description || '',
    input_schema:
      params && typeof params === 'object' && Object.keys(params).length
        ? { type: 'object', ...params }
        : { type: 'object', properties: {} },
  };
}

/** Text and tool calls from a response; thinking blocks ride on the first call for the next round. */
export function readClaudeContent(content: any[] | undefined): {
  text: string;
  toolCalls: AIToolCall[];
} {
  const blocks = Array.isArray(content) ? content : [];
  const text = blocks
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
  const toolCalls: AIToolCall[] = blocks
    .filter((b) => b.type === 'tool_use')
    .map((b) => ({
      id: b.id,
      type: 'function' as const,
      function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
    }));
  const thinking = blocks.filter((b) => b.type === 'thinking' || b.type === 'redacted_thinking');
  if (toolCalls.length && thinking.length) {
    toolCalls[0].providerMetadata = { claudeThinking: thinking };
  }
  return { text, toolCalls };
}

/** promptTokens counts every input token (uncached + cache reads + cache writes), as for Gemini. */
export function readClaudeUsage(u: any, stopReason?: unknown): AIGenerateResponse['usage'] {
  const input = u?.input_tokens || 0;
  const read = u?.cache_read_input_tokens || 0;
  const created = u?.cache_creation_input_tokens || 0;
  const output = u?.output_tokens || 0;
  return {
    promptTokens: input + read + created,
    completionTokens: output,
    totalTokens: input + read + created + output,
    cachedTokens: read,
    ...(created ? { cacheCreatedTokens: created } : {}),
    ...(typeof stopReason === 'string' && stopReason ? { finishReason: stopReason } : {}),
  };
}

/** The JSON object inside a reply (drops ``` fences or a sentence around it). */
export function extractJsonText(text: string): string {
  const t = (text || '').trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : t).trim();
  if (body.startsWith('{') || body.startsWith('[')) return body;
  const start = body.search(/[{[]/);
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

/**
 * Gemini-style schema → standard JSON Schema for Claude structured outputs: `nullable: true`
 * becomes a "null" type, and objects with listed properties get `additionalProperties: false`.
 * A free-form object (no properties) stays open, or it could only ever be `{}`.
 */
export function closeObjectSchemas(schema: any): any {
  if (Array.isArray(schema)) return schema.map(closeObjectSchemas);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'nullable') continue;
    out[k] = k === 'properties' && v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, closeObjectSchemas(pv)]))
      : closeObjectSchemas(v);
  }
  if (schema.nullable === true && typeof out.type === 'string') out.type = [out.type, 'null'];
  if (schema.nullable === true && Array.isArray(out.enum) && !out.enum.includes(null)) {
    out.enum = [...out.enum, null];
  }
  const isObject = out.type === 'object' || (Array.isArray(out.type) && out.type.includes('object'));
  const hasProps = out.properties && typeof out.properties === 'object' && Object.keys(out.properties).length > 0;
  if (isObject && hasProps && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

/** Claude tool ids allow only letters, digits, _ and -. */
function claudeToolId(id: string | undefined): string {
  const clean = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return clean || `call_${Math.random().toString(36).slice(2, 11)}`;
}

function parseArgs(args: string | undefined): Record<string, any> {
  try {
    const v = JSON.parse(args || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v };
  } catch {
    return { raw: args };
  }
}

/** One SSE frame of the Messages stream (`event:` + `data:` lines); null for comments. */
function parseSseFrame(raw: string): { event: string; data: string } | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

/**
 * Rebuilds a Messages response from its stream events (message_start, content_block_start /
 * _delta / _stop, message_delta, message_stop, error). `push` returns the text delta, if any.
 */
export class ClaudeStreamAccumulator {
  private readonly blocks: Array<Record<string, any>> = [];
  private readonly partialJson = new Map<number, string>();
  private usage: Record<string, any> = {};
  private stopReason: string | null = null;

  push(event: string, rawData: string): string | null {
    let data: any;
    try {
      data = JSON.parse(rawData);
    } catch {
      return null;
    }
    const type = data?.type || event;
    switch (type) {
      case 'message_start':
        this.usage = { ...(data.message?.usage || {}) };
        return null;
      case 'content_block_start': {
        const block = { ...(data.content_block || {}) };
        if (block.type === 'text') block.text = block.text || '';
        if (block.type === 'tool_use') this.partialJson.set(data.index, '');
        this.blocks[data.index] = block;
        return block.type === 'text' && block.text ? block.text : null;
      }
      case 'content_block_delta': {
        const block = this.blocks[data.index];
        const d = data.delta || {};
        if (!block) return null;
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          block.text = (block.text || '') + d.text;
          return d.text || null;
        }
        if (d.type === 'input_json_delta') {
          this.partialJson.set(data.index, (this.partialJson.get(data.index) || '') + (d.partial_json || ''));
        } else if (d.type === 'thinking_delta') {
          block.thinking = (block.thinking || '') + (d.thinking || '');
        } else if (d.type === 'signature_delta') {
          block.signature = d.signature;
        }
        return null;
      }
      case 'content_block_stop': {
        const block = this.blocks[data.index];
        if (block?.type === 'tool_use') {
          const json = this.partialJson.get(data.index) || '';
          try {
            block.input = json.trim() ? JSON.parse(json) : {};
          } catch {
            block.input = {};
          }
        }
        return null;
      }
      case 'message_delta':
        if (data.delta?.stop_reason) this.stopReason = data.delta.stop_reason;
        if (data.usage) this.usage = { ...this.usage, ...data.usage };
        return null;
      case 'error':
        throw new Error(`Claude Error: ${data.error?.type || 'stream'} ${String(data.error?.message || '').slice(0, 300)}`);
      default:
        return null;
    }
  }

  result(): { content: Array<Record<string, any>>; usage: Record<string, any>; stopReason: string | null } {
    return { content: this.blocks.filter(Boolean), usage: this.usage, stopReason: this.stopReason };
  }
}
