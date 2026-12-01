import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { phoneMatchKeySql } from '../../../shared/utils/phone.util.js';
import { stageChangeActivity } from '../../leads/utils/stage-undo.util.js';
import {
  LEAD_MERGE_SERVICE,
  MERGE_UNAVAILABLE_REASON,
  OTHER_KEY,
  type DqViewer,
  type LeadMergeProvider,
} from '../contracts.js';
import {
  assertDqAdmin,
  isUuid,
  pgArray,
  rowsOf,
  withOrg,
} from '../dq-db.util.js';
import { ValueListsService } from '../value-lists/value-lists.service.js';

export const DQ_CHECKS = [
  'duplicate_phone',
  'likely_duplicate_name_city',
  'no_phone',
  'city_not_normalised',
  'source_not_normalised',
  'sale_unlinked',
  'sale_no_value',
  'stage_without_activity',
  'form_entry_deleted_lead',
  'name_not_a_name',
] as const;
export type DqCheck = (typeof DQ_CHECKS)[number];

/** The fix each row offers. */
export const CHECK_FIX: Record<
  DqCheck,
  'merge' | 'normalise' | 'link' | 'open' | 'log_activity' | 'relink'
> = {
  duplicate_phone: 'merge',
  likely_duplicate_name_city: 'merge',
  no_phone: 'open',
  city_not_normalised: 'normalise',
  source_not_normalised: 'normalise',
  sale_unlinked: 'link',
  sale_no_value: 'open',
  stage_without_activity: 'log_activity',
  form_entry_deleted_lead: 'relink',
  name_not_a_name: 'open',
};

/**
 * F4: a lead "name" that is an email, a phone number or a link. Templates and greetings already
 * skip such a name (the neutral greeting goes out); this check lets a person put the real name in.
 */
export const NOT_A_NAME_SQL = sql`(l.name ~* '[^@[:space:]]+@[^@[:space:]]+\\.[a-z]{2,}'
  OR l.name ~ '^[^[:alpha:]]*[0-9][0-9 ()+.-]{6,}[^[:alpha:]]*$'
  OR l.name ~* '(https?://|www\\.|\\.(com|in|net|org|co|io)(/|[[:space:]]|$))')`;

/**
 * A lead / chat phone that is a real phone in SQL: the shared utility's `real` mode (10+ digits, no Meta
 * PSID: a number of 14+ digits without "+" is a platform id; email ids are not phones).
 */
export function realPhoneKeySql(col: unknown): SQL<string> {
  return sql<string>`CASE WHEN ${col} IS NULL OR ${col} LIKE 'email:%' THEN NULL
    WHEN length(regexp_replace(${col}, '[^0-9]', '', 'g')) < 10 THEN NULL
    WHEN ${col} NOT LIKE '+%' AND length(regexp_replace(${col}, '[^0-9]', '', 'g')) >= 14 THEN NULL
    ELSE ${phoneMatchKeySql(col)} END`;
}

const LIVE = sql`l.deleted_at IS NULL`;

/**
 * Data health (S4): counts and drill-down for every check, and the fix each row offers. Read-only except
 * the explicit fixes (`logMissingActivity`, `relinkFormEntry`, merge through S2's service). Owner / admin.
 */
