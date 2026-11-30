import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  index,
  uniqueIndex,
  boolean,
  numeric,
  date,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { definitionStatusEnum } from './enums.js';

export type OpsFieldType =
  | 'text'
  | 'number'
  | 'integer'
  | 'phone'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'textarea'
  | 'lookup'
  | 'subform'
  | 'group'
  /** Google Forms–style layout (no answer value). */
  | 'heading'
  | 'description'
  | 'divider'
  | 'assignee'
  | 'file'
  | 'formula'
  /** Fixed rows × columns table, one answer per cell (e.g. 10 machines × 5 checks). */
  | 'grid'
  /** Read-only running number set on submit (ORD-0001). See `autoNumber`. */
  | 'autonumber'
  /** Read-only total over entries of another form that link to this entry. See `rollup`. */
  | 'rollup'
  /** Time of day (HH:MM). */
  | 'time'
  /** Stars 1..max (default 5). */
  | 'rating'
  /** GPS point {lat, lng, accuracy} taken from the device. */
  | 'location';

/** type=autonumber: prefix + zero-padded counter, one counter per form question. */
export interface OpsAutoNumberConfig {
  prefix?: string;
  /** Digits, zero-padded (default 4). */
  pad?: number;
  /** First number (default 1). */
  start?: number;
}

export type OpsRollupOp = 'sum' | 'count' | 'latest' | 'min' | 'max';

/**
 * type=rollup: entries of `formId` whose lookup `linkKey` points at this entry,
 * optionally only those matching `filter`, folded with `op` over `valueKey`.
 */
export interface OpsRollupConfig {
  formId: string;
  linkKey: string;
  op: OpsRollupOp;
  /** Answer to fold (not needed for count). */
  valueKey?: string;
  filter?: OpsFieldShowIf;
}

/** Where a lookup's choices come from: another form (default) or a built-in list. */
export type OpsLookupReferenceKind = 'form' | 'vendor' | 'lead' | 'stock_item';

export type OpsFileAccept = 'image' | 'video' | 'audio' | 'any';

export interface OpsFileRef {
  storageKey: string;
  mimeType: string;
  fileName: string;
  size?: number;
}

export type OpsShowIfOp = 'eq' | 'neq' | 'in' | 'truthy' | 'falsy';

export interface OpsFieldShowIf {
  field: string;
  op?: OpsShowIfOp;
  value?: string | number | boolean | string[];
}

