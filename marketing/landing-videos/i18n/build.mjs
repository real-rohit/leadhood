// Makes one translated copy of this HyperFrames project per language in .i18n/<lang>/.
//
// The English scenes stay the source. Each copy gets, in every scene:
//   - the font faces from i18n/fonts.json (same family names, per-script files);
//   - a small script that runs before the scene's timeline: it swaps captions (accent word kept
//     in <em>), UI text and weekday letters from i18n/<lang>.json, sets lang/dir, and shrinks any
//     line that no longer fits its box (captions down to 70 %, UI down to 60 %).
// Render each copy like the English one (see README.md, "Other languages").
//
//   node i18n/build.mjs            all languages
//   node i18n/build.mjs ar hi      some
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const project = path.resolve(here, '..');
const fonts = JSON.parse(fs.readFileSync(path.join(here, 'fonts.json'), 'utf8'));
const RTL = new Set(['ar']);
const langs = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(fonts);

// Runs in the page, before the scene's own script. Deterministic: text swap + layout measure.
function translate(root, T, rtl, lang) {
  if (!root || root.dataset.i18n) return;
  root.dataset.i18n = lang;
  root.setAttribute('lang', lang);
  if (rtl) root.setAttribute('dir', 'rtl');
  const caps = [...root.querySelectorAll('[class$="-cap"] > span')];
  for (const s of caps) {
    let em = '';
    const key = s.innerHTML
      .replace(/<em([^>]*)>([\s\S]*?)<\/em>/g, (_, a, w) => ((em = a), `*${w}*`))
      .replace(/\s+/g, ' ')
      .trim();
    const v = T.captions[key];
    if (v) s.innerHTML = v.replace(/\*([^*]+)\*/, `<em${em}>$1</em>`);
  }
  root.querySelectorAll('.so-dh').forEach((d, i) => {
    if (T.weekdays[i]) d.textContent = T.weekdays[i];
  });
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const k = n.nodeValue.replace(/\s+/g, ' ').trim();
    if (k && T.ui[k] && !n.parentElement.closest('[class$="-cap"]')) n.nodeValue = n.nodeValue.replace(/\S[\s\S]*\S|\S/, T.ui[k]);
  }
  // Right-to-left: a text badge pinned to one side moves to the other side.
  // Done once the scene has a size (it has none while hidden). Captions go to the right edge.
  const mirror = () => {
    if (!rtl || root.dataset.mirrored) return;
    root.dataset.mirrored = '1';
    // What the scene CSS declares for an element (later rules win; enough for these scenes).
    const rules = [];
    for (const sh of document.styleSheets) {
      try {
        for (const r of sh.cssRules) if (r.selectorText) rules.push(r);
      } catch (e) {}
    }
    const declared = (el, prop) => {
      let v = '';
      for (const r of rules) if (r.style[prop] && el.matches(r.selectorText)) v = r.style[prop];
      return el.style[prop] || v;
    };
    for (const el of root.querySelectorAll('*')) {
      // Only text badges, units and caption lines (not layers, photos, knobs or full-width bars).
      if (el.parentElement === root || el.closest('svg')) continue;
      if (![...el.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim())) continue;
      const cs = getComputedStyle(el);
      const ml = declared(el, 'marginLeft');
      const mr = declared(el, 'marginRight');
      if (!!ml !== !!mr && !/auto/.test(ml + mr)) {
        el.style.marginLeft = mr || '0px';
        el.style.marginRight = ml || '0px';
      }
      if (cs.position !== 'absolute' || !el.offsetWidth) continue;
      if (!el.closest('[class$="-cap"]') && el.offsetWidth > 0.6 * el.parentElement.clientWidth) continue;
      const l = declared(el, 'left');
      const r = declared(el, 'right');
      if (!l === !r || /auto/.test(l + r)) continue;
      el.style.left = r || 'auto';
      el.style.right = l || 'auto';
    }
  };
  const fit = () => {
    if (!root.clientWidth) return;
    mirror();
    for (const s of caps) {
      s.style.fontSize = '';
      const box = s.parentElement.clientWidth;
      const base = parseFloat(getComputedStyle(s).fontSize);
      let size = base;
      while (s.offsetWidth > box && size > base * 0.7) s.style.fontSize = `${(size -= 1)}px`;
    }
    // UI text: shrink while its letters stick out of its own box or out of any box around it,
    // up to and including the card it sits in (the first absolutely placed ancestor).
    const range = document.createRange();
    const sticksOut = (el) => {
      let L = Infinity;
      let R = -Infinity;
      for (const c of el.childNodes) {
        if (c.nodeType !== 3 || !c.nodeValue.trim()) continue;
        range.selectNodeContents(c);
        const r = range.getBoundingClientRect();
        L = Math.min(L, r.left);
        R = Math.max(R, r.right);
      }
      for (let a = el; a && a !== root; a = a.parentElement) {
        const r = a.getBoundingClientRect();
        const cs = getComputedStyle(a);
        const k = a.offsetWidth ? r.width / a.offsetWidth : 1;
        const pl = Math.max(0, parseFloat(cs.paddingLeft) - 4) * k;
        const pr = Math.max(0, parseFloat(cs.paddingRight) - 4) * k;
        if (L < r.left + pl - 1 || R > r.right - pr + 1) return true;
        if (a !== el && /absolute|fixed/.test(cs.position)) break;
      }
      return false;
    };
    for (const el of root.querySelectorAll('div, span, small, b')) {
      if (el.closest('[class$="-cap"]')) continue;
      if (![...el.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim())) continue;
      el.style.fontSize = '';
      if (!el.offsetWidth) continue;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (sticksOut(el) && size > base * 0.6) el.style.fontSize = `${(size -= 1)}px`;
    }
  };
  // The scene is hidden (no size) until its clip starts, so fit again whenever it gets a size,
  // and once the fonts are in.
  fit();
  if (document.fonts) document.fonts.ready.then(fit);
  if (window.ResizeObserver) new ResizeObserver(() => root.clientWidth && fit()).observe(root);
}

