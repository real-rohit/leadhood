import api from '@/utils/api';

/** AI Employees v2 (docs/ai-agent/ai-employees-v2-api.md §2). Every route answers 403 while `aiEmployeesV2` is off. */

export type GrantMode = 'off' | 'suggest' | 'ask' | 'auto';
export type PresetKey = 'watcher' | 'assistant' | 'manager' | 'act_like_me' | 'bot_quality';
/** Tool sets an owner may pick per employee (backend engine/tool-packs.ts TOOL_PACK_KEYS). */
/** Ready-made "superpower" roles on existing tools (backend ai-employees/engine/skill-roles.ts). */
export type SkillRole = 'collections_desk' | 'lead_intake' | 'purchase_desk' | 'reputation_desk';
export const SKILL_ROLES: SkillRole[] = ['collections_desk', 'lead_intake', 'purchase_desk', 'reputation_desk'];
export type ToolPackKey = 'sales_supervisor' | 'followup_desk' | 'quality_auditor' | 'order_desk' | 'blank' | 'bot_quality' | 'vendor_manager' | 'ops_forms_desk' | SkillRole;
export const TOOL_PACK_KEYS: ToolPackKey[] = ['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', 'blank', 'bot_quality', 'vendor_manager', 'ops_forms_desk', ...SKILL_ROLES];
export type EmployeeRole = 'sales_supervisor' | 'followup_desk' | 'quality_auditor' | 'order_desk' | SkillRole;
export type TextRef = { kind: string; params?: Record<string, unknown> };
export type GrantLimits = { perDay?: number; perRun?: number; perLead?: number; rowCap?: number; recipientCap?: number; amountCeilingInr?: number; scope?: { leads?: 'watched' | 'all' } };

export type V2Status = { on: boolean; browserHands: boolean; browserHandsEmployees: boolean; actLikeMeLive: boolean; inrPerUsd: number; canManage: boolean; isOwner: boolean };
export type V2Summary = { id: string; preset: PresetKey | null; phase: 'shadow' | 'live'; shadowUntil: string | null; sponsorUserId: string | null; stoppedAt: string | null; pendingHolds: number };
export type TierInfo = { tier: number; name: string; modes: GrantMode[]; ownerOnly: boolean };
export type PresetGrant = { tier: number; tool?: string | null; mode: GrantMode; limits?: GrantLimits };
export type Presets = { presets: Array<{ key: PresetKey; grants: PresetGrant[]; locked: boolean; ownerOnly: boolean }>; roles: EmployeeRole[]; tiers: TierInfo[]; shadowDays: number };
export type Grant = { id: string; tier: number; tool: string | null; mode: GrantMode; limits: GrantLimits; source: 'preset' | 'owner' | 'always_allow' | 'promotion' | 'panel_session'; sourceHoldId: string | null; expiresAt: string | null; createdAt: string };
export type Grants = { preset: PresetKey | null; phase: string; grants: Grant[]; tiers: TierInfo[] };
export type Preview = { preset: PresetKey; last7Days: Record<'notes' | 'tasks' | 'followups' | 'reassigns' | 'stageMoves', number>; covers: Record<string, boolean>; wouldDo: number; shadowDays: number };

export type Hold = {
  id: string;
  employeeId: string;
  employeeName: string | null;
  employeeAvatar: { icon: string; color: string } | null;
  sponsorName: string | null;
  runId: string | null;
  leadId: string | null;
  leadName: string | null;
  tool: string;
  tier: number;
  args: Record<string, unknown>;
  editedArgs: Record<string, unknown> | null;
  preview: Record<string, unknown> & { text?: string; effect?: string; before?: Record<string, unknown>; after?: Record<string, unknown> };
  reason: TextRef | null;
  recipients: number;
  amountInr: number | null;
  trigger: { kind: string; dutyKind: string | null; viaEvent: boolean; viaWakeup: boolean } | null;
  browser: { origin: string | null; screenshotId: string | null; action: string | null } | null;
  approvers: Array<{ userId: string; name: string | null }>;
  status: 'pending' | 'approved' | 'executed' | 'rejected' | 'expired' | 'cancelled' | 'stale';
  stale: boolean;
  alwaysAllowable: boolean;
  expiresAt: string | null;
  createdAt: string | null;
  decidedBy: { userId: string; name: string | null } | null;
  decidedAt: string | null;
  decisionNote: string | null;
};
export type HoldDecision = { action: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; alwaysAllow?: boolean; note?: string };

