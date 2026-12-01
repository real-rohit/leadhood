import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { organizations } from '../../../core/database/schema/index.js';
import type {
  SaleFormMapping,
  SaleItem,
  SaleRow,
} from '../../../core/database/schema/sales.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { OpsFormsService } from '../../operations/forms/forms.service.js';
import {
  SALE_RECORDED_EVENT,
  itemsValue,
  num,
  round2,
  type SaleRecordedEvent,
  type SalesListFilters,
  type SalesViewer,
} from '../contracts.js';
import { isUuid, rowsOf, withOrg } from '../sales-db.util.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import { SalesService, saleJson } from '../sales.service.js';
import {
  SALES_VALUE_SETTINGS_KEY,
  resolveSalesValueSettings,
  settingsPatchError,
  type SaleValueMetadata,
  type SalesValueSettings,
} from './contracts.js';
import {
  completeItem,
  estimateSale,
  normalizeUnit,
  priceAtDate,
  type EstimateOutcome,
  type PriceChange,
  type PriceFound,
} from './value-estimate.util.js';
import type { ParsedAmount } from './value-parse.util.js';

const ADMIN = ['owner', 'admin', 'super_admin'];
const LIVE_PI = sql`('cancelled', 'revised', 'draft')`;

export type SalesValuePatch = Partial<SalesValueSettings> & {
  /** Currencies whose exchange rate is removed (fxRates add / update by currency). */
  fxRatesRemove?: string[];
};

export interface GivenBy {
  userId: string | null;
  name: string | null;
  phone: string | null;
  via: NonNullable<SaleValueMetadata['valueGivenBy']>['via'];
  text?: string | null;
}

