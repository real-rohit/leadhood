import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { DqStanding } from '../../../core/database/schema/data_quality.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  DQ_KIND_RE,
  DQ_OWN_KINDS,
  OTHER_KEY,
  type DqOwnKind,
  type DqViewer,
} from '../contracts.js';
import {
  assertDqAdmin,
  isUuid,
  pgArray,
  rowsOf,
  withOrg,
} from '../dq-db.util.js';
import { builtInItems } from './built-in-lists.js';
import {
  buildIndex,
  cleanValueText,
  clusterValues,
  itemKeyFromLabel,
  labelFromText,
  LEFTOVER_SCHEMA,
  leftoverPrompt,
  leftoverSystemPrompt,
  resolveDeterministic,
  type LeftoverAnswer,
  type ListItem,
} from './value-resolver.util.js';

export const DQ_RESOLVE_OP = 'data_quality_resolve';
/** Distinct leftover values per model call, and calls per run (cost cap: about USD 0.01 a call on Haiku). */
const LEFTOVERS_PER_CALL = 120;
const MAX_MODEL_CALLS = 10;

export interface ItemRow extends ListItem {
  id: string;
  origin: string;
  sort: number;
  leadCount?: number;
}

export interface ResolveCounts {
  leads: number;
  withText: number;
  said: number;
  inferred: number;
  derived: number;
  model: number;
  newItemsProposed: number;
  unresolved: number;
  kept: number;
  modelCalls: number;
}

/** Raw value per lead for one list (store priority of lead_field_values: 1 facts … 4 ai_memory). */
function rawValueSql(
  organizationId: string,
  kind: DqOwnKind,
  onlyLeadIds?: string[],
) {
  const leadFilter = onlyLeadIds?.length
    ? sql`AND l.id = ANY(${pgArray(onlyLeadIds, 'uuid')})`
    : sql``;
  if (kind === 'lead_source')
    return sql`SELECT l.id AS lead_id, l.source AS raw, NULL::text AS seg_slug, NULL::text AS seg_source
      FROM leads l WHERE l.organization_id = ${organizationId} AND l.deleted_at IS NULL ${leadFilter}`;
  const keys =
    kind === 'city'
      ? sql`ARRAY['city','location']`
      : sql`ARRAY['customerSegment','customer_type','customerType','customer_segment']`;
  const seg =
    kind === 'customer_type'
      ? sql`(SELECT s.slug FROM nurture_segments s WHERE s.id = l.segment_id)`
      : sql`NULL::text`;
  return sql`SELECT l.id AS lead_id,
      (SELECT v.value FROM lead_field_values v
        WHERE v.lead_id = l.id AND v.organization_id = ${organizationId} AND v.key = ANY(${keys})
        ORDER BY array_position(${keys}, v.key), v.store LIMIT 1) AS raw,
      ${seg} AS seg_slug, l.segment_source AS seg_source
    FROM leads l WHERE l.organization_id = ${organizationId} AND l.deleted_at IS NULL ${leadFilter}`;
}

/**
 * S4 controlled lists and the resolver. Lists live in dq_value_items (built-ins added on first read);
 * normalised values in dq_lead_values. The resolver never edits a lead's own fields: it writes the
 * normalised value beside them, and a person's choice (standing `confirmed`) is never overwritten.
 */
