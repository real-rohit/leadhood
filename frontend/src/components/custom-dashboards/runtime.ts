/**
 * Runtime for Custom Dashboards. A dashboard is a self-contained HTML page (often built on Claude
 * or ChatGPT). It runs in a sandboxed srcdoc frame with no network of its own; every data call is
 * a postMessage to the Leadhood page, which calls the API with the viewer's session.
 *
 * The shim exposes three faces of the same bridge so pages work unchanged:
 *   window.ventaiq   — our own API (callTool, db, download, user, open)
 *   window.claude    — Claude artifact runtime: use("mcp" | "db" | "downloads" | "user")
 *   window.openai    — ChatGPT Apps SDK: callTool(name, args)
 *
 * The same shim runs in the Android app's WebView, where the bridge is the VentaiqBridge
 * JavaScript channel instead of the parent frame. mobile/assets/dashboard_runtime.js is a
 * copy of SHIM (node scripts/export-dashboard-runtime.mjs writes it).
 */

export const SHIM = String.raw`(function(){
"use strict";
var pending = {}, seq = 0, listeners = [];
// The Android app passes messages through a JavaScript channel; web through the parent frame.
var nativeBridge = window.VentaiqBridge && typeof window.VentaiqBridge.postMessage === "function" ? window.VentaiqBridge : null;
function rpc(op, payload){
  return new Promise(function(resolve, reject){
    var id = "r" + (++seq);
    pending[id] = { resolve: resolve, reject: reject };
    var msg = { __viq: 1, id: id, op: op, payload: payload };
    if (nativeBridge) nativeBridge.postMessage(JSON.stringify(msg));
    else parent.postMessage(msg, "*");
  });
}
function receive(m){
  if (!m || !m.__viqr) return;
  var p = pending[m.id];
  if (!p) return;
  delete pending[m.id];
  if (m.ok) p.resolve(m.result); else p.reject(normError(m.error));
}
// One set of error codes on every host (docs/dashboards/bridge-sdk.md §4).
function normError(err){
  var e = err && typeof err === "object" ? err : { code: "upstream_error", message: String(err || "Error") };
  if (e.code === "blocked_by_policy") { e.code = "not_allowed"; e.reason = "blocked_by_policy"; }
  else if (e.code === "not_allowed" && !e.reason) e.reason = "blocked_by_policy";
  if (e.code === "needs_approval") e.code = "declined";
  if (!e.message) e.message = "Error";
  return e;
}

// ---------- Live changes (v2) ----------
var liveSubs = [], connState = "offline", connFns = [], liveSupported = null, syncTimer = null;
function hostEvent(m){
  if (!m || !m.__viqe) return;
  // Embedded frames (Widget Studio blocks): a relay may pass host events on to its child frames.
  if (typeof window.__viqForwardEvent === "function") { try { window.__viqForwardEvent(m); } catch (x) {} }
  if (m.type === "change") {
    var e = m.event || {};
    liveSubs.slice().forEach(function(s){
      if (e.action !== "resync") {
        if (s.entity !== "*" && s.entity !== e.entity) return;
        if (s.id && e.id && s.id !== e.id) return;
      }
      try { s.fn(e); } catch (x) {}
    });
  } else if (m.type === "connection") {
    connState = m.state === "live" ? "live" : "offline";
    connFns.slice().forEach(function(f){ try { f(connState); } catch (x) {} });
  }
}
// Widget Studio blocks (<div data-vq-widget="id" data-size="medium">): the app sends the widget's
// page; it runs in a frame of its own and its calls go out through this dashboard's bridge.
// notify = a widget's mutate toast (shown by the app). subscribe is answered here, see below.
var CHILD_OPS = { tool: 1, user: 1, open: 1, notify: 1 };
var BLOCK_PX = { small: [180, 180], medium: [376, 180], large: [376, 376], xlarge: [768, 376] };
var childFrames = [];
function fillWidgetBlocks(){
  var blocks = document.querySelectorAll("[data-vq-widget]:not([data-vq-filled])");
  Array.prototype.forEach.call(blocks, function(el){
    el.setAttribute("data-vq-filled", "1");
    var size = BLOCK_PX[el.getAttribute("data-size")] ? el.getAttribute("data-size") : "medium";
    var px = BLOCK_PX[size];
    el.style.cssText += ";display:inline-block;vertical-align:top;box-sizing:border-box;width:" + px[0] + "px;max-width:100%;height:" + px[1] + "px;margin:8px;padding:14px;border-radius:18px;box-shadow:inset 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent);overflow:hidden";
    rpc("widget", { id: el.getAttribute("data-vq-widget"), size: size }).then(function(r){
      var f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts allow-popups allow-forms");
      f.setAttribute("title", (r && r.name) || "Widget");
      f.style.cssText = "border:0;width:100%;height:100%;display:block;background:transparent";
      f.srcdoc = r.srcDoc;
      el.appendChild(f);
      childFrames.push(f);
    }, function(){ el.style.display = "none"; });
  });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fillWidgetBlocks);
else setTimeout(fillWidgetBlocks, 0);
// Live events (bridge SDK v2 hostEvent) go on to every widget frame on the page.
window.__viqForwardEvent = function(ev){
  childFrames.forEach(function(f){ try { f.contentWindow.postMessage(ev, "*"); } catch (x) {} });
};
function relayFromChild(e){
  var m = e.data;
  if (!m || m.__viq !== 1 || typeof m.id !== "string") return false;
  var child = null;
  for (var i = 0; i < childFrames.length; i++) if (childFrames[i].contentWindow === e.source) child = childFrames[i];
  if (!child) return false;
  var back = function(msg){ msg.__viqr = 1; msg.id = m.id; child.contentWindow.postMessage(msg, "*"); };
  // The app keeps ONE followed-entity set per dashboard frame and a subscribe replaces it, so a
  // widget's subscribe is never sent up: its entities join the dashboard's own (a no-op handler on
  // the parent SDK) and every live event is forwarded down (__viqForwardEvent); widgets filter.
  if (m.op === "subscribe") {
    var p = m.payload || {};
    var wanted = [].concat(p.entities || p.entity || []);
    var sdk = window.ventaiq || {};
    if (typeof sdk.subscribe === "function") wanted.forEach(function(ent){ try { sdk.subscribe(String(ent), function(){}); } catch (x) {} });
    var state = typeof sdk.connection === "function" ? sdk.connection() : "offline";
    back({ ok: true, result: { ok: true, state: state } });
    return true;
  }
  if (!CHILD_OPS[m.op]) { back({ ok: false, error: { code: "invalid_argument", message: "Not available inside a dashboard" } }); return true; }
  rpc(m.op, m.payload).then(function(result){ back({ ok: true, result: result }); }, function(err){ back({ ok: false, error: err }); });
  return true;
}
window.addEventListener("message", function(e){
  if (e.source !== parent) {
    relayFromChild(e);
    return;
  }
  // A change the app saw (vq.subscribe in embedded widgets refetches).
  if (e.data && e.data.__vqchange === 1) childFrames.forEach(function(f){ try { f.contentWindow.postMessage(e.data, "*"); } catch (x) {} });
  receive(e.data);
  hostEvent(e.data);
});
if (nativeBridge) { window.__viqReceive = receive; window.__viqEvent = hostEvent; }
function syncSubs(){
  if (syncTimer) return;
  syncTimer = setTimeout(function(){
    syncTimer = null;
    var seen = {}, list = [];
    liveSubs.forEach(function(s){ if (!seen[s.entity]) { seen[s.entity] = 1; list.push(s.entity); } });
    rpc("subscribe", { entities: list }).then(function(r){
      liveSupported = true;
      if (r && r.state) hostEvent({ __viqe: 1, type: "connection", state: r.state });
    }, function(){ liveSupported = false; });
  }, 0);
}
function subscribe(entity, fn, opts){
  if (typeof fn !== "function") return function(){};
  var s = { entity: String(entity || "*"), fn: fn, id: opts && opts.id ? String(opts.id) : null };
  liveSubs.push(s);
  syncSubs();
  return function(){ liveSubs = liveSubs.filter(function(x){ return x !== s; }); syncSubs(); };
}
function unsubscribe(entity, fn){
  liveSubs = liveSubs.filter(function(s){ return !(s.entity === String(entity) && (!fn || s.fn === fn)); });
  syncSubs();
}
/** load() now, again on every change of these entities (debounced), on resync and on resume. */
function live(entities, load, opts){
  var list = [].concat(entities || []), timer = null, stopped = false, running = false, again = false, ticks = 0;
  var wait = (opts && opts.debounceMs) || 400;
  function run(){
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    Promise.resolve().then(load).catch(function(e){ if (opts && opts.onError) try { opts.onError(e); } catch (x) {} })
      .then(function(){ running = false; if (again) { again = false; kick(); } });
  }
  function kick(){ if (timer || stopped) return; timer = setTimeout(function(){ timer = null; run(); }, wait); }
  var offs = list.map(function(en){ return subscribe(en, kick); });
  function onResume(){ kick(); }
  window.addEventListener("ventaiq:resume", onResume);
  // Safety net: every 5 minutes, or every minute where the host has no live link (older app).
  var safety = setInterval(function(){
    ticks++;
    if (document.hidden) return;
    if (liveSupported === false || ticks % 5 === 0) run();
  }, 60000);
  run();
  return function(){
    stopped = true; clearInterval(safety); if (timer) clearTimeout(timer);
    window.removeEventListener("ventaiq:resume", onResume);
    offs.forEach(function(off){ off(); });
  };
}
function connection(){ return connState; }
function onConnection(fn){
  if (typeof fn !== "function") return function(){};
  connFns.push(fn);
  try { fn(connState); } catch (x) {}
  return function(){ connFns = connFns.filter(function(f){ return f !== fn; }); };
}

// Sandboxed frames have no storage; give pages an in-memory one so they don't crash.
function memStorage(){
  var s = {};
  return {
    getItem: function(k){ return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null; },
    setItem: function(k, v){ s[k] = String(v); },
    removeItem: function(k){ delete s[k]; },
    clear: function(){ s = {}; },
    key: function(i){ return Object.keys(s)[i] || null; },
    get length(){ return Object.keys(s).length; }
  };
}
["localStorage", "sessionStorage"].forEach(function(name){
  try { window[name].getItem("x"); }
  catch (e) { try { Object.defineProperty(window, name, { value: memStorage(), configurable: true }); } catch (e2) {} }
});

function callTool(name, args){ return rpc("tool", { name: String(name), args: args || {} }); }

function resultId(r){
  if (!r || typeof r !== "object") return null;
  if (typeof r.id === "string") return r.id;
  for (var k in r) { var v = r[k]; if (v && typeof v === "object" && typeof v.id === "string") return v.id; }
  return null;
}
/** A write with optimistic UI, a Leadhood toast and Undo (docs/dashboards/bridge-sdk.md §1.1). */
function mutate(name, args, opts){
  opts = opts || {};
  var revert = null;
  if (typeof opts.optimistic === "function") { try { revert = opts.optimistic(); } catch (e) {} }
  return callTool(name, args).then(function(result){
    if (!opts.silent) {
      var undo = null;
      try { undo = typeof opts.undo === "function" ? opts.undo(result) : opts.undo; } catch (e) { undo = null; }
      rpc("notify", {
        kind: "saved", tool: String(name), label: opts.label ? String(opts.label) : "",
        undo: undo && undo.tool ? { tool: String(undo.tool), args: undo.args || {} } : null,
        resultId: resultId(result)
      }).then(function(r){
        if (r && r.undone && typeof opts.onUndo === "function") { try { opts.onUndo(r.result); } catch (e) {} }
      }, function(){});
    }
    return result;
  }, function(err){
    if (typeof revert === "function") { try { revert(); } catch (e) {} }
    if (!opts.silent && !(err && err.code === "declined")) rpc("notify", { kind: "error", tool: String(name), error: err }).catch(function(){});
    throw err;
  });
}

var db = {
  get: function(collection, docId){ return rpc("db.get", { collection: collection, docId: docId }); },
  set: function(collection, docId, data, opts){
    return rpc("db.set", { collection: collection, docId: docId, data: data || {}, merge: !!(opts && opts.merge) })
      .then(function(r){ notify(collection, docId, r); return r; });
  },
  list: function(collection){ return rpc("db.list", { collection: collection }).then(function(r){ return r.docs || []; }); },
  remove: function(collection, docId){
    return rpc("db.delete", { collection: collection, docId: docId })
      .then(function(r){ notify(collection, docId, { exists: false, id: docId, data: null }); return r; });
  }
};

function download(filename, data, type){
  var blob = data instanceof Blob ? data : new Blob([data == null ? "" : data], { type: type || "text/plain" });
  var name = String(filename || "download");
  if (!nativeBridge) return rpc("download", { filename: name, blob: blob });
  // A Blob can't cross the JavaScript channel: send it as a data: URL.
  return new Promise(function(resolve, reject){
    var r = new FileReader();
    r.onload = function(){ resolve(rpc("download", { filename: name, dataUrl: String(r.result), type: blob.type })); };
    r.onerror = function(){ reject({ code: "invalid_argument", message: "Could not read the file" }); };
    r.readAsDataURL(blob);
  });
}

var userInfo = null;
function user(){ if (!userInfo) userInfo = rpc("user", {}); return userInfo; }

/** Opens a Leadhood screen, filtered: open("leads", { stageId: "…" }).
 *  open("form", { formId, submissionId }) opens that saved entry pre-filled for editing. */
function open(page, filters){
  return rpc("open", { page: String(page || ""), filters: filters && typeof filters === "object" ? filters : {} });
}

/** The app's Back key goes back inside the page first: onBack(fn), fn returns true when it handled it. */
var backHandlers = [];
function onBack(fn){
  if (typeof fn !== "function") return function(){};
  backHandlers.push(fn);
  return function(){ backHandlers = backHandlers.filter(function(f){ return f !== fn; }); };
}
function shown(el){ return !!el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"; }
// Called by the Android app on Back: the page's handler, else its visible back button; false = leave the page.
window.__viqBack = function(){
  for (var i = backHandlers.length - 1; i >= 0; i--) {
    try { if (backHandlers[i]() === true) return true; } catch (e) {}
  }
  var els = document.querySelectorAll("[data-viq-back],[data-back],.back");
  for (var j = 0; j < els.length; j++) {
    if (shown(els[j])) { els[j].click(); return true; }
  }
  return false;
};
// Called by the app when a screen opened with open() closes: refresh, as a tab switch would.
window.__viqResume = function(){
  try { document.dispatchEvent(new Event("visibilitychange")); } catch (e) {}
  try { window.dispatchEvent(new Event("ventaiq:resume")); } catch (e) {}
};

window.ventaiq = {
  version: 2,
  callTool: callTool, mutate: mutate, db: db, download: download, user: user, open: open, onBack: onBack,
  subscribe: subscribe, unsubscribe: unsubscribe, live: live, connection: connection, onConnection: onConnection
};

// ---------- Claude artifact runtime ----------
function splitPath(path){
  var parts = String(path || "").split("/").filter(Boolean);
  if (parts.length < 2) throw { code: "invalid_argument", message: "Path must look like collection/doc" };
  return { c: parts.slice(0, -1).join("."), d: parts[parts.length - 1] };
}
function snap(r, id){
  var data = r && r.exists ? (r.data || {}) : undefined;
  return { exists: !!(r && r.exists), id: id, data: function(){ return data; } };
}
function notify(collection, docId, r){
  listeners.forEach(function(l){
    if (l.c === collection && (l.d == null || l.d === docId)) l.refresh(r);
  });
}
function watch(c, d, load, cb, errCb){
  var last = null, stopped = false;
  var l = {
    c: c, d: d,
    refresh: function(){
      load().then(function(v){
        var key = JSON.stringify(v.key);
        if (stopped || key === last) return;
        last = key; cb(v.value);
      }, function(e){ if (!stopped && errCb) errCb(e); });
    }
  };
  listeners.push(l);
  l.refresh();
  // Other people's saves arrive live (dashboard_data); the timer is only a safety net.
  var offLive = subscribe("dashboard_data", function(e){
    if (e.action === "resync" || !e.data || e.data.collection === c) l.refresh();
  });
  var timer = setInterval(l.refresh, liveSupported === false ? 30000 : 300000);
  return function(){ stopped = true; clearInterval(timer); offLive(); listeners = listeners.filter(function(x){ return x !== l; }); };
}
function claudeDoc(path){
  var p = splitPath(path);
  function load(){ return db.get(p.c, p.d).then(function(r){ return { key: r, value: snap(r, p.d) }; }); }
  return {
    id: p.d,
    get: function(){ return db.get(p.c, p.d).then(function(r){ return snap(r, p.d); }); },
    set: function(data, opts){ return db.set(p.c, p.d, data, opts).then(function(){}); },
    update: function(data){ return db.set(p.c, p.d, data, { merge: true }).then(function(){}); },
    delete: function(){ return db.remove(p.c, p.d).then(function(){}); },
    onSnapshot: function(cb, errCb){ return watch(p.c, p.d, load, cb, errCb); }
  };
}
function claudeCollection(path){
  var c = String(path || "").split("/").filter(Boolean).join(".");
  function load(){
    return db.list(c).then(function(docs){
      var snaps = docs.map(function(d){ return snap({ exists: true, data: d.data }, d.id); });
      return { key: docs, value: { docs: snaps, size: snaps.length, empty: !snaps.length, forEach: function(f){ snaps.forEach(f); } } };
    });
  }
  return {
    get: function(){ return load().then(function(v){ return v.value; }); },
    doc: function(id){ return claudeDoc(c.split(".").join("/") + "/" + id); },
    onSnapshot: function(cb, errCb){ return watch(c, null, load, cb, errCb); }
  };
}
var claudeCaps = {
  mcp: {
    callTool: function(server, name, args){
      return callTool(name, args).then(function(payload){ return { payload: payload, cache: { storedAt: Date.now() } }; });
    },
    listTools: function(){ return Promise.resolve([]); }
  },
  db: { doc: claudeDoc, collection: claudeCollection },
  downloads: { save: function(o){ o = o || {}; return download(o.filename, o.data, o.type || o.mimeType); } },
  user: {
    me: function(){ return user(); },
    can: function(){ return user().then(function(u){ return !!u.canEdit; }); },
    canEdit: function(){ return user().then(function(u){ return !!u.canEdit; }); }
  }
};
window.claude = Object.assign(window.claude || {}, {
  use: function(name){ return Promise.resolve(claudeCaps[name] || null); }
});

// ---------- ChatGPT Apps SDK ----------
var widgetState = null;
window.openai = Object.assign(window.openai || {}, {
  theme: window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "ink" : "light",
  locale: navigator.language || "en-IN",
  displayMode: "fullscreen",
  toolInput: {}, toolOutput: null, toolResponseMetadata: null,
  get widgetState(){ return widgetState; },
  setWidgetState: function(s){ widgetState = s; return Promise.resolve(); },
  callTool: function(name, args){
    return callTool(name, args).then(function(data){
      return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }], isError: false };
    });
  },
  openExternal: function(o){ window.open(o && o.href, "_blank", "noopener"); },
  requestDisplayMode: function(o){ return Promise.resolve({ mode: (o && o.mode) || "fullscreen" }); },
  sendFollowUpMessage: function(){ return Promise.resolve(); }
});
})();`;

