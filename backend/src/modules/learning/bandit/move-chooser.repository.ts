import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  moveAlternativeGroups,
  moveAlternativeMembers,
  moveArmStats,
  moveChoices,
} from '../../../core/database/schema/move_chooser.js';
import { withOrg } from '../learning-db.util.js';
import type { ChoiceSignals, StatRow } from './bandit-core.util.js';
import {
  AGREED_STAGE_PATTERN,
  HARM_LOOKBACK_DAYS,
  MAX_TURN_IDS,
  VISIT_DONE_STAGE_PATTERN,
  VISIT_DONE_WORDS,
} from './move-chooser.types.js';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const at = (v: unknown) => (v ? new Date(v as any) : null);
const num = (v: unknown) => (v == null ? null : Number(v));

export interface MemberRow {
  id: string;
  groupId: string;
  itemId: string;
  label: string;
  pausedAt: Date | null;
  pausedReason: string | null;
  resumedAt: Date | null;
  /** From P9's playbook_items (read only). */
  itemStatus: string | null;
  itemKind: string | null;
  doText: string | null;
}

export interface GroupWithMembers {
  id: string;
  name: string;
  note: string | null;
  status: string;
  defaultItemId: string | null;
  createdBy: string | null;
  promotedItemId: string | null;
  promotedAt: Date | null;
  createdAt: Date;
  members: MemberRow[];
}

/**
 * Every read and write of the move chooser's tables, each inside `withOrg` (org filter + row-level
 * security). The one read of P9's `playbook_items` here is a join for the item's status and text, so a
 * turn can check "active" in the same query; nothing here writes an item.
 */
@Injectable()
export class MoveChooserRepository {
  constructor(private readonly database: DatabaseService) {}

  get db() {
    return this.database.db;
  }

  async groups(
    org: string,
    opts: { status?: string[]; groupId?: string } = {},
  ): Promise<GroupWithMembers[]> {
    return withOrg(this.db, org, async (tx) => {
      const where = [eq(moveAlternativeGroups.organizationId, org)];
      if (opts.status?.length)
        where.push(inArray(moveAlternativeGroups.status, opts.status as any));
      if (opts.groupId) where.push(eq(moveAlternativeGroups.id, opts.groupId));
      const groups = await tx
        .select()
        .from(moveAlternativeGroups)
        .where(and(...where))
        .orderBy(desc(moveAlternativeGroups.createdAt))
        .limit(200);
      if (!groups.length) return [];
      const members = await this.membersTx(
        tx,
        org,
        groups.map((g: any) => g.id),
      );
      return groups.map((g: any) => ({
        id: g.id,
        name: g.name,
        note: g.note ?? null,
        status: g.status,
        defaultItemId: g.defaultItemId ?? null,
        createdBy: g.createdBy ?? null,
        promotedItemId: g.promotedItemId ?? null,
        promotedAt: g.promotedAt ?? null,
        createdAt: g.createdAt,
        members: members.filter((m) => m.groupId === g.id),
      }));
    });
  }

  private async membersTx(
    tx: any,
    org: string,
    groupIds: string[],
  ): Promise<MemberRow[]> {
    if (!groupIds.length) return [];
    const r = await tx.execute(sql`
      SELECT m.id, m.group_id, m.item_id, m.label, m.paused_at, m.paused_reason, m.resumed_at,
             p.status AS item_status, p.kind AS item_kind, p.do_text
        FROM move_alternative_members m
        LEFT JOIN playbook_items p ON p.id = m.item_id AND p.organization_id = m.organization_id
       WHERE m.organization_id = ${org}
         AND m.group_id IN (${sql.join(
           groupIds.map((g) => sql`${g}::uuid`),
           sql`, `,
         )})
       ORDER BY m.created_at ASC, m.label ASC`);
    return rowsOf(r).map((m: any) => ({
      id: m.id,
      groupId: m.group_id,
      itemId: m.item_id,
      label: m.label,
      pausedAt: at(m.paused_at),
      pausedReason: m.paused_reason ?? null,
      resumedAt: at(m.resumed_at),
      itemStatus: m.item_status ?? null,
      itemKind: m.item_kind ?? null,
      doText: m.do_text ?? null,
    }));
  }

