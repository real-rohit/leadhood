// VentaIQ Capture — background service worker.
// Connects to VentaIQ with the same OAuth flow any AI uses for MCP (PKCE, consent page), then saves
// suppliers with the import_vendors MCP tool. The tokens stay in chrome.storage.local, which only
// the extension's own pages and this worker can read (content scripts use the 'kv' message).
// Since 1.6.0 the sign-in is a 24 h access token with a refresh token, limited to capture tools.

// Content scripts must not read the tokens: storage.local is for trusted contexts only.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined);

// VentaIQ servers the extension may talk to. localhost only in a dev build (build --dev adds it).
const API_BASES = ['http://localhost:4000'];
const DEV_API_BASE = 'http://localhost:4000';
function allowedApiBase(raw) {
  const base = String(raw || '').trim().replace(/\/+$/, '');
  if (API_BASES.includes(base)) return base;
  const hosts = chrome.runtime.getManifest().host_permissions || [];
  if (base === DEV_API_BASE && hosts.includes(`${DEV_API_BASE}/*`)) return base;
  return null;
}

// 1.8.0 browser hands (docs/extension/ws8-browser-hands-plan.md §10): the device key, the bridge to
// VentaIQ (socket nudges + signed HTTP pull), the command executor and the phone lookup job.
// 1.9.0 agent panel (docs/extension/agent-panel-v2.md): the pager rules, the activity registry and
// the page facts the panel shows.
importScripts(
  'agent/site-rules.data.js',
  'agent/site-rules.js',
  'sites/pager-detect.js',
  'bg-detail.js',
  'agent/device-key.js',
  'agent/cdp.js',
  'agent/executor.js',
  'agent/bridge.js',
  'agent/lookup.js',
  'agent/activity.js',
  'agent/page-context.js',
  // 1.10.0 Google Flow for the Video Studio: the page steps (selectors in one place) and the runner.
  'agent/flow-page.js',
  'agent/flow-runner.js',
);

const DEFAULTS = {
  apiBase: 'http://localhost:4000',
  callTask: true,
  dailyLimit: 300,
  delaySeconds: 10,
  importAs: 'vendor',
  tags: '',
};

async function getSettings() {
  const s = await chrome.storage.local.get(['apiBase', 'callTask', 'dailyLimit', 'delaySeconds', 'importAs', 'tags', 'token', 'tokenApiBase', 'refreshToken', 'tokenExpiresAt']);
  const out = { ...DEFAULTS, ...s };
  if (!allowedApiBase(out.apiBase)) out.apiBase = DEFAULTS.apiBase;
  return out;
}

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomString(n = 48) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

const TOKEN_KEYS = ['token', 'tokenApiBase', 'refreshToken', 'tokenExpiresAt', 'tokenEndpoint', 'tokenClientKey'];

async function connect(apiBase) {
  apiBase = allowedApiBase(apiBase || DEFAULTS.apiBase);
  if (!apiBase) throw new Error('Unknown VentaIQ address. Use https://api.ventaiq.ai.');
  const meta = await fetchJson(`${apiBase}/.well-known/oauth-authorization-server`);
  const redirectUri = chrome.identity.getRedirectURL();

  const clientKey = `client:${apiBase}`;
  let client = (await chrome.storage.local.get(clientKey))[clientKey];
  if (!client || client.redirectUri !== redirectUri) {
    const reg = await fetchJson(meta.registration_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'VentaIQ Capture', redirect_uris: [redirectUri] }),
    });
    client = { clientId: reg.client_id, clientSecret: reg.client_secret, redirectUri };
    await chrome.storage.local.set({ [clientKey]: client });
  }

  const verifier = randomString(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomString(16);
  const url = new URL(meta.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('client_type', 'capture');

  const back = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive: true });
  const returned = new URL(back);
  if (returned.searchParams.get('state') !== state) throw new Error('Sign-in was interrupted. Try again.');
  const code = returned.searchParams.get('code');
  if (!code) throw new Error(returned.searchParams.get('error') || 'VentaIQ did not return a sign-in code.');

  const tok = await fetchJson(meta.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: client.clientId,
      client_secret: client.clientSecret || '',
      code_verifier: verifier,
    }).toString(),
  });
  if (!tok.access_token) throw new Error('VentaIQ did not return an access token.');
  await saveTokens(apiBase, tok, meta.token_endpoint, clientKey);
  return { connected: true };
}

async function saveTokens(apiBase, tok, tokenEndpoint, clientKey) {
  await chrome.storage.local.set({
    apiBase,
    token: tok.access_token,
    tokenApiBase: apiBase,
    refreshToken: tok.refresh_token || null,
    // Refresh a few minutes early.
    tokenExpiresAt: tok.expires_in ? Date.now() + (Number(tok.expires_in) - 300) * 1000 : null,
    tokenEndpoint,
    tokenClientKey: clientKey,
  });
  await chrome.storage.local.remove('signedOutAt');
}

/** VentaIQ refused the sign-in: note when (the panel shows "Signed out. Connect again."), then drop the tokens. */
async function signedOut() {
  await chrome.storage.local.set({ signedOutAt: Date.now() });
  await chrome.storage.local.remove(TOKEN_KEYS);
  await chrome.storage.session.remove(WHO_KEY).catch(() => undefined);
  // The browser hands stop too (the device key stays; connecting again resumes it).
  await VentaiqBridge.onSignedOut().catch(() => undefined);
}

// One refresh at a time: two at once would spend the same refresh token twice.
let refreshing = null;
function refreshTokens() {
  if (!refreshing) refreshing = doRefresh().finally(() => (refreshing = null));
  return refreshing;
}

async function doRefresh() {
  const st = await chrome.storage.local.get([...TOKEN_KEYS, 'apiBase']);
  if (!st.refreshToken || !st.tokenEndpoint || !st.tokenClientKey) return false;
  const client = (await chrome.storage.local.get(st.tokenClientKey))[st.tokenClientKey];
  if (!client) return false;
  try {
    const tok = await fetchJson(st.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: st.refreshToken,
        client_id: client.clientId,
        client_secret: client.clientSecret || '',
      }).toString(),
    });
    if (!tok?.access_token) return false;
    await saveTokens(st.tokenApiBase, tok, st.tokenEndpoint, st.tokenClientKey);
    return true;
  } catch (err) {
    // Refused (revoked, expired): sign in again. Offline: keep the tokens and try later.
    if (err.status === 400 || err.status === 401) await signedOut();
    return false;
  }
}

/** "Sign in again": the caller can tell it from any other failure by status 401 (the panel then shows Connect). */
function signInError(message) {
  const err = new Error(message);
  err.status = 401;
  return err;
}

// Who this sign-in is (role, organization, person), asked from VentaIQ's chat endpoint and kept for
// 30 minutes. A browser that is not paired for browser hands has no /api/device/me to tell it.
const WHO_KEY = 'viqWho';
async function whoAmI() {
  const s = await getSettings();
  if (!s.token || s.tokenApiBase !== s.apiBase) return null;
  const cached = (await chrome.storage.session.get(WHO_KEY))[WHO_KEY];
  if (cached && cached.apiBase === s.apiBase && Date.now() - cached.at < (cached.who ? 30 * 60_000 : 2 * 60_000)) return cached.who;
  let who = null;
  try {
    const res = await authedFetch('/api/mcp/capture/agent/chat', { whoami: true });
    const w = res && res.who && typeof res.who === 'object' ? res.who : null;
    const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
    if (w) who = { role: str(w.role, 20).toLowerCase() || null, organizationName: str(w.organizationName, 120) || null, userName: str(w.userName, 120) || null };
  } catch {
    who = (cached && cached.apiBase === s.apiBase && cached.who) || null;
  }
  await chrome.storage.session.set({ [WHO_KEY]: { apiBase: s.apiBase, at: Date.now(), who } });
  return who;
}

/** A live access token for the current VentaIQ address, refreshed when it is about to end. */
async function accessToken() {
  let s = await getSettings();
  if (!s.token || s.tokenApiBase !== s.apiBase) {
    throw signInError('Not connected. Press the VentaIQ Capture button in the toolbar and press Connect in the panel.');
  }
  if (s.tokenExpiresAt && Date.now() > s.tokenExpiresAt && s.refreshToken) {
    await refreshTokens();
    s = await getSettings();
    if (!s.token) throw signInError('VentaIQ sign-in expired. Press Connect again.');
  }
  return s;
}

