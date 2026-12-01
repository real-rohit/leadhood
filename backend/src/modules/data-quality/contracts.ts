/**
 * Clean data (package S4): shared types, settings and the contract other packages use.
 *
 * Lists: `kind` is free text so another package can add its own list (P14 lost reasons: `lost_reason`).
 * The three lists S4 owns are city, customer_type and lead_source.
 */
export const DQ_OWN_KINDS = ['city', 'customer_type', 'lead_source'] as const;
export type DqOwnKind = (typeof DQ_OWN_KINDS)[number];
export const DQ_KIND_RE = /^[a-z][a-z0-9_]{1,31}$/;

export const DQ_KIND_LABELS: Record<DqOwnKind, string> = {
  city: 'City',
  customer_type: 'Customer type',
  lead_source: 'Lead source',
};

/** Key of the "other" item every list has (a value outside the list keeps its text). */
export const OTHER_KEY = 'other';

export interface DqViewer {
  organizationId: string;
  userId: string;
  role: string;
}

export const DQ_ADMIN_ROLES = ['owner', 'admin', 'super_admin'];
export const DQ_READ_ROLES = ['owner', 'admin', 'super_admin', 'manager'];

export interface DataQualitySettings {
  /** Nightly structuring job (reads notes, call summaries, action-less group messages). Off by default. */
  structuringJob: boolean;
  /** Days back the job reads. */
  structuringLookbackDays: number;
  /** Most texts sent to the model in one run (cost cap). */
  structuringMaxItems: number;
  /** Which sources the job reads. */
  structuringSources: {
    leadNotes: boolean;
    callSummaries: boolean;
    groupMessages: boolean;
    voiceNotes: boolean;
    /** Photos of bills (existing photo-reading model, one call per photo): off by default. */
    photos: boolean;
  };
  /** The resolver may use one cheap model call for values the code cannot map. */
  resolverUseModel: boolean;
  /** Nightly resolver for new leads. Off by default (a person runs it from the page). */
  resolverNightly: boolean;
}

export const DQ_SETTINGS_DEFAULTS: DataQualitySettings = {
  structuringJob: false,
  structuringLookbackDays: 7,
  structuringMaxItems: 300,
  structuringSources: {
    leadNotes: true,
    callSummaries: true,
    groupMessages: true,
    voiceNotes: true,
    photos: false,
  },
  resolverUseModel: true,
  resolverNightly: false,
};

export const LOOKBACK_MIN = 1;
export const LOOKBACK_MAX = 30;
export const MAX_ITEMS_MIN = 10;
export const MAX_ITEMS_MAX = 2000;

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const int = (v: unknown, d: number, lo: number, hi: number) =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
    ? (v as number)
    : d;

export function resolveDqSettings(raw: unknown): DataQualitySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const s = (
    r.structuringSources && typeof r.structuringSources === 'object'
      ? r.structuringSources
      : {}
  ) as Record<string, unknown>;
  const d = DQ_SETTINGS_DEFAULTS;
  return {
    structuringJob: bool(r.structuringJob, d.structuringJob),
    structuringLookbackDays: int(
      r.structuringLookbackDays,
      d.structuringLookbackDays,
      LOOKBACK_MIN,
      LOOKBACK_MAX,
    ),
    structuringMaxItems: int(
      r.structuringMaxItems,
      d.structuringMaxItems,
      MAX_ITEMS_MIN,
      MAX_ITEMS_MAX,
    ),
    structuringSources: {
      leadNotes: bool(s.leadNotes, d.structuringSources.leadNotes),
      callSummaries: bool(s.callSummaries, d.structuringSources.callSummaries),
      groupMessages: bool(s.groupMessages, d.structuringSources.groupMessages),
      voiceNotes: bool(s.voiceNotes, d.structuringSources.voiceNotes),
      photos: bool(s.photos, d.structuringSources.photos),
    },
    resolverUseModel: bool(r.resolverUseModel, d.resolverUseModel),
    resolverNightly: bool(r.resolverNightly, d.resolverNightly),
  };
}

/**
 * Lead merge contract. S2 owns the merge (`modules/sales/linking/`); when it registers a provider under
 * this token the duplicate rows on the data health page offer "Merge", until then the action is shown
 * disabled with `MERGE_UNAVAILABLE_REASON`.
 */
export const LEAD_MERGE_SERVICE = 'LEAD_MERGE_SERVICE';
export interface LeadMergeProvider {
  mergeLeads(input: {
    organizationId: string;
    actorId: string;
    role: string;
    keepLeadId: string;
    mergeLeadIds: string[];
  }): Promise<{ keptLeadId: string; mergedLeadIds: string[] }>;
}
export const MERGE_UNAVAILABLE_REASON =
  'Merging leads comes with the sale linking package (S2). Until then, open the leads and move the details by hand.';

/** In-process event after a person confirms a structured item (others may listen). */
export const DQ_PROPOSAL_CONFIRMED_EVENT = 'data_quality.proposal_confirmed';
