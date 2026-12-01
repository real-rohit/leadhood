import { api } from '../utils/api';

/**
 * AI Tune-up (weekly care of the AI sales assistant) — REST client for
 * `backend/src/modules/ai/tuneup` (`@Controller('ai/tuneup')`, see docs/ai-tuneup.md §4).
 * Read calls need MANAGE_WORKFLOWS (managers included); act calls are owner/admin only and the
 * server answers a readable 403 otherwise (`canAct` on the payload hides the controls).
 */

export type TuneupTaskStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'nothing_to_do';
export type TuneupTaskKind = 'always_on' | 'rotating';
export type TuneupSeverity = 'ok' | 'watch' | 'act';
export type TuneupWeekNo = 1 | 2 | 3 | 4;

/** Every task key the catalogue ships (docs/ai-tuneup.md §2). Web text lives at `webTuneup.task.<key>.*`. */
export const TUNEUP_TASK_KEYS = [
  'label_mistakes',
  'pending_rule_reviews',
  'provider_errors',
  'money_and_cache',
  'offers_and_models',
  'catalogue_gaps',
  'judge_precision',
  'new_mistake_cluster',
  'prompt_hygiene',
  'handoff_health',
  'language_register',
  'followup_effect',
  'segment_accuracy',
  'stage_rule_reverts',
  'call_transcripts_check',
] as const;
export type TuneupTaskKey = (typeof TUNEUP_TASK_KEYS)[number];

/** Health strip tile keys, in display order (docs/ai-tuneup.md §2.5). */
export const HEALTH_TILE_KEYS = [
  'spend',
  'cost_per_reply',
  'cache_hit',
  'mistakes_per_1k',
  'validator_blocked',
  'followups',
  'waiting_on_humans',
] as const;
export type HealthTileKey = (typeof HEALTH_TILE_KEYS)[number];

export interface TuneupChoice {
  key: string;
  /** English label from the catalogue; the web prefers `webTuneup.task.<task>.choice.<key>`. */
  label: string;
}

export interface TuneupOwnerPart {
  questionKey: string;
  choices: TuneupChoice[];
  perItem?: boolean;
  maxItems?: number;
}

export interface TuneupToolRef {
  name: string;
  /** Spends the org's AI budget. */
  costly?: boolean;
  write?: boolean;
}

export interface TuneupProgress {
  done: number;
  target: number;
}

/** One row the automated check produced; task-specific fields, a few are shared. */
export interface TuneupFindingItem {
  id?: string;
  label?: string;
  detail?: string;
  conversationId?: string | null;
  leadId?: string | null;
  mistakeId?: string | null;
  customerText?: string | null;
  aiReplyText?: string | null;
  /** label_mistakes rows as the catalogue names them. */
  customerLine?: string | null;
  aiReply?: string | null;
  description?: string | null;
  clusterKey?: string | null;
  reviewVerdict?: string | null;
  href?: string | null;
  [key: string]: unknown;
}

export interface TuneupFindings {
  computedAt: string;
  severity: TuneupSeverity;
  nothingToDo: boolean;
  summary: string[];
  numbers: Record<string, number | null>;
  items: TuneupFindingItem[];
  progress?: TuneupProgress;
  /** false = the owner question does not apply this week (hidden; Mark done needs no decision). */
  decisionNeeded?: boolean;
  unavailable?: string[];
  nightly?: boolean;
}

/** A task left open in an earlier week (compact row, no actions on this week's page). */
export interface TuneupCarryOver {
  key: string;
  status: TuneupTaskStatus;
  weekStart: string;
}

export interface TuneupDecisionItem {
  id: string;
  choiceKey: string;
}

export interface TuneupDecision {
  choiceKey?: string | null;
  note?: string | null;
  items?: TuneupDecisionItem[];
  byUserId?: string | null;
  via?: 'web' | 'mcp';
  at?: string;
}

export interface TuneupMcpCall {
  tool: string;
  count: number;
}

export interface TuneupResult {
  summary?: string | null;
  /** Server-filled from the MCP audit log; never sent by the agent. */
  mcpCalls?: TuneupMcpCall[];
  at?: string;
}

export interface TuneupTask {
  id: string;
  key: TuneupTaskKey | string;
  kind: TuneupTaskKind;
  position: number;
  status: TuneupTaskStatus;
  estimatedMinutes: number;
  title: string;
  why: string;
  ownerPart: TuneupOwnerPart | null;
  mcpTools: TuneupToolRef[];
  autoCloseWhen?: string;
  nightly?: boolean;
  findings: TuneupFindings | null;
  decision: TuneupDecision | null;
  result: TuneupResult | null;
  runStartedAt: string | null;
  doneBy: 'user' | 'agent' | 'system' | null;
  doneAt: string | null;
}

