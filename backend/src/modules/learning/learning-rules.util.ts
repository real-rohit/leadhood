import { createHash } from 'node:crypto';
import type {
  LearningActor,
  LearningClass,
  LearningSettings,
  LearningSource,
  PlaybookKind,
  PlaybookSituation,
  PlaybookWhen,
} from './contracts.js';
import { WHEN_FIELDS } from './contracts.js';

/**
 * The deterministic part of governed learning (spec §4 and §5), in code and without the database, so
 * every rule here is unit-tested (learning-rules.util.spec.ts).
 */

// ───────────────────────────── Authority (conflict order, §4) ─────────────────────────────

/** Lower number = higher authority. */
export const AUTHORITY = {
  /** Law, WhatsApp / Meta platform rules, system safety. */
  law: 1,
  /** Business policy set by an authorized role. */
  policy: 2,
  /** Explicit owner / admin instruction. */
  ownerInstruction: 3,
  /** Approved playbook items (staff examples, approved AI findings). */
  playbook: 4,
  /** AI-inferred patterns. */
  aiInferred: 5,
  /** What this customer asked for (their own chat only). */
  customer: 6,
} as const;

export const OWNER_ROLES = ['owner'];
export const ADMIN_ROLES = ['owner', 'admin'];

export const isOwner = (role?: string | null) =>
  OWNER_ROLES.includes(String(role || ''));
export const isOwnerOrAdmin = (role?: string | null) =>
  ADMIN_ROLES.includes(String(role || ''));

/** Authority level of a new candidate, from who gave it and what it is. */
export function authorityFor(input: {
  learningClass: LearningClass;
  source: LearningSource;
  proposerKind: LearningActor['kind'];
  proposerRole?: string | null;
}): number {
  if (input.proposerKind === 'customer') return AUTHORITY.customer;
  if (
    input.proposerKind === 'ai' ||
    input.source === 'ai_inferred' ||
    input.source === 'legacy_review' ||
    input.source === 'coaching'
  )
    return AUTHORITY.aiInferred;
  if (input.source === 'seed_import') return AUTHORITY.ownerInstruction;
  if (isOwnerOrAdmin(input.proposerRole)) {
    return input.learningClass === 'policy'
      ? AUTHORITY.policy
      : AUTHORITY.ownerInstruction;
  }
  return AUTHORITY.playbook;
}

/**
 * Authority of the item made when a person approves a candidate: an approved AI finding becomes an
 * approved playbook item (4); the owner explicitly replacing an item speaks as the owner (3).
 */
export function approvedItemAuthority(
  candidateAuthority: number,
  opts: { deciderRole?: string | null; explicitSupersede?: boolean },
): number {
  let a = Math.min(candidateAuthority, AUTHORITY.playbook);
  if (opts.explicitSupersede && isOwnerOrAdmin(opts.deciderRole))
    a = Math.min(a, AUTHORITY.ownerInstruction);
  return a;
}

// ───────────────────────────── Risk tiers (§5) ─────────────────────────────

const APPROACH_KINDS: PlaybookKind[] = [
  'qualification',
  'objection_move',
  'followup_timing',
  'example_chat',
];

/** 1 wording, 2 selling approach, 3 commercial promise / claim. Code decides; a hint can only raise it. */
export function riskTierFor(input: {
  learningClass: LearningClass;
  kind?: PlaybookKind | null;
  claim?: boolean;
  tierHint?: number | null;
}): 1 | 2 | 3 {
  let tier: 1 | 2 | 3;
  if (input.learningClass === 'policy' || input.claim) tier = 3;
  else if (input.learningClass === 'fact') tier = 2;
  else if (
    input.learningClass === 'style' &&
    (!input.kind || input.kind === 'style')
  )
    tier = 1;
  else if (input.kind && APPROACH_KINDS.includes(input.kind)) tier = 2;
  else tier = input.learningClass === 'style' ? 1 : 2;
  const hint = Number(input.tierHint);
  if (Number.isFinite(hint) && hint > tier)
    tier = Math.min(3, Math.round(hint)) as 1 | 2 | 3;
  return tier;
}

/** The playbook kind for a class when the classifier gave none. */
export function defaultKindFor(
  learningClass: LearningClass,
  inputKind?: string,
): PlaybookKind | null {
  if (inputKind === 'example_chat') return 'example_chat';
  if (learningClass === 'style') return 'style';
  if (learningClass === 'approach') return 'objection_move';
  return null;
}

// ───────────────────────────── Who may decide (§5) ─────────────────────────────

export type DecisionCheck = { ok: true } | { ok: false; reason: string };

