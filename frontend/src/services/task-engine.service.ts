import { api } from '../utils/api';
import type { AppLanguage } from '@/i18n/languages';

/** Task Engine (factory FMS) — worker side. See docs/task-engine-plan.md. */

export type WorkKind = 'fms' | 'checklist' | 'delegation' | 'material' | 'lead' | 'decision';
export type ScoreColour = 'green' | 'yellow' | 'red';
export type ProofType = 'none' | 'photo' | 'number';
export type NotRequiredStatus = 'pending' | 'approved' | 'rejected' | 'escalated' | 'withdrawn';

export interface NotRequiredRecord {
  status: NotRequiredStatus;
  reason: string;
  note?: string | null;
  by: string;
  at: string;
  movedOn: boolean;
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

/** Where a found item is now: its open step, who has it, and the step's state. */
export interface BlockNow {
  stepName: string | null;
  chainName: string | null;
  /** What one item of the chain is called ("Block", "Order"…); null = generic. */
  subjectLabel: string | null;
  state: 'waiting' | 'planned' | 'held' | 'todo' | 'in_progress' | 'blocked';
  /** "YYYY-MM-DD" when planned. */
  plannedFor: string | null;
  since: string | null;
  people: string[];
}

export interface BlockSearchResult {
  instanceId: string;
  blockNumber: string | null;
  status: string;
  startedAt: string;
  /** null = no open task (done, moved out, split, or between steps); missing on old servers. */
  now?: BlockNow | null;
}

export type RemarkOnDone = 'off' | 'optional' | 'required';

export interface DelegationCardFlow {
  remarkOnDone: RemarkOnDone;
  followUpOnDone: boolean;
  canAskTime: boolean;
  canUpdate: boolean;
  timeAsk: { state: 'pending' | 'approved' | 'rejected'; dueAt: string; reason: string; note: string | null } | null;
  sentBack: { note: string | null; at: string } | null;
  lastUpdate: { note: string; at: string } | null;
}

/** Worker buttons the owner can rename / hide on chain steps (settings.workerButtons). */
export type WorkerButtonKey = 'done' | 'notRequired' | 'helpSlip' | 'ask' | 'newDate';

export interface WorkerButtons {
  /** The owner's own names; '' = the built-in name in the reader's language. */
  labels: Record<WorkerButtonKey, string>;
  hidden: Exclude<WorkerButtonKey, 'done'>[];
}

/** "New date" on a chain step: the doer asks, the chain's PC says yes or no. */
export interface StepNewDate {
  canAsk: boolean;
  ask: { state: 'pending' | 'approved' | 'rejected'; dueAt: string; reason: string; note: string | null } | null;
  /** How many times this step's date has moved. */
  changes: number;
}

export interface MyWorkCard {
  id: string;
  kind: WorkKind;
  title: string;
  description: string | null;
  stepName: string | null;
  /** Which chain the step belongs to (an org may run many). */
  chainName: string | null;
  /** Owner groups of its chain or checklist. */
  groupIds: string[];
  /** What one item of the chain is called ("Block", "Order"…) — from the chain, never code. */
  subjectLabel: string | null;
  blockNumber: string | null;
  /** The owner's chosen start-form answers for the item (old: up to 2 bare values). */
  info: string[];
  /** Every chosen start-form question with its label (max 8); missing on old servers. */
  details?: { key: string; label: string; value: string }[];
  arrivedAt: string | null;
  instanceId: string | null;
  status: 'todo' | 'in_progress' | 'blocked';
  dueAt: string | null;
  createdAt: string;
  isLate: boolean;
  lateLabel: string | null;
  shared: boolean;
  proofType: ProofType;
  /** Done = fill a form (delegation / checklist with a form, a missing-info fix). */
  hasForm?: boolean;
  canSkip: boolean;
  /** Decision at a step: the card asks to choose the next step. */
  isDecision?: boolean;
  notRequired: { status: NotRequiredStatus; reason: string } | null;
  sideTask: boolean;
  /** Missed task → DoubleTick fallback went to the customer (ISO time), else null. */
  fallbackSentAt?: string | null;
  givenBy: string | null;
  checklist: { frequencyKind: ChecklistFrequencyKind | null; department: string | null } | null;
  delegation: { colour: ScoreColour; dueChangeCount: number } | null;
  /** Delegation after it is given: what Done asks, more time, updates, sent back. */
  delegationFlow?: DelegationCardFlow | null;
  priority?: TaskPriority;
  attachments?: DelegationAttachment[];
  lead: { id: string; name: string | null } | null;
  lastStep: { title: string; at: string; by: string | null; skipped: boolean; day: string } | null;
  /** The newest help slip raised on this work: its status shows on the card. */
  helpSlip?: CardHelpSlip | null;
  /** Put on a day by a planner: the day, its place in that day, lot and shift. */
  planned?: PlannedInfo | null;
  /** "I'm doing it": who took this shared task, until when. */
  claim?: { by: string; name: string | null; until: string } | null;
  /** Shared chain task on a step with "I'm doing it" hours. */
  canClaim?: boolean;
  /** Chain steps: the owner's button names and hidden buttons; missing on old servers. */
  buttons?: WorkerButtons | null;
  /** The owner pinned this chain to the top of the list. */
  pinned?: boolean;
  /** Chain steps with "new date" on. */
  newDate?: StepNewDate | null;
}

export interface PlannedInfo {
  date: string;
  order: number;
  batch: string | null;
  shift: string | null;
  note: string | null;
}

export interface CardHelpSlip {
  id: string;
  status: 'open' | 'answered';
  problem: string | null;
  /** The solution number the answerer picked (1-based), if any. */
  chosen: number | null;
  answer: string | null;
  at: string;
}

export interface NotRequiredPending {
  taskId: string;
  title: string;
  reason: string;
  note: string | null;
  byName: string;
  at: string;
  status: NotRequiredStatus;
  movedOn: boolean;
}

export interface MyWorkHelpSlip {
  id: string;
  title: string;
  description: string | null;
  /** Help Slip v2: the doer's problem and own solutions (null on old slips). */
  problem: string | null;
  solutions: string[] | null;
  categoryLabel: string | null;
  raisedByName: string | null;
  parentTaskId: string | null;
  createdAt: string;
  dueAt: string | null;
  isLate: boolean;
}

export interface MyWork {
  counts: {
    late: number;
    today: number;
    upcoming: number;
    blocked: number;
    dueToday: number;
    doneToday: number;
    helpSlipsOpen: number;
  };
  week: {
    start: string;
    plan: number;
    done: number;
    late: number;
    notDonePct: number | null;
    latePct: number | null;
    colour: ScoreColour | null;
    lateColour: ScoreColour | null;
  };
  tasks: MyWorkCard[];
  helpSlips: MyWorkHelpSlip[];
  notRequiredPending: NotRequiredPending[];
  canDecideNotRequired: boolean;
  cameraOnly: boolean;
  /** Owner groups these cards are in, for the filter. */
  groups: { id: string; name: string; color: string | null; includes?: string[] }[];
  endOfDay: string;
}

export type NextPreview =
  | { kind: 'end' | 'stop' | 'none'; dependsOnAnswer: boolean }
  | {
      kind: 'step';
      dependsOnAnswer: boolean;
      stepName: string;
      peopleIds: string[];
      people: string[];
      within: string | null;
    };

export interface TaskDetail {
  /** `fms` = a chain step; `form` = any other task that carries a form. */
  kind?: 'fms' | 'form';
  task: {
    id: string;
    title: string;
    status: 'todo' | 'in_progress' | 'blocked';
    dueAt: string | null;
    createdAt: string;
    isLate: boolean;
    lateLabel: string | null;
    block: { reason?: string; need?: string; etaDays?: number | null } | null;
    shared: boolean;
    sideTask: boolean;
    notRequired: NotRequiredRecord | null;
    isDecision: boolean;
    /** The group / chain whose calendar this deadline counts on; null = the org's. */
    calendarFrom?: string | null;
    /** A form task: what the giver wrote. */
    description?: string | null;
  };
  step: {
    key: string;
    name: string;
    proof: 'form' | 'photo' | 'none';
    skipMode: StepSkipMode;
    kittingItems: string[];
    kittingDone: string[];
    number: number;
    total: number;
  };
  block: {
    label: string | null;
    number: string;
    instanceId: string;
    arrivedAt: string;
    info: { key: string; label: string; value: string }[];
  };
  forms: {
    id: string;
    name: string;
    published: boolean;
    prefill: Record<string, unknown>;
    /** Answers the system filled (the item, its copied answers): read-only, sent as filled. */
    locked?: string[];
    /** Locked answers the item card already shows: not drawn again. */
    hidden?: string[];
    /** Missing info: this saved slip is fixed in place. */
    edit?: { submissionId: string } | null;
    next: NextPreview;
  }[];
  /** A decision task: pick the next step instead of filling a form. */
  decision: {
    suggested: string | null;
    options: { key: string; name: string; suggested: boolean; back: boolean }[];
    answers: { label: string; value: string }[];
    autoAt: string | null;
  } | null;
  /** Owner / PC (owner's setting): send the block to another step. */
  moveBlock: { reasons: string[]; steps: { key: string; name: string }[] } | null;
  skipReasons: string[];
  helpReasons: string[];
  /** The owner's button names and hidden buttons for this chain; missing on old servers. */
  buttons?: WorkerButtons;
  newDate?: StepNewDate | null;
  cameraOnly: boolean;
  notRequiredNeedsConfirm: boolean;
  notRequiredWaits: boolean;
}

export type StepSkipMode = 'allowed' | 'confirm_first' | 'off';

// ---------------------------------------------------------------------------
// Owner settings, chain, go-live, board, journey
// ---------------------------------------------------------------------------

export type RuleOp = 'eq' | 'neq' | 'in' | 'truthy' | 'falsy';

export interface NextRule {
  when: { formId?: string; field?: string; op?: RuleOp; value?: string | string[] } | null;
  go: string;
}

export interface StepPickUp {
  on: boolean;
  fromStepKeys: string[];
  userIds: string[];
  roles: ('owner' | 'admin' | 'manager' | 'agent')[];
}

export interface PickUpBoard {
  steps: {
    templateId: string;
    templateName: string;
    stepKey: string;
    stepName: string;
    fromSteps: { key: string; name: string }[];
    items: { instanceId: string; number: string; atStepKey: string; atStepName: string; waitingSince: string | null }[];
    total: number;
  }[];
}

export interface StepFormsView {
  instanceId: string;
  templateId: string;
  steps: {
    stepKey: string;
    stepName: string;
    isCurrent: boolean;
    missing: boolean;
    forms: { id: string; name: string }[];
    slips: { submissionId: string; formId: string; at: string; editedAt: string | null; by: string | null; edits: number }[];
    canFill: boolean;
    canEdit: boolean;
  }[];
}

export interface StepFillView {
  stepKey: string;
  stepName: string;
  blockNumber: string;
  form: { id: string; name: string; fields: import('@/components/operations/ops-field-types').OpsFieldDefinition[] };
  prefill: Record<string, unknown>;
  locked: string[];
  hidden: string[];
  submissionId?: string;
  payload?: Record<string, unknown>;
}

export interface SlipChanges {
  submissionId: string;
  edits: { at: string; by: string | null; changes: { key: string; label: string; from: string; to: string }[] }[];
}

export interface ProcessStep {
  id: string;
  key: string;
  name: string;
  seq: number;
  formIds: string[];
  assigneeMode: 'anyone' | 'load' | 'fixed';
  assigneeUserIds: string[];
  slaHours: number | null;
  slaFrom: 'chain_start' | 'prev_done' | 'step_done';
  slaAnchorStepKeys: string[];
  proof: 'form' | 'photo' | 'none';
  skipMode: StepSkipMode;
  kittingItems: string[];
  nextRules: NextRule[];
  active: boolean;
  /** A chosen person picks the next step here (null = rules decide). */
  decision: StepDecision | null;
  /** Forms taken off the step that still close tasks opened before. */
  retiredForms: { formId: string; at: string }[];
  /** After this step: wait until a planner puts the item on a day (null = start at once). */
  planning?: StepPlanning | null;
  /** Most per day on this step (planners are warned over it); null = no limit. */
  dailyLimit?: number | null;
  /** "I'm doing it" hours on shared tasks; null = off. */
  claimHours?: number | null;
  /** "How to do it" shown to the worker. */
  instructions?: string | null;
  /** Who handles which blocks here ([] = everyone sees every block). */
  doerRules?: DoerRule[];
  doerRulesMode?: 'show' | 'assign';
  /** 'everyone' | 'managers' | a user id. */
  unmatchedTo?: string;
  /** "Done when": the task stays open until these hold on the item (null = off). */
  gate?: StepGate | null;
  /** Verify step: who may fill it, never the proof filler (null = off). */
  verify?: StepVerify | null;
  /** Pick-up step: its people take a waiting item from these steps (Dressing from Gantry). */
  pickUp?: StepPickUp | null;
}

export type GateOp = 'gte' | 'gt' | 'lte' | 'lt' | 'eq' | 'neq' | 'truthy' | 'falsy';

export interface GateCondition {
  field: string;
  op: GateOp;
  value?: number | string | boolean;
  valueField?: string;
}

export interface StepGate {
  on: boolean;
  all: GateCondition[];
}

export interface StepVerify {
  on: boolean;
  userIds: string[];
  roles: ('owner' | 'admin' | 'manager' | 'agent')[];
  notSameAsStepKey: string | null;
}

export interface ChildChain {
  formId: string;
  templateId: string;
}

export interface RecordsRow {
  id: string;
  recordId: string | null;
  number: string | null;
  status: 'running' | 'done' | 'split' | 'stopped';
  startedAt: string;
  endedAt: string | null;
  values: Record<string, string | number | boolean | null>;
  currentStep: { key: string; name: string } | null;
  doers: string[];
  pendingSince: string | null;
  dueAt: string | null;
  nextAction: { step: string; doers: string[] } | null;
}

export interface RecordsBoard {
  chain: { id: string; name: string; subjectLabel: string | null; startFormId: string | null };
  columns: { key: string; label: string }[];
  steps: { key: string; name: string; pending: number }[];
  total: number;
  rows: RecordsRow[];
}

export interface RecordPage {
  id: string;
  chain: { id: string; name: string; subjectLabel: string | null };
  number: string | null;
  status: string;
  startedAt: string;
  endedAt: string | null;
  record: {
    id: string;
    formId: string;
    formName: string | null;
    submittedBy: string | null;
    createdAt: string;
    updatedAt: string;
    fields: { key: string; label: string; type: string; fields?: unknown[] }[];
    payload: Record<string, unknown>;
  } | null;
  currentStep: {
    key: string;
    name: string;
    verify: boolean;
    doneWhen: { text: string; met: boolean }[];
  } | null;
  history: {
    step: string | null;
    status: string;
    by: string | null;
    createdAt: string;
    completedAt: string | null;
    dueAt: string | null;
  }[];
  notes: { event: string; note: string | null; createdAt: string }[];
  linkedEntries: {
    id: string;
    formId: string;
    formName: string;
    fields: { key: string; label: string; type: string }[];
    payload: Record<string, unknown>;
    submittedBy: string | null;
    createdAt: string;
    edited: boolean;
  }[];
  parent: { id: string; chain: string; status: string; number: string | null } | null;
  linkedRecords: { id: string; chain: string; status: string; currentStep: string | null; number: string | null }[];
  /** Forms that link to this record; currentStep = they move its open step. */
  actions: { formId: string; formName: string; linkKey: string; currentStep: boolean }[];
  stockHeld: {
    id: string;
    itemId: string;
    itemName: string;
    unit: string;
    qty: number;
    status: 'reserved' | 'released' | 'used';
    createdAt: string;
    releasedAt: string | null;
    releaseReason: string | null;
  }[];
}

export interface ChainStarter {
  key: string;
  name: string;
  description: string;
  forms: string[];
  chains: { name: string; steps: string[] }[];
}

export interface StarterInstall {
  starter: string;
  ok: boolean;
  problems: { where: string; problem: string; fix: string }[];
  forms: { name: string; fields: string[] }[];
  chains: { name: string; steps: string[]; childChains: string[] }[];
  clashes: { forms: string[]; chains: string[] };
  applied: boolean;
  chainIds?: Record<string, string>;
}

export interface DoerRuleCondition {
  field: string;
  op?: 'in' | 'eq' | 'neq';
  values: string[];
}

export interface DoerRule {
  userId: string;
  when: DoerRuleCondition[];
}

export interface DoerRuleField {
  key: string;
  label: string;
  type: string;
  options: string[];
  /** options = the form's own list; answers = values seen on blocks so far. */
  source: 'options' | 'answers';
}

export interface DoerRulesPreview {
  openBlocks: number;
  hasRules: boolean;
  unmatched: number;
  unmatchedTo: string;
  people: { userId: string; name: string; blocks: number }[];
}

export interface StepPlanning {
  on: boolean;
  /** after_form = form first, then wait; instead_of_form = wait as soon as it arrives. */
  mode?: 'after_form' | 'instead_of_form';
  /** Empty = the step's people. */
  plannerUserIds: string[];
  /** Next step keys (and @end / @stop); empty = any other active step + @end. */
  options: string[];
  pickPerson: boolean;
  shifts: string[];
  remindAfterDays: number | null;
}

// --- Planning: items wait in a "To plan" list until a planner puts them on a day ---

export interface PlanningList {
  templateId: string;
  chainName: string;
  subjectLabel: string | null;
  stepId: string;
  stepKey: string;
  stepName: string;
  count: number;
  oldestDays: number | null;
}

export interface PlanningOption {
  key: string;
  name: string | null;
  end: boolean;
  dailyLimit: number | null;
  people: { id: string; name: string }[];
  /** Next 14 days' load, by YYYY-MM-DD. */
  planned: Record<string, number>;
}

export interface PlanningItem {
  taskId: string;
  instanceId: string;
  number: string | null;
  info: { key: string; label: string; value: string }[];
  since: string;
  waitingDays: number;
  arrivedAt: string;
  /** YYYY-MM-DD from the start form's date question (e.g. arrival), when filled. */
  ageDate?: string | null;
  suggested: string | null;
  /** Marked urgent by a planner: first in the list, urgent on every step. */
  urgent?: boolean;
}

export type PlanningListDetail =
  | { allowed: false }
  | {
      allowed: true;
      chainName: string;
      subjectLabel: string | null;
      stepId: string;
      stepKey: string;
      stepName: string;
      today: string;
      /** The start form's date question the age comes from; null = none. */
      ageField?: { key: string; label: string } | null;
      pickPerson: boolean;
      shifts: string[];
      options: PlanningOption[];
      items: PlanningItem[];
    };

export interface PlanOverLimit {
  ok: false;
  needsConfirm: true;
  limit: number;
  already: number;
  adding: number;
  stepName: string;
  date: string;
}

export interface PlanDayCount {
  date: string;
  count: number;
  /** plan-open: which step (several steps at once). */
  stepName?: string;
}

export type PlanResult =
  | { ok: true; planned: number; skipped: string[]; preview?: PlanDayCount[] }
  | PlanOverLimit;

export interface OpenWorkItem {
  taskId: string;
  title: string;
  number: string | null;
  chainName: string;
  templateId: string;
  stepId: string;
  stepName: string;
  dailyLimit: number | null;
  dueAt: string | null;
  urgent: boolean;
  people: { id: string; name: string }[];
  stepPeople: string[];
  openedAt: string;
  info: { key: string; label: string; value: string }[];
  /** Steps done (with when) and the steps after this one, in chain order. */
  path: { done: { stepName: string; at: string | null }[]; next: string[] };
}

export interface WorkTeam {
  id: string;
  name: string;
  color: string | null;
  note: string | null;
  leadUserId: string | null;
  leadName: string | null;
  members: { id: string; name: string }[];
}

export interface TeamHandles {
  stepIds: string[];
  checklistIds: string[];
  formIds: string[];
}

export type RoleFlag =
  | 'getsWork'
  | 'toldWhenLate'
  | 'canEditTeam'
  | 'seesTeamWork'
  | 'canReassign'
  | 'canDecide'
  | 'canFillForTeam';

export interface TeamRole {
  id: string;
  key: string;
  name: string;
  getsWork: boolean;
  toldWhenLate: boolean;
  canEditTeam: boolean;
  seesTeamWork: boolean;
  canReassign: boolean;
  canDecide: boolean;
  canFillForTeam: boolean;
  builtIn: boolean;
}

export interface TeamOverviewMember {
  id: string;
  /** Role key in this team (worker by default). */
  role: string;
  name: string;
  open: number;
  late: number;
  doneToday: number;
  onLeave: boolean;
  backupName: string | null;
}

export interface TeamOverview {
  id: string;
  name: string;
  color: string | null;
  note: string | null;
  shift: string | null;
  dailyCapacity: number | null;
  leadUserId: string | null;
  leadName: string | null;
  handles: TeamHandles;
  handled: { steps: { id: string; name: string }[]; checklists: { id: string; name: string }[]; forms: { id: string; name: string }[] };
  open: number;
  late: number;
  doneToday: number;
  onTimePct: number | null;
  members: TeamOverviewMember[];
}

export interface TeamsOverview {
  roles: TeamRole[];
  summary: { teams: number; open: number; late: number; noTeam: number };
  teams: TeamOverview[];
  noTeam: { id: string; name: string; role: string }[];
}

export interface TeamWorkItem {
  taskId: string;
  title: string;
  kind: string;
  status: string;
  dueAt: string | null;
  plannedFor: string | null;
  late: boolean;
  urgent: boolean;
  who: string | null;
}

export type PlanEntryKind = 'form' | 'task' | 'checklist' | 'route';

export interface PlanEntryPayload {
  formId?: string;
  checklistId?: string;
  checklistAction?: 'start' | 'pause' | 'stop' | 'handover';
  taskIds?: string[];
  stages?: { stepKey: string; date: string; userIds: string[] }[];
  templateId?: string;
  proofType?: 'none' | 'photo' | 'number';
  time?: string;
}

export interface PlanEntryRepeat {
  every: 'daily' | 'weekly';
  weekdays?: number[];
  until?: string | null;
}

export interface PlanEntry {
  id: string;
  kind: PlanEntryKind;
  title: string;
  note: string | null;
  /** The day this copy shows on (repeats show on each day). */
  day: string;
  date: string;
  endDate: string | null;
  teamId: string | null;
  teamName: string | null;
  userIds: string[];
  people: { id: string; name: string }[];
  payload: PlanEntryPayload;
  repeat: PlanEntryRepeat | null;
  status: 'planned' | 'done' | 'cancelled';
}

export interface PlanEntryInput {
  kind?: PlanEntryKind;
  title?: string;
  note?: string | null;
  date?: string;
  endDate?: string | null;
  teamId?: string | null;
  userIds?: string[];
  payload?: PlanEntryPayload;
  repeat?: PlanEntryRepeat | null;
}

export interface PlanOpenBody {
  taskIds: string[];
  date: string;
  spread?: boolean;
  assigneeUserIds?: string[];
  note?: string;
  dryRun?: boolean;
}

export interface PlanStepLoad {
  stepId: string;
  stepName: string;
  chainName: string;
  dailyLimit: number | null;
  /** YYYY-MM-DD → items planned that day. */
  days: Record<string, number>;
}

export interface PlanBody {
  taskIds: string[];
  toStepKey: string;
  date: string;
  assigneeUserIds?: string[];
  batch?: string;
  shift?: string;
  note?: string;
  force?: boolean;
  /** Auto-plan: fill days from `date` up to the daily limit. */
  spread?: boolean;
  dryRun?: boolean;
}

export interface PlanCalendarItem {
  taskId: string;
  date: string;
  order: number;
  number: string | null;
  chainName: string;
  templateId: string;
  stepId: string;
  stepName: string;
  status: string;
  started: boolean;
  /** Planned for a past day and still not done. */
  missed?: boolean;
  urgent?: boolean;
  /** Done: on its planned day (true) or a later day (false). */
  doneOnDay?: boolean | null;
  people: { id: string; name: string }[];
  doneBy: string | null;
  batch: string | null;
  shift: string | null;
  note: string | null;
  canChange: boolean;
}

export interface PlanCalendar {
  from: string;
  to: string;
  today: string;
  items: PlanCalendarItem[];
  /** Plan vs actual per day (YYYY-MM-DD). */
  summary?: Record<string, PlanDaySummary>;
  /** Missed in the last 30 days, whatever week is shown. */
  missed?: PlanCalendarItem[];
  /** Planned per step per day against its daily limit. */
  load?: PlanStepLoad[];
}

export interface PlanDaySummary {
  planned: number;
  done: number;
  doneLater: number;
  skipped: number;
  open: number;
  missed: number;
}

export interface StepDecision {
  on: boolean;
  mode: 'after_form' | 'instead_of_form';
  deciderUserIds: string[];
  options: string[];
  slaHours: number | null;
  autoAfterHours: number | null;
  allowBackward: boolean;
}

export type ImpactKind = 'deadline' | 'form_removed' | 'people_removed' | 'step_off' | 'step_delete';
export type ImpactApply = Partial<Record<ImpactKind, string>>;
export interface StepImpact {
  openTasks: number;
  effects: {
    kind: ImpactKind;
    count: number;
    detail: string;
    choices: { value: string; label: string; default?: true }[];
  }[];
}

export type HealthSeverity = 'blocker' | 'warning' | 'info';
export interface HealthCheck {
  id: string;
  kind: string;
  severity: HealthSeverity;
  title: string;
  count: number;
  stepKey?: string;
  formId?: string;
  sample: { taskId?: string; block?: string; label?: string }[];
  fix?: {
    kind: 'move_tasks' | 'resync_people' | 'keep_old_form' | 'replay_slips' | 'close_tasks' | 'open_step' | 'open_form';
    options?: { value: string; label: string }[];
  };
}

export interface ChainChange {
  id: string;
  action: string;
  stepKey: string | null;
  actorName: string | null;
  via: 'web' | 'mcp' | 'system';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  effects: Record<string, unknown>;
  undoneAt: string | null;
  createdAt: string;
  canUndo: boolean;
}

/** A form the owner makes a button on the Tasks page for a chain (entry-points plan). */
export interface ProcessEntryPoint {
  formId: string;
  label: string | null;
  canStart: boolean;
  /** null = the form's own audience. */
  audience: { mode: 'all' | 'roles' | 'users'; roles?: ('agent' | 'manager')[]; userIds?: string[] } | null;
  entriesScope: 'own' | 'all';
  showMine: boolean;
}

export interface ProcessTemplate {
  id: string;
  name: string;
  kind: 'fms' | 'checklist';
  startFormId: string | null;
  subjectKeyField: string | null;
  subjectLabel: string | null;
  /** Other start-form keys that also name an item (group step updates). */
  altKeyFields?: string[];
  /** Regex that finds the item number in a group message; null = any word with a digit. */
  referencePattern?: string | null;
  infoFields: string[];
  entryPoints: ProcessEntryPoint[];
  /** Owner groups (WorkGroup ids). */
  groupIds: string[];
  /** The group whose settings this chain follows when it is in several (G4). */
  primaryGroupId?: string | null;
  /** Child chain per linked entry (one sample approval per lot). */
  childChains?: ChildChain[];
  /** Records board columns (start-form question keys; empty = info fields). */
  boardColumns?: string[];
  /** Start rule: only start-form entries filled inside these forms start an item (empty = all). */
  startFromFormIds?: string[];
  active: boolean;
  steps: ProcessStep[];
  /** Step forms that cannot say which item they are about — their entries move nothing. */
  unlinkedForms: { stepKey: string; stepName: string; formId: string; formName: string }[];
}

/** The owner's own grouping of chains and checklists — any name, any meaning. */
export interface WorkGroup {
  id: string;
  name: string;
  color: string | null;
  parentId: string | null;
  sortOrder: number;
  /** "Factory › Cutting" */
  path: string;
  chains: number;
  checklists: number;
}

export type WorkGroupInput = Partial<Pick<WorkGroup, 'name' | 'color' | 'parentId' | 'sortOrder'>>;

export interface LadderStep {
  afterHours: number;
  notify: ('assignee' | 'users')[];
  userIds?: string[];
  channels: ('inapp' | 'whatsapp')[];
}

export type TaskEngineLanguage = AppLanguage;

export interface TaskEngineLanguageInfo {
  /** What this person reads: own choice, else the org default. */
  language: TaskEngineLanguage;
  mine: TaskEngineLanguage | null;
  orgDefault: TaskEngineLanguage;
}

export interface QuestionReceiver {
  kind: 'assigner' | 'pc' | 'owner' | 'users';
  /** Only for kind 'users'. */
  userIds?: string[];
}
export type AskChannel = 'app' | 'web' | 'whatsapp';
/** Worker questions (docs/task-engine-questions-plan.md) — every option is the owner's. */
export interface QuestionSettings {
  enabled: boolean;
  askModes: ('route' | 'pick')[];
  pickFrom: { anyone: boolean; roles: ('owner' | 'admin' | 'manager' | 'pc')[]; userIds: string[] };
  routeOrder: QuestionReceiver[];
  allowGeneralInquiry: boolean;
  inquiryTargets: QuestionReceiver[];
  inquiryDelivery: 'all' | 'worker_picks' | 'sequence';
  askChannels: AskChannel[];
  answerChannels: ('inapp' | 'whatsapp')[];
  alertChannels: ('inapp' | 'whatsapp')[];
  allowPhoto: boolean;
  allowVoice: boolean;
  answerWithinHours: number;
  fallbackChain: QuestionReceiver[];
  remindPcWhenTaskLate: boolean;
  autoCloseAfterDays: number;
}

export interface TaskEngineSettings {
  /** Org default language for Task Engine screens and WhatsApp. */
  language: TaskEngineLanguage;
  escalationLadder: LadderStep[];
  questions: QuestionSettings;
  helpSlip: {
    reasons: string[];
    routeToUserIds: string[];
    escalateAfterHours: number;
    escalateToUserIds: string[];
    categories: HelpSlipCategory[];
    digestTimes: string[];
    requireSolutions: number;
    allowNoIdea: boolean;
  };
  skipReasons: string[];
  notifierInstanceId: string | null;
  alerts: {
    morningDigestAt: string;
    eveningSummaryAt: string;
    maxPerUserPerDay: number;
    newTask: boolean;
    late: boolean;
    helpSlip: boolean;
    exemptFromDailyLimit: boolean;
  };
  workingDays: number[];
  holidays: { date: string; label?: string }[];
  leaves: { userId: string; from: string; to: string; backupUserId?: string | null }[];
  /** testUserIds null = never set (names with "tester" are treated as test accounts). */
  roles: { pcUserIds: string[]; testUserIds?: string[] | null };
  talkMessage?: { template: string | null; targetDivisor: number; targetMin: number };
  score: {
    kinds: Record<WorkKind, boolean>;
    weekStartsOn: number;
    thresholds: { greenMin: number; yellowMin: number };
    graceMinutes: number;
  };
  notRequired: {
    needsConfirm: boolean;
    confirmUserIds: string[];
    whilePending: 'open_next' | 'wait';
    noReplyAfterHours: number;
    noReplyAction: 'auto_approve' | 'escalate';
    escalateToUserIds: string[];
  };
  proof: { cameraOnly: boolean };
  delegation: {
    yellowAfterChanges: number;
    redAfterChanges: number;
    overdueIsRed: boolean;
    freezeOnDone: boolean;
    defaultTime: string;
    remarkOnDone: RemarkOnDone;
    followUpOnDone: boolean;
    giverCheck: boolean;
    doerAsksTime: boolean;
    progressUpdates: boolean;
    dueRequired: boolean;
    noDueRemindDays: number;
  };
  checklist: { expireDaily: boolean };
  commitment: { lockOnSign: boolean; editorUserIds: string[]; reasonRequired: boolean };
  whatsappReplies: {
    enabled: boolean;
    testUserIds: string[];
    undoMinutes: number;
    photoWindowMinutes: number;
    failReplyCooldownMinutes: number;
  };
  hold: { reasons: HoldReason[] };
  /** Who may send a block to another step by hand, and the reasons offered. */
  moveBlock: { reasons: string[]; by: HoldWho };
  /** Who may fill a step's missing form or fix a filled one from the item's journey. */
  stepData: { by: HoldWho; stepDoers: boolean };
  /** Who may do what (Settings → Permissions). The owner always may and alone changes it. */
  access: Record<AccessArea, HoldWho>;
}

export interface SetupChange {
  id: string;
  scope: 'chain' | 'group' | 'settings' | 'checklist' | 'bulk';
  action: string;
  targetName: string | null;
  stepKey: string | null;
  actorName: string | null;
  via: 'web' | 'mcp' | 'system';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  effects: Record<string, unknown>;
  undoneAt: string | null;
  createdAt: string;
  canUndo: boolean;
}

export interface BulkSwitch {
  dryRun: boolean;
  on: boolean;
  chains: { id: string; name: string; running: number; open: number }[];
  unchanged: number;
  running: number;
  open: number;
}
export interface CopyPerson {
  userId: string;
  name: string | null;
  usedIn: string[];
}

export interface GroupNumbers {
  chains: number;
  chainsOn: number;
  checklists: number;
  running: number;
  open: number;
  late: number;
  blocked: number;
  held: number;
  decisions: number;
  blockers: number;
  warnings: number;
  notDonePct: number | null;
  latePct: number | null;
}
export interface GroupCard extends GroupNumbers {
  id: string;
  name: string | null;
  path: string | null;
  color: string | null;
  parentId: string | null;
}
export interface GroupDetail {
  group: { id: string; name: string | null; path: string | null; color: string | null; parentId: string | null };
  numbers: GroupNumbers;
  subGroups: (GroupNumbers & { id: string; name: string })[];
  chains: { id: string; name: string; active: boolean; running: number; open: number; late: number; blockers: number; warnings: number }[];
  tasks: {
    id: string;
    title: string;
    kind: string | null;
    status: string;
    dueAt: string | null;
    isLate: boolean;
    blockNumber: string | null;
    chainName: string | null;
    holder: string | null;
  }[];
  people: { userId: string; name: string | null; open: number; late: number }[];
}

/** Settings a group or chain may override; the rest are org-wide. */
export const CASCADE_SETTING_KEYS = [
  'workingDays',
  'holidays',
  'escalationLadder',
  'roles',
  'notifierInstanceId',
  'hold',
  'skipReasons',
  'moveBlock',
  'stepData',
  'notRequired',
  'helpSlip',
  'questions',
  'workerButtons',
  'alerts',
] as const;
/** Alert switches a group / chain may set on its own (the rest of `alerts` is org only). */
export const CASCADE_ALERT_KEYS = ['newTask', 'late', 'helpSlip', 'exemptFromDailyLimit'] as const;
export type CascadeAlertKey = (typeof CASCADE_ALERT_KEYS)[number];
export type CascadeSettingKey = (typeof CASCADE_SETTING_KEYS)[number];
export interface SettingsScope {
  target: { kind: 'org' | 'group' | 'chain'; id: string | null; name: string | null };
  /** What it runs on (org + overrides). */
  settings: TaskEngineSettings;
  /** Overridden keys → the group or chain they come from. */
  sources: Partial<Record<string, { level: 'group' | 'chain'; id: string; name: string }>>;
  /** Keys this group / chain overrides itself. */
  overrides: Partial<Omit<TaskEngineSettings, 'alerts'>> & {
    alerts?: Partial<Record<CascadeAlertKey, boolean>>;
  };
}

export const ACCESS_AREAS = [
  'chains',
  'groups',
  'settings',
  'checklists',
  'forms',
  'health',
  'delegate',
  'followUp',
  'reassign',
  'questions',
  'history',
  'historyAll',
] as const;
export type AccessArea = (typeof ACCESS_AREAS)[number];
export interface MyAccess {
  isOwner: boolean;
  areas: Record<AccessArea, boolean>;
}

export type HoldGroup = 'customer' | 'material' | 'machine' | 'owner' | 'other';
export interface HoldWho {
  roles: ('owner' | 'admin' | 'manager' | 'pc')[];
  userIds: string[];
  /** Everyone in the org (workers too). */
  everyone?: boolean;
  /** Team role keys: anyone holding one in any team. */
  teamRoles?: string[];
  /** Member templates: anyone following one (Permissions only). */
  templateIds?: string[];
}
/** An owner-defined reason to park a block at its step (Hold & Release). */
export interface HoldReason {
  id: string;
  label: string;
  group: HoldGroup;
  pausesClock: boolean;
  holdBy: HoldWho;
  releaseBy: HoldWho;
  remindAfterDays: number;
  noteRequired: boolean;
  active: boolean;
}

/** GET /task-engine/holds — one held chain step. */
export interface HeldTask {
  taskId: string;
  title: string;
  blockNumber: string | null;
  stepName: string | null;
  chainName: string | null;
  reasonId: string | null;
  reason: string | null;
  group: HoldGroup | null;
  pausesClock: boolean;
  note: string | null;
  heldBy: string | null;
  heldAt: string | null;
  heldDays: number | null;
  until: string | null;
  overdueRelease: boolean;
  doer: string | null;
  canRelease: boolean;
}

export type ChecklistFrequencyKind = 'daily' | 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'yearly';
export type ChecklistHolidayRule = 'next_working_day' | 'previous_working_day' | 'skip';

export interface ChecklistFrequency {
  kind: ChecklistFrequencyKind;
  weekdays?: number[];
  monthDays?: number[];
  months?: number[];
  time: string;
}

export interface Checklist {
  id: string;
  title: string;
  department: string | null;
  groupIds: string[];
  doerUserId: string | null;
  doerName: string | null;
  frequency: ChecklistFrequency;
  proofType: ProofType;
  graceMinutes: number | null;
  holidayRule: ChecklistHolidayRule;
  startsOn: string;
  active: boolean;
  /** Started — only owner / PC may change it now. */
  locked: boolean;
  lastFourWeeksPct: number | null;
  status: 'active' | 'paused' | 'stopped';
  /** Paused through this day. */
  pausedUntil: string | null;
  /** Last day it runs. */
  endsOn: string | null;
  skipDates: string[];
  escalateTo: string[];
  remindBeforeMinutes: number | null;
  /** Done = fill this Ops Form each time. */
  formId?: string | null;
  formPrefill?: Record<string, unknown> | null;
  nextDue: { plannedFor: string; dueKey: string; time: string } | null;
}

export type ChecklistInput = Partial<
  Pick<
    Checklist,
    | 'title'
    | 'department'
    | 'groupIds'
    | 'doerUserId'
    | 'frequency'
    | 'proofType'
    | 'graceMinutes'
    | 'holidayRule'
    | 'startsOn'
    | 'active'
    | 'endsOn'
    | 'escalateTo'
    | 'remindBeforeMinutes'
    | 'formId'
    | 'formPrefill'
  >
>;

export type ChecklistOutcome = 'on_time' | 'late' | 'missed' | 'skipped' | 'overdue' | 'upcoming';

export interface ChecklistDetail extends Omit<Checklist, 'lastFourWeeksPct' | 'nextDue'> {
  today: string;
  escalateNames: string[];
  next: { plannedFor: string; dueKey: string; time: string }[];
  history: {
    taskId: string;
    plannedFor: string | null;
    dueAt: string | null;
    completedAt: string | null;
    outcome: ChecklistOutcome;
    doerName: string | null;
    proof: { files?: { storageKey: string; fileName?: string }[]; number?: number } | null;
  }[];
  weeks: { week: string; total: number; onTime: number; pct: number | null }[];
  changes: {
    id: string;
    action: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    createdAt: string;
    actorName: string | null;
    via: string | null;
  }[];
}

export type ChecklistAction = 'pause' | 'resume' | 'stop' | 'skip' | 'handover' | 'duplicate';
export type ChecklistBulkAction = 'pause' | 'resume' | 'stop' | 'handover' | 'groups' | 'delete';

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface DelegationAttachment {
  storageKey: string;
  kind?: 'photo' | 'voice' | 'file';
  mimeType?: string | null;
  fileName?: string | null;
}

export interface DelegationDraft {
  title: string;
  assigneeUserId: string;
  dueAt: string | null;
  proofType: ProofType;
  priority?: TaskPriority;
  attachments?: DelegationAttachment[];
  /** Owner groups (G3). */
  groupIds?: string[];
  /** Done = fill this Ops Form (the doer gets the form screen). */
  formId?: string | null;
  formPrefill?: Record<string, unknown> | null;
}

export interface FollowUp {
  counts: { overdue: number; delegationRed: number; helpSlipsOpen: number; notRequiredPending: number; blocked: number };
  overdue: {
    taskId: string;
    kind: WorkKind;
    title: string;
    doer: string | null;
    doerUserId: string | null;
    phone: string | null;
    dueAt: string;
    lateLabel: string;
    dueChangeCount: number;
    status: string;
  }[];
  delegations: {
    taskId: string;
    title: string;
    status: string;
    colour: ScoreColour;
    dueChangeCount: number;
    dueAt: string | null;
    doneAt: string | null;
    doer: string | null;
    doerUserId: string | null;
    givenBy: string | null;
  }[];
  helpSlips: {
    slipId: string;
    taskId: string | null;
    title: string;
    problem: string | null;
    raisedBy: string | null;
    solvers: string[];
    raisedAt: string;
    waiting: string;
  }[];
  notRequired: {
    taskId: string;
    title: string;
    doer: string | null;
    reason: string;
    note: string | null;
    askedBy: string | null;
    askedAt: string;
    status: string;
  }[];
  timeZone: string;
}

/** PC task drawer: one task of any kind, its dates, history and what I may do. */
export interface TaskOverview {
  taskId: string;
  kind: WorkKind | 'help_slip' | null;
  title: string;
  description: string | null;
  status: string;
  proofType: ProofType;
  doer: { userId: string; name: string | null; phone: string | null } | null;
  candidates: { userId: string; name: string | null }[];
  givenBy: { userId: string; name: string | null } | null;
  createdAt: string;
  dueAt: string | null;
  firstDueAt: string | null;
  dueChangeCount: number;
  completedAt: string | null;
  lateLabel: string | null;
  colour: ScoreColour | null;
  block: {
    instanceId: string;
    blockNumber: string | null;
    stepName: string | null;
    /** The owner's "how to do this step" text. */
    howTo?: string | null;
  } | null;
  notRequired: { status: NotRequiredStatus; reason: string; note: string | null; by: string | null; at: string; movedOn: boolean } | null;
  helpSlip: {
    id: string;
    problem: string | null;
    solutions: string[];
    noIdea: boolean;
    raisedBy: string | null;
    solvers: string[];
    canAnswer: boolean;
    createdAt: string;
  } | null;
  history: {
    event: string;
    at: string;
    by: string | null;
    note: string | null;
    from: string | null;
    to: string | null;
    person: string | null;
    channel: string | null;
    reason: string | null;
  }[];
  hold: {
    reason: string | null;
    note: string | null;
    pausesClock: boolean;
    by: string | null;
    at: string | null;
    until: string | null;
    heldDays: number | null;
  } | null;
  /** Reasons this person may hold an open chain step with. */
  holdReasons: { id: string; label: string; pausesClock: boolean; noteRequired: boolean }[];
  /** The lead this task is about (lead tasks), for "Ask AI Agent". */
  leadId?: string | null;
  /** Owner / PC (owner's setting): send the block to any step of its chain. */
  moveBlock: { instanceId: string; reasons: string[]; steps: { key: string; name: string }[] } | null;
  /** The slip that closed this task (History plan H4). */
  formSlip?: {
    formId: string;
    formName: string;
    submissionId: string;
    submittedAt: string;
    edited: boolean;
    canEdit: boolean;
    answers: { label: string; value: string }[];
  } | null;
  /** A delegation's owner groups (G3). */
  groupIds?: string[];
  priority?: TaskPriority;
  attachments?: DelegationAttachment[];
  delegationFlow?: {
    remark: string | null;
    doneCheck: { state: 'pending' | 'ok' | 'sent_back'; at: string; by: string | null; note: string | null } | null;
    timeAsk: {
      state: 'pending' | 'approved' | 'rejected';
      dueAt: string;
      reason: string;
      at: string;
      by: string | null;
      decidedBy: string | null;
      note: string | null;
    } | null;
    lastUpdate: { note: string; at: string; by: string | null } | null;
    followUpOf: string | null;
    nextTaskId: string | null;
  } | null;
  can: {
    changeDue: boolean;
    checkDone?: boolean;
    decideTime?: boolean;
    edit: boolean;
    cancel: boolean;
    reassign: boolean;
    remind: boolean;
    decideNotRequired: boolean;
    hold: boolean;
    release: boolean;
  };
}

export type WhatsAppOutcome = 'ready' | 'queued' | 'test_mode' | 'no_phone' | 'no_notifier' | 'daily_cap' | 'failed';

export interface RemindResult {
  sent: boolean;
  people: {
    userId: string;
    name: string | null;
    overdue: number;
    tasks: { taskId: string; kind: WorkKind; title: string; late: string }[];
    whatsapp: WhatsAppOutcome;
  }[];
  whatsappReady?: number;
  whatsappQueued?: number;
  sharedLeftOut: number;
}

export interface DelegationQuery {
  doerUserId?: string;
  givenByUserId?: string;
  status?: 'open' | 'done' | 'all';
  timing?: 'on_time' | 'late';
  colour?: ScoreColour;
  dateField?: 'given' | 'done' | 'due';
  from?: string;
  to?: string;
  q?: string;
  /** waiting: a Done to check or more time asked. */
  needs?: 'waiting';
  limit?: number;
  /** Owner group (and its sub-groups), or "none". */
  groupId?: string;
}

export interface DelegationRegister {
  tally: { total: number; open: number; done: number; doneOnTime: number; doneLate: number; red: number; yellow: number; green: number };
  rows: {
    taskId: string;
    title: string;
    status: string;
    colour: ScoreColour;
    doer: string | null;
    doerUserId: string | null;
    givenBy: string | null;
    givenAt: string;
    dueAt: string | null;
    firstDueAt: string | null;
    dueChangeCount: number;
    doneAt: string | null;
    doneLate: boolean;
    proofType: ProofType;
    priority?: TaskPriority;
    remark?: string | null;
    check?: 'pending' | 'ok' | 'sent_back' | null;
    timeAsk?: { dueAt: string; reason: string } | null;
    lastUpdate?: { note: string; at: string } | null;
    followUpOf?: string | null;
    nextTaskId?: string | null;
  }[];
  more: boolean;
  timeZone: string;
}

export interface MyHelpSlips {
  digestTimes: string[];
  requireSolutions: number;
  allowNoIdea: boolean;
  categories: { label: string; solverUserIds: string[] }[];
  slips: {
    id: string;
    title: string;
    problem: string | null;
    status: 'open' | 'answered';
    chosen: number | null;
    answer: string | null;
    nextDigest: { at: string; tomorrow: boolean } | null;
    createdAt: string;
  }[];
}

export interface ScoreNumbers {
  plan: number;
  done: number;
  doneInPlan: number;
  late: number;
  notDonePct: number | null;
  latePct: number | null;
  colour: ScoreColour | null;
  lateColour: ScoreColour | null;
}

export interface CommitmentChange {
  at: string;
  by: string;
  from: { notDonePct: number | null; latePct: number | null };
  to: { notDonePct: number | null; latePct: number | null };
  reason: string | null;
}

export interface MyScore extends ScoreNumbers {
  week: { start: string; end: string };
  byKind: { kind: WorkKind; plan: number; done: number; late: number }[];
  trend: { week: string; notDonePct: number | null; colour: ScoreColour | null }[];
  thresholds: { greenMin: number; yellowMin: number };
  promised: { notDonePct: number | null; latePct: number | null; keptNotDone: boolean | null; keptLate: boolean | null } | null;
  commitment: {
    week: string;
    signed: { notDonePct: number | null; latePct: number | null; signedAt: string } | null;
    locked: boolean;
    changes: CommitmentChange[];
  };
}

export interface TeamScore {
  week: { start: string; end: string };
  commitmentWeek: string;
  team: ScoreNumbers;
  chainItemsFinished: number;
  helpSlipsForMe: number;
  thresholds: { greenMin: number; yellowMin: number };
  rows: (ScoreNumbers & {
    userId: string;
    name: string;
    department: string | null;
    commitment: { notDonePct: number | null; latePct: number | null } | null;
  })[];
}

export interface HelpSlipCategory {
  label: string;
  solverUserIds: string[];
  answerWithinHours: number;
  fallbackUserIds: string[];
}

export type GoLiveStatus =
  | 'start'
  | 'continue'
  | 'done'
  | 'stopped'
  | 'split'
  | 'stale'
  | 'no_next'
  | 'has_chain';

export interface GoLiveRow {
  blockSubmissionId: string;
  blockNumber: string;
  parentBlockId: string | null;
  status: GoLiveStatus;
  lastStepName: string | null;
  lastActivityAt: string;
  nextStepName: string | null;
  nextPeople: string[];
  nextDueAt: string | null;
  quality: string | null;
  excluded: boolean;
}

export interface GoLiveResult {
  applied: boolean;
  created: number;
  summary: {
    blocks: number;
    byStatus: Record<string, number>;
    opensByStep: Record<string, number>;
    stepsWithoutPeople: string[];
    stepsWithoutForm: string[];
  };
  rows: GoLiveRow[];
}

export interface BoardCard {
  taskId: string;
  instanceId: string | null;
  blockNumber: string | null;
  title: string;
  status: string;
  dueAt: string | null;
  isLate: boolean;
  lateHours: number;
  lateLabel: string | null;
  people: string[];
  stepName?: string | null;
  /** Grouping id → this item's group (the owner's groupings of the chain). */
  groups?: Record<string, string | null>;
  /** Who sees / holds the block (user ids); missing on old servers. */
  peopleIds?: string[];
}

export interface Board {
  template: { id: string; name: string; active: boolean; subjectLabel: string | null } | null;
  /** Every chain, for the picker. */
  chains: { id: string; name: string; active: boolean; groupIds: string[] }[];
  /** The owner's groupings of this chain and their group names ("—" = not filled). */
  groupings?: { id: string; name: string; groups: string[] }[];
  steps: { key: string; name: string; count: number; late: number; blocked: number; blocks: BoardCard[] }[];
  stuck: BoardCard[];
  people: {
    userId: string;
    name: string;
    open: number;
    late: number;
    blocked: number;
    doneThisWeek: number;
    lateDonePct: number | null;
    skippedThisWeek: number;
  }[];
  totals: {
    runningBlocks: number;
    openTasks: number;
    late: number;
    blocked: number;
    helpSlips: number;
    doneThisWeek: number;
  } | null;
}

export interface JourneyRow {
  kind: 'arrived' | 'golive' | 'step' | 'future';
  taskId?: string;
  stepKey?: string | null;
  stepName: string;
  status: 'done' | 'skipped' | 'open' | 'blocked' | 'future' | 'note';
  at?: string | null;
  dueAt?: string | null;
  by?: string | null;
  late?: boolean;
  lateLabel?: string | null;
  note?: string | null;
  fromParent?: boolean;
  dependsOnAnswer?: boolean;
  /** Future steps: when it should be done on today's deadlines; null = unknown. */
  expectedAt?: string | null;
}

export interface Journey {
  instance: {
    id: string;
    blockNumber: string | null;
    status: 'running' | 'done' | 'split' | 'stopped';
    startedAt: string;
    endedAt: string | null;
    buyToSaleDays: number | null;
    quality: string | null;
    marka: string | null;
    /** The chain's info answers with their start-form labels, in the owner's order. */
    facts?: { key: string; label: string; value: string }[];
    parentInstanceId: string | null;
    /** When the whole route should be done; null = can't tell. */
    expectedFinish?: string | null;
    /** The route may change with answers on forms on the way. */
    expectedFinishDependsOnAnswers?: boolean;
  };
  counts: { done: number; late: number; remaining: number };
  rows: JourneyRow[];
}

// --- Missing-info follow-up --------------------------------------------------

export type MissingInfoScope = 'org' | 'group' | 'chain' | 'step' | 'form';
export type MissingInfoMode = 'auto' | 'manual';

export interface MissingInfoRule {
  scope: MissingInfoScope;
  targetId: string | null;
  targetName: string | null;
  enabled: boolean;
  mode: MissingInfoMode;
  assigneeUserIds: string[];
  dueHours: number;
  /** Only these question keys count; empty = every blank question. */
  questionKeys?: string[];
}

export interface MissingInfoRuleInput {
  scope: MissingInfoScope;
  targetId?: string | null;
  enabled?: boolean;
  mode?: MissingInfoMode;
  assigneeUserIds?: string[];
  dueHours?: number;
  questionKeys?: string[];
}

export interface MissingQuestion {
  /** The owner's formula guess for this blank (an estimate, never saved). */
  estimate?: number;
  key: string;
  label: string;
}

interface MissingCount {
  key: string;
  label: string;
  submissions: number;
}

export interface MissingInfoItem {
  submissionId: string;
  formId: string;
  formName: string;
  userId: string | null;
  userName: string;
  submittedAt: string;
  missing: MissingQuestion[];
  taskId: string | null;
}

export interface MissingInfoOverview {
  totalSubmissions: number;
  formsOn: number;
  items: MissingInfoItem[];
  byUser: {
    userId: string | null;
    name: string;
    submissions: number;
    forms: MissingCount[];
    questions: MissingCount[];
  }[];
  byForm: {
    formId: string;
    name: string;
    submissions: number;
    questions: MissingCount[];
    users: MissingCount[];
  }[];
  byQuestion: {
    formId: string;
    formName: string;
    key: string;
    label: string;
    submissions: number;
    users: MissingCount[];
  }[];
}

export interface MissingInfoMine {
  enabled: boolean;
  items: {
    submissionId: string;
    formId: string;
    formName: string;
    submittedAt: string;
    missing: MissingQuestion[];
    taskId: string | null;
  }[];
}

export const MissingInfoApi = {
  rules(): Promise<MissingInfoRule[]> {
    return api.get('/task-engine/missing-info/rules');
  },
  saveRule(body: MissingInfoRuleInput): Promise<{ rules: MissingInfoRule[]; created: number; alreadyHad: number }> {
    return api.put('/task-engine/missing-info/rules', body);
  },
  preview(body: MissingInfoRuleInput): Promise<MissingInfoOverview> {
    return api.post('/task-engine/missing-info/preview', body);
  },
  list(): Promise<MissingInfoOverview> {
    return api.get('/task-engine/missing-info');
  },
  makeTasks(body: {
    submissionIds?: string[];
    formId?: string;
    userId?: string;
    all?: boolean;
    assignTo?: string;
  }): Promise<{ created: number; alreadyHad: number; noAssignee: number }> {
    return api.post('/task-engine/missing-info/tasks', body);
  },
  mine(): Promise<MissingInfoMine> {
    return api.get('/task-engine/missing-info/mine');
  },
};

export const TaskEngineAdmin = {
  settings(): Promise<TaskEngineSettings> {
    return api.get('/task-engine/settings');
  },
  saveSettings(patch: Partial<TaskEngineSettings>): Promise<TaskEngineSettings> {
    return api.put('/task-engine/settings', patch);
  },
  /** Settings of one group or chain (G4 ladder). */
  settingsScope(target: { groupId?: string; templateId?: string }): Promise<SettingsScope> {
    return api.get('/task-engine/settings/scope', target);
  },
  /** Override settings for a group or chain; `clear` = back to inherited. */
  saveOverride(
    target: { groupId?: string; templateId?: string },
    patch: Partial<TaskEngineSettings>,
    clear: string[] = [],
  ): Promise<SettingsScope> {
    return api.put('/task-engine/settings/override', { ...target, patch, clear });
  },
  templates(): Promise<ProcessTemplate[]> {
    return api.get('/task-engine/templates');
  },
  createTemplate(
    body: Partial<Pick<ProcessTemplate, 'name' | 'startFormId' | 'subjectKeyField' | 'subjectLabel' | 'infoFields' | 'groupIds'>>,
  ): Promise<ProcessTemplate> {
    return api.post('/task-engine/templates', body);
  },
  updateTemplate(
    id: string,
    body: Partial<
      Pick<
        ProcessTemplate,
        | 'name'
        | 'startFormId'
        | 'subjectKeyField'
        | 'subjectLabel'
        | 'altKeyFields'
        | 'referencePattern'
        | 'infoFields'
        | 'entryPoints'
        | 'groupIds'
        | 'primaryGroupId'
        | 'childChains'
        | 'boardColumns'
        | 'startFromFormIds'
        | 'active'
      >
    >,
  ): Promise<ProcessTemplate> {
    return api.patch(`/task-engine/templates/${id}`, body);
  },
  /** Records board of one chain. */
  records(
    templateId: string,
    q: { q?: string; stepKey?: string; status?: string; doerId?: string; limit?: number; offset?: number } = {},
  ): Promise<RecordsBoard> {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params[k] = String(v);
    return api.get(`/task-engine/records/chain/${templateId}`, params);
  },
  record(instanceId: string): Promise<RecordPage> {
    return api.get(`/task-engine/records/${instanceId}`);
  },
  starters(): Promise<ChainStarter[]> {
    return api.get('/task-engine/records/starters');
  },
  installStarter(key: string, body: { apply: boolean; suffix?: string }): Promise<StarterInstall> {
    return api.post(`/task-engine/records/starters/${key}/install`, body);
  },
  deleteTemplate(id: string): Promise<{ ok: true }> {
    return api.delete(`/task-engine/templates/${id}`);
  },
  groups(): Promise<WorkGroup[]> {
    return api.get('/task-engine/groups');
  },
  createGroup(body: WorkGroupInput): Promise<WorkGroup> {
    return api.post('/task-engine/groups', body);
  },
  updateGroup(id: string, body: WorkGroupInput): Promise<WorkGroup> {
    return api.patch(`/task-engine/groups/${id}`, body);
  },
  deleteGroup(id: string): Promise<{ ok: true }> {
    return api.delete(`/task-engine/groups/${id}`);
  },
  createStep(templateId: string, body: Partial<ProcessStep>): Promise<ProcessTemplate> {
    return api.post(`/task-engine/templates/${templateId}/steps`, body);
  },
  updateStep(
    templateId: string,
    stepId: string,
    body: Partial<ProcessStep> & { apply?: ImpactApply },
  ): Promise<ProcessTemplate> {
    return api.patch(`/task-engine/templates/${templateId}/steps/${stepId}`, body);
  },
  deleteStep(templateId: string, stepId: string, moveTasksTo?: string | null): Promise<ProcessTemplate> {
    const q = moveTasksTo ? `?moveTasksTo=${encodeURIComponent(moveTasksTo)}` : '';
    return api.delete(`/task-engine/templates/${templateId}/steps/${stepId}${q}`);
  },
  /** Open tasks left on steps deleted earlier, per old step key. */
  /** What a save (body) or a delete (null) would do to the step's open tasks. */
  stepImpact(templateId: string, stepId: string, body: Partial<ProcessStep> | null): Promise<StepImpact> {
    return api.post(
      `/task-engine/templates/${templateId}/steps/${stepId}/impact${body === null ? '?delete=true' : ''}`,
      body ?? {},
    );
  },
  doerRuleFields(templateId: string): Promise<{ formId: string | null; fields: DoerRuleField[] }> {
    return api.get(`/task-engine/templates/${templateId}/doer-rule-fields`);
  },
  /** How many open blocks each person would see with these rules. Writes nothing. */
  doerRulesPreview(
    templateId: string,
    stepId: string,
    body: { doerRules?: DoerRule[]; assigneeUserIds?: string[] },
  ): Promise<DoerRulesPreview> {
    return api.post(`/task-engine/templates/${templateId}/steps/${stepId}/doer-rules/preview`, body);
  },
  health(templateId: string): Promise<HealthCheck[]> {
    return api.get(`/task-engine/templates/${templateId}/health`);
  },
  /** G6: the whole setup history; undo only the latest change of a thing. */
  setupHistory(params: { groupId?: string; templateId?: string; scope?: string }): Promise<SetupChange[]> {
    const q = Object.fromEntries(Object.entries(params).filter(([, v]) => !!v));
    return api.get('/task-engine/setup-history', Object.keys(q).length ? q : undefined);
  },
  undoSetupChange(id: string): Promise<{ ok: true }> {
    return api.post(`/task-engine/setup-history/${id}/undo`, {});
  },
  /** G5: every chain of a group on / off; dryRun = the effect only. */
  switchGroupChains(groupId: string, active: boolean, dryRun: boolean): Promise<BulkSwitch> {
    return api.post(`/task-engine/groups/${groupId}/chains-active${dryRun ? '?dryRun=true' : ''}`, { active });
  },
  moveChains(body: { templateIds?: string[]; fromGroupId?: string; addGroupIds?: string[]; removeGroupIds?: string[] }): Promise<{ moved: number }> {
    return api.post('/task-engine/chains/move-groups', body);
  },
  copyPeople(target: { templateId?: string; groupId?: string }): Promise<CopyPerson[]> {
    return api.get('/task-engine/copy/people', target);
  },
  copyChain(id: string, body: { name?: string; groupIds?: string[]; peopleMap?: Record<string, string | null> }): Promise<{ templateId: string; name: string }> {
    return api.post(`/task-engine/templates/${id}/copy`, body);
  },
  copyGroup(
    id: string,
    body: { name?: string; parentId?: string | null; peopleMap?: Record<string, string | null>; dryRun?: boolean },
  ): Promise<{ dryRun: boolean; groupId?: string; groups: number; chains: number | string[]; checklists: number | string[] }> {
    return api.post(`/task-engine/groups/${id}/copy`, body);
  },
  groupsOverview(): Promise<{ groups: GroupCard[]; noGroup: GroupCard }> {
    return api.get('/task-engine/groups/overview');
  },
  /** One group's page; "none" = work in no group. */
  groupOverview(id: string): Promise<GroupDetail> {
    return api.get(`/task-engine/groups/${id}/overview`);
  },
  healthSummary(): Promise<{ templateId: string; name: string; blockers: number; warnings: number }[]> {
    return api.get('/task-engine/health-summary');
  },
  fixHealth(templateId: string, checkId: string, option: string | null) {
    return api.post(`/task-engine/templates/${templateId}/health/fix`, { checkId, option });
  },
  history(templateId: string, stepKey?: string): Promise<ChainChange[]> {
    return api.get(`/task-engine/templates/${templateId}/history`, stepKey ? { stepKey } : undefined);
  },
  undoChange(templateId: string, changeId: string, apply: ImpactApply = {}): Promise<ProcessTemplate> {
    return api.post(`/task-engine/templates/${templateId}/history/${changeId}/undo`, { apply });
  },
  orphanTasks(templateId: string): Promise<{ stepKey: string; count: number }[]> {
    return api.get(`/task-engine/templates/${templateId}/orphan-tasks`);
  },
  moveOrphanTasks(templateId: string, stepKey: string, toStepId: string): Promise<{ moved: number }> {
    return api.post(`/task-engine/templates/${templateId}/orphan-tasks/move`, { stepKey, toStepId });
  },
  reorderSteps(templateId: string, stepIds: string[]): Promise<ProcessTemplate> {
    return api.put(`/task-engine/templates/${templateId}/steps/order`, { stepIds });
  },
  goLive(
    templateId: string,
    body: { staleDays?: number | null; excludeBlockIds?: string[] },
    apply: boolean,
  ): Promise<GoLiveResult> {
    return api.post(`/task-engine/templates/${templateId}/go-live${apply ? '?apply=true' : ''}`, body);
  },
  notifierOptions(): Promise<{ id: string; name: string; status: string; isDefaultAgentNotifier: boolean }[]> {
    return api.get('/task-engine/notifier-options');
  },
  board(templateId?: string | null): Promise<Board> {
    return api.get('/task-engine/board', templateId ? { templateId } : undefined);
  },
  /** Group board (G3): every chain of the group, one lane each. */
  groupBoard(groupId: string): Promise<{ lanes: Board[] }> {
    return api.get('/task-engine/board', { groupId });
  },
  journey(instanceId: string): Promise<Journey> {
    return api.get(`/task-engine/blocks/${instanceId}`);
  },
  checklists(groupId?: string | null): Promise<Checklist[]> {
    return api.get('/task-engine/checklists', groupId ? { groupId } : undefined);
  },
  createChecklist(body: ChecklistInput): Promise<Checklist> {
    return api.post('/task-engine/checklists', body);
  },
  updateChecklist(id: string, body: ChecklistInput): Promise<Checklist> {
    return api.patch(`/task-engine/checklists/${id}`, body);
  },
  checklistDetail(id: string, days = 90): Promise<ChecklistDetail> {
    return api.get(`/task-engine/checklists/${id}`, { days });
  },
  checklistAction(id: string, action: ChecklistAction, body: { date?: string | null; toUserId?: string } = {}): Promise<Checklist> {
    return api.post(`/task-engine/checklists/${id}/${action}`, body);
  },
  checklistBulk(body: {
    ids: string[];
    action: ChecklistBulkAction;
    date?: string | null;
    toUserId?: string;
    groupIds?: string[];
  }): Promise<{ done: number; failed: { id: string; error: string }[] }> {
    return api.post('/task-engine/checklists-bulk', body);
  },
  removeChecklist(id: string): Promise<{ ok: true }> {
    return api.delete(`/task-engine/checklists/${id}`);
  },
  createDelegations(body: { tasks: DelegationDraft[]; whatsapp: boolean }): Promise<{ created: { id: string; title: string }[] }> {
    return api.post('/task-engine/delegations', body);
  },
  changeDue(id: string, body: { dueAt: string; note?: string }): Promise<{ ok: true; dueAt: string; dueChangeCount: number; colour: ScoreColour }> {
    return api.patch(`/task-engine/tasks/${id}/due`, body);
  },
  followUp(groupId?: string | null): Promise<FollowUp> {
    return api.get('/task-engine/follow-up', groupId ? { groupId } : undefined);
  },
  taskOverview(id: string): Promise<TaskOverview> {
    return api.get(`/task-engine/tasks/${id}/overview`);
  },
  /** Preview by default; send=true sends one bell + WhatsApp per late doer. */
  remindOverdue(body: { userIds?: string[]; send?: boolean }): Promise<RemindResult> {
    return api.post('/task-engine/follow-up/remind', body);
  },
  delegations(query: DelegationQuery = {}): Promise<DelegationRegister> {
    const params = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== ''));
    return api.get('/task-engine/delegations', params);
  },
  updateDelegation(
    id: string,
    body: {
      title?: string;
      description?: string | null;
      assigneeUserId?: string;
      proofType?: ProofType;
      priority?: TaskPriority;
      whatsapp?: boolean;
      groupIds?: string[];
    },
  ): Promise<{ ok: true; changed: string[] }> {
    return api.patch(`/task-engine/delegations/${id}`, body);
  },
  cancelDelegation(id: string, body: { reason?: string }): Promise<{ ok: true; title: string }> {
    return api.post(`/task-engine/delegations/${id}/cancel`, body);
  },
  /** Doer: Done with a remark and, if wanted, the next follow-up date. */
  delegationDone(
    id: string,
    body: {
      remark?: string;
      next?: { dueAt: string; note?: string } | null;
      proof?: { files?: { storageKey: string; mimeType: string; fileName: string }[]; number?: number };
    },
  ): Promise<{ ok: true; nextTaskId: string | null; waitingForCheck: boolean }> {
    return api.post(`/task-engine/delegations/${id}/done`, body);
  },
  /** Giver: OK a Done, or send it back with a note. */
  checkDelegation(id: string, body: { ok: boolean; note?: string }): Promise<{ ok: true; state: string }> {
    return api.post(`/task-engine/delegations/${id}/check`, body);
  },
  askDelegationTime(id: string, body: { dueAt: string; reason: string }): Promise<{ ok: true }> {
    return api.post(`/task-engine/delegations/${id}/ask-time`, body);
  },
  decideDelegationTime(id: string, body: { ok: boolean; note?: string }): Promise<{ ok: true; state: string }> {
    return api.post(`/task-engine/delegations/${id}/ask-time/decide`, body);
  },
  delegationProgress(id: string, body: { note: string }): Promise<{ ok: true }> {
    return api.post(`/task-engine/delegations/${id}/progress`, body);
  },
  /** Someone else's work (owner / manager / PC). */
  workOf(userId: string): Promise<MyWork> {
    return api.get('/task-engine/my-work', { userId });
  },
  scoreOf(userId: string, week?: string): Promise<MyScore> {
    return api.get('/task-engine/scoreboard/me', week ? { userId, week } : { userId });
  },
  /** Every "To plan" list I may plan, grouped by chain and step. */
  planningLists(): Promise<{ lists: PlanningList[] }> {
    return api.get('/task-engine/planning');
  },
  /** Owner / admin: move this step's not-started next-step tasks into its "To plan" list. */
  takeOpenIntoPlanning(
    stepId: string,
    dryRun: boolean,
  ): Promise<{ count: number; byStep: Record<string, number>; moved: number }> {
    return api.post(`/task-engine/planning/${stepId}/take-open`, dryRun ? { dryRun: true } : {});
  },
  planningList(stepId: string): Promise<PlanningListDetail> {
    return api.get(`/task-engine/planning/${stepId}`);
  },
  /** Plan waiting items; over the daily limit it asks first (needsConfirm), resend with force. */
  plan(body: PlanBody): Promise<PlanResult> {
    return api.post('/task-engine/planning/plan', body);
  },
  teams(): Promise<WorkTeam[]> {
    return api.get('/task-engine/teams');
  },
  teamsOverview(): Promise<TeamsOverview> {
    return api.get('/task-engine/teams-overview');
  },
  saveTeamRole(id: string | null, body: Partial<Pick<TeamRole, 'name' | RoleFlag>>): Promise<TeamRole[]> {
    return id ? api.patch(`/task-engine/team-roles/${id}`, body) : api.post('/task-engine/team-roles', body);
  },
  deleteTeamRole(id: string): Promise<TeamRole[]> {
    return api.delete(`/task-engine/team-roles/${id}`);
  },
  teamWork(id: string): Promise<TeamWorkItem[]> {
    return api.get(`/task-engine/teams/${id}/work`);
  },
  teamScore(id: string): Promise<{ weeks: { week: string; done: number; pct: number | null }[]; people: { id: string; name: string; done: number; pct: number | null }[] }> {
    return api.get(`/task-engine/teams/${id}/score`);
  },
  saveTeam(
    id: string | null,
    body: Partial<Omit<WorkTeam, 'id' | 'members' | 'leadName'>> & {
      memberUserIds?: string[];
      handles?: Partial<TeamHandles>;
      dailyCapacity?: number | null;
      shift?: string | null;
      memberRoles?: Record<string, string>;
    },
  ): Promise<WorkTeam[]> {
    return id ? api.patch(`/task-engine/teams/${id}`, body) : api.post('/task-engine/teams', body);
  },
  deleteTeam(id: string): Promise<{ ok: true }> {
    return api.delete(`/task-engine/teams/${id}`);
  },
  planEntries(from: string, to: string): Promise<PlanEntry[]> {
    return api.get('/task-engine/plan-entries', { from, to });
  },
  createPlanEntry(body: PlanEntryInput): Promise<{ entry: PlanEntry; routed?: number; planned?: number }> {
    return api.post('/task-engine/plan-entries', body);
  },
  updatePlanEntry(id: string, body: PlanEntryInput): Promise<PlanEntry> {
    return api.patch(`/task-engine/plan-entries/${id}`, body);
  },
  deletePlanEntry(id: string): Promise<{ ok: true }> {
    return api.delete(`/task-engine/plan-entries/${id}`);
  },
  planningOpen(): Promise<{ items: OpenWorkItem[] }> {
    return api.get('/task-engine/planning-open');
  },
  /** Plan open (not started) work at any step: a day or auto-fill by daily limit. */
  planOpen(body: PlanOpenBody): Promise<{ ok: true; planned: number; skipped: string[]; preview?: PlanDayCount[] }> {
    return api.post('/task-engine/planning/plan-open', body);
  },
  setUrgent(taskIds: string[], urgent: boolean): Promise<{ count: number }> {
    return api.post('/task-engine/planning/urgent', { taskIds, urgent });
  },
  planningCalendar(params: { from?: string; to?: string; templateId?: string } = {}): Promise<PlanCalendar> {
    const q = Object.fromEntries(Object.entries(params).filter(([, v]) => !!v));
    return api.get('/task-engine/planning-calendar', Object.keys(q).length ? q : undefined);
  },
  replan(
    id: string,
    body: { date?: string; assigneeUserIds?: string[]; order?: number; force?: boolean },
  ): Promise<{ ok: true } | PlanOverLimit> {
    return api.post(`/task-engine/tasks/${id}/replan`, body);
  },
  unplan(id: string, body: { note?: string } = {}): Promise<{ ok: true }> {
    return api.post(`/task-engine/tasks/${id}/unplan`, body);
  },
  searchBlocks(q: string): Promise<BlockSearchResult[]> {
    return api.get('/task-engine/blocks', { q });
  },
};

