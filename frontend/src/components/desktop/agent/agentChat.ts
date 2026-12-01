'use client';

/**
 * One conversation shared by the desktop's centre agent and the dock popover.
 * Answers stream token by token (POST /assistant/chat/stream; falls back to /assistant/chat),
 * and every token gives the orb a small pulse. Screen tasks ("find leads from Jaipur") become an
 * AI-cursor run: right away from the centre, or behind a "Let agent do it" button in the popover.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { AssistantService } from '@/services/assistant.service';
import { chatStream, stopChat } from '@/components/assistant/stream';
import { useT, type AppKey } from '@/i18n/app';
import { useDesktopStore } from '../desktopStore';
import type { AppItem } from '../useAppRegistry';
import { agentCursor, type AgentStep } from '../agent-cursor';
import { planForText, type PlanContext } from '../agentIntents';
import { orbSignal } from './orbSignal';
import { desktopPlanForText, runStep, type PlanStep, type StepState, type Undo } from './desktopPlan';
import { refetchPrefs, usePrefsStore } from '../prefs/sync';
import { useAuthStore } from '@/store/auth.store';
import { getQueryClient } from '@/utils/query-client';
import { cardsFromHistory, pushActionCard } from './actionCards';
import { AGENT_IDENTITY_KEY, DEFAULT_IDENTITY, type AgentIdentity } from './identity';

/** The agent's name for messages built outside React (identity.ts caches it). */
function agentName(): string {
  return getQueryClient().getQueryData<AgentIdentity>(AGENT_IDENTITY_KEY)?.name || DEFAULT_IDENTITY.name;
}

/** True while the AI cursor is running or paused. */
export function useCursorBusy(): boolean {
  return useSyncExternalStore(
    (cb) => agentCursor.on('state', cb),
    () => agentCursor.state === 'running' || agentCursor.state === 'paused',
    () => false,
  );
}

export type ChatLine = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Still receiving tokens. */
  streaming?: boolean;
  /** An offer to do the ask on screen ("Let agent do it"). */
  run?: { intent: string };
  /** A multi-step Desktop plan with its progress line (desktopPlan.ts). */
  plan?: PlanView;
};

export type PlanView = {
  steps: Array<{ label: string; state: StepState }>;
  status: 'review' | 'running' | 'done' | 'stopped' | 'undone';
  canUndo: boolean;
};

type ChatState = {
  lines: ChatLine[];
  thinking: boolean;
  streaming: boolean;
  push: (line: Omit<ChatLine, 'id'>) => string;
  patch: (id: string, change: Partial<ChatLine> | ((l: ChatLine) => Partial<ChatLine>)) => void;
  setThinking: (v: boolean) => void;
  setStreaming: (v: boolean) => void;
};

let seq = 0;
export const useDesktopChat = create<ChatState>((set, get) => ({
  lines: [],
  thinking: false,
  streaming: false,
  push: (line) => {
    const id = `${Date.now()}-${seq++}`;
    set({ lines: [...get().lines, { ...line, id }] });
    return id;
  },
  patch: (id, change) =>
    set({ lines: get().lines.map((l) => (l.id === id ? { ...l, ...(typeof change === 'function' ? change(l) : change) } : l)) }),
  setThinking: (v) => set({ thinking: v }),
  setStreaming: (v) => set({ streaming: v }),
}));

let controller: AbortController | null = null;

/** Plans by chat line: their steps and, once run, how to undo them (newest last). */
const plans = new Map<string, { steps: PlanStep[]; undos: Undo[]; cancel: boolean }>();
let runningPlan: string | null = null;

/** Stops what is in flight: the streaming answer and / or the cursor run. */
export function stopAgent() {
  if (runningPlan) {
    const p = plans.get(runningPlan);
    if (p) p.cancel = true;
  }
  if (controller) {
    controller.abort();
    controller = null;
    void stopChat().catch(() => undefined);
  }
  agentCursor.stop();
}

/** Runs a cursor plan, with the chat lines and orb mood around it. */
export function useRunPlan() {
  const { t } = useT();
  const push = useDesktopChat((s) => s.push);
  return useCallback(
    async (plan: AgentStep[]) => {
      push({ role: 'assistant', text: t('webDesktop.agent.takingOver') });
      useDesktopStore.getState().setDockChat(false);
      orbSignal.setState('speaking');
      const result = await agentCursor.run(plan);
      push({ role: 'assistant', text: result.status === 'done' ? t('webDesktop.agent.doneRun') : t('webDesktop.agent.stoppedRun') });
      orbSignal.settle(1600);
    },
    [push, t],
  );
}

