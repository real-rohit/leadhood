/**
 * Runtime for Widget Studio widgets: the custom dashboard runtime (same sandbox, same bridge,
 * `window.ventaiq` / `claude` / `openai`), plus the widget face `window.vq`:
 *   vq.call(tool, args)       any MCP tool the viewer may use (reads and writes)
 *   vq.subscribe(entity, load) load now and on every live change (SDK v2 `ventaiq.live`; a 60 s
 *                             poll when the live link is not there); returns stop
 *   vq.mutate(tool, args, o)  SDK v2 `ventaiq.mutate` (toast + Undo), else callTool
 *   vq.size, vq.open, vq.user
 * and the theme as CSS variables (--vq-text, --vq-accent, …) resolved from the card it sits in,
 * so a widget follows light / dark glass without knowing about it.
 *
 * Live updates come from the bridge SDK v2 (docs/dashboards/bridge-sdk.md, branch live-dashboards).
 * Each frame also reports cut-off text (`{ __vqclip, count, samples }`) for the studio.
 */
import { buildDashboardSrcDoc } from '@/components/custom-dashboards/runtime';
import type { WidgetSize } from '@/components/desktop/widgets/types';

/** Theme variables a widget may use, and the app token each one reads. */
export const WIDGET_THEME_TOKENS: Record<string, string> = {
  '--vq-text': '--color-text-primary',
  '--vq-text-2': '--color-text-secondary',
  '--vq-text-3': '--color-text-muted',
  '--vq-card': '--color-bg-card',
  '--vq-subtle': '--color-bg-subtle',
  '--vq-border': '--color-border-default',
  '--vq-success': '--color-status-success-fg',
  '--vq-danger': '--color-status-danger-fg',
  '--vq-warning': '--color-status-warning-fg',
  '--vq-series-1': '--color-series-1',
  '--vq-series-2': '--color-series-2',
  '--vq-series-3': '--color-series-3',
  '--vq-series-4': '--color-series-4',
  '--vq-series-5': '--color-series-5',
  '--vq-series-6': '--color-series-6',
};

/** The resolved theme values at `el` (inside the card, so the desktop's dark glass applies). */
export function readWidgetTheme(el: Element | null, accentToken: string): Record<string, string> {
  if (typeof window === 'undefined' || !el) return {};
  const cs = getComputedStyle(el);
  const out: Record<string, string> = {};
  for (const [vq, token] of Object.entries(WIDGET_THEME_TOKENS)) {
    const v = cs.getPropertyValue(token).trim();
    if (v) out[vq] = v;
  }
  // accentToken is "var(--color-series-3)": read the token inside it.
  const m = /var\((--[a-z0-9-]+)\)/.exec(accentToken);
  const accent = m ? cs.getPropertyValue(m[1]).trim() : '';
  if (accent) out['--vq-accent'] = accent;
  out['--vq-font'] = cs.fontFamily;
  return out;
}

