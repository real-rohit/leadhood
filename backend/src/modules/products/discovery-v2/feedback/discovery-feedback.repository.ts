import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import {
  discoveryFeedback,
  discoveryFeedbackAudit,
  discoveryFeedbackCases,
  discoveryFeedbackPairs,
  discoveryFeedbackProposals,
  discoveryFeedbackSearches,
  type DiscoveryFeedbackCaseRow,
  type DiscoveryFeedbackPairRow,
  type DiscoveryFeedbackProposalRow,
  type DiscoveryFeedbackRow,
  type DiscoveryFeedbackSearchRow,
  type PairStatus,
  type ProposalStatus,
} from '../../../../core/database/schema/discovery_feedback.js';
import {
  conversations,
  messages,
} from '../../../../core/database/schema/conversations.js';
import { conversationEvents } from '../../../../core/database/schema/orchestration_events.js';
import { organizations } from '../../../../core/database/schema/organizations.js';
import { products } from '../../../../core/database/schema/products.js';
import { proformaInvoices } from '../../../../core/database/schema/documents.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string =>
  typeof s === 'string' && UUID_RE.test(s);

export type NewSearch = typeof discoveryFeedbackSearches.$inferInsert;
export type NewFeedback = typeof discoveryFeedback.$inferInsert;
export type NewPair = typeof discoveryFeedbackPairs.$inferInsert;
export type NewProposal = typeof discoveryFeedbackProposals.$inferInsert;

export interface AuditInput {
  itemKind: 'feedback' | 'pair' | 'proposal' | 'case' | 'settings';
  itemId: string;
  action: string;
  actorId: string | null;
  actorRole: string | null;
  via: string;
  detail?: Record<string, unknown>;
}

/**
 * All reads and writes of the D5 tables. Every call runs in a transaction that first sets
 * app.current_org_id (FORCE row-level security of migration 0472), and every query also filters by
 * organization_id, so isolation holds twice. messages / conversations / products / ledger reads are
 * org-filtered the same way (those tables have no RLS).
 */
@Injectable()
export class DiscoveryFeedbackRepository {
  constructor(private readonly database: DatabaseService) {}

  private get db(): any {
    return this.database.db;
  }

  withOrg<T>(organizationId: string, fn: (tx: any) => Promise<T>): Promise<T> {
    if (!isUuid(organizationId))
      throw new Error('organizationId must be a uuid');
    return this.db.transaction(async (tx: any) => {
      await tx.execute(
        sql`select set_config('app.current_org_id', ${organizationId}, true)`,
      );
      return fn(tx);
    });
  }

  // ── settings (organizations.settings) ─────────────────────────────────

  async orgSettings(organizationId: string): Promise<Record<string, unknown>> {
    if (!isUuid(organizationId)) return {};
    const [row] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return (row?.settings as Record<string, unknown>) || {};
  }

