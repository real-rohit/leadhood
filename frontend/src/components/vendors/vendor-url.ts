/** Vendors page filters <-> URL query (?tab=&q=&product=…), so a view can be shared or reloaded. */
import type {
  VendorKind,
  VendorListFilters,
  VendorListSort,
  VendorOfferingStatus,
  VendorProfileSource,
  VendorVerdict,
} from '@/services/vendors.service';

export type VendorPageTab = 'all' | 'review' | 'suggested_remove' | 'campaigns';

export interface VendorPageState {
  tab: VendorPageTab;
  search: string;
  product: string | null;
  category: string | null;
  city: string | null;
  kind: VendorKind | null;
  offeringStatus: VendorOfferingStatus | null;
  verdict: VendorVerdict | null;
  source: VendorProfileSource | null;
  /** true = with photos, false = no photos yet, null = all. */
  hasPhotos: boolean | null;
  hasCatalogue: boolean | null;
  noChat: boolean;
  sort: VendorListSort;
}

export const EMPTY_VENDOR_STATE: VendorPageState = {
  tab: 'all',
  search: '',
  product: null,
  category: null,
  city: null,
  kind: null,
  offeringStatus: null,
  verdict: null,
  source: null,
  hasPhotos: null,
  hasCatalogue: null,
  noChat: false,
  sort: 'last_contact',
};

const TABS: VendorPageTab[] = ['all', 'review', 'suggested_remove', 'campaigns'];
const SORTS: VendorListSort[] = ['last_contact', 'products', 'rate_date', 'name', 'best_match'];
const KINDS: VendorKind[] = ['goods', 'service', 'other'];
const OFFERING: VendorOfferingStatus[] = ['ai_draft', 'confirmed', 'rejected'];
const VERDICTS: VendorVerdict[] = ['goods_vendor', 'service_vendor', 'buyer', 'auto_reply', 'spam', 'peer_business', 'unclear'];
const SOURCES: VendorProfileSource[] = ['chat', 'label', 'customer_type', 'group', 'capture', 'import', 'manual'];

function pick<T extends string>(v: string | null, list: readonly T[]): T | null {
  return v && (list as readonly string[]).includes(v) ? (v as T) : null;
}

export function stateFromQuery(q: URLSearchParams): VendorPageState {
  const hc = q.get('hasCatalogue');
  const hp = q.get('hasPhotos');
  return {
    tab: pick(q.get('tab'), TABS) ?? 'all',
    search: q.get('q') ?? '',
    product: q.get('product') || null,
    category: q.get('category') || null,
    city: q.get('city') || null,
    kind: pick(q.get('kind'), KINDS),
    offeringStatus: pick(q.get('offeringStatus'), OFFERING),
    verdict: pick(q.get('verdict'), VERDICTS),
    source: pick(q.get('source'), SOURCES),
    hasPhotos: hp === 'true' ? true : hp === 'false' ? false : null,
    hasCatalogue: hc === 'true' ? true : hc === 'false' ? false : null,
    noChat: q.get('noChat') === 'true',
    sort: pick(q.get('sort'), SORTS) ?? 'last_contact',
  };
}

export function queryFromState(s: VendorPageState): string {
  const q = new URLSearchParams();
  if (s.tab !== 'all') q.set('tab', s.tab);
  if (s.search.trim()) q.set('q', s.search.trim());
  if (s.product) q.set('product', s.product);
  if (s.category) q.set('category', s.category);
  if (s.city) q.set('city', s.city);
  if (s.kind) q.set('kind', s.kind);
  if (s.offeringStatus) q.set('offeringStatus', s.offeringStatus);
  if (s.verdict) q.set('verdict', s.verdict);
  if (s.source) q.set('source', s.source);
  if (s.hasPhotos !== null) q.set('hasPhotos', String(s.hasPhotos));
  if (s.hasCatalogue !== null) q.set('hasCatalogue', String(s.hasCatalogue));
  if (s.noChat) q.set('noChat', 'true');
  if (s.sort !== 'last_contact') q.set('sort', s.sort);
  return q.toString();
}

/** API filters for the list / export (search is the debounced value). */
export function listFilters(s: VendorPageState, search: string): VendorListFilters {
  const listTab = s.tab === 'campaigns' ? 'all' : s.tab;
  return {
    tab: listTab,
    search: search.trim() || undefined,
    product: s.product || undefined,
    category: s.category || undefined,
    city: s.city || undefined,
    kind: s.kind || undefined,
    offeringStatus: s.offeringStatus || undefined,
    verdict: s.verdict || undefined,
    source: s.source || undefined,
    hasPhotos: s.hasPhotos ?? undefined,
    hasCatalogue: s.hasCatalogue ?? undefined,
    noChat: s.noChat || undefined,
    // best_match only means something with a product; the server falls back too.
    sort: s.sort === 'best_match' && !s.product ? 'last_contact' : s.sort,
  };
}

export function activeFilterCount(s: VendorPageState): number {
  return [
    s.product,
    s.category,
    s.city,
    s.kind,
    s.offeringStatus,
    s.verdict,
    s.source,
    s.hasPhotos !== null ? true : null,
    s.hasCatalogue !== null ? true : null,
    s.noChat || null,
  ].filter(Boolean).length;
}