  /** Active groups that have at least one of these items (the per-turn read). */
  async activeGroupsForItems(
    org: string,
    itemIds: string[],
  ): Promise<GroupWithMembers[]> {
    if (!itemIds.length) return [];
    return withOrg(this.db, org, async (tx) => {
      const hits = await tx
        .select({ groupId: moveAlternativeMembers.groupId })
        .from(moveAlternativeMembers)
        .innerJoin(
          moveAlternativeGroups,
          eq(moveAlternativeGroups.id, moveAlternativeMembers.groupId),
        )
        .where(
          and(
            eq(moveAlternativeMembers.organizationId, org),
            eq(moveAlternativeGroups.status, 'active'),
            inArray(moveAlternativeMembers.itemId, itemIds),
          ),
        );
      const ids: string[] = [
        ...new Set<string>(hits.map((h: any) => h.groupId as string)),
      ];
      if (!ids.length) return [];
      const groups = await tx
        .select()
        .from(moveAlternativeGroups)
        .where(
          and(
            eq(moveAlternativeGroups.organizationId, org),
            inArray(moveAlternativeGroups.id, ids),
          ),
        );
      const members = await this.membersTx(tx, org, ids);
      return groups.map((g: any) => ({
        ...g,
        note: g.note ?? null,
        members: members.filter((m) => m.groupId === g.id),
      }));
    });
  }

