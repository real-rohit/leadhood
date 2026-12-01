/**
 * Reading tracker for digital pitches. TRACKER defines window.__viqPitchTrack(send, opts): it
 * measures active time per section ([data-pitch-section], else <section>/<header>), the deepest
 * scroll and the clicks, and calls send(totals) every 10 s and when the page is hidden.
 *
 * An HTML pitch runs it inside its sandboxed srcdoc frame (send = postMessage to the parent);
 * a block pitch runs it on the page itself. Either way the public page posts the totals to
 * POST /pitches/public/:slug/track.
 */
export const TRACKER = String.raw`(function(){
"use strict";
window.__viqPitchTrack = function(send, opts){
  opts = opts || {};
  var doc = document, start = Date.now(), lastAct = start, lastTick = start;
  var activeMs = 0, maxScroll = 0, sections = {}, clicks = [], els = [];
  function txt(s, n){ return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n || 80); }
  function labelOf(el){
    var h = el.querySelector("h1,h2,h3");
    return txt(el.getAttribute("data-pitch-section")) || (h ? txt(h.textContent) : "") || el.id || el.tagName.toLowerCase();
  }
  function scan(){
    var list = doc.querySelectorAll("[data-pitch-section]");
    if (!list.length) list = doc.querySelectorAll("section, header");
    els = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i], label = labelOf(el);
      els.push({ el: el, key: txt(el.id || label || ("s" + i), 60), label: label, o: i });
    }
  }
  function root(){ return opts.scroller || doc.scrollingElement || doc.documentElement; }
  // The section that fills most of the screen.
  function current(){
    var vh = window.innerHeight, best = null, bestV = 0;
    for (var i = 0; i < els.length; i++) {
      var r = els[i].el.getBoundingClientRect();
      var v = Math.min(r.bottom, vh) - Math.max(r.top, 0);
      if (v > bestV) { bestV = v; best = els[i]; }
    }
    return best;
  }
  function tick(){
    var now = Date.now(), dt = Math.min(now - lastTick, 2000);
    lastTick = now;
    var sc = root(), room = sc.scrollHeight - window.innerHeight;
    var pct = room > 0 ? Math.round((sc.scrollTop / room) * 100) : 100;
    if (pct > maxScroll) maxScroll = Math.min(100, pct);
    // Idle over 30 s or a hidden tab is not reading.
    if (doc.visibilityState === "hidden" || now - lastAct > 30000) return;
    activeMs += dt;
    var c = current();
    if (!c) return;
    var s = sections[c.key] || (sections[c.key] = { label: c.label, ms: 0, o: c.o });
    s.ms += dt;
  }
  function sectionOf(node){
    for (var i = 0; i < els.length; i++) if (els[i].el.contains(node)) return els[i].key;
    return null;
  }
  function snapshot(){
    var out = {};
    for (var k in sections) out[k] = { label: sections[k].label, ms: Math.round(sections[k].ms), o: sections[k].o };
    return { activeMs: Math.round(activeMs), maxScroll: maxScroll, sections: out, clicks: clicks.slice(-200) };
  }
  function flush(){ try { send(snapshot()); } catch (e) {} }
  function active(){ lastAct = Date.now(); }
  ["scroll", "wheel", "mousemove", "keydown", "touchstart", "pointerdown"].forEach(function(ev){
    window.addEventListener(ev, active, { passive: true, capture: true });
  });
  doc.addEventListener("click", function(e){
    active();
    var t = e.target && e.target.closest ? e.target.closest("a,button,summary,label,[data-pitch-track],input[type=button],input[type=submit]") : null;
    if (!t) return;
    var label = txt(t.getAttribute("data-pitch-track")) || txt(t.getAttribute("aria-label")) || txt(t.textContent) || txt(t.getAttribute("href"));
    if (!label) return;
    clicks.push({ label: label, section: sectionOf(t), t: Date.now() - start });
    if (clicks.length > 400) clicks = clicks.slice(-200);
  }, true);
  doc.addEventListener("visibilitychange", function(){ if (doc.visibilityState === "hidden") { tick(); flush(); } });
  window.addEventListener("pagehide", function(){ tick(); flush(); });
  function begin(){
    scan();
    // Pages that build their sections in script: look again a little later.
    setTimeout(scan, 1500);
    setInterval(tick, 1000);
    setInterval(flush, 10000);
    setTimeout(flush, 3000);
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", begin); else begin();
};
})();`;

/**
 * Inside the srcdoc frame relative links resolve against the parent page, so "#id" would load
 * the whole site into the frame: scroll instead. Web links open in a new tab, tel/mailto in
 * the top window.
 */
const FRAME_LINKS = String.raw`(function(){
document.addEventListener("click", function(e){
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
  if (!a) return;
  var href = a.getAttribute("href") || "";
  if (href.charAt(0) === "#") {
    e.preventDefault();
    var id = decodeURIComponent(href.slice(1));
    var el = id ? document.getElementById(id) : null;
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    else if (!id || id === "top") window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (/^(tel|mailto|sms):/i.test(href)) { a.setAttribute("target", "_top"); return; }
  if (/^https?:/i.test(href) && !a.getAttribute("target")) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener"); }
}, false);
})();`;

const FRAME_START = `__viqPitchTrack(function(m){ parent.postMessage({ __viqPitch: 1, totals: m }, "*"); });`;

// The page may not call any server: its only way out is the message to the parent.
const CSP = `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'">`;

/** The pitch's HTML with the tracker and link fixes added to its <head>. */
export function buildPitchSrcDoc(html: string, track: boolean): string {
  const inject = `${CSP}<script>${FRAME_LINKS}${track ? `${TRACKER}${FRAME_START}` : ''}</script>`;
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
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${inject}</head><body>${html}</body></html>`;
}

export type PitchTotals = {
  activeMs: number;
  maxScroll: number;
  sections: Record<string, { label: string; ms: number; o: number }>;
  clicks: { label: string; section: string | null; t: number }[];
};

declare global {
  interface Window {
    __viqPitchTrack?: (send: (t: PitchTotals) => void, opts?: Record<string, unknown>) => void;
  }
}

/** Runs the tracker on this page (block pitches). */
export function trackThisPage(send: (t: PitchTotals) => void) {
  if (!window.__viqPitchTrack) {
    const s = document.createElement('script');
    s.textContent = TRACKER;
    document.head.appendChild(s);
  }
  window.__viqPitchTrack?.(send);
}
