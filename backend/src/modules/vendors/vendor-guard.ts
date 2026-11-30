/**
 * One guard for "this contact sells TO us" (owner rule, 2026-11-02): a vendor / supplier chat gets
 * no sales task, no follow-up / nudge and none of our product media — what they sell goes into the
 * vendor list instead (vendor_profiles + vendor_offerings).
 *
 * A contact is a vendor when any of these holds:
 *   - the chat carries a vendor label ("Type: Vendor", "Supplier", "Vendor / Supplier" …);
 *   - the lead carries such a tag (tags mirror the chat labels);
 *   - the lead's customer type runs in `collect` mode, or its label / slug says vendor / supplier
 *     (same rule as enquiry-quality.util.ts `isVendorLead`).
 * Task creators also skip a chat that has any label on the org's AI stop list.
 *
 * Every lookup FAILS OPEN (not a vendor, no stop label): a guard error must never hide a buyer.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { segmentPlaybooks } from '../../core/database/schema/business_rules.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  cleanStopLabels,
  matchStopLabel,
} from '../inbox/ai-stop-labels/ai-stop-labels.service.js';

/** Fired when a lead becomes a vendor (label / tag / customer type): the vendor profile is ensured. */
export const VENDOR_DETECTED_EVENT = 'vendor.detected';
export interface VendorDetectedEvent {
  organizationId: string;
  leadId: string;
  /** label | customer_type */
  via: string;
}

/** aiPauseReason prefix written by InboxService.pauseForStopLabel (kept in sync with STOP_LABEL_PAUSE_PREFIX). */
const STOP_LABEL_PAUSE_PREFIX = 'Label "';

/** "Type: Vendor", "Vendor", "Supplier", "Type: Supplier", "Vendor / Supplier", "Suplier". */
const VENDOR_LABEL_RE = /^\s*(?:type\s*:\s*)?(?:vendor|sup{1,2}lier)s?\b/i;
/** Customer-type label / slug (the Stone Expert slug is the typo'd `suplier`). */
const VENDOR_TYPE_RE = /vendor|suppl|supl/i;

export function isVendorLabel(label: unknown): boolean {
  return typeof label === 'string' && VENDOR_LABEL_RE.test(label);
}

export function firstVendorLabel(labels: unknown): string | null {
  if (!Array.isArray(labels)) return null;
  for (const l of labels) if (isVendorLabel(l)) return String(l);
  return null;
}

export function isVendorCustomerType(input: {
  mode?: string | null;
  label?: string | null;
  slug?: string | null;
}): boolean {
  if (
    String(input.mode ?? '')
      .trim()
      .toLowerCase() === 'collect'
  )
    return true;
  if (input.label && VENDOR_TYPE_RE.test(input.label)) return true;
  if (input.slug && VENDOR_TYPE_RE.test(input.slug)) return true;
  return false;
}

export function isStopLabelPauseReason(reason: unknown): boolean {
  return (
    typeof reason === 'string' && reason.startsWith(STOP_LABEL_PAUSE_PREFIX)
  );
}

/**
 * Task sources / types the vendor guard never blocks: vendor outreach is work ON vendors (ask for a
 * catalogue or rates), the one kind of task a vendor chat should get.
 */
export const VENDOR_GUARD_BYPASS_SOURCES: readonly string[] = ['vendor_outreach'];

export function isVendorGuardBypassSource(source: string | null | undefined): boolean {
  return !!source && VENDOR_GUARD_BYPASS_SOURCES.includes(source);
}

export interface VendorGuardInput {
  /** Task source / type being created; a bypass source (vendor_outreach) is never blocked. */
  taskSource?: string | null;
  chatLabels?: unknown;
  leadTags?: unknown;
  stopLabels?: string[];
  pauseReason?: string | null;
  segmentMode?: string | null;
  segmentLabel?: string | null;
  segmentSlug?: string | null;
}

export interface VendorGuard {
  /** The contact is a vendor / supplier. */
  vendor: boolean;
  /** The chat has an AI stop label (or was paused by one). */
  stopLabel: string | null;
  /** No sales task / follow-up for this chat. */
  blocked: boolean;
  /** vendor_label:<l> | vendor_type | stop_label:<l> | null */
  reason: string | null;
}

/** Pure decision used by every task creator and follow-up scheduler. */
export function decideVendorGuard(input: VendorGuardInput): VendorGuard {
  const label =
    firstVendorLabel(input.chatLabels) ?? firstVendorLabel(input.leadTags);
  const typeVendor = isVendorCustomerType({
    mode: input.segmentMode,
    label: input.segmentLabel,
    slug: input.segmentSlug,
  });
  const stop =
    matchStopLabel(input.chatLabels, input.stopLabels ?? []) ??
    (isStopLabelPauseReason(input.pauseReason)
      ? String(input.pauseReason)
          .slice(STOP_LABEL_PAUSE_PREFIX.length)
          .split('"')[0] || 'stop label'
      : null);
  const vendor = Boolean(label) || typeVendor;
  if (isVendorGuardBypassSource(input.taskSource)) {
    return { vendor, stopLabel: stop, blocked: false, reason: null };
  }
  const reason = label
    ? `vendor_label:${label}`
    : typeVendor
      ? 'vendor_type'
      : stop
        ? `stop_label:${stop}`
        : null;
  return { vendor, stopLabel: stop, blocked: Boolean(reason), reason };
}

