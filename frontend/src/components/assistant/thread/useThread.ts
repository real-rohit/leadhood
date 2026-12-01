/**
 * AI Agent thread state (spec §4.3 / §4.6, functional part): the live turn built from stream
 * frames, merging server messages into the thread, and the wait ladder. The reducers are pure
 * (tested in frontend/tests/agent-thread.unit.spec.ts); the hooks are thin wrappers.
 */
import { useCallback, useEffect, useReducer, useState } from 'react';
import type { AssistantBlock, AssistantMessage, AssistantStep, ChatRequest, WatchItem } from '@/services/assistant.service';

export type ThreadMessage = AssistantMessage & {
  /** Arrived in this visit: fades in and may auto-open a sheet. */
  fresh?: boolean;
  /** Optimistic user message not yet confirmed by the server. */
  pending?: boolean;
  failed?: boolean;
  retry?: {
    text: string;
    context?: ChatRequest['context'];
    voice?: boolean;
    image?: ChatRequest['image'];
  };
  /** Bumped when the server rewrites the message (edition refresh) so it re-renders. */
  rev?: number;
  /** Made on this device only (live interjection); never saved on the server. */
  local?: boolean;
  /** A live companion interjection about an AI Watch nudge. */
  interjection?: WatchItem;
};

/* ---------- live turn ---------- */

export type LiveTurn = {
  steps: AssistantStep[];
  /** Latest `status` sentence (after 3 s without a step). */
  status: string | null;
  /** Reply text from `text` frames (streaming providers only). */
  text: string;
  /** Cards from `blocks` frames, shown before the reply lands. */
  blocks: AssistantBlock[];
  /** The member pressed Stop and the server has not answered yet. */
  stopping: boolean;
};

export type LiveTurnAction =
  | { type: 'reset' }
  | { type: 'step'; step: AssistantStep }
  | { type: 'status'; text: string }
  | { type: 'text'; delta: string }
  | { type: 'blocks'; blocks: AssistantBlock[] }
  | { type: 'stopping' };

export function emptyLiveTurn(): LiveTurn {
  return { steps: [], status: null, text: '', blocks: [], stopping: false };
}

/** Merge one step update into the list (same id replaces, new id appends). */
export function upsertStep(steps: AssistantStep[], step: AssistantStep): AssistantStep[] {
  const i = steps.findIndex((s) => s.id === step.id);
  if (i < 0) return [...steps, step];
  const next = steps.slice();
  next[i] = { ...steps[i], ...step };
  return next;
}

export function liveTurnReducer(state: LiveTurn, action: LiveTurnAction): LiveTurn {
  switch (action.type) {
    case 'reset':
      return emptyLiveTurn();
    case 'step':
      // A new step makes the old status sentence stale.
      return { ...state, steps: upsertStep(state.steps, action.step), status: null };
    case 'status':
      return { ...state, status: action.text || null };
    case 'text':
      return action.delta ? { ...state, text: state.text + action.delta } : state;
    case 'blocks':
      return action.blocks.length ? { ...state, blocks: [...state.blocks, ...action.blocks] } : state;
    case 'stopping':
      return { ...state, stopping: true };
    default:
      return state;
  }
}

/** Blocks a bubble renders inline (the saved `steps` block has its own collapsed row). */
export function visibleBlocks(blocks: AssistantBlock[] | null | undefined): AssistantBlock[] {
  return (blocks || []).filter((b) => b && b.type !== 'steps');
}

/** Steps saved on a reply: `message.steps`, else its `steps` block. */
export function savedStepsOf(m: Pick<AssistantMessage, 'steps' | 'blocks'>): { steps: AssistantStep[]; tookMs: number | null } | null {
  const block = (m.blocks || []).find((b) => b?.type === 'steps') as Extract<AssistantBlock, { type: 'steps' }> | undefined;
  const steps = m.steps?.length ? m.steps : block?.steps;
  if (!steps?.length) return null;
  return { steps, tookMs: block && Number.isFinite(block.tookMs) ? block.tookMs : null };
}

/** Tool steps only: thinking rounds are not worth a row once the reply is there. */
export function toolSteps(steps: AssistantStep[]): AssistantStep[] {
  return steps.filter((s) => s.tool !== 'think');
}

/* ---------- wait ladder (spec §4.6) ---------- */

export type WaitLevel = 'quiet' | 'working' | 'status' | 'slow';

/** 0–1 s nothing, 1–3 s "Working…", > 3 s the status sentence, ≥ 12 s "Taking longer…". */
export function waitLevel(elapsedMs: number): WaitLevel {
  if (elapsedMs >= 12_000) return 'slow';
  if (elapsedMs > 3_000) return 'status';
  if (elapsedMs >= 1_000) return 'working';
  return 'quiet';
}

/* ---------- thread merges ---------- */

/** A refetch after the first seed: server copies win, local-only items stay, new rows go before pending ones. */
export function mergeServerMessages(prev: ThreadMessage[], msgs: AssistantMessage[]): ThreadMessage[] {
  if (!msgs.length) return prev;
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const merged = prev.map((m) => {
    const fromServer = byId.get(m.id);
    if (!fromServer) return m;
    byId.delete(m.id);
    return { ...m, ...fromServer, imageUrl: fromServer.imageUrl || m.imageUrl, fresh: m.fresh, rev: m.rev };
  });
  const added = [...byId.values()];
  if (!added.length) return merged;
  const firstLocal = merged.findIndex((m) => m.pending || m.failed);
  const at = firstLocal < 0 ? merged.length : firstLocal;
  return [...merged.slice(0, at), ...added, ...merged.slice(at)];
}

/** A turn's answer: the optimistic message becomes the server echo, replies are appended fresh. */
export function settleTurn(
  prev: ThreadMessage[],
  tempId: string,
  msgs: AssistantMessage[],
  localImage?: string,
): ThreadMessage[] {
  const echo = msgs.find((m) => m.role === 'user');
  const rest = msgs.filter((m) => m !== echo);
  const idx = prev.findIndex((m) => m.id === tempId);
  const next = prev.filter((m) => m.id !== tempId);
  if (echo) next.splice(idx < 0 ? next.length : idx, 0, { ...echo, imageUrl: echo.imageUrl || localImage || null });
  const known = new Set(next.map((m) => m.id));
  return [...next, ...rest.filter((m) => !known.has(m.id)).map((m) => ({ ...m, fresh: true }))];
}

/** Append messages not yet in the thread (assistant ones marked fresh). */
export function appendNew(prev: ThreadMessage[], msgs: AssistantMessage[]): ThreadMessage[] {
  const known = new Set(prev.map((m) => m.id));
  const add = msgs.filter((m) => !known.has(m.id)).map((m) => ({ ...m, fresh: m.role === 'assistant' }));
  return add.length ? [...prev, ...add] : prev;
}

/* ---------- hooks ---------- */

export function useLiveTurn() {
  const [live, dispatch] = useReducer(liveTurnReducer, undefined, emptyLiveTurn);
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);
  return { live, dispatch, reset };
}

/** Milliseconds since `busy` turned on (ticks once a second; 0 while idle). */
export function useBusyElapsed(busy: boolean): number {
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!busy) {
      setSince(null);
      return;
    }
    const start = Date.now();
    setSince(start);
    setNow(start);
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [busy]);
  return since === null ? 0 : Math.max(0, now - since);
}
