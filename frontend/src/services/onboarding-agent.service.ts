import { api } from '@/utils/api';

/**
 * Agent-led onboarding (docs/agent-memory/CONTRACT.md → "Onboarding agent"). Gated by the
 * agentLedOnboarding org module: the session call fails (403) when it is off, and the panel hides.
 */

export type OnboardingAgentActionType = 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip';

export type OnboardingAgentAction = { type: OnboardingAgentActionType; step?: string; changeId?: string };

export type OnboardingAgentView = {
  sessionId: string;
  currentStep: string | null;
  steps: {
    id: string;
    titleKey: string;
    title: string;
    done: boolean;
    fields: { key: string; label: string; value: string | null }[];
  }[];
  pendingConfirm: null | { step: string; field: string; before: string | null; after: string; changeId?: string };
  /** Fixed lines carry an i18n key (webOnboarding.agent.line.*) + params; `text` is the English fallback. */
  reply: null | {
    text: string;
    key?: string;
    params?: Record<string, string>;
    options?: { label: string; labelKey?: string; params?: Record<string, string>; action: { type: string; step?: string } }[];
  };
  transcript: { role: 'user' | 'agent'; text: string; at: string }[];
  changes: { id: string; step: string; field: string; before: string | null; after: string | null; at: string; undone: boolean }[];
};

export const ONBOARDING_AGENT_KEY = ['onboarding-agent-session'] as const;

export const OnboardingAgentService = {
  session: () => api.get<OnboardingAgentView>('/onboarding/agent/session'),
  turn: (body: { text?: string; action?: OnboardingAgentAction }) =>
    api.post<OnboardingAgentView>('/onboarding/agent/turn', { ...body, channel: 'web' }),
};

const ACTION_TYPES: readonly string[] = ['goto_step', 'confirm', 'cancel', 'undo', 'skip'];

/** Option chips come from the model reply; keep only actions the API knows. */
export function toAgentAction(a: { type: string; step?: string }): OnboardingAgentAction | null {
  return ACTION_TYPES.includes(a.type) ? { type: a.type as OnboardingAgentActionType, step: a.step } : null;
}
