/**
 * DB lookups for a customer type's MODE (see orchestration-v2/customer-type-mode.util.ts), written as
 * plain functions so follow-ups, broadcasts, stage progression and the MCP layer can gate on the mode
 * without new DI edges into the AI module.
 *
 * Every lookup FAILS OPEN to `sell` / "exclude nothing": a mode check must never stop a reply, a
 * follow-up or a broadcast on its own. Callers pass either the DatabaseService or its drizzle handle.
 */
import { and, eq, inArray, ne } from 'drizzle-orm';
import type { DatabaseService } from '../../../../core/database/database.service.js';
import { businessProfiles, segmentPlaybooks } from '../../../../core/database/schema/business_rules.js';
import { leads, type LeadNurtureMeta } from '../../../../core/database/schema/leads.js';
import {
  normalizeAiPurpose,
  normalizeCustomerTypeMode,
  normalizeCustomerTypeReplyTask,
  resolveReplyMode,
  type AiPurpose,
  type CustomerTypeMode,
  type CustomerTypeReplyTask,
} from '../orchestration-v2/customer-type-mode.util.js';

type Db = DatabaseService['db'];
export type DbLike = Pick<DatabaseService, 'db'> | Db | null | undefined;

function resolveDb(dbLike: DbLike): Db | null {
  if (!dbLike) return null;
  if (typeof (dbLike as Db).select === 'function') return dbLike as Db;
  const inner = (dbLike as Pick<DatabaseService, 'db'>).db;
  return inner && typeof (inner as Db).select === 'function' ? (inner as Db) : null;
}

/** What the org's AI is for (business_profiles.ai_purpose); `sales` on any error. */
export async function orgAiPurpose(dbLike: DbLike, organizationId: string): Promise<AiPurpose> {
  const db = resolveDb(dbLike);
  if (!db) return 'sales';
  try {
    const rows = await db
      .select({ aiPurpose: businessProfiles.aiPurpose })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    return normalizeAiPurpose(Array.isArray(rows) ? rows[0]?.aiPurpose : undefined);
  } catch {
    return 'sales';
  }
}

/**
 * Mode a chat runs in: the customer type's own mode, or `support` for any sell-mode / untyped chat
 * when the org's AI is a support desk. `sell` when nothing says otherwise or on any error.
 */
export async function customerTypeModeForSegment(
  dbLike: DbLike,
  organizationId: string,
  segmentId: string | null | undefined,
): Promise<CustomerTypeMode> {
  return resolveReplyMode(
    await segmentOwnMode(dbLike, organizationId, segmentId),
    await orgAiPurpose(dbLike, organizationId),
  );
}

/** Mode of one customer type; `sell` when the type has no (active) playbook or on any error. */
async function segmentOwnMode(
  dbLike: DbLike,
  organizationId: string,
  segmentId: string | null | undefined,
): Promise<CustomerTypeMode> {
  if (!segmentId) return 'sell';
  const db = resolveDb(dbLike);
  if (!db) return 'sell';
  try {
    const rows = await db
      .select({ mode: segmentPlaybooks.mode })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.segmentId, segmentId),
          eq(segmentPlaybooks.isActive, true),
        ),
      )
      .limit(1);
    return normalizeCustomerTypeMode(Array.isArray(rows) ? rows[0]?.mode : undefined);
  } catch {
    return 'sell';
  }
}

/** The lead columns a mode lookup reads. */
export interface LeadSegmentRow {
  segmentId?: string | null;
  segmentClassificationStatus?: string | null;
  nurtureMeta?: LeadNurtureMeta | null;
}

/**
 * The customer type whose MODE applies to a lead row: a provisional (likely, unconfirmed) type never
 * switches the reply mode — the previous confirmed type (nurture_meta.segment.previousSegmentId)
 * applies, `sell` when there is none.
 */
export function effectiveSegmentIdForMode(row: LeadSegmentRow | null | undefined): string | null {
  if (!row) return null;
  if (row.segmentClassificationStatus === 'provisional') {
    return row.nurtureMeta?.segment?.previousSegmentId ?? null;
  }
  return row.segmentId ?? null;
}

