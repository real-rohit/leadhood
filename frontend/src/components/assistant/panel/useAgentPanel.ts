'use client';

/**
 * The AI pane's context contract (spec §4.1): any surface opens the pane for one lead with what is on
 * screen. A tiny module-level emitter (no provider needed) so a button deep in the inbox, a task card or
 * the lead page can open it; `AgentPanelHost` (mounted once in the dashboard layout) renders the pane
 * unless a page that shows its own right pane (the inbox) has claimed it.
 */
import { useSyncExternalStore } from 'react';
import { useAuthStore } from '@/store/auth.store';
import type { AssistIntent, AssistantSurface } from '@/services/assistant.service';

export type AgentPanelContext = {
  leadId: string;
  conversationId?: string | null;
  taskId?: string | null;
  intent?: AssistIntent | null;
  messageId?: string | null;
  selection?: string | null;
  currentDraft?: string | null;
  /** Rewrite chips (Improve / Shorter / …): what to do with `currentDraft`. */
  instruction?: string | null;
  providerInstanceId?: string | null;
  surface: AssistantSurface;
  /** For the header chip before the panel loads ("Rahul · Inbox · reply"). */
  leadName?: string | null;
  /** Bumped on every open so the same lead + intent asked twice runs twice. */
  nonce?: number;
};

type State = { ctx: AgentPanelContext | null; claims: number };

let state: State = { ctx: null, claims: 0 };
const listeners = new Set<() => void>();
let nonce = 0;

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Open (or retarget) the AI pane. */
export function openAgentPanel(ctx: AgentPanelContext) {
  nonce += 1;
  emit({ ...state, ctx: { ...ctx, nonce } });
}

export function closeAgentPanel() {
  if (state.ctx) emit({ ...state, ctx: null });
}

/**
 * A page with its own right pane (inbox) claims the pane while mounted: the host then renders nothing
 * and the page shows the AI tab for `ctx`. Returns the release function.
 */
export function claimAgentPanel(): () => void {
  emit({ ...state, claims: state.claims + 1 });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    emit({ ...state, claims: Math.max(0, state.claims - 1) });
  };
}

const getSnapshot = () => state;
const serverSnapshot: State = { ctx: null, claims: 0 };

/** Current pane state (re-renders on open / close / claim). */
export function useAgentPanelState(): State {
  return useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
}

export function useAgentPanel() {
  const { ctx, claims } = useAgentPanelState();
  return { ctx, claimed: claims > 0, open: openAgentPanel, close: closeAgentPanel };
}

/** Member switches for the companion (CONTRACT §7 member keys); unset = the documented default. */
export type AgentFlags = {
  /** appConfig.aiAgent — nothing AI shows without it. */
  on: boolean;
  /** AI tab default-open at ≥ 1400 px (default off). */
  panel: boolean;
  /** Dial → Wrap after every tel: tap (default on). */
  callAssist: boolean;
  /** Ghost suggestion over the inbox composer (default on). */
  ghostReply: boolean;
  /** "Skip prep today" until this ISO time. */
  skipPrepUntil: string | null;
};

type AppConfigLike = {
  aiAgent?: boolean;
  aiAgentPanel?: boolean;
  aiAgentCallAssist?: boolean;
  aiAgentGhostReply?: boolean;
  aiAgentSkipPrepUntil?: string | null;
};

export function agentFlagsFrom(cfg: AppConfigLike | null | undefined): AgentFlags {
  const on = Boolean(cfg?.aiAgent);
  return {
    on,
    panel: on && cfg?.aiAgentPanel === true,
    callAssist: on && cfg?.aiAgentCallAssist !== false,
    ghostReply: on && cfg?.aiAgentGhostReply !== false,
    skipPrepUntil: cfg?.aiAgentSkipPrepUntil ?? null,
  };
}

export function useAgentFlags(): AgentFlags {
  const cfg = useAuthStore((s) => s.userProfile?.appConfig as AppConfigLike | undefined);
  return agentFlagsFrom(cfg);
}
