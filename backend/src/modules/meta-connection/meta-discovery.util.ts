/**
 * Pure parsing for the "Connect Meta" wizard: turns Graph API answers (debug_token, /me/accounts,
 * ad accounts, WhatsApp accounts, catalogs, datasets) into one list of assets the owner can tick.
 * No network and no database here, so it is unit-tested with plain objects.
 */

export interface DiscoveredPage {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** Page token; stays on the server. */
  token: string;
  instagram: { id: string; name: string } | null;
}

export interface DiscoveredAdAccount {
  /** Always with the act_ prefix. */
  id: string;
  name: string;
  currency: string | null;
  /** Meta account_status 1 = active. */
  active: boolean;
  businessId: string | null;
}

export interface DiscoveredWaba {
  id: string;
  name: string;
  businessId: string | null;
  phoneNumbers: Array<{ id: string; displayPhone: string; verifiedName: string | null }>;
}

export interface DiscoveredNamed {
  id: string;
  name: string;
  businessId: string | null;
}

export interface MetaDiscovery {
  businesses: Array<{ id: string; name: string }>;
  pages: DiscoveredPage[];
  adAccounts: DiscoveredAdAccount[];
  wabas: DiscoveredWaba[];
  catalogs: DiscoveredNamed[];
  datasets: DiscoveredNamed[];
}

export interface TokenInfo {
  valid: boolean;
  /** USER or SYSTEM_USER (business-integration token). */
  type: string | null;
  userId: string | null;
  /** null = the token does not expire. */
  expiresAt: Date | null;
  scopes: string[];
  /** Asset ids Meta says each permission was granted for (empty = every asset of that kind). */
  targets: {
    pages: string[];
    adAccounts: string[];
    wabas: string[];
    catalogs: string[];
    businesses: string[];
    instagram: string[];
  };
  error: string | null;
}