export type HealthTileDirection = 'up_good' | 'down_good' | 'neutral';
export type HealthTileStatus = 'ok' | 'watch' | 'act' | 'unavailable';

export interface HealthTile {
  key: HealthTileKey | string;
  value: number | null;
  previous: number | null;
  /** `usd`, `pct`, `count`, `per_1k`, `pct_points`… */
  unit: string;
  direction: HealthTileDirection;
  status: HealthTileStatus;
  /** Set when the number depends on a roadmap item not yet on master (e.g. "R2"). */
  availableAfter?: string | null;
  /** Optional free text the server adds (e.g. "pace 72% of cap"). */
  note?: string | null;
}

export interface TuneupRun {
  id: string;
  weekStart: string;
  weekNo: TuneupWeekNo;
  status: 'open' | 'done' | 'skipped';
  healthComputedAt: string | null;
  notifiedAt: string | null;
  remindedAt: string | null;
  completedAt: string | null;
  agentRuns: number;
}

export interface TuneupCurrent {
  run: TuneupRun | null;
  weekNo: TuneupWeekNo;
  weekLabel: string;
  weekStart: string;
  weekEnd: string;
  health: HealthTile[] | Record<string, HealthTile>;
  healthComputedAt: string | null;
  tasks: TuneupTask[];
  carryOver: TuneupCarryOver[];
  guide: string;
  prompt: string;
  mcpConnected: boolean;
  canAct: boolean;
  /** True on `?week=N` previews: catalogue shape only, nothing persisted. */
  preview?: boolean;
}

export interface TuneupHistoryRun {
  id: string;
  weekStart: string;
  weekEnd?: string;
  weekNo: TuneupWeekNo;
  weekLabel?: string;
  status: 'open' | 'done' | 'skipped';
  completedAt: string | null;
  agentRuns: number;
  counts: { done: number; skipped: number; nothingToDo: number; pending: number; total: number };
  health?: HealthTile[] | Record<string, HealthTile> | null;
  healthComputedAt?: string | null;
}

export interface AiTuneupSettings {
  enabled: boolean;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  hour: number;
  recipients: 'owners_admins' | string[];
  whatsapp: boolean;
  notifierInstanceId?: string | null;
  reminder: boolean;
  anchorWeekStart?: string | null;
}

export interface TuneupDecisionPayload {
  choiceKey: string;
  note?: string;
  items?: TuneupDecisionItem[];
}

export type AiMistakeReviewVerdict = 'confirmed' | 'false_positive' | 'unsure';

export interface MistakeContextMessage {
  id: string;
  direction: 'inbound' | 'outbound' | string;
  content: string | null;
  createdAt: string;
  senderName?: string | null;
  isAi?: boolean;
}

/** Server tile keys (AiTuneupHealthService, camelCase) → the keys the web text uses. */
const TILE_KEY_ALIASES: Record<string, HealthTileKey> = {
  costPerReply: 'cost_per_reply',
  cacheHit: 'cache_hit',
  mistakesPer1k: 'mistakes_per_1k',
  validatorBlocked: 'validator_blocked',
  waitingOnHumans: 'waiting_on_humans',
};
const TILE_UNIT_ALIASES: Record<string, string> = { per1k: 'per_1k', usd_per_reply: 'usd' };

/** One server tile in the shape the strip renders (unit / direction / status / R2 note). */
function normaliseTile(raw: Record<string, unknown>): HealthTile {
  const key = String(raw.key ?? '');
  const direction = String(raw.direction ?? 'neutral');
  const status = String(raw.status ?? 'ok');
  const note = typeof raw.note === 'string' ? raw.note : null;
  const unavailable = status === 'na' || status === 'unavailable';
  const afterR2 = !!note && /after R2/i.test(note);
  return {
    key: TILE_KEY_ALIASES[key] ?? key,
    value: typeof raw.value === 'number' ? raw.value : null,
    previous: typeof raw.previous === 'number' ? raw.previous : null,
    unit: TILE_UNIT_ALIASES[String(raw.unit ?? '')] ?? String(raw.unit ?? 'count'),
    direction:
      direction === 'up' || direction === 'up_good'
        ? 'up_good'
        : direction === 'down' || direction === 'down_good'
          ? 'down_good'
          : 'neutral',
    status: unavailable ? 'unavailable' : ((status as HealthTileStatus) ?? 'ok'),
    availableAfter: (raw.availableAfter as string | null | undefined) ?? (unavailable && afterR2 ? 'R2' : null),
    note: unavailable ? null : note,
  };
}

/** Normalises the server's health payload (array or keyed object) into display order. */
export function healthTiles(health: TuneupCurrent['health'] | null | undefined): HealthTile[] {
  if (!health) return [];
  const list = (Array.isArray(health) ? health : Object.values(health)) as unknown as Record<string, unknown>[];
  const order = new Map<string, number>(HEALTH_TILE_KEYS.map((k, i) => [k, i]));
  return list
    .map(normaliseTile)
    .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
}