export type Probation = {
  phase: 'shadow' | 'live';
  shadowUntil: string | null;
  shadowDays: number;
  wouldDoSoFar: number;
  deniedSoFar: number;
  flagsSoFar: number;
  result: { matches: number; total: number; wouldDo: number; missedTeamActions: number; forbiddenAttempts: number; failed: boolean; scoredAt: string | null } | null;
};

export type JournalGroup = 'done' | 'held' | 'blocked' | 'denied' | 'would_do' | 'other';
export type JournalRow = {
  id: string;
  seq: number;
  kind: string;
  group: JournalGroup;
  tool: string | null;
  tier: number | null;
  runId: string | null;
  holdId: string | null;
  holdStatus: string | null;
  leadId: string | null;
  leadName: string | null;
  actorKind: string;
  result: TextRef | null;
  undone: boolean;
  undoable: boolean;
  createdAt: string;
};

export type DiarySection = 'problems' | 'held' | 'done';
export type DiaryItem = { section: DiarySection; at: string; kind: string; params?: Record<string, unknown>; runId?: string | null; holdId?: string | null; journalId?: string | null; leadId?: string | null; undoable?: boolean };
export type Diary = { employeeId: string; date: string; timezone: string; spentUsd: number; spentInr: number; items: DiaryItem[]; counts: Record<DiarySection, number> };

export type Budget = {
  limitUsd: number;
  spentTodayUsd: number;
  spentWeekUsd: number;
  limitInr: number;
  spentTodayInr: number;
  spentWeekInr: number;
  maxInr: number;
  /** Highest daily limit the server accepts (USD). */
  maxDailyUsd: number;
  inrPerUsd: number;
  quietHours: { from: string; to: string };
  perEmployeePerDay: number;
  perEmployeePerDayEvolution: number;
  /** Customer messages this employee sent today (the send guard's per-employee counter). */
  sentToday?: number;
};
export type Wakeup = { id: string; at: string; instruction: string; leadId: string | null; status: string; firedRunId: string | null };
export type MemoryRow = { id: string; layer: string; subjectId: string | null; text: string; provenance: string; trusted: boolean; version: number; updatedAt: string };
export type Subscription = {
  id: string;
  eventType: string;
  instruction: string;
  status: 'draft' | 'live' | 'paused' | string;
  pausedReason: string | null;
  replayedAt: string | null;
  replaySummary: { wouldRun: number; matched: number; eventsSeen: number; notes?: string[] } | null;
  triggersLast24h: number;
  runsLast7d: number;
};
export type SubscriptionStats = Record<string, { lastFiredAt: string | null; runsToday: number; costTodayInr: number; costTodayCredits?: number | null }>;
export type EventType = { type: string; emitted: boolean };
export type Promotion = { id: string; tool: string | null; tier: number | null; toMode: string; approved: number; total: number; status: 'open' | 'accepted' | 'declined' | string; createdAt: string | null };
export type WeeklySample = { sampleId: string | null; createdAt: string | null; rows: Array<{ id: string; tool: string | null; tier: number | null; leadId: string | null; leadName: string | null; createdAt: string; markedWrong: boolean }> };
export type DailyDigest = { date: string; lines: Array<{ employeeId: string; name: string; problems: number; held: number; done: number; spentInr: number; spentCredits?: number | null }>; totals: { problems: number; held: number; done: number; spentInr: number; spentCredits?: number | null } };
export type SendGuard = {
  settings: {
    mcpKeyWindowCheck: boolean;
    quietHours: { from: string; to: string };
    perLeadPerDay: number;
    perEmployeePerDay: number;
    perEmployeePerDayEvolution: number;
    perVendorPerDay: number;
    metaTier: number;
    metaTierShare: number;
    botRecentReplyMinutes: number;
    quietHoursRecentCustomerMinutes: number;
  };
};
export type NumberHealth = { id: string; name: string; phoneNumber: string | null; provider: string | null; status: string; purpose: string; paused: boolean; pausedAt: string | null; pauseReason: string | null };
export type RunDetail = {
  run: { id: string; dutyKind: string; trigger: string; status: string; costUsd: number; startedAt: string; finishedAt: string | null; stepsUsed: number; tainted: boolean; error: string | null };
  steps: Array<{ stepNo: number; callIdx: number; tool: string; tier: number; status: string; error: string | null; holdId: string | null }>;
};