/** POST to VentaIQ with the access token; on 401 one refresh and one retry. */
async function authedFetch(path, payload) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await accessToken();
    try {
      return await fetchJson(`${s.apiBase}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${s.token}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      if (err.status !== 401) throw err;
      if (attempt === 0 && s.refreshToken && (await refreshTokens())) continue;
      await signedOut();
      throw signInError('VentaIQ sign-in expired or was removed. Press Connect again.');
    }
  }
  throw signInError('VentaIQ sign-in expired. Press Connect again.');
}

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || body?.error_description || `${res.status} ${res.statusText}`;
    const err = new Error(Array.isArray(msg) ? msg.join(', ') : String(msg));
    err.status = res.status;
    throw err;
  }
  return body;
}

async function callTool(name, args) {
  const res = await authedFetch('/api/mcp', { jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } });
  if (res?.error) throw new Error(res.error.message || 'VentaIQ refused the request');
  const text = res?.result?.content?.find((c) => c.type === 'text')?.text ?? '';
  if (res?.result?.isError) {
    let msg = text;
    try {
      msg = JSON.parse(text)?.error || text;
    } catch {
      // plain text error
    }
    throw new Error(msg || 'VentaIQ could not save this');
  }
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

// Pages read today (the daily limit keeps capture at a person's pace).
async function bumpDailyCount(n) {
  const day = new Date().toISOString().slice(0, 10);
  const { daily } = await chrome.storage.local.get('daily');
  const cur = daily?.day === day ? daily.count : 0;
  const next = { day, count: cur + n };
  await chrome.storage.local.set({ daily: next });
  return next.count;
}

async function dailyCount() {
  const day = new Date().toISOString().slice(0, 10);
  const { daily } = await chrome.storage.local.get('daily');
  return daily?.day === day ? daily.count : 0;
}

// ── Who may ask what ──
// Only this extension (never another extension or a web page). Extension pages (the side panel)
// may send every message. A content script may send only the types of an explicit set below,
// only from the top frame of an https page, and only from the sites that set belongs to. Every other
// type from a content script is refused (default deny).
const EXTENSION_ORIGIN = chrome.runtime.getURL('');
const fromExtensionPage = (sender) =>
  sender?.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(EXTENSION_ORIGIN);
// The asking document's own address (sender.url), not the tab's: for a prerendered page the tab still
// shows the previous page.
const senderUrl = (sender) => sender?.url || sender?.tab?.url || '';
const senderHost = (sender) => {
  try {
    return new URL(senderUrl(sender)).hostname.toLowerCase();
  } catch {
    return '';
  }
};
// proposeRecipe / saveSource: "Teach this site with AI" runs in the panel only; a content script
// never writes a capture recipe. autopilotStatus / sourcesStatus / approvalList: the panel only
// (they fall under the default deny, listed here so the intent is plain).
const PAGE_ONLY = new Set([
  'connect',
  'disconnect',
  'saveSettings',
  'sourcesRefresh',
  'sourcesStatus',
  'autopilotStatus',
  'commentStart',
  'commentAdd',
  'liStart',
  'liAdd',
  'approvalList',
  'buyleadApprove',
  'buyleadApproveKey',
  'buyleadDecline',
  // 1.9.0 agent panel: the chat, starting and steering jobs, data sets and phone lookup.
  'chat',
  'whoami',
  'pageContext',
  'activityState',
  'listStart',
  'tabCommand',
  'jobControl',
  'aiReadTab',
  'datasetGet',
  'datasetImport',
  'lookupCreate',
  'lookupCancel',
  'lookupStatus',
  'proposeRecipe',
  'saveSource',
  // 1.10.0 Google Flow (spends the person's Google credits): never from a content script.
  'flowState',
  'flowPull',
  'flowConfirm',
  'flowDecline',
  'flowStop',
  // 1.8.0 side panel (browser hands): never from a content script.
  'pair',
  'deviceDisconnect',
  'holdDecide',
  'taskStart',
  'lookupStart',
  'panelState',
  'panelSessionStart',
  'panelSessionEnd',
  'panelTaskAnswer',
  'panelStop',
  'panelAskSupport',
  'panelLookup',
  'panelDebugger',
  'panelLanguage',
  'panelDismiss',
  'panelSiteAllowed',
]);
const INDIAMART_ONLY = new Set(['buyleadsEvaluate', 'buyleadReserve', 'buyleadResult', 'buyleadPause', 'buyleadAskApproval', 'buyleadToday', 'buyleadHistory', 'autopilotDiag']);

/** Bought BuyLeads for the live panel on the BuyLeads page (title, place, time, reason).
 *  period 'today' (default) or '7d': the panel shows today, yesterday or the last 7 days. */
async function buyleadToday(period) {
  const d = await callTool('list_buylead_decisions', { period: period === '7d' ? '7d' : 'today', status: 'bought', limit: 100 });
  const items = (d?.items || []).map((i) => {
    const c = i.card || {};
    return {
      title: i.title || c.title || '',
      city: i.city || '',
      state: i.state || '',
      boughtAt: i.boughtAt || null,
      reason: i.reason || '',
      buyMode: i.buyMode || null,
      decidedBy: i.decidedBy || null,
      leadId: i.leadId || null,
      category: c.category || '',
      postedAgo: c.postedAgo || '',
      buys: c.buys || '',
      engagement: c.engagement || '',
      memberSince: c.memberSince || '',
      gstVerified: !!c.gstVerified,
      catalogView: !!c.catalogView,
      available: Array.isArray(c.available) ? c.available : [],
      details: c.details && typeof c.details === 'object' ? c.details : {},
    };
  });
  return { items, summary: d?.summary || null };
}

/**
 * The panel's history, read from VentaIQ (so a Chrome or PC restart loses nothing): every BuyLead
 * card checked with its verdict and reason, and every BuyLeads page check the extension reported.
 * since / until are epoch ms (the panel picks today, yesterday or the last 7 days).
 */
async function buyleadHistory(since, until) {
  const from = Number(since) || Date.now() - 86_400_000;
  const to = Number(until) || Date.now();
  // Always 7d, cut here by the panel's own (local) day: VentaIQ's "today" may start at another hour.
  const decisions = [];
  for (let page = 1; page <= 6; page++) {
    const d = await callTool('list_buylead_decisions', { period: '7d', page, limit: 100 });
    const items = d?.items || [];
    decisions.push(...items);
    const oldest = items.length ? Date.parse(items[items.length - 1].createdAt) : 0;
    if (items.length < 100 || oldest < from) break;
  }
  // Page checks: managers can read them; for anyone else the decisions alone are the history.
  const runs = await callTool('list_capture_runs', { limit: 200 }).catch(() => null);
  const events = [];
  for (const i of decisions) {
    const at = Date.parse(i.createdAt);
    if (!(at >= from && at < to)) continue;
    events.push({
      at,
      kind: 'decision',
      verdict: i.verdict,
      status: i.status,
      title: i.title || i.card?.title || '',
      place: [i.city, i.state].filter(Boolean).join(', '),
      reason: i.reason || '',
      decidedBy: i.decidedBy || '',
      boughtAt: i.boughtAt ? Date.parse(i.boughtAt) : null,
      failReason: i.failReason || '',
    });
  }
  for (const r of runs?.items || []) {
    if (r.site !== 'indiamart' || r.kind !== 'buylead') continue;
    const at = Date.parse(r.createdAt);
    if (!(at >= from && at < to)) continue;
    events.push({ at, kind: 'check', read: r.read || 0, failed: r.failed || 0, broken: !!r.readerBroken, error: r.error || '' });
  }
  events.sort((a, b) => b.at - a.at);
  return { events, checksKnown: !!runs };
}
const SOCIAL_HOSTS = /^(www\.instagram\.com|www\.facebook\.com|web\.facebook\.com)$/;
const SOCIAL_ONLY = new Set(['commentCurrent', 'commentNext', 'commentPosted', 'commentSkip', 'commentRedraft', 'commentStop']);
// LinkedIn outreach box (linkedin.js): only from www.linkedin.com. Start / Add run in the panel only.
const LINKEDIN_ONLY = new Set([
  'liCurrent',
  'liNext',
  'liSent',
  'liSkip',
  'liMarkAccepted',
  'liMessaged',
  'liRedraft',
  'liSetProfile',
  'liDraftMessage',
  'liLookup',
  'liAccepted',
  'liStop',
  'liText',
  'liSaveLists',
  'liSaveProspects',
  'liContactInfo',
]);
// What each kind of capture page may ask for (default deny for everything else).
// The IndiaMART page (indiamart-content.js; its buylead* types are INDIAMART_ONLY above): its own
// purchase-in-progress key (imPending) and the run report / version gate.
// agentEvent: what the page does, for the panel's activity list; openPanel: the pill's click.
const INDIAMART_TYPES = new Set(['kvGet', 'kvSet', 'kvRemove', 'captureRun', 'captureGate', 'status', 'agentEvent', 'openPanel']);
// StoneContact (sites/stonecontact.js + content.js): the vendor panel only. No recipe, list or detail
// types (recipeFor, saveRows, saveDetail, fetchDetail, clickInPage): StoneContact has no recipe.
const STONECONTACT_TYPES = new Set([
  'kvGet',
  'kvSet',
  'kvRemove',
  'setImportAs',
  'status',
  'countPages',
  'aiRead',
  'import',
  'captureRun',
  'captureGate',
  'agentEvent',
  'openPanel',
]);
// A recipe site the person allowed in Chrome (recipe-boot.js, sites/recipe-reader.js, content.js,
// list-capture.js): the recipe, list and detail types too.
const RECIPE_SITE_TYPES = new Set([
  ...STONECONTACT_TYPES,
  'recipeFor',
  'saveRows',
  'saveDetail',
  'fetchDetail',
  'clickInPage',
]);
const BUILT_IN_SENDER_TYPES = new Map([
  ['seller.indiamart.com', INDIAMART_TYPES],
  ['www.stonecontact.com', STONECONTACT_TYPES],
]);

/** A host of a recipe VentaIQ sent, which the person allowed in Chrome (the cached list; no network unless empty). */
async function grantedRecipeHost(host) {
  host = String(host || '').toLowerCase();
  if (!host || BUILT_IN_HOSTS.test(host)) return false;
  const { sources } = await chrome.storage.local.get('sources');
  const items = Array.isArray(sources?.items) ? sources.items : await loadSources(false);
  if (!items.some((r) => (r.recipe?.hosts || []).some((h) => String(h).toLowerCase() === host))) return false;
  return chrome.permissions.contains({ origins: [originOf(host)] });
}

// A prerendered page (Chrome loads a likely next page before it is shown) runs content scripts in its
// own top frame, which has a frameId other than 0. MessageSender does not say whether a frame is the
// outermost one, so ask the document itself (by documentId, which also reaches a prerendered page).
// Any doubt is a no. Cached per document: a prerendered page sends a few messages before it is shown.
const outermostDocs = new Map();
async function isOutermostPrerender(sender) {
  if (sender.documentLifecycle !== 'prerender' || !sender.documentId || !Number.isInteger(sender.tab?.id)) return false;
  if (outermostDocs.has(sender.documentId)) return outermostDocs.get(sender.documentId);
  let top = false;
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      func: () => window === window.top,
    });
    top = r?.result === true;
  } catch {
    top = false;
  }
  if (outermostDocs.size > 50) outermostDocs.clear();
  outermostDocs.set(sender.documentId, top);
  return top;
}

async function checkSender(type, sender) {
  if (sender?.id !== chrome.runtime.id) return false;
  if (fromExtensionPage(sender)) return true;
  // From here on: a content script in a web page.
  if (typeof type !== 'string' || PAGE_ONLY.has(type)) return false;
  // Every content script of this extension runs in the top frame only: the shown page (frameId 0) or
  // a prerendered page's own top frame. Sub-frames are refused.
  if (sender.frameId !== 0 && !(await isOutermostPrerender(sender))) return false;
  let u;
  try {
    u = new URL(senderUrl(sender));
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (VentaiqSiteRules.check(u.href)?.category === 'never') return false;
  if (INDIAMART_ONLY.has(type)) return host === 'seller.indiamart.com';
  // The panel also reads the comment session; content scripts only on Instagram / Facebook.
  if (SOCIAL_ONLY.has(type)) return SOCIAL_HOSTS.test(host);
  if (LINKEDIN_ONLY.has(type)) return host === 'www.linkedin.com';
  const builtIn = BUILT_IN_SENDER_TYPES.get(host);
  if (builtIn) return builtIn.has(type);
  if (RECIPE_SITE_TYPES.has(type)) {
    if (VentaiqSiteRules.hostBlockReason(host)) return false;
    return grantedRecipeHost(host);
  }
  return false;
}

// Data content scripts keep between pages (they cannot read storage.local themselves).
const KV_KEYS = new Set(['seen', 'listJob', 'imPending', 'detailBotChecks']);
// imPending (a purchase in progress, which holds the autopilot reload) belongs to the IndiaMART page
// only; the other keys to the capture panels only.
function kvAllowed(key, sender) {
  if (!KV_KEYS.has(key)) return false;
  if (fromExtensionPage(sender)) return true;
  const host = senderHost(sender);
  if (!host) return false;
  return (key === 'imPending') === (host === 'seller.indiamart.com');
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const _sender = sender;
  // The pill's click and a card's "Buy with VentaIQ" press open the panel on that tab. Chrome allows
  // this only while the person's click is still fresh, so it runs before anything waits. Opening the
  // panel changes nothing by itself; what the message may do is still checked below.
  if ((msg?.type === 'openPanel' || msg?.type === 'buyleadAskApproval') && sender?.id === chrome.runtime.id && Number.isInteger(sender.tab?.id)) {
    try {
      chrome.sidePanel?.open?.({ tabId: sender.tab.id })?.catch(() => undefined);
    } catch {
      // older Chrome: the person opens the panel with the toolbar button
    }
  }
  (async () => {
    if (!(await checkSender(msg?.type, sender).catch(() => false))) throw new Error('Not allowed from here.');
    switch (msg?.type) {
      case 'connect':
        await chrome.storage.session.remove(WHO_KEY).catch(() => undefined);
        return connect(msg.apiBase);
      case 'disconnect':
        // Disconnect also revokes this browser's device (browser hands) and deletes its key.
        await VentaiqBridge.disconnectDevice().catch(() => undefined);
        await chrome.storage.local.remove([...TOKEN_KEYS, 'signedOutAt']);
        await chrome.storage.session.remove(WHO_KEY).catch(() => undefined);
        return { connected: false };
      // ── 1.8.0 side panel (extension pages only: PAGE_ONLY) ──
      case 'panelState':
        return VentaiqBridge.state();
      case 'pair':
        return VentaiqBridge.pair(msg.name);
      case 'deviceDisconnect':
        return VentaiqBridge.disconnectDevice();
      case 'panelSessionStart':
        return VentaiqBridge.startSession({ tabId: msg.tabId, windowId: msg.windowId, origin: msg.origin });
      case 'panelSessionEnd':
        return VentaiqBridge.endSession('closed');
      case 'taskStart':
        return VentaiqBridge.startTask(msg.goal, msg.continueOf || null);
      case 'panelTaskAnswer':
        return VentaiqBridge.answerTask(msg.taskId, !!msg.accept);
      case 'holdDecide':
        return VentaiqBridge.decideHold({ holdId: msg.holdId, action: msg.action, seenFp: msg.seenFp, forSession: !!msg.forSession });
      case 'panelStop':
        return VentaiqBridge.panelStop();
      case 'panelAskSupport':
        return VentaiqBridge.askSupport(msg.taskId);
      case 'lookupStart':
        return VentaiqBridge.lookupControl('start', msg.jobId);
      case 'panelLookup':
        return VentaiqBridge.lookupControl(msg.action, String(msg.jobId || '').replace(/^lookup:/, ''));
      case 'panelDebugger':
        return VentaiqBridge.setDebugger(!!msg.on);
      case 'panelLanguage':
        return VentaiqBridge.setLanguage(msg.lang);
      case 'panelDismiss':
        return VentaiqBridge.dismissCard(msg.id);
      case 'panelSiteAllowed':
        return VentaiqBridge.siteAllowed(msg.origin);
      // ── 1.10.0 Google Flow (extension pages only: content scripts are refused by default) ──
      case 'flowState':
        return VentaiqFlow.state();
      case 'flowPull':
        await VentaiqFlow.pull('panel');
        return VentaiqFlow.state();
      case 'flowConfirm':
        return VentaiqFlow.confirm(String(msg.batchId || ''));
      case 'flowDecline':
        return VentaiqFlow.decline(String(msg.batchId || ''));
      case 'flowStop':
        return VentaiqFlow.stop();
      case 'kvGet': {
        const keys = (Array.isArray(msg.keys) ? msg.keys : []).filter((k) => kvAllowed(k, sender));
        return keys.length ? chrome.storage.local.get(keys) : {};
      }
      case 'kvSet': {
        const patch = Object.fromEntries(Object.entries(msg.values || {}).filter(([k]) => kvAllowed(k, sender)));
        // A list run belongs to the tab that wrote it (clickInPage presses only in that tab).
        if (patch.listJob && typeof patch.listJob === 'object' && Number.isInteger(sender.tab?.id)) patch.listJob = { ...patch.listJob, tabId: sender.tab.id };
        if (Object.keys(patch).length) await chrome.storage.local.set(patch);
        return { ok: true };
      }
      case 'kvRemove': {
        const keys = (Array.isArray(msg.keys) ? msg.keys : []).filter((k) => kvAllowed(k, sender));
        if (keys.length) await chrome.storage.local.remove(keys);
        return { ok: true };
      }
      // The capture panel's "Save as" select (the only setting a page may change).
      case 'setImportAs':
        if (msg.importAs === 'vendor' || msg.importAs === 'lead') await chrome.storage.local.set({ importAs: msg.importAs });
        return { ok: true };
      case 'status': {
        const s = await getSettings();
        return {
          connected: !!s.token && s.tokenApiBase === s.apiBase,
          apiBase: s.apiBase,
          callTask: s.callTask,
          dailyLimit: s.dailyLimit,
          delaySeconds: s.delaySeconds,
          importAs: s.importAs,
          tags: s.tags,
          today: await dailyCount(),
          appBase: appBaseOf(s.apiBase),
          signedOutAt: (await chrome.storage.local.get('signedOutAt')).signedOutAt || null,
        };
      }
      case 'saveSettings': {
        const patch = {};
        if (typeof msg.apiBase === 'string') {
          const base = msg.apiBase.trim() ? allowedApiBase(msg.apiBase) : DEFAULTS.apiBase;
          if (!base) throw new Error('Unknown VentaIQ address. Use https://api.ventaiq.ai.');
          patch.apiBase = base;
        }
        if (typeof msg.callTask === 'boolean') patch.callTask = msg.callTask;
        if (Number.isFinite(msg.dailyLimit)) patch.dailyLimit = Math.max(10, Math.min(1000, Math.round(msg.dailyLimit)));
        if (msg.importAs === 'vendor' || msg.importAs === 'lead') patch.importAs = msg.importAs;
        if (typeof msg.tags === 'string') patch.tags = msg.tags.slice(0, 500);
        if (Number.isFinite(msg.delaySeconds)) patch.delaySeconds = Math.max(8, Math.min(60, Math.round(msg.delaySeconds)));
        await chrome.storage.local.set(patch);
        return { ok: true };
      }
      case 'countPages':
        return { today: await bumpDailyCount(Number(msg.n) || 1) };
      case 'import': {
        const s = await getSettings();
        const tags = String(s.tags || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 9);
        return callTool('import_vendors', {
          site: msg.site,
          vendors: msg.vendors.map(({ aiRead, ...v }) => v),
          importAs: msg.importAs === 'lead' ? 'lead' : 'vendor',
          tags: msg.aiRead ? [...tags, 'Read by AI'].slice(0, 10) : tags,
          callTask: !!s.callTask,
        });
      }
      // IndiaMART BuyLeads: verdicts, then reserve → click → result (the daily limit lives in VentaIQ).
      case 'buyleadsEvaluate':
        return callTool('evaluate_buyleads', { cards: msg.cards });
      // A person's Buy press: approved on the panel's confirm card (below), never a flag from the page.
      case 'buyleadReserve': {
        const approvalToken = await takeApproval(msg.key);
        return callTool('reserve_buylead_purchase', { key: msg.key, ...(approvalToken ? { approvalToken } : {}) });
      }
      case 'buyleadAskApproval':
        return askApproval(sender.tab?.id, msg.key, msg.summary);
      case 'approvalList':
        return approvalList();
      case 'buyleadApprove':
        return approveBuy(msg.id);
      case 'buyleadApproveKey':
        return approveBuyKey(msg.tabId, msg.key);
      case 'buyleadDecline':
        return declineBuy(msg.id);
      case 'buyleadResult':
        return callTool('record_buylead_purchase', { key: msg.key, bought: !!msg.bought, message: msg.message || undefined });
      case 'buyleadToday':
        return buyleadToday(msg.period);
      case 'buyleadHistory':
        return buyleadHistory(msg.since, msg.until);
      case 'autopilotDiag':
        return chrome.storage.local.get(['autopilotDiag', 'autopilotTickAt', 'autopilotNextRunAt', 'autopilotNote']);
      // Something unclear happened while buying: stop the autopilot until a person looks.
      // What a session read and saved, and whether a site reader broke (shown on the Web capture page).
      case 'captureRun':
        return callTool('report_capture_run', { ...msg.run, extensionVersion: chrome.runtime.getManifest().version });
      // May this version capture? Cached for 30 minutes so pages do not ask every time.
      case 'captureGate':
        return captureGate();
      // Sites read by recipe: the recipe of a host, and the sites that still need the person's OK.
      // A content script gets the recipe of its own page's host only; the panel may name a host.
      case 'recipeFor':
        return recipeForHost(fromExtensionPage(sender) ? msg.host : senderHost(sender));
      case 'sourcesStatus':
        return sourcesStatus();
      case 'sourcesRefresh':
        return refreshSources(true);
      case 'aiRead':
        return callTool('extract_capture_page', { url: msg.url, text: msg.text, site: msg.site });
      // List recipes: rows of one list page into a data set, and the site's own Next control.
      case 'saveRows':
        return callTool('save_capture_rows', {
          key: msg.key,
          label: msg.label,
          site: msg.site,
          url: msg.url,
          keyColumns: msg.keyColumns,
          rows: msg.rows,
          ...(Array.isArray(msg.detailUrls) ? { detailUrls: msg.detailUrls } : {}),
        });
      // Detail pages: what each row's page added (or why it could not be read), in batches of 10.
      case 'saveDetail':
        return callTool('save_capture_detail', { key: msg.key, items: msg.items });
      case 'fetchDetail':
        return fetchDetail(msg.url, _sender);
      // "Teach this site" (panel): the AI writes a recipe, nothing is saved. The answer is kept
      // for 30 minutes so a panel that closed while the AI worked can show it again.
      case 'proposeRecipe': {
        const args = {};
        for (const k of ['want', 'url', 'sampleUrls', 'pages', 'fields', 'listRecipeKey', 'pagerHint']) if (msg[k] !== undefined) args[k] = msg[k];
        const res = await callTool('propose_capture_recipe', args);
        await chrome.storage.local.set({ lastProposal: { at: Date.now(), host: msg.host || null, want: msg.want, result: res } });
        return res;
      }
      // Saves a recipe only when the person pressed Save on the panel's confirm card.
      case 'saveSource': {
        const blocked = (msg.recipe?.hosts || []).map((h) => VentaiqSiteRules.hostBlockReason(h)).find(Boolean);
        if (blocked) throw new Error(blocked);
        const res = await callTool('save_capture_source', { recipe: msg.recipe });
        await chrome.storage.local.remove('lastProposal');
        await refreshSources(true).catch(() => undefined);
        return res;
      }
      case 'clickInPage':
        return clickInPage(_sender, msg.runId);
      // ── 1.9.0 agent panel ──
      // What a page's script does, for the activity list. The tab is the sender's own; a page can
      // only speak for itself (its kind is fixed by its site).
      case 'agentEvent': {
        const ev = msg.event && typeof msg.event === 'object' ? { ...msg.event } : {};
        if (!fromExtensionPage(sender)) {
          ev.tabId = sender.tab?.id;
          const host = senderHost(sender);
          if (host === 'seller.indiamart.com') ev.kind = 'buylead';
          else if (!['list', 'detail', 'save'].includes(ev.kind)) ev.kind = 'save';
          if (ev.kind !== 'list' && ev.kind !== 'detail') ev.jobId = `${ev.kind}:${ev.tabId}`;
          else if (!/^list:[\w-]{1,60}$/.test(String(ev.jobId || ''))) ev.jobId = `list:${ev.tabId}`;
        }
        await VentaiqActivity.emit(ev);
        return { ok: true };
      }
      case 'openPanel':
        return { opened: true };
      case 'activityState':
        return VentaiqActivity.onPanelOpen();
      case 'whoami':
        return whoAmI();
      case 'pageContext':
        return VentaiqPageContext.read(msg.tabId, { recipeForHost });
      // The chat only proposes: every action it names still runs through the messages above and below.
      case 'chat':
        try {
          return await authedFetch('/api/mcp/capture/agent/chat', msg.body || {});
        } catch (err) {
          return { error: { status: err.status || 0, message: err.message || 'VentaIQ did not answer.' } };
        }
      case 'listStart':
        return listStart(msg.tabId, msg.maxPages);
      case 'tabCommand':
        return tabCommand(msg.tabId, msg.command, msg.args);
      case 'jobControl':
        return jobControl(msg.jobId, msg.action, msg.morePages);
      case 'aiReadTab':
        return aiReadTab(msg.tabId);
      case 'datasetGet':
        return callTool('get_capture_dataset', { key: String(msg.key || ''), limit: Math.max(1, Math.min(50, Number(msg.limit) || 5)) });
      case 'datasetImport': {
        const args = { key: String(msg.key || ''), mapping: msg.mapping && typeof msg.mapping === 'object' ? msg.mapping : {}, dryRun: msg.dryRun === true };
        if (Array.isArray(msg.tags) && msg.tags.length) args.tags = msg.tags.map((t) => String(t).slice(0, 60)).slice(0, 10);
        if (Number.isFinite(msg.limit)) args.limit = Math.max(1, Math.min(2000, Math.round(msg.limit)));
        return callTool('import_capture_dataset', args);
      }
      case 'lookupCreate': {
        const args = { datasetKey: String(msg.datasetKey || ''), nameColumn: String(msg.nameColumn || '') };
        if (msg.cityColumn) args.cityColumn = String(msg.cityColumn);
        if (Array.isArray(msg.sources) && msg.sources.length) args.sources = msg.sources.filter((x) => ['google', 'justdial', 'indiamart'].includes(x));
        if (Number.isFinite(msg.limitRows)) args.limitRows = Math.max(1, Math.round(msg.limitRows));
        const res = await callTool('start_phone_lookup', args);
        VentaiqBridge.pull('lookup').catch(() => undefined);
        return res;
      }
      case 'lookupCancel': {
        const lookupId = String(msg.jobId || '').replace(/^lookup:/, '');
        const res = await callTool('cancel_phone_lookup', { jobId: lookupId });
        await VentaiqActivity.emit({ jobId: `lookup:${lookupId}`, kind: 'lookup', code: 'lookup.cancelled', state: 'stopped', text: 'Phone lookup stopped. Numbers already found stay in the data set.' });
        VentaiqBridge.pull('lookup').catch(() => undefined);
        return res;
      }
      case 'lookupStatus':
        return callTool('get_phone_lookup_jobs', {});
      case 'buyleadPause':
        return callTool('pause_buylead_autopilot', {});
      case 'autopilotStatus':
        return (await chrome.storage.local.get(['autopilot', 'autopilotNote', 'autopilotNextRunAt'])) || {};
      // Comment queue: VentaIQ drafts, the person presses the site's own Post button.
      case 'commentStart':
        return commentStart(msg.tabId, msg.platform);
      case 'commentCurrent':
        return commentCurrent(_sender?.tab?.id);
      case 'commentNext':
        return commentOpenNext(_sender?.tab?.id);
      case 'commentPosted':
        return commentFinish(msg.id, 'posted', msg.text, msg.author);
      case 'commentSkip':
        return commentFinish(msg.id, 'skipped', null, msg.author);
      case 'commentRedraft':
        return commentRedraft(msg.id);
      case 'commentStop':
        await chrome.storage.local.remove('commentSession');
        return { stopped: true };
      case 'commentAdd':
        return commentAdd(msg);
      // LinkedIn outreach: VentaIQ writes the note, the person presses LinkedIn's own Send.
      case 'liStart':
        return liStart(msg.tabId);
      case 'liCurrent':
        return liCurrent(_sender?.tab?.id);
      case 'liNext':
        return liOpenNext(_sender?.tab?.id);
      case 'liSent':
        return liMark(msg.id, 'sent', msg.text);
      case 'liSkip':
        return liMark(msg.id, 'skipped');
      case 'liMarkAccepted':
        return callTool('mark_linkedin_person', { id: msg.id, result: 'accepted' });
      case 'liMessaged':
        return callTool('mark_linkedin_person', { id: msg.id, result: 'messaged', text: msg.text });
      case 'liRedraft':
        return liUpdate(await callTool('redraft_linkedin_note', { id: msg.id }), msg.id);
      case 'liSetProfile':
        return liUpdate(await callTool('set_linkedin_profile', { id: msg.id, url: msg.url }), msg.id);
      case 'liDraftMessage':
        return callTool('draft_linkedin_message', { id: msg.id });
      case 'liLookup':
        return callTool('get_linkedin_person', { profileUrl: msg.url });
      case 'liAccepted':
        return callTool('mark_linkedin_accepted', { profileUrls: msg.urls });
      case 'liStop':
        await chrome.storage.local.remove('linkedinSession');
        return { stopped: true };
      case 'liAdd':
        return liAdd(msg);
      // People search → Prospecting (linkedin.js "Save to Prospecting").
      case 'liText':
        return liSaveText();
      case 'liSaveLists':
        return callTool('list_linkedin_prospect_lists', {});
      case 'liContactInfo':
        return callTool('save_linkedin_contact_info', {
          profileUrl: String(msg.url || ''),
          emails: (Array.isArray(msg.emails) ? msg.emails : []).slice(0, 5).map(String),
          phones: (Array.isArray(msg.phones) ? msg.phones : []).slice(0, 3).map(String),
        });
      case 'liSaveProspects':
        return callTool('save_linkedin_prospects', {
          ...(msg.listId ? { listId: String(msg.listId) } : { listName: String(msg.listName || '').slice(0, 200) }),
          people: (Array.isArray(msg.people) ? msg.people : []).slice(0, 25),
        });
      default:
        throw new Error('Unknown request');
    }
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});


// ── Autopilot: keep a BuyLeads tab fresh by itself (inside the owner's hours) ──
// An alarm wakes this worker every minute. It asks VentaIQ (rarely) whether a session should run,
// then refreshes the pinned BuyLeads tab at a jittered interval. The tab's content script does the
// reading and buying; the daily limit, hours and pause all live in VentaIQ.

const BUYLEADS_URL = 'https://seller.indiamart.com/bltxn/';
const BUYLEADS_MATCH = 'https://seller.indiamart.com/bltxn*';
const CHECK_AGAIN_MS = 5 * 60_000;

/** What the last autopilot tick did (read by the BuyLeads page as data-viq-ap, for checks). */
function apDiag(step, extra = {}) {
  return chrome.storage.local.set({ autopilotDiag: { at: Date.now(), step, ...extra } }).catch(() => undefined);
}
async function autopilotTick() {
  const s = await getSettings();
  if (!s.token || s.tokenApiBase !== s.apiBase) return apDiag('no-token');
  const st = await chrome.storage.local.get(['autopilotNextRunAt', 'viqTabId', 'imPending']);
  const now = Date.now();
  await chrome.storage.local.set({ autopilotTickAt: now });
  if (st.autopilotNextRunAt && now < st.autopilotNextRunAt) return;
  // Never reload in the middle of a purchase.
  if (st.imPending?.at && now - st.imPending.at < 3 * 60_000) return apDiag('purchase');

  let settings;
  try {
    settings = await callTool('get_buylead_settings', {});
  } catch (e) {
    await chrome.storage.local.set({ autopilotNextRunAt: now + CHECK_AGAIN_MS });
    return apDiag('settings-error', { error: String(e?.message || e).slice(0, 120) });
  }
  const ap = settings?.autopilot;
  await chrome.storage.local.set({
    autopilot: ap
      ? { level: ap.level, paused: ap.paused, pauseReason: ap.pauseReason, withinHours: ap.withinHours, scheduleOn: ap.scheduleOn, at: now }
      : null,
  });
  if (!ap?.shouldRun) {
    await chrome.storage.local.set({ autopilotNextRunAt: now + CHECK_AGAIN_MS });
    return apDiag('not-run');
  }

  // The tab we opened before: still on BuyLeads, or sent to a sign-in page?
  let tab = null;
  if (st.viqTabId) tab = await chrome.tabs.get(st.viqTabId).catch(() => null);
  const onBuyLeads = (t) => !!t?.url && /seller\.indiamart\.com\/bltxn/.test(t.url);
  const signInPage = (t) => !!t?.url && /login|signin|sign-in|logout|otp|my\.indiamart\.com/i.test(t.url);
  // Our tab now shows another page that is not a sign-in (Lead Manager after a purchase, a page a
  // person or another tool opened): not signed out. Take a BuyLeads tab (pinned first) or open one.
  if (tab && !onBuyLeads(tab) && !signInPage(tab)) {
    if (/seller\.indiamart\.com/.test(tab.url || '')) await chrome.tabs.update(tab.id, { url: BUYLEADS_URL });
    else {
      tab = null;
      await chrome.storage.local.remove('viqTabId');
    }
  }
  if (!tab) {
    const all = await chrome.tabs.query({ url: BUYLEADS_MATCH });
    tab = all.find((t) => t.pinned) || all[0] || null;
  }
  let note = '';
  if (tab && signInPage(tab)) {
    // Signed out of IndiaMART: do not open more tabs, wait for the person.
    note = 'Signed out of IndiaMART. Sign in on the pinned BuyLeads tab and the autopilot continues.';
  } else if (tab && !onBuyLeads(tab)) {
    // Just sent back to BuyLeads above: it loads by itself.
  } else if (tab) {
    // Chrome's Memory Saver must not put the unattended BuyLeads tab to sleep.
    if (tab.autoDiscardable !== false) await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => undefined);
    await chrome.tabs.reload(tab.id);
  } else {
    const created = await chrome.tabs.create({ url: BUYLEADS_URL, pinned: true, active: false });
    await chrome.tabs.update(created.id, { autoDiscardable: false }).catch(() => undefined);
    await chrome.storage.local.set({ viqTabId: created.id });
  }
  await apDiag(note ? 'signed-out' : tab ? 'reload' : 'opened', {
    tab: tab ? { id: tab.id, url: (tab.url || '').slice(0, 80), pinned: tab.pinned, active: tab.active, discarded: tab.discarded, frozen: tab.frozen, status: tab.status } : null,
  });
  const every = Math.max(5, ap.scheduleEveryMin || 15) * 60_000;
  // A loose, human-like rhythm (about 3.5 to 7.5 minutes at a 5-minute setting), not a fixed beat.
  const jitter = 0.7 + Math.random() * 0.8;
  await chrome.storage.local.set({
    autopilotNote: note,
    // Signed out: look again in 10 minutes (no new tab is opened, it only checks the tab's address).
    autopilotNextRunAt: now + (note ? 10 * 60_000 : Math.round(every * jitter)),
  });
}

function startAutopilotAlarm() {
  chrome.alarms.create('viqAutopilot', { periodInMinutes: 1 });
  // 1.8.0: the browser-hands pull (viqCommands) and the phone lookup job (viqLookup), every minute.
  VentaiqBridge.startAlarms();
  // 1.9.0: the toolbar button opens the agent panel on the right of the page (there is no popup).
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => undefined);
  // Every minute: a list run whose page stopped answering asks for the person.
  chrome.alarms.create('viqWatch', { periodInMinutes: 1 });
  // 1.10.0: Google Flow jobs for the Video Studio (VentaIQ also nudges over the socket).
  VentaiqFlow.startAlarm();
}
// Also on every worker start, so an update that did not fire onInstalled here still opens the panel.
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => undefined);
chrome.runtime.onInstalled.addListener(startAutopilotAlarm);
chrome.runtime.onStartup.addListener(startAutopilotAlarm);
// Chrome may drop alarms on a restart, and onStartup does not always reach the worker: on every
// worker start, put back the autopilot alarm if it is gone (only then, so its rhythm is kept).
chrome.alarms.get('viqAutopilot').then((a) => {
  if (!a) startAutopilotAlarm();
}).catch(() => undefined);
// After a Chrome or PC restart the first tick runs at once, not after an old wait from before.
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.remove('autopilotNextRunAt').then(() => autopilotTick()).catch(() => undefined);
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'viqAutopilot') autopilotTick().catch(() => undefined);
  if (alarm.name === 'viqWatch') VentaiqActivity.watchdog().catch(() => undefined);
});
chrome.tabs.onRemoved.addListener((tabId) => VentaiqActivity.onTabClosed(tabId).catch(() => undefined));

// ── Dev self-reload (unpacked installs only; store installs never run this) ──
// Writing a new value into dev-reload-stamp.txt makes the extension reload itself within a
// minute, so code edits go live on an unattended PC without clicking Reload. After a reload the
// BuyLeads tabs still run the old, orphaned content script, so they are reloaded once.
const DEV_STAMP_FILE = 'dev-reload-stamp.txt';
async function isDevInstall() {
  try {
    return (await chrome.management.getSelf()).installType === 'development';
  } catch {
    return false;
  }
}
async function purchaseInProgress() {
  const { imPending } = await chrome.storage.local.get('imPending');
  return !!(imPending?.at && Date.now() - imPending.at < 3 * 60_000);
}
async function devReloadCheck() {
  if (await purchaseInProgress()) return;
  let stamp;
  try {
    const res = await fetch(chrome.runtime.getURL(DEV_STAMP_FILE), { cache: 'no-store' });
    if (!res.ok) return;
    stamp = (await res.text()).trim();
  } catch {
    return; // no stamp file: nothing to do
  }
  if (!stamp) return;
  const { devReloadStamp } = await chrome.storage.local.get('devReloadStamp');
  if (devReloadStamp === stamp) return;
  await chrome.storage.local.set({ devReloadStamp: stamp });
  // The first stamp seen only gets remembered; a changed one reloads.
  if (devReloadStamp !== undefined) chrome.runtime.reload();
}
async function devReloadBuyLeadTabs() {
  // Once per extension load (storage.session is emptied by a reload).
  const { devTabsReloaded } = await chrome.storage.session.get('devTabsReloaded');
  if (devTabsReloaded) return;
  if (await purchaseInProgress()) return; // try again on the next alarm
  await chrome.storage.session.set({ devTabsReloaded: true });
  const tabs = await chrome.tabs.query({ url: BUYLEADS_MATCH });
  for (const t of tabs) await chrome.tabs.reload(t.id).catch(() => undefined);
}
isDevInstall().then((dev) => {
  if (!dev) return;
  chrome.alarms.create('viqDevReload', { periodInMinutes: 1 });
  devReloadBuyLeadTabs().catch(() => undefined);
  devReloadCheck().catch(() => undefined);
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'viqDevReload') return;
  devReloadBuyLeadTabs().catch(() => undefined);
  devReloadCheck().catch(() => undefined);
});


// ── Version gate ──
function cmpVersion(a, b) {
  const p = (v) => (String(v || '').match(/^(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
  const x = p(a);
  const y = p(b);
  if (!x.length) return -1;
  if (!y.length) return 1;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

async function captureGate() {
  const { gate } = await chrome.storage.local.get('gate');
  if (gate && Date.now() - gate.at < 30 * 60_000) return gate;
  const version = chrome.runtime.getManifest().version;
  let next = { version, blocked: false, updateNeeded: false, latest: null, at: Date.now() };
  try {
    const h = await callTool('get_capture_health', { days: 1 });
    next = {
      version,
      blocked: cmpVersion(version, h.minVersion) < 0,
      updateNeeded: cmpVersion(version, h.latestVersion) < 0,
      latest: h.latestVersion,
      at: Date.now(),
    };
  } catch {
    // Offline or signed out: do not block; the next call asks again.
    next.at = Date.now() - 25 * 60_000;
  }
  await chrome.storage.local.set({ gate: next });
  return next;
}


// Presses the next-page control in the page's own world, so javascript: links (ASP.NET __doPostBack)
// run as if a person clicked them. Only in the document that asked (its documentId, so a prerendered
// page never clicks in the page the tab shows), and only when all of this holds:
//   (a) the page's host has a saved recipe with a list, on a site the person allowed (checkSender
//       already refused every other site and the never-touch list);
//   (b) a list run is going on, with this run id, in this very tab;
//   (c) the element carries this run's mark (data-viq-next="<runId>", set by list-capture.js on the
//       control sites/pager-detect.js found) and is a link, a button or an input;
//   (d) a javascript: link is a GridView page link and nothing else
//       (__doPostBack('<id>','Page$<n>' | 'Page$Next')); an http(s) link stays on the page's origin.
// Anything else is refused.
async function clickInPage(sender, runId) {
  const tabId = sender?.tab?.id;
  if (!tabId || typeof runId !== 'string' || !/^[\w-]{6,60}$/.test(runId)) return { clicked: false };
  const pageUrl = senderUrl(sender);
  if (!pageUrl) throw new Error('This tab cannot be used.');
  const blocked = VentaiqSiteRules.blockReason(pageUrl);
  if (blocked) throw new Error(blocked);
  const page = new URL(pageUrl);
  const host = page.hostname.toLowerCase();
  const recipe = await recipeForHost(host);
  if (!recipe?.list?.rows) throw new Error('This site has no list recipe.');
  const { listJob } = await chrome.storage.local.get('listJob');
  if (!listJob || !listJob.running || listJob.runId !== runId || listJob.tabId !== tabId || String(listJob.host || '').toLowerCase() !== page.host.toLowerCase()) {
    throw new Error('No list capture is running in this tab.');
  }
  const target = sender.documentId ? { tabId, documentIds: [sender.documentId] } : { tabId, frameIds: [0] };
  const [res] = await chrome.scripting.executeScript({
    target,
    world: 'MAIN',
    args: [runId, host, VentaiqPager.POSTBACK_RE.source],
    func: (mark, expectedHost, postbackSource) => {
      // The page moved to another site since the check: do nothing.
      if (location.hostname.toLowerCase() !== expectedHost) return { clicked: false, why: 'moved' };
      const el = document.querySelector(`[data-viq-next="${mark}"]`);
      if (!el) return { clicked: false, why: 'gone' };
      const tag = el.tagName.toLowerCase();
      if (tag !== 'a' && tag !== 'button' && tag !== 'input') return { clicked: false, why: 'element' };
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { clicked: false, why: 'disabled' };
      const href = (el.getAttribute('href') || '').trim();
      if (/^javascript:/i.test(href)) {
        if (!new RegExp(postbackSource, 'i').test(href)) return { clicked: false, why: 'link' };
      } else if (href && href !== '#') {
        let u;
        try {
          u = new URL(href, location.href);
        } catch {
          return { clicked: false, why: 'link' };
        }
        if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.origin !== location.origin) return { clicked: false, why: 'link' };
      }
      el.removeAttribute('data-viq-next');
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { clicked: true };
    },
  });
  const out = res?.result || { clicked: false };
  if (!out.clicked && out.why === 'link') throw new Error('The next-page link on this page is not one VentaIQ may press.');
  return { clicked: !!out.clicked };
}

// ── 1.9.0 agent panel: starting and steering work in a tab ──
const appBaseOf = (apiBase) => (apiBase === DEV_API_BASE ? 'http://localhost:3000' : String(apiBase || DEFAULTS.apiBase).replace('//api.', '//app.'));
// The scripts of a recipe site (the same list the registered content script uses).
const RECIPE_FILES = ['sites/pager-detect.js', 'sites/recipe-reader.js', 'recipe-boot.js', 'content.js', 'list-capture.js'];

/** The web page of a tab, refused for never-touch and guide-only pages. */
async function tabPage(tabId) {
  const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab?.url || !/^https?:\/\//.test(tab.url)) throw new Error("Open the site's page in this tab first.");
  const blocked = VentaiqSiteRules.blockReason(tab.url) || VentaiqSiteRules.hostBlockReason(new URL(tab.url).hostname);
  if (blocked) throw new Error(blocked);
  return { tab, host: new URL(tab.url).hostname.toLowerCase(), origin: new URL(tab.url).origin };
}

/** Sends a command to the capture script of a tab; on a recipe site that has none yet, loads it first. */
async function tabSend(tabId, message, recipeSite) {
  let res = await chrome.tabs.sendMessage(tabId, message).catch(() => null);
  if (!res && recipeSite) {
    await chrome.scripting.insertCSS({ target: { tabId, frameIds: [0] }, files: ['content.css'] }).catch(() => undefined);
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: RECIPE_FILES }).catch(() => undefined);
    res = await chrome.tabs.sendMessage(tabId, message).catch(() => null);
  }
  if (!res) throw new Error('This page did not answer. Reload the page and try again.');
  if (res.ok === false) throw new Error(res.error || 'This page could not do that.');
  return res.data !== undefined ? res.data : res;
}

async function recipeTab(tabId) {
  const page = await tabPage(tabId);
  const recipe = await recipeForHost(page.host);
  if (!recipe) throw new Error('This site has no recipe yet. Use "Teach this site" first.');
  if (!(await chrome.permissions.contains({ origins: [originOf(page.host)] }))) throw new Error(`Allow ${page.host} first.`);
  return { ...page, recipe };
}

/**
 * One list capture at a time: the run in progress is kept in one place (listJob), which the next-page
 * press is checked against. A second run in another tab would overwrite it and both would stop.
 */
async function otherListRun(tabId) {
  const { listJob } = await chrome.storage.local.get('listJob');
  if (!listJob || !listJob.running || !Number.isInteger(listJob.tabId) || listJob.tabId === tabId) return;
  const tab = await chrome.tabs.get(listJob.tabId).catch(() => null);
  const job = await VentaiqActivity.job(`list:${listJob.runId}`);
  // A run whose tab is gone, or that already ended or got stuck, does not block a new one.
  if (!tab || !job || !['running', 'waiting'].includes(job.state)) return;
  throw new Error(`A list capture is already running in another tab (${listJob.host || 'another site'}). Stop it or wait until it ends, then start this one.`);
}

async function listStart(tabId, maxPages) {
  await otherListRun(tabId);
  const page = await recipeTab(tabId);
  if (!page.recipe.list) throw new Error('This site has no list recipe yet. Use "Teach this list" first.');
  return tabSend(tabId, { type: 'listStart', maxPages: Math.max(1, Math.min(1000, Math.round(Number(maxPages) || 50))) }, true);
}

const SAVE_COMMANDS = new Set(['saveInfo', 'saveHere', 'saveAllHere', 'saveStop']);
const BUYLEAD_COMMANDS = new Set(['buyleadsInfo', 'buyleadsRecheck', 'buyleadsPicks', 'buyleadsAuto', 'buyleadsStop']);
const READ_COMMANDS = new Set(['readPost', 'readProfile']);
async function tabCommand(tabId, command, args) {
  const page = await tabPage(tabId);
  const extra = args && typeof args === 'object' ? args : {};
  if (BUYLEAD_COMMANDS.has(command)) {
    if (page.host !== 'seller.indiamart.com') throw new Error('Open your IndiaMART BuyLeads page first.');
    return tabSend(tabId, { type: command });
  }
  if (SAVE_COMMANDS.has(command)) {
    const msg = { type: command, ...(extra.importAs === 'lead' || extra.importAs === 'vendor' ? { importAs: extra.importAs } : {}), ...(extra.ai === true ? { ai: true } : {}) };
    if (page.host === 'www.stonecontact.com') return tabSend(tabId, msg);
    await recipeTab(tabId);
    return tabSend(tabId, msg, true);
  }
  if (READ_COMMANDS.has(command)) {
    const ok = command === 'readPost' ? SOCIAL_HOSTS.test(page.host) : page.host === 'www.linkedin.com';
    if (!ok) throw new Error('This page cannot be read for that.');
    return chrome.tabs.sendMessage(tabId, { type: command }).catch(() => null);
  }
  throw new Error('Unknown command.');
}

/** Stop / Pause / Resume of a job in the activity list. */
async function jobControl(jobId, action, morePages) {
  if (!['stop', 'pause', 'resume'].includes(action)) throw new Error('Unknown control.');
  const job = await VentaiqActivity.job(String(jobId || ''));
  if (!job) throw new Error('This job is not running any more.');
  if (job.kind === 'lookup') {
    const id = job.meta?.lookupJobId || String(jobId).replace(/^lookup:/, '');
    // Ending a lookup for good is the panel's "lookup.cancel" action, which asks the person first.
    if (action === 'stop') throw new Error('Stopping a phone lookup needs your yes in the VentaIQ panel.');
    return VentaiqBridge.lookupControl(action, id);
  }
  if (job.kind === 'hands') return action === 'stop' ? VentaiqBridge.panelStop() : { ok: true };
  // 1.10.0: a Google Flow clip stops for good (a Flow job cannot pause halfway).
  if (job.kind === 'flow') return action === 'stop' ? VentaiqFlow.stop() : { ok: true };
  const tab = Number.isInteger(job.tabId) ? await chrome.tabs.get(job.tabId).catch(() => null) : null;
  if (!tab) {
    await VentaiqActivity.emit({ jobId: job.jobId, kind: job.kind, code: 'job.tab_closed', level: 'warn', state: 'stopped', text: 'The tab was closed, so this stopped.', progress: job.progress, meta: job.meta });
    return { stopped: true };
  }
  if (job.kind === 'list' || job.kind === 'detail') {
    if (action === 'resume') {
      await otherListRun(tab.id);
      await recipeTab(tab.id);
      return tabSend(tab.id, { type: 'listResume', ...(Number(morePages) > 0 ? { morePages: Number(morePages) } : {}) }, true);
    }
    try {
      return await tabSend(tab.id, { type: action === 'pause' ? 'listPause' : 'listStop' });
    } catch {
      // The page's script is gone (the "stuck" case): end the run here so it never looks alive.
      const { listJob } = await chrome.storage.local.get('listJob');
      if (listJob && job.jobId === `list:${listJob.runId}`) await chrome.storage.local.set({ listJob: { ...listJob, running: false } });
      await VentaiqActivity.emit({ jobId: job.jobId, kind: job.kind, tabId: tab.id, code: 'list.ended', level: 'ok', state: 'stopped', text: 'Stopped by you.', vars: { reason: 'stopped', pages: job.progress?.page || 0 }, progress: job.progress, meta: job.meta });
      return { stopped: true };
    }
  }
  if (job.kind === 'buylead') return tabSend(tab.id, { type: 'buyleadsStop' });
  if (job.kind === 'save') return tabSend(tab.id, { type: 'saveStop' });
  return { ok: true };
}

/** "Read this page with AI" on any page the person allowed: the visible text only, never form values. */
async function aiReadTab(tabId) {
  const page = await tabPage(tabId);
  let text = '';
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      func: () => {
        const body = document.body ? document.body.cloneNode(true) : null;
        if (!body) return '';
        body.querySelectorAll('script, style, noscript, svg, iframe, input, textarea, select').forEach((n) => n.remove());
        return (body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 12000);
      },
    });
    text = String(r?.result || '');
  } catch {
    throw new Error(`Allow ${page.host} first, then try again.`);
  }
  if (text.length < 80) throw new Error('This page has too little text to read.');
  const url = page.tab.url.split('#')[0];
  await bumpDailyCount(1);
  const res = await callTool('extract_capture_page', { url, text, site: page.host });
  return { ...res, url, host: page.host };
}

// ── Sites read by recipe ──
// Recipes come from VentaIQ (Web capture → Sites). The person allows each site once (Chrome asks);
// then a content script is registered for it so the panel can capture there, no new release needed.
const BUILT_IN_HOSTS = /(^|\.)(stonecontact|indiamart)\.com$/i;

async function loadSources(force) {
  const { sources } = await chrome.storage.local.get('sources');
  if (!force && sources && Date.now() - sources.at < 10 * 60_000) return sources.items;
  let items = sources?.items || [];
  try {
    const res = await callTool('list_capture_sources', {});
    items = (res.items || []).filter((r) => r.recipe && !(r.recipe.hosts || []).every((h) => BUILT_IN_HOSTS.test(h)));
    await chrome.storage.local.set({ sources: { at: Date.now(), items } });
  } catch {
    // Offline or signed out: keep what we had.
  }
  return items;
}

const originOf = (host) => `https://${host}/*`;

async function refreshSources(force) {
  const items = await loadSources(force);
  const wanted = new Map();
  for (const r of items) {
    for (const host of r.recipe.hosts || []) {
      if (BUILT_IN_HOSTS.test(host)) continue;
      // Never-touch and guide-only sites get no content script, even when Chrome allows them.
      if (VentaiqSiteRules.hostBlockReason(host)) continue;
      // v3 ids: the pager detector joined the set (1.9.0), so older registrations are replaced.
      if (await chrome.permissions.contains({ origins: [originOf(host)] })) wanted.set(`viq-v3-${r.key}-${host}`.slice(0, 120), host);
    }
  }
  const have = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
  const ours = have.filter((s) => s.id.startsWith('viq-'));
  const stale = ours.filter((s) => !wanted.has(s.id)).map((s) => s.id);
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale }).catch(() => undefined);
  const haveIds = new Set(ours.map((s) => s.id));
  const add = [...wanted.entries()]
    .filter(([id]) => !haveIds.has(id))
    .map(([id, host]) => ({
      id,
      matches: [originOf(host)],
      js: RECIPE_FILES,
      css: ['content.css'],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    }));
  if (add.length) await chrome.scripting.registerContentScripts(add).catch(() => undefined);
  return sourcesStatus();
}