export interface OpsFieldDefinition {
  cid?: string;
  key: string;
  label: string;
  type: OpsFieldType;
  required?: boolean;
  /** Same form ke submissions (aur repeat slots) mein yeh answer dubara nahi chalega. */
  unique?: boolean;
  /** Number/integer: one unit in the label, or comma list (kg, ton) for a worker picker. */
  unit?: string;
  min?: number;
  max?: number;
  options?: string[];
  optionUnits?: Record<string, string>;
  placeholder?: string;
  /** Subtitle under the question label (Google Forms “Description”). */
  helpText?: string;
  /** Owner-attached example files shown under the question (not an answer). */
  helpMedia?: OpsFileRef[];
  /** For type=file: what workers may upload. */
  accept?: OpsFileAccept;
  /** For type=file: max answer files (default 3, cap 10). */
  maxFiles?: number;
  showIf?: OpsFieldShowIf;
  /**
   * Standalone Forms: who sees this question. Unset = everyone who can fill the
   * form. Hidden questions are left blank on that person's slip.
   */
  visibleTo?: OpsFormAudience;
  /** Standalone Forms: lookup source, or the form embedded by type=subform. */
  referenceFormId?: string;
  /** type=lookup: built-in records instead of a form (vendors, leads, stock items). */
  referenceKind?: OpsLookupReferenceKind;
  autoNumber?: OpsAutoNumberConfig;
  rollup?: OpsRollupConfig;
  /**
   * Payload keys from the referenced submission used to build the dropdown label.
   * Not the question whose answer is copied into this field — that is pullAnswerFromKey.
   */
  lookupLabelKeys?: string[];
  /** For AI readers: what this answer means and how to spot it in a message or photo. */
  aiHint?: string;
  /** Other names people use for this question (maal, item, particular). */
  aliases?: string[];
  /** Other words for each option: { Final: ['pakka', 'done'] }. */
  optionAliases?: Record<string, string[]>;
  /** A sample answer shown to people and AI. */
  example?: string;
  /** How to read loose values: number words, 12k / 1.5 lakh, dozens, day-first dates. */
  parse?: 'number_words' | 'k_lakh' | 'dozen' | 'date_dmy';
  /** Filled when empty: 'today', 'now' or a fixed value. */
  defaultValue?: string | number | boolean;
  /** Help text per app language (language code → text); helpText stays the default. */
  helpTextI18n?: Record<string, string>;
  /** Options depend on another answer: { field: 'state', map: { Gujarat: ['Surat', …] } }. */
  optionsFrom?: { field: string; map: Record<string, string[]> };
  /**
   * Standalone Forms lookup (answer-pull flag): key of any question on the reference
   * form whose stored answer is copied into this field alongside the submission link.
   * Unset = submission-link only, same as a plain lookup.
   */
  pullAnswerFromKey?: string;
  /**
   * How many recent source slips to show in the dropdown (capped on the server).
   * Typed search does not dump this many rows — it matches keys in SQL.
   */
  lookupRecentLimit?: number;
  /** Worker can type in the lookup to search source slips by block/label keys. */
  lookupSearch?: boolean;
  /** Source question that filters the lookup list (Quality, etc.). */
  lookupFilterKey?: string;
  /** Show matching-slip count after a filter value is chosen. */
  lookupShowCount?: boolean;
  /** Source keys for min size filters (length / width / height). */
  lookupSizeKeys?: string[];
  /** After submit, hide this lookup slip from later lookups (Gantry, cutting…). */
  lookupRetireOnSubmit?: boolean;
  /** After submit, insert a new register slip for each piece row. */
  lookupSpawnPieces?: boolean;
  /**
   * When set, hide + spawn only run if this what-if matches (e.g. Center cut = Haan).
   * Unset = every submit, same as today.
   */
  lookupSplitIf?: OpsFieldShowIf;
  /** Repeat group that holds the new pieces. */
  lookupSpawnGroupKey?: string;
  /** Text field inside that group for the new block number. */
  lookupSpawnNumberKey?: string;
  /** Piece field key → register field key (length, width, height…). */
  lookupSpawnFieldMap?: Record<string, string>;
  /** This form field key → selected slip's source field (Quality, Marka…). */
  lookupFillMap?: Record<string, string>;
  /**
   * Staff can type an entry the list does not have. On submit it is saved on the
   * reference form (typed value → pulled question) and this slip links to it.
   */
  lookupQuickAdd?: {
    enabled?: boolean;
    /** This form field key → reference form field key (Quality → Block Quality). */
    fieldMap?: Record<string, string>;
    /** Only owner / admin / manager may add. */
    managersOnly?: boolean;
  };
  /**
   * Push this answer into every row of a sibling subform (default).
   * Workers can still override a single row.
   */
  pushToSubform?: { subformKey: string; childFieldKey: string };
  repeatFromField?: string;
  repeatMode?: 'count_field' | 'manual';
  repeatItemLabel?: string;
  repeatMax?: number;
  /**
   * On a group: parent-form field key whose current value is copied into a new
   * repeat row (matching child key, or first select/text child). Existing rows untouched.
   */
  inheritFromKey?: string;
  fields?: OpsFieldDefinition[];
  /** type=grid: the fixed rows, set by the owner. */
  gridRows?: { key: string; label: string }[];
  /**
   * type=grid: the columns, each a simple question (text, number, integer,
   * boolean, select, date). Cell answers are saved under `grid__row__column`.
   */
  gridColumns?: OpsFieldDefinition[];
  /** When true, a number/integer field keeps a remaining ledger separate from the submission. */
  trackRemaining?: boolean;
  /** When true, a select may accept a value that is then appended to options. */
  allowAddOption?: boolean;
  /** Phone: worker can pick a country code. Default off = India +91, 10 digits. */
  phoneCountrySelect?: boolean;
  /**
   * Phone: match each slip to the lead with this number (last 10 digits). One per form,
   * top-level only. What happens on a match lives in the form's `settings.leadLink`.
   */
  linkToLead?: boolean;
  /** Arithmetic expression for type=formula. `{fieldKey}` refs, + - * / and parentheses. */
  expression?: string;
  /**
   * Number question: while the worker has not changed it, the form keeps it at
   * `percent`% of the question `fromKey` (same unit). The worker can overwrite it.
   */
  autoFill?: { fromKey: string; percent: number };
  /**
   * Number question: worked out on save from this formula (same syntax as a formula question)
   * only when it is left empty, e.g. ROUND({length} * {height} * {total_pieces} / 144, 2).
   * A value the worker gives is kept.
   */
  emptyFormula?: string;
  assigneeMode?: 'all' | 'roles' | 'users';
  assigneeRoles?: ('agent' | 'manager')[];
  assigneeUserIds?: string[];
}

