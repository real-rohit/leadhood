/**
 * Meta pixel on hosted pages (package M5): one pixel per page load, loaded only when the page's
 * business switched it on for this kind of page, and (consent mode "ask") only after the visitor
 * pressed Allow. Before that nothing is downloaded from Meta and no Meta cookie is set.
 *
 * Every event gets its own id (`px.<random>`). The same id goes to our server in a beacon, which
 * sends the server copy to Meta with that id, so Meta counts the event once
 * (https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events).
 * Nothing personal is ever passed to the pixel: no names, phone numbers, emails or message text,
 * only Meta's event names and product ids.
 *
 * Content security: the pixel needs script-src https://connect.facebook.net and img-src /
 * connect-src https://www.facebook.com. The app sets no Content-Security-Policy header today; a
 * pitch's own HTML runs in a sandboxed frame with connect-src 'none' and the pixel lives in the
 * parent page, outside that frame.
 */
import { browserApiBase } from '@/lib/site-public';

export type PixelPageKind = 'site' | 'catalog' | 'pitch';
export type PixelConfig =
  | { enabled: false }
  | { enabled: true; pixelId: string; consentMode: 'ask' | 'no_ask'; bannerLanguage: string; version: string };
export type PixelEventName = 'PageView' | 'ViewContent' | 'Contact' | 'Lead';
export type PixelChoice = 'granted' | 'denied';

type FbqFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: unknown;
  loaded: boolean;
  version: string;
};
type PixelWindow = Window & { fbq?: FbqFn; _fbq?: FbqFn };

const CHOICE_KEY = 'viqPixelChoice:';
const SCRIPT_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

type PageState = {
  kind: PixelPageKind;
  ref: string;
  config: PixelConfig;
  choice: PixelChoice | null;
  loaded: boolean;
};

let page: PageState | null = null;
const listeners = new Set<() => void>();
let queue: Array<{ name: PixelEventName; eventId: string; contentIds: string[] }> = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
/** One event per action: an action key fires at most once per page load (React may run effects twice). */
const fired = new Set<string>();

export function newPixelEventId(): string {
  const raw =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `px.${raw.slice(0, 32)}`;
}

function notify() {
  listeners.forEach((l) => l());
}

export function onPixelChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function pixelPage(): PageState | null {
  return page;
}

function savedChoice(config: PixelConfig): PixelChoice | null {
  if (!config.enabled) return null;
  try {
    const raw = window.localStorage.getItem(CHOICE_KEY + config.pixelId);
    if (!raw) return null;
    const v = JSON.parse(raw) as { choice?: string; v?: string };
    // The business changed the pixel or the consent mode: ask again.
    if (v.v !== config.version) return null;
    return v.choice === 'granted' || v.choice === 'denied' ? v.choice : null;
  } catch {
    return null;
  }
}

/** Fetches the page's pixel config (never blocks rendering: call it after the page is shown). */
export async function fetchPixelConfig(kind: PixelPageKind, ref: string): Promise<PixelConfig> {
  try {
    const q = new URLSearchParams({ kind, ref });
    const res = await fetch(`${browserApiBase()}/public/pixel/config?${q.toString()}`, { credentials: 'omit' });
    if (!res.ok) return { enabled: false };
    const body = (await res.json()) as PixelConfig;
    return body && body.enabled === true && typeof body.pixelId === 'string' && /^\d{6,25}$/.test(body.pixelId)
      ? body
      : { enabled: false };
  } catch {
    return { enabled: false };
  }
}

/** Starts the pixel for this page view. no_ask = loads at once; ask = waits for the saved choice or the banner. */
export function startPixel(kind: PixelPageKind, ref: string, config: PixelConfig): PageState {
  const choice = config.enabled ? (config.consentMode === 'no_ask' ? 'granted' : savedChoice(config)) : null;
  page = { kind, ref, config, choice, loaded: false };
  if (choice === 'granted') loadPixel();
  notify();
  return page;
}

/** The visitor pressed Allow or No thanks (or changed their mind later). */
export function setPixelChoice(choice: PixelChoice) {
  if (!page || !page.config.enabled) return;
  try {
    window.localStorage.setItem(
      CHOICE_KEY + page.config.pixelId,
      JSON.stringify({ choice, v: page.config.version, at: new Date().toISOString() }),
    );
  } catch {
    // Storage blocked: the choice holds for this page view only.
  }
  page.choice = choice;
  if (choice === 'granted') loadPixel();
  else {
    const w = window as PixelWindow;
    // Stop a pixel that is already running; Meta's cookies stay until the visitor clears them.
    if (w.fbq) w.fbq('consent', 'revoke');
    queue = [];
  }
  notify();
}