async function sourcesStatus() {
  const { sources } = await chrome.storage.local.get('sources');
  const out = [];
  for (const r of sources?.items || []) {
    const hosts = (r.recipe.hosts || []).filter((h) => !BUILT_IN_HOSTS.test(h));
    const granted = [];
    for (const h of hosts) granted.push(await chrome.permissions.contains({ origins: [originOf(h)] }));
    const blocked = hosts.map((h) => VentaiqSiteRules.hostBlockReason(h)).find(Boolean) || null;
    out.push({ key: r.key, label: r.label, hosts, allowed: !blocked && granted.length > 0 && granted.every(Boolean), blocked });
  }
  return out;
}

async function recipeForHost(host) {
  const items = await loadSources(false);
  const hit = items.find((r) => (r.recipe.hosts || []).includes(String(host).toLowerCase()));
  return hit ? hit.recipe : null;
}

chrome.runtime.onInstalled.addListener(() => refreshSources(true).catch(() => undefined));
chrome.runtime.onStartup.addListener(() => refreshSources(true).catch(() => undefined));
chrome.alarms.create('viqSources', { periodInMinutes: 30 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'viqSources') refreshSources(true).catch(() => undefined);
});


// ── Comment queue (Instagram / Facebook) ──
// The extension opens a queued post and puts the AI's comment in the comment box. It never presses
// Post: the person does, on the site itself. One session at a time, in one tab.

