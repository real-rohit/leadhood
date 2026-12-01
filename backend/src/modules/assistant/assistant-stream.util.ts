/**
 * Live thinking steps for the AI Agent (CONTRACT §3, POST /assistant/chat/stream):
 * the SSE wire format and the human label + detail of each step. Pure — no Nest, no I/O.
 */
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { MESSAGES } from '../task-engine/i18n/messages.js';
import type { AssistantBlock, AssistantLanguage, AssistantStep, AssistantStreamFrame } from './assistant.types.js';

/** One SSE frame. `data` is JSON on one line (JSON.stringify never emits raw newlines). */
export function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`;
}

/** SSE comment: keeps proxies from closing an idle stream; clients ignore it. */
export function sseComment(text = 'ping'): string {
  return `: ${text.replace(/[\r\n]+/g, ' ')}\n\n`;
}

/** The LLM rounds are shown as steps too ("Thinking…", then "Putting it together…"). */
export const THINK_TOOL = 'think';

function hasKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(MESSAGES, key);
}

/** "Searching leads…" — per tool, in the member's language; unknown tools say "Working on it…". */
export function stepLabel(lang: AssistantLanguage, tool: string, round = 0): string {
  if (tool === THINK_TOOL) return tr(lang, round === 0 ? 'assistant.step.thinking' : 'assistant.step.composing');
  const key = `assistant.step.${tool}`;
  return tr(lang, hasKey(key) ? key : 'assistant.step.working');
}

const LIST_KEYS = ['leads', 'items', 'results', 'products', 'tools', 'forms', 'tasks', 'rows', 'data', 'matches', 'conversations', 'members'];

/** How many things a tool result holds, when it is clearly a list (null otherwise). */
export function resultCount(result: unknown): number | null {
  if (Array.isArray(result)) return result.length;
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  for (const k of ['total', 'count']) {
    if (typeof r[k] === 'number' && Number.isFinite(r[k])) return r[k] as number;
  }
  for (const k of LIST_KEYS) {
    if (Array.isArray(r[k])) return (r[k] as unknown[]).length;
  }
  return null;
}

/** Short line under a finished step: "2 found", "Waiting for your OK" — or nothing. */
export function stepDetail(lang: AssistantLanguage, result: unknown): string | undefined {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const r = result as Record<string, unknown>;
    if (r.held === true) return tr(lang, 'assistant.step.held');
    if (r.empty === true) return tr(lang, 'assistant.step.found', { n: 0 });
  }
  const n = resultCount(result);
  return n === null ? undefined : tr(lang, 'assistant.step.found', { n });
}

/** A tool result that is an error object (the loop turns throws into `{error}`). */
export function isFailedResult(result: unknown): boolean {
  return !!result && typeof result === 'object' && !Array.isArray(result) && typeof (result as any).error === 'string';
}

/** The tool a step is about: run_tool shows the inner tool's name. */
export function stepTool(name: string, args: Record<string, unknown>): string {
  if (name !== 'run_tool') return name;
  const inner = typeof args?.name === 'string' ? args.name.trim() : '';
  return inner || name;
}

export type StepSink = (step: AssistantStep) => void;

/* ---------- `[used: M2,M5]` memory marker (addendum B1) ---------- */

const USED_MARKER = /\s*\[used:([^\]]*)\]/gi;

/**
 * Removes the model's `[used: …]` marker(s) and returns the memory keys it named ("M2", "M5").
 * The hub maps keys → item ids with the per-turn map and ignores keys not in it. Runs before
 * tidyReply (which would turn the bracket into a tap chip).
 */
export function takeUsedKeys(text: string): { text: string; keys: string[] } {
  const keys: string[] = [];
  const clean = String(text ?? '')
    .replace(USED_MARKER, (_m, body: string) => {
      for (const k of body.split(/[,\s]+/)) {
        const key = k.trim().toUpperCase();
        if (/^M\d{1,3}$/.test(key) && !keys.includes(key)) keys.push(key);
      }
      return '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return { text: clean, keys };
}

/**
 * SSE text buffer flush: what may go to the client now, and what to hold back because it could
 * be the start of a `[used: …]` marker still being written. Complete markers are stripped.
 */
export function splitForFlush(buffer: string): { flush: string; keep: string } {
  const stripped = String(buffer ?? '').replace(USED_MARKER, '');
  const open = stripped.lastIndexOf('[');
  if (open >= 0 && !stripped.slice(open).includes(']')) {
    const tail = stripped.slice(open).toLowerCase();
    if ('[used:'.startsWith(tail.slice(0, 6)) || tail.startsWith('[used:')) {
      // Also keep the space before a possible marker, so a stripped marker leaves no trailing gap.
      const cut = open > 0 && /\s/.test(stripped[open - 1]) ? open - 1 : open;
      return { flush: stripped.slice(0, cut), keep: stripped.slice(cut) };
    }
  }
  return { flush: stripped, keep: '' };
}

// ---- Stream frames (spec §3.8, CONTRACT §3 additions) ------------------------------------

/** A `status` sentence goes out after this long without a new step. */
export const STATUS_AFTER_MS = 3_000;
/** Most steps kept on a saved reply (the thread shows them collapsed). */
export const MAX_SAVED_STEPS = 24;

export type FrameSink = (frame: AssistantStreamFrame) => void;

/** One typed frame on the wire. */
export function frameToSse(frame: AssistantStreamFrame): string {
  return sseEvent(frame.event, frame.data);
}

/**
 * Text of ONE model response. A response that ends in tool_use was the model reasoning before a
 * tool round: its text is dropped. Only a response that ends without tool_use is flushed.
 */
export class ResponseTextBuffer {
  private parts: string[] = [];

  push(delta: string | null | undefined): void {
    if (delta) this.parts.push(delta);
  }

  /** End of the response: the deltas to send (none when it ended in tool_use). Resets. */
  end(endedInToolUse: boolean): string[] {
    const out = endedInToolUse ? [] : this.parts;
    this.parts = [];
    return out;
  }
}

type Timer = ReturnType<typeof setTimeout>;

export type TurnStreamOptions = {
  lang: AssistantLanguage;
  statusAfterMs?: number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
  now?: () => number;
};

/**
 * Frames of one chat turn. Collects the steps (saved on the reply), sends `blocks` as soon as a
 * tool makes them (never gated on the text), `text` only from a finished final response, and a
 * `status` line after 3 s without a step. A missing or broken sink never breaks the turn.
 */
export class TurnStream {
  private readonly list: AssistantStep[] = [];
  private readonly text = new ResponseTextBuffer();
  private flushed = '';
  private timer: Timer | null = null;
  private closed = false;
  readonly startedAt: number;
  private readonly setTimer: (fn: () => void, ms: number) => Timer;
  private readonly clearTimer: (t: Timer) => void;
  private readonly now: () => number;

  constructor(
    private readonly sink: FrameSink | undefined,
    private readonly opts: TurnStreamOptions,
  ) {
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t));
    this.now = opts.now ?? (() => Date.now());
    this.startedAt = this.now();
  }

  private emit(frame: AssistantStreamFrame): void {
    if (!this.sink || this.closed) return;
    try {
      this.sink(frame);
    } catch {
      /* listener gone (closed socket) */
    }
  }

  private arm(): void {
    if (!this.sink || this.closed) return;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      const running = [...this.list].reverse().find((s) => s.status === 'running');
      this.emit({ event: 'status', data: { text: statusLine(this.opts.lang, running?.label) } });
    }, this.opts.statusAfterMs ?? STATUS_AFTER_MS);
  }

  /** New or updated step (same id = same step). */
  step(s: AssistantStep): void {
    const i = this.list.findIndex((x) => x.id === s.id);
    if (i < 0) this.list.push({ ...s });
    else this.list[i] = { ...this.list[i], ...s };
    this.emit({ event: 'step', data: s });
    this.arm();
  }

  /** Cards a tool just made: on screen before the reply text. */
  blocks(blocks: AssistantBlock[]): void {
    const shown = blocks.filter((b) => b && b.type !== 'steps');
    if (shown.length) this.emit({ event: 'blocks', data: { blocks: shown } });
  }

  /** A streaming provider's text delta (buffered until the response ends). */
  textDelta(delta: string): void {
    this.text.push(delta);
  }

  /** The model response ended: flush its text, or drop it when it asked for tools. */
  endResponse(endedInToolUse: boolean): void {
    for (const delta of this.text.end(endedInToolUse)) {
      this.flushed += delta;
      this.emit({ event: 'text', data: { delta } });
    }
  }

  /** A non-streaming provider's final reply: one `text` frame with the whole text. */
  wholeText(text: string): void {
    if (!text) return;
    this.text.push(text);
    this.endResponse(false);
  }

  /** Text already sent as `text` frames. */
  get sentText(): string {
    return this.flushed;
  }

  get steps(): AssistantStep[] {
    return this.list.map((s) => ({ ...s }));
  }

  /** The member pressed Stop: running steps end as failed, "Stopped". */
  stopRunning(): void {
    const detail = tr(this.opts.lang, 'assistant.step.stopped');
    for (const s of this.list) {
      if (s.status === 'running') this.step({ ...s, status: 'failed', detail });
    }
  }

  tookMs(): number {
    return Math.max(0, this.now() - this.startedAt);
  }

  close(): void {
    this.closed = true;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
  }
}

/** "Still on it — Searching leads…" (or the plain line when no step runs). */
export function statusLine(lang: AssistantLanguage, runningLabel?: string | null): string {
  const label = (runningLabel || '').trim();
  return label ? tr(lang, 'assistant.status.stillStep', { label }) : tr(lang, 'assistant.status.still');
}

// ---- Persisted steps --------------------------------------------------------------------

/** The reply's blocks plus one `steps` block (only tool steps count; thinking alone is not saved). */
export function withStepsBlock(blocks: AssistantBlock[], steps: AssistantStep[], tookMs: number): AssistantBlock[] {
  const kept = steps
    .filter((s) => s && typeof s.id === 'string')
    .slice(0, MAX_SAVED_STEPS)
    .map((s) => ({
      id: s.id,
      tool: s.tool,
      label: String(s.label || '').slice(0, 120),
      status: s.status === 'running' ? ('failed' as const) : s.status,
      ...(s.detail ? { detail: String(s.detail).slice(0, 80) } : {}),
    }));
  const without = blocks.filter((b) => b.type !== 'steps');
  if (!kept.some((s) => s.tool !== THINK_TOOL)) return without;
  return [...without, { type: 'steps', steps: kept, tookMs: Math.max(0, Math.round(tookMs)) }];
}

/** Steps saved on a reply (from its `steps` block), for `AssistantMessage.steps`. */
export function savedSteps(blocks: AssistantBlock[] | null | undefined): AssistantStep[] | undefined {
  const b = (blocks || []).find((x) => x?.type === 'steps') as Extract<AssistantBlock, { type: 'steps' }> | undefined;
  return b && Array.isArray(b.steps) && b.steps.length ? b.steps : undefined;
}

// ---- Stop --------------------------------------------------------------------------------

/** Redis: when the member last pressed Stop (ms). A turn that started before it stops. */
export function stopKey(orgId: string, userId: string): string {
  return `assistant:stop:${orgId}:${userId}`;
}
export const STOP_TTL_SECONDS = 120;

/** A Stop pressed at `stopAt` ends a turn that started at `startedAt` (or later presses). */
export function stopApplies(stopAt: unknown, startedAt: number): boolean {
  const at = Number(stopAt);
  return Number.isFinite(at) && at >= startedAt;
}