export type OpsStageAssignmentMode =
  | 'department_pool'
  | 'fixed_user'
  | 'record_owner'
  | 'keep_assignee';

export interface OpsStageAssignment {
  mode: OpsStageAssignmentMode;
  fixedUserId?: string;
}

export interface OpsStageTransition {
  id: string;
  toStageId: string;
  label?: string;
  /** When omitted → default edge if no conditional match. */
  when?: OpsFieldShowIf;
  /**
   * Explicit exemption from cycle rejection when loop-back routing is enabled.
   * Ignored unless that org feature is on.
   */
  loopBack?: boolean;
}

export interface OpsStageDefinition {
  cid?: string;
  id: string;
  label: string;
  order: number;
  department?: string;
  fields: OpsFieldDefinition[];
  /** Nest under another stage in the builder (folder UX). */
  parentStageId?: string | null;
  transitions?: OpsStageTransition[];
  assignment?: OpsStageAssignment;
  /** Hours before ops.stage.overdue fires. */
  slaHours?: number;
  /** Who to notify / optionally reassign when SLA breaches. */
  escalateTo?: {
    mode: 'owner' | 'managers' | 'user';
    userId?: string;
  };
  /** Split into N child jobs on submit (count field + per-block assignees). */
  fanOut?: {
    countFieldKey: string;
    assigneeFieldPrefix?: string;
  };
  /**
   * After fan-out children finish this stage, wait for all siblings then
   * create one merged job at the next stage (e.g. Warehouse → Dispatch).
   */
  mergeBack?: {
    waitForSiblings?: boolean;
  };
}

// ---------------------------------------------------------------------------
// Operations Forms — standalone data-collection forms (no stages/departments)
// ---------------------------------------------------------------------------

export type OpsFormAudienceMode = 'all' | 'roles' | 'users';

export interface OpsFormAudience {
  mode: OpsFormAudienceMode;
  /** When mode = 'roles': which roles may fill the form. */
  roles?: ('agent' | 'manager')[];
  /** When mode = 'users': explicit user ids. */
  userIds?: string[];
}

