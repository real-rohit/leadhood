import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

/**
 * Meta pixel on the business's hosted pages (package M5). Pure rules: settings, what a public page
 * may load, which browser events are accepted, the server copy of an event and the health numbers.
 *
 * Meta docs relied on (read 2026-11-24):
 * - Browser and server events are counted once when event_name + event_id match (browser: the 4th
 *   fbq argument `{ eventID }`), sent to the same pixel id, within 48 hours.
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
 * - Consent: `fbq('consent', 'revoke')` before `fbq('init')`, `fbq('consent', 'grant')` after the
 *   visitor agrees. https://developers.facebook.com/docs/meta-pixel/implementation/gdpr
 *   We go further: the pixel script is not even downloaded before consent (mode "ask").
 * - Website server events need event_source_url and client_user_agent; fbp / fbc / IP are not hashed.
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event
 *   https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
 * - ViewContent content_ids must match the catalog's item ids (our Meta catalog sync uses the CRM
 *   product id as the item id). https://developers.facebook.com/docs/facebook-pixel/implementation/dynamic-ads
 * - Events older than 7 days make the whole request fail (server-event parameters page).
 */

/** Page kinds the pixel can cover. Proforma (buyer link) and order pages are never covered. */
export const PIXEL_PAGE_KINDS = ['site', 'catalog', 'pitch'] as const;
export type PixelPageKind = (typeof PIXEL_PAGE_KINDS)[number];
/** Pages that show a buyer's personal or order data: never covered, whatever is saved. */
export const PIXEL_NEVER_KINDS = ['proforma', 'order'] as const;

/**
 * ask = banner first, pixel only after "Allow" (default).
 * no_ask = pixel loads without a banner: only where the business confirms that is allowed for its
 *   visitors (saved with who confirmed it and when).
 * off = the browser pixel never loads; the CRM's own server events keep working as before.
 */
export const PIXEL_CONSENT_MODES = ['ask', 'no_ask', 'off'] as const;
export type PixelConsentMode = (typeof PIXEL_CONSENT_MODES)[number];

/** Banner language: auto = the visitor's browser language, else one of the 12 app languages. */
export const PIXEL_BANNER_LANGUAGES = [
  'auto',
  'english',
  'hindi',
  'hinglish',
  'russian',
  'chinese',
  'vietnamese',
  'arabic',
  'turkish',
  'spanish',
  'portuguese',
  'french',
  'indonesian',
] as const;
export type PixelBannerLanguage = (typeof PIXEL_BANNER_LANGUAGES)[number];

/** Browser events we accept: Meta's standard names. Lead's server copy is the CRM's own Lead event. */
export const PIXEL_EVENTS = ['PageView', 'ViewContent', 'Contact', 'Lead'] as const;
export type PixelEventName = (typeof PIXEL_EVENTS)[number];

export type PixelSettings = {
  /** Business-level switch. Off (the default) = nothing loads on any page. */
  enabled: boolean;
  /** Pixel (dataset) id from the Meta connection; null = the Conversions API dataset. */
  datasetId: string | null;
  consentMode: PixelConsentMode;
  /** Who confirmed "load without asking" and when (required to save no_ask). */
  noAskConfirmedBy: string | null;
  noAskConfirmedAt: string | null;
  pageKinds: Record<PixelPageKind, boolean>;
  bannerLanguage: PixelBannerLanguage;
  /**
   * Send PageView / ViewContent / Contact also from the server with the same event id, so Meta
   * gets them when the browser blocks the pixel and counts them once when both arrive.
   */
  serverCopy: boolean;
};

export const PIXEL_DEFAULTS: PixelSettings = {
  enabled: false,
  datasetId: null,
  consentMode: 'ask',
  noAskConfirmedBy: null,
  noAskConfirmedAt: null,
  // Pitches are written for one client: off until the business switches them on.
  pageKinds: { site: true, catalog: true, pitch: false },
  bannerLanguage: 'auto',
  serverCopy: true,
};

const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
export const isDatasetId = (v: unknown): v is string => typeof v === 'string' && /^\d{6,25}$/.test(v);