/** Mode for a lead row already in hand (no lead query). */
export async function customerTypeModeForLeadRow(
  dbLike: DbLike,
  organizationId: string,
  row: LeadSegmentRow | null | undefined,
): Promise<CustomerTypeMode> {
  return customerTypeModeForSegment(dbLike, organizationId, effectiveSegmentIdForMode(row));
}

/** Mode of the lead's customer type; `sell` for an untyped lead or on any error. */
export async function customerTypeModeForLead(
  dbLike: DbLike,
  organizationId: string,
  leadId: string,
): Promise<CustomerTypeMode> {
  const db = resolveDb(dbLike);
  if (!db) return 'sell';
  try {
    const rows = await db
      .select({
        segmentId: leads.segmentId,
        segmentClassificationStatus: leads.segmentClassificationStatus,
        nurtureMeta: leads.nurtureMeta,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    return customerTypeModeForLeadRow(db, organizationId, Array.isArray(rows) ? rows[0] : null);
  } catch {
    return 'sell';
  }
}

/** Segment ids whose active playbook is not in sell mode — excluded from sales automation audiences. */
export async function nonSellSegmentIds(dbLike: DbLike, organizationId: string): Promise<string[]> {
  const db = resolveDb(dbLike);
  if (!db) return [];
  try {
    const rows = await db
      .select({ segmentId: segmentPlaybooks.segmentId })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.isActive, true),
          ne(segmentPlaybooks.mode, 'sell'),
        ),
      );
    return Array.isArray(rows) ? rows.map((r) => r.segmentId).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/**
 * `excludeSegmentId` (csv) for a lead query: the caller's own exclusions plus every non-sell
 * customer type — so broadcasts and campaigns never pick vendors / suppliers.
 */
export async function withNonSellSegmentsExcluded(
  dbLike: DbLike,
  organizationId: string,
  existing?: string | null,
): Promise<string | undefined> {
  const ids = new Set(
    String(existing || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  for (const id of await nonSellSegmentIds(dbLike, organizationId)) ids.add(id);
  return ids.size ? [...ids].join(',') : undefined;
}

/** Lead ids (from `leadIds`) whose customer type is not in sell mode. */
export async function nonSellLeadIds(
  dbLike: DbLike,
  organizationId: string,
  leadIds: string[],
): Promise<Set<string>> {
  if (!leadIds.length) return new Set();
  const db = resolveDb(dbLike);
  if (!db) return new Set();
  const segs = await nonSellSegmentIds(db, organizationId);
  if (!segs.length) return new Set();
  try {
    const rows = await db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          inArray(leads.id, leadIds),
          inArray(leads.segmentId, segs),
        ),
      );
    return new Set(Array.isArray(rows) ? rows.map((r) => r.id) : []);
  } catch {
    return new Set();
  }
}

/** Reply-task setting of the lead's customer type; `auto` for an untyped lead or on any error. */
export async function customerTypeReplyTaskForLead(
  dbLike: DbLike,
  organizationId: string,
  leadId: string | null | undefined,
): Promise<CustomerTypeReplyTask> {
  if (!leadId) return 'auto';
  const db = resolveDb(dbLike);
  if (!db) return 'auto';
  try {
    const leadRows = await db
      .select({
        segmentId: leads.segmentId,
        segmentClassificationStatus: leads.segmentClassificationStatus,
        nurtureMeta: leads.nurtureMeta,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    const segmentId = effectiveSegmentIdForMode(Array.isArray(leadRows) ? leadRows[0] : null);
    if (!segmentId) return 'auto';
    const rows = await db
      .select({ replyTask: segmentPlaybooks.replyTask })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.segmentId, segmentId),
          eq(segmentPlaybooks.isActive, true),
        ),
      )
      .limit(1);
    return normalizeCustomerTypeReplyTask(Array.isArray(rows) ? rows[0]?.replyTask : undefined);
  } catch {
    return 'auto';
  }
}
