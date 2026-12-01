/**
 * Meta 360 WS3: ad click data of a public page visit (site, catalog). A visitor who came from a
 * Meta ad lands with `fbclid` (and UTM tags) in the URL; Meta Pixel, when the site has it, also
 * sets the `_fbc` / `_fbp` cookies. We keep the first click of the browser session so a form on
 * another page still knows the ad, and send it with the lead / catalog visit. The server cleans it
 * and uses it for Ad ROI and the Conversions API; nothing here is shown to the visitor.
 */
export type MetaClick = {
  fbclid?: string;
  fbc?: string;
  fbp?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  ad_id?: string;
  adset_id?: string;
  campaign_id?: string;
  url?: string;
};

const KEY = 'viqMetaClick';
const URL_KEYS = [
  'fbclid',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'ad_id',
  'adset_id',
  'campaign_id',
] as const;

function cookie(name: string): string | undefined {
  try {
    const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
    return hit ? decodeURIComponent(hit.slice(name.length + 1)).slice(0, 600) : undefined;
  } catch {
    return undefined;
  }
}

function saved(): MetaClick | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as MetaClick) : null;
  } catch {
    return null;
  }
}

/**
 * The visit's ad click, or undefined when the visitor did not come from an ad or a tagged link.
 * Call it on page load (to remember a landing click) and again when sending a form.
 */
export function readMetaClick(): MetaClick | undefined {
  if (typeof window === 'undefined') return undefined;
  const click: MetaClick = { ...(saved() || {}) };
  try {
    const q = new URLSearchParams(window.location.search);
    // A new click id or campaign tag in the URL is a new click: it replaces the remembered one.
    if (q.get('fbclid') || q.get('utm_source') || q.get('utm_campaign')) {
      for (const k of URL_KEYS) delete click[k];
      for (const k of URL_KEYS) {
        const v = q.get(k);
        if (v) click[k] = v.slice(0, 500);
      }
      click.url = window.location.href.slice(0, 1000);
    }
  } catch {
    // Odd URL: keep what was remembered.
  }
  const fbc = cookie('_fbc');
  const fbp = cookie('_fbp');
  if (fbc) click.fbc = fbc;
  if (fbp) click.fbp = fbp;
  if (!click.fbclid && !click.fbc && !click.fbp && !click.utm_source && !click.utm_campaign) return undefined;
  if (!click.url) click.url = window.location.href.slice(0, 1000);
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(click));
  } catch {
    // Storage blocked: the click still goes with this page's form.
  }
  return click;
}
