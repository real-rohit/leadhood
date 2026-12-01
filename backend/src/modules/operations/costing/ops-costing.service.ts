import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  opsCostHeads,
  opsCostLines,
  opsCostMappings,
  opsCostRates,
} from '../../../core/database/schema/ops_costing.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import {
  opsForms,
  opsUnits,
} from '../../../core/database/schema/operations.js';
import { opsCostingEnabled } from '../forms/ops-forms-flags.js';
import {
  PRESET_UNITS,
  toBaseQty,
  type UnitRow,
} from '../forms/stock.service.js';
import { findField, hoursPerUnit } from './ops-costing-booking.util.js';
import {
  cleanText,
  dateKeyIn,
  parseDateKey,
  parseRate,
  rateOn,
  withCostingStart,
} from './ops-costing.util.js';

const OFF_MESSAGE =
  'Costing is not turned on for this organisation. Turn on "opsCosting" in Operations settings first.';

export interface CostHeadView {
  id: string;
  name: string;
  unit: string;
  active: boolean;
  deleted: boolean;
  /** Rate valid today (null = none yet). */
  currentRate: number | null;
  currentFrom: string | null;
  rates: {
    id: string;
    rate: number;
    effectiveFrom: string;
    usedByLines: boolean;
  }[];
  mappings: number;
}

/**
 * Operations costing B1 (docs/ops-costing-plan.md): owner-defined cost heads with a
 * dated rate history. A rate already used by booked lines is never changed or
 * removed — a new date is added instead, so booked costs keep their history.
 * Flag-gated (OPS_COSTING / enabledModules.opsCosting); stock is never touched.
 */
@Injectable()
export class OpsCostingService {
  constructor(private readonly db: DatabaseService) {}

  // ---------------------------------------------------------------------------
  // Flag
  // ---------------------------------------------------------------------------

