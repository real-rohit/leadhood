'use client';

/**
 * Companion assist calls (CONTRACT §13). Rule-only intents use the JSON endpoint; reply / objection /
 * coach open `POST /assistant/assist/stream`: the first `blocks` frame carries the rule cards at once,
 * a later `blocks` frame the model line (a `draft` block), then `message`. The model part has a 12 s
 * client timeout; there is no automatic retry (the card shows a Retry chip).
 */
import { authedFetch } from '@/utils/api';
import {
  AssistantService,
  type AssistantBlock,
  type AssistIntent,
  type AssistRequest,
} from '@/services/assistant.service';
import { SseParser } from '../stream';

export const MODEL_INTENTS: ReadonlySet<AssistIntent> = new Set(['reply', 'objection', 'coach']);
export const MODEL_TIMEOUT_MS = 12_000;

export type AssistResult = {
  cards: AssistantBlock[];
  note?: string | null;
  /** The model part did not arrive in time or failed: show Retry. */
  modelFailed?: boolean;
};

export function newClientTurnId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Merge a later frame's blocks into the cards so far (a draft replaces an earlier draft). */
export function mergeBlocks(prev: AssistantBlock[], next: AssistantBlock[]): AssistantBlock[] {
  const out = prev.slice();
  for (const b of next) {
    const i = b.type === 'draft' || b.type === 'coach' ? out.findIndex((x) => x.type === b.type) : -1;
    if (i >= 0) out[i] = b;
    else out.push(b);
  }
  return out;
}


/**
 * Run one assist intent. `onCards` fires with the rule cards first and again when the model line lands.
 * Never throws for a model problem: the rule cards stay and `modelFailed` is set.
 */
export async function runAssist(
  body: AssistRequest,
  onCards: (cards: AssistantBlock[]) => void,
  signal?: AbortSignal,
): Promise<AssistResult> {
  const req: AssistRequest = { ...body, clientTurnId: body.clientTurnId || newClientTurnId() };
  if (!MODEL_INTENTS.has(req.intent)) {
    const res = await AssistantService.assist(req);
    onCards(res.cards || []);
    return { cards: res.cards || [], note: res.note ?? null };
  }

  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort);
  let cards: AssistantBlock[] = [];
  let note: string | null = null;
  let gotRules = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const res = await authedFetch('/assistant/assist/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(req),
      signal: ctrl.signal,
    });
    if (!res.ok || !res.body) {
      // Stream refused: the JSON endpoint still gives the rule cards.
      const json = await AssistantService.assist(req);
      onCards(json.cards || []);
      return { cards: json.cards || [], note: json.note ?? null, modelFailed: Boolean(json.llm) };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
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
        if (frame.event === 'blocks' && Array.isArray(data?.blocks)) {
          cards = gotRules ? mergeBlocks(cards, data.blocks) : data.blocks;
          if (!gotRules) {
            gotRules = true;
            // The model part gets 12 s from the moment the rule cards arrived.
            timer = setTimeout(() => ctrl.abort(), MODEL_TIMEOUT_MS);
          }
          onCards(cards);
        } else if (frame.event === 'message') {
          const msg = Array.isArray(data?.messages) ? data.messages[0] : null;
          note = msg?.meta?.note ?? null;
          reader.cancel().catch(() => undefined);
          return { cards, note, modelFailed: !cards.some((c) => c.type === 'draft' || c.type === 'coach') && Boolean(note) };
        } else if (frame.event === 'error') {
          return { cards, note: String(data?.message || ''), modelFailed: true };
        }
      }
    }
    return { cards, note, modelFailed: true };
  } catch (err) {
    if (signal?.aborted) throw err;
    if (!gotRules) {
      const json = await AssistantService.assist(req);
      onCards(json.cards || []);
      return { cards: json.cards || [], note: json.note ?? null, modelFailed: Boolean(json.llm) };
    }
    return { cards, note, modelFailed: true };
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