/** Runs a Desktop plan line step by step (the progress line follows), keeping how to undo each step. */
export async function executePlan(lineId: string, askAgent: (text: string) => Promise<void>, say?: (key: AppKey, params?: Record<string, string | number>) => string) {
  const p = plans.get(lineId);
  const { patch } = useDesktopChat.getState();
  if (!p || runningPlan) return;
  runningPlan = lineId;
  p.cancel = false;
  const states: StepState[] = p.steps.map(() => 'pending');
  const show = (status: PlanView['status']) =>
    patch(lineId, (l) => ({ plan: { steps: p.steps.map((s, i) => ({ label: s.label, state: states[i] })), status, canUndo: p.undos.length > 0 && status !== 'undone' && l.plan?.status !== 'undone' } }));
  show('running');
  orbSignal.setState('speaking');
  try {
    for (let i = 0; i < p.steps.length; i++) {
      if (p.cancel) {
        for (let j = i; j < p.steps.length; j++) states[j] = 'skipped';
        show('stopped');
        return;
      }
      states[i] = 'running';
      show('running');
      const step = p.steps[i];
      try {
        const undo = await runStep(step, askAgent);
        if (undo) p.undos.push(undo);
        states[i] = 'done';
        // A live card per Desktop step (an "ask" step shows the agent's own actions instead).
        if (step.action.type !== 'ask')
          pushActionCard({
            kind: 'done',
            text: step.label,
            undo: undo
              ? async () => {
                  p.undos = p.undos.filter((u) => u !== undo);
                  await undo();
                }
              : null,
          });
      } catch {
        states[i] = 'failed';
        // The agent explains, never a raw error.
        if (say) pushActionCard({ kind: 'error', text: say('webDesktopLife.card.failed', { agent: agentName(), step: step.label }) });
      }
      show('running');
    }
    show('done');
  } finally {
    runningPlan = null;
    orbSignal.settle(1200);
  }
}

/** Undo every step of a plan that can be undone, newest first. */
export async function undoPlan(lineId: string) {
  const p = plans.get(lineId);
  if (!p || runningPlan) return;
  const undos = [...p.undos].reverse();
  p.undos = [];
  for (const u of undos) {
    try {
      await u();
    } catch {
      /* one undo failing must not stop the others */
    }
  }
  useDesktopChat.getState().patch(lineId, (l) => (l.plan ? { plan: { ...l.plan, status: 'undone', canUndo: false } } : {}));
}

/** Drop a plan that was offered for review and not run. */
export function cancelPlan(lineId: string) {
  plans.delete(lineId);
  useDesktopChat.getState().patch(lineId, (l) => (l.plan ? { plan: { ...l.plan, status: 'stopped', steps: l.plan.steps.map((s) => ({ ...s, state: 'skipped' as const })) } } : {}));
}

/** The plan for a phrase, or null when it is not a screen task. */
export function usePlanFor(apps: AppItem[]) {
  const { t } = useT();
  const pins = useDesktopStore((s) => s.pins);
  return useCallback(
    (text: string) => planForText(text, { t: t as unknown as PlanContext['t'], apps, pins }),
    [apps, pins, t],
  );
}

/**
 * Send text: a cursor run when it is a screen task, else the real agent (streamed).
 * `confirmScreenWork` (dock popover): offer "Let agent do it" instead of starting at once.
 */
