import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { SalesViewer } from '../contracts.js';
import { isUuid, rowsOf, withOrg } from '../sales-db.util.js';
import { SalesEffectsService } from '../sales-effects.service.js';
import { SalesService } from '../sales.service.js';

/** Who may merge leads: never automatic; a person with these roles who can see both leads. */
const MERGE_ROLES = ['owner', 'admin', 'super_admin', 'manager'];

/** A column that points at a lead, and how to find its rows again for undo. */
export interface LeadRef {
  table: string;
  column: string;
  /** Primary-key columns (to put rows back on undo). */
  pk: string[];
  hasOrg: boolean;
  /** Extra condition, e.g. memory rows scoped to a lead. */
  scopeKind?: string;
}

/** Not moved: derived from the lead's own fields (rebuilt by a trigger) or the merge records themselves. */
const SKIP_TABLES = new Set(['lead_merges', 'lead_field_values', 'leads']);

/** Lead fields the survivor takes from the merged lead when its own are empty. */
const FILL_FIELDS = [
  'phone',
  'email',
  'company',
  'conversation_id',
  'customer_id',
  'assigned_user_id',
] as const;

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name))
    throw new Error(`bad identifier ${name}`);
  return sql.raw(`"${name}"`);
};

export interface MergePreview {
  survivor: { id: string; name: string | null; phone: string | null };
  merged: { id: string; name: string | null; phone: string | null };
  /** table.column → rows that will move. */
  counts: Record<string, number>;
  total: number;
}

/**
 * One safe merge of two leads of the same person (package S2). Every row that points at the merged
 * lead (chats, form entries, sales, proformas, ad attributions, activities, notes, follow-ups, tasks,
 * memory facts, ledger events, …) is re-pointed to the survivor inside one transaction; the merged
 * lead is soft-deleted; an undo record keeps every moved row's key. Never automatic: a person with
 * owner / admin / manager role who can see both leads asks for it. S4's duplicate report calls `merge`.
 */