async function saveSession(patch) {
  const { commentSession } = await chrome.storage.local.get('commentSession');
  const next = { ...(commentSession || {}), ...patch, at: Date.now() };
  await chrome.storage.local.set({ commentSession: next });
  return next;
}

/** Ask VentaIQ for the next post and open it in the session tab. */
async function commentOpenNext(tabId) {
  const { commentSession } = await chrome.storage.local.get('commentSession');
  const res = await callTool('next_comment_post', commentSession?.platform ? { platform: commentSession.platform } : {});
  const tab = tabId ?? commentSession?.tabId;
  if (!res.item) {
    await saveSession({ active: false, item: null, today: res.today, limit: res.limit, message: res.message || 'Nothing to comment on right now.' });
    return res;
  }
  let useTab = tab ? await chrome.tabs.get(tab).catch(() => null) : null;
  if (useTab) await chrome.tabs.update(useTab.id, { url: res.item.permalink, active: true });
  else useTab = await chrome.tabs.create({ url: res.item.permalink, active: true });
  await saveSession({ active: true, tabId: useTab.id, item: res.item, today: res.today, limit: res.limit, draftError: res.draftError || null, message: null });
  return res;
}

async function commentStart(tabId, platform) {
  await chrome.storage.local.set({
    commentSession: { active: true, tabId: tabId ?? null, platform: platform === 'instagram' || platform === 'facebook' ? platform : null, at: Date.now() },
  });
  return commentOpenNext(tabId);
}