/** Escape a text for a Postgres regular expression. */
function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Sale values (package S3, on top of S1's ledger):
 * - estimates for sales with no value (quantity × the product or last proforma price at the sale
 *   date), marked `estimated` with the basis in plain words; never when the price is on request or
 *   the quantity unknown (stays `missing`, with the reason);
 * - a person's value always wins and locks the value against re-syncs and estimates;
 * - the confirm list, settings, and the "add rate and amount questions" helper for sale forms.
 * Off by default (`settings.salesValue`); with it off the ledger is S1's.
 */
@Injectable()
export class SalesValueService {
  private readonly logger = new Logger(SalesValueService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly settings: SalesSettingsService,
    private readonly opsForms: OpsFormsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ───────────────────────────── Settings ─────────────────────────────

  async getSettings(organizationId: string) {
    return {
      ...(await this.settings.valueSettings(organizationId)),
      moduleOn: await this.settings.moduleOn(organizationId),
      defaultCurrency: (await this.settings.get(organizationId))
        .defaultCurrency,
    };
  }

  async updateSettings(
    organizationId: string,
    role: string,
    patch: SalesValuePatch,
  ) {
    if (!ADMIN.includes(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change sales settings',
      );
    const given = definedOnly(patch);
    const { fxRatesRemove, ...rest } = given;
    if (!Object.keys(rest).length && !fxRatesRemove?.length)
      throw new BadRequestException('Send at least one setting');
    const err = settingsPatchError(rest);
    if (err) throw new BadRequestException(err);
    const current = await this.settings.valueSettings(organizationId);
    // Exchange rates add / update by currency; removal only by name.
    const rates = { ...current.fxRates, ...(rest.fxRates ?? {}) };
    for (const c of fxRatesRemove ?? []) delete rates[String(c).toUpperCase()];
    const next = resolveSalesValueSettings({
      ...current,
      ...rest,
      fxRates: rates,
    });
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), ${`{${SALES_VALUE_SETTINGS_KEY}}`}::text[], ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.getSettings(organizationId);
  }

  // ───────────────────────────── Estimates ─────────────────────────────

  /**
   * After any sale write: a sale with no value gets an estimate (setting on), and a new group entry
   * gets its one question (SalesValueAskService listens to the same event).
   */
  @OnEvent(SALE_RECORDED_EVENT, { async: true })
  async onSaleRecorded(e: SaleRecordedEvent) {
    try {
      if (!e?.organizationId || !isUuid(e.saleId)) return;
      if (!(await this.settings.moduleOn(e.organizationId))) return;
      const vs = await this.settings.valueSettings(e.organizationId);
      if (!vs.estimateMissing) return;
      const sale = await this.sales.getRaw(e.organizationId, e.saleId);
      if (
        !sale ||
        sale.status === 'cancelled' ||
        sale.valueStanding !== 'missing'
      )
        return;
      await this.estimate(e.organizationId, sale);
    } catch (err) {
      this.logger.warn(
        `sale estimate failed (${e?.saleId}): ${String((err as Error)?.message || err)}`,
      );
    }
  }

  private locked(sale: SaleRow): Set<string> {
    return new Set(
      ((sale.metadata?.lockedFields as string[]) ?? []).filter(Boolean),
    );
  }

  /** Work out (and unless dryRun, save) the estimate of one sale. */
  async estimate(
    organizationId: string,
    sale: SaleRow,
    opts: { dryRun?: boolean } = {},
  ): Promise<EstimateOutcome | { standing: 'exact' | 'locked' }> {
    if (sale.valueStanding === 'exact') return { standing: 'exact' };
    if (this.locked(sale).has('value')) return { standing: 'locked' };
    const items = (sale.items ?? []).map(completeItem);
    const prices: Array<PriceFound | null> = [];
    for (const it of items)
      prices.push(await this.priceFor(organizationId, sale, it));
    const out = estimateSale(items, prices);
    if (opts.dryRun) return out;
    if (out.standing === 'estimated') {
      const changed = await withOrg(this.db, organizationId, async (tx) =>
        rowsOf(
          await tx.execute(sql`
            update sales set value = ${out.value.toFixed(2)}, value_standing = 'estimated', currency = ${out.currency},
              metadata = metadata || ${JSON.stringify({
                valueBasis: {
                  text: out.basis,
                  lines: out.lines,
                  estimatedAt: new Date().toISOString(),
                },
                valueMissingReason: null,
              })}::jsonb,
              updated_at = now()
            where id = ${sale.id} and organization_id = ${organizationId} and value_standing <> 'exact'
              and not (coalesce(metadata->'lockedFields', '[]'::jsonb) ? 'value')
            returning id`),
        ),
      );
      if (changed.length)
        this.sales.emitRecorded({
          organizationId,
          saleId: sale.id,
          leadId: sale.leadId,
          change: 'updated',
        });
    } else if ((sale.metadata?.valueMissingReason ?? null) !== out.reason) {
      await this.sales.patchInternal(organizationId, sale.id, {
        metadata: { valueMissingReason: out.reason },
      });
    }
    return out;
  }

  /** Re-run the estimate of one sale (a person asks for it). */
  async reestimate(v: SalesViewer, saleId: string, dryRun = false) {
    await this.sales.assertOn(v.organizationId);
    const { sale } = await this.sales.detail(v, saleId); // visibility
    const raw = await this.sales.getRaw(v.organizationId, sale.id);
    if (!raw) throw new NotFoundException('Sale not found');
    const outcome = await this.estimate(v.organizationId, raw, { dryRun });
    const after = dryRun
      ? raw
      : await this.sales.getRaw(v.organizationId, sale.id);
    return { outcome, sale: after ? saleJson(after) : null };
  }

  /**
   * The price for one item: the last proforma to this customer naming the same product or lot (on or
   * before the sale date), else the product's price at the sale date. Null when none is found.
   */
  async priceFor(
    organizationId: string,
    sale: SaleRow,
    item: SaleItem,
  ): Promise<PriceFound | null> {
    const fromPi = await this.proformaPrice(organizationId, sale, item);
    if (fromPi) return fromPi;
    const product = await this.findProduct(organizationId, item);
    if (!product) return null;
    const changes = rowsOf<{ at: string; from: unknown; to: unknown }>(
      await this.db.execute(sql`
        select created_at as at, details->'changes'->'basePrice'->>'from' as "from",
          details->'changes'->'basePrice'->>'to' as "to"
        from product_change_log
        where organization_id = ${organizationId} and product_id = ${product.id}
          and details->'changes' ? 'basePrice'
        order by created_at`),
    ).map<PriceChange>((c) => ({
      at: new Date(c.at).toISOString(),
      from: num(c.from),
      to: num(c.to),
    }));
    const rate = priceAtDate(
      num(product.base_price) ?? 0,
      changes,
      sale.saleDate,
    );
    return {
      source: 'product',
      rate,
      currency: product.currency || 'INR',
      unit: product.unit ?? null,
      productName: product.name,
      priceDate: sale.saleDate,
    };
  }

  /** One product for the item: its id, else a unique match on the lot reference, else on the name. */
  private async findProduct(organizationId: string, item: SaleItem) {
    type P = {
      id: string;
      name: string;
      base_price: unknown;
      unit: string | null;
      currency: string;
    };
    // Live products first; a lot that was sold and taken out of the catalogue keeps its last price,
    // so removed products are the second place to look (each place must give exactly one match).
    const pick = async (where: ReturnType<typeof sql>) => {
      for (const removed of [false, true]) {
        const rows = rowsOf<P>(
          await this.db.execute(sql`
            select p.id, p.name, p.base_price, p.unit, p.currency from products p
            where p.organization_id = ${organizationId}
              and ${removed ? sql`p.deleted_at is not null` : sql`p.deleted_at is null`} and ${where}
            limit 2`),
        );
        if (rows.length === 1) return rows[0];
        if (rows.length > 1) return null;
      }
      return null;
    };
    if (isUuid(item.productId)) {
      const p = await pick(sql`p.id = ${item.productId}`);
      if (p) return p;
    }
    const lot = item.lotRef?.trim();
    if (lot) {
      const byMeta =
        await pick(sql`exists (select 1 from jsonb_each_text(p.metadata) kv
        where lower(trim(kv.value)) = lower(${lot}))`);
      if (byMeta) return byMeta;
      const word = `(^|[^0-9a-z])${reEscape(lot.toLowerCase())}([^0-9a-z]|$)`;
      const byName = await pick(sql`lower(p.name) ~ ${word}`);
      if (byName) return byName;
    }
    const name = item.name?.trim();
    if (name) {
      const p = await pick(sql`lower(trim(p.name)) = lower(${name})`);
      if (p) return p;
    }
    return null;
  }

  /** The rate on the newest live proforma of this sale's lead (or the same phone) for this item. */
  private async proformaPrice(
    organizationId: string,
    sale: SaleRow,
    item: SaleItem,
  ): Promise<PriceFound | null> {
    if (sale.source === 'proforma') return null;
    const last10 = (sale.customerPhone ?? '').replace(/\D/g, '').slice(-10);
    if (!sale.leadId && last10.length < 10) return null;
    const rows = rowsOf<{
      number: string | null;
      currency: string;
      issue_date: unknown;
      data: any;
    }>(
      await this.db.execute(sql`
        select pi.number, pi.currency, coalesce(pi.issue_date, pi.created_at::date) as issue_date, pi.data
        from proforma_invoices pi
        left join leads l on l.id = pi.lead_id and l.organization_id = pi.organization_id
        where pi.organization_id = ${organizationId} and pi.kind = 'proforma' and pi.status not in ${LIVE_PI}
          and coalesce(pi.issue_date, pi.created_at::date) <= ${sale.saleDate}::date
          and (${sale.leadId ? sql`pi.lead_id = ${sale.leadId}` : sql`false`}
            ${last10.length === 10 ? sql`or right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10) = ${last10}` : sql``})
        order by coalesce(pi.issue_date, pi.created_at::date) desc, pi.created_at desc
        limit 10`),
    );
    const same = (a: unknown, b: unknown) =>
      typeof a === 'string' &&
      typeof b === 'string' &&
      a.trim() &&
      a.trim().toLowerCase() === b.trim().toLowerCase();
    for (const p of rows) {
      const lines: any[] = Array.isArray(p.data?.items)
        ? p.data.items
        : Array.isArray(p.data?.lines)
          ? p.data.lines
          : [];
      const line = lines.find(
        (l) =>
          (isUuid(item.productId) && l?.productId === item.productId) ||
          same(l?.lotRef, item.lotRef) ||
          same(l?.name ?? l?.description, item.name),
      );
      const rate = num(line?.rate ?? line?.price);
      if (line && rate !== null && rate > 0) {
        const d =
          p.issue_date instanceof Date
            ? p.issue_date.toISOString().slice(0, 10)
            : String(p.issue_date).slice(0, 10);
        return {
          source: 'proforma',
          rate,
          currency: p.currency || 'INR',
          unit: typeof line.unit === 'string' ? line.unit : null,
          proformaNumber: p.number,
          priceDate: d,
        };
      }
    }
    return null;
  }

  // ───────────────────────────── A person's value ─────────────────────────────

  /**
   * Confirm a sale's value in one tap: no value = the estimate as it is; a value = that value. Either
   * way the value becomes exact and locked (S1's edit lock), with who confirmed it.
   */
  async confirm(
    v: SalesViewer,
    saleId: string,
    input: { value?: number | null; currency?: string },
    via: GivenBy['via'] = 'web',
  ) {
    await this.sales.assertOn(v.organizationId);
    const { sale } = await this.sales.detail(v, saleId);
    let value = input.value ?? undefined;
    const confirmedEstimate = value === undefined;
    if (value === undefined) {
      if (sale.valueStanding !== 'estimated' || !(sale.value && sale.value > 0))
        throw new BadRequestException('Enter the sale value to confirm it');
      value = sale.value;
    }
    if (!(Number(value) > 0))
      throw new BadRequestException('The sale value must be more than 0');
    if (input.currency !== undefined && !/^[A-Z]{3}$/.test(input.currency))
      throw new BadRequestException(
        'Currency must be a three-letter code such as INR',
      );
    const updated = await this.sales.updateSale(v, sale.id, {
      value: round2(Number(value)),
      ...(input.currency ? { currency: input.currency } : {}),
    });
    const given: SaleValueMetadata['valueGivenBy'] = {
      userId: v.userId,
      name: null,
      phone: null,
      via,
      at: new Date().toISOString(),
      confirmedEstimate,
    };
    await this.sales.patchInternal(v.organizationId, sale.id, {
      metadata: { valueGivenBy: given, valueMissingReason: null },
    });
    return { ...updated, valueGivenBy: given };
  }

  /**
   * A value given in a WhatsApp group (or by another internal path) for one sale: a rate fills the
   * item's rate (total = quantity × rate when the quantity is known), an amount is the total. Locks
   * what it sets; records who gave it. Returns what was saved.
   */
  async recordGiven(
    organizationId: string,
    saleId: string,
    parsed: ParsedAmount,
    by: GivenBy,
  ): Promise<{
    value: number | null;
    rate: number | null;
    quantity: number | null;
    unit: string | null;
    currency: string;
  } | null> {
    const sale = await this.sales.getRaw(organizationId, saleId);
    if (!sale || sale.status === 'cancelled') return null;
    const items = (sale.items ?? []).map((i) => ({ ...i }));
    let value: number | null;
    if (parsed.kind === 'amount') {
      value = round2(parsed.value);
      if (items.length === 1)
        items[0] = completeItem({ ...items[0], amount: value, rate: null });
    } else {
      if (items.length > 1) return null; // one rate for several items cannot be placed
      const base = items[0] ?? {};
      items[0] = completeItem({ ...base, rate: parsed.value, amount: null });
      value = itemsValue(items);
    }
    const currency = parsed.currency ?? sale.currency;
    const locked = this.locked(sale);
    locked.add('items');
    if (value !== null) locked.add('value');
    if (parsed.currency) locked.add('currency');
    const given: SaleValueMetadata['valueGivenBy'] = {
      userId: by.userId,
      name: by.name,
      phone: by.phone,
      via: by.via,
      at: new Date().toISOString(),
      text: by.text ? by.text.slice(0, 200) : null,
    };
    await withOrg(this.db, organizationId, (tx) =>
      tx.execute(sql`
        update sales set
          value = ${value === null ? sale.value : value.toFixed(2)},
          value_standing = ${value === null ? sale.valueStanding : 'exact'},
          currency = ${currency},
          items = ${JSON.stringify(items)}::jsonb,
          metadata = metadata || ${JSON.stringify({
            lockedFields: [...locked],
            valueGivenBy: given,
            valueMissingReason: value === null ? 'no_quantity' : null,
          })}::jsonb,
          updated_by = coalesce(${by.userId}::uuid, updated_by),
          updated_at = now()
        where id = ${sale.id} and organization_id = ${organizationId}`),
    );
    this.sales.emitRecorded({
      organizationId,
      saleId: sale.id,
      leadId: sale.leadId,
      change: 'updated',
    });
    const it = items[0];
    return {
      value,
      rate: num(it?.rate),
      quantity: num(it?.quantity),
      unit: normalizeUnit(it?.unit) ?? it?.unit ?? null,
      currency,
    };
  }

  // ───────────────────────────── Confirm list ─────────────────────────────

  /** Sales whose value is estimated or missing (or one of them), with the totals of that list. */
  toConfirm(v: SalesViewer, f: SalesListFilters = {}) {
    const standing =
      f.valueStanding === 'estimated' || f.valueStanding === 'missing'
        ? f.valueStanding
        : 'to_confirm';
    return this.sales.list(v, { ...f, valueStanding: standing });
  }

  // ───────────────────────────── Form helper ─────────────────────────────

  /**
   * What "add rate and amount questions" would add to a sale form: a rate per unit and an amount,
   * each worked out from the other two when left empty (amount = quantity × rate), and the sale
   * mapping pointing at them with the org's currency.
   */
  async amountQuestionsPlan(v: SalesViewer, formId: string) {
    if (!ADMIN.includes(v.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change sale forms',
      );
    await this.sales.assertOn(v.organizationId);
    if (!isUuid(formId)) throw new NotFoundException('Form not found');
    const map = await this.sales.getFormMapping(v.organizationId, formId);
    if (!map?.recordsSale)
      throw new BadRequestException('Mark the form as "records a sale" first');
    const form = await this.opsForms.getForm(v.organizationId, formId);
    const fields = form.fields ?? [];
    const mapping = (map.mapping ?? {}) as SaleFormMapping;
    const { defaultCurrency } = await this.settings.get(v.organizationId);
    const currency = mapping.fixedCurrency || defaultCurrency;
    const topKeys = new Set(fields.map((f) => f.key));
    const allKeys = new Set<string>();
    const walk = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (f.key) allKeys.add(f.key);
        if (f.fields?.length) walk(f.fields);
      }
    };
    walk(fields);
    const qField = mapping.quantity
      ? fields.find((f) => f.key === mapping.quantity)
      : undefined;
    const qTop =
      !!qField &&
      topKeys.has(qField.key) &&
      (qField.type === 'number' || qField.type === 'integer');
    // One unit only: a quantity question with a unit picker (sqft, slab, ton) gets "Rate per unit".
    const unit =
      mapping.fixedUnit?.trim() ||
      (qField?.unit && !qField.unit.includes(',') ? qField.unit.trim() : '') ||
      null;
    const freeKey = (base: string) => {
      let k = base;
      for (let i = 2; allKeys.has(k); i++) k = `${base}_${i}`;
      allKeys.add(k);
      return k;
    };
    const hasRate = !!mapping.rate && allKeys.has(mapping.rate);
    const hasAmount = !!mapping.amount && allKeys.has(mapping.amount);
    const rateKey = hasRate ? mapping.rate! : freeKey('sale_rate');
    const amountKey = hasAmount ? mapping.amount! : freeKey('sale_amount');
    const add: OpsFieldDefinition[] = [];
    if (!hasRate)
      add.push({
        key: rateKey,
        label: unit ? `Rate per ${unit} (${currency})` : `Rate (${currency})`,
        type: 'number',
        required: false,
        min: 0,
        helpText: qTop
          ? 'Price per unit of the quantity. Leave empty when you fill the amount.'
          : 'Price per unit of the quantity.',
        ...(qTop
          ? { emptyFormula: `ROUND({${amountKey}} / {${qField.key}}, 2)` }
          : {}),
      });
    if (!hasAmount)
      add.push({
        key: amountKey,
        label: `Amount (${currency})`,
        type: 'number',
        required: false,
        min: 0,
        helpText: qTop
          ? 'Total of this sale. Leave empty: it is worked out as quantity × rate.'
          : 'Total of this sale.',
        ...(qTop
          ? { emptyFormula: `ROUND({${qField.key}} * {${rateKey}}, 2)` }
          : {}),
      });
    const mappingAfter: SaleFormMapping = {
      ...mapping,
      rate: rateKey,
      amount: amountKey,
      fixedCurrency: currency,
    };
    return {
      formId,
      formName: form.name,
      quantityKey: qField?.key ?? null,
      unit,
      currency,
      add,
      insertAfter: qTop ? qField.key : null,
      mappingBefore: mapping,
      mappingAfter,
      nothingToAdd: !add.length && mapping.fixedCurrency === currency,
    };
  }

  /** Apply the plan: the questions go on the form (after the quantity question) and into its mapping. */
  async addAmountQuestions(v: SalesViewer, formId: string) {
    const plan = await this.amountQuestionsPlan(v, formId);
    if (plan.add.length) {
      const form = await this.opsForms.getForm(v.organizationId, formId);
      const fields = [...(form.fields ?? [])];
      const at = plan.insertAfter
        ? fields.findIndex((f) => f.key === plan.insertAfter)
        : -1;
      if (at >= 0) fields.splice(at + 1, 0, ...plan.add);
      else fields.push(...plan.add);
      await this.opsForms.updateForm(v.organizationId, v.userId, formId, {
        fields,
      });
    }
    const saved = await this.sales.saveFormMapping(v, formId, {
      mapping: plan.mappingAfter as Record<string, unknown>,
    });
    return { ...plan, applied: true, mapping: saved.mapping };
  }
}