  async saveSettings(organizationId: string, value: Record<string, unknown>) {
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{discoveryFeedback}', ${JSON.stringify(value)}::jsonb, true)`,
      })
      .where(eq(organizations.id, organizationId));
  }

  /** Orgs with engine v2 on (the automatic-signal job only looks at these). */
  async orgsWithEngineV2(): Promise<string[]> {
    const rows = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        sql`(${organizations.settings} -> 'discoveryV2' ->> 'enabled') = 'true'`,
      );
    return rows.map((r: any) => String(r.id));
  }

  // ── searches ────────────────────────────────────────────────────────

  insertSearch(
    organizationId: string,
    row: Omit<NewSearch, 'organizationId'>,
  ): Promise<DiscoveryFeedbackSearchRow> {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .insert(discoveryFeedbackSearches)
        .values({ ...row, organizationId })
        .returning();
      return r;
    });
  }

  getSearch(
    organizationId: string,
    id: string,
  ): Promise<DiscoveryFeedbackSearchRow | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select()
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            eq(discoveryFeedbackSearches.id, id),
          ),
        )
        .limit(1);
      return r ?? null;
    });
  }

  searchesForConversation(
    organizationId: string,
    conversationId: string,
    limit = 200,
  ): Promise<DiscoveryFeedbackSearchRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            eq(discoveryFeedbackSearches.conversationId, conversationId),
            gte(
              discoveryFeedbackSearches.createdAt,
              sql`now() - interval '90 days'`,
            ),
          ),
        )
        .orderBy(desc(discoveryFeedbackSearches.createdAt))
        .limit(limit),
    );
  }

  /** Searches older than `olderThanMin` minutes not yet scanned for automatic signals. */
  searchesToScan(
    organizationId: string,
    olderThanMin: number,
    limit = 200,
  ): Promise<DiscoveryFeedbackSearchRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            isNull(discoveryFeedbackSearches.signalsScannedAt),
            lte(
              discoveryFeedbackSearches.createdAt,
              sql`now() - make_interval(mins => ${olderThanMin})`,
            ),
            gte(
              discoveryFeedbackSearches.createdAt,
              sql`now() - interval '14 days'`,
            ),
          ),
        )
        .orderBy(asc(discoveryFeedbackSearches.createdAt))
        .limit(limit),
    );
  }

  markScanned(organizationId: string, ids: string[]) {
    if (!ids.length) return Promise.resolve();
    return this.withOrg(organizationId, (tx) =>
      tx
        .update(discoveryFeedbackSearches)
        .set({ signalsScannedAt: new Date() })
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            inArray(discoveryFeedbackSearches.id, ids),
          ),
        ),
    );
  }

  /** How many searches since `since` the correction step changed with any of these pairs. */
  async stepCount(
    organizationId: string,
    pairIds: string[],
    since?: Date | null,
  ): Promise<number> {
    if (!pairIds.length) return 0;
    return this.withOrg(organizationId, async (tx) => {
      const ids = sql.join(
        pairIds.map((id) => sql`${id}`),
        sql`, `,
      );
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            sql`${discoveryFeedbackSearches.step} -> 'pairIds' ?| array[${ids}]::text[]`,
            since ? gte(discoveryFeedbackSearches.createdAt, since) : sql`true`,
          ),
        );
      return Number(r?.n ?? 0);
    });
  }

  async searchesChangedSince(
    organizationId: string,
    since: Date,
  ): Promise<{ total: number; changed: number }> {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          changed: sql<number>`count(*) filter (where ${discoveryFeedbackSearches.step} is not null)::int`,
        })
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            gte(discoveryFeedbackSearches.createdAt, since),
          ),
        );
      return { total: Number(r?.total ?? 0), changed: Number(r?.changed ?? 0) };
    });
  }

  // ── messages, conversations, ledger (no RLS; org-filtered) ─────────────

  async conversationLead(
    organizationId: string,
    conversationId: string,
  ): Promise<string | null> {
    const [r] = await this.db
      .select({ leadId: conversations.activeLeadId })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.id, conversationId),
        ),
      )
      .limit(1);
    return r?.leadId ? String(r.leadId) : null;
  }

  /** Visible chat messages of a conversation between two times, oldest first. */
  messagesBetween(
    organizationId: string,
    conversationId: string,
    from: Date,
    to: Date,
    limit = 400,
  ) {
    return this.db
      .select({
        id: messages.id,
        senderType: messages.senderType,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          gte(messages.createdAt, from),
          lte(messages.createdAt, to),
        ),
      )
      .orderBy(asc(messages.createdAt))
      .limit(limit);
  }

  /** Last chat lines before a moment (customer and business), oldest first. */
  async chatBefore(
    organizationId: string,
    conversationId: string,
    at: Date,
    n = 6,
  ) {
    const rows = await this.db
      .select({ senderType: messages.senderType, content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          lte(messages.createdAt, at),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(n);
    return rows
      .reverse()
      .filter((r: any) => typeof r.content === 'string' && r.content.trim())
      .map((r: any) => ({
        who: r.senderType === 'customer' ? 'customer' : 'business',
        text: String(r.content).slice(0, 400),
      }));
  }

  /** Ledger outcomes (visit stage, proforma, won / sale) of a lead after a moment. */
  outcomesAfter(organizationId: string, leadId: string, from: Date) {
    return this.db
      .select({
        payload: conversationEvents.payload,
        sourceRef: conversationEvents.sourceRef,
        createdAt: conversationEvents.createdAt,
      })
      .from(conversationEvents)
      .where(
        and(
          eq(conversationEvents.organizationId, organizationId),
          eq(conversationEvents.leadId, leadId),
          eq(conversationEvents.eventType, 'outcome'),
          gte(conversationEvents.createdAt, from),
        ),
      )
      .limit(200);
  }

  /** Product ids on the items of these proformas (org-filtered). */
  async proformaProductIds(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string[]>> {
    const clean = ids.filter(isUuid);
    if (!clean.length) return new Map();
    const rows = await this.db
      .select({ id: proformaInvoices.id, data: proformaInvoices.data })
      .from(proformaInvoices)
      .where(
        and(
          eq(proformaInvoices.organizationId, organizationId),
          inArray(proformaInvoices.id, clean),
        ),
      );
    return new Map(
      rows.map((r: any) => [
        String(r.id),
        (Array.isArray(r.data?.items) ? r.data.items : [])
          .map((i: any) => String(i?.productId || ''))
          .filter(isUuid),
      ]),
    );
  }

  // ── products ────────────────────────────────────────────────────────

  async liveProductIds(
    organizationId: string,
    ids: string[],
  ): Promise<Set<string>> {
    const clean = ids.filter(isUuid);
    if (!clean.length) return new Set();
    const rows = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, clean),
          isNull(products.deletedAt),
        ),
      );
    return new Set(rows.map((r: any) => String(r.id)));
  }

  async productNames(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const clean = [...new Set(ids.filter(isUuid))];
    if (!clean.length) return new Map();
    const rows = await this.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, clean),
        ),
      );
    return new Map(rows.map((r: any) => [String(r.id), String(r.name)]));
  }

  async findProductIds(
    organizationId: string,
    q: string,
    limit = 20,
  ): Promise<string[]> {
    const term = q.trim().slice(0, 80);
    const rows = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
          eq(products.isActive, true),
          term
            ? ilike(
                products.name,
                `%${term.replace(/[%_\\]/g, (m) => `\\${m}`)}%`,
              )
            : sql`true`,
        ),
      )
      .orderBy(asc(products.name))
      .limit(limit);
    return rows.map((r: any) => String(r.id));
  }

  // ── feedback ────────────────────────────────────────────────────────

  insertFeedback(
    organizationId: string,
    row: Omit<NewFeedback, 'organizationId'>,
    tx?: any,
  ): Promise<DiscoveryFeedbackRow> {
    const run = async (t: any) => {
      const [r] = await t
        .insert(discoveryFeedback)
        .values({ ...row, organizationId })
        .returning();
      return r;
    };
    return tx ? run(tx) : this.withOrg(organizationId, run);
  }

  getFeedback(
    organizationId: string,
    id: string,
  ): Promise<DiscoveryFeedbackRow | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select()
        .from(discoveryFeedback)
        .where(
          and(
            eq(discoveryFeedback.organizationId, organizationId),
            eq(discoveryFeedback.id, id),
          ),
        )
        .limit(1);
      return r ?? null;
    });
  }

  updateFeedback(
    organizationId: string,
    id: string,
    patch: Partial<NewFeedback>,
  ) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .update(discoveryFeedback)
        .set(patch)
        .where(
          and(
            eq(discoveryFeedback.organizationId, organizationId),
            eq(discoveryFeedback.id, id),
          ),
        ),
    );
  }

  feedbackForSearches(
    organizationId: string,
    searchIds: string[],
  ): Promise<DiscoveryFeedbackRow[]> {
    if (!searchIds.length) return Promise.resolve([]);
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedback)
        .where(
          and(
            eq(discoveryFeedback.organizationId, organizationId),
            inArray(discoveryFeedback.searchId, searchIds),
            isNull(discoveryFeedback.undoneAt),
          ),
        )
        .orderBy(desc(discoveryFeedback.createdAt)),
    );
  }

  feedbackCounts(organizationId: string, since: Date) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select({
          verdict: discoveryFeedback.verdict,
          n: sql<number>`count(*)::int`,
        })
        .from(discoveryFeedback)
        .where(
          and(
            eq(discoveryFeedback.organizationId, organizationId),
            isNull(discoveryFeedback.undoneAt),
            gte(discoveryFeedback.createdAt, since),
          ),
        )
        .groupBy(discoveryFeedback.verdict),
    );
  }

  // ── pairs ───────────────────────────────────────────────────────────

  insertPairs(
    organizationId: string,
    rows: Array<Omit<NewPair, 'organizationId'>>,
    tx?: any,
  ): Promise<DiscoveryFeedbackPairRow[]> {
    if (!rows.length) return Promise.resolve([]);
    const run = (t: any) =>
      t
        .insert(discoveryFeedbackPairs)
        .values(rows.map((r) => ({ ...r, organizationId })))
        .returning();
    return tx ? run(tx) : this.withOrg(organizationId, run);
  }

  setPairStatus(
    organizationId: string,
    ids: string[],
    status: PairStatus,
    approver?: { userId: string | null; role: string | null },
  ) {
    if (!ids.length) return Promise.resolve();
    return this.withOrg(organizationId, (tx) =>
      tx
        .update(discoveryFeedbackPairs)
        .set({
          status,
          updatedAt: new Date(),
          ...(status === 'active' && approver
            ? {
                approvedBy: approver.userId,
                approvedRole: approver.role,
                approvedAt: new Date(),
              }
            : {}),
        })
        .where(
          and(
            eq(discoveryFeedbackPairs.organizationId, organizationId),
            inArray(discoveryFeedbackPairs.id, ids),
          ),
        ),
    );
  }

  setPairProposal(organizationId: string, ids: string[], proposalId: string) {
    if (!ids.length) return Promise.resolve();
    return this.withOrg(organizationId, (tx) =>
      tx
        .update(discoveryFeedbackPairs)
        .set({ proposalId })
        .where(
          and(
            eq(discoveryFeedbackPairs.organizationId, organizationId),
            inArray(discoveryFeedbackPairs.id, ids),
          ),
        ),
    );
  }

  pairsByIds(
    organizationId: string,
    ids: string[],
  ): Promise<DiscoveryFeedbackPairRow[]> {
    const clean = ids.filter(isUuid);
    if (!clean.length) return Promise.resolve([]);
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackPairs)
        .where(
          and(
            eq(discoveryFeedbackPairs.organizationId, organizationId),
            inArray(discoveryFeedbackPairs.id, clean),
          ),
        ),
    );
  }

  pairsOfFeedback(
    organizationId: string,
    feedbackId: string,
  ): Promise<DiscoveryFeedbackPairRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackPairs)
        .where(
          and(
            eq(discoveryFeedbackPairs.organizationId, organizationId),
            eq(discoveryFeedbackPairs.feedbackId, feedbackId),
          ),
        ),
    );
  }

  /** Active pairs of the org (the correction step reads these; newest first, capped). */
  activePairs(
    organizationId: string,
    limit = 5000,
  ): Promise<DiscoveryFeedbackPairRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackPairs)
        .where(
          and(
            eq(discoveryFeedbackPairs.organizationId, organizationId),
            eq(discoveryFeedbackPairs.status, 'active'),
          ),
        )
        .orderBy(desc(discoveryFeedbackPairs.updatedAt))
        .limit(limit),
    );
  }

  pairCounts(organizationId: string) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select({
          status: discoveryFeedbackPairs.status,
          polarity: discoveryFeedbackPairs.polarity,
          n: sql<number>`count(*)::int`,
        })
        .from(discoveryFeedbackPairs)
        .where(eq(discoveryFeedbackPairs.organizationId, organizationId))
        .groupBy(
          discoveryFeedbackPairs.status,
          discoveryFeedbackPairs.polarity,
        ),
    );
  }

  // ── proposals ───────────────────────────────────────────────────────

  /** Insert; a proposal with the same dedupe key is never made twice (returns null then). */
  async insertProposal(
    organizationId: string,
    row: Omit<NewProposal, 'organizationId'>,
    tx?: any,
  ): Promise<DiscoveryFeedbackProposalRow | null> {
    const run = async (t: any) => {
      const q = t
        .insert(discoveryFeedbackProposals)
        .values({ ...row, organizationId });
      const [r] = row.dedupeKey
        ? await q
            .onConflictDoNothing({
              target: [
                discoveryFeedbackProposals.organizationId,
                discoveryFeedbackProposals.dedupeKey,
              ],
              where: sql`${discoveryFeedbackProposals.dedupeKey} IS NOT NULL`,
            })
            .returning()
        : await q.returning();
      return r ?? null;
    };
    return tx ? run(tx) : this.withOrg(organizationId, run);
  }

  getProposalByDedupe(
    organizationId: string,
    dedupeKey: string,
  ): Promise<DiscoveryFeedbackProposalRow | null> {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select()
        .from(discoveryFeedbackProposals)
        .where(
          and(
            eq(discoveryFeedbackProposals.organizationId, organizationId),
            eq(discoveryFeedbackProposals.dedupeKey, dedupeKey),
          ),
        )
        .limit(1);
      return r ?? null;
    });
  }

  /** Searches of the last `days` days with something shown (for outcome evidence). */
  searchesWithShown(
    organizationId: string,
    minDays: number,
    maxDays: number,
    limit = 2000,
  ): Promise<DiscoveryFeedbackSearchRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackSearches)
        .where(
          and(
            eq(discoveryFeedbackSearches.organizationId, organizationId),
            sql`jsonb_array_length(${discoveryFeedbackSearches.shownIds}) > 0`,
            lte(
              discoveryFeedbackSearches.createdAt,
              sql`now() - make_interval(days => ${minDays})`,
            ),
            gte(
              discoveryFeedbackSearches.createdAt,
              sql`now() - make_interval(days => ${maxDays})`,
            ),
          ),
        )
        .orderBy(desc(discoveryFeedbackSearches.createdAt))
        .limit(limit),
    );
  }

  getProposal(
    organizationId: string,
    id: string,
  ): Promise<DiscoveryFeedbackProposalRow | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select()
        .from(discoveryFeedbackProposals)
        .where(
          and(
            eq(discoveryFeedbackProposals.organizationId, organizationId),
            eq(discoveryFeedbackProposals.id, id),
          ),
        )
        .limit(1);
      return r ?? null;
    });
  }

  updateProposal(
    organizationId: string,
    id: string,
    patch: Partial<NewProposal>,
  ) {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .update(discoveryFeedbackProposals)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(discoveryFeedbackProposals.organizationId, organizationId),
            eq(discoveryFeedbackProposals.id, id),
          ),
        )
        .returning();
      return r as DiscoveryFeedbackProposalRow;
    });
  }

  proposalsOfFeedback(
    organizationId: string,
    feedbackId: string,
  ): Promise<DiscoveryFeedbackProposalRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackProposals)
        .where(
          and(
            eq(discoveryFeedbackProposals.organizationId, organizationId),
            eq(discoveryFeedbackProposals.feedbackId, feedbackId),
          ),
        ),
    );
  }

  async listProposals(
    organizationId: string,
    f: {
      status?: ProposalStatus;
      kind?: string;
      origin?: string;
      limit: number;
      offset: number;
      since?: Date;
    },
  ): Promise<{ total: number; rows: DiscoveryFeedbackProposalRow[] }> {
    return this.withOrg(organizationId, async (tx) => {
      const where = and(
        eq(discoveryFeedbackProposals.organizationId, organizationId),
        f.status ? eq(discoveryFeedbackProposals.status, f.status) : sql`true`,
        f.kind ? eq(discoveryFeedbackProposals.kind, f.kind as any) : sql`true`,
        f.origin
          ? eq(discoveryFeedbackProposals.origin, f.origin as any)
          : sql`true`,
        f.since
          ? gte(discoveryFeedbackProposals.updatedAt, f.since)
          : sql`true`,
      );
      const [c] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(discoveryFeedbackProposals)
        .where(where);
      const rows = await tx
        .select()
        .from(discoveryFeedbackProposals)
        .where(where)
        .orderBy(desc(discoveryFeedbackProposals.createdAt))
        .limit(f.limit)
        .offset(f.offset);
      return { total: Number(c?.n ?? 0), rows };
    });
  }

  proposalCounts(organizationId: string) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select({
          status: discoveryFeedbackProposals.status,
          kind: discoveryFeedbackProposals.kind,
          n: sql<number>`count(*)::int`,
        })
        .from(discoveryFeedbackProposals)
        .where(eq(discoveryFeedbackProposals.organizationId, organizationId))
        .groupBy(
          discoveryFeedbackProposals.status,
          discoveryFeedbackProposals.kind,
        ),
    );
  }

  // ── test cases ──────────────────────────────────────────────────────

  async insertCase(
    organizationId: string,
    row: Omit<typeof discoveryFeedbackCases.$inferInsert, 'organizationId'>,
  ): Promise<DiscoveryFeedbackCaseRow | null> {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .insert(discoveryFeedbackCases)
        .values({ ...row, organizationId })
        .onConflictDoNothing({
          target: [
            discoveryFeedbackCases.organizationId,
            discoveryFeedbackCases.caseId,
          ],
        })
        .returning();
      return r ?? null;
    });
  }

  listCases(
    organizationId: string,
    opts: { notExported?: boolean } = {},
  ): Promise<DiscoveryFeedbackCaseRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackCases)
        .where(
          and(
            eq(discoveryFeedbackCases.organizationId, organizationId),
            opts.notExported
              ? isNull(discoveryFeedbackCases.exportedVersion)
              : sql`true`,
          ),
        )
        .orderBy(asc(discoveryFeedbackCases.createdAt)),
    );
  }

  /** Only cases not yet written to a golden file may be removed (undo); exported cases are permanent. */
  removeUnexportedCases(
    organizationId: string,
    by: { feedbackId?: string; proposalId?: string },
  ) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .delete(discoveryFeedbackCases)
        .where(
          and(
            eq(discoveryFeedbackCases.organizationId, organizationId),
            isNull(discoveryFeedbackCases.exportedVersion),
            by.feedbackId
              ? eq(discoveryFeedbackCases.feedbackId, by.feedbackId)
              : sql`true`,
            by.proposalId
              ? eq(discoveryFeedbackCases.proposalId, by.proposalId)
              : sql`true`,
            by.feedbackId || by.proposalId ? sql`true` : sql`false`,
          ),
        ),
    );
  }

  markExported(organizationId: string, ids: string[], version: string) {
    if (!ids.length) return Promise.resolve();
    return this.withOrg(organizationId, (tx) =>
      tx
        .update(discoveryFeedbackCases)
        .set({ exportedVersion: version })
        .where(
          and(
            eq(discoveryFeedbackCases.organizationId, organizationId),
            inArray(discoveryFeedbackCases.id, ids),
          ),
        ),
    );
  }

  async caseCount(organizationId: string, since?: Date): Promise<number> {
    return this.withOrg(organizationId, async (tx) => {
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(discoveryFeedbackCases)
        .where(
          and(
            eq(discoveryFeedbackCases.organizationId, organizationId),
            since ? gte(discoveryFeedbackCases.createdAt, since) : sql`true`,
          ),
        );
      return Number(r?.n ?? 0);
    });
  }

  // ── audit ───────────────────────────────────────────────────────────

  audit(organizationId: string, a: AuditInput, tx?: any) {
    const run = (t: any) =>
      t.insert(discoveryFeedbackAudit).values({
        organizationId,
        itemKind: a.itemKind,
        itemId: a.itemId,
        action: a.action,
        actorId: a.actorId,
        actorRole: a.actorRole,
        via: a.via,
        detail: a.detail ?? {},
      });
    return tx ? run(tx) : this.withOrg(organizationId, run);
  }

  history(organizationId: string, itemKind: string, itemId: string) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(discoveryFeedbackAudit)
        .where(
          and(
            eq(discoveryFeedbackAudit.organizationId, organizationId),
            eq(discoveryFeedbackAudit.itemKind, itemKind),
            eq(discoveryFeedbackAudit.itemId, itemId),
          ),
        )
        .orderBy(asc(discoveryFeedbackAudit.createdAt)),
    );
  }
}