/** What the content script of a tab should show: the session's post, if this is the session tab. */
async function commentCurrent(tabId) {
  const { commentSession } = await chrome.storage.local.get('commentSession');
  if (!commentSession) return { active: false };
  return { ...commentSession, here: !!tabId && commentSession.tabId === tabId };
}

async function commentFinish(id, result, text, author) {
  const res = await callTool('mark_comment_post', { id, result, ...(text ? { text } : {}), ...(author ? { author } : {}) });
  await saveSession({ item: null, today: res.today ?? undefined, limit: res.limit ?? undefined });
  return res;
}

async function commentRedraft(id) {
  const res = await callTool('redraft_comment_post', { id });
  const { commentSession } = await chrome.storage.local.get('commentSession');
  if (commentSession?.item?.id === id) await saveSession({ item: res.item, draftError: res.draftError || null });
  return res;
}

/** Panel: add the post in this tab to the queue; open=true also starts commenting on it here. */
async function commentAdd(msg) {
  const added = await callTool('add_comment_post', { url: msg.url, ...(msg.caption ? { caption: msg.caption } : {}), ...(msg.author ? { author: msg.author } : {}) });
  if (!msg.open || !added.item) return added;
  const res = await callTool('claim_comment_post', { id: added.item.id });
  await chrome.storage.local.set({
    commentSession: { active: true, tabId: msg.tabId ?? null, platform: null, item: res.item, today: res.today, limit: res.limit, draftError: res.draftError || null, at: Date.now() },
  });
  if (msg.tabId) await chrome.tabs.sendMessage(msg.tabId, { type: 'commentRefresh' }).catch(() => undefined);
  return { ...added, opened: true };
}