const CSS = (lang) => `
    /* i18n (${lang}) */
${fonts[lang].map((f) => `    @font-face { font-family: "${f.family}"; src: url("${f.src}") format("woff2"); font-weight: 100 900; unicode-range: ${f.range};${TALL.test(f.src) ? ' ascent-override: 97%; descent-override: 26%; line-gap-override: 0%;' : ''} }`).join('\n')}
`;
// Arabic, Devanagari and Chinese fonts have much taller line metrics than Inter / Fraunces;
// give them Inter's so cards keep their height.
const TALL = /arabic|devanagari|-sc-/;

for (const lang of langs) {
  const T = JSON.parse(fs.readFileSync(path.join(here, `${lang}.json`), 'utf8'));
  const out = path.join(project, '.i18n', lang);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'compositions'), { recursive: true });
  for (const f of ['index.html', 'hyperframes.json', 'meta.json', 'package.json']) fs.copyFileSync(path.join(project, f), path.join(out, f));
  fs.cpSync(path.join(project, 'assets'), path.join(out, 'assets'), { recursive: true });
  for (const f of fs.readdirSync(path.join(project, 'compositions'))) {
    let html = fs.readFileSync(path.join(project, 'compositions', f), 'utf8');
    const id = html.match(/data-composition-id="([^"]+)"/)[1];
    html = html.replace('</style>', `${CSS(lang)}  </style>`);
    const run = `\n  <script>\n    (${translate.toString()})(document.querySelector('[data-composition-id="${id}"]:not([data-composition-src])'), ${JSON.stringify(T)}, ${RTL.has(lang)}, "${lang}");\n  </script>\n  <script>`;
    html = html.replace(/\n\s*<script>/, run);
    fs.writeFileSync(path.join(out, 'compositions', f), html);
  }
  console.log(`built ${path.relative(project, out)}`);
}