/** Saved jsonb → full settings (old or partial rows never break a reader). */
export function readPixelSettings(raw: unknown): PixelSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const kinds = (r.pageKinds && typeof r.pageKinds === 'object' ? r.pageKinds : {}) as Record<string, unknown>;
  const pageKinds = { ...PIXEL_DEFAULTS.pageKinds };
  for (const k of PIXEL_PAGE_KINDS) if (typeof kinds[k] === 'boolean') pageKinds[k] = kinds[k] as boolean;
  const consentMode = (PIXEL_CONSENT_MODES as readonly string[]).includes(r.consentMode) ? r.consentMode : 'ask';
  const confirmed = str(r.noAskConfirmedBy, 80) && str(r.noAskConfirmedAt, 40);
  return {
    enabled: r.enabled === true,
    datasetId: isDatasetId(r.datasetId) ? r.datasetId : null,
    // "Load without asking" without a saved confirmation falls back to asking.
    consentMode: consentMode === 'no_ask' && !confirmed ? 'ask' : consentMode,
    noAskConfirmedBy: confirmed ? str(r.noAskConfirmedBy, 80) : null,
    noAskConfirmedAt: confirmed ? str(r.noAskConfirmedAt, 40) : null,
    pageKinds,
    bannerLanguage: (PIXEL_BANNER_LANGUAGES as readonly string[]).includes(r.bannerLanguage) ? r.bannerLanguage : 'auto',
    serverCopy: r.serverCopy !== false,
  };
}

export type PixelSettingsInput = {
  enabled?: unknown;
  datasetId?: unknown;
  consentMode?: unknown;
  /** Must be true to save consentMode no_ask: "I confirm this is allowed for my visitors". */
  confirmNoAsk?: unknown;
  pageKinds?: unknown;
  bannerLanguage?: unknown;
  serverCopy?: unknown;
};

/**
 * Partial update → next settings. Only fields that are present change (never spread input over
 * saved JSON). The dataset must be one the Meta connection offers; free text only when it offers none.
 */
export function nextPixelSettings(
  saved: PixelSettings,
  input: PixelSettingsInput,
  ctx: { datasetOptions: string[]; actorId: string; now: Date },
): PixelSettings {
  const next: PixelSettings = { ...saved, pageKinds: { ...saved.pageKinds } };
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
    next.enabled = input.enabled;
  }
  if (input.datasetId !== undefined) {
    if (input.datasetId === null || input.datasetId === '') next.datasetId = null;
    else {
      const id = String(input.datasetId).trim();
      if (!isDatasetId(id)) throw new BadRequestException('The pixel id must be the digits of a Meta dataset');
      if (ctx.datasetOptions.length && !ctx.datasetOptions.includes(id)) {
        throw new BadRequestException('Pick a dataset from your Meta connection');
      }
      next.datasetId = id;
    }
  }
  if (input.consentMode !== undefined) {
    if (!(PIXEL_CONSENT_MODES as readonly unknown[]).includes(input.consentMode)) {
      throw new BadRequestException('consentMode must be ask, no_ask or off');
    }
    const mode = input.consentMode as PixelConsentMode;
    if (mode === 'no_ask' && saved.consentMode !== 'no_ask') {
      if (input.confirmNoAsk !== true) {
        throw new BadRequestException('Confirm that loading the pixel without asking is allowed for your visitors');
      }
      next.noAskConfirmedBy = ctx.actorId;
      next.noAskConfirmedAt = ctx.now.toISOString();
    }
    if (mode !== 'no_ask') {
      next.noAskConfirmedBy = null;
      next.noAskConfirmedAt = null;
    }
    next.consentMode = mode;
  }
  if (input.pageKinds !== undefined) {
    if (!input.pageKinds || typeof input.pageKinds !== 'object') throw new BadRequestException('pageKinds must be an object');
    for (const [k, v] of Object.entries(input.pageKinds as Record<string, unknown>)) {
      if ((PIXEL_NEVER_KINDS as readonly string[]).includes(k)) {
        throw new BadRequestException('Proforma and order pages show buyer details and never load the pixel');
      }
      if (!(PIXEL_PAGE_KINDS as readonly string[]).includes(k)) throw new BadRequestException('Unknown page kind');
      if (typeof v !== 'boolean') throw new BadRequestException('Each page kind must be true or false');
      next.pageKinds[k as PixelPageKind] = v;
    }
  }
  if (input.bannerLanguage !== undefined) {
    if (!(PIXEL_BANNER_LANGUAGES as readonly unknown[]).includes(input.bannerLanguage)) {
      throw new BadRequestException('Unknown banner language');
    }
    next.bannerLanguage = input.bannerLanguage as PixelBannerLanguage;
  }
  if (input.serverCopy !== undefined) {
    if (typeof input.serverCopy !== 'boolean') throw new BadRequestException('serverCopy must be true or false');
    next.serverCopy = input.serverCopy;
  }
  return next;
}

/** The pixel id a page uses: the saved one, else the Conversions API dataset. */
export function pixelDatasetOf(settings: PixelSettings, capiDatasetId: string | null): string | null {
  const id = settings.datasetId || capiDatasetId;
  return isDatasetId(id) ? id : null;
}