/** The page has no network of its own: data only flows through the bridge. */
const CSP = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">`;

export function buildDashboardSrcDoc(source: string | null | undefined): string {
  // A dashboard without HTML yet (still loading, or a broken record) is an empty page, never a crash.
  const html = source ?? '';
  const inject = `${CSP}<script>${SHIM}</script>`;
  const headOpen = html.match(/<head(\s[^>]*)?>/i);
  if (headOpen && headOpen.index != null) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + inject + html.slice(at);
  }
  const htmlOpen = html.match(/<html(\s[^>]*)?>/i);
  if (htmlOpen && htmlOpen.index != null) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${inject}</head>${html.slice(at)}`;
  }
  // A fragment (no <html>): give it a document of its own.
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${inject}</head><body>${html}</body></html>`;
}

/** Bridge request from the frame (see SHIM). */
export type BridgeRequest = {
  __viq: 1;
  id: string;
  op: 'tool' | 'db.get' | 'db.set' | 'db.list' | 'db.delete' | 'download' | 'user' | 'open' | 'subscribe' | 'notify' | 'widget';
  payload: any;
};

export type BridgeError = { code: string; message: string; retryable?: boolean; reason?: string };

/** Which record an MCP tool changes, for the "Allow?" box (same rules as the server's record-change.ts). */
export function entityForTool(name: string): string {
  const n = String(name || '').toLowerCase();
  if (n === 'add_lead_note') return 'note';
  if (n.includes('ops_form_submission') || n === 'submit_ops_form') return 'ops_entry';
  if (n.includes('ops_form')) return 'ops_form';
  if (n.includes('followup') || n.includes('follow_up')) return 'followup';
  if (n.includes('proforma')) return 'proforma';
  if (n.includes('escalation')) return 'escalation';
  if (n.includes('enquir')) return 'enquiry';
  if (n.includes('notification')) return 'notification';
  if (n.includes('customer')) return 'customer';
  if (/(^|_)products?($|_)/.test(n)) return 'product';
  if (n.includes('conversation')) return 'conversation';
  if (n.includes('broadcast')) return 'broadcast';
  if (/(^|_)tasks?($|_)/.test(n)) return 'task';
  if (/(^|_)leads?($|_)/.test(n)) return 'lead';
  return 'record';
}

/** May the host's Undo run this tool as the viewer's own tap? Only the delete that undoes the create it just made. */
export function undoIsOwnCreate(undo: { tool: string; args?: Record<string, unknown> } | null | undefined, resultId: unknown): boolean {
  if (!undo || typeof resultId !== 'string' || !resultId) return false;
  if (!/^(delete|remove)_/.test(undo.tool)) return false;
  return Object.values(undo.args || {}).some((v) => v === resultId);
}

export function toBridgeError(err: any): BridgeError {
  const status = err?.status ?? err?.response?.status;
  const message = String(err?.message || 'Request failed');
  if (status === 401) return { code: 'needs_reauth', message };
  if (status === 403) return { code: 'permission_denied', message };
  if (status === 404) return { code: 'not_found', message };
  if (status === 400) return { code: 'invalid_argument', message };
  if (status === 429 || (status >= 500 && status < 600)) {
    return { code: 'server_unavailable', message, retryable: true };
  }
  if (!status) return { code: 'server_unavailable', message, retryable: true };
  return { code: 'upstream_error', message };
}
