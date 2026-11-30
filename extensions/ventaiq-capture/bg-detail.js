// VentaIQ Capture — detail pages fetched by the background worker (loaded by background.js with
// importScripts). A list page on www.example.com may link its detail pages on another origin of the
// same site (example.com, or http and https); the page's own fetch cannot read those, this one can,
// with the person's cookies, but only for a site the person allowed and only for the tab that asked.

const DETAIL_MAX_CHARS = 3_000_000;
const detailSiteHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');

/**
 * Why this address may not be read for a list on listHost (null when it may): never-touch and
 * guide-only pages and hosts, another site, or a site the person did not allow in Chrome.
 */
async function detailRefusal(u, listHost) {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Only web pages can be read.';
  const blocked = VentaiqSiteRules.blockReason(u.toString()) || VentaiqSiteRules.hostBlockReason(u.hostname);
  if (blocked) return blocked;
  if (!listHost || detailSiteHost(u.hostname) !== detailSiteHost(listHost)) return 'A detail page must be on the same site as the list.';
  if (!(await chrome.permissions.contains({ origins: [`${u.protocol}//${u.hostname}/*`] }))) {
    return `Allow ${u.hostname} first: press Allow in the VentaIQ panel.`;
  }
  return null;
}

async function readCapped(res) {
  const text = await res.text();
  return text.length > DETAIL_MAX_CHARS ? text.slice(0, DETAIL_MAX_CHARS) : text;
}

// Redirects. The ideal is to follow each hop by hand and check its Location before asking for it, but
// Chrome (MV3 service worker included) answers redirect:'manual' with an opaque redirect: status 0, no
// headers, no Location, even with host permissions. webRequest cannot block in MV3, and
// declarativeNetRequest would need a new permission. So:
//   1. The checked address is asked once with the person's cookies and redirect:'manual': cookies
//      never follow a redirect to an address nobody checked.
//   2. When it redirects, it is asked again without cookies (credentials:'omit') and redirect:'follow',
//      and the page it lands on must pass the same checks, else nothing is returned. Limit: the hops
//      themselves are requested (without cookies) before that check; there is no way to see them first.
async function fetchDetail(url, sender) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    throw new Error('This is not a web address.');
  }
  // The asking document's own address (sender.url; for a prerendered page the tab shows another page).
  const pageUrl = sender?.url || sender?.tab?.url;
  if (!pageUrl) throw new Error('Only a page of the site can ask for its detail pages.');
  // Never-touch and guide-only sites (agent/site-rules.js): neither the asking page nor the detail page.
  const pageBlocked = VentaiqSiteRules.blockReason(pageUrl);
  if (pageBlocked) throw new Error(pageBlocked);
  let listHost = '';
  try {
    listHost = new URL(pageUrl).hostname;
  } catch {
    // a page without a web address
  }
  u.hash = '';
  const refused = await detailRefusal(u, listHost);
  if (refused) throw new Error(refused);

  const first = await fetch(u.toString(), { credentials: 'include', redirect: 'manual' });
  if (first.type !== 'opaqueredirect') return { status: first.status, html: await readCapped(first), url: first.url || u.toString() };

  const res = await fetch(u.toString(), { credentials: 'omit', redirect: 'follow' });
  let landed;
  try {
    landed = new URL(res.url || u.toString());
  } catch {
    throw new Error('This page moved to an address that cannot be read.');
  }
  landed.hash = '';
  const landedRefused = await detailRefusal(landed, listHost);
  if (landedRefused) {
    res.body?.cancel().catch(() => undefined);
    throw new Error(`This page moved to ${landed.hostname}: ${landedRefused}`);
  }
  return { status: res.status, html: await readCapped(res), url: landed.toString() };
}

// A site allowed from the panel (Allow, or Save after "Teach this site") gets its capture scripts
// even when Chrome's question took the focus before the panel could ask for a refresh.
// refreshSources lives in background.js.
chrome.permissions.onAdded.addListener(() => {
  refreshSources(true).catch(() => undefined);
});