/** Why a page does not load the pixel (null = it loads). */
export type PixelOffReason = 'switched_off' | 'kind_not_covered' | 'consent_off' | 'no_dataset' | 'never_kind' | 'not_found';

export type PublicPixelConfig =
  | { enabled: false }
  | {
      enabled: true;
      pixelId: string;
      consentMode: 'ask' | 'no_ask';
      bannerLanguage: PixelBannerLanguage;
      /** The settings version: a visitor's saved choice is asked again when the business changes it. */
      version: string;
    };

export function pixelOffReason(
  settings: PixelSettings,
  kind: string,
  datasetId: string | null,
): PixelOffReason | null {
  if ((PIXEL_NEVER_KINDS as readonly string[]).includes(kind)) return 'never_kind';
  if (!(PIXEL_PAGE_KINDS as readonly string[]).includes(kind)) return 'never_kind';
  if (!settings.enabled) return 'switched_off';
  if (!settings.pageKinds[kind as PixelPageKind]) return 'kind_not_covered';
  if (settings.consentMode === 'off') return 'consent_off';
  if (!datasetId) return 'no_dataset';
  return null;
}

/** What a public page gets: nothing at all unless every rule allows the pixel. */
export function publicPixelConfig(settings: PixelSettings, kind: string, datasetId: string | null): PublicPixelConfig {
  if (pixelOffReason(settings, kind, datasetId) || !datasetId) return { enabled: false };
  return {
    enabled: true,
    pixelId: datasetId,
    consentMode: settings.consentMode === 'no_ask' ? 'no_ask' : 'ask',
    bannerLanguage: settings.bannerLanguage,
    version: createHash('sha256').update(`${datasetId}|${settings.consentMode}`).digest('hex').slice(0, 10),
  };
}

// ── Browser beacons ──

/** Browser event ids: `px.` + random, made in the browser. */
export const PIXEL_EVENT_ID_RE = /^px\.[A-Za-z0-9_-]{12,60}$/;

export type CleanPixelEvent = { name: PixelEventName; eventId: string; contentIds: string[] };
export type CleanPixelBeacon = {
  kind: PixelPageKind;
  ref: string;
  path: string | null;
  url: string | null;
  fbp: string | null;
  fbc: string | null;
  events: CleanPixelEvent[];
};

const MAX_EVENTS = 10;
const MAX_CONTENT_IDS = 20;

/**
 * One beacon from the page loader, or null. The loader sends beacons only after consent; a beacon
 * without `consent: "granted"` is dropped whole. Nothing personal is accepted: no names, phones,
 * emails or text, only Meta's event names, our random event ids, product ids and Meta's own cookies.
 */
export function cleanPixelBeacon(input: unknown): CleanPixelBeacon | null {
  if (!input || typeof input !== 'object') return null;
  const b = input as Record<string, unknown>;
  if (b.consent !== 'granted') return null;
  if (!(PIXEL_PAGE_KINDS as readonly unknown[]).includes(b.kind)) return null;
  const ref = str(b.ref, 255);
  if (!ref) return null;
  const events: CleanPixelEvent[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(b.events) ? b.events.slice(0, MAX_EVENTS) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    if (!(PIXEL_EVENTS as readonly unknown[]).includes(e.name)) continue;
    if (typeof e.eventId !== 'string' || !PIXEL_EVENT_ID_RE.test(e.eventId) || seen.has(e.eventId)) continue;
    seen.add(e.eventId);
    const ids = Array.isArray(e.contentIds)
      ? [...new Set(e.contentIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))].slice(
          0,
          MAX_CONTENT_IDS,
        )
      : [];
    events.push({ name: e.name as PixelEventName, eventId: e.eventId, contentIds: ids });
  }
  if (!events.length) return null;
  const url = str(b.url, 1000);
  const rawFbp = str(b.fbp, 120);
  const rawFbc = str(b.fbc, 600);
  const rawPath = str(b.path, 500);
  return {
    kind: b.kind as PixelPageKind,
    ref: ref.toLowerCase(),
    path: rawPath && rawPath.startsWith('/') ? rawPath : null,
    url: url && /^https?:\/\//i.test(url) ? url.split('#')[0] : null,
    fbp: rawFbp && /^fb\.\d\.\d+\.\d+$/.test(rawFbp) ? rawFbp : null,
    fbc: rawFbc && /^fb\.\d\.\d+\..+/.test(rawFbc) ? rawFbc : null,
    events,
  };
}

/**
 * Server copy status of a new browser event:
 * - Lead → 'crm': the CRM sends the website Lead itself (Conversions API, ad leads only) with this
 *   event id, so browser and server count once. We never send a second server Lead: Meta's docs
 *   only promise browser ↔ server deduplication, not server ↔ server.
 * - serverCopy off, or no user agent / page URL (Meta refuses website events without them) → 'skipped'.
 * - else 'pending' (sent within a minute by the flush job).
 */