export const TaskEngineService = {
  language(): Promise<TaskEngineLanguageInfo> {
    return api.get('/app-language');
  },
  /** null = follow the org default. */
  setMyLanguage(language: TaskEngineLanguage | null): Promise<TaskEngineLanguageInfo> {
    return api.put('/app-language', { language });
  },
  status(): Promise<{ active: boolean }> {
    return api.get('/task-engine/status');
  },
  /** What I may do (Settings → Permissions). */
  myAccess(): Promise<MyAccess> {
    return api.get('/task-engine/access/me');
  },
  myWork(): Promise<MyWork> {
    return api.get('/task-engine/my-work');
  },
  taskDetail(id: string): Promise<TaskDetail> {
    return api.get(`/task-engine/tasks/${id}`);
  },
  /** The worker's form sent through the task (the item stays as filled; a form task closes). */
  submitTaskForm(
    id: string,
    /** onBehalfOf: done from that member's Tasks view — the step stays theirs. */
    body: { formId: string; payload: Record<string, unknown>; onBehalfOf?: string },
  ) {
    return api.post(`/task-engine/tasks/${id}/submit-form`, body);
  },
  setKitting(id: string, done: string[]): Promise<{ kittingDone: string[]; complete: boolean }> {
    return api.put(`/task-engine/tasks/${id}/kitting`, { done });
  },
  skip(id: string, body: { reason: string; note?: string }): Promise<{ ok: true; status: NotRequiredStatus; waiting: boolean }> {
    return api.post(`/task-engine/tasks/${id}/skip`, body);
  },
  decideNotRequired(id: string, body: { approve: boolean; note?: string }) {
    return api.post(`/task-engine/tasks/${id}/not-required/decide`, body);
  },
  /** Decision at a step: send the block to the chosen step. */
  decide(id: string, body: { toStepKey: string; note?: string }) {
    return api.post(`/task-engine/tasks/${id}/decide`, body);
  },
  /** "I'm doing it": take a shared task for the step's hours. */
  claim(id: string): Promise<{ ok: true; until: string }> {
    return api.post(`/task-engine/tasks/${id}/claim`, {});
  },
  /** Give a taken task back to everyone. */
  unclaim(id: string): Promise<{ ok: true }> {
    return api.post(`/task-engine/tasks/${id}/unclaim`, {});
  },
  /** Pick-up steps this person may use, with the items waiting where they pick from. */
  pickUpBoard(q?: string): Promise<PickUpBoard> {
    return api.get('/task-engine/pick-up', q ? { q, limit: 200 } : { limit: 200 });
  },
  /** Take a waiting item for a pick-up step; the new task is yours. */
  pickUp(stepKey: string, instanceId: string): Promise<{ ok: true; already: boolean; taskId: string | null; stepName: string }> {
    return api.post('/task-engine/pick-up', { stepKey, instanceId });
  },
  stepForms(instanceId: string): Promise<StepFormsView> {
    return api.get(`/task-engine/blocks/${instanceId}/step-forms`);
  },
  stepFillForm(instanceId: string, stepKey: string, formId: string): Promise<StepFillView> {
    return api.get(`/task-engine/blocks/${instanceId}/steps/${encodeURIComponent(stepKey)}/fill/${formId}`);
  },
  submitStepFill(instanceId: string, stepKey: string, formId: string, payload: Record<string, unknown>) {
    return api.post(`/task-engine/blocks/${instanceId}/steps/${encodeURIComponent(stepKey)}/fill`, { formId, payload });
  },
  slipForEdit(instanceId: string, stepKey: string, submissionId: string): Promise<StepFillView> {
    return api.get(`/task-engine/blocks/${instanceId}/steps/${encodeURIComponent(stepKey)}/slips/${submissionId}`);
  },
  editSlip(instanceId: string, stepKey: string, submissionId: string, payload: Record<string, unknown>) {
    return api.patch(`/task-engine/blocks/${instanceId}/steps/${encodeURIComponent(stepKey)}/slips/${submissionId}`, { payload });
  },
  slipChanges(instanceId: string, submissionId: string): Promise<SlipChanges> {
    return api.get(`/task-engine/blocks/${instanceId}/slips/${submissionId}/changes`);
  },
  /** Owner / PC: send a block to any step of its chain, with a reason. */
  moveBlock(instanceId: string, body: { toStepKey: string; reason: string; note?: string }) {
    return api.post(`/task-engine/blocks/${instanceId}/move`, body);
  },
  /** Done for any non-chain work (delegation, checklist, lead) — the Tasks page's own completion. */
  complete(
    id: string,
    body: { remark?: string; proof?: { files?: { storageKey: string; mimeType: string; fileName: string }[]; number?: number } },
  ) {
    return api.post(`/tasks/${id}/complete`, body);
  },
  block(id: string, body: { reason: string; need?: string; etaDays?: number | null }) {
    return api.post(`/task-engine/tasks/${id}/block`, body);
  },
  reassign(id: string, body: { toUserId: string; note?: string }) {
    return api.post(`/task-engine/tasks/${id}/reassign`, body);
  },
  hold(id: string, body: { reasonId: string; note?: string; until?: string | null }) {
    return api.post(`/task-engine/tasks/${id}/hold`, body);
  },
  releaseHold(id: string, body: { note?: string } = {}) {
    return api.post(`/task-engine/tasks/${id}/release-hold`, body);
  },
  holds(): Promise<HeldTask[]> {
    return api.get('/task-engine/holds');
  },
  raiseHelpSlip(
    taskId: string,
    body: {
      problem: string;
      solutions: string[];
      category?: string | null;
      routeToUserId?: string | null;
      noIdea?: boolean;
    },
  ): Promise<{ ok: true; helpSlipId: string; solvers: string[] }> {
    return api.post(`/task-engine/tasks/${taskId}/help-slip`, body);
  },
  answerHelpSlip(id: string, body: { chosen: number; note?: string }) {
    return api.post(`/task-engine/help-slips/${id}/answer`, body);
  },
  scoreMe(week?: string): Promise<MyScore> {
    return api.get('/task-engine/scoreboard/me', week ? { week } : undefined);
  },
  scoreTeam(week?: string, groupId?: string | null): Promise<TeamScore> {
    const params = { ...(week ? { week } : {}), ...(groupId ? { groupId } : {}) };
    return api.get('/task-engine/scoreboard/team', Object.keys(params).length ? params : undefined);
  },
  signCommitment(body: { userId?: string; notDonePct?: number | null; latePct?: number | null; reason?: string }) {
    return api.post('/task-engine/scoreboard/commitment', body);
  },
  /** The HELP a doer sent on WhatsApp, to pre-fill the Help Slip form. */
  helpDraft(taskId: string): Promise<{ problem: string; category: string | null }> {
    return api.get(`/task-engine/wa/help-draft/${taskId}`);
  },
  myHelpSlips(): Promise<MyHelpSlips> {
    return api.get('/task-engine/help-slips/mine');
  },
  resolveHelpSlip(id: string, body: { note?: string }) {
    return api.post(`/task-engine/help-slips/${id}/resolve`, body);
  },
};