  async createGroup(
    org: string,
    g: {
      name: string;
      note?: string | null;
      itemIds: string[];
      defaultItemId: string;
      createdBy: string | null;
    },
  ): Promise<string> {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .insert(moveAlternativeGroups)
        .values({
          organizationId: org,
          name: g.name,
          note: g.note ?? null,
          defaultItemId: g.defaultItemId,
          createdBy: g.createdBy,
        })
        .returning({ id: moveAlternativeGroups.id });
      await tx.insert(moveAlternativeMembers).values(
        g.itemIds.map((itemId, i) => ({
          organizationId: org,
          groupId: row.id,
          itemId,
          label: String.fromCharCode(65 + i),
          addedBy: g.createdBy,
        })),
      );
      return row.id as string;
    });
  }

  /** Item ids already in some group (an item may be in one group only). */
  async groupedItemIds(org: string, itemIds: string[]): Promise<string[]> {
    if (!itemIds.length) return [];
    return withOrg(this.db, org, async (tx) =>
      (
        await tx
          .select({ itemId: moveAlternativeMembers.itemId })
          .from(moveAlternativeMembers)
          .where(
            and(
              eq(moveAlternativeMembers.organizationId, org),
              inArray(moveAlternativeMembers.itemId, itemIds),
            ),
          )
      ).map((r: any) => r.itemId as string),
    );
  }

  async updateGroup(
    org: string,
    groupId: string,
    patch: {
      name?: string;
      note?: string | null;
      status?: 'active' | 'archived' | 'promoted';
      defaultItemId?: string;
      addItemIds?: string[];
      removeItemIds?: string[];
      addedBy?: string | null;
      promotedItemId?: string;
      promotedBy?: string | null;
    },
  ) {
    await withOrg(this.db, org, async (tx) => {
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.note !== undefined) set.note = patch.note;
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.defaultItemId !== undefined)
        set.defaultItemId = patch.defaultItemId;
      if (patch.promotedItemId !== undefined) {
        set.promotedItemId = patch.promotedItemId;
        set.promotedBy = patch.promotedBy ?? null;
        set.promotedAt = new Date();
      }
      await tx
        .update(moveAlternativeGroups)
        .set(set)
        .where(
          and(
            eq(moveAlternativeGroups.organizationId, org),
            eq(moveAlternativeGroups.id, groupId),
          ),
        );
      if (patch.removeItemIds?.length)
        await tx
          .delete(moveAlternativeMembers)
          .where(
            and(
              eq(moveAlternativeMembers.organizationId, org),
              eq(moveAlternativeMembers.groupId, groupId),
              inArray(moveAlternativeMembers.itemId, patch.removeItemIds),
            ),
          );
      if (patch.addItemIds?.length) {
        const labels = (
          await tx
            .select({ label: moveAlternativeMembers.label })
            .from(moveAlternativeMembers)
            .where(
              and(
                eq(moveAlternativeMembers.organizationId, org),
                eq(moveAlternativeMembers.groupId, groupId),
              ),
            )
        ).map((r: any) => r.label as string);
        let next = 0;
        const free = () => {
          while (labels.includes(String.fromCharCode(65 + next))) next++;
          const l = String.fromCharCode(65 + next);
          labels.push(l);
          return l;
        };
        await tx.insert(moveAlternativeMembers).values(
          patch.addItemIds.map((itemId) => ({
            organizationId: org,
            groupId,
            itemId,
            label: free(),
            addedBy: patch.addedBy ?? null,
          })),
        );
      }
    });
  }

  async setPaused(
    org: string,
    memberId: string,
    paused: { reason: string } | { resumedBy: string },
  ) {
    await withOrg(this.db, org, (tx) =>
      tx
        .update(moveAlternativeMembers)
        .set(
          'reason' in paused
            ? { pausedAt: new Date(), pausedReason: paused.reason }
            : {
                pausedAt: null,
                pausedReason: null,
                resumedAt: new Date(),
                resumedBy: paused.resumedBy,
              },
        )
        .where(
          and(
            eq(moveAlternativeMembers.organizationId, org),
            eq(moveAlternativeMembers.id, memberId),
          ),
        ),
    );
  }

  // ───────────────────────────── Choices ─────────────────────────────

  async openChoices(org: string, conversationId: string, groupIds: string[]) {
    if (!groupIds.length) return [];
    return withOrg<any[]>(this.db, org, (tx) =>
      tx
        .select()
        .from(moveChoices)
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.conversationId, conversationId),
            inArray(moveChoices.groupId, groupIds),
            isNull(moveChoices.supersededAt),
          ),
        ),
    );
  }

  /**
   * Insert a choice (sticky: the open unique index makes a racing second insert a no-op, and the
   * winner's row is returned). An earlier open row for the same group can be superseded in the same step.
   */
  async insertChoice(
    org: string,
    v: typeof moveChoices.$inferInsert,
    supersedeId?: string | null,
  ): Promise<{ row: any; created: boolean }> {
    return withOrg(this.db, org, async (tx) => {
      if (supersedeId)
        await tx
          .update(moveChoices)
          .set({ supersededAt: new Date() })
          .where(
            and(
              eq(moveChoices.organizationId, org),
              eq(moveChoices.id, supersedeId),
            ),
          );
      const [row] = await tx
        .insert(moveChoices)
        .values(v)
        .onConflictDoNothing()
        .returning();
      if (row) return { row, created: true };
      const [existing] = await tx
        .select()
        .from(moveChoices)
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.conversationId, v.conversationId),
            eq(moveChoices.groupId, v.groupId),
            isNull(moveChoices.supersededAt),
          ),
        )
        .limit(1);
      return { row: existing, created: false };
    });
  }

  async supersede(org: string, id: string) {
    await withOrg(this.db, org, (tx) =>
      tx
        .update(moveChoices)
        .set({ supersededAt: new Date() })
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.id, id),
            isNull(moveChoices.supersededAt),
          ),
        ),
    );
  }

  /** Another turn on the same choice: count it and keep its turn id for harm attribution. */
  async touchChoice(org: string, id: string, turnId?: string | null) {
    await withOrg(this.db, org, (tx) =>
      tx.execute(sql`
        UPDATE move_choices
           SET turns_served = turns_served + 1,
               last_served_at = now(),
               turn_ids = CASE
                 WHEN ${turnId ?? null}::text IS NULL OR ${turnId ?? null}::text = ANY(turn_ids)
                      OR cardinality(turn_ids) >= ${MAX_TURN_IDS} THEN turn_ids
                 ELSE array_append(turn_ids, ${turnId ?? null}::text) END
         WHERE organization_id = ${org} AND id = ${id}`),
    );
  }

  async choicesOfGroup(org: string, groupId: string) {
    return withOrg<any[]>(this.db, org, (tx) =>
      tx
        .select()
        .from(moveChoices)
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.groupId, groupId),
          ),
        )
        .orderBy(asc(moveChoices.chosenAt)),
    );
  }

  async choicesOfConversation(org: string, conversationId: string) {
    return withOrg<any[]>(this.db, org, (tx) =>
      tx
        .select()
        .from(moveChoices)
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.conversationId, conversationId),
          ),
        )
        .orderBy(desc(moveChoices.chosenAt))
        .limit(50),
    );
  }

  async saveRewards(
    org: string,
    id: string,
    r: {
      fastReward: number | null;
      fastSignals: Record<string, boolean>;
      slowReward: number | null;
      slowKind: string | null;
      slowValue: number | null;
      harmCount: number;
      harmKinds: Record<string, number>;
    },
  ) {
    await withOrg(this.db, org, (tx) =>
      tx
        .update(moveChoices)
        .set({
          fastReward: r.fastReward,
          fastSignals: r.fastSignals,
          slowReward: r.slowReward,
          slowKind: r.slowKind as any,
          slowValue: r.slowValue == null ? null : String(r.slowValue),
          harmCount: r.harmCount,
          harmKinds: r.harmKinds,
          rewardComputedAt: new Date(),
        })
        .where(
          and(eq(moveChoices.organizationId, org), eq(moveChoices.id, id)),
        ),
    );
  }

  /** Mark the effect as sent; true only for the call that set it (idempotent across job runs). */
  async claimEffect(
    org: string,
    id: string,
    effect: 'helped' | 'hurt',
  ): Promise<boolean> {
    return withOrg(this.db, org, async (tx) => {
      const r = await tx
        .update(moveChoices)
        .set({ effectFed: effect })
        .where(
          and(
            eq(moveChoices.organizationId, org),
            eq(moveChoices.id, id),
            isNull(moveChoices.effectFed),
          ),
        )
        .returning({ id: moveChoices.id });
      return r.length > 0;
    });
  }

  async releaseEffect(org: string, id: string) {
    await withOrg(this.db, org, (tx) =>
      tx
        .update(moveChoices)
        .set({ effectFed: null })
        .where(
          and(eq(moveChoices.organizationId, org), eq(moveChoices.id, id)),
        ),
    );
  }

  // ───────────────────────────── Signals (read only, canonical tables + ledger) ─────────────────────────────

  /**
   * Earliest time of each reward signal after `from` (and before `to` when given) for one chat and its
   * lead. Works with the ledger off for everything except "answered" and harms (ledger events).
   */
  async signals(
    org: string,
    c: {
      conversationId: string;
      leadId: string | null;
      from: Date;
      to: Date | null;
      turnIds: string[];
      lastServedAt: Date;
    },
  ): Promise<ChoiceSignals> {
    const from = c.from.toISOString();
    const to = (c.to ?? new Date('9999-12-31T00:00:00Z')).toISOString();
    const lead = c.leadId;
    const turnIds = c.turnIds.filter(Boolean);
    // Without turn ids, harms are counted from the choice until 15 minutes after the last served turn.
    const harmTo = new Date(
      Math.min(
        c.lastServedAt.getTime() + 15 * 60_000,
        c.to?.getTime() ?? Date.parse('9999-12-31T00:00:00Z'),
      ),
    ).toISOString();
    const harmScope = turnIds.length
      ? sql`ce.turn_id IN (${sql.join(
          turnIds.map((t) => sql`${t}`),
          sql`, `,
        )})`
      : sql`ce.created_at > ${from}::timestamptz AND ce.created_at <= ${harmTo}::timestamptz`;
    const leadOrConv = lead
      ? sql`(ce.conversation_id = ${c.conversationId}::uuid OR ce.lead_id = ${lead}::uuid)`
      : sql`ce.conversation_id = ${c.conversationId}::uuid`;
    // In withOrg: the sales ledger (S1) has forced row-level security on app.current_org_id.
    const r = await withOrg(this.db, org, (tx) =>
      tx.execute(sql`
      SELECT
        (SELECT min(m.created_at) FROM messages m
          WHERE m.organization_id = ${org} AND m.conversation_id = ${c.conversationId}::uuid
            AND m.sender_type = 'customer' AND m.is_internal = false AND m.deleted_at IS NULL
            AND m.created_at > ${from}::timestamptz AND m.created_at <= ${to}::timestamptz) AS reply_at,
        (SELECT min(m.created_at) FROM messages m
          WHERE m.organization_id = ${org} AND m.conversation_id = ${c.conversationId}::uuid
            AND m.sender_type = 'customer' AND m.is_internal = false AND m.deleted_at IS NULL
            AND m.metadata->>'mediaType' IN ('image', 'video')
            AND m.created_at > ${from}::timestamptz AND m.created_at <= ${to}::timestamptz) AS photo_at,
        (SELECT min(ce.created_at) FROM conversation_events ce
          WHERE ce.organization_id = ${org} AND ${leadOrConv}
            AND ce.event_type = 'tool_result' AND ce.payload->>'tool' = 'update_lead_info'
            AND coalesce(ce.payload->>'ok', 'true') = 'true'
            AND ce.created_at > ${from}::timestamptz AND ce.created_at <= ${to}::timestamptz) AS answered_at,
        ${
          lead
            ? sql`
        (SELECT min(la.created_at) FROM lead_activities la
           JOIN lead_stages s ON s.id::text = la.metadata->>'toStageId' AND s.organization_id = la.organization_id
          WHERE la.organization_id = ${org} AND la.lead_id = ${lead}::uuid AND la.type = 'stage_change'
            AND s.kind NOT IN ('lost', 'won') AND s.name ~* ${AGREED_STAGE_PATTERN}
            AND la.created_at > ${from}::timestamptz AND la.created_at <= ${to}::timestamptz) AS agreed_at,
        (SELECT min(la.created_at) FROM lead_activities la
           JOIN lead_stages s ON s.id::text = la.metadata->>'toStageId' AND s.organization_id = la.organization_id
          WHERE la.organization_id = ${org} AND la.lead_id = ${lead}::uuid AND la.type = 'stage_change'
            AND s.name ~* ${VISIT_DONE_STAGE_PATTERN} AND s.name ~* ${VISIT_DONE_WORDS}
            AND la.created_at > ${from}::timestamptz AND la.created_at <= ${to}::timestamptz) AS visit_at,
        (SELECT min(la.created_at) FROM lead_activities la
           JOIN lead_stages s ON s.id::text = la.metadata->>'toStageId' AND s.organization_id = la.organization_id
          WHERE la.organization_id = ${org} AND la.lead_id = ${lead}::uuid AND la.type = 'stage_change'
            AND s.kind = 'lost'
            AND la.created_at > ${from}::timestamptz AND la.created_at <= ${to}::timestamptz) AS lost_at,
        (SELECT min(x.at) FROM (
            SELECT la.created_at AS at FROM lead_activities la
              JOIN lead_stages s ON s.id::text = la.metadata->>'toStageId' AND s.organization_id = la.organization_id
             WHERE la.organization_id = ${org} AND la.lead_id = ${lead}::uuid AND la.type = 'stage_change' AND s.kind = 'won'
            UNION ALL
            SELECT coalesce(p.accepted_at, p.updated_at) FROM proforma_invoices p
             WHERE p.organization_id = ${org} AND p.lead_id = ${lead}::uuid AND p.deleted_at IS NULL
               AND (p.accepted_at IS NOT NULL OR p.status IN ('accepted', 'paid'))
            UNION ALL
            SELECT ((sa.sale_date + 1)::timestamptz - interval '1 second') FROM sales sa
             WHERE sa.organization_id = ${org} AND sa.lead_id = ${lead}::uuid AND sa.status <> 'cancelled'
          ) x WHERE x.at > ${from}::timestamptz AND x.at <= ${to}::timestamptz) AS sale_at,
        -- Value: the sales ledger (S1) when it has one, else the accepted / paid proforma.
        coalesce(
          (SELECT sum(sa.value) FROM sales sa
            WHERE sa.organization_id = ${org} AND sa.lead_id = ${lead}::uuid AND sa.status <> 'cancelled'
              AND sa.value IS NOT NULL
              AND ((sa.sale_date + 1)::timestamptz - interval '1 second') > ${from}::timestamptz
              AND ((sa.sale_date + 1)::timestamptz - interval '1 second') <= ${to}::timestamptz),
          (SELECT max(p.grand_total) FROM proforma_invoices p
            WHERE p.organization_id = ${org} AND p.lead_id = ${lead}::uuid AND p.deleted_at IS NULL
              AND (p.accepted_at IS NOT NULL OR p.status IN ('accepted', 'paid'))
              AND coalesce(p.accepted_at, p.updated_at) > ${from}::timestamptz)) AS sale_value,
        (SELECT min(p.sent_at) FROM proforma_invoices p
          WHERE p.organization_id = ${org} AND p.lead_id = ${lead}::uuid AND p.deleted_at IS NULL
            AND p.sent_at > ${from}::timestamptz AND p.sent_at <= ${to}::timestamptz) AS proforma_at,
        (SELECT max(p.grand_total) FROM proforma_invoices p
          WHERE p.organization_id = ${org} AND p.lead_id = ${lead}::uuid AND p.deleted_at IS NULL
            AND p.sent_at > ${from}::timestamptz AND p.sent_at <= ${to}::timestamptz) AS proforma_value,`
            : sql`NULL::timestamptz AS agreed_at, NULL::timestamptz AS visit_at, NULL::timestamptz AS lost_at,
        NULL::timestamptz AS sale_at, NULL::numeric AS sale_value, NULL::timestamptz AS proforma_at, NULL::numeric AS proforma_value,`
        }
        (SELECT count(DISTINCT coalesce(ce.turn_id, ce.id::text))::int FROM conversation_events ce
          WHERE ce.organization_id = ${org} AND ce.conversation_id = ${c.conversationId}::uuid
            AND ce.event_type = 'guard_hit' AND ${harmScope}) AS guard_hits,
        (SELECT count(*)::int FROM conversation_events ce
          WHERE ce.organization_id = ${org} AND ce.conversation_id = ${c.conversationId}::uuid
            AND ce.event_type = 'handoff' AND ce.actor_kind = 'ai' AND ${harmScope}) AS handoffs`),
    );
    const s = rowsOf(r)[0] ?? {};
    return {
      replyAt: at(s.reply_at),
      photoAt: at(s.photo_at),
      answeredAt: at(s.answered_at),
      agreedAt: at(s.agreed_at),
      visitAt: at(s.visit_at),
      lostAt: at(s.lost_at),
      saleAt: at(s.sale_at),
      saleValue: num(s.sale_value),
      proformaAt: at(s.proforma_at),
      proformaValue: num(s.proforma_value),
      guardHits: Number(s.guard_hits) || 0,
      handoffs: Number(s.handoffs) || 0,
    };
  }

  /** Harms per item of a group in the last HARM_LOOKBACK_DAYS, counted on choices after `since`. */
  async recentHarms(
    org: string,
    groupId: string,
    since: Date | null,
  ): Promise<Record<string, number>> {
    return withOrg(this.db, org, async (tx) => {
      const r = await tx.execute(sql`
        SELECT chosen_item_id, coalesce(sum(harm_count), 0)::int AS harms
          FROM move_choices
         WHERE organization_id = ${org} AND group_id = ${groupId}::uuid
           AND chosen_at > now() - (${HARM_LOOKBACK_DAYS} || ' days')::interval
           ${since ? sql`AND chosen_at > ${since.toISOString()}::timestamptz` : sql``}
         GROUP BY chosen_item_id`);
      const out: Record<string, number> = {};
      for (const x of rowsOf(r)) out[x.chosen_item_id] = Number(x.harms) || 0;
      return out;
    });
  }

  // ───────────────────────────── Posterior stats ─────────────────────────────

  async stats(org: string, groupId: string): Promise<StatRow[]> {
    return withOrg(this.db, org, async (tx) =>
      (
        await tx
          .select()
          .from(moveArmStats)
          .where(
            and(
              eq(moveArmStats.organizationId, org),
              eq(moveArmStats.groupId, groupId),
            ),
          )
      ).map((s: any) => ({
        itemId: s.itemId,
        bucketKey: s.bucketKey,
        bucketLevel: s.bucketLevel,
        alpha: Number(s.alpha),
        beta: Number(s.beta),
        chats: Number(s.chats),
      })),
    );
  }

  /** Replace a group's posterior rows in one transaction (the job rebuilds them from the choices). */
  async replaceStats(org: string, groupId: string, rows: StatRow[]) {
    await withOrg(this.db, org, async (tx) => {
      await tx
        .delete(moveArmStats)
        .where(
          and(
            eq(moveArmStats.organizationId, org),
            eq(moveArmStats.groupId, groupId),
          ),
        );
      if (rows.length)
        await tx.insert(moveArmStats).values(
          rows.map((r) => ({
            organizationId: org,
            groupId,
            itemId: r.itemId,
            bucketKey: r.bucketKey,
            bucketLevel: r.bucketLevel,
            alpha: r.alpha,
            beta: r.beta,
            weight: r.alpha + r.beta - 2,
            chats: r.chats,
            computedAt: new Date(),
          })),
        );
    });
  }

  /** Orgs that have the chooser switched on (the job's list). */
  async orgsWithChooserOn(): Promise<string[]> {
    const r = await this.db.execute(sql`
      SELECT id FROM organizations
       WHERE (settings->'moveChooser'->>'enabled') = 'true'`);
    return rowsOf(r).map((x: any) => x.id as string);
  }
}
