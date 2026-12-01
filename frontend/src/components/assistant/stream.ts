/**
 * AI Agent stream client (CONTRACT §3, POST /assistant/chat/stream): an SSE reader over
 * fetch + ReadableStream that hands out every frame — step, status, text, blocks — and resolves
 * with what POST /assistant/chat returns.
 */
import api, { authedFetch } from '@/utils/api';
import type { AssistantBlock, AssistantMessage, AssistantStep, ChatRequest } from '@/services/assistant.service';
import { SseParser } from './thread/sse';

export { SseParser, type SseFrame } from './thread/sse';
export { upsertStep } from './thread/useThread';

/** Thrown by chatStream; `started` = some event already came (don't resend the message). */
export class AgentStreamError extends Error {
  constructor(
    message: string,
    readonly started: boolean,
  ) {
    super(message);
    this.name = 'AgentStreamError';
  }
}

export type ChatStreamHandlers = {
  onStep?: (step: AssistantStep) => void;
  /** "Still on it — …" after 3 s without a step. */
  onStatus?: (text: string) => void;
  /** Reply text (only from a streaming provider, only the final response). */
  onText?: (delta: string) => void;
  /** Cards a tool made, before the reply lands. */
  onBlocks?: (blocks: AssistantBlock[]) => void;
};

/** Routes one parsed frame; returns the final messages on `message`, throws on `error`. */
export function handleFrame(
  event: string,
  data: any,
  h: ChatStreamHandlers,
): { messages: AssistantMessage[] } | null {
  switch (event) {
    case 'step':
      if (data && typeof data.id === 'string') h.onStep?.(data as AssistantStep);
      return null;
    case 'status':
      if (typeof data?.text === 'string') h.onStatus?.(data.text);
      return null;
    case 'text':
      if (typeof data?.delta === 'string' && data.delta) h.onText?.(data.delta);
      return null;
    case 'blocks':
      if (Array.isArray(data?.blocks) && data.blocks.length) h.onBlocks?.(data.blocks as AssistantBlock[]);
      return null;
    case 'message':
      return { messages: Array.isArray(data?.messages) ? data.messages : [] };
    case 'error':
      throw new AgentStreamError(String(data?.message || 'Error'), true);
    default:
      return null;
  }
}

/**
 * One chat turn with live frames. Resolves with what POST /assistant/chat returns.
 * Rejects with AgentStreamError; when `started` is false the caller may fall back to /chat.
 * The second argument may be a plain step callback (older callers).
 */
export async function chatStream(
  body: ChatRequest,
  handlers: ChatStreamHandlers | ((step: AssistantStep) => void),
  signal?: AbortSignal,
): Promise<{ messages: AssistantMessage[] }> {
  const h: ChatStreamHandlers = typeof handlers === 'function' ? { onStep: handlers } : handlers;
  let started = false;
  let res: Response;
  try {
    res = await authedFetch('/assistant/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    throw new AgentStreamError(err instanceof Error ? err.message : String(err), false);
  }
  if (!res.ok || !res.body) throw new AgentStreamError(`HTTP ${res.status}`, false);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
        let data: any;
        try {
          data = JSON.parse(frame.data);
        } catch {
          continue;
        }
        started = true;
        const out = handleFrame(frame.event, data, h);
        if (out) return out;
      }
    }
  } catch (err) {
    if (err instanceof AgentStreamError) throw err;
    throw new AgentStreamError(err instanceof Error ? err.message : String(err), started);
  } finally {
    reader.cancel().catch(() => undefined);
  }
  throw new AgentStreamError('The stream ended early', started);
}

/** Stop: the member's turn in flight ends after its current step and saves what it has. */
export function stopChat(): Promise<{ ok: boolean; stopped: boolean }> {
  return api.post<{ ok: boolean; stopped: boolean }>('/assistant/chat/stop', {});
}