/**
 * May this actor approve / reject / defer this candidate? Rules:
 * - An AI never decides (the proposer never approves; an AI proposer's idea needs a person).
 * - A person may not approve their own proposal, except the owner confirming their own teaching (nobody
 *   is above the owner to approve it) and an owner / admin stating a business fact.
 * - Tier 3 (commercial promise, limits, claims) and policy: the owner only; a claim also needs evidence.
 * - Tier 2: the owner, or owner and admins when the setting says so.
 * - Tier 1 and facts: owner or admin.
 */
export function canDecide(
  settings: LearningSettings,
  candidate: {
    riskTier: number;
    learningClass: LearningClass;
    proposerKind: LearningActor['kind'];
    proposerId: string | null;
    claim?: boolean;
    evidenceCount?: number;
  },
  decider: Pick<LearningActor, 'kind' | 'userId' | 'role'>,
): DecisionCheck {
  if (decider.kind === 'ai' || decider.kind === 'customer' || !decider.userId)
    return {
      ok: false,
      reason:
        'Only a person can approve, reject or roll back what the AI learns. Open AI training in Leadhood.',
    };
  // Own proposal: only the owner (their own teaching), or an owner / admin stating a business fact
  // (business facts are theirs to state, spec §2.3).
  const ownFactOk =
    candidate.learningClass === 'fact' && isOwnerOrAdmin(decider.role);
  if (
    candidate.proposerKind !== 'ai' &&
    candidate.proposerId &&
    candidate.proposerId === decider.userId &&
    !isOwner(decider.role) &&
    !ownFactOk
  )
    return {
      ok: false,
      reason: 'You proposed this change, so someone else has to approve it.',
    };
  if (candidate.riskTier >= 3 || candidate.learningClass === 'policy') {
    if (!isOwner(decider.role))
      return {
        ok: false,
        reason:
          'Only the owner can approve prices, discounts, promises and claims.',
      };
    if (
      candidate.claim &&
      !(candidate.evidenceCount && candidate.evidenceCount > 0)
    )
      return {
        ok: false,
        reason:
          'A product or legal claim needs evidence attached before it can be approved.',
      };
    return { ok: true };
  }
  if (candidate.riskTier === 2 && candidate.learningClass !== 'fact') {
    const ok =
      settings.tier2Approvers === 'owner_admin'
        ? isOwnerOrAdmin(decider.role)
        : isOwner(decider.role);
    return ok
      ? { ok: true }
      : {
          ok: false,
          reason:
            settings.tier2Approvers === 'owner_admin'
              ? 'Only the owner or an admin can approve a change to how the AI sells.'
              : 'Only the owner can approve a change to how the AI sells.',
        };
  }
  return isOwnerOrAdmin(decider.role)
    ? { ok: true }
    : {
        ok: false,
        reason: 'Only the owner or an admin can approve this change.',
      };
}

// ───────────────────────────── Same-idea signature ─────────────────────────────