const B = '/assistant/employees';

export const V2_KEYS = {
  status: ['ai-employees-v2', 'status'] as const,
  summaries: ['ai-employees-v2', 'summaries'] as const,
  presets: ['ai-employees-v2', 'presets'] as const,
  holds: (status: string, employeeId?: string | null) => ['ai-employees-v2', 'holds', status, employeeId ?? 'all'] as const,
  grants: (id: string) => ['ai-employees-v2', 'grants', id] as const,
  probation: (id: string) => ['ai-employees-v2', 'probation', id] as const,
  journal: (id: string, kind: string) => ['ai-employees-v2', 'journal', id, kind] as const,
  diary: (id: string, date: string) => ['ai-employees-v2', 'diary', id, date] as const,
  budget: (id: string) => ['ai-employees-v2', 'budget', id] as const,
  wakeups: (id: string) => ['ai-employees-v2', 'wakeups', id] as const,
  memory: (id: string) => ['ai-employees-v2', 'memory', id] as const,
  subscriptions: (id: string) => ['ai-employees-v2', 'subscriptions', id] as const,
  eventTypes: ['ai-employees-v2', 'event-types'] as const,
  promotions: (id: string) => ['ai-employees-v2', 'promotions', id] as const,
  sample: (id: string) => ['ai-employees-v2', 'sample', id] as const,
  digest: (date: string) => ['ai-employees-v2', 'digest', date] as const,
  sendGuard: ['ai-employees-v2', 'send-guard'] as const,
  numbers: ['ai-employees-v2', 'numbers'] as const,
  run: (runId: string) => ['ai-employees-v2', 'run', runId] as const,
  screenshot: (id: string) => ['ai-employees-v2', 'screenshot', id] as const,
};