export const NOT_BLOCKED: VendorGuard = {
  vendor: false,
  stopLabel: null,
  blocked: false,
  reason: null,
};

type Db = DatabaseService['db'];
export type VendorGuardDb = Pick<DatabaseService, 'db'> | Db | null | undefined;

function resolveDb(dbLike: VendorGuardDb): Db | null {
  if (!dbLike) return null;
  if (typeof (dbLike as Db).select === 'function') return dbLike as Db;
  const inner = (dbLike as Pick<DatabaseService, 'db'>).db;
  return inner && typeof (inner as Db).select === 'function'
    ? (inner as Db)
    : null;
}

/**
 * Loads the chat labels, lead tags, customer type and org stop list for a lead and/or chat and
 * returns the guard. Pass whichever ids the caller has; the other is resolved.
 */
export async function isVendorOrStopLabelled(
  dbLike: VendorGuardDb,
  organizationId: string,
  ids: { leadId?: string | null; conversationId?: string | null },
): Promise<VendorGuard> {
  const db = resolveDb(dbLike);
  if (!db || (!ids.leadId && !ids.conversationId)) return NOT_BLOCKED;
  try {
    let leadId = ids.leadId ?? null;
    let conversationId = ids.conversationId ?? null;
    let chat:
      | {
          labels: unknown;
          aiPauseReason: string | null;
          activeLeadId: string | null;
        }
      | undefined;
    if (conversationId) {
      const rows = await db
        .select({
          labels: conversations.labels,
          aiPauseReason: conversations.aiPauseReason,
          activeLeadId: conversations.activeLeadId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, organizationId),
          ),
        )
        .limit(1);
      chat = Array.isArray(rows) ? rows[0] : undefined;
      leadId = leadId ?? chat?.activeLeadId ?? null;
    }

    let lead:
      | {
          tags: unknown;
          conversationId: string | null;
          segmentLabel: string | null;
          segmentSlug: string | null;
          segmentMode: string | null;
          segmentStatus: string | null;
        }
      | undefined;
    if (leadId) {
      const rows = await db
        .select({
          tags: leads.tags,
          conversationId: leads.conversationId,
          segmentLabel: nurtureSegments.label,
          segmentSlug: nurtureSegments.slug,
          segmentMode: segmentPlaybooks.mode,
          segmentStatus: leads.segmentClassificationStatus,
        })
        .from(leads)
        .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
        .leftJoin(
          segmentPlaybooks,
          and(
            eq(segmentPlaybooks.segmentId, leads.segmentId),
            eq(segmentPlaybooks.organizationId, organizationId),
            eq(segmentPlaybooks.isActive, true),
          ),
        )
        .where(
          and(
            eq(leads.id, leadId),
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      lead = Array.isArray(rows) ? rows[0] : undefined;
    }

    if (!chat && lead?.conversationId) {
      conversationId = lead.conversationId;
      const rows = await db
        .select({
          labels: conversations.labels,
          aiPauseReason: conversations.aiPauseReason,
          activeLeadId: conversations.activeLeadId,
        })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      chat = Array.isArray(rows) ? rows[0] : undefined;
    }

    const orgRows = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = ((Array.isArray(orgRows) ? orgRows[0]?.settings : null) ||
      {}) as Record<string, unknown>;

    // A customer type the AI only guessed ('provisional') does not make a vendor: a buyer
    // mis-typed as supplier would silently lose every task and follow-up.
    const typeSure = lead?.segmentStatus !== 'provisional';
    return decideVendorGuard({
      chatLabels: chat?.labels,
      leadTags: lead?.tags,
      stopLabels: cleanStopLabels(settings.aiStopLabels),
      pauseReason: chat?.aiPauseReason ?? null,
      segmentMode: typeSure ? (lead?.segmentMode ?? null) : null,
      segmentLabel: typeSure ? (lead?.segmentLabel ?? null) : null,
      segmentSlug: typeSure ? (lead?.segmentSlug ?? null) : null,
    });
  } catch {
    return NOT_BLOCKED;
  }
}

/** True when the customer type (segment) is a vendor / supplier type. Fails closed to false. */
export async function isVendorSegment(
  dbLike: VendorGuardDb,
  organizationId: string,
  segmentId: string | null | undefined,
): Promise<boolean> {
  const db = resolveDb(dbLike);
  if (!db || !segmentId) return false;
  try {
    const rows = await db
      .select({
        label: nurtureSegments.label,
        slug: nurtureSegments.slug,
        mode: segmentPlaybooks.mode,
      })
      .from(nurtureSegments)
      .leftJoin(
        segmentPlaybooks,
        and(
          eq(segmentPlaybooks.segmentId, nurtureSegments.id),
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.isActive, true),
        ),
      )
      .where(
        and(
          eq(nurtureSegments.id, segmentId),
          eq(nurtureSegments.organizationId, organizationId),
        ),
      )
      .limit(1);
    const row = Array.isArray(rows) ? rows[0] : undefined;
    return row ? isVendorCustomerType(row) : false;
  } catch {
    return false;
  }
}
