/**
 * Website proof ("real numbers from businesses on Leadhood") for the marketing home page.
 *
 * Every workspace whose AI did enough real work in the last 30 days shows up on its own. A
 * workspace's name is shown only when a super admin turned it on (namedOrgIds); everyone else is
 * shown by industry only ("A marble and granite business"). Super admins can hide any workspace.
 * Pure helpers: no database, no Nest (imported by the billing service and its specs).
 */

/** platform_settings key (System Console → Website proof). */
export const LANDING_PROOF_SETTING_KEY = 'landingProof';

/** Stone eXpert: the owner's own business, named on the site from day one. */
export const STONE_EXPERT_ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
/** Leadhood's own workspace and the App Store review demo: never customer proof. */
export const VENTAIQ_ORG_ID = '238a3f44-07f2-4ae6-9ff9-79faa14f0271';
export const REVIEW_DEMO_ORG_ID = 'd5a242ef-464d-4ebe-b608-5b037b13b102';

export type LandingProofSettings = {
  /** AI messages sent to customers in the last 30 days needed to qualify. */
  minAiMessages: number;
  /** Customer chats the AI answered in the last 30 days needed to qualify. */
  minChats: number;
  /** How many workspaces the home page shows at most (busiest first). */
  maxShown: number;
  /** Workspaces shown with their business name. Everyone else is shown by industry only. */
  namedOrgIds: string[];
  /** Workspaces never shown, even when they qualify. */
  hiddenOrgIds: string[];
};

export const DEFAULT_LANDING_PROOF: Readonly<LandingProofSettings> = {
  minAiMessages: 500,
  minChats: 100,
  maxShown: 3,
  namedOrgIds: [STONE_EXPERT_ORG_ID],
  hiddenOrgIds: [VENTAIQ_ORG_ID, REVIEW_DEMO_ORG_ID],
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function wholeNumber(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function orgIdList(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be a list of workspace ids.`);
  const ids = value.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : ''));
  const bad = ids.find((id) => !UUID_RE.test(id));
  if (bad !== undefined) throw new Error(`${name} has an id that is not a workspace id: "${bad}".`);
  return [...new Set(ids)];
}

/**
 * Checks a saved or sent setting. Fields left out keep their value from `base`; throws an Error
 * with a readable message on bad input.
 */
export function parseLandingProofSettings(
  raw: unknown,
  base: LandingProofSettings = DEFAULT_LANDING_PROOF,
): LandingProofSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    minAiMessages:
      input.minAiMessages !== undefined ? wholeNumber(input.minAiMessages, 'minAiMessages', 1, 1_000_000) : base.minAiMessages,
    minChats: input.minChats !== undefined ? wholeNumber(input.minChats, 'minChats', 1, 1_000_000) : base.minChats,
    maxShown: input.maxShown !== undefined ? wholeNumber(input.maxShown, 'maxShown', 1, 6) : base.maxShown,
    namedOrgIds: input.namedOrgIds !== undefined ? orgIdList(input.namedOrgIds, 'namedOrgIds') : [...base.namedOrgIds],
    hiddenOrgIds: input.hiddenOrgIds !== undefined ? orgIdList(input.hiddenOrgIds, 'hiddenOrgIds') : [...base.hiddenOrgIds],
  };
}

/** A saved setting, or the defaults when it is missing or broken. */
export function loadLandingProofSettings(raw: unknown): LandingProofSettings {
  try {
    return parseLandingProofSettings(raw);
  } catch {
    return parseLandingProofSettings(null);
  }
}

/** One workspace's AI work in the last 30 days (from messages). */
export type OrgUsage = {
  organizationId: string;
  companyName: string | null;
  industry: string | null;
  /** AI and system messages sent to customers (replies, follow-ups, templates). */
  aiMessages: number;
  /** Customer chats with at least one AI message. */
  chats: number;
  /** AI messages sent between 9 pm and 9 am India time. */
  afterHours: number;
  /** Follow-ups the AI sent. */
  followups: number;
  /** Median seconds from a customer message to the AI's next reply (within 30 minutes). */
  medianReplySeconds: number | null;
};

export type ProofItem = {
  /** Business name when named, else the industry line. */
  label: string;
  named: boolean;
  /** The workspace's industry ("Marble and Granite"), or null. */
  industry: string | null;
  aiMessages: number;
  chats: number;
  afterHours: number;
  followups: number;
  medianReplySeconds: number | null;
};

/** "A marble and granite business", or a plain line when the workspace has no industry. */
export function anonymousLabel(industry: string | null | undefined): string {
  const clean = (industry ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'A business on Leadhood';
  const lower = clean.toLowerCase();
  const article = /^[aeiou]/.test(lower) ? 'An' : 'A';
  return `${article} ${lower} business`;
}

export function qualifies(usage: OrgUsage, settings: LandingProofSettings): boolean {
  return (
    !settings.hiddenOrgIds.includes(usage.organizationId) &&
    usage.aiMessages >= settings.minAiMessages &&
    usage.chats >= settings.minChats
  );
}

export function toProofItem(usage: OrgUsage, settings: LandingProofSettings): ProofItem {
  const named = settings.namedOrgIds.includes(usage.organizationId) && !!usage.companyName?.trim();
  return {
    label: named ? usage.companyName!.trim() : anonymousLabel(usage.industry),
    named,
    industry: usage.industry?.trim() || null,
    aiMessages: usage.aiMessages,
    chats: usage.chats,
    afterHours: usage.afterHours,
    followups: usage.followups,
    medianReplySeconds: usage.medianReplySeconds,
  };
}

/** The workspaces the home page shows: qualified, not hidden, busiest first, at most maxShown. */
export function pickProof(usages: OrgUsage[], settings: LandingProofSettings): ProofItem[] {
  return usages
    .filter((u) => qualifies(u, settings))
    .sort((a, b) => b.aiMessages - a.aiMessages)
    .slice(0, settings.maxShown)
    .map((u) => toProofItem(u, settings));
}