export interface OpsFormSettings {
  /** Auto-log a visible "submitted at" timestamp on every submission. */
  autoTimestamp?: boolean;
  /** For AI: when this form is used and from what (message, slip photo, voice note). */
  aiPurpose?: string;
  /** 1-5 sample entries (answers by question key) that show AI the right format. */
  aiExamples?: Array<Record<string, unknown>>;
  /** Checks across answers, e.g. delivery date ≥ order date. */
  rules?: Array<{ left: string; op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'required_if'; right: string | number; message: string }>;
  /** Warn before saving an entry with the same answers in the last N days. */
  duplicateCheck?: { keys: string[]; windowDays?: number };
  /** Link to a short video on how to fill this form. */
  howToVideoUrl?: string;
  /** Industry this form is made for (from a template). */
  industryTag?: string;
  /** Worker form: each submit adds stock (purchase), it does not consume it. */
  stockReceipt?: boolean;
  /** Field key workers can search to see a few matching past entries. */
  priorEntryKey?: string | null;
  /** Which answers to show on each search hit. Empty means only the search field. */
  priorEntryShowKeys?: string[];
  /** What a slip does to its lead once the `linkToLead` phone question matches one. */
  leadLink?: OpsFormLeadLink;
  /** App may save entries with no internet and send them later. Unset = allowed. */
  allowOffline?: boolean;
  /**
   * Operations costing: which answer names the item a slip is about. `field` = the
   * answer is the item number; `lookup` = the chosen register slip is the item.
   */
  costItemRef?: { mode: 'field' | 'lookup'; fieldKey: string };
  /**
   * Own records: an assignee question naming the entry's owner. Non-managers see and
   * fix only entries they submitted or own; managers see all.
   */
  ownerFieldKey?: string | null;
  /**
   * Master list: the form's entries are list items (quality, factory, machine…) and its
   * questions their details. Other forms pick items through a lookup. null = not a master.
   */
  master?: OpsFormMaster | null;
}

/** A master form's setup. Items marked inactive have `consumed_at` set (out of lookups). */
export interface OpsFormMaster {
  /** Text question that names each item; kept unique. */
  nameKey: string;
  /** "Also called" question (one spelling per line) used by the name matcher. */
  aliasKey?: string;
  /** Names seen (bot, MCP, imports) that matched no item, for the owner to check. */
  newNames?: OpsMasterNewName[];
}

export interface OpsMasterNewName {
  name: string;
  count: number;
  lastSeenAt: string;
  /** Where it came from (e.g. "mcp", "import", a form name). */
  source?: string;
}

/** Form ↔ lead link, keyed off the phone question flagged `linkToLead`. */
export interface OpsFormLeadLink {
  /** No lead has that number: create one (true) or leave the slip unlinked (default). */
  createLead?: boolean;
  /** Question whose answer names a lead created from a slip. */
  nameKey?: string;
  /** Run once per slip, when it first links to a lead. */
  actions?: OpsFormLeadActions;
}

export interface OpsFormLeadActions {
  /** Move the lead to this stage (skipped while the lead is won / lost). */
  stageId?: string;
  /** Tags added to the lead (existing tags kept). */
  tags?: string[];
  /** Lead Field key (city, budget, …) → form question key whose answer fills it. */
  fieldMap?: Record<string, string>;
  /** Hand the lead to whoever filled the slip, or to one fixed person. */
  assign?: {
    mode: 'submitter' | 'user';
    userId?: string;
    /** Only when the lead has no owner yet (default true). */
    onlyIfUnassigned?: boolean;
  };
  /** Note added to the lead; `{form}` is replaced by the form name. */
  note?: string;
}

export const opsForms = pgTable(
  'ops_forms',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    fields: jsonb('fields').$type<OpsFieldDefinition[]>().default([]).notNull(),
    audience: jsonb('audience')
      .$type<OpsFormAudience>()
      .default({ mode: 'all' })
      .notNull(),
    settings: jsonb('settings')
      .$type<OpsFormSettings>()
      .default({ autoTimestamp: true })
      .notNull(),
    status: definitionStatusEnum('status').notNull().default('draft'),
    /** Owner groups (Task Engine work_groups ids) — filters and group pages. */
    groupIds: jsonb('group_ids').$type<string[]>().default([]).notNull(),
    /** Folder name on the forms list (owner's own grouping); null = no folder. */
    folder: varchar('folder', { length: 120 }),
    createdBy: uuid('created_by').references(() => users.id),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('ops_forms_org_idx').on(t.organizationId),
    index('ops_forms_status_idx').on(t.organizationId, t.status),
  ],
);