export function useAgentSend(apps: AppItem[], opts?: { confirmScreenWork?: boolean }) {
  const { t } = useT();
  const planFor = usePlanFor(apps);
  const runPlan = useRunPlan();
  const confirm = Boolean(opts?.confirmScreenWork);
  const pins = useDesktopStore((s) => s.pins);
  const canManage = usePrefsStore((s) => s.canManageOrg);
  /** `intent` is the English phrase behind a suggestion chip (the chip label may be translated). */
  return useCallback(
    async (text: string, intent?: string) => {
      const clean = text.trim();
      const { push } = useDesktopChat.getState();
      if (!clean) return;
      push({ role: 'user', text: clean });
      const plan = planFor(intent ?? clean);
      const desk = desktopPlanForText(intent ?? clean, { t: t as unknown as PlanContext['t'], apps, pins, canManageDesks: canManage });
      // A Desktop plan of more than one step (or one the cursor does not know) runs as a plan with
      // a progress line and Undo; a single "open X" keeps the AI cursor.
      if (desk && (!plan || desk.length > 1)) {
        const review = desk.some((s) => s.confirm || s.action.type === 'createDesk');
        const lineId = push({
          role: 'assistant',
          text: review ? t('webDesktopCustomize.plan.review', { n: desk.length }) : t('webDesktopCustomize.plan.running', { n: desk.length }),
          plan: { steps: desk.map((s) => ({ label: s.label, state: 'pending' as const })), status: review ? 'review' : 'running', canUndo: false },
        });
        plans.set(lineId, { steps: desk, undos: [], cancel: false });
        if (!review) await executePlan(lineId, (q) => askRealAgent(q, t), t as never);
        return;
      }
      if (plan) {
        if (confirm) {
          push({ role: 'assistant', text: t('webDesktop.agent.canDoOnScreen'), run: { intent: intent ?? clean } });
          orbSignal.settle(900);
          return;
        }
        await runPlan(plan);
        return;
      }

      await askRealAgent(clean, t);
    },
    [confirm, planFor, runPlan, t, apps, pins, canManage],
  );

}

/** The real agent (streamed), for an ask that is not a Desktop action. `t` translates its fallback lines. */
export async function askRealAgent(clean: string, t: (key: AppKey) => string) {
      const { push, patch, setThinking, setStreaming } = useDesktopChat.getState();
      const startedAt = Date.now();
      setThinking(true);
      orbSignal.setState('thinking');
      controller?.abort();
      const ac = new AbortController();
      controller = ac;
      let lineId: string | null = null;
      try {
        const res = await chatStream({ text: clean }, {
          onText: (delta) => {
            if (!lineId) {
              setThinking(false);
              setStreaming(true);
              orbSignal.setState('speaking');
              lineId = push({ role: 'assistant', text: '', streaming: true });
            }
            patch(lineId, (l) => ({ text: l.text + delta }));
            orbSignal.pulse(0.14);
          },
        }, ac.signal);
        finish(res.messages, lineId);
      } catch (err) {
        if (ac.signal.aborted) {
          if (lineId) patch(lineId, { streaming: false });
        } else if (!lineId) {
          // The stream never started: ask once, the plain way.
          try {
            const res = await AssistantService.chat({ text: clean });
            finish(res?.messages ?? [], null);
          } catch {
            push({ role: 'assistant', text: t('webDesktop.agent.offline') });
          }
        } else {
          patch(lineId, { streaming: false });
        }
        void err;
      } finally {
        if (controller === ac) controller = null;
        setThinking(false);
        setStreaming(false);
        orbSignal.settle(1400);
        // The agent may have changed Desktop preferences (MCP update_desktop_prefs): show them now.
        void refetchPrefs(true);
        // What it did during this ask, as live cards (with undo where the history allows it).
        void cardsFromHistory(useAuthStore.getState().userProfile?.id, startedAt);
      }

      function finish(messages: Array<{ role: string; text?: string }>, streamedId: string | null) {
        const replies = messages.filter((m) => m.role === 'assistant' && m.text).map((m) => m.text as string);
        if (streamedId) {
          // The final text wins (the stream may hold only the last response).
          const full = replies.join('\n\n');
          patch(streamedId, (l) => ({ streaming: false, text: full || l.text }));
          return;
        }
        if (replies.length === 0) push({ role: 'assistant', text: t('webDesktop.agent.noReply') });
        for (const r of replies) push({ role: 'assistant', text: r });
      }
}

/** Run / undo controls of a plan line (its "ask" steps go to the real agent). */
export function usePlanActions() {
  const { t } = useT();
  return useCallback(
    (lineId: string, what: 'run' | 'undo' | 'cancel') => {
      if (what === 'run') void executePlan(lineId, (text) => askRealAgent(text, t), t as never);
      else if (what === 'undo') void undoPlan(lineId);
      else cancelPlan(lineId);
    },
    [t],
  );
}