// ---------------------------------------------------------------------------
// Worker questions (docs/task-engine-questions-plan.md Q4)
// ---------------------------------------------------------------------------

export type QuestionStatus = 'open' | 'answered' | 'closed';
export type QuestionScope = 'mine' | 'forMe' | 'all';

export interface QuestionOptions {
  canAsk: boolean;
  canRoute: boolean;
  canPick: boolean;
  pickable: { id: string; name: string | null }[];
  allowGeneralInquiry: boolean;
  inquiryDelivery: 'all' | 'worker_picks' | 'sequence';
  inquiryChoices: { id: string; name: string | null }[];
  allowPhoto: boolean;
  allowVoice: boolean;
  answerWithinHours: number;
}

export interface QuestionRow {
  id: string;
  kind: 'question' | 'inquiry';
  status: QuestionStatus;
  taskId: string | null;
  taskTitle: string | null;
  openedById: string | null;
  openedByName: string | null;
  routedToUserIds: string[];
  channel: AskChannel;
  lastMessage: string;
  lastMessageAt: string;
  unread: number;
  createdAt: string;
}

export interface QuestionMessage {
  id: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  attachmentUrl: string | null;
  attachmentKind: 'photo' | 'voice' | null;
  createdAt: string;
}

export interface QuestionThreadView {
  id: string;
  kind: 'question' | 'inquiry';
  status: QuestionStatus;
  taskId: string | null;
  taskTitle: string | null;
  openedById: string | null;
  routedToUserIds: string[];
  messages: QuestionMessage[];
}