/** `GET /ai/tuneup/history` answers `{ runs: [...] }` with flat counts; the table wants `counts`. */
interface RawHistoryRun extends Omit<TuneupHistoryRun, 'counts'> {
  counts?: TuneupHistoryRun['counts'];
  done?: number;
  skipped?: number;
  nothingToDo?: number;
  open?: number;
  tasks?: Array<{ key: string; status: string }>;
}

function normaliseHistory(data: { runs?: RawHistoryRun[] } | RawHistoryRun[] | null | undefined): TuneupHistoryRun[] {
  const runs = Array.isArray(data) ? data : (data?.runs ?? []);
  return runs.map((r) => {
    const done = r.counts?.done ?? r.done ?? 0;
    const skipped = r.counts?.skipped ?? r.skipped ?? 0;
    const nothingToDo = r.counts?.nothingToDo ?? r.nothingToDo ?? 0;
    const pending = r.counts?.pending ?? r.open ?? 0;
    const total = r.counts?.total ?? r.tasks?.length ?? done + skipped + nothingToDo + pending;
    return { ...r, counts: { done, skipped, nothingToDo, pending, total } };
  });
}

export function taskCounts(tasks: TuneupTask[] | null | undefined) {
  const list = Array.isArray(tasks) ? tasks : [];
  const c = { done: 0, skipped: 0, nothingToDo: 0, pending: 0, inProgress: 0, total: list.length };
  for (const t of list) {
    if (t.status === 'done') c.done += 1;
    else if (t.status === 'skipped') c.skipped += 1;
    else if (t.status === 'nothing_to_do') c.nothingToDo += 1;
    else if (t.status === 'in_progress') c.inProgress += 1;
    else c.pending += 1;
  }
  return c;
}

/** Tasks that still wait on a person: pending / in progress with a decision to make. */
export function tasksNeedingDecision(tasks: TuneupTask[] | null | undefined): number {
  return (Array.isArray(tasks) ? tasks : []).filter(
    (t) => (t.status === 'pending' || t.status === 'in_progress') && t.ownerPart && !t.decision,
  ).length;
}

export const AI_TUNEUP_QUERY_KEY = ['aiTuneup'] as const;

export const AiTuneupService = {
  current: (opts: { refresh?: boolean; week?: TuneupWeekNo } = {}) =>
    api
      .get<TuneupCurrent>('/ai/tuneup', {
        ...(opts.refresh ? { refresh: 1 } : {}),
        ...(opts.week ? { week: opts.week } : {}),
      })
      // The screens loop over these lists: an answer without them must not crash the page.
      .then((d) => ({
        ...d,
        tasks: Array.isArray(d?.tasks) ? d.tasks : [],
        carryOver: Array.isArray(d?.carryOver) ? d.carryOver : [],
      })),
  history: (weeks = 8) =>
    api
      .get<{ runs?: RawHistoryRun[] } | RawHistoryRun[]>('/ai/tuneup/history', { weeks })
      .then(normaliseHistory),
  prompt: () => api.get<{ prompt: string; mcpConnected: boolean }>('/ai/tuneup/prompt'),
  refreshTask: (key: string) => api.post<TuneupTask>(`/ai/tuneup/tasks/${encodeURIComponent(key)}/refresh`),
  decide: (key: string, body: TuneupDecisionPayload) =>
    api.patch<TuneupTask>(`/ai/tuneup/tasks/${encodeURIComponent(key)}/decision`, body),
  complete: (key: string, summary: string) =>
    api.post<TuneupTask>(`/ai/tuneup/tasks/${encodeURIComponent(key)}/complete`, { summary }),
  skip: (key: string, reason: string) =>
    api.post<TuneupTask>(`/ai/tuneup/tasks/${encodeURIComponent(key)}/skip`, { reason }),
  settings: () => api.get<AiTuneupSettings>('/ai/tuneup/settings'),
  updateSettings: (patch: Partial<AiTuneupSettings>) =>
    api.put<AiTuneupSettings>('/ai/tuneup/settings', patch),
  /** Owner label on one AI mistake (label_mistakes rows). */
  reviewMistake: (id: string, reviewVerdict: AiMistakeReviewVerdict) =>
    api.patch<unknown>(`/ai/mistakes/${encodeURIComponent(id)}`, { reviewVerdict }),
  /** The customer line, the AI reply and a few messages around them. */
  mistakeContext: (id: string) =>
    api.get<{ messages: MistakeContextMessage[] }>(`/ai/mistakes/${encodeURIComponent(id)}/context`),
};

export default AiTuneupService;