export const AiEmployeesV2Service = {
  status: () => api.get<V2Status>(`${B}/v2/status`),
  summaries: () => api.get<{ employees: V2Summary[] }>(`${B}/v2/summaries`),
  presets: () => api.get<Presets>(`${B}/presets`),
  preview: (body: { preset: PresetKey; watches?: { userIds: string[] } }) => api.post<Preview>(`${B}/preview`, body),
  hire: (body: Record<string, unknown>) => api.post<{ id: string; name: string }>(B, body),

  grants: (id: string) => api.get<Grants>(`${B}/${id}/grants`),
  updateGrants: (id: string, body: { preset?: PresetKey; confirmText?: string; rows?: Array<{ tier: number; tool?: string | null; mode: GrantMode; limits?: GrantLimits }> }) => api.put<Grants>(`${B}/${id}/grants`, body),
  revokeGrant: (id: string, grantId: string) => api.delete<Grants>(`${B}/${id}/grants/${grantId}`),

  holds: (status = 'pending', employeeId?: string | null) => api.get<{ holds: Hold[] }>(`${B}/holds`, { status, ...(employeeId ? { employeeId } : {}) }),
  hold: (holdId: string) => api.get<{ hold: Hold }>(`${B}/holds/${holdId}`),
  decide: (holdId: string, d: HoldDecision) => api.post<Record<string, unknown>>(`${B}/holds/${holdId}/decide`, d),
  decideBatch: (items: Array<{ holdId: string; action: 'approve' | 'reject'; note?: string }>) => api.post<{ results: Array<{ holdId: string; error?: string }> }>(`${B}/holds/decide-batch`, { items }),

  probation: (id: string) => api.get<Probation>(`${B}/${id}/probation`),
  makeLive: (id: string) => api.post<Probation>(`${B}/${id}/make-live`, {}),
  extendProbation: (id: string) => api.post<Probation>(`${B}/${id}/extend-probation`, {}),

  stopAll: (employeeId?: string) => api.post<{ runs: number; holds: number; wakeups: number; queuedWork: number }>(`${B}/stop-all`, employeeId ? { employeeId } : {}),
  resumeAll: (employeeId?: string) => api.post<{ resumed: number }>(`${B}/resume-all`, employeeId ? { employeeId } : {}),

  journal: (id: string, q: { kind?: string; cursor?: string | null }) => api.get<{ rows: JournalRow[]; nextCursor: string | null }>(`${B}/${id}/journal`, { ...(q.kind ? { kind: q.kind } : {}), ...(q.cursor ? { cursor: q.cursor } : {}) }),
  undoRow: (rowId: string) => api.post<Record<string, unknown>>(`${B}/journal/${rowId}/undo`, {}),
  undoRun: (runId: string) => api.post<Record<string, unknown>>(`${B}/runs/${runId}/undo`, {}),
  run: (runId: string) => api.get<RunDetail>(`${B}/runs/${runId}`),
  diary: (id: string, date?: string) => api.get<Diary>(`${B}/${id}/diary`, date ? { date } : undefined),

  budget: (id: string) => api.get<Budget>(`${B}/${id}/budget`),
  updateBudget: (id: string, body: { dailyBudgetInr?: number; dailyBudgetUsd?: number; quietHours?: { from: string; to: string }; perEmployeePerDayEvolution?: number }) => api.patch<Budget>(`${B}/${id}/budget`, body),

  wakeups: (id: string) => api.get<{ wakeups: Wakeup[] }>(`${B}/${id}/wakeups`),
  cancelWakeup: (wakeupId: string) => api.post<{ ok: boolean }>(`${B}/wakeups/${wakeupId}/cancel`, {}),

  memory: (id: string) => api.get<{ memory: MemoryRow[] }>(`${B}/${id}/memory`),
  updateMemory: (memoryId: string, text: string) => api.patch<MemoryRow>(`${B}/memory/${memoryId}`, { text }),
  deleteMemory: (memoryId: string) => api.delete<{ ok: boolean }>(`${B}/memory/${memoryId}`),
  memoryVersions: (memoryId: string) => api.get<{ versions: Array<{ version: number; text: string; createdAt?: string }> }>(`${B}/memory/${memoryId}/versions`),
  restoreMemory: (memoryId: string, version: number) => api.post<MemoryRow>(`${B}/memory/${memoryId}/restore`, { version }),
  trustMemory: (memoryId: string) => api.post<MemoryRow>(`${B}/memory/${memoryId}/trust`, {}),

  /** "Wakes up when…" (WS3, /assistant/employee-events) plus last fired / runs today / cost from WS5. */
  subscriptions: (id: string) => api.get<{ subscriptions: Subscription[] }>(`/assistant/employee-events/employees/${id}/subscriptions`),
  subscriptionStats: (id: string) => api.get<{ stats: SubscriptionStats }>(`${B}/${id}/subscription-stats`),
  eventTypes: () => api.get<{ eventTypes: EventType[] }>(`/assistant/employee-events/event-types`),
  createSubscription: (id: string, body: { eventType: string; instruction: string }) => api.post<Subscription>(`/assistant/employee-events/employees/${id}/subscriptions`, body),
  testSubscription: (subId: string) => api.post<Record<string, unknown>>(`/assistant/employee-events/subscriptions/${subId}/test`, {}),
  setSubscriptionStatus: (subId: string, live: boolean) => api.post<Subscription>(`/assistant/employee-events/subscriptions/${subId}/${live ? 'go-live' : 'pause'}`, {}),
  deleteSubscription: (subId: string) => api.delete<{ ok: boolean }>(`/assistant/employee-events/subscriptions/${subId}`),

  promotions: (id: string) => api.get<{ promotions: Promotion[] }>(`${B}/${id}/promotions`),
  decidePromotion: (promotionId: string, accept: boolean) => api.post<{ status: string }>(`${B}/promotions/${promotionId}/decide`, { accept }),
  weeklySample: (id: string) => api.get<WeeklySample>(`${B}/${id}/weekly-sample`),
  reviewSample: (rowId: string, verdict: 'right' | 'wrong') => api.post<{ verdict: string }>(`${B}/weekly-sample/${rowId}/review`, { verdict }),
  dailyDigest: (date?: string) => api.get<DailyDigest>(`${B}/daily-digest`, date ? { date } : undefined),

  sendGuard: () => api.get<SendGuard>(`${B}/send-guard`),
  updateSendGuard: (patch: Partial<SendGuard['settings']>) => api.patch<SendGuard>(`${B}/send-guard`, patch),
  numbers: () => api.get<{ numbers: NumberHealth[] }>(`${B}/number-health`),
  resumeNumber: (id: string) => api.post<{ ok: boolean }>(`${B}/number-health/${id}/resume`, {}),

  /** WS8: a signed link to a browser hold's screenshot (fails until the browser-hands API is on master). */
  screenshotUrl: (screenshotId: string) => api.get<{ url: string }>(`/browser-hands/screenshots/${screenshotId}/url`),
};