// ── Buy approval ──
// "Buy with VentaIQ" on a card shows a confirm card in the VentaIQ panel. Only a press there (an
// extension page, not the IndiaMART page) asks VentaIQ for a single-use approval token
// (POST /api/mcp/capture/buylead-approval, 2 minutes). The token stays here and goes with the
// card's reserve_buylead_purchase; the page never sees it.

const APPROVAL_MS = 110_000;

async function askApproval(tabId, key, summary) {
  if (!tabId || typeof key !== 'string' || !key) throw new Error('Nothing to approve.');
  const id = randomString(12);
  const { buyRequests = {} } = await chrome.storage.session.get('buyRequests');
  const now = Date.now();
  for (const [k, r] of Object.entries(buyRequests)) if (now - r.at > 10 * 60_000 || (r.key === key && r.tabId === tabId)) delete buyRequests[k];
  buyRequests[id] = { key, tabId, at: now, summary: String(summary || '').slice(0, 400) };
  await chrome.storage.session.set({ buyRequests });
  // 1.9.0: no window. The panel shows a confirm card (an extension page, never the IndiaMART page);
  // when the panel is closed the toolbar button shows "!" until the person opens it.
  await VentaiqActivity.setAttention(`buy:${id}`, true);
  VentaiqBridge.panelPost({ type: 'approvals' });
  return { asked: true, panelOpen: VentaiqBridge.panelOpen() };
}