function loadPixel() {
  if (!page || !page.config.enabled || page.loaded) return;
  const w = window as PixelWindow;
  if (!w.fbq) {
    // Meta's base code, written out (no inline <script>): a queue until fbevents.js arrives.
    const n = function (...args: unknown[]) {
      if (n.callMethod) n.callMethod(...args);
      else n.queue.push(args);
    } as FbqFn;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    w.fbq = n;
    if (!w._fbq) w._fbq = n;
    const s = document.createElement('script');
    s.async = true;
    s.src = SCRIPT_SRC;
    document.head.appendChild(s);
  }
  w.fbq!('consent', 'grant');
  // No automatic events or page scraping: only the events below, with our ids and no form data.
  w.fbq!('set', 'autoConfig', false, page.config.pixelId);
  w.fbq!('init', page.config.pixelId);
  page.loaded = true;
}

/** True when the pixel runs on this page (enabled, consented, loaded). */
export function pixelActive(): boolean {
  return !!(page && page.config.enabled && page.choice === 'granted' && page.loaded);
}

function flush() {
  flushTimer = undefined;
  if (!page || !page.config.enabled || !queue.length) return;
  const events = queue.splice(0, 10);
  const fbc = cookie('_fbc');
  const fbp = cookie('_fbp');
  fetch(`${browserApiBase()}/public/pixel/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    keepalive: true,
    body: JSON.stringify({
      kind: page.kind,
      ref: page.ref,
      consent: 'granted',
      path: window.location.pathname.slice(0, 500),
      url: window.location.href.split('#')[0].slice(0, 1000),
      ...(fbp ? { fbp } : {}),
      ...(fbc ? { fbc } : {}),
      events,
    }),
  }).catch(() => undefined);
  if (queue.length) flushTimer = setTimeout(flush, 200);
}

function cookie(name: string): string | undefined {
  try {
    const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
    return hit ? decodeURIComponent(hit.slice(name.length + 1)).slice(0, 600) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fires one event (browser pixel + beacon for the server copy) with its event id. `once` names the
 * action: the same action key fires once per page load. Does nothing without consent.
 */
export function trackPixel(
  name: PixelEventName,
  opts: { once?: string; contentIds?: string[]; eventId?: string } = {},
): string | null {
  if (!pixelActive()) return null;
  if (opts.once) {
    const key = `${window.location.pathname}|${opts.once}`;
    if (fired.has(key)) return null;
    fired.add(key);
  }
  const eventId = opts.eventId || newPixelEventId();
  const ids = (opts.contentIds || []).filter((x) => typeof x === 'string').slice(0, 20);
  const params = name === 'ViewContent' && ids.length ? { content_ids: ids, content_type: 'product' } : {};
  (window as PixelWindow).fbq!('track', name, params, { eventID: eventId });
  queue.push({ name, eventId, contentIds: ids });
  if (!flushTimer) flushTimer = setTimeout(flush, 800);
  return eventId;
}

if (typeof window !== 'undefined') {
  // Send what is left when the visitor leaves (keepalive lets the request finish).
  window.addEventListener('pagehide', () => {
    if (flushTimer) clearTimeout(flushTimer);
    flush();
  });
}

/** PageView once per page path, and on catalog pages one ViewContent with the shown product ids. */
export function trackPageView(path: string, viewContentIds?: string[]) {
  trackPixel('PageView', { once: `pv:${path}` });
  if (viewContentIds?.length) trackPixel('ViewContent', { once: 'vc:page', contentIds: viewContentIds.slice(0, 20) });
}

/**
 * For a form: the Lead event id to send with the enquiry and the page's consent, merged into the
 * ad click object the server keeps (meta-capi.util cleanMetaWebClick). With the pixel off for this
 * page nothing is added (the server behaves as before). Consent "denied" also covers a visitor who
 * never answered the banner: the server then sends no website event for this lead.
 */
export function pixelFormFields(): { leadEventId?: string; consent?: PixelChoice } {
  if (!page || !page.config.enabled) return {};
  if (page.choice !== 'granted') return { consent: 'denied' };
  return { consent: 'granted', leadEventId: newPixelEventId() };
}

/** After the enquiry was saved: the browser Lead with the id the server already has. */
export function trackPixelLead(fields: { leadEventId?: string }) {
  if (fields.leadEventId) trackPixel('Lead', { eventId: fields.leadEventId });
}

/** Test helper: forget the page state. */
export function resetPixelForTests() {
  page = null;
  queue = [];
  fired.clear();
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = undefined;
}