export const opsFormSubmissions = pgTable(
  'ops_form_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    /** Fields snapshot at submit time — edits never break old data. */
    formSnapshot: jsonb('form_snapshot')
      .$type<OpsFieldDefinition[]>()
      .default([])
      .notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    submittedBy: uuid('submitted_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Set when a split/cutting submit retires this slip, or a master item is made inactive: out of later lookups. */
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    /** Optional cross-form links; NULL on all pre-feature rows. */
    linkedSubmissionIds: jsonb('linked_submission_ids').$type<string[] | null>(),
    /** Lead matched by the form's `linkToLead` phone question (no FK: leads soft-delete). */
    leadId: uuid('lead_id'),
    leadLinkedAt: timestamp('lead_linked_at', { withTimezone: true }),
    /** App's own id for an offline-queued entry; a resend with it returns this row. */
    clientSubmissionId: varchar('client_submission_id', { length: 64 }),
  },
  (t) => [
    index('ops_form_submissions_form_idx').on(t.formId),
    uniqueIndex('ops_form_submissions_client_id_uidx')
      .on(t.organizationId, t.formId, t.clientSubmissionId)
      .where(sql`${t.clientSubmissionId} is not null`),
    index('ops_form_submissions_org_idx').on(t.organizationId, t.createdAt),
    index('ops_form_submissions_lead_idx').on(t.organizationId, t.leadId),
  ],
);

export const opsFormFillSessions = pgTable(
  'ops_form_fill_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    userId: uuid('user_id').references(() => users.id),
    openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submissionId: uuid('submission_id').references(() => opsFormSubmissions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ops_form_fill_sessions_form_idx').on(t.formId, t.openedAt),
    index('ops_form_fill_sessions_org_idx').on(t.organizationId),
  ],
);

export const OPS_FORM_WIDGET_KEYS = [
  'stats',
  'trend',
  'numeric',
  'breakdown',
  'answers',
  'topSubmitters',
  'health',
] as const;

export type OpsFormWidgetKey = (typeof OPS_FORM_WIDGET_KEYS)[number];

export const opsFormDashboardWidgets = pgTable(
  'ops_form_dashboard_widgets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    widgetKey: varchar('widget_key', { length: 64 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ops_form_dashboard_widgets_form_idx').on(t.formId),
    uniqueIndex('ops_form_dashboard_widgets_form_key').on(t.formId, t.widgetKey),
  ],
);

export type OpsFormEventType =
  | 'created'
  | 'updated'
  | 'published'
  | 'archived'
  | 'deleted'
  | 'restored'
  | 'submission_deleted'
  | 'submission_edited'
  | 'submission_removed'
  | 'submission_restored'
  | 'submission_created'
  | 'stock_item_created'
  | 'stock_item_updated'
  | 'stock_item_deleted'
  | 'stock_linked'
  | 'stock_unlinked'
  | 'stock_used'
  | 'stock_received'
  /** Operations costing: booking a slip's cost lines failed (the slip itself is saved). */
  | 'cost_booking_failed'
  | 'widgets_updated'
  /** Master list item taken out of / put back into the lookups. */
  | 'master_item_inactive'
  | 'master_item_active'
  /** A typed question was turned into a master lookup (changes keep the old answers for undo). */
  | 'master_conversion'
  | 'master_conversion_undone'
  /** Two master items merged into one (changes list the slips that were re-pointed). */
  | 'master_merge';

export const opsFormEvents = pgTable(
  'ops_form_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id').references(() => opsForms.id),
    event: varchar('event', { length: 32 }).notNull(),
    /** What changed (diff summary / snapshot of new values). */
    changes: jsonb('changes')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    actorId: uuid('actor_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('ops_form_events_form_idx').on(t.formId),
    index('ops_form_events_org_idx').on(t.organizationId),
  ],
);