async function approvalList() {
  const { buyRequests = {} } = await chrome.storage.session.get('buyRequests');
  const now = Date.now();
  return Object.entries(buyRequests)
    .filter(([, r]) => now - r.at < 10 * 60_000)
    .map(([id, r]) => ({ id, key: r.key, tabId: r.tabId, summary: r.summary, at: r.at }));
}

async function dropRequest(id) {
  const { buyRequests = {} } = await chrome.storage.session.get('buyRequests');
  const r = buyRequests[id];
  delete buyRequests[id];
  await chrome.storage.session.set({ buyRequests });
  await VentaiqActivity.setAttention(`buy:${id}`, false);
  VentaiqBridge.panelPost({ type: 'approvals' });
  return r;
}

/** "Buy the AI picks" in the panel: one approval for one card, asked by the panel for each pick in turn. */
async function approveBuyKey(tabId, key) {
  if (!Number.isInteger(tabId) || typeof key !== 'string' || !key) throw new Error('Nothing to approve.');
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || !/^https:\/\/seller\.indiamart\.com\/bltxn/.test(tab.url)) throw new Error('Open your IndiaMART BuyLeads page first.');
  return approveFor({ key, tabId });
}

async function approveBuy(id) {
  const r = await dropRequest(id);
  if (!r) throw new Error('This Buy request has expired. Press Buy on the card again.');
  return approveFor(r);
}

