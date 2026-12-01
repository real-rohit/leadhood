/** Super Admin onboarding flow API (backend modules/onboarding-flow, same rules as the MCP tools). */
import { api } from '@/utils/api';

export const UI_LANGUAGES = ['english', 'hindi', 'hinglish', 'russian', 'chinese', 'vietnamese', 'arabic', 'turkish', 'spanish', 'portuguese', 'french', 'indonesian'] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];
export type LocalText = string | Partial<Record<UiLanguage, string>>;

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { fact: string; op: string; value?: unknown };

export const CONDITION_FACTS = ['industry', 'plan', 'subscription', 'role', 'language', 'tenant.ageDays', 'checklist.', 'channel.', 'answer.', 'step.'] as const;
export const CONDITION_OPS = ['eq', 'neq', 'in', 'nin', 'contains', 'exists', 'missing', 'gt', 'gte', 'lt', 'lte', 'matches'] as const;
export const QUESTION_TYPES = ['text', 'long_text', 'choice', 'multi_choice', 'number', 'yes_no', 'email', 'phone', 'url', 'timezone', 'date'] as const;
export const CHECK_OPS = ['nonEmpty', 'exists', 'missing', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains'] as const;

export type FlowQuestion = {
  id: string;
  text: string;
  help: string;
  type: (typeof QUESTION_TYPES)[number];
  options: string[];
  required: boolean;
  when: Condition | null;
  validation: { min?: number | null; max?: number | null; maxLength?: number | null; pattern?: string | null };
  writes: { tool: string; args: Record<string, unknown> } | null;
};
export type FlowAction = { id: string; label: string; tool: string; args: Record<string, unknown>; when: Condition | null; on: string };
export type FlowCheck = { tool: string; args: Record<string, unknown>; path: string; op: (typeof CHECK_OPS)[number]; value?: unknown };
export type FlowSkip = { whenDone: boolean; industries: string[]; onlyIndustries: string[]; whenOwnerSays: boolean };
export type FlowStep = {
  id: string;
  title: string;
  goal: string;
  questions: FlowQuestion[];
  instructions: string;
  tone: string;
  required: boolean;
  enabled: boolean;
  when: Condition | null;
  statusSteps: string[];
  completion: { answers: string[]; check: FlowCheck | null; mode: 'all' | 'any' };
  skip: FlowSkip;
  actions: FlowAction[];
  tools: string[];
  settings: string[];
};
export type FlowScreen = { id: string; title: LocalText; body: LocalText; imageUrl: string; cta: LocalText; roles: string[]; when: Condition | null };
export type FlowTourStep = { id: string; target: string; title: LocalText; body: LocalText; roles: string[]; when: Condition | null };
export type FlowUi = { welcome: FlowScreen[]; checklist: { title: LocalText; subtitle: LocalText; hidden: string[]; order: string[] }; tour: FlowTourStep[] };
export type OnboardingFlow = { schemaVersion: number; intro: string; tone: string; greeting: string; goalStepId: string; steps: FlowStep[]; ui: FlowUi };

export type FlowHistoryRow = { version: number; publishedAt: string; publishedBy: string | null; note: string; steps: number };
export type FlowVariantRow = { id: string; name: string; industries: string[]; plans: string[]; organizationIds: string[]; version: number; live: boolean; hasDraft: boolean };
export type FlowExperiment = { id: string; name: string; active: boolean; slot: string | null; arms: { key: string; variantId: string | null; weight: number }[]; startedAt: string | null };

export type FlowView = {
  variantId: string | null;
  draft: OnboardingFlow | null;
  draftUpdatedAt: string | null;
  published: OnboardingFlow | null;
  version: number;
  publishedAt: string | null;
  working: OnboardingFlow | null;
  usesBuiltin: boolean;
  history: FlowHistoryRow[];
  variants: FlowVariantRow[];
  experiments: FlowExperiment[];
  meta: {
    checklistSteps: string[];
    tools: { name: string; auto: boolean }[];
    allTools: { name: string; readOnly: boolean; destructive: boolean }[];
    builtin: OnboardingFlow;
  };
};

export type StepPlan = { id: string; title: string; state: 'todo' | 'done' | 'skipped' | 'off'; reason: string | null };
export type PreviewResult = {
  prompt: string;
  plan: StepPlan[];
  tools: string[];
  reply: string | null;
  replyError: string | null;
  as: { organizationId: string; source: { kind: string; name?: string; version?: number; arm?: string } } | null;
  ui: { welcome: { id: string; title: string; body: string }[]; tour: { id: string; title: string }[] };
};
export type TestTurn = { role: 'owner' | 'agent'; text: string };

export type FunnelRow = { id: string; title: string; reached: number; done: number; skipped: number; dropped: number; dropRate: number };
export type Funnel = { started: number; completed: number; completionRate: number; medianHoursToComplete: number | null; steps: FunnelRow[] };
export type FlowAnalytics = { workspaces: number; overall: Funnel; byArm: (Funnel & { arm: string })[] };

const q = (params: Record<string, string | number | null | undefined | boolean>) => {
  const s = Object.entries(params)
    .filter(([, v]) => v != null && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return s ? `?${s}` : '';
};

export const onboardingFlowApi = {
  get: (variantId: string | null) => api.get<FlowView>(`/admin/onboarding-flow${q({ variantId })}`),
  version: (version: number, variantId: string | null) =>
    api.get<{ version: number; flow: OnboardingFlow; publishedAt: string; note: string }>(`/admin/onboarding-flow/versions/${version}${q({ variantId })}`),
  saveDraft: (flow: OnboardingFlow, variantId: string | null) => api.put<FlowView>('/admin/onboarding-flow/draft', { flow, variantId }),
  discardDraft: (variantId: string | null) => api.delete<FlowView>(`/admin/onboarding-flow/draft${q({ variantId })}`),
  publish: (flow: OnboardingFlow, note: string, variantId: string | null) => api.post<FlowView>('/admin/onboarding-flow/publish', { flow, note, variantId }),
  restore: (version: number, publish: boolean, variantId: string | null) => api.post<FlowView>('/admin/onboarding-flow/restore', { version, publish, variantId }),
  preview: (body: {
    flow: OnboardingFlow;
    industry?: string;
    plan?: string;
    businessName?: string;
    doneSteps?: string[];
    asOrganizationId?: string | null;
    messages?: TestTurn[];
    organizationId?: string | null;
  }) => api.post<PreviewResult>('/admin/onboarding-flow/preview', body),
  saveVariant: (body: { id?: string; name: string; industries: string[]; plans: string[]; organizationIds: string[] }) => api.post<FlowView>('/admin/onboarding-flow/variants', body),
  deleteVariant: (id: string) => api.delete<FlowView>(`/admin/onboarding-flow/variants/${encodeURIComponent(id)}`),
  saveExperiment: (body: Partial<FlowExperiment>) => api.post<{ id: string; experiments: FlowExperiment[] }>('/admin/onboarding-flow/experiments', body),
  deleteExperiment: (id: string) => api.delete<{ experiments: FlowExperiment[] }>(`/admin/onboarding-flow/experiments/${encodeURIComponent(id)}`),
  analytics: (variantId: string | null, version: number | null) => api.get<FlowAnalytics>(`/admin/onboarding-flow/analytics${q({ variantId, version })}`),
  exportJson: (variantId: string | null, all = false) => api.get<unknown>(`/admin/onboarding-flow/export${q({ variantId, all })}`),
  importJson: (json: string, variantId: string | null, publish: boolean) => api.post<FlowView>('/admin/onboarding-flow/import', { json, variantId, publish }),
  tenants: () => api.get<{ organizations: { id: string; name: string }[] }>('/admin/organizations'),
};

export const FLOW_QUERY_KEY = ['admin', 'onboarding-flow'] as const;

export const emptyStep = (n: number): FlowStep => ({
  id: `step_${n}`,
  title: '',
  goal: '',
  questions: [],
  instructions: '',
  tone: '',
  required: false,
  enabled: true,
  when: null,
  statusSteps: [],
  completion: { answers: [], check: null, mode: 'all' },
  skip: { whenDone: true, industries: [], onlyIndustries: [], whenOwnerSays: true },
  actions: [],
  tools: [],
  settings: [],
});

export const emptyQuestion = (n: number): FlowQuestion => ({
  id: `q${n}`,
  text: '',
  help: '',
  type: 'text',
  options: [],
  required: false,
  when: null,
  validation: {},
  writes: null,
});

export const englishOf = (t: LocalText) => (typeof t === 'string' ? t : t.english || '');