/** The answers an edit replaced: one row per edit, oldest = version 1. */
export const opsFormSubmissionVersions = pgTable(
  'ops_form_submission_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => opsFormSubmissions.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
    /** Who saved these answers (the submitter, or the previous editor). */
    savedBy: uuid('saved_by').references(() => users.id, { onDelete: 'set null' }),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull(),
    /** Who replaced them, and when. */
    replacedBy: uuid('replaced_by').references(() => users.id, { onDelete: 'set null' }),
    replacedAt: timestamp('replaced_at', { withTimezone: true }).defaultNow().notNull(),
    fieldsChanged: jsonb('fields_changed').$type<string[]>().default([]).notNull(),
  },
  (t) => [
    uniqueIndex('ops_form_submission_versions_sub_version_idx').on(t.submissionId, t.version),
  ],
);

/** Org-wide units. Same family converts (gram → kg). Different families do not. */
export const opsUnits = pgTable(
  'ops_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    code: varchar('code', { length: 32 }).notNull(),
    label: varchar('label', { length: 32 }).notNull(),
    family: varchar('family', { length: 16 }).notNull().default('other'),
    /** How many of the family base (kg, metre, piece) one of this unit is. */
    factor: numeric('factor', { precision: 14, scale: 6 }).notNull().default('1'),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ops_units_org_code').on(t.organizationId, t.code),
    index('ops_units_org_idx').on(t.organizationId),
  ],
);

/** Yard stock. onHand and avgRate change when a purchase is added or a form uses the item. */
export const opsStockItems = pgTable(
  'ops_stock_items', // stock master
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: varchar('name', { length: 160 }).notNull(),
    unit: varchar('unit', { length: 32 }).notNull().default('kg'),
    onHand: numeric('on_hand', { precision: 14, scale: 3 }).notNull().default('0'),
    avgRate: numeric('avg_rate', { precision: 14, scale: 2 }).notNull().default('0'),
    /** Invoice / vendor names that mean this same container. */
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    /** Owner's minimum; at or below it owners get one alert until stock rises again. */
    reorderLevel: numeric('reorder_level', { precision: 14, scale: 3 }),
    lowAlertAt: timestamp('low_alert_at', { withTimezone: true }),
    /** Each purchase is its own lot with its own rate; use takes the oldest first. */
    trackLots: boolean('track_lots').notNull().default(false),
    /** Days a supplier takes to deliver; reorder suggestions cover this many days. */
    leadDays: integer('lead_days'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ops_stock_items_org_idx').on(t.organizationId),
    uniqueIndex('ops_stock_items_org_name').on(t.organizationId, t.name),
  ],
);

/** Which answer on a process form consumes which stock item. */
export const opsStockLinks = pgTable(
  'ops_stock_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    fieldKey: varchar('field_key', { length: 120 }).notNull(),
    /** Godown / site this use draws from; null = the default one. */
    locationId: uuid('location_id'),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ops_stock_links_form_field').on(t.formId, t.fieldKey),
    index('ops_stock_links_org_idx').on(t.organizationId),
  ],
);

export const opsStockMoves = pgTable(
  'ops_stock_moves',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id),
    direction: varchar('direction', { length: 8 }).notNull(),
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 2 }).notNull().default('0'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull().default('0'),
    formId: uuid('form_id').references(() => opsForms.id),
    submissionId: uuid('submission_id').references(() => opsFormSubmissions.id),
    note: varchar('note', { length: 240 }),
    /** purchase | import | use | edit | manual_in | manual_out | count | waste */
    kind: varchar('kind', { length: 16 }),
    reason: varchar('reason', { length: 80 }),
    vendorName: varchar('vendor_name', { length: 160 }),
    billNo: varchar('bill_no', { length: 80 }),
    /** Cost-key values of the slip (and slips it links to), e.g. { Block: '8/2378' }. */
    dimensions: jsonb('dimensions').$type<Record<string, string>>().notNull().default({}),
    lotId: uuid('lot_id'),
    locationId: uuid('location_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ops_stock_moves_item_idx').on(t.itemId),
    index('ops_stock_moves_submission_idx').on(t.submissionId),
    index('ops_stock_moves_org_idx').on(t.organizationId),
  ],
);