export function serverCopyStatus(
  settings: Pick<PixelSettings, 'serverCopy'>,
  event: Pick<CleanPixelEvent, 'name'>,
  ctx: { userAgent: string | null; url: string | null; capiEnabled: boolean },
): 'pending' | 'skipped' | 'crm' {
  if (event.name === 'Lead') return 'crm';
  if (!settings.serverCopy || !ctx.capiEnabled || !ctx.userAgent || !ctx.url) return 'skipped';
  return 'pending';
}

/** Meta keeps website events at most 7 days old; we stop trying after 2 days. */
export const PIXEL_SERVER_MAX_AGE_MS = 2 * 86400_000;

export type PixelEventRow = {
  eventName: string;
  eventId: string;
  contentIds: string[];
  fbp: string | null;
  fbc: string | null;
  userAgent: string | null;
  ip: string | null;
  url: string | null;
  createdAt: Date;
};

/** The server copy of one browser event, or null when Meta would refuse it. */
export function buildServerPixelEvent(row: PixelEventRow, now: Date = new Date()): Record<string, any> | null {
  if (!row.userAgent || !row.url) return null;
  if (now.getTime() - row.createdAt.getTime() > PIXEL_SERVER_MAX_AGE_MS) return null;
  if (!(PIXEL_EVENTS as readonly string[]).includes(row.eventName) || row.eventName === 'Lead') return null;
  const custom: Record<string, any> = {};
  if (row.eventName === 'ViewContent' && row.contentIds.length) {
    custom.content_ids = row.contentIds;
    custom.content_type = 'product';
  }
  return {
    event_name: row.eventName,
    event_time: Math.floor(row.createdAt.getTime() / 1000),
    event_id: row.eventId,
    action_source: 'website',
    event_source_url: row.url,
    user_data: {
      ...(row.fbp ? { fbp: row.fbp } : {}),
      ...(row.fbc ? { fbc: row.fbc } : {}),
      client_user_agent: row.userAgent,
      ...(row.ip ? { client_ip_address: row.ip } : {}),
    },
    ...(Object.keys(custom).length ? { custom_data: custom } : {}),
  };
}

// ── Health ──

export type PixelCountRow = {
  pageKind: string;
  pageRef: string;
  path: string | null;
  eventName: string;
  serverStatus: string;
  /** For Lead rows: the CRM sent its own website Lead with this event id. */
  crmSent: boolean;
  n: number;
};

export type PixelHealth = {
  hours: number;
  pages: Array<{ kind: string; ref: string; path: string | null; events: number }>;
  byEvent: Array<{ eventName: string; browser: number; server: number; pending: number; failed: number; skipped: number }>;
  browserEvents: number;
  serverEvents: number;
  /** Share of browser events whose server copy (or the CRM's Lead) reached Meta with the same id. */
  dedupeRate: number | null;
};

export function pixelHealthOf(rows: PixelCountRow[], hours: number): PixelHealth {
  const pages = new Map<string, { kind: string; ref: string; path: string | null; events: number }>();
  const byEvent = new Map<string, PixelHealth['byEvent'][number]>();
  let browser = 0;
  let server = 0;
  for (const r of rows) {
    const key = `${r.pageKind}|${r.pageRef}|${r.path || ''}`;
    const p = pages.get(key) || { kind: r.pageKind, ref: r.pageRef, path: r.path, events: 0 };
    p.events += r.n;
    pages.set(key, p);
    const e = byEvent.get(r.eventName) || { eventName: r.eventName, browser: 0, server: 0, pending: 0, failed: 0, skipped: 0 };
    e.browser += r.n;
    browser += r.n;
    const reached = r.serverStatus === 'sent' || (r.serverStatus === 'crm' && r.crmSent);
    if (reached) {
      e.server += r.n;
      server += r.n;
    } else if (r.serverStatus === 'pending') e.pending += r.n;
    else if (r.serverStatus === 'failed') e.failed += r.n;
    else e.skipped += r.n;
    byEvent.set(r.eventName, e);
  }
  return {
    hours,
    pages: [...pages.values()].sort((a, b) => b.events - a.events).slice(0, 50),
    byEvent: PIXEL_EVENTS.map((n) => byEvent.get(n)).filter((x): x is PixelHealth['byEvent'][number] => !!x),
    browserEvents: browser,
    serverEvents: server,
    dedupeRate: browser ? Math.round((server / browser) * 1000) / 1000 : null,
  };
}
