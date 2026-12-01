/**
 * Built-in site rules for the browser hands (WS8, docs/extension/ws8-browser-hands-plan.md). Pure: no
 * services, no Nest, so the v2 policy gate (R1) and specs can import it. The extension runs the same
 * lists (site-rules.data.ts; extensions/ventaiq-capture/agent/site-rules.json, kept equal by a parity spec)
 * and its "never" wins over the server.
 *
 * - never: banks, payments/UPI, mail, WhatsApp Web, password managers, government ID and tax portals,
 *   Google sign-in, the Chrome Web Store, any non-http(s) page and any IP-literal host.
 * - guide_only: highlight and text only (Ads Manager, the Facebook feed, Google / Anthropic consoles).
 * - approve_every_step: every acting step waits for a person's Approve (developers.facebook.com,
 *   owner decision 2026-11-10).
 * - own_app: Leadhood itself (use its tools, not the page).
 * - normal: everything else.
 * Org additions (settings) can only make a site stricter, never looser.
 */
import { SITE_RULES as rules } from './site-rules.data.js';

export type SiteRule =
  'never' | 'guide_only' | 'approve_every_step' | 'own_app' | 'normal';

export interface SiteRuleResult {
  rule: SiteRule;
  /** Lower-case host (punycode), '' when the address could not be read. */
  host: string;
  /** The list entry that matched, if any. */
  matched?: string;
}

export interface OrgSiteRules {
  /** Org additions to the never-touch list (domains or host/path). */
  blockedOrigins?: string[];
  /** Org additions to the guide-only list. */
  guideOnlyOrigins?: string[];
}

type Entry = { host: string; path: string; raw: string; exact: boolean };

function parseEntry(raw: string): Entry | null {
  let s = String(raw || '')
    .trim()
    .toLowerCase();
  // "=facebook.com" = that host only, not its subdomains (developers.facebook.com keeps its own rule).
  const exact = s.startsWith('=');
  if (exact) s = s.slice(1);
  s = s.replace(/^https?:\/\//, '').replace(/^\*\./, '');
  if (!s) return null;
  const slash = s.indexOf('/');
  const host = (slash < 0 ? s : s.slice(0, slash))
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  const path = slash < 0 ? '' : s.slice(slash);
  if (!host) return null;
  let ascii = host;
  try {
    ascii = new URL(`https://${host}/`).hostname;
  } catch {
    return null;
  }
  return { host: ascii, path, raw, exact };
}

const toEntries = (list: unknown): Entry[] =>
  (Array.isArray(list) ? (list as readonly unknown[]) : [])
    .map((r) => parseEntry(String(r)))
    .filter((e): e is Entry => !!e);

const BUILT_IN = {
  never: toEntries(rules.never),
  guide_only: toEntries(rules.guide_only),
  approve_every_step: toEntries(rules.approve_every_step),
  own_app: toEntries(rules.own_app),
};

/** The phone-lookup job may read these (search results / directory pages). */
export const LOOKUP_SOURCES: readonly string[] = Object.freeze([
  ...rules.lookup_sources,
]);

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function hostMatches(host: string, entryHost: string): boolean {
  return host === entryHost || host.endsWith(`.${entryHost}`);
}

function find(
  host: string,
  pathname: string,
  entries: Entry[],
): Entry | undefined {
  // "host/path" covers that path and everything under it (/adsmanager, /adsmanager/…).
  return entries.find(
    (e) =>
      (e.exact ? host === e.host : hostMatches(host, e.host)) &&
      (!e.path || pathname.startsWith(e.path)),
  );
}

/**
 * The rule for a page address or origin. Stricter wins: never > guide_only > approve_every_step >
 * own_app > normal. Anything that is not an http(s) URL with a domain name is "never".
 */
export function siteRuleFor(
  urlOrOrigin: string,
  org: OrgSiteRules = {},
): SiteRuleResult {
  let url: URL;
  try {
    const raw = String(urlOrOrigin || '').trim();
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { rule: 'never', host: '' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !host)
    return { rule: 'never', host };
  // IP literals (and IPv6 in brackets) have no owner we can check: never.
  if (IPV4.test(host) || host.startsWith('[') || host.includes(':'))
    return { rule: 'never', host };
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  )
    return { rule: 'never', host };
  const pathname = url.pathname.toLowerCase();

  const neverHit = find(host, pathname, [
    ...BUILT_IN.never,
    ...toEntries(org.blockedOrigins),
  ]);
  if (neverHit) return { rule: 'never', host, matched: neverHit.raw };
  const guideHit = find(host, pathname, [
    ...BUILT_IN.guide_only,
    ...toEntries(org.guideOnlyOrigins),
  ]);
  if (guideHit) return { rule: 'guide_only', host, matched: guideHit.raw };
  const askHit = find(host, pathname, BUILT_IN.approve_every_step);
  if (askHit) return { rule: 'approve_every_step', host, matched: askHit.raw };
  const ownHit = find(host, pathname, BUILT_IN.own_app);
  if (ownHit) return { rule: 'own_app', host, matched: ownHit.raw };
  return { rule: 'normal', host };
}

/** Browser tools that only look (allowed on guide-only and own-app pages). */
export const LOOK_ONLY_BROWSER_TOOLS: ReadonlySet<string> = new Set([
  'browser_read_page',
  'browser_screenshot',
  'browser_scroll',
  'browser_wait_for',
  'browser_highlight',
  'browser_hand_over',
]);

/**
 * May this browser tool run on this site at all (before tiers and holds)? never → no tool at all;
 * guide_only / own_app → look-only tools; approve_every_step → allowed, but every acting step is a
 * hold (mustAsk); normal → allowed.
 */
export function browserToolAllowedOnSite(
  tool: string,
  urlOrOrigin: string,
  org: OrgSiteRules = {},
): {
  allowed: boolean;
  mustAsk: boolean;
  rule: SiteRule;
  reason?: 'blocked_origin' | 'guide_only';
} {
  const { rule } = siteRuleFor(urlOrOrigin, org);
  const lookOnly = LOOK_ONLY_BROWSER_TOOLS.has(tool);
  if (rule === 'never')
    return { allowed: false, mustAsk: false, rule, reason: 'blocked_origin' };
  if ((rule === 'guide_only' || rule === 'own_app') && !lookOnly)
    return { allowed: false, mustAsk: false, rule, reason: 'guide_only' };
  if (rule === 'approve_every_step' && !lookOnly)
    return { allowed: true, mustAsk: true, rule };
  return { allowed: true, mustAsk: false, rule };
}
