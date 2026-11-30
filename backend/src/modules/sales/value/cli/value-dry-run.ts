/**
 * Sale values (S3) backfill DRY RUN, offline: reads a JSON pull made by scripts/sales/value-dry-run.sh
 * (read-only SQL) and prints counts only — how many existing sales would get an estimate, how many stay
 * missing and why. Same rules as SalesValueService.estimate (pure functions from value-estimate.util).
 * Writes nothing anywhere. Usage:
 *   npx tsx src/modules/sales/value/cli/value-dry-run.ts <pull.json> <mappings.json>
 */
import { readFileSync } from 'node:fs';
import type {
  SaleFormMapping,
  SaleItem,
} from '../../../../core/database/schema/sales.js';
import { draftFromFormEntry, num } from '../../contracts.js';
import {
  completeItem,
  estimateSale,
  priceAtDate,
  type PriceFound,
} from '../value-estimate.util.js';

interface Pull {
  entries: Array<{
    id: string;
    formId: string;
    createdAt: string;
    leadId: string | null;
    payload: Record<string, unknown>;
  }>;
  purchases: Array<{
    leadId: string | null;
    value: number;
    currency: string;
    products: Array<Record<string, unknown>>;
    closedAt: string;
  }>;
  products: Array<{
    id: string;
    name: string;
    basePrice: number;
    unit: string | null;
    currency: string;
    deleted?: boolean;
    meta: string[] | null;
  }>;
  changes: Array<{
    productId: string;
    at: string;
    from: string | null;
    to: string | null;
  }> | null;
}

const [pullPath, mapPath] = process.argv.slice(2);
const pull = JSON.parse(readFileSync(pullPath, 'utf8')) as Pull;
const maps = JSON.parse(readFileSync(mapPath, 'utf8')) as Record<
  string,
  { name: string; mapping: SaleFormMapping }
>;
const products = pull.products ?? [];
const changes = pull.changes ?? [];

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unique = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : null);

/** Same order as the service: live products first, then removed (sold) ones; one match per place. */
function findProduct(item: SaleItem) {
  for (const removed of [false, true]) {
    const r = findIn(
      products.filter((p) => !!p.deleted === removed),
      item,
    );
    if (r !== undefined) return r;
  }
  return null;
}

/** A product, null (ambiguous: stop), or undefined (nothing here). */
function findIn(
  products: Pull['products'],
  item: SaleItem,
): Pull['products'][number] | null | undefined {
  const pick = <T>(xs: T[]) =>
    xs.length > 1 ? null : (unique(xs) ?? undefined);
  if (item.productId) {
    const p = products.find((x) => x.id === item.productId);
    if (p) return p;
  }
  const lot = item.lotRef?.trim();
  if (lot) {
    const byMeta = pick(
      products.filter((p) =>
        (p.meta ?? []).some((v) => lower(v) === lower(lot)),
      ),
    );
    if (byMeta !== undefined) return byMeta;
    const re = new RegExp(
      `(^|[^0-9a-z])${esc(lot.toLowerCase())}([^0-9a-z]|$)`,
    );
    const byName = pick(products.filter((p) => re.test(p.name.toLowerCase())));
    if (byName !== undefined) return byName;
  }
  if (item.name) {
    const byName = pick(
      products.filter((p) => lower(p.name) === lower(item.name)),
    );
    if (byName !== undefined) return byName;
  }
  return undefined;
}

function priceFor(item: SaleItem, saleDate: string): PriceFound | null {
  const p = findProduct(item);
  if (!p) return null;
  const ch = changes
    .filter((c) => c.productId === p.id)
    .map((c) => ({
      at: new Date(c.at).toISOString(),
      from: num(c.from),
      to: num(c.to),
    }));
  return {
    source: 'product',
    rate: priceAtDate(Number(p.basePrice) || 0, ch, saleDate),
    currency: p.currency || 'INR',
    unit: p.unit,
    productName: p.name,
    priceDate: saleDate,
  };
}

type Row = {
  source: string;
  exact: boolean;
  standing: string;
  reason?: string;
  value?: number;
};
const rows: Row[] = [];
const leadsWithEntry = new Set<string>();

for (const e of pull.entries ?? []) {
  const m = maps[e.formId];
  if (!m) continue;
  if (e.leadId) leadsWithEntry.add(e.leadId);
  const d = draftFromFormEntry(e.payload, m.mapping, e.createdAt);
  if (d.value && d.value > 0) {
    rows.push({
      source: m.name,
      exact: true,
      standing: 'exact',
      value: d.value,
    });
    continue;
  }
  const items = (d.items ?? []).map(completeItem);
  const out = estimateSale(
    items,
    items.map((it) => priceFor(it, d.saleDate)),
  );
  rows.push(
    out.standing === 'estimated'
      ? {
          source: m.name,
          exact: false,
          standing: 'estimated',
          value: out.value,
        }
      : {
          source: m.name,
          exact: false,
          standing: 'missing',
          reason: out.reason,
        },
  );
}

for (const p of pull.purchases ?? []) {
  // A lead with a sale-form entry: that entry is the sale (S1 backfill rule), the purchase row is not added.
  if (p.leadId && leadsWithEntry.has(p.leadId)) {
    rows.push({
      source: 'Purchase rows',
      exact: false,
      standing: 'covered_by_entry',
    });
    continue;
  }
  if (Number(p.value) > 0) {
    rows.push({
      source: 'Purchase rows',
      exact: true,
      standing: 'exact',
      value: Number(p.value),
    });
    continue;
  }
  const items: SaleItem[] = (p.products ?? []).map((x) => ({
    productId: typeof x.productId === 'string' ? x.productId : null,
    name: typeof x.name === 'string' ? x.name : null,
    quantity: num(x.quantity),
    unit: typeof x.unit === 'string' ? x.unit : null,
  }));
  const date = String(p.closedAt).slice(0, 10);
  const out = estimateSale(
    items,
    items.map((it) => priceFor(it, date)),
  );
  rows.push(
    out.standing === 'estimated'
      ? {
          source: 'Purchase rows',
          exact: false,
          standing: 'estimated',
          value: out.value,
        }
      : {
          source: 'Purchase rows',
          exact: false,
          standing: 'missing',
          reason: out.reason,
        },
  );
}

const by = new Map<string, Record<string, number>>();
for (const r of rows) {
  const k = by.get(r.source) ?? {};
  k.total = (k.total ?? 0) + 1;
  k[r.standing] = (k[r.standing] ?? 0) + 1;
  if (r.reason) k[`missing:${r.reason}`] = (k[`missing:${r.reason}`] ?? 0) + 1;
  if (r.value)
    k[`value:${r.standing}`] =
      Math.round(((k[`value:${r.standing}`] ?? 0) + r.value) * 100) / 100;
  by.set(r.source, k);
}
console.log(JSON.stringify(Object.fromEntries(by), null, 2));