const idOf = (v: unknown) => String(v ?? '').trim();
const uniq = (ids: string[]) => [...new Set(ids.filter(Boolean))];
const rows = (res: unknown): any[] => {
  const data = (res as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(data) ? data : [];
};

export function normalizeActId(id: unknown): string {
  const raw = idOf(id).replace(/^act_/, '');
  return raw ? `act_${raw}` : '';
}

/** Which asset list a permission's target_ids belong to. */
function targetKind(scope: string): keyof TokenInfo['targets'] | null {
  if (scope === 'business_management') return 'businesses';
  if (scope.startsWith('instagram_')) return 'instagram';
  if (scope.startsWith('whatsapp_business_')) return 'wabas';
  if (scope === 'catalog_management') return 'catalogs';
  if (scope === 'ads_management' || scope === 'ads_read') return 'adAccounts';
  if (scope.startsWith('pages_') || scope === 'leads_retrieval') return 'pages';
  return null;
}

/** GET /debug_token → validity, expiry, permissions and the asset ids they were granted for. */
export function parseDebugToken(res: unknown, now = new Date()): TokenInfo {
  const d = ((res as { data?: unknown } | null | undefined)?.data ?? {}) as Record<string, any>;
  const targets: TokenInfo['targets'] = {
    pages: [],
    adAccounts: [],
    wabas: [],
    catalogs: [],
    businesses: [],
    instagram: [],
  };
  const scopes = new Set<string>(Array.isArray(d.scopes) ? d.scopes.map(String) : []);
  for (const g of Array.isArray(d.granular_scopes) ? d.granular_scopes : []) {
    const scope = idOf(g?.scope);
    if (!scope) continue;
    scopes.add(scope);
    const kind = targetKind(scope);
    if (!kind || !Array.isArray(g.target_ids)) continue;
    for (const t of g.target_ids) {
      const id = kind === 'adAccounts' ? normalizeActId(t) : idOf(t);
      if (id && !targets[kind].includes(id)) targets[kind].push(id);
    }
  }
  const expiresSec = Number(d.expires_at) || 0;
  const expiresAt = expiresSec > 0 ? new Date(expiresSec * 1000) : null;
  const expired = Boolean(expiresAt && expiresAt.getTime() <= now.getTime());
  const error = idOf(d.error?.message) || (expired ? 'The Meta sign-in has expired' : '') || null;
  return {
    valid: d.is_valid === true && !expired,
    type: idOf(d.type) || null,
    userId: idOf(d.user_id) || null,
    expiresAt,
    scopes: [...scopes].sort(),
    targets,
    error: d.is_valid === true && !expired ? null : error || 'Meta says this sign-in is no longer valid',
  };
}

/** /me/accounts (or single Page objects): only Pages that came with a Page token are usable. */
export function parsePages(list: any[]): DiscoveredPage[] {
  const out = new Map<string, DiscoveredPage>();
  for (const p of list) {
    const id = idOf(p?.id);
    const token = idOf(p?.access_token);
    if (!id || !token || out.has(id)) continue;
    const ig = p.instagram_business_account;
    const igId = idOf(ig?.id);
    out.set(id, {
      id,
      name: idOf(p.name) || id,
      avatarUrl: idOf(p.picture?.data?.url) || null,
      token,
      instagram: igId
        ? { id: igId, name: ig.username ? `@${ig.username}` : idOf(ig.name) || igId }
        : null,
    });
  }
  return [...out.values()];
}

export function parseAdAccounts(list: any[]): DiscoveredAdAccount[] {
  const out = new Map<string, DiscoveredAdAccount>();
  for (const a of list) {
    const id = normalizeActId(a?.account_id || a?.id);
    if (!id || out.has(id)) continue;
    out.set(id, {
      id,
      name: idOf(a.name) || id,
      currency: idOf(a.currency) || null,
      active: a.account_status === undefined || Number(a.account_status) === 1,
      businessId: idOf(a.business?.id) || null,
    });
  }
  return [...out.values()];
}

export function parseWabas(list: any[], businessId: string | null = null): DiscoveredWaba[] {
  const out = new Map<string, DiscoveredWaba>();
  for (const w of list) {
    const id = idOf(w?.id);
    if (!id || out.has(id)) continue;
    out.set(id, {
      id,
      name: idOf(w.name) || id,
      businessId: idOf(w.owner_business_info?.id) || businessId,
      phoneNumbers: rows(w.phone_numbers)
        .map((n) => ({
          id: idOf(n?.id),
          displayPhone: idOf(n?.display_phone_number) || idOf(n?.id),
          verifiedName: idOf(n?.verified_name) || null,
        }))
        .filter((n) => n.id),
    });
  }
  return [...out.values()];
}

export function parseNamed(list: any[], businessId: string | null = null): DiscoveredNamed[] {
  const out = new Map<string, DiscoveredNamed>();
  for (const x of list) {
    const id = idOf(x?.id);
    if (!id || out.has(id)) continue;
    out.set(id, { id, name: idOf(x.name) || id, businessId: idOf(x.business?.id) || businessId });
  }
  return [...out.values()];
}

/** Joins lists from several endpoints; the first copy of an id wins. */
export function mergeById<T extends { id: string }>(...lists: T[][]): T[] {
  const out = new Map<string, T>();
  for (const list of lists) for (const x of list) if (x?.id && !out.has(x.id)) out.set(x.id, x);
  return [...out.values()];
}

/** Ids the token was granted for (debug_token) that no list endpoint returned yet. */
export function missingTargets(targetIds: string[], known: Array<{ id: string }>): string[] {
  const have = new Set(known.map((k) => k.id));
  return uniq(targetIds).filter((id) => !have.has(id));
}

/** What the wizard sends back: the ticks. */
export interface MetaSelectionInput {
  businessId?: string | null;
  pages?: string[];
  /** Instagram account ids (each belongs to a discovered Page). */
  instagram?: string[];
  adAccounts?: string[];
  /** "wabaId:phoneNumberId" pairs are awkward in forms, so numbers are sent as objects. */
  whatsappNumbers?: Array<{ wabaId: string; phoneNumberId: string }>;
  catalogs?: string[];
  datasets?: string[];
}

export interface CleanSelection {
  businessId: string | null;
  pages: DiscoveredPage[];
  /** Pages whose linked Instagram account was ticked. */
  instagram: DiscoveredPage[];
  adAccounts: DiscoveredAdAccount[];
  whatsappNumbers: Array<{
    waba: DiscoveredWaba;
    number: DiscoveredWaba['phoneNumbers'][number];
  }>;
  catalogs: DiscoveredNamed[];
  datasets: DiscoveredNamed[];
}

/**
 * Keeps only ticks that point at something this sign-in really discovered, so a tampered request
 * cannot attach an asset the person has no access to.
 */
export function cleanSelection(discovery: MetaDiscovery, input: MetaSelectionInput): CleanSelection {
  const pick = <T extends { id: string }>(list: T[], ids: unknown, norm = idOf): T[] => {
    const want = new Set((Array.isArray(ids) ? ids : []).map((x) => norm(x)));
    return list.filter((x) => want.has(x.id));
  };
  const numbers: CleanSelection['whatsappNumbers'] = [];
  const seen = new Set<string>();
  for (const sel of Array.isArray(input.whatsappNumbers) ? input.whatsappNumbers : []) {
    const waba = discovery.wabas.find((w) => w.id === idOf(sel?.wabaId));
    const number = waba?.phoneNumbers.find((n) => n.id === idOf(sel?.phoneNumberId));
    if (!waba || !number || seen.has(number.id)) continue;
    seen.add(number.id);
    numbers.push({ waba, number });
  }
  const adAccounts = pick(discovery.adAccounts, input.adAccounts, normalizeActId);
  const businessId =
    discovery.businesses.find((b) => b.id === idOf(input.businessId))?.id ??
    adAccounts.find((a) => a.businessId)?.businessId ??
    numbers.find((n) => n.waba.businessId)?.waba.businessId ??
    discovery.businesses[0]?.id ??
    null;
  return {
    businessId,
    pages: pick(discovery.pages, input.pages),
    instagram: (() => {
      const want = new Set((Array.isArray(input.instagram) ? input.instagram : []).map(idOf));
      return discovery.pages.filter((p) => p.instagram && want.has(p.instagram.id));
    })(),
    adAccounts,
    whatsappNumbers: numbers,
    catalogs: pick(discovery.catalogs, input.catalogs),
    datasets: pick(discovery.datasets, input.datasets),
  };
}

/** Permissions the business sign-in should carry; a missing one is shown as a warning. */
export const META_UNIFIED_SCOPES = [
  'business_management',
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'pages_messaging',
  'pages_manage_ads',
  'pages_manage_posts',
  'pages_manage_engagement',
  'pages_read_user_content',
  'instagram_basic',
  'instagram_manage_messages',
  'instagram_manage_comments',
  'instagram_content_publish',
  'instagram_manage_insights',
  // Product tags on Instagram shop posts.
  'instagram_shopping_tag_products',
  // Page insights (Social Media → Insights).
  'read_insights',
  'leads_retrieval',
  'ads_read',
  'ads_management',
  'catalog_management',
  'whatsapp_business_management',
  'whatsapp_business_messaging',
  'whatsapp_business_manage_events',
] as const;

export function missingScopes(granted: string[]): string[] {
  const have = new Set(granted);
  return META_UNIFIED_SCOPES.filter((s) => !have.has(s));
}

/** connected → expiring (≤ 7 days left) → invalid. */
export function healthStatus(
  info: Pick<TokenInfo, 'valid' | 'expiresAt'>,
  now = new Date(),
): 'connected' | 'expiring' | 'invalid' {
  if (!info.valid) return 'invalid';
  if (info.expiresAt && info.expiresAt.getTime() - now.getTime() <= 7 * 86400000) return 'expiring';
  return 'connected';
}