const VQ_SHIM = String.raw`(function(){
var vq = window.vq = window.vq || {};
var v = window.ventaiq || {};
vq.size = window.__VQ_SIZE || "medium";
vq.call = vq.call || function(tool, args){ return v.callTool(tool, args); };
// Bridge SDK v2 (live-dashboards): writes with a toast + Undo, live reloads over the socket.
vq.mutate = vq.mutate || function(tool, args, opts){ return v.mutate ? v.mutate(tool, args, opts) : v.callTool(tool, args); };
vq.open = vq.open || function(page, filters){ return v.open(page, filters); };
vq.user = vq.user || function(){ return v.user(); };
// Older widgets used plural names; the SDK entities are singular.
var ALIAS = { leads: "lead", tasks: "task", followups: "followup", conversations: "conversation", customers: "customer", products: "product", ops_submissions: "ops_entry", ops_entries: "ops_entry", escalations: "escalation", enquiries: "enquiry", proformas: "proforma", notifications: "notification" };
var subs = [];
function fallbackSubscribe(entity, fn){
  var s = { entity: entity, fn: fn };
  subs.push(s);
  try { fn(); } catch (e) {}
  var timer = setInterval(function(){ try { fn(); } catch (e) {} }, 60000);
  return function(){ clearInterval(timer); subs = subs.filter(function(x){ return x !== s; }); };
}
vq.subscribe = vq.subscribe || function(entity, fn){
  if (typeof fn !== "function") return function(){};
  var list = (Array.isArray(entity) ? entity : [entity]).map(function(e){ e = String(e || ""); return ALIAS[e] || e; }).filter(Boolean);
  if (v.version >= 2 && typeof v.live === "function") return v.live(list.length ? list : ["*"], function(){ return fn(); });
  return fallbackSubscribe(list[0] || "", fn);
};
vq.live = vq.live || function(entities, load){ return vq.subscribe(entities, load); };
// The app tells the widget when records changed (after its own writes) when the live link is not there.
window.addEventListener("message", function(e){
  var d = e.data;
  if (e.source !== parent || !d || d.__vqchange !== 1) return;
  subs.forEach(function(s){ try { s.fn(); } catch (x) {} });
});
window.addEventListener("ventaiq:resume", function(){ subs.forEach(function(s){ try { s.fn(); } catch (x) {} }); });

// A field the widget reads that the tool did not return must never show as "undefined",
// "NaN" or "[object Object]" on the desktop: such words become a dash.
var JUNK = /\b(?:undefined|NaN)\b|\[object Object\]/g;
function cleanText(root){
  if (!root) return;
  var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n;
  while ((n = w.nextNode())) {
    var p = n.parentNode && n.parentNode.nodeName;
    if (p === "SCRIPT" || p === "STYLE" || p === "TEXTAREA") continue;
    var v = n.nodeValue;
    if (v && (v.indexOf("undefined") >= 0 || v.indexOf("NaN") >= 0 || v.indexOf("[object") >= 0)) {
      var next = v.replace(JUNK, "—");
      if (next !== v) n.nodeValue = next;
    }
  }
}
var cleanTimer = 0;
function scheduleClean(){ clearTimeout(cleanTimer); cleanTimer = setTimeout(function(){ cleanText(document.body); }, 0); }
window.addEventListener("load", function(){
  cleanText(document.body);
  try { new MutationObserver(scheduleClean).observe(document.body, { subtree: true, childList: true, characterData: true }); } catch (e) {}
});
// Cut-off text check for Widget Studio: words that do not fit (clipped or cut at the bottom).
function ownText(el){
  for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.nodeValue.trim()) return true;
  return false;
}
var lastClip = -1;
function clipCheck(){
  if (window.parent === window || !document.body) return;
  var found = [], de = document.documentElement, b = document.body;
  if (de.scrollWidth > de.clientWidth + 1 || b.scrollWidth > b.clientWidth + 1) found.push("page is wider than the widget");
  if (b.scrollHeight > b.clientHeight + 2) found.push("page is taller than the widget");
  var els = b.querySelectorAll("*");
  for (var i = 0; i < els.length && found.length < 20; i++) {
    var el = els[i];
    if (!ownText(el) || !el.getClientRects().length) continue;
    var cs = getComputedStyle(el);
    var clipsX = cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
    var clipsY = (cs.overflowY === "hidden" || cs.overflowY === "clip") && el.scrollHeight > el.clientHeight + 1;
    if (clipsX || clipsY || cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth) found.push(el.textContent.trim().slice(0, 40));
  }
  if (found.length === lastClip) return;
  lastClip = found.length;
  parent.postMessage({ __vqclip: 1, count: found.length, samples: found.slice(0, 3) }, "*");
}
var clipTimer = 0;
function scheduleClip(){ clearTimeout(clipTimer); clipTimer = setTimeout(clipCheck, 400); }
window.addEventListener("load", function(){
  scheduleClip();
  try { new MutationObserver(scheduleClip).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); } catch (e) {}
  try { new ResizeObserver(scheduleClip).observe(document.documentElement); } catch (e) {}
});
})();`;

const escapeCss = (v: string) => v.replace(/[<>{};]/g, '');

/** The full srcdoc of one widget at one size. */
export function buildWidgetSrcDoc(html: string, opts: { size: WidgetSize; theme: Record<string, string> }): string {
  const vars = Object.entries(opts.theme)
    .map(([k, v]) => `${k}:${escapeCss(v)}`)
    .join(';');
  const head =
    `<script>window.__VQ_SIZE=${JSON.stringify(opts.size)};document.documentElement.setAttribute("data-size",${JSON.stringify(opts.size)});</script>` +
    `<style>:root{${vars}}*,*::before,*::after{box-sizing:border-box}html,body{margin:0;background:transparent!important;color:var(--vq-text);font-family:var(--vq-font,inherit);-webkit-font-smoothing:antialiased;height:100%;overflow:hidden;overflow-wrap:break-word}body{container-type:size;container-name:widget}</style>` +
    `<script>${VQ_SHIM}</script>`;
  const source = html || '';
  const headOpen = source.match(/<head(\s[^>]*)?>/i);
  let doc: string;
  if (headOpen && headOpen.index != null) {
    const at = headOpen.index + headOpen[0].length;
    doc = source.slice(0, at) + head + source.slice(at);
  } else if (/<html(\s[^>]*)?>/i.test(source)) {
    doc = source.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${head}</head>`);
  } else {
    doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body>${source}</body></html>`;
  }
  // The dashboard runtime goes in right after <head>, so window.ventaiq exists before VQ_SHIM runs.
  return buildDashboardSrcDoc(doc);
}