async function approveFor(r) {
  const res = await authedFetch('/api/mcp/capture/buylead-approval', { key: r.key });
  if (res?.approvalToken) {
    const { buyApprovals = {} } = await chrome.storage.session.get('buyApprovals');
    buyApprovals[r.key] = { token: res.approvalToken, at: Date.now() };
    await chrome.storage.session.set({ buyApprovals });
  }
  await chrome.tabs.sendMessage(r.tabId, { type: 'buyleadApproved', key: r.key, alreadyBought: !!res?.alreadyBought }).catch(() => undefined);
  return { approved: true };
}

async function declineBuy(id) {
  const r = await dropRequest(id);
  // The page's "waits for your yes" line ends here (else the toolbar button would keep its "!").
  if (r) await VentaiqActivity.emit({ jobId: `buylead:${r.tabId}`, kind: 'buylead', tabId: r.tabId, code: 'buylead.declined', state: 'done', text: 'Not bought: you said not now.' });
  return { declined: true };
}

async function takeApproval(key) {
  const { buyApprovals = {} } = await chrome.storage.session.get('buyApprovals');
  const a = buyApprovals[key];
  if (!a) return null;
  delete buyApprovals[key];
  await chrome.storage.session.set({ buyApprovals });
  return Date.now() - a.at < APPROVAL_MS ? a.token : null;
}

// ── LinkedIn outreach ──
// The extension opens a queued person's profile (or a LinkedIn search when the profile is not known)
// and puts the AI's note in LinkedIn's note box. It never presses Connect or Send: the person does.

async function liSave(patch) {
  const { linkedinSession } = await chrome.storage.local.get('linkedinSession');
  const next = { ...(linkedinSession || {}), ...patch, at: Date.now() };
  await chrome.storage.local.set({ linkedinSession: next });
  return next;
}

const liCounts = (res) => ({ today: res.today, limit: res.limit, week: res.week, weeklyLimit: res.weeklyLimit, pauseSeconds: res.pauseSeconds });

/** Ask VentaIQ for the next person and open them in the session tab. */
async function liOpenNext(tabId) {
  const { linkedinSession } = await chrome.storage.local.get('linkedinSession');
  const res = await callTool('next_linkedin_person', {});
  const tab = tabId ?? linkedinSession?.tabId;
  if (!res.item) {
    await liSave({ active: false, item: null, ...liCounts(res), message: res.message || 'Nobody left right now.' });
    return res;
  }
  let useTab = tab ? await chrome.tabs.get(tab).catch(() => null) : null;
  if (useTab) await chrome.tabs.update(useTab.id, { url: res.item.openUrl, active: true });
  else useTab = await chrome.tabs.create({ url: res.item.openUrl, active: true });
  await liSave({ active: true, tabId: useTab.id, item: res.item, ...liCounts(res), draftError: res.draftError || null, message: null });
  return res;
}

async function liStart(tabId) {
  await chrome.storage.local.set({ linkedinSession: { active: true, tabId: tabId ?? null, at: Date.now() } });
  return liOpenNext(tabId);
}

async function liCurrent(tabId) {
  const { linkedinSession } = await chrome.storage.local.get('linkedinSession');
  if (!linkedinSession) return { active: false };
  return { ...linkedinSession, here: !!tabId && linkedinSession.tabId === tabId };
}

async function liMark(id, result, text) {
  const res = await callTool('mark_linkedin_person', { id, result, ...(text ? { text } : {}) });
  await liSave({ item: null, ...liCounts(res) });
  return res;
}

/** Keep the session's copy of a person in step after new notes or a found profile. */
async function liUpdate(res, id) {
  const { linkedinSession } = await chrome.storage.local.get('linkedinSession');
  if (linkedinSession?.item?.id === id && res.item) await liSave({ item: res.item, draftError: res.draftError || null });
  return res;
}

/** Panel: add the open profile to the queue; open=true also starts the note for them here. */
/** The "Save to Prospecting" box's text in the panel language (i18n/panel.json, extPanel.liSave.*). */
async function liSaveText() {
  const { viqPanelLanguage } = await chrome.storage.local.get('viqPanelLanguage');
  const lang = ['english', 'hinglish', 'hindi'].includes(viqPanelLanguage) ? viqPanelLanguage : 'english';
  const file = await fetch(chrome.runtime.getURL('i18n/panel.json')).then((r) => r.json());
  const out = {};
  for (const [key, entry] of Object.entries(file.messages || {})) {
    if (key.startsWith('extPanel.liSave.')) out[key] = entry[lang] || entry.english;
  }
  return out;
}

async function liAdd(msg) {
  const p = msg.profile || {};
  const added = await callTool('add_linkedin_person', {
    name: p.name || 'Unknown',
    profileUrl: p.url,
    ...(p.title ? { title: p.title } : {}),
    ...(p.company ? { company: p.company } : {}),
    ...(p.city ? { city: p.city } : {}),
    source: 'manual',
  });
  if (!msg.open || !added.item) return added;
  const res = await callTool('claim_linkedin_person', { id: added.item.id });
  await chrome.storage.local.set({
    linkedinSession: { active: true, tabId: msg.tabId ?? null, item: res.item, ...liCounts(res), draftError: res.draftError || null, at: Date.now() },
  });
  if (msg.tabId) await chrome.tabs.sendMessage(msg.tabId, { type: 'liRefresh' }).catch(() => undefined);
  return { ...added, opened: true };
}