/** A form question the owner uses as a cost level (block, order, lot, customer…). */
export const opsCostKeys = pgTable(
  'ops_cost_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    fieldKey: varchar('field_key', { length: 120 }).notNull(),
    label: varchar('label', { length: 60 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ops_cost_keys_form_field').on(table.formId, table.fieldKey),
    index('ops_cost_keys_org_idx').on(table.organizationId),
  ],
);

/** Godown / site that holds stock. One per org is the default ("Main"). */
export const opsStockLocations = pgTable(
  'ops_stock_locations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ops_stock_locations_org_name').on(table.organizationId, table.name)],
);

/** On hand of one item at one location; ops_stock_items.on_hand is the total. */
export const opsStockBalances = pgTable(
  'ops_stock_balances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => opsStockLocations.id, { onDelete: 'cascade' }),
    onHand: numeric('on_hand', { precision: 14, scale: 3 }).notNull().default('0'),
    reorderLevel: numeric('reorder_level', { precision: 14, scale: 3 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ops_stock_balances_item_loc').on(table.itemId, table.locationId)],
);

/** One purchase of a lot-tracked item: its own rate, drawn down oldest first. */
export const opsStockLots = pgTable(
  'ops_stock_lots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id').references(() => opsStockLocations.id, { onDelete: 'set null' }),
    code: varchar('code', { length: 80 }).notNull(),
    qtyIn: numeric('qty_in', { precision: 14, scale: 3 }).notNull(),
    onHand: numeric('on_hand', { precision: 14, scale: 3 }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 2 }).notNull().default('0'),
    vendorName: varchar('vendor_name', { length: 160 }),
    billNo: varchar('bill_no', { length: 80 }),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [index('ops_stock_lots_item_open').on(table.itemId, table.receivedAt)],
);

/** Purchase order to a supplier: draft → approved (owner) → partly_received / received. */
export const opsPurchaseOrders = pgTable(
  'ops_purchase_orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    number: varchar('number', { length: 32 }).notNull(),
    vendorName: varchar('vendor_name', { length: 160 }).notNull(),
    vendorPhone: varchar('vendor_phone', { length: 32 }),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    locationId: uuid('location_id').references(() => opsStockLocations.id, { onDelete: 'set null' }),
    note: varchar('note', { length: 500 }),
    expectedOn: date('expected_on'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ops_purchase_orders_org_number').on(table.organizationId, table.number)],
);

export const opsPurchaseOrderLines = pgTable(
  'ops_purchase_order_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => opsPurchaseOrders.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id, { onDelete: 'cascade' }),
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
    rate: numeric('rate', { precision: 14, scale: 2 }).notNull().default('0'),
    receivedQty: numeric('received_qty', { precision: 14, scale: 3 }).notNull().default('0'),
  },
  (table) => [index('ops_purchase_order_lines_order').on(table.orderId)],
);

/** Last number handed out by each autonumber question. */
export const opsFormCounters = pgTable(
  'ops_form_counters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    fieldKey: varchar('field_key', { length: 128 }).notNull(),
    lastValue: integer('last_value').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('ops_form_counters_field_uidx').on(t.formId, t.fieldKey)],
);

export type OpsStockReservationStatus = 'reserved' | 'released' | 'used';

/** Stock held for one record (an order); free stock = on hand − reserved. */
export const opsStockReservations = pgTable(
  'ops_stock_reservations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    itemId: uuid('item_id')
      .notNull()
      .references(() => opsStockItems.id),
    recordSubmissionId: uuid('record_submission_id')
      .notNull()
      .references(() => opsFormSubmissions.id),
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<OpsStockReservationStatus>()
      .notNull()
      .default('reserved'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    /** dispatched | cancelled | manual | chain_done | chain_stopped */
    releaseReason: varchar('release_reason', { length: 32 }),
  },
  (t) => [
    index('ops_stock_reservations_item_idx').on(t.organizationId, t.itemId, t.status),
    index('ops_stock_reservations_record_idx').on(t.recordSubmissionId),
  ],
);