export interface QuestionAttachment {
  storageKey: string;
  kind: 'photo' | 'voice';
}

export const QUESTIONS_KEY = ['task-engine-questions'];

export const TaskEngineQuestions = {
  options(taskId: string | null): Promise<QuestionOptions> {
    const q = new URLSearchParams({ channel: 'web' });
    if (taskId) q.set('taskId', taskId);
    return api.get(`/task-engine/questions/options?${q.toString()}`);
  },
  badge(): Promise<{ waiting: number; unread: number }> {
    return api.get('/task-engine/questions/badge');
  },
  list(p: { scope?: QuestionScope; status?: QuestionStatus; taskId?: string } = {}): Promise<{ threads: QuestionRow[] }> {
    const q = new URLSearchParams();
    if (p.scope) q.set('scope', p.scope);
    if (p.status) q.set('status', p.status);
    if (p.taskId) q.set('taskId', p.taskId);
    return api.get(`/task-engine/questions?${q.toString()}`);
  },
  get(id: string): Promise<QuestionThreadView> {
    return api.get(`/task-engine/questions/${id}`);
  },
  ask(body: {
    taskId?: string | null;
    body: string;
    pickUserId?: string | null;
    attachment?: QuestionAttachment | null;
  }): Promise<{ ok: true; threadId: string; routedTo: string[] }> {
    return api.post('/task-engine/questions', { ...body, channel: 'web' });
  },
  reply(id: string, body: { body: string; attachment?: QuestionAttachment | null }) {
    return api.post(`/task-engine/questions/${id}/reply`, body);
  },
  close(id: string) {
    return api.post(`/task-engine/questions/${id}/close`, {});
  },
};