@Injectable()
export class ValueListsService {
  private readonly logger = new Logger(ValueListsService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Reached at call time (like P7): the AI module is not imported here, so no import cycle. */
  private get ai(): AiCoreService | null {
    try {
      return this.moduleRef?.get(AiCoreService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  private db() {
    return this.database.db;
  }

  static checkKind(kind: string): string {
    if (!DQ_KIND_RE.test(kind)) throw new BadRequestException('Unknown list');
    return kind;
  }

  /** Add the built-in items (and, for customer types, the org's customer types) when missing. */
  async ensureList(organizationId: string, kind: string): Promise<void> {
    const items = builtInItems(kind);
    await withOrg(this.db(), organizationId, async (tx) => {
      for (const [i, it] of items.entries())
        await tx.execute(sql`INSERT INTO dq_value_items (organization_id, kind, key, label, aliases, region, country, is_other, origin, sort)
          VALUES (${organizationId}, ${kind}, ${it.key}, ${it.label}, ${JSON.stringify(it.aliases ?? [])}::jsonb, ${it.region ?? null}, ${it.country ?? null}, ${!!it.isOther}, 'built_in', ${it.isOther ? 9999 : i})
          ON CONFLICT (organization_id, kind, key) DO NOTHING`);
      if (kind === 'customer_type')
        await tx.execute(sql`INSERT INTO dq_value_items (organization_id, kind, key, label, aliases, origin, sort)
          SELECT s.organization_id, 'customer_type', s.slug, s.label, '[]'::jsonb, 'data', 100
          FROM nurture_segments s WHERE s.organization_id = ${organizationId}
          ON CONFLICT (organization_id, kind, key) DO UPDATE SET label = EXCLUDED.label, updated_at = now()`);
    });
  }

  /** Items of one list (built-ins added first), with lead counts. */
  async list(
    v: DqViewer,
    kind: string,
    opts: { withCounts?: boolean } = {},
  ): Promise<ItemRow[]> {
    assertDqAdmin(v);
    ValueListsService.checkKind(kind);
    await this.ensureList(v.organizationId, kind);
    return this.itemsOf(v.organizationId, kind, opts.withCounts);
  }

  /** Items without a permission check (for the resolver, filters and other packages). */
  async itemsOf(
    organizationId: string,
    kind: string,
    withCounts = false,
  ): Promise<ItemRow[]> {
    return withOrg(this.db(), organizationId, async (tx) => {
      const rows = rowsOf<any>(
        await tx.execute(sql`SELECT i.id, i.key, i.label, i.aliases, i.region, i.country, i.is_other, i.status, i.origin, i.sort
          ${withCounts ? sql`, (SELECT count(*)::int FROM dq_lead_values lv JOIN leads l ON l.id = lv.lead_id AND l.deleted_at IS NULL WHERE lv.organization_id = i.organization_id AND lv.kind = i.kind AND lv.item_key = i.key) AS lead_count` : sql``}
          FROM dq_value_items i WHERE i.organization_id = ${organizationId} AND i.kind = ${kind}
          ORDER BY i.status = 'retired', i.sort, i.label`),
      );
      return rows.map((r) => ({
        id: r.id,
        key: r.key,
        label: r.label,
        aliases: Array.isArray(r.aliases) ? r.aliases : [],
        region: r.region,
        country: r.country,
        isOther: r.is_other,
        status: r.status,
        origin: r.origin,
        sort: r.sort,
        ...(withCounts ? { leadCount: Number(r.lead_count ?? 0) } : {}),
      }));
    });
  }

  /** Add or edit an item. Only owner / admin. A person's item is active at once. */
  async saveItem(
    v: DqViewer,
    kind: string,
    input: {
      key?: string;
      label: string;
      aliases?: string[];
      region?: string | null;
      country?: string | null;
    },
  ): Promise<ItemRow> {
    assertDqAdmin(v);
    ValueListsService.checkKind(kind);
    const label = String(input.label ?? '').trim();
    if (!label || label.length > 200)
      throw new BadRequestException(
        'A list item needs a name of up to 200 characters',
      );
    const key = input.key ? String(input.key) : itemKeyFromLabel(label);
    if (!/^[a-z0-9_]{1,120}$/.test(key))
      throw new BadRequestException(
        'A list item key may use only a to z, 0 to 9 and _',
      );
    if (key === OTHER_KEY && input.key === undefined)
      throw new BadRequestException('This name is reserved for Other');
    const country = input.country ? String(input.country).toUpperCase() : null;
    if (country && !/^[A-Z]{2}$/.test(country))
      throw new BadRequestException(
        'Country must be a two-letter code such as IN',
      );
    const aliases = [
      ...new Set(
        (input.aliases ?? []).map((a) => String(a).trim()).filter(Boolean),
      ),
    ].slice(0, 50);
    await this.ensureList(v.organizationId, kind);
    await withOrg(this.db(), v.organizationId, (tx) =>
      tx.execute(sql`INSERT INTO dq_value_items (organization_id, kind, key, label, aliases, region, country, origin, status, created_by)
        VALUES (${v.organizationId}, ${kind}, ${key}, ${label}, ${JSON.stringify(aliases)}::jsonb, ${input.region ?? null}, ${country}, 'person', 'active', ${v.userId})
        ON CONFLICT (organization_id, kind, key) DO UPDATE SET label = EXCLUDED.label, aliases = EXCLUDED.aliases,
          region = EXCLUDED.region, country = EXCLUDED.country, status = 'active', updated_at = now()`),
    );
    const item = (await this.itemsOf(v.organizationId, kind)).find(
      (i) => i.key === key,
    );
    if (!item) throw new NotFoundException('List item not found');
    return item;
  }

  /** Accept a proposed item, retire one, or bring it back. */
  async setItemStatus(
    v: DqViewer,
    kind: string,
    key: string,
    status: 'active' | 'retired',
  ): Promise<{ ok: true }> {
    assertDqAdmin(v);
    ValueListsService.checkKind(kind);
    if (key === OTHER_KEY && status === 'retired')
      throw new BadRequestException('Other cannot be retired');
    const res = rowsOf(
      await withOrg(this.db(), v.organizationId, (tx) =>
        tx.execute(sql`UPDATE dq_value_items SET status = ${status}, updated_at = now()
          WHERE organization_id = ${v.organizationId} AND kind = ${kind} AND key = ${key} RETURNING id`),
      ),
    );
    if (!res.length) throw new NotFoundException('List item not found');
    return { ok: true };
  }

  /** Raw values with counts for one list (what the org typed). */
  async rawValueCounts(
    organizationId: string,
    kind: DqOwnKind,
    limit = 2000,
  ): Promise<Array<{ text: string; count: number }>> {
    const rows = rowsOf<any>(
      await this.db()
        .execute(sql`SELECT raw AS text, count(*)::int AS count FROM (${rawValueSql(organizationId, kind)}) r
        WHERE raw IS NOT NULL AND btrim(raw) <> '' GROUP BY raw ORDER BY count(*) DESC LIMIT ${limit}`),
    );
    return rows.map((r) => ({ text: String(r.text), count: Number(r.count) }));
  }

  /**
   * "Propose a list from my data": the org's own values grouped by spelling. With `apply`, groups that
   * are not on the list yet are added as `proposed` items (a person accepts each). Nothing else changes.
   */
  async proposeFromData(
    v: DqViewer,
    kind: DqOwnKind,
    opts: { apply?: boolean; minCount?: number } = {},
  ) {
    assertDqAdmin(v);
    if (!DQ_OWN_KINDS.includes(kind))
      throw new BadRequestException('Unknown list');
    await this.ensureList(v.organizationId, kind);
    const items = await this.itemsOf(v.organizationId, kind);
    const index = buildIndex(items, kind);
    const groups = clusterValues(
      await this.rawValueCounts(v.organizationId, kind),
      kind,
      Math.max(1, opts.minCount ?? 3),
    );
    const fresh = groups.filter(
      (g) =>
        !resolveDeterministic(g.label, kind, index) &&
        !items.some((i) => i.key === g.key),
    );
    if (opts.apply)
      await withOrg(this.db(), v.organizationId, async (tx) => {
        for (const g of fresh.slice(0, 500))
          await tx.execute(sql`INSERT INTO dq_value_items (organization_id, kind, key, label, aliases, origin, status, sort, created_by)
            VALUES (${v.organizationId}, ${kind}, ${g.key}, ${g.label}, ${JSON.stringify(g.aliases)}::jsonb, 'data', 'proposed', 500, ${v.userId})
            ON CONFLICT (organization_id, kind, key) DO NOTHING`);
      });
    return {
      groups: groups.length,
      alreadyOnList: groups.length - fresh.length,
      proposed: fresh.slice(0, 500).map((g) => ({
        key: g.key,
        label: g.label,
        variants: g.aliases.slice(0, 8),
        leads: g.count,
      })),
      applied: !!opts.apply,
    };
  }

  /**
   * Resolve every lead's value for one list. Dry run (default) only counts. A real run writes
   * dq_lead_values (never a lead's own fields) and skips values a person set. Leftovers go to one cheap
   * model call per 120 distinct values when allowed; a model's new name becomes a `proposed` item.
   */
  async resolve(
    organizationId: string,
    kind: DqOwnKind,
    opts: {
      dryRun?: boolean;
      useModel?: boolean;
      actorId?: string | null;
      leadIds?: string[];
    } = {},
  ): Promise<{
    runId: string | null;
    dryRun: boolean;
    counts: ResolveCounts;
    costUsd: number;
  }> {
    if (!DQ_OWN_KINDS.includes(kind))
      throw new BadRequestException('Unknown list');
    const dryRun = opts.dryRun !== false;
    await this.ensureList(organizationId, kind);
    const items = await this.itemsOf(organizationId, kind);
    const index = buildIndex(items, kind);
    const raw = rowsOf<any>(
      await this.db().execute(rawValueSql(organizationId, kind, opts.leadIds)),
    );
    const personSet = new Set(
      rowsOf<any>(
        await withOrg(this.db(), organizationId, (tx) =>
          tx.execute(
            sql`SELECT lead_id FROM dq_lead_values WHERE organization_id = ${organizationId} AND kind = ${kind} AND method = 'person'`,
          ),
        ),
      ).map((r) => String(r.lead_id)),
    );
    const counts: ResolveCounts = {
      leads: raw.length,
      withText: 0,
      said: 0,
      inferred: 0,
      derived: 0,
      model: 0,
      newItemsProposed: 0,
      unresolved: 0,
      kept: 0,
      modelCalls: 0,
    };
    const writes: Array<{
      leadId: string;
      itemKey: string | null;
      otherText: string | null;
      rawText: string | null;
      standing: DqStanding;
      method: string;
      confidence: number;
    }> = [];
    const leftovers = new Map<string, string[]>(); // clean text → lead ids
    const leftoverRaw = new Map<string, string>();
    const segKeys = new Set(items.map((i) => i.key));

    for (const r of raw) {
      const leadId = String(r.lead_id);
      if (personSet.has(leadId)) {
        counts.kept++;
        continue;
      }
      if (
        kind === 'customer_type' &&
        r.seg_slug &&
        segKeys.has(String(r.seg_slug))
      ) {
        counts.derived++;
        writes.push({
          leadId,
          itemKey: String(r.seg_slug),
          otherText: null,
          rawText: r.raw ? String(r.raw).slice(0, 300) : null,
          standing: r.seg_source === 'human' ? 'confirmed' : 'inferred',
          method: 'derived',
          confidence: r.seg_source === 'human' ? 1 : 0.8,
        });
        continue;
      }
      const text = r.raw ? String(r.raw) : '';
      if (!cleanValueText(text, kind)) continue;
      counts.withText++;
      const hit = resolveDeterministic(text, kind, index);
      if (hit) {
        if (hit.standing === 'said') counts.said++;
        else counts.inferred++;
        writes.push({
          leadId,
          itemKey: hit.itemKey,
          otherText: null,
          rawText: text.slice(0, 300),
          standing: hit.standing,
          method: hit.method,
          confidence: hit.confidence,
        });
        continue;
      }
      const clean = cleanValueText(text, kind);
      leftovers.set(clean, [...(leftovers.get(clean) ?? []), leadId]);
      if (!leftoverRaw.has(clean)) leftoverRaw.set(clean, text.slice(0, 300));
    }

    let costUsd = 0;
    const newItems = new Map<
      string,
      {
        label: string;
        region: string | null;
        country: string | null;
        aliases: string[];
      }
    >();
    const useModel =
      !dryRun && opts.useModel !== false && !!this.ai && leftovers.size > 0;
    const leftoverList = [...leftovers.entries()].sort(
      (a, b) => b[1].length - a[1].length,
    );
    if (useModel) {
      for (
        let start = 0;
        start < leftoverList.length && counts.modelCalls < MAX_MODEL_CALLS;
        start += LEFTOVERS_PER_CALL
      ) {
        const chunk = leftoverList.slice(start, start + LEFTOVERS_PER_CALL);
        counts.modelCalls++;
        let answers: LeftoverAnswer[] = [];
        try {
          const out = await this.ai.generateStructured<{
            answers: LeftoverAnswer[];
          }>(
            organizationId,
            DQ_RESOLVE_OP,
            leftoverPrompt(
              items,
              chunk.map(([clean]) => leftoverRaw.get(clean) ?? clean),
            ),
            LEFTOVER_SCHEMA,
            leftoverSystemPrompt(kind),
            'low',
          );
          answers = Array.isArray(out?.answers) ? out.answers : [];
        } catch (err) {
          this.logger.warn(
            `Resolver model call failed for ${organizationId}/${kind}: ${err instanceof Error ? err.message : String(err)}`,
          );
          break;
        }
        for (const a of answers) {
          const entry = chunk[a.n - 1];
          if (!entry) continue;
          const [clean, leadIds] = entry;
          let key: string | null = null;
          if (
            a.itemKey &&
            items.some(
              (i) =>
                i.key === a.itemKey && i.status !== 'retired' && !i.isOther,
            )
          )
            key = a.itemKey;
          else if (a.newLabel?.trim()) {
            key = itemKeyFromLabel(a.newLabel);
            const existing = newItems.get(key);
            newItems.set(key, {
              label: labelFromText(a.newLabel.trim().toLowerCase()),
              region: a.region?.trim() || null,
              country: /^[A-Z]{2}$/i.test(a.country ?? '')
                ? a.country.toUpperCase()
                : null,
              aliases: [...(existing?.aliases ?? []), clean],
            });
          }
          if (!key) continue;
          leftovers.delete(clean);
          counts.model += leadIds.length;
          for (const leadId of leadIds)
            writes.push({
              leadId,
              itemKey: key,
              otherText: null,
              rawText: leftoverRaw.get(clean) ?? null,
              standing: 'inferred',
              method: 'model',
              confidence: a.sure ? 0.75 : 0.5,
            });
        }
      }
      costUsd = await this.spendSince(
        organizationId,
        DQ_RESOLVE_OP,
        counts.modelCalls,
      );
    }
    counts.unresolved = [...leftovers.values()].reduce(
      (s, ids) => s + ids.length,
      0,
    );
    counts.newItemsProposed = [...newItems.keys()].filter(
      (k) => !items.some((i) => i.key === k),
    ).length;

    if (dryRun) return { runId: null, dryRun, counts, costUsd: 0 };

    const runId = await withOrg(this.db(), organizationId, async (tx) => {
      for (const [key, it] of newItems)
        await tx.execute(sql`INSERT INTO dq_value_items (organization_id, kind, key, label, aliases, region, country, origin, status, sort)
          VALUES (${organizationId}, ${kind}, ${key}, ${it.label}, ${JSON.stringify([...new Set(it.aliases)].slice(0, 30))}::jsonb, ${it.region}, ${it.country}, 'model', 'proposed', 600)
          ON CONFLICT (organization_id, kind, key) DO NOTHING`);
      for (let i = 0; i < writes.length; i += 500) {
        const chunk = writes.slice(i, i + 500);
        await tx.execute(sql`INSERT INTO dq_lead_values (organization_id, lead_id, kind, item_key, other_text, raw_text, standing, method, confidence)
          VALUES ${sql.join(
            chunk.map(
              (w) =>
                sql`(${organizationId}, ${w.leadId}, ${kind}, ${w.itemKey}, ${w.otherText}, ${w.rawText}, ${w.standing}, ${w.method}, ${w.confidence})`,
            ),
            sql`, `,
          )}
          ON CONFLICT (lead_id, kind) DO UPDATE SET item_key = EXCLUDED.item_key, other_text = EXCLUDED.other_text, raw_text = EXCLUDED.raw_text,
            standing = EXCLUDED.standing, method = EXCLUDED.method, confidence = EXCLUDED.confidence, updated_at = now()
          WHERE dq_lead_values.method <> 'person'`);
      }
      const [run] = rowsOf<any>(
        await tx.execute(sql`INSERT INTO dq_runs (organization_id, job, dry_run, status, counts, cost_usd, started_by, finished_at)
          VALUES (${organizationId}, 'resolver', false, 'done', ${JSON.stringify({ ...counts, kind })}::jsonb, ${costUsd}, ${opts.actorId ?? null}, now()) RETURNING id`),
      );
      return String(run.id);
    });
    return { runId, dryRun, counts, costUsd };
  }

  /** USD of the last `calls` model calls of this operation (from the AI usage log), 0 when unknown. */
  private async spendSince(
    organizationId: string,
    op: string,
    calls: number,
  ): Promise<number> {
    if (!calls) return 0;
    try {
      const rows = rowsOf<any>(
        await this.db()
          .execute(sql`SELECT coalesce(sum(nullif(regexp_replace(cost_estimate, '[^0-9.]', '', 'g'), '')::numeric), 0)::float AS usd FROM (
          SELECT cost_estimate FROM ai_usage_logs WHERE organization_id = ${organizationId} AND operation_type = ${op}
          ORDER BY created_at DESC LIMIT ${calls}) x`),
      );
      return Number(rows[0]?.usd ?? 0);
    } catch {
      return 0;
    }
  }

  /** A person sets a lead's value (an item, or Other with its text). Standing `confirmed`. */
  async setLeadValue(
    v: DqViewer,
    leadId: string,
    kind: string,
    input: { itemKey?: string | null; otherText?: string | null },
  ) {
    assertDqAdmin(v);
    ValueListsService.checkKind(kind);
    if (!isUuid(leadId)) throw new BadRequestException('Lead not found');
    const lead = rowsOf(
      await this.db().execute(
        sql`SELECT id FROM leads WHERE id = ${leadId} AND organization_id = ${v.organizationId} AND deleted_at IS NULL`,
      ),
    );
    if (!lead.length) throw new NotFoundException('Lead not found');
    await this.ensureList(v.organizationId, kind);
    const items = await this.itemsOf(v.organizationId, kind);
    const key = input.itemKey ? String(input.itemKey) : OTHER_KEY;
    const item = items.find((i) => i.key === key && i.status !== 'retired');
    if (!item) throw new BadRequestException('Pick an item from the list');
    const otherText = item.isOther
      ? String(input.otherText ?? '')
          .trim()
          .slice(0, 200) || null
      : null;
    if (item.isOther && !otherText)
      throw new BadRequestException('Write the value when you pick Other');
    await withOrg(this.db(), v.organizationId, (tx) =>
      tx.execute(sql`INSERT INTO dq_lead_values (organization_id, lead_id, kind, item_key, other_text, standing, method, confidence, decided_by)
        VALUES (${v.organizationId}, ${leadId}, ${kind}, ${key}, ${otherText}, 'confirmed', 'person', 1, ${v.userId})
        ON CONFLICT (lead_id, kind) DO UPDATE SET item_key = EXCLUDED.item_key, other_text = EXCLUDED.other_text, standing = 'confirmed',
          method = 'person', confidence = 1, decided_by = EXCLUDED.decided_by, updated_at = now()`),
    );
    return {
      leadId,
      kind,
      itemKey: key,
      label: item.label,
      otherText,
      standing: 'confirmed' as const,
    };
  }

  /** Normalised value of one lead for every list. */
  async valuesForLead(organizationId: string, leadId: string) {
    if (!isUuid(leadId)) return [];
    return rowsOf<any>(
      await withOrg(this.db(), organizationId, (tx) =>
        tx.execute(sql`SELECT lv.kind, lv.item_key AS "itemKey", coalesce(i.label, lv.other_text) AS label, lv.other_text AS "otherText",
            lv.raw_text AS "rawText", lv.standing, lv.method, lv.confidence, lv.updated_at AS "updatedAt"
          FROM dq_lead_values lv LEFT JOIN dq_value_items i ON i.organization_id = lv.organization_id AND i.kind = lv.kind AND i.key = lv.item_key
          WHERE lv.organization_id = ${organizationId} AND lv.lead_id = ${leadId} ORDER BY lv.kind`),
      ),
    );
  }

  /** Report: leads per normalised value (the report the lead filters read). */
  async breakdown(v: DqViewer, kind: string) {
    assertDqAdmin(v);
    ValueListsService.checkKind(kind);
    await this.ensureList(v.organizationId, kind);
    const rows = rowsOf<any>(
      await withOrg(this.db(), v.organizationId, (tx) =>
        tx.execute(sql`SELECT lv.item_key AS "itemKey", coalesce(i.label, 'Other') AS label, i.region, i.country, i.status,
            count(*)::int AS leads,
            count(*) FILTER (WHERE lv.standing = 'said')::int AS said,
            count(*) FILTER (WHERE lv.standing = 'inferred')::int AS inferred,
            count(*) FILTER (WHERE lv.standing = 'confirmed')::int AS confirmed
          FROM dq_lead_values lv
          JOIN leads l ON l.id = lv.lead_id AND l.deleted_at IS NULL
          LEFT JOIN dq_value_items i ON i.organization_id = lv.organization_id AND i.kind = lv.kind AND i.key = lv.item_key
          WHERE lv.organization_id = ${v.organizationId} AND lv.kind = ${kind}
          GROUP BY 1, 2, 3, 4, 5 ORDER BY leads DESC LIMIT 500`),
      ),
    );
    return { kind, rows };
  }
}