const norm = (s: unknown) =>
  (typeof s === 'string' ? s : typeof s === 'number' ? String(s) : '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Trigger + behavior, normalized (case, punctuation, spacing). A rejected candidate keeps it, so the same
 * idea does not come back without new evidence.
 */
export function learningSignature(input: {
  learningClass: LearningClass;
  kind?: string | null;
  when?: PlaybookWhen | null;
  doText: string;
  factKey?: string | null;
}): string {
  const when = WHEN_FIELDS.map((f) => norm(input.when?.[f]) || '*').join('|');
  const head =
    input.learningClass === 'fact'
      ? `fact|${norm(input.factKey)}`
      : input.learningClass === 'policy'
        ? 'policy'
        : `${input.kind || input.learningClass}`;
  return createHash('sha256')
    .update(`${head}|${when}|${norm(input.doText)}`)
    .digest('hex');
}

// ───────────────────────────── Triggers ─────────────────────────────

const eqi = (a?: string | null, b?: string | null) => norm(a) === norm(b);
const blank = (v?: string | null) => !norm(v);

export function cleanWhen(w?: PlaybookWhen | null): Required<PlaybookWhen> {
  const out = {} as Required<PlaybookWhen>;
  for (const f of WHEN_FIELDS) {
    const v = w?.[f];
    out[f] = typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null;
  }
  return out;
}

/** Number of trigger fields set, plus one for a scope narrower than the org. */
export function specificity(item: {
  when?: PlaybookWhen | null;
  scope?: string | null;
}): number {
  let n = 0;
  for (const f of WHEN_FIELDS) if (!blank(item.when?.[f])) n++;
  if (item.scope && item.scope !== 'org') n++;
  return n;
}

/** Two triggers can fire on the same turn: every field equal, or empty on one side. */
export function triggersOverlap(
  a?: PlaybookWhen | null,
  b?: PlaybookWhen | null,
): boolean {
  return WHEN_FIELDS.every(
    (f) => blank(a?.[f]) || blank(b?.[f]) || eqi(a?.[f], b?.[f]),
  );
}

/** Does an item's trigger match this situation? An empty field on the item matches anything. */
export function matchesSituation(
  when: PlaybookWhen | null | undefined,
  s: PlaybookSituation,
): boolean {
  return WHEN_FIELDS.every((f) => blank(when?.[f]) || eqi(when?.[f], s[f]));
}

// ───────────────────────────── Conflict order (§4) ─────────────────────────────

export interface ConflictSide {
  id: string;
  authority: number;
  when?: PlaybookWhen | null;
  scope?: string | null;
  supersedesId?: string | null;
  createdAt: Date | string;
}

export type ConflictOutcome =
  /** The new item wins: the existing one is superseded. */
  | 'new_wins'
  /** The existing item wins: the candidate is turned down, with a note. */
  | 'existing_wins'
  /** Different scope: both stay; the narrower one is used where it applies. */
  | 'coexist_narrower'
  /** Two same-level instructions from authorized people: ask the owner, keep the older one live. */
  | 'open_question';

/**
 * Deterministic order: authority level first; inside a level narrower scope, then explicit
 * `supersedes`, then newer, except that two same-level instructions from authorized people
 * (levels 1 – 3) are never decided by age: the owner is asked and the older item stays live.
 */
export function resolveConflict(
  incoming: ConflictSide,
  existing: ConflictSide,
): ConflictOutcome {
  if (incoming.authority < existing.authority) return 'new_wins';
  if (incoming.authority > existing.authority) return 'existing_wins';
  if (specificity(incoming) !== specificity(existing))
    return 'coexist_narrower';
  if (incoming.supersedesId && incoming.supersedesId === existing.id)
    return 'new_wins';
  if (existing.supersedesId && existing.supersedesId === incoming.id)
    return 'existing_wins';
  if (incoming.authority <= AUTHORITY.ownerInstruction) return 'open_question';
  return new Date(incoming.createdAt).getTime() >=
    new Date(existing.createdAt).getTime()
    ? 'new_wins'
    : 'existing_wins';
}

/** Order matched items for the prompt: higher authority, narrower, more helpful, newer. */
export function rankItems<
  T extends {
    authority: number;
    when?: PlaybookWhen | null;
    scope?: string | null;
    helpedCount?: number;
    hurtCount?: number;
    updatedAt?: Date | string | null;
  },
>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      a.authority - b.authority ||
      specificity(b) - specificity(a) ||
      (b.helpedCount ?? 0) -
        (b.hurtCount ?? 0) -
        ((a.helpedCount ?? 0) - (a.hurtCount ?? 0)) ||
      new Date(b.updatedAt ?? 0).getTime() -
        new Date(a.updatedAt ?? 0).getTime(),
  );
}

// ───────────────────────────── Cap and rollout ─────────────────────────────

/** Active items after the change must stay within the cap ("retire one to add one"). */
export function capCheck(input: {
  activeCount: number;
  cap: number;
  adds: number;
  removes: number;
}): DecisionCheck {
  const after = input.activeCount + input.adds - input.removes;
  if (input.adds > 0 && after > input.cap)
    return {
      ok: false,
      reason: 'The playbook is full. Pick one item to retire to add this one.',
    };
  return { ok: true };
}

/** Stable 0 – 99 bucket for a conversation, the same in every process. */
export function rolloutBucket(conversationId: string): number {
  const h = createHash('sha256').update(String(conversationId)).digest();
  return h.readUInt32BE(0) % 100;
}

/**
 * Which pointer serves this conversation. During a partial rollout a turn without a conversation id
 * gets the fallback (the version that was fully live before).
 */
export function pickServedVersion(
  live: { rolloutPercent: number; fallbackVersionId: string | null },
  conversationId?: string | null,
): 'live' | 'fallback' {
  if (live.rolloutPercent >= 100 || !live.fallbackVersionId) return 'live';
  if (!conversationId) return 'fallback';
  return rolloutBucket(conversationId) < live.rolloutPercent
    ? 'live'
    : 'fallback';
}

/** Plain label of who may decide a candidate, for lists and cards. */
export function whoCanDecide(
  settings: LearningSettings,
  c: { riskTier: number; learningClass: LearningClass },
): 'owner' | 'owner_or_admin' {
  if (c.riskTier >= 3 || c.learningClass === 'policy') return 'owner';
  if (c.riskTier === 2 && c.learningClass !== 'fact')
    return settings.tier2Approvers === 'owner_admin'
      ? 'owner_or_admin'
      : 'owner';
  return 'owner_or_admin';
}