@Injectable()
export class LeadMergeService {
  private readonly logger = new Logger(LeadMergeService.name);
  private refsCache: { at: number; refs: LeadRef[] } | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly effects: SalesEffectsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Every uuid column named lead_id / *_lead_id, plus memory rows scoped to a lead (read from the catalog). */
  async leadRefs(): Promise<LeadRef[]> {
    if (this.refsCache && Date.now() - this.refsCache.at < 10 * 60_000)
      return this.refsCache.refs;
    const rows = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select c.table_name, c.column_name,
          exists (select 1 from information_schema.columns o where o.table_schema = 'public'
            and o.table_name = c.table_name and o.column_name = 'organization_id') as has_org,
          (select array_agg(k.column_name::text order by k.ordinal_position) from information_schema.table_constraints tc
             join information_schema.key_column_usage k on k.constraint_name = tc.constraint_name
              and k.table_schema = tc.table_schema and k.table_name = tc.table_name
           where tc.table_schema = 'public' and tc.table_name = c.table_name and tc.constraint_type = 'PRIMARY KEY') as pk
        from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
          and t.table_type = 'BASE TABLE'
        where c.table_schema = 'public' and c.data_type = 'uuid'
          and (c.column_name = 'lead_id' or c.column_name like '%\\_lead\\_id')
        order by c.table_name, c.column_name`),
    );
    const refs: LeadRef[] = rows
      .filter(
        (r) =>
          !SKIP_TABLES.has(r.table_name) && Array.isArray(r.pk) && r.pk.length,
      )
      .map((r) => ({
        table: r.table_name,
        column: r.column_name,
        pk: r.pk,
        hasOrg: !!r.has_org,
      }));
    // A later deal of the same customer points at its earlier deal.
    refs.push({
      table: 'leads',
      column: 'previous_lead_id',
      pk: ['id'],
      hasOrg: true,
    });
    // Memory facts / blocks / cursors scoped to the lead (scope_kind = 'lead').
    const mem = rowsOf<Record<string, any>>(
      await this.db.execute(sql`
        select c.table_name from information_schema.columns c
        where c.table_schema = 'public' and c.column_name = 'scope_kind'
          and exists (select 1 from information_schema.columns s where s.table_schema = 'public'
            and s.table_name = c.table_name and s.column_name = 'scope_id')
          and exists (select 1 from information_schema.columns s where s.table_schema = 'public'
            and s.table_name = c.table_name and s.column_name = 'id')`),
    );
    for (const m of mem)
      refs.push({
        table: m.table_name,
        column: 'scope_id',
        pk: ['id'],
        hasOrg: true,
        scopeKind: 'lead',
      });
    this.refsCache = { at: Date.now(), refs };
    return refs;
  }

  private where(ref: LeadRef, org: string, leadId: string, notId?: string) {
    return sql`${ident(ref.column)} = ${leadId}::uuid
      ${ref.hasOrg ? sql`and organization_id = ${org}::uuid` : sql``}
      ${ref.scopeKind ? sql`and scope_kind = ${ref.scopeKind}` : sql``}
      ${ref.table === 'leads' && notId ? sql`and id <> ${notId}::uuid` : sql``}`;
  }

  private async checkLeads(
    v: SalesViewer,
    survivorId: string,
    mergedId: string,
  ) {
    if (!MERGE_ROLES.includes(v.role))
      throw new ForbiddenException(
        'Only the owner, an admin or a manager can merge leads',
      );
    if (!isUuid(survivorId) || !isUuid(mergedId))
      throw new NotFoundException('Lead not found');
    if (survivorId === mergedId)
      throw new BadRequestException('Pick two different leads');
    await this.sales.visibleLead(v, survivorId);
    await this.sales.visibleLead(v, mergedId);
    const rows = rowsOf<Record<string, any>>(
      await this.db
        .execute(sql`select * from leads where organization_id = ${v.organizationId}
        and id in (${survivorId}, ${mergedId}) and deleted_at is null`),
    );
    const survivor = rows.find((r) => r.id === survivorId);
    const merged = rows.find((r) => r.id === mergedId);
    if (!survivor || !merged) throw new NotFoundException('Lead not found');
    return { survivor, merged };
  }

  async preview(
    v: SalesViewer,
    survivorId: string,
    mergedId: string,
  ): Promise<MergePreview> {
    const { survivor, merged } = await this.checkLeads(v, survivorId, mergedId);
    const counts: Record<string, number> = {};
    let total = 0;
    await withOrg(this.db, v.organizationId, async (tx) => {
      for (const ref of await this.leadRefs()) {
        const [r] = rowsOf<{ n: number }>(
          await tx.execute(
            sql`select count(*)::int as n from ${ident(ref.table)} where ${this.where(ref, v.organizationId, mergedId, survivorId)}`,
          ),
        );
        const n = Number(r?.n ?? 0);
        if (n) {
          counts[`${ref.table}.${ref.column}`] = n;
          total += n;
        }
      }
    });
    return {
      survivor: { id: survivor.id, name: survivor.name, phone: survivor.phone },
      merged: { id: merged.id, name: merged.name, phone: merged.phone },
      counts,
      total,
    };
  }

  /**
   * Merge `mergedId` into `survivorId`. One transaction; a row that cannot move (the survivor already
   * has the same one-per-lead row) stays on the merged lead and is listed under `kept`.
   */
  async merge(
    v: SalesViewer,
    survivorId: string,
    mergedId: string,
    reason?: string,
  ) {
    const { survivor, merged } = await this.checkLeads(v, survivorId, mergedId);
    const refs = await this.leadRefs();
    const org = v.organizationId;
    const result = await withOrg(this.db, org, async (tx) => {
      const moved: Record<string, Array<Record<string, unknown>>> = {};
      const kept: Record<string, number> = {};
      for (const ref of refs) {
        const key = `${ref.table}.${ref.column}`;
        const pkList = sql.join(
          ref.pk.map((c) => ident(c)),
          sql`, `,
        );
        await tx.execute(sql`savepoint lead_merge_ref`);
        try {
          const rows = rowsOf<Record<string, unknown>>(
            await tx.execute(sql`update ${ident(ref.table)} set ${ident(ref.column)} = ${survivorId}::uuid
              where ${this.where(ref, org, mergedId, survivorId)} returning ${pkList}`),
          );
          await tx.execute(sql`release savepoint lead_merge_ref`);
          if (rows.length) moved[key] = rows;
        } catch {
          // A one-per-lead row (unique key): move the rows one by one, keep the clashing ones.
          await tx.execute(sql`rollback to savepoint lead_merge_ref`);
          const ids = rowsOf<Record<string, unknown>>(
            await tx.execute(
              sql`select ${pkList} from ${ident(ref.table)} where ${this.where(ref, org, mergedId, survivorId)}`,
            ),
          );
          for (const row of ids) {
            const match = sql.join(
              ref.pk.map((c) => sql`${ident(c)} = ${row[c] as string}`),
              sql` and `,
            );
            await tx.execute(sql`savepoint lead_merge_row`);
            try {
              const out = rowsOf<Record<string, unknown>>(
                await tx.execute(sql`update ${ident(ref.table)} set ${ident(ref.column)} = ${survivorId}::uuid
                  where ${match} returning ${pkList}`),
              );
              await tx.execute(sql`release savepoint lead_merge_row`);
              if (out.length) (moved[key] ??= []).push(...out);
            } catch {
              await tx.execute(sql`rollback to savepoint lead_merge_row`);
              kept[key] = (kept[key] ?? 0) + 1;
            }
          }
        }
      }
      // The survivor takes what it is missing; its own values win.
      const filled: Record<string, unknown> = {};
      for (const f of FILL_FIELDS) {
        if (
          (survivor[f] === null || survivor[f] === '') &&
          merged[f] !== null &&
          merged[f] !== ''
        )
          filled[f] = merged[f];
      }
      const tags = [
        ...new Set([...(survivor.tags ?? []), ...(merged.tags ?? [])]),
      ];
      // Closed first: one open lead per chat, and the survivor may take the merged lead's chat.
      await tx.execute(sql`update leads set deleted_at = now(), is_open = false, updated_at = now()
        where id = ${mergedId} and organization_id = ${org}`);
      await tx.execute(sql`
        update leads set
          phone = coalesce(nullif(phone, ''), ${merged.phone ?? null}),
          email = coalesce(nullif(email, ''), ${merged.email ?? null}),
          company = coalesce(nullif(company, ''), ${merged.company ?? null}),
          conversation_id = coalesce(conversation_id, ${merged.conversation_id ?? null}::uuid),
          customer_id = coalesce(customer_id, ${merged.customer_id ?? null}::uuid),
          assigned_user_id = coalesce(assigned_user_id, ${merged.assigned_user_id ?? null}::uuid),
          customer_data = ${JSON.stringify(merged.customer_data ?? {})}::jsonb || coalesce(customer_data, '{}'::jsonb),
          tags = ${JSON.stringify(tags)}::jsonb,
          updated_at = now()
        where id = ${survivorId} and organization_id = ${org}`);
      const [rec] = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          insert into lead_merges (organization_id, survivor_lead_id, merged_lead_id, status, reason, moved, snapshot, merged_by)
          values (${org}, ${survivorId}, ${mergedId}, 'done', ${(reason ?? '').slice(0, 500) || null},
            ${JSON.stringify(moved)}::jsonb,
            ${JSON.stringify({ survivor: pickSnapshot(survivor), merged: pickSnapshot(merged), filled, kept })}::jsonb,
            ${v.userId})
          returning id, created_at`),
      );
      await tx.execute(sql`
        insert into lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata)
        values (${org}, ${survivorId}, 'lead_merged', ${`Merged with "${String(merged.name ?? '').slice(0, 120)}"`},
          ${v.userId}, ${JSON.stringify({ mergeId: rec.id, mergedLeadId: mergedId })}::jsonb)`);
      return { id: rec.id as string, moved, kept };
    });
    await this.afterChange(org, [survivorId, mergedId]);
    const counts = Object.fromEntries(
      Object.entries(result.moved).map(([k, rows]) => [k, rows.length]),
    );
    return {
      mergeId: result.id,
      survivorLeadId: survivorId,
      mergedLeadId: mergedId,
      moved: counts,
      movedTotal: Object.values(counts).reduce((a, b) => a + b, 0),
      kept: result.kept,
    };
  }

  /** Put every moved row back on the merged lead, bring it back, and restore the survivor's fields. */
  async undo(v: SalesViewer, mergeId: string) {
    if (!MERGE_ROLES.includes(v.role))
      throw new ForbiddenException(
        'Only the owner, an admin or a manager can merge leads',
      );
    if (!isUuid(mergeId)) throw new NotFoundException('Merge not found');
    const org = v.organizationId;
    const rec = await withOrg(this.db, org, async (tx) => {
      const [r] = rowsOf<Record<string, any>>(
        await tx.execute(
          sql`select * from lead_merges where organization_id = ${org} and id = ${mergeId} for update`,
        ),
      );
      return r;
    });
    if (!rec) throw new NotFoundException('Merge not found');
    if (rec.status !== 'done')
      throw new BadRequestException('This merge was already undone');
    await this.sales.visibleLead(v, rec.survivor_lead_id);
    const refs = await this.leadRefs();
    const byKey = new Map(refs.map((r) => [`${r.table}.${r.column}`, r]));
    let restored = 0;
    await withOrg(this.db, org, async (tx) => {
      const moved = (rec.moved ?? {}) as Record<
        string,
        Array<Record<string, unknown>>
      >;
      for (const [key, rows] of Object.entries(moved)) {
        const ref = byKey.get(key);
        if (!ref || !rows?.length) continue;
        for (const row of rows) {
          const match = sql.join(
            ref.pk.map((c) => sql`${ident(c)} = ${row[c] as string}`),
            sql` and `,
          );
          await tx.execute(sql`savepoint lead_unmerge_row`);
          try {
            const out = rowsOf(
              await tx.execute(sql`update ${ident(ref.table)} set ${ident(ref.column)} = ${rec.merged_lead_id}::uuid
                where ${match} and ${ident(ref.column)} = ${rec.survivor_lead_id}::uuid returning 1 as ok`),
            );
            await tx.execute(sql`release savepoint lead_unmerge_row`);
            restored += out.length;
          } catch {
            await tx.execute(sql`rollback to savepoint lead_unmerge_row`);
          }
        }
      }
      const snap = (rec.snapshot ?? {}) as {
        survivor?: Record<string, unknown>;
        merged?: Record<string, unknown>;
      };
      const s = snap.survivor ?? {};
      const m = snap.merged ?? {};
      await tx.execute(sql`
        update leads set phone = ${(s.phone as string) ?? null}, email = ${(s.email as string) ?? null},
          company = ${(s.company as string) ?? null}, conversation_id = ${(s.conversation_id as string) ?? null}::uuid,
          customer_id = ${(s.customer_id as string) ?? null}::uuid,
          assigned_user_id = ${(s.assigned_user_id as string) ?? null}::uuid,
          customer_data = ${JSON.stringify(s.customer_data ?? {})}::jsonb, tags = ${JSON.stringify(s.tags ?? [])}::jsonb,
          updated_at = now()
        where id = ${rec.survivor_lead_id} and organization_id = ${org}`);
      await tx.execute(sql`update leads set deleted_at = null, is_open = ${m.is_open !== false}, updated_at = now()
        where id = ${rec.merged_lead_id} and organization_id = ${org}`);
      await tx.execute(sql`update lead_merges set status = 'undone', undone_by = ${v.userId}, undone_at = now()
        where id = ${mergeId} and organization_id = ${org}`);
      await tx.execute(sql`
        insert into lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata)
        values (${org}, ${rec.survivor_lead_id}, 'lead_unmerged', 'Merge undone', ${v.userId},
          ${JSON.stringify({ mergeId, mergedLeadId: rec.merged_lead_id })}::jsonb)`);
    });
    await this.afterChange(org, [rec.survivor_lead_id, rec.merged_lead_id]);
    return {
      ok: true,
      restored,
      survivorLeadId: rec.survivor_lead_id,
      mergedLeadId: rec.merged_lead_id,
    };
  }

  async list(v: SalesViewer, leadId?: string) {
    if (!MERGE_ROLES.includes(v.role))
      throw new ForbiddenException(
        'Only the owner, an admin or a manager can merge leads',
      );
    const org = v.organizationId;
    return withOrg(this.db, org, async (tx) => {
      const rows = rowsOf<Record<string, any>>(
        await tx.execute(sql`
          select m.id, m.survivor_lead_id, m.merged_lead_id, m.status, m.reason, m.created_at, m.undone_at,
            m.snapshot->'merged'->>'name' as merged_name, s.name as survivor_name, u.name as merged_by_name,
            (select coalesce(sum(jsonb_array_length(value)), 0) from jsonb_each(m.moved))::int as moved_total
          from lead_merges m
          left join leads s on s.id = m.survivor_lead_id
          left join users u on u.id = m.merged_by
          where m.organization_id = ${org}
            ${leadId && isUuid(leadId) ? sql`and (m.survivor_lead_id = ${leadId} or m.merged_lead_id = ${leadId})` : sql``}
          order by m.created_at desc limit 100`),
      );
      return {
        items: rows.map((r) => ({
          id: r.id,
          survivorLeadId: r.survivor_lead_id,
          survivorName: r.survivor_name ?? null,
          mergedLeadId: r.merged_lead_id,
          mergedName: r.merged_name ?? null,
          status: r.status,
          reason: r.reason ?? null,
          movedTotal: Number(r.moved_total ?? 0),
          mergedBy: r.merged_by_name ?? null,
          createdAt: new Date(r.created_at).toISOString(),
          undoneAt: r.undone_at ? new Date(r.undone_at).toISOString() : null,
        })),
      };
    });
  }

  /** Lead value, purchase rows and Won proposals of both leads follow their sales again (S1). */
  private async afterChange(org: string, leadIds: string[]) {
    if (
      !(await this.sales.assertOn(org).then(
        () => true,
        () => false,
      ))
    )
      return;
    for (const id of leadIds) {
      try {
        await this.effects.syncLegacy(org, id);
      } catch (err) {
        this.logger.warn(
          `sync after merge (${id}) failed: ${String((err as Error)?.message || err)}`,
        );
      }
    }
  }
}

function pickSnapshot(l: Record<string, any>) {
  return {
    name: l.name ?? null,
    phone: l.phone ?? null,
    email: l.email ?? null,
    company: l.company ?? null,
    conversation_id: l.conversation_id ?? null,
    customer_id: l.customer_id ?? null,
    assigned_user_id: l.assigned_user_id ?? null,
    customer_data: l.customer_data ?? {},
    tags: l.tags ?? [],
    is_open: l.is_open ?? true,
    stage_id: l.stage_id ?? null,
  };
}