  private async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }

  /** On / off and the day costing started (stamped on first use if the flag was set elsewhere). */
  async status(orgId: string) {
    const settings = await this.orgSettings(orgId);
    const enabled = opsCostingEnabled(settings);
    if (enabled) await this.stampStart(orgId, settings);
    const fresh = enabled ? await this.orgSettings(orgId) : settings;
    const started =
      (fresh.opsCosting as { startedOn?: string } | undefined)?.startedOn ??
      null;
    return { enabled, startedOn: parseDateKey(started) };
  }

  /** Throws a plain-language error when the org has not turned costing on. */
  async assertEnabled(orgId: string): Promise<void> {
    const settings = await this.orgSettings(orgId);
    if (!opsCostingEnabled(settings)) throw new ForbiddenException(OFF_MESSAGE);
    await this.stampStart(orgId, settings);
  }

  private async stampStart(orgId: string, settings: Record<string, unknown>) {
    const next = withCostingStart(settings, new Date());
    if (next === settings) return;
    await this.db.db
      .update(organizations)
      .set({ settings: next, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
  }

  private async today(orgId: string): Promise<string> {
    return dateKeyIn(new Date(), await loadOrgTimezone(this.db.db, orgId));
  }

  // ---------------------------------------------------------------------------
  // Heads
  // ---------------------------------------------------------------------------

  async listHeads(
    orgId: string,
    opts: { includeDeleted?: boolean } = {},
  ): Promise<CostHeadView[]> {
    await this.assertEnabled(orgId);
    const heads = await this.db.db
      .select()
      .from(opsCostHeads)
      .where(
        and(
          eq(opsCostHeads.organizationId, orgId),
          opts.includeDeleted ? sql`true` : isNull(opsCostHeads.deletedAt),
        ),
      )
      .orderBy(asc(opsCostHeads.name));
    if (!heads.length) return [];
    const ids = heads.map((h) => h.id);
    const [rates, used, mapped] = await Promise.all([
      this.db.db
        .select()
        .from(opsCostRates)
        .where(inArray(opsCostRates.headId, ids))
        .orderBy(asc(opsCostRates.effectiveFrom)),
      this.db.db
        .selectDistinct({
          headId: opsCostLines.headId,
          from: opsCostLines.rateEffectiveFrom,
        })
        .from(opsCostLines)
        .where(
          and(
            inArray(opsCostLines.headId, ids),
            sql`${opsCostLines.rateEffectiveFrom} IS NOT NULL`,
          ),
        ),
      this.db.db
        .select({
          headId: opsCostMappings.headId,
          n: sql<number>`count(*)::int`,
        })
        .from(opsCostMappings)
        .where(inArray(opsCostMappings.headId, ids))
        .groupBy(opsCostMappings.headId),
    ]);
    const usedSet = new Set(used.map((u) => `${u.headId}|${u.from}`));
    const mappedBy = new Map(mapped.map((m) => [m.headId, Number(m.n)]));
    const day = await this.today(orgId);
    return heads.map((h) => {
      const own = rates
        .filter((r) => r.headId === h.id)
        .map((r) => ({
          id: r.id,
          rate: r.rate,
          effectiveFrom: String(r.effectiveFrom),
        }));
      const now = rateOn(own, day);
      return {
        id: h.id,
        name: h.name,
        unit: h.unit,
        active: h.active,
        deleted: Boolean(h.deletedAt),
        currentRate: now ? Number(now.rate) : null,
        currentFrom: now?.effectiveFrom ?? null,
        rates: own.map((r) => ({
          id: r.id,
          rate: Number(r.rate),
          effectiveFrom: r.effectiveFrom,
          usedByLines: usedSet.has(`${h.id}|${r.effectiveFrom}`),
        })),
        mappings: mappedBy.get(h.id) ?? 0,
      };
    });
  }

  /** Create a head, optionally with its first rate (effective from today unless given). */
  async createHead(
    orgId: string,
    actorId: string | null,
    body: {
      name?: unknown;
      unit?: unknown;
      rate?: unknown;
      effectiveFrom?: unknown;
    },
  ): Promise<CostHeadView> {
    await this.assertEnabled(orgId);
    const name = cleanText(body.name, 120);
    const unit = cleanText(body.unit, 32);
    if (!name) throw new BadRequestException('Give the cost head a name.');
    if (!unit)
      throw new BadRequestException(
        'Say what the cost head is counted in (for example hour, kg, piece).',
      );
    await this.assertNameFree(orgId, name);
    const rate =
      body.rate === undefined || body.rate === null || body.rate === ''
        ? null
        : parseRate(body.rate);
    if (
      body.rate !== undefined &&
      body.rate !== null &&
      body.rate !== '' &&
      rate === null
    ) {
      throw new BadRequestException('The rate must be a number, 0 or more.');
    }
    const from = await this.effectiveDate(orgId, body.effectiveFrom);
    const [head] = await this.db.db
      .insert(opsCostHeads)
      .values({ organizationId: orgId, name, unit, createdBy: actorId })
      .returning();
    if (rate !== null) {
      await this.db.db.insert(opsCostRates).values({
        organizationId: orgId,
        headId: head.id,
        rate: rate.toFixed(4),
        effectiveFrom: from,
        createdBy: actorId,
      });
    }
    return this.headView(orgId, head.id);
  }

  /** Rename, change the unit (only while nothing uses the head) or switch it on / off. */
  async updateHead(
    orgId: string,
    headId: string,
    body: { name?: unknown; unit?: unknown; active?: unknown },
  ): Promise<CostHeadView> {
    await this.assertEnabled(orgId);
    const head = await this.loadHead(orgId, headId);
    const patch: Partial<typeof opsCostHeads.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.name !== undefined) {
      const name = cleanText(body.name, 120);
      if (!name) throw new BadRequestException('Give the cost head a name.');
      if (name.toLowerCase() !== head.name.toLowerCase())
        await this.assertNameFree(orgId, name, head.id);
      patch.name = name;
    }
    if (body.unit !== undefined) {
      const unit = cleanText(body.unit, 32);
      if (!unit)
        throw new BadRequestException('Say what the cost head is counted in.');
      if (unit.toLowerCase() !== head.unit.toLowerCase()) {
        const inUse = await this.inUse(head.id);
        if (inUse) {
          throw new BadRequestException(
            `"${head.name}" is already used by form answers or booked costs, so its unit can't change. Make a new cost head instead.`,
          );
        }
      }
      patch.unit = unit;
    }
    if (body.active !== undefined) {
      if (typeof body.active !== 'boolean')
        throw new BadRequestException('active must be true or false.');
      patch.active = body.active;
    }
    await this.db.db
      .update(opsCostHeads)
      .set(patch)
      .where(eq(opsCostHeads.id, head.id));
    return this.headView(orgId, head.id);
  }

  /**
   * Add a rate from a date. The same date again replaces it — unless booked costs
   * already use that rate, in which case the owner must pick a new date.
   */
  async setRate(
    orgId: string,
    actorId: string | null,
    headId: string,
    body: { rate?: unknown; effectiveFrom?: unknown },
  ): Promise<CostHeadView> {
    await this.assertEnabled(orgId);
    const head = await this.loadHead(orgId, headId);
    const rate = parseRate(body.rate);
    if (rate === null)
      throw new BadRequestException('The rate must be a number, 0 or more.');
    const from = await this.effectiveDate(orgId, body.effectiveFrom);
    const [existing] = await this.db.db
      .select()
      .from(opsCostRates)
      .where(
        and(
          eq(opsCostRates.headId, head.id),
          eq(opsCostRates.effectiveFrom, from),
        ),
      )
      .limit(1);
    if (existing) {
      if (await this.rateUsed(head.id, from)) {
        throw new BadRequestException(
          `The rate from ${from} is already used by booked costs. Add the new rate from another date so those costs stay as they were.`,
        );
      }
      await this.db.db
        .update(opsCostRates)
        .set({
          rate: rate.toFixed(4),
          createdBy: actorId,
          createdAt: new Date(),
        })
        .where(eq(opsCostRates.id, existing.id));
    } else {
      await this.db.db.insert(opsCostRates).values({
        organizationId: orgId,
        headId: head.id,
        rate: rate.toFixed(4),
        effectiveFrom: from,
        createdBy: actorId,
      });
    }
    return this.headView(orgId, head.id);
  }

  /** Remove a mistyped rate — only one no booked cost uses. */
  async deleteRate(
    orgId: string,
    headId: string,
    rateId: string,
  ): Promise<CostHeadView> {
    await this.assertEnabled(orgId);
    const head = await this.loadHead(orgId, headId);
    const [row] = await this.db.db
      .select()
      .from(opsCostRates)
      .where(and(eq(opsCostRates.id, rateId), eq(opsCostRates.headId, head.id)))
      .limit(1);
    if (!row) throw new NotFoundException('That rate was not found.');
    if (await this.rateUsed(head.id, String(row.effectiveFrom))) {
      throw new BadRequestException(
        `The rate from ${row.effectiveFrom} is already used by booked costs, so it can't be removed.`,
      );
    }
    await this.db.db.delete(opsCostRates).where(eq(opsCostRates.id, row.id));
    return this.headView(orgId, head.id);
  }

  /** Soft delete: booked costs keep it; no new costs are booked against it. */
  async deleteHead(orgId: string, headId: string): Promise<{ ok: true }> {
    await this.assertEnabled(orgId);
    const head = await this.loadHead(orgId, headId);
    await this.db.db
      .update(opsCostHeads)
      .set({ deletedAt: new Date(), active: false, updatedAt: new Date() })
      .where(eq(opsCostHeads.id, head.id));
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Item reference (B2): which answer on a form names the item a slip is about
  // ---------------------------------------------------------------------------

  /**
   * `field`: the answer is the item number (a register form). `lookup`: the chosen
   * register slip is the item — costing follows it to that form's own reference
   * (or the chain's item number field). A lookup inside a repeat group makes one
   * slip cover several items. null removes it.
   */
  async setItemReference(
    orgId: string,
    formId: string,
    ref: { mode?: unknown; fieldKey?: unknown } | null,
  ) {
    await this.assertEnabled(orgId);
    const form = await this.loadForm(orgId, formId);
    const settings = { ...((form.settings as Record<string, unknown>) ?? {}) };
    if (ref === null) {
      delete settings.costItemRef;
    } else {
      const mode =
        ref.mode === 'lookup'
          ? 'lookup'
          : ref.mode === 'field'
            ? 'field'
            : null;
      const key = cleanText(ref.fieldKey, 120);
      if (!mode)
        throw new BadRequestException('mode must be "field" or "lookup".');
      if (!key)
        throw new BadRequestException('Pick the question that names the item.');
      const hit = findField(form.fields, key);
      if (!hit)
        throw new BadRequestException(
          `"${key}" is not a question on "${form.name}".`,
        );
      if (
        mode === 'lookup' &&
        (hit.field.type !== 'lookup' || !hit.field.referenceFormId)
      ) {
        throw new BadRequestException(
          `"${hit.field.label}" is not a lookup to another form. Use mode "field" for an answer that is the item number itself.`,
        );
      }
      if (
        mode === 'field' &&
        ['file', 'heading', 'description', 'divider'].includes(hit.field.type)
      ) {
        throw new BadRequestException(
          `"${hit.field.label}" can't name an item.`,
        );
      }
      settings.costItemRef = { mode, fieldKey: key };
    }
    await this.db.db
      .update(opsForms)
      .set({ settings: settings, updatedAt: new Date() })
      .where(eq(opsForms.id, form.id));
    return { formId: form.id, costItemRef: settings.costItemRef ?? null };
  }

  // ---------------------------------------------------------------------------
  // Mappings (B2): form answer → cost head
  // ---------------------------------------------------------------------------

  async listMappings(orgId: string, formId?: string) {
    await this.assertEnabled(orgId);
    const rows = await this.db.db
      .select({
        id: opsCostMappings.id,
        formId: opsCostMappings.formId,
        formName: opsForms.name,
        headId: opsCostMappings.headId,
        headName: opsCostHeads.name,
        headUnit: opsCostHeads.unit,
        headDeleted: sql<boolean>`${opsCostHeads.deletedAt} IS NOT NULL`,
        quantityMode: opsCostMappings.quantityMode,
        fieldKey: opsCostMappings.fieldKey,
        endFieldKey: opsCostMappings.endFieldKey,
        conditionFieldKey: opsCostMappings.conditionFieldKey,
        conditionEquals: opsCostMappings.conditionEquals,
        maxDurationHours: opsCostMappings.maxDurationHours,
        active: opsCostMappings.active,
        fields: opsForms.fields,
      })
      .from(opsCostMappings)
      .innerJoin(opsForms, eq(opsForms.id, opsCostMappings.formId))
      .innerJoin(opsCostHeads, eq(opsCostHeads.id, opsCostMappings.headId))
      .where(
        and(
          eq(opsCostMappings.organizationId, orgId),
          formId ? eq(opsCostMappings.formId, formId) : sql`true`,
        ),
      )
      .orderBy(asc(opsForms.name), asc(opsCostHeads.name));
    // Friendly labels next to keys, so nobody reads raw ids.
    return rows.map(({ fields, ...r }) => {
      const label = (k: string | null) =>
        k ? (findField(fields, k)?.field.label ?? k) : null;
      return {
        ...r,
        maxDurationHours:
          r.maxDurationHours == null ? null : Number(r.maxDurationHours),
        fieldLabel: label(r.fieldKey),
        endFieldLabel: label(r.endFieldKey),
        conditionFieldLabel: label(r.conditionFieldKey),
      };
    });
  }

  /** Create (no id) or change a mapping. Every rule is checked here, with a plain message. */
  async saveMapping(
    orgId: string,
    actorId: string | null,
    body: {
      id?: unknown;
      formId?: unknown;
      headId?: unknown;
      quantityMode?: unknown;
      fieldKey?: unknown;
      endFieldKey?: unknown;
      conditionFieldKey?: unknown;
      conditionEquals?: unknown;
      maxDurationHours?: unknown;
      active?: unknown;
    },
  ) {
    await this.assertEnabled(orgId);
    const existing = body.id
      ? (
          await this.db.db
            .select()
            .from(opsCostMappings)
            .where(
              and(
                eq(
                  opsCostMappings.id,
                  typeof body.id === 'string' ? body.id : '',
                ),
                eq(opsCostMappings.organizationId, orgId),
              ),
            )
            .limit(1)
        )[0]
      : undefined;
    if (body.id && !existing)
      throw new NotFoundException('That mapping was not found.');
    const pick = <T>(v: unknown, old: T): unknown =>
      v === undefined ? old : v;
    const asId = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const formId = asId(pick(body.formId, existing?.formId));
    const headId = asId(pick(body.headId, existing?.headId));
    if (!formId) throw new BadRequestException('Pick the form.');
    if (!headId) throw new BadRequestException('Pick the cost head.');
    const form = await this.loadForm(orgId, formId);
    const head = await this.loadHead(orgId, headId);
    const fields = form.fields;
    const mode = pick(body.quantityMode, existing?.quantityMode ?? 'field');
    if (mode !== 'field' && mode !== 'duration') {
      throw new BadRequestException(
        'quantityMode must be "field" or "duration".',
      );
    }
    const fieldKey = cleanText(pick(body.fieldKey, existing?.fieldKey), 120);
    if (!fieldKey)
      throw new BadRequestException(
        'Pick the question that gives the quantity.',
      );
    const qty = findField(fields, fieldKey);
    if (!qty)
      throw new BadRequestException(
        `"${fieldKey}" is not a question on "${form.name}".`,
      );
    let endFieldKey: string | null = null;
    let maxDuration: number | null = null;
    const catalog = await this.unitCatalog(orgId);
    if (mode === 'duration') {
      endFieldKey = cleanText(
        pick(body.endFieldKey, existing?.endFieldKey),
        120,
      );
      if (!endFieldKey)
        throw new BadRequestException('Pick the question with the end time.');
      const end = findField(fields, endFieldKey);
      if (!end)
        throw new BadRequestException(
          `"${endFieldKey}" is not a question on "${form.name}".`,
        );
      for (const f of [qty.field, end.field]) {
        if (f.type !== 'datetime' && f.type !== 'date') {
          throw new BadRequestException(
            `"${f.label}" is not a date or time question, so no time can be measured from it.`,
          );
        }
      }
      if ((qty.group?.key ?? null) !== (end.group?.key ?? null)) {
        throw new BadRequestException(
          'The start and end times must be in the same part of the form.',
        );
      }
      if (hoursPerUnit(head.unit, catalog) == null) {
        throw new BadRequestException(
          `Time between two answers needs a cost head measured in hours, minutes or days. "${head.name}" is counted in ${head.unit}.`,
        );
      }
      const rawMax = pick(
        body.maxDurationHours,
        existing?.maxDurationHours ?? null,
      );
      if (rawMax !== null && rawMax !== undefined && rawMax !== '') {
        const n = Number(rawMax);
        if (!Number.isFinite(n) || n <= 0 || n >= 1e8) {
          throw new BadRequestException(
            'The longest allowed time must be a number of hours above 0.',
          );
        }
        maxDuration = Math.round(n * 100) / 100;
      }
    } else {
      if (!['number', 'integer', 'formula'].includes(qty.field.type)) {
        throw new BadRequestException(
          `"${qty.field.label}" is not a number question. Pick a number, or use "duration" for the time between two answers.`,
        );
      }
      if (
        body.maxDurationHours !== undefined &&
        body.maxDurationHours !== null &&
        body.maxDurationHours !== ''
      ) {
        throw new BadRequestException(
          'A longest allowed time only applies to "duration".',
        );
      }
      for (const unit of (qty.field.unit ?? '')
        .split(/[,|;]/)
        .map((u) => u.trim())
        .filter(Boolean)) {
        if (!this.unitsConvert(unit, head.unit, catalog)) {
          throw new BadRequestException(
            `"${qty.field.label}" is in ${unit}; "${head.name}" is in ${head.unit} — they can't be converted.`,
          );
        }
      }
    }
    const conditionFieldKey = cleanText(
      pick(body.conditionFieldKey, existing?.conditionFieldKey),
      120,
    );
    const conditionEquals = conditionFieldKey
      ? cleanText(pick(body.conditionEquals, existing?.conditionEquals), 240)
      : null;
    if (conditionFieldKey) {
      const cond = findField(fields, conditionFieldKey);
      if (!cond) {
        throw new BadRequestException(
          `"${conditionFieldKey}" is not a question on "${form.name}".`,
        );
      }
      if (!conditionEquals)
        throw new BadRequestException(
          `Say which answer of "${cond.field.label}" this is for.`,
        );
      const options = cond.field.options ?? [];
      if (
        ['select', 'multiselect'].includes(cond.field.type) &&
        options.length &&
        !options.some(
          (o) => o.trim().toLowerCase() === conditionEquals.toLowerCase(),
        )
      ) {
        throw new BadRequestException(
          `"${conditionEquals}" is not an option of "${cond.field.label}". Options: ${options.join(', ')}.`,
        );
      }
    }
    const active = pick(body.active, existing?.active ?? true);
    if (typeof active !== 'boolean')
      throw new BadRequestException('active must be true or false.');
    const values = {
      organizationId: orgId,
      formId: form.id,
      headId: head.id,
      quantityMode: mode,
      fieldKey,
      endFieldKey,
      conditionFieldKey,
      conditionEquals,
      maxDurationHours: maxDuration == null ? null : maxDuration.toFixed(2),
      active,
      updatedAt: new Date(),
    };
    try {
      if (existing) {
        await this.db.db
          .update(opsCostMappings)
          .set(values)
          .where(eq(opsCostMappings.id, existing.id));
        return (await this.listMappings(orgId, form.id)).find(
          (m) => m.id === existing.id,
        );
      }
      const [row] = await this.db.db
        .insert(opsCostMappings)
        .values({ ...values, createdBy: actorId })
        .returning({ id: opsCostMappings.id });
      return (await this.listMappings(orgId, form.id)).find(
        (m) => m.id === row.id,
      );
    } catch (err: any) {
      const code = err?.code ?? err?.cause?.code;
      const text = `${err?.message ?? ''} ${err?.cause?.message ?? ''}`;
      if (code === '23505' || text.includes('ops_cost_mappings_unique')) {
        throw new BadRequestException(
          'This question is already mapped to this cost head with the same condition.',
        );
      }
      throw err;
    }
  }

  /** Remove a mapping. Booked lines stay (their mapping link is cleared). */
  async deleteMapping(orgId: string, id: string) {
    await this.assertEnabled(orgId);
    const res = await this.db.db
      .delete(opsCostMappings)
      .where(
        and(
          eq(opsCostMappings.id, id),
          eq(opsCostMappings.organizationId, orgId),
        ),
      )
      .returning({ id: opsCostMappings.id });
    if (!res.length) throw new NotFoundException('That mapping was not found.');
    return { ok: true };
  }

  /** The org's units plus the standard ones (read only — never writes ops_units). */
  async unitCatalog(orgId: string): Promise<UnitRow[]> {
    const own = (await this.db.db
      .select()
      .from(opsUnits)
      .where(eq(opsUnits.organizationId, orgId))) as unknown as UnitRow[];
    const have = new Set(own.map((u) => u.code.toLowerCase()));
    const presets = PRESET_UNITS.filter(
      (p) => !have.has(p.code.toLowerCase()),
    ).map((p) => ({ ...p, factor: String(p.factor) }));
    return [...own, ...presets];
  }

  /** Same unit, same time family, or the stock unit-family rule. */
  unitsConvert(from: string, to: string, catalog: UnitRow[]): boolean {
    if (from.trim().toLowerCase() === to.trim().toLowerCase()) return true;
    const a = hoursPerUnit(from, catalog);
    const b = hoursPerUnit(to, catalog);
    if (a != null || b != null) return a != null && b != null;
    try {
      toBaseQty(1, from, to, catalog);
      return true;
    } catch {
      return false;
    }
  }

  private async loadForm(orgId: string, formId: string) {
    const [form] = await this.db.db
      .select()
      .from(opsForms)
      .where(
        and(
          eq(opsForms.id, formId),
          eq(opsForms.organizationId, orgId),
          isNull(opsForms.deletedAt),
        ),
      )
      .limit(1);
    if (!form) throw new NotFoundException('Form not found.');
    return form;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async headView(orgId: string, headId: string): Promise<CostHeadView> {
    const all = await this.listHeads(orgId, { includeDeleted: true });
    const view = all.find((h) => h.id === headId);
    if (!view) throw new NotFoundException('Cost head not found.');
    return view;
  }

  private async loadHead(orgId: string, headId: string) {
    const [head] = await this.db.db
      .select()
      .from(opsCostHeads)
      .where(
        and(
          eq(opsCostHeads.id, headId),
          eq(opsCostHeads.organizationId, orgId),
          isNull(opsCostHeads.deletedAt),
        ),
      )
      .limit(1);
    if (!head) throw new NotFoundException('Cost head not found.');
    return head;
  }

  private async assertNameFree(orgId: string, name: string, exceptId?: string) {
    const [clash] = await this.db.db
      .select({ id: opsCostHeads.id })
      .from(opsCostHeads)
      .where(
        and(
          eq(opsCostHeads.organizationId, orgId),
          isNull(opsCostHeads.deletedAt),
          sql`lower(${opsCostHeads.name}) = ${name.toLowerCase()}`,
          exceptId ? sql`${opsCostHeads.id} <> ${exceptId}` : sql`true`,
        ),
      )
      .limit(1);
    if (clash)
      throw new BadRequestException(
        `A cost head called "${name}" already exists.`,
      );
  }

  private async effectiveDate(orgId: string, raw: unknown): Promise<string> {
    if (raw === undefined || raw === null || raw === '')
      return this.today(orgId);
    const d = parseDateKey(raw);
    if (!d) throw new BadRequestException('Give the date as YYYY-MM-DD.');
    return d;
  }

  private async rateUsed(headId: string, from: string): Promise<boolean> {
    const [row] = await this.db.db
      .select({ id: opsCostLines.id })
      .from(opsCostLines)
      .where(
        and(
          eq(opsCostLines.headId, headId),
          eq(opsCostLines.rateEffectiveFrom, from),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async inUse(headId: string): Promise<boolean> {
    const [m] = await this.db.db
      .select({ id: opsCostMappings.id })
      .from(opsCostMappings)
      .where(eq(opsCostMappings.headId, headId))
      .limit(1);
    if (m) return true;
    const [l] = await this.db.db
      .select({ id: opsCostLines.id })
      .from(opsCostLines)
      .where(eq(opsCostLines.headId, headId))
      .limit(1);
    return Boolean(l);
  }
}