@Injectable()
export class DataHealthService {
  private readonly logger = new Logger(DataHealthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly lists: ValueListsService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private db() {
    return this.database.db;
  }

  /** S2's merge, when that package is merged and registers it. */
  mergeProvider(): LeadMergeProvider | null {
    try {
      return (
        (this.moduleRef?.get(LEAD_MERGE_SERVICE, {
          strict: false,
        }) as LeadMergeProvider) ?? null
      );
    } catch {
      return null;
    }
  }

  mergeState() {
    const on = !!this.mergeProvider();
    return {
      mergeAvailable: on,
      mergeReasonCode: on ? null : 'needs_s2',
      mergeReason: on ? null : MERGE_UNAVAILABLE_REASON,
    };
  }

  private checkSql(check: DqCheck, org: string): SQL {
    switch (check) {
      case 'duplicate_phone':
        // Same real phone, more than one person-record: leads of one chat (Deal #2 after Won) are not duplicates.
        return sql`SELECT k AS group_key, array_agg(id ORDER BY created_at) AS lead_ids, count(*)::int AS n
          FROM (SELECT l.id, l.created_at, ${realPhoneKeySql(sql`l.phone`)} AS k, coalesce(l.conversation_id::text, l.id::text) AS person
                FROM leads l WHERE l.organization_id = ${org} AND ${LIVE}) x
          WHERE k IS NOT NULL
          GROUP BY k HAVING count(DISTINCT person) > 1`;
      case 'likely_duplicate_name_city':
        return sql`SELECT lower(regexp_replace(btrim(l.name), '\\s+', ' ', 'g')) || '|' || lv.item_key AS group_key,
            array_agg(l.id ORDER BY l.created_at) AS lead_ids, count(*)::int AS n
          FROM leads l JOIN dq_lead_values lv ON lv.lead_id = l.id AND lv.kind = 'city' AND lv.item_key IS NOT NULL AND lv.item_key <> ${OTHER_KEY}
          WHERE l.organization_id = ${org} AND ${LIVE} AND length(btrim(l.name)) >= 4
            AND l.name !~ '^[+0-9 ()-]+$' AND lower(l.name) NOT IN ('unknown', 'customer', 'guest', 'sir', 'test')
          GROUP BY 1
          HAVING count(DISTINCT coalesce(${realPhoneKeySql(sql`l.phone`)}, l.id::text)) > 1 AND count(*) <= 6`;
      case 'no_phone':
        return sql`SELECT l.id AS lead_id FROM leads l LEFT JOIN conversations c ON c.id = l.conversation_id
          WHERE l.organization_id = ${org} AND ${LIVE}
            AND ${realPhoneKeySql(sql`l.phone`)} IS NULL AND ${realPhoneKeySql(sql`c.customer_phone`)} IS NULL`;
      case 'city_not_normalised':
        return sql`SELECT l.id AS lead_id FROM leads l
          WHERE l.organization_id = ${org} AND ${LIVE}
            AND EXISTS (SELECT 1 FROM lead_field_values v WHERE v.lead_id = l.id AND v.organization_id = ${org} AND v.key IN ('city', 'location')
                          AND v.value !~* '^\\s*(unknown|n/?a|none|not mentioned|-)?\\s*$')
            AND NOT EXISTS (SELECT 1 FROM dq_lead_values lv WHERE lv.lead_id = l.id AND lv.kind = 'city')`;
      case 'source_not_normalised':
        return sql`SELECT l.id AS lead_id FROM leads l
          WHERE l.organization_id = ${org} AND ${LIVE}
            AND NOT EXISTS (SELECT 1 FROM dq_lead_values lv WHERE lv.lead_id = l.id AND lv.kind = 'lead_source' AND lv.item_key <> ${OTHER_KEY})`;
      case 'sale_unlinked':
        return sql`SELECT s.id AS sale_id FROM sales s WHERE s.organization_id = ${org} AND s.status <> 'cancelled' AND s.link_state = 'unlinked'`;
      case 'sale_no_value':
        return sql`SELECT s.id AS sale_id FROM sales s WHERE s.organization_id = ${org} AND s.status <> 'cancelled' AND s.value_standing = 'missing'`;
      case 'stage_without_activity':
        // The lead's stage is not the stage its latest stage-change activity moved it to (a move left no activity).
        return sql`SELECT l.id AS lead_id FROM leads l
          JOIN LATERAL (SELECT coalesce(a.metadata->>'toStageId', a.metadata->>'stageId') AS to_stage, a.created_at
                          FROM lead_activities a WHERE a.lead_id = l.id AND a.type IN ('stage_change', 'stage_change_undone')
                          ORDER BY a.created_at DESC LIMIT 1) last ON true
          WHERE l.organization_id = ${org} AND ${LIVE} AND l.stage_id IS NOT NULL
            AND last.to_stage ~* '^[0-9a-f-]{36}$' AND last.to_stage::uuid <> l.stage_id`;
      case 'name_not_a_name':
        return sql`SELECT l.id AS lead_id FROM leads l
          WHERE l.organization_id = ${org} AND ${LIVE} AND l.name IS NOT NULL AND ${NOT_A_NAME_SQL}`;
      case 'form_entry_deleted_lead':
        return sql`SELECT f.id AS submission_id FROM ops_form_submissions f JOIN leads l ON l.id = f.lead_id
          WHERE f.organization_id = ${org} AND l.deleted_at IS NOT NULL`;
    }
  }

  private async salesTableExists(): Promise<boolean> {
    const r = rowsOf<any>(
      await this.db().execute(
        sql`SELECT to_regclass('public.sales') IS NOT NULL AS ok`,
      ),
    );
    return !!r[0]?.ok;
  }

  /** Count of one check (rows or, for duplicate groups, leads in them). */
  private async countOne(
    org: string,
    check: DqCheck,
  ): Promise<{ rows: number; leads: number }> {
    if (
      (check === 'sale_unlinked' || check === 'sale_no_value') &&
      !(await this.salesTableExists())
    )
      return { rows: 0, leads: 0 };
    const q = this.checkSql(check, org);
    const grouped =
      check === 'duplicate_phone' || check === 'likely_duplicate_name_city';
    const r = rowsOf<any>(
      await withOrg(this.db(), org, (tx) =>
        tx.execute(
          grouped
            ? sql`SELECT count(*)::int AS rows, coalesce(sum(n), 0)::int AS leads FROM (${q}) g`
            : sql`SELECT count(*)::int AS rows, count(*)::int AS leads FROM (${q}) g`,
        ),
      ),
    );
    return { rows: Number(r[0]?.rows ?? 0), leads: Number(r[0]?.leads ?? 0) };
  }

  /** Every check with its count and fix (the page's top). */
  async summary(v: DqViewer) {
    assertDqAdmin(v);
    const out: Array<{
      check: DqCheck;
      rows: number;
      leads: number;
      fix: string;
    }> = [];
    for (const check of DQ_CHECKS) {
      try {
        out.push({
          check,
          ...(await this.countOne(v.organizationId, check)),
          fix: CHECK_FIX[check],
        });
      } catch (err) {
        this.logger.warn(
          `Data health check ${check} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        out.push({ check, rows: -1, leads: -1, fix: CHECK_FIX[check] });
      }
    }
    const [{ total }] = rowsOf<any>(
      await this.db().execute(
        sql`SELECT count(*)::int AS total FROM leads l WHERE l.organization_id = ${v.organizationId} AND ${LIVE}`,
      ),
    );
    return { totalLeads: Number(total), checks: out, ...this.mergeState() };
  }

  /** Rows of one check, newest problems first, with what is needed to show and fix them. */
  async rows(
    v: DqViewer,
    check: string,
    opts: { limit?: number; offset?: number } = {},
  ) {
    assertDqAdmin(v);
    if (!(DQ_CHECKS as readonly string[]).includes(check))
      throw new BadRequestException('Unknown check');
    const c = check as DqCheck;
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const org = v.organizationId;
    const q = this.checkSql(c, org);
    if (
      (c === 'sale_unlinked' || c === 'sale_no_value') &&
      !(await this.salesTableExists())
    )
      return { check: c, fix: CHECK_FIX[c], rows: [], ...this.mergeState() };

    const rows = await withOrg(this.db(), org, async (tx) => {
      if (c === 'duplicate_phone' || c === 'likely_duplicate_name_city') {
        const groups = rowsOf<any>(
          await tx.execute(
            sql`SELECT * FROM (${q}) g ORDER BY n DESC, group_key LIMIT ${limit} OFFSET ${offset}`,
          ),
        );
        const ids = groups.flatMap((g) => g.lead_ids as string[]);
        const leadRows = ids.length
          ? await this.leadCards(tx, org, ids)
          : new Map();
        return groups.map((g) => ({
          groupKey:
            c === 'duplicate_phone'
              ? String(g.group_key)
              : String(g.group_key).split('|')[0],
          leads: (g.lead_ids as string[])
            .map((id) => leadRows.get(id))
            .filter(Boolean),
        }));
      }
      if (c === 'sale_unlinked' || c === 'sale_no_value') {
        return rowsOf<any>(
          await tx.execute(sql`SELECT s.id AS "saleId", s.sale_date AS "saleDate", s.value, s.currency, s.value_standing AS "valueStanding",
              s.customer_name AS "customerName", s.customer_phone AS "customerPhone", s.city, s.source, s.lead_id AS "leadId"
            FROM sales s WHERE s.id IN (SELECT sale_id FROM (${q}) g) ORDER BY s.sale_date DESC, s.id LIMIT ${limit} OFFSET ${offset}`),
        );
      }
      if (c === 'form_entry_deleted_lead') {
        return rowsOf<any>(
          await tx.execute(sql`SELECT f.id AS "submissionId", f.form_id AS "formId", fo.name AS "formName", f.created_at AS "createdAt",
              f.lead_id AS "deletedLeadId", dl.name AS "deletedLeadName",
              (SELECT l2.id FROM leads l2 WHERE l2.organization_id = ${org} AND l2.deleted_at IS NULL
                 AND ${realPhoneKeySql(sql`l2.phone`)} = ${realPhoneKeySql(sql`dl.phone`)} ORDER BY l2.created_at DESC LIMIT 1) AS "liveLeadId"
            FROM ops_form_submissions f JOIN leads dl ON dl.id = f.lead_id LEFT JOIN ops_forms fo ON fo.id = f.form_id
            WHERE f.id IN (SELECT submission_id FROM (${q}) g) ORDER BY f.created_at DESC LIMIT ${limit} OFFSET ${offset}`),
        );
      }
      const ids = rowsOf<any>(
        await tx.execute(
          sql`SELECT g.lead_id FROM (${q}) g JOIN leads l ON l.id = g.lead_id ORDER BY l.updated_at DESC, l.id LIMIT ${limit} OFFSET ${offset}`,
        ),
      ).map((r) => String(r.lead_id));
      const cards = ids.length
        ? await this.leadCards(tx, org, ids, c)
        : new Map();
      return ids.map((id) => cards.get(id)).filter(Boolean);
    });
    return { check: c, fix: CHECK_FIX[c], rows, ...this.mergeState() };
  }

  private async leadCards(
    tx: any,
    org: string,
    ids: string[],
    check?: DqCheck,
  ) {
    const extra =
      check === 'city_not_normalised'
        ? sql`, (SELECT v.value FROM lead_field_values v WHERE v.lead_id = l.id AND v.key IN ('city', 'location') ORDER BY v.key = 'city' DESC, v.store LIMIT 1) AS "rawValue"`
        : check === 'source_not_normalised'
          ? sql`, l.source AS "rawValue"`
          : check === 'name_not_a_name'
            ? sql`, l.name AS "rawValue"`
          : check === 'stage_without_activity'
            ? sql`, (SELECT coalesce(a.metadata->>'toStageId', a.metadata->>'stageId') FROM lead_activities a WHERE a.lead_id = l.id AND a.type IN ('stage_change', 'stage_change_undone') ORDER BY a.created_at DESC LIMIT 1) AS "loggedStageId"`
            : sql``;
    const rows = rowsOf<any>(
      await tx.execute(sql`SELECT l.id, l.name, l.phone, l.source, l.created_at AS "createdAt", l.updated_at AS "updatedAt", l.stage_id AS "stageId",
          s.name AS "stageName", s.kind AS "stageKind", u.name AS "ownerName",
          (SELECT coalesce(i.label, lv.other_text) FROM dq_lead_values lv LEFT JOIN dq_value_items i ON i.organization_id = lv.organization_id AND i.kind = lv.kind AND i.key = lv.item_key
             WHERE lv.lead_id = l.id AND lv.kind = 'city') AS city
          ${extra}
        FROM leads l LEFT JOIN lead_stages s ON s.id = l.stage_id LEFT JOIN users u ON u.id = l.assigned_user_id
        WHERE l.organization_id = ${org} AND l.id = ANY(${pgArray(ids, 'uuid')})`),
    );
    return new Map(rows.map((r) => [String(r.id), r]));
  }

  /** Fix: write the stage-change activity a move left out (the lead's current stage, marked as a repair). */
  async logMissingActivity(v: DqViewer, leadId: string) {
    assertDqAdmin(v);
    if (!isUuid(leadId)) throw new NotFoundException('Lead not found');
    const org = v.organizationId;
    const [lead] = rowsOf<any>(
      await this.db().execute(sql`SELECT l.id, l.stage_id, s.name AS stage_name,
          (SELECT coalesce(a.metadata->>'toStageId', a.metadata->>'stageId') FROM lead_activities a WHERE a.lead_id = l.id AND a.type IN ('stage_change', 'stage_change_undone') ORDER BY a.created_at DESC LIMIT 1) AS logged
        FROM leads l LEFT JOIN lead_stages s ON s.id = l.stage_id WHERE l.id = ${leadId} AND l.organization_id = ${org} AND l.deleted_at IS NULL`),
    );
    if (!lead) throw new NotFoundException('Lead not found');
    if (!lead.stage_id || lead.logged === lead.stage_id)
      return { leadId, written: false };
    const row = stageChangeActivity({
      fromStageId: isUuid(lead.logged) ? lead.logged : null,
      toStageId: lead.stage_id,
      toStageName: lead.stage_name,
      description:
        `Stage ${lead.stage_name ?? ''} recorded later by data health (the move left no activity)`.replace(
          '  ',
          ' ',
        ),
      metadata: { repair: 'data_health' },
    });
    await this.db()
      .execute(sql`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata, performed_by_id)
      VALUES (${org}, ${leadId}, ${row.type}, ${row.description}, ${JSON.stringify(row.metadata)}::jsonb, ${v.userId})`);
    return { leadId, written: true };
  }

  /** Fix: point a form entry at the live lead with the same phone (its old lead was deleted). */
  async relinkFormEntry(v: DqViewer, submissionId: string, leadId?: string) {
    assertDqAdmin(v);
    if (!isUuid(submissionId))
      throw new NotFoundException('Form entry not found');
    const org = v.organizationId;
    const [row] = rowsOf<any>(
      await this.db()
        .execute(sql`SELECT f.id, dl.phone, dl.deleted_at FROM ops_form_submissions f JOIN leads dl ON dl.id = f.lead_id
        WHERE f.id = ${submissionId} AND f.organization_id = ${org}`),
    );
    if (!row) throw new NotFoundException('Form entry not found');
    if (!row.deleted_at)
      throw new BadRequestException(
        'This form entry already points at a live lead',
      );
    let target = leadId && isUuid(leadId) ? leadId : null;
    if (!target) {
      const [live] = rowsOf<any>(
        await this.db()
          .execute(sql`SELECT l.id FROM leads l WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
          AND ${realPhoneKeySql(sql`l.phone`)} = ${realPhoneKeySql(sql`${row.phone}::text`)} ORDER BY l.created_at DESC LIMIT 1`),
      );
      target = live?.id ?? null;
    }
    if (!target)
      throw new BadRequestException(
        'No live lead has this phone; pick the lead to link',
      );
    const ok = rowsOf(
      await this.db()
        .execute(sql`UPDATE ops_form_submissions SET lead_id = ${target}
        WHERE id = ${submissionId} AND organization_id = ${org}
          AND EXISTS (SELECT 1 FROM leads l WHERE l.id = ${target} AND l.organization_id = ${org} AND l.deleted_at IS NULL) RETURNING id`),
    );
    if (!ok.length) throw new BadRequestException('Lead not found');
    return { submissionId, leadId: target };
  }

  /** Fix: merge duplicates through S2's merge. Shown disabled (with the reason) until S2 registers it. */
  async merge(v: DqViewer, keepLeadId: string, mergeLeadIds: string[]) {
    assertDqAdmin(v);
    const provider = this.mergeProvider();
    if (!provider)
      throw new BadRequestException('Merging leads is not available yet');
    if (
      !isUuid(keepLeadId) ||
      !mergeLeadIds.length ||
      !mergeLeadIds.every(isUuid) ||
      mergeLeadIds.includes(keepLeadId)
    )
      throw new BadRequestException(
        'Pick the lead to keep and the leads to merge into it',
      );
    return provider.mergeLeads({
      organizationId: v.organizationId,
      actorId: v.userId,
      role: v.role,
      keepLeadId,
      mergeLeadIds,
    });
  }

  /** Fix: normalise the given leads (dry run first; `apply` writes). */
  async normaliseLeads(
    v: DqViewer,
    kind: 'city' | 'lead_source' | 'customer_type',
    leadIds: string[],
    apply: boolean,
  ) {
    assertDqAdmin(v);
    const ids = leadIds.filter(isUuid).slice(0, 500);
    if (!ids.length) throw new BadRequestException('Pick at least one lead');
    return this.lists.resolve(v.organizationId, kind, {
      dryRun: !apply,
      useModel: apply,
      actorId: v.userId,
      leadIds: ids,
    });
  }

  /** Where the old phone variants disagree on stored numbers (counts only). */
  async phoneVariantReport(v: DqViewer) {
    assertDqAdmin(v);
    const org = v.organizationId;
    const digits = (col: SQL) =>
      sql`length(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'))`;
    const r = rowsOf<any>(
      await this.db().execute(sql`SELECT
          count(*) FILTER (WHERE l.phone IS NOT NULL AND btrim(l.phone) <> '')::int AS with_phone,
          count(*) FILTER (WHERE ${digits(sql`l.phone`)} BETWEEN 8 AND 9)::int AS short_number,
          count(*) FILTER (WHERE l.phone LIKE 'email:%' OR (l.phone NOT LIKE '+%' AND ${digits(sql`l.phone`)} >= 14))::int AS platform_id,
          count(*) FILTER (WHERE ${digits(sql`l.phone`)} BETWEEN 1 AND 7)::int AS too_short,
          count(*) FILTER (WHERE l.phone ~ '[A-Za-z]' AND l.phone NOT LIKE 'email:%')::int AS has_letters,
          count(*) FILTER (WHERE l.phone LIKE '+%' AND ${digits(sql`l.phone`)} = 10)::int AS plus_ten_digit_foreign
        FROM leads l WHERE l.organization_id = ${org} AND ${LIVE}`),
    );
    return { leads: r[0] ?? {} };
  }
}
