/*
 * VentaIQ launch film — deterministic timeline.
 *
 * Every visual is a pure function of time: window.renderAt(t) puts the stage in the state for
 * second t. The renderer (render/render.mjs) steps t frame by frame and screenshots the stage.
 * window.CUES lists every sound-sync event; audio/score.py reads it so picture and sound share
 * one source of truth.
 *
 * Product pixels come only from real captures (assets/screens). Crops, masks, zooms and moves
 * are applied on top; nothing in the UI is redrawn.
 */
(() => {
  const W = 1920;
  const H = 1080;
  const DUR = 20.0;
  const BEAT = 0.5; // 120 BPM
  const A = '../assets/';

  // ── math ────────────────────────────────────────────────────────────────────
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const inv = (a, b, v) => clamp((v - a) / (b - a));
  const E = {
    lin: (t) => t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inCubic: (t) => t * t * t,
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    outQuart: (t) => 1 - Math.pow(1 - t, 4),
    outQuint: (t) => 1 - Math.pow(1 - t, 5),
    outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
    inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
    inOutExpo: (t) =>
      t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2,
    inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
    outBack: (t, s = 1.5) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2),
    inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  };
  const P = (t, a, b, ease = E.outCubic) => ease(inv(a, b, t));
  /** Damped spring step response, t in seconds since start. Overshoots a little. */
  function spring(t, freq = 2.4, damp = 0.62) {
    if (t <= 0) return 0;
    const w = 2 * Math.PI * freq;
    const wd = w * Math.sqrt(1 - damp * damp);
    return 1 - Math.exp(-damp * w * t) * (Math.cos(wd * t) + ((damp * w) / wd) * Math.sin(wd * t));
  }
  function rng(seed) {
    return () => {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  const lerpRect = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

  // ── cue sheet (sound sync) ──────────────────────────────────────────────────
  const CUES = [];
  // While a scene is built, its authored times are mapped into the film clock (see `scene` below).
  let CUE_REMAP = null;
  const cue = (t, kind, gain = 1, extra = {}) => {
    const at = CUE_REMAP ? CUE_REMAP(t) : t;
    CUES.push({ t: Math.round(at * 1000) / 1000, kind, gain, ...extra });
  };

  // ── DOM helpers ─────────────────────────────────────────────────────────────
  const stage = document.getElementById('stage');
  function el(tag, cls, parent, style) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (style) Object.assign(e.style, style);
    (parent || stage).appendChild(e);
    return e;
  }
  const show = (e, on) => {
    e.style.display = on ? '' : 'none';
  };
  const tf = (e, s) => {
    e.style.transform = s;
  };
  const op = (e, v) => {
    e.style.opacity = String(clamp(v));
  };

  const IMG = {};
  const GEO = {};
  const loadImg = (key, src) =>
    new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res((IMG[key] = i));
      i.onerror = () => rej(new Error('missing ' + src));
      i.src = src;
    });

  const WEB = [
    'inbox-unselected', 'chat-enquiry', 'chat-autoreply', 'inbox-overview', 'followup-open',
    'followup-typed', 'followup-filled', 'followup-saved', 'chat-handoff',
  ];

  /** A canvas holding a crop of a capture, drawn at the capture's native density. */
  function crop(shot, box, { pad = 0, cls = 'crop', parent, density } = {}) {
    const img = IMG[shot];
    const d = density || img.naturalWidth / W;
    const c = el('canvas', cls, parent);
    const bw = box.w + pad * 2;
    const bh = box.h + pad * 2;
    c.width = Math.round(bw * d);
    c.height = Math.round(bh * d);
    c.getContext('2d').drawImage(img, (box.x - pad) * d, (box.y - pad) * d, bw * d, bh * d, 0, 0, c.width, c.height);
    c.style.width = bw + 'px';
    c.style.height = bh + 'px';
    c.style.left = box.x - pad + 'px';
    c.style.top = box.y - pad + 'px';
    return c;
  }
  /** A full capture placed in its own 1920×1080 coordinate space. */
  function fullShot(shot, parent) {
    const i = el('img', '', parent);
    i.src = IMG[shot].src;
    return i;
  }
  /** Point a 1920×1080 "space" at region R so it fills a viewport of size vw×vh. */
  function aim(space, R, vw, vh) {
    const s = Math.max(vw / R.w, vh / R.h);
    const tx = vw / 2 - (R.x + R.w / 2) * s;
    const ty = vh / 2 - (R.y + R.h / 2) * s;
    tf(space, `translate(${tx}px,${ty}px) scale(${s})`);
    return { s, tx, ty };
  }
  /** Region of aspect vw/vh centred on (cx, cy) with height h. */
  const region = (cx, cy, h, aspect) => ({ x: cx - (h * aspect) / 2, y: cy - h / 2, w: h * aspect, h });

  /** Kinetic line: words in masks. spec = array of word HTML strings. */
  function line(parent, words, cls, style) {
    const root = el('div', 'type ' + cls, parent, style);
    const items = [];
    words.forEach((w, i) => {
      const wrap = el('span', 'w', root);
      const inner = el('span', '', wrap);
      inner.innerHTML = w;
      items.push(inner);
      if (i < words.length - 1) root.appendChild(document.createTextNode(' '));
    });
    return { root, items };
  }
  /** Reveal words (rise through mask) starting at the given times. */
  function revealWords(items, times, t, dur = 0.42, from = 105) {
    items.forEach((it, i) => {
      const p = P(t, times[i], times[i] + dur, E.outExpo);
      tf(it, `translateY(${(1 - p) * from}%)`);
      it.style.opacity = String(clamp(p * 1.6));
    });
  }
  function exitWords(items, t0, t, dur = 0.3, stagger = 0.03, to = -110) {
    items.forEach((it, i) => {
      const p = P(t, t0 + i * stagger, t0 + i * stagger + dur, E.inCubic);
      if (p > 0) {
        tf(it, `translateY(${p * to}%)`);
        it.style.opacity = String(1 - p);
      }
    });
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    parent.appendChild(e);
    return e;
  }

  // ── background: ivory, fine grid, slow glows, grain ──────────────
  const bg = el('canvas', 'layer');
  bg.width = W;
  bg.height = H;
  const bgx = bg.getContext('2d');
  const gridTile = document.createElement('canvas');
  gridTile.width = W + 128;
  gridTile.height = H + 128;
  {
    const g = gridTile.getContext('2d');
    g.strokeStyle = 'rgba(22,32,63,0.07)';
    g.lineWidth = 1;
    for (let x = 0; x <= gridTile.width; x += 64) {
      g.beginPath();
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, gridTile.height);
      g.stroke();
    }
    for (let y = 0; y <= gridTile.height; y += 64) {
      g.beginPath();
      g.moveTo(0, y + 0.5);
      g.lineTo(gridTile.width, y + 0.5);
      g.stroke();
    }
    g.fillStyle = 'rgba(169,123,38,0.22)';
    for (let x = 0; x <= gridTile.width; x += 64) for (let y = 0; y <= gridTile.height; y += 64) g.fillRect(x - 0.5, y - 0.5, 2, 2);
  }
  const gridTmp = document.createElement('canvas');
  gridTmp.width = W;
  gridTmp.height = H;
  const glowKeys = [
    // t, navy glow (x,y,r,a), gold glow (x,y,r,a), grid opacity
    [0.0, [960, 540, 900, 0.32], [960, 560, 520, 0.04], 0.35],
    [2.0, [960, 540, 1000, 0.5], [960, 520, 640, 0.1], 0.55],
    [3.5, [1300, 540, 900, 0.45], [520, 520, 520, 0.08], 0.5],
    [5.0, [1300, 540, 900, 0.42], [420, 460, 520, 0.07], 0.42],
    [11.0, [1000, 560, 1000, 0.45], [1450, 600, 600, 0.08], 0.45],
    [14.8, [960, 470, 900, 0.5], [960, 420, 560, 0.14], 0.5],
    [20.0, [960, 470, 980, 0.52], [960, 430, 620, 0.16], 0.45],
  ];
  function glowAt(t) {
    let i = 0;
    while (i < glowKeys.length - 2 && t > glowKeys[i + 1][0]) i++;
    const [t0, n0, g0, o0] = glowKeys[i];
    const [t1, n1, g1, o1] = glowKeys[i + 1];
    const p = E.inOutSine(inv(t0, t1, t));
    return { n: n0.map((v, k) => lerp(v, n1[k], p)), g: g0.map((v, k) => lerp(v, g1[k], p)), grid: lerp(o0, o1, p) };
  }
  function drawBg(t) {
    const gl = glowAt(t);
    const base = bgx.createRadialGradient(960, 520, 0, 960, 520, 1250);
    base.addColorStop(0, '#F7F4EC');
    base.addColorStop(0.55, '#F1EEE7');
    base.addColorStop(1, '#E1DCD0');
    bgx.globalCompositeOperation = 'source-over';
    bgx.globalAlpha = 1;
    bgx.fillStyle = base;
    bgx.fillRect(0, 0, W, H);
    const blob = (x, y, r, a, rgb) => {
      const g = bgx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb},${a})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      bgx.fillStyle = g;
      bgx.fillRect(0, 0, W, H);
    };
    const wob = Math.sin(t * 0.7) * 40;
    bgx.globalCompositeOperation = 'multiply';
    blob(gl.n[0] + wob, gl.n[1] - wob * 0.5, gl.n[2], gl.n[3] * 0.22, '29,87,71');
    blob(gl.g[0] - wob, gl.g[1] + wob * 0.4, gl.g[2], gl.g[3] * 1.4, '179,143,69');
    bgx.globalCompositeOperation = 'source-over';
    // grid drifts slowly; masked to an ellipse so edges fall to black
    const gc = gridTmp.getContext('2d');
    gc.globalCompositeOperation = 'source-over';
    gc.clearRect(0, 0, W, H);
    const off = (t * 9) % 64;
    gc.drawImage(gridTile, -64 + off, -64 + off * 0.5);
    gc.globalCompositeOperation = 'destination-in';
    const m = gc.createRadialGradient(960, 540, 120, 960, 540, 980);
    m.addColorStop(0, 'rgba(0,0,0,1)');
    m.addColorStop(1, 'rgba(0,0,0,0)');
    gc.fillStyle = m;
    gc.fillRect(0, 0, W, H);
    bgx.globalAlpha = gl.grid;
    bgx.drawImage(gridTmp, 0, 0);
    bgx.globalAlpha = 1;
  }

  // ── grain + vignette (top of stack, added last) ────────────────────────────
  const grains = [];
  function makeGrain(seed) {
    const c = document.createElement('canvas');
    c.width = W / 2;
    c.height = H / 2;
    const g = c.getContext('2d');
    const d = g.createImageData(c.width, c.height);
    const r = rng(seed);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = 110 + r() * 40;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    return c;
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  Scenes
  // ════════════════════════════════════════════════════════════════════════════
  const scenes = [];
  /*
   * A scene's window is in film time. `remap` (optional) says its authored clock runs from
   * `remap.old` to `remap.new`, so a scene can be lengthened or shortened without rewriting its
   * internal timings: the picture and the sound cues are mapped through the same line.
   */
  const scene = (name, t0, t1, build, remap = null) => scenes.push({ name, t0, t1, build, remap });

  // Layout constants
  const COL_X = 150; // left type column
  const VP1 = { x: 820, y: 196, w: 980, h: 688 };
  const VP2 = { x: 820, y: 112, w: 980, h: 856 };
  const VP3 = { x: 1040, y: 98, w: 680, h: 884 };
  const WEBWIN = { x: 92, y: 318, w: 1064, h: 598.5 }; // 16:9 content under a 34px bar

  // ─── 1. Problem + 2. Assembly + name (0 → 5.15) ────────────────────────────
  scene('open', 0, 5.2, (root) => {
    const G = () => GEO['inbox-unselected'];
    const O = () => GEO['inbox-overview'];
    // Assembled app placement (2.0 → 3.2): whole app at 0.86, centred.
    const SA = 0.86;
    const AX = (W - W * SA) / 2;
    const AY = (H - H * SA) / 2 + 6;
    // Exploded placement (3.3 → 5.0): panes only, moved right.
    const SB = 0.6;
    const BX = 1020 - 452 * SB;
    const BY = 540 - 580 * SB;

    const group = el('div', 'layer origin0', root);
    const panes = el('div', 'layer origin0', group);
    const header = crop('inbox-overview', { x: 0, y: 0, w: 1920, h: 60 }, { parent: panes });
    const nav = crop('inbox-overview', { x: 0, y: 60, w: 270, h: 1020 }, { parent: panes });
    const ob = O().boxes;
    const listU = crop('inbox-unselected', G().boxes.list, { parent: panes, cls: 'crop pane' });
    const listO = crop('inbox-overview', ob.list, { parent: panes, cls: 'crop pane' });
    const chat = crop('inbox-overview', ob.chat, { parent: panes, cls: 'crop pane' });
    const side = crop('inbox-overview', ob.side, { parent: panes, cls: 'crop pane' });
    const scan = el('div', 'abs', panes, {
      left: ob.side.x + 'px', width: ob.side.w + 'px', height: '2px',
      background: 'linear-gradient(90deg, rgba(169,123,38,0), #A97B26 20%, #3A519C 50%, #A97B26 80%, rgba(169,123,38,0))',
      boxShadow: '0 0 18px 4px rgba(213,168,82,0.55)',
    });

    // Fragments: real list rows (unselected inbox) + real customer bubbles.
    const fragLayer = el('div', 'layer', root);
    const rows = G().boxes.rows;
    const layout = [
      // [cx, cy, scale, rot, depth(0 sharp..3 far)] — hand placed around the headline
      [420, 190, 1.2, -6, 0],
      [1500, 168, 1.08, 5, 1],
      [175, 548, 0.92, 4, 2],
      [1748, 560, 0.98, -4, 1],
      [455, 912, 1.16, 3, 0],
      [1445, 906, 1.2, -5, 0],
      [968, 112, 0.8, 2, 3],
      [972, 990, 0.86, -2, 2],
      [128, 300, 0.78, -8, 3],
    ];
    const missed = new Set([4, 6, 8]);
    const frags = rows.map((box, i) => {
      const c = crop('inbox-unselected', box, { parent: fragLayer, cls: 'crop frag' });
      c.style.left = '0px';
      c.style.top = '0px';
      const [cx, cy, s, r, z] = layout[i];
      return { c, box, cx, cy, s, r, z, i, kind: 'row' };
    });
    const bub = O().boxes.bubbles;
    [
      ['m1', 1590, 318, 1.12, 4, 1],
      ['m3', 300, 772, 1.08, -3, 1],
    ].forEach(([k, cx, cy, s, r, z], j) => {
      const box = bub[k];
      const c = crop('inbox-overview', box, { parent: fragLayer, cls: 'crop frag' });
      c.style.left = '0px';
      c.style.top = '0px';
      frags.push({ c, box, cx, cy, s, r, z, i: rows.length + j, kind: k });
    });
    const appear = frags.map((f, i) => 0.04 + i * 0.105);
    appear.forEach((tt, i) => cue(tt, 'blip', 0.55 + (i % 3) * 0.12, { pan: (frags[i].cx - 960) / 960 }));

    // Headline
    const headBack = el('div', 'abs', root, {
      left: '260px', top: '340px', width: '1400px', height: '420px', borderRadius: '50%',
      background: 'radial-gradient(closest-side, rgba(241,238,231,0.92), rgba(241,238,231,0.65) 55%, rgba(241,238,231,0))',
    });
    const head1 = line(root, ['Sales', 'shouldn’t'], 'display', { fontSize: '122px', top: '398px', left: '0px', width: W + 'px', textAlign: 'center' });
    const head2 = line(root, ['feel', ''], 'display', { fontSize: '122px', top: '530px', left: '0px', width: W + 'px', textAlign: 'center' });
    const head = { root: el('div', 'layer', root), items: [...head1.items, ...head2.items] };
    head.root.appendChild(head1.root);
    head.root.appendChild(head2.root);
    const collapseLine = el('div', 'abs', root, {
      left: '0px', top: '539px', width: W + 'px', height: '2px',
      background: 'linear-gradient(90deg, rgba(169,123,38,0), #A97B26 30%, #3A519C 50%, #A97B26 70%, rgba(169,123,38,0))',
      boxShadow: '0 0 24px 6px rgba(213,168,82,0.45)', transformOrigin: '50% 50%',
    });
    // "scattered." as individually placed letters
    const scat = head.items[3];
    scat.innerHTML = '';
    const letters = [];
    const lr = rng(7);
    'scattered.'.split('').forEach((ch) => {
      const s = el('span', '', scat, { display: 'inline-block' });
      s.textContent = ch;
      letters.push({ s, dx: (lr() - 0.5) * 8, dy: (lr() - 0.5) * 38, rot: (lr() - 0.5) * 20 });
    });
    const wordT = [0.12, 0.45, 0.78, 1.1];
    wordT.forEach((tt) => cue(tt, 'word', 0.8));
    cue(1.45, 'riser', 1, { dur: 0.55 });
    cue(1.86, 'whoosh', 0.9, { dur: 0.45 });
    cue(2.0, 'impact', 1);

    // Name type (3.3 → 5.0)
    const meet = line(root, ['Meet', 'Venta<span class="gold">IQ</span>.'], 'display', { fontSize: '116px', left: COL_X + 'px', top: '466px' });
    const your = line(root, ['Your'], 'display', { fontSize: '100px', left: COL_X + 'px', top: '446px' });
    const agentic = line(root, ['<span class="gold">Agentic</span>', 'CRM.'], 'display', { fontSize: '100px', left: COL_X + 'px', top: '552px' });
    const T_MEET = [3.26, 3.4];
    const T_YOUR = [3.98, 4.08, 4.16];
    cue(3.02, 'whoosh', 0.6, { dur: 0.5 });
    T_MEET.forEach((tt) => cue(tt, 'type', 0.9));
    T_YOUR.forEach((tt) => cue(tt, 'type', 0.8));
    cue(2.52, 'tick', 0.7);
    cue(2.5, 'data', 0.6, { dur: 0.35 });
    cue(2.72, 'scan', 0.7, { dur: 0.36 });
    cue(2.62, 'tick', 0.5);
    cue(2.68, 'tick', 0.45);

    // Gold context thread (3.75 → 4.7): customer detail → AI panel known info
    const svg = svgEl('svg', { class: 'overlay', viewBox: `0 0 ${W} ${H}` }, root);
    const defs = svgEl('defs', {}, svg);
    const gr = svgEl('linearGradient', { id: 'thr1', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
    svgEl('stop', { offset: '0', 'stop-color': '#A97B26', 'stop-opacity': '0.0' }, gr);
    svgEl('stop', { offset: '0.25', 'stop-color': '#A97B26', 'stop-opacity': '0.95' }, gr);
    svgEl('stop', { offset: '1', 'stop-color': '#D5A852', 'stop-opacity': '0.95' }, gr);
    const thread = svgEl('path', { fill: 'none', stroke: 'url(#thr1)', 'stroke-width': '2.2', 'stroke-linecap': 'round' }, svg);
    const threadGlow = svgEl('path', { fill: 'none', stroke: '#D5A852', 'stroke-width': '9', 'stroke-opacity': '0.18', 'stroke-linecap': 'round' }, svg);
    const dot = svgEl('circle', { r: '5', fill: '#16296B' }, svg);
    const ring = svgEl('circle', { r: '10', fill: 'none', stroke: '#A97B26', 'stroke-width': '1.5' }, svg);
    cue(3.66, 'shimmer', 0.6, { dur: 0.8 });

    return (t) => {
      // fragments
      const pullA = 1.9;
      const pullB = 2.42;
      const exploded = P(t, 2.98, 3.46, E.inOutCubic);
      // where the assembled app maps a 1920-space point
      const ax = (x) => AX + x * SA;
      const ay = (y) => AY + y * SA;
      frags.forEach((f, idx) => {
        const ta = appear[idx];
        const life = t - ta;
        if (life < 0) {
          op(f.c, 0);
          return;
        }
        const pop = spring(life, 2.6, 0.6);
        const drift = life;
        let x = f.cx + Math.sin(idx * 1.7 + t * 0.9) * 10 + (f.cx - 960) * 0.02 * drift;
        let y = f.cy + Math.cos(idx * 1.3 + t * 0.8) * 8 + (f.cy - 540) * 0.02 * drift;
        let s = f.s * (0.86 + 0.14 * pop) * (1 + 0.012 * drift);
        let r = f.r + Math.sin(t * 0.6 + idx) * 1.2;
        let blur = [0, 0.6, 1.6, 3][f.z];
        let o = clamp(life / 0.14);
        let gray = 0;
        let bright = 1 - f.z * 0.08;
        if (missed.has(idx)) {
          const m = P(t, 0.95, 1.8, E.inOutCubic);
          gray = m;
          bright *= 1 - 0.45 * m;
          y += m * 70;
          blur += m * 2.2;
          o *= 1 - 0.35 * m;
        }
        // pull into place
        const k = idx < 9 ? idx * 0.022 : 0.12;
        const p = P(t, pullA + k, pullB + k * 0.5, E.inOutExpo);
        if (p > 0) {
          const tb = f.kind === 'row' ? f.box : bub[f.kind];
          const tx = ax(tb.x + tb.w / 2);
          const ty = ay(tb.y + tb.h / 2);
          x = lerp(x, tx, p);
          y = lerp(y, ty, p);
          s = lerp(s, SA, p);
          r = lerp(r, 0, p);
          blur = lerp(blur, 0, p) + Math.sin(p * Math.PI) * 2.5;
          gray = lerp(gray, 0, p);
          bright = lerp(bright, 1, p);
          o = lerp(o, 1, Math.min(1, p * 2));
        }
        const fadeAt = f.kind === 'row' ? 2.46 : 2.62;
        o *= 1 - P(t, fadeAt, fadeAt + 0.08, E.lin);
        op(f.c, o);
        show(f.c, o > 0.001);
        tf(f.c, `translate(${x - (f.box.w * s) / 2}px,${y - (f.box.h * s) / 2}px) scale(${s}) rotate(${r}deg)`);
        f.c.style.filter = `blur(${blur.toFixed(2)}px) grayscale(${gray.toFixed(2)}) brightness(${bright.toFixed(2)})`;
        f.c.style.boxShadow = p > 0.95 ? 'none' : '';
      });

      // headline
      const hp = P(t, 0, 0.3);
      op(headBack, hp * (1 - P(t, 1.95, 2.15)));
      revealWords(head.items.slice(0, 3), wordT, t, 0.4);
      const sp = P(t, wordT[3], wordT[3] + 0.4, E.outExpo);
      scat.style.opacity = String(clamp(sp * 1.5));
      // letters arrive aligned, drift apart (the noise), then snap back on the downbeat
      const spread = P(t, 1.22, 1.8, E.inOutSine) * (1 - P(t, 1.82, 1.94, E.outBack));
      letters.forEach((L, i) => {
        const appearL = P(t, wordT[3] + i * 0.025, wordT[3] + 0.32 + i * 0.025, E.outExpo);
        const jitter = Math.sin(t * 7 + i) * 2 * spread;
        const dx = L.dx * spread + jitter;
        const dy = L.dy * spread + (1 - appearL) * 60;
        tf(L.s, `translate(${dx}px,${dy}px) rotate(${L.rot * spread}deg)`);
        L.s.style.opacity = String(appearL);
      });
      // FIX: the headline collapses into one gold line on the downbeat (no ghosting over the rows)
      const col = P(t, 1.9, 2.04, E.inExpo);
      tf(head.root, `scaleY(${1 - 0.985 * col}) scaleX(${1 + 0.06 * col})`);
      head.root.style.transformOrigin = '960px 540px';
      op(head.root, 1 - P(t, 1.98, 2.06, E.lin));
      const lw = P(t, 1.96, 2.12, E.outExpo);
      tf(collapseLine, `scaleX(${lw}) scaleY(${1 + 2 * (1 - P(t, 2.0, 2.3))})`);
      op(collapseLine, (t > 1.96 ? 1 : 0) * (1 - P(t, 2.1, 2.38, E.inCubic)));
      show(head.root, t < 2.1);
      show(collapseLine, t > 1.9 && t < 2.4);
      show(headBack, t < 2.4);

      // assembled app
      const ex = exploded;
      const gs = lerp(SA, SB, ex);
      const gx = lerp(AX, BX, ex);
      const gy = lerp(AY, BY, ex);
      tf(group, `translate(${gx}px,${gy}px) scale(${gs})`);
      op(listU, P(t, 2.24, 2.44, E.lin));
      op(listO, P(t, 2.5, 2.6, E.lin));
      const cp = P(t, 2.5, 2.88, E.outCubic);
      chat.style.clipPath = `inset(0 0 ${(1 - cp) * 100}% 0 round 14px)`;
      op(chat, cp > 0 ? 1 : 0);
      const sp2 = P(t, 2.7, 3.06, E.inOutCubic);
      side.style.clipPath = `inset(0 0 ${(1 - sp2) * 100}% 0 round 14px)`;
      op(side, sp2 > 0 ? 1 : 0);
      scan.style.top = ob.side.y + ob.side.h * sp2 - 1 + 'px';
      op(scan, sp2 > 0 && sp2 < 1 ? 1 : 0);
      const hdr = P(t, 2.58, 2.92, E.outExpo) * (1 - P(t, 3.0, 3.3, E.lin));
      op(header, hdr);
      tf(header, `translateY(${(1 - P(t, 2.58, 2.92, E.outExpo)) * -40}px)`);
      const nv = P(t, 2.64, 2.98, E.outExpo) * (1 - P(t, 3.0, 3.25, E.lin));
      op(nav, nv);
      tf(nav, `translateX(${(1 - P(t, 2.64, 2.98, E.outExpo)) * -50}px)`);
      // explode: panes separate a little in depth
      const drift = Math.sin(t * 1.1) * 4;
      tf(listU, `translate(${-46 * ex}px,${(22 + drift) * ex}px) scale(${1 - 0.04 * ex})`);
      tf(listO, `translate(${-46 * ex}px,${(22 + drift) * ex}px) scale(${1 - 0.04 * ex})`);
      tf(side, `translate(${54 * ex}px,${(-18 - drift) * ex}px) scale(${1 + 0.03 * ex})`);
      [listU, listO].forEach((e) => (e.style.filter = `brightness(${1 - 0.18 * ex})`));
      // zoom-through to feature 1
      const zt = P(t, 4.86, 5.06, E.inExpo);
      if (zt > 0) {
        const cx = gx + (ob.chat.x + ob.chat.w / 2) * gs;
        const cy = gy + (ob.chat.y + 260) * gs;
        tf(group, `translate(${cx}px,${cy}px) scale(${1 + zt * 0.9}) translate(${-cx}px,${-cy}px) translate(${gx}px,${gy}px) scale(${gs})`);
        group.style.filter = `blur(${zt * 10}px)`;
        op(group, 1 - zt);
      } else {
        group.style.filter = 'none';
        op(group, t >= 2.2 ? 1 : 0);
      }
      show(group, t >= 2.2);

      // name type
      const toEyebrow = P(t, 3.86, 4.18, E.inOutCubic);
      revealWords(meet.items, T_MEET, t, 0.46);
      tf(meet.root, `translate(0px,${-toEyebrow * 92}px) scale(${1 - toEyebrow * 0.52})`);
      meet.root.style.transformOrigin = '0 0';
      revealWords(your.items, [T_YOUR[0]], t, 0.44);
      revealWords(agentic.items, T_YOUR.slice(1), t, 0.44);
      if (t > 4.78) {
        exitWords(meet.items, 4.78, t, 0.22, 0.02);
        exitWords(your.items, 4.8, t, 0.22, 0.02);
        exitWords(agentic.items, 4.82, t, 0.22, 0.02);
      }
      [meet, your, agentic].forEach((L) => show(L.root, t > 3.1 && t < 5.15));

      // context thread: chat "Jaipur" → AI panel known info
      const th = P(t, 3.66, 4.2, E.inOutCubic);
      const thOut = P(t, 4.55, 4.8, E.lin);
      const showThread = t > 3.66 && t < 4.82;
      [thread, threadGlow, dot, ring].forEach((e) => e.setAttribute('visibility', showThread ? 'visible' : 'hidden'));
      if (showThread) {
        const ph = O().boxes.phrases.m3Jaipur[0];
        const ki = O().boxes.sections['KNOWN INFO'];
        const sb = ob.side;
        const k = 1 + 0.03 * ex;
        // chat pane is untransformed; side pane is translate(54ex, (-18-drift)ex) scale(k), origin 0 0
        const p0 = { x: gx + (ph.x + ph.w / 2) * gs, y: gy + (ph.y + ph.h + 3) * gs };
        const kx = sb.x + 54 * ex + (ki.x + 4 - sb.x) * k;
        const ky = sb.y + (-18 - drift) * ex + (ki.y + ki.h - 10 - sb.y) * k;
        const p1 = { x: gx + kx * gs, y: gy + ky * gs };
        const d = `M ${p0.x} ${p0.y} C ${p0.x + 120} ${p0.y + 120}, ${p1.x - 160} ${p1.y + 40}, ${p1.x} ${p1.y}`;
        thread.setAttribute('d', d);
        threadGlow.setAttribute('d', d);
        const len = thread.getTotalLength();
        thread.setAttribute('stroke-dasharray', `${len}`);
        thread.setAttribute('stroke-dashoffset', `${len * (1 - th)}`);
        threadGlow.setAttribute('stroke-dasharray', `${len}`);
        threadGlow.setAttribute('stroke-dashoffset', `${len * (1 - th)}`);
        const pt = thread.getPointAtLength(len * th);
        dot.setAttribute('cx', pt.x);
        dot.setAttribute('cy', pt.y);
        ring.setAttribute('cx', p1.x);
        ring.setAttribute('cy', p1.y);
        const rp = P(t, 4.16, 4.55, E.outCubic);
        ring.setAttribute('r', String(6 + rp * 16));
        ring.setAttribute('stroke-opacity', String((1 - rp) * (th >= 1 ? 1 : 0)));
        [thread, threadGlow, dot].forEach((e) => e.setAttribute('opacity', String(1 - thOut)));
      }
    };
  });

  // ─── Feature column (type on the left) ─────────────────────────────────────
  function featureColumn(root, { num, words, lines, steps, t0, t1, stepTimes }) {
    const eyebrow = line(root, [`${num}&nbsp;&nbsp;/&nbsp;&nbsp;03`], 'eyebrow', { left: COL_X + 'px', top: '300px' });
    const L = lines.map((ws, i) => line(root, ws, 'label', { fontSize: '84px', left: COL_X + 'px', top: 350 + i * 92 + 'px' }));
    const st = el('div', 'steps', root, { left: COL_X + 'px', top: 360 + lines.length * 92 + 46 + 'px' });
    const S = steps.map((txt) => {
      const row = el('div', 's', st);
      const dot = el('div', 'dot', row);
      const tx = el('div', '', row);
      tx.textContent = txt;
      return { row, dot, tx };
    });
    const allWords = L.flatMap((l) => l.items);
    const times = allWords.map((_, i) => t0 + 0.12 + i * 0.07);
    times.forEach((tt, i) => i % 2 === 0 && cue(tt, 'type', 0.55));
    return (t) => {
      const vis = t > t0 - 0.05 && t < t1 + 0.4;
      [eyebrow.root, st, ...L.map((l) => l.root)].forEach((e) => show(e, vis));
      if (!vis) return;
      revealWords(eyebrow.items, [t0], t, 0.4);
      revealWords(allWords, times, t, 0.42);
      S.forEach((s, i) => {
        const on = P(t, stepTimes[i], stepTimes[i] + 0.18, E.outCubic);
        const appear = P(t, t0 + 0.2 + i * 0.06, t0 + 0.5 + i * 0.06, E.outExpo);
        op(s.row, appear);
        tf(s.row, `translateY(${(1 - appear) * 14}px)`);
        s.tx.style.color = on > 0.5 ? '#16203F' : '#9A9AA0';
        s.dot.style.background = on > 0.01 ? `rgba(213,168,82,${0.35 + 0.65 * on})` : '#D9D3C6';
        s.dot.style.boxShadow = `0 0 ${14 * on}px ${3 * on}px rgba(213,168,82,${0.45 * on})`;
      });
      if (t > t1) {
        exitWords([...eyebrow.items, ...allWords], t1, t, 0.2, 0.01);
        const e = P(t, t1, t1 + 0.2, E.inCubic);
        op(st, 1 - e);
      } else op(st, 1);
    };
  }

  /** Rounded viewport onto a real capture: returns { vp, space, setRect, aim } */
  function viewport(root) {
    const vp = el('div', 'viewport', root);
    const space = el('div', 'space', vp);
    el('div', 'rim', vp);
    let rect = { x: 0, y: 0, w: 100, h: 100 };
    let cam = { s: 1, tx: 0, ty: 0 };
    return {
      vp,
      space,
      setRect(r, extra = '') {
        rect = r;
        Object.assign(vp.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
        tf(vp, extra);
      },
      aim(R) {
        cam = aim(space, R, rect.w, rect.h);
        return cam;
      },
      /** stage coords of a point in capture space (ignores the vp's own transform). */
      map(p) {
        return { x: rect.x + cam.tx + p.x * cam.s, y: rect.y + cam.ty + p.y * cam.s };
      },
      get cam() {
        return cam;
      },
    };
  }

  // ─── 3. Feature 1 — Respond with context (5.0 → 6.65) ──────────────────────
  scene('f1', 4.95, 6.85, (root) => {
    const col = featureColumn(root, {
      num: '01',
      lines: [['Respond'], ['with', 'context.']],
      steps: ['Customer enquiry', 'AI auto-reply', 'Context-aware response'],
      t0: 5.02,
      t1: 6.44,
      stepTimes: [5.12, 5.32, 6.02],
    });
    const v = viewport(root);
    const base = fullShot('chat-enquiry', v.space);
    const B = GEO['inbox-overview'].boxes.bubbles;
    const withLabel = (b) => ({ x: b.x - 4, y: b.y - 18, w: b.w + 8, h: b.h + 20 });
    const m2 = crop('inbox-overview', withLabel(B.m2), { parent: v.space });
    const m3 = crop('inbox-overview', { x: B.m3.x - 2, y: B.m3.y - 2, w: B.m3.w + 4, h: B.m3.h + 4 }, { parent: v.space });
    const m4 = crop('inbox-overview', withLabel(B.m4), { parent: v.space });
    const pops = [
      [m2, 5.3, 'right'],
      [m3, 5.72, 'left'],
      [m4, 6.0, 'right'],
    ];
    cue(5.0, 'whoosh', 0.75, { dur: 0.35 });
    cue(5.0, 'downbeat', 1);
    pops.forEach(([, tt, side]) => cue(tt, side === 'right' ? 'popAI' : 'popIn', 1));
    cue(6.14, 'shimmer', 0.7, { dur: 0.5 });

    const svg = svgEl('svg', { class: 'overlay', viewBox: `0 0 ${W} ${H}` }, root);
    const unders = ['m3Polished', 'm3Jaipur', 'm4Polished', 'm4Jaipur'].map((k) =>
      svgEl('line', { stroke: '#A97B26', 'stroke-width': '3.5', 'stroke-linecap': 'round' }, svg),
    );
    const link = svgEl('path', { fill: 'none', stroke: '#A97B26', 'stroke-width': '2.2', 'stroke-dasharray': '1 7', 'stroke-linecap': 'round' }, svg);
    const R0 = { x: 772, y: 101, w: 636, h: 636 / (VP1.w / VP1.h) };
    const R1 = { x: 782, y: 101, w: 616, h: 616 / (VP1.w / VP1.h) };

    return (t) => {
      const vis = t > 4.95 && t < 6.85;
      show(v.vp, vis);
      show(svg, vis);
      col(t);
      if (!vis) return;
      // entrance: punch in from the zoom-through
      const inP = P(t, 5.0, 5.3, E.outExpo);
      // exit: whip left
      const outP = P(t, 6.5, 6.72, E.inCubic);
      v.setRect(VP1, `translateX(${-outP * 520}px) scale(${lerp(1.07, 1, inP)})`);
      v.vp.style.filter = inP < 1 || outP > 0 ? `blur(${(1 - inP) * 9 + outP * 10}px)` : 'none';
      op(v.vp, inP * (1 - outP));
      const cam = v.aim(lerpRect(R0, R1, P(t, 5.0, 6.6, E.inOutSine)));
      pops.forEach(([c, tt, side]) => {
        const life = t - tt;
        const sp = spring(life, 3.0, 0.58);
        const o = clamp(life / 0.1);
        c.style.transformOrigin = side === 'right' ? '100% 100%' : '0% 100%';
        tf(c, `translateY(${(1 - sp) * 16}px) scale(${0.9 + 0.1 * sp})`);
        op(c, life > 0 ? o : 0);
      });
      // context underlines + link (customer detail → AI reply)
      const ph = GEO['inbox-overview'].boxes.phrases;
      const keys = ['m3Polished', 'm3Jaipur', 'm4Polished', 'm4Jaipur'];
      const starts = [6.1, 6.16, 6.28, 6.34];
      keys.forEach((k, i) => {
        const r = ph[k][0];
        const a = v.map({ x: r.x, y: r.y + r.h + 1.5 });
        const b = v.map({ x: r.x + r.w, y: r.y + r.h + 1.5 });
        const p = P(t, starts[i], starts[i] + 0.2, E.outCubic) * (1 - outP);
        unders[i].setAttribute('x1', a.x);
        unders[i].setAttribute('y1', a.y);
        unders[i].setAttribute('x2', lerp(a.x, b.x, p));
        unders[i].setAttribute('y2', b.y);
        unders[i].setAttribute('opacity', p > 0 ? '1' : '0');
      });
      const ja = ph.m3Jaipur[0];
      const jb = ph.m4Jaipur[0];
      const a = v.map({ x: ja.x + ja.w + 6, y: ja.y + ja.h / 2 });
      const b = v.map({ x: jb.x + jb.w / 2, y: jb.y + jb.h + 4 });
      const lp = P(t, 6.2, 6.42, E.inOutCubic) * (1 - outP);
      const d = `M ${a.x} ${a.y} C ${a.x + 160} ${a.y}, ${b.x} ${b.y + 90}, ${b.x} ${b.y + 4}`;
      link.setAttribute('d', d);
      const len = link.getTotalLength();
      if (lp > 0 && lp < 1) link.setAttribute('d', subPath(link, len * lp));
      link.setAttribute('opacity', lp > 0 ? '1' : '0');
      svg.style.transform = `translateX(${-outP * 520}px)`;
      base.style.opacity = '1';
    };
  });

  function subPath(pathEl, upto) {
    const n = 24;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const p = pathEl.getPointAtLength((upto * i) / n);
      pts.push(`${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    return pts.join(' ');
  }

  // ─── 4. Feature 2 — Automate the next move (6.55 → 8.4) ────────────────────
  scene('f2', 6.5, 10.65, (root) => {
    const col = featureColumn(root, {
      num: '02',
      lines: [['Automate'], ['the', 'next', 'move.']],
      steps: ['Planned message', 'Marketing material', 'Follow-up scheduled'],
      t0: 6.6,
      t1: 10.3,
      stepTimes: [7.2, 9.4, 9.95],
    });
    const v = viewport(root);
    const g = GEO['followup-open'].boxes;
    const base = fullShot('followup-open', v.space);
    const saved = fullShot('inbox-overview', v.space); // modal closed, before the toasts arrive
    // Field background sampled from the real empty input, so mid-typing frames show no placeholder.
    const sample = (b) => {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const d = IMG['followup-open'].naturalWidth / W;
      c.getContext('2d').drawImage(IMG['followup-open'], (b.x + b.w - 6) * d, (b.y + b.h - 6) * d, 1, 1, 0, 0, 1, 1);
      const [r, gg, bb] = c.getContext('2d').getImageData(0, 0, 1, 1).data;
      return `rgb(${r},${gg},${bb})`;
    };
    const patch = (b) =>
      el('div', 'abs', v.space, {
        left: b.x + 2 + 'px', top: b.y + 2 + 'px', width: b.w - 4 + 'px', height: b.h - 4 + 'px', borderRadius: '6px', background: sample(b),
      });
    const notesPatch = patch(g.notes);
    const plannedPatch = patch(g.planned);
    const pad = { x: -6, y: -4, w: 12, h: 8 };
    const grow = (b) => ({ x: b.x + pad.x, y: b.y + pad.y, w: b.w + pad.w, h: b.h + pad.h });
    const notes = crop('followup-typed', grow(g.notes), { parent: v.space });
    const planned1 = crop('followup-typed', { x: g.planned.x - 6, y: g.planned.y - 4, w: g.planned.w + 12, h: 33 }, { parent: v.space });
    const planned2 = crop('followup-typed', { x: g.planned.x - 6, y: g.planned.y + 29, w: g.planned.w + 12, h: g.planned.h - 25 }, { parent: v.space });
    const due = crop('followup-filled', grow(g.due), { parent: v.space });
    const material = crop('followup-filled', grow(g.material), { parent: v.space });
    const helper = crop('followup-filled', { x: g.helper.x - 6, y: g.helper.y - 4, w: g.helper.w + 12, h: g.helper.h + 8 }, { parent: v.space });
    const save = crop('followup-filled', { x: g.save.x - 2, y: g.save.y - 2, w: g.save.w + 4, h: g.save.h + 4 }, { parent: v.space });
    const hl = el('div', 'abs', v.space, {
      left: g.helper.x - 8 + 'px', top: g.helper.y - 5 + 'px', width: g.helper.w + 16 + 'px', height: g.helper.h + 10 + 'px',
      borderRadius: '8px', background: 'linear-gradient(90deg, rgba(213,168,82,0.28), rgba(213,168,82,0.08))',
      boxShadow: 'inset 0 0 0 1px rgba(169,123,38,0.55)', mixBlendMode: 'multiply',
    });
    const toasts = GEO['followup-saved'].boxes.toasts;
    const toastEls = toasts.map((b) => crop('followup-saved', b, { parent: v.space }));

    // cursor + ripple live on the stage (not scaled with the UI)
    const cursor = el('div', 'cursor', root);
    cursor.innerHTML =
      '<svg viewBox="0 0 34 44" width="34" height="44"><path d="M3 2 L3 34 L11.5 26.5 L17 39.5 L22.5 37.2 L17 24.6 L28.5 24.6 Z" fill="#fff" stroke="#0b1224" stroke-width="2.2" stroke-linejoin="round"/></svg>';
    const ripple = el('div', 'ripple', root);

    const ASP = VP2.w / VP2.h;
    const RW = region(960, 540, 700, ASP); // whole modal
    const RF = region(958, 600, 470, ASP); // fields → save
    const RT = { x: 1416, y: 770, w: 520, h: 520 / ASP }; // toasts, real position

    // Typing is readable (0.8–0.9 s per field), the helper line holds before the save click, and the saved state holds before the modal leaves.
    const T = { notes: [7.35, 8.15], p1: [8.3, 8.85], p2: [8.85, 9.2], due: 9.3, material: 9.4, helper: 9.5, click: 9.85, saved: 9.95 };
    cue(6.55, 'whip', 0.9, { dur: 0.3 });
    for (let tt = T.notes[0]; tt < T.p2[1]; tt += 0.045) cue(tt, 'key', 0.35 + 0.2 * Math.sin(tt * 40));
    cue(T.material, 'select', 0.8);
    cue(T.helper, 'shimmer', 0.55, { dur: 0.4 });
    cue(T.click, 'click', 1);
    cue(T.saved + 0.04, 'success', 1);
    cue(T.saved, 'whoosh', 0.45, { dur: 0.25 });

    const typed = (c, a, b, t, steps = 26) => {
      const p = P(t, a, b, E.lin);
      const q = Math.floor(p * steps) / steps;
      c.style.clipPath = `inset(0 ${(1 - q) * 100}% 0 0)`;
      op(c, p > 0 ? 1 : 0);
    };

    return (t) => {
      const vis = t > 6.5 && t < 10.65;
      show(v.vp, vis);
      show(cursor, vis);
      show(ripple, vis);
      col(t);
      if (!vis) return;
      const inP = P(t, 6.52, 6.78, E.outExpo);
      const outP = P(t, 10.4, 10.65, E.inCubic);
      v.setRect(VP2, `translateX(${(1 - inP) * 560 - outP * 520}px)`);
      v.vp.style.filter = inP < 1 || outP > 0 ? `blur(${(1 - inP) * 12 + outP * 10}px)` : 'none';
      op(v.vp, Math.min(inP * 1.4, 1) * (1 - outP));
      // camera: whole modal → fields → toasts
      const push = P(t, 6.9, 7.45, E.inOutCubic);
      const pan = P(t, T.saved - 0.02, T.saved + 0.24, E.inOutExpo);
      let R = lerpRect(RW, RF, push);
      R = lerpRect(R, RT, pan);
      v.aim(R);
      op(notesPatch, t > T.notes[0] ? 1 : 0);
      op(plannedPatch, t > T.p1[0] ? 1 : 0);
      typed(notes, T.notes[0], T.notes[1], t, 22);
      typed(planned1, T.p1[0], T.p1[1], t, 24);
      typed(planned2, T.p2[0], T.p2[1], t, 18);
      op(due, P(t, T.due, T.due + 0.06, E.lin));
      op(material, P(t, T.material, T.material + 0.08, E.lin));
      op(helper, P(t, T.helper, T.helper + 0.08, E.lin));
      const hlp = P(t, T.helper + 0.04, T.helper + 0.3, E.outCubic) * (1 - P(t, T.click - 0.05, T.click + 0.1, E.lin));
      op(hl, hlp);
      hl.style.clipPath = `inset(0 ${(1 - P(t, T.helper + 0.04, T.helper + 0.3, E.outCubic)) * 100}% 0 0 round 8px)`;
      // Save press
      const press = P(t, T.click - 0.02, T.click + 0.04, E.outCubic) * (1 - P(t, T.click + 0.06, T.click + 0.16, E.outCubic));
      op(save, P(t, T.material, T.material + 0.05, E.lin));
      save.style.transformOrigin = '50% 50%';
      tf(save, `scale(${1 - 0.05 * press})`);
      save.style.filter = `brightness(${1 - 0.18 * press})`;
      // modal closes into the saved state
      const closed = P(t, T.saved - 0.02, T.saved + 0.08, E.lin);
      op(saved, closed);
      [notes, planned1, planned2, due, material, helper, save, hl, notesPatch, plannedPatch].forEach((e) => (e.style.visibility = closed >= 1 ? 'hidden' : 'visible'));
      toastEls.forEach((c, i) => {
        const tt = T.saved + 0.06 + i * 0.08;
        const s = spring(t - tt, 2.8, 0.75);
        tf(c, `translateX(${(1 - s) * 60}px)`);
        op(c, t > tt ? clamp((t - tt) / 0.1) : 0);
      });
      // cursor path → Save button
      const sb = g.save;
      const target = v.map({ x: sb.x + sb.w * 0.42, y: sb.y + sb.h * 0.55 });
      const cp = P(t, 9.1, T.click - 0.03, E.inOutCubic);
      const start = { x: VP2.x + VP2.w + 60, y: VP2.y + VP2.h - 40 };
      const ctrl = { x: lerp(start.x, target.x, 0.2), y: target.y + 90 };
      const bx = (1 - cp) * (1 - cp) * start.x + 2 * (1 - cp) * cp * ctrl.x + cp * cp * target.x;
      const by = (1 - cp) * (1 - cp) * start.y + 2 * (1 - cp) * cp * ctrl.y + cp * cp * target.y;
      const cursorOut = P(t, T.saved + 0.05, T.saved + 0.2, E.lin);
      tf(cursor, `translate(${bx - 3}px,${by - 2}px) scale(${1 - 0.14 * press})`);
      op(cursor, P(t, 9.0, 9.1, E.lin) * (1 - cursorOut) * (1 - outP));
      const rp = P(t, T.click, T.click + 0.32, E.outCubic);
      const rs = 10 + rp * 56;
      Object.assign(ripple.style, { left: target.x - rs / 2 + 'px', top: target.y - rs / 2 + 'px', width: rs + 'px', height: rs + 'px' });
      op(ripple, t > T.click ? 1 - rp : 0);
      base.style.opacity = '1';
    };
  });

  // ─── 5. Feature 3 — Turn conversations into action (8.2 → 9.95) ───────────
  scene('f3', 10.65, 12.8, (root) => {
    const col = featureColumn(root, {
      num: '03',
      lines: [['Turn'], ['conversations'], ['into', 'action.']],
      steps: ['AI summary', 'Buying signals', 'Next stage'],
      t0: 8.28,
      t1: 9.62,
      stepTimes: [8.84, 9.04, 9.26],
    });
    const v = viewport(root);
    const before = fullShot('chat-autoreply', v.space);
    const after = fullShot('inbox-overview', v.space);
    const handoff = fullShot('chat-handoff', v.space);
    const s = GEO['inbox-overview'].boxes.sections;
    const scanLine = el('div', 'abs', v.space, {
      left: s['item:AI'].x + 'px', width: s['item:AI'].w + 'px', height: '2px',
      background: 'linear-gradient(90deg, rgba(169,123,38,0), #A97B26 18%, #3A519C 50%, #A97B26 82%, rgba(169,123,38,0))',
      boxShadow: '0 0 16px 4px rgba(213,168,82,0.55)',
    });
    const boxOf = (b, p = 6) => ({ x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p });
    const hiDefs = [
      [boxOf(s.summary, 7), 8.84],
      [boxOf(s['BUYING SIGNALS'], 7), 9.04],
      [boxOf(s['NEXT STAGE'], 7), 9.26],
    ];
    const his = hiDefs.map(([b]) =>
      el('div', 'abs', v.space, {
        left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px', borderRadius: '8px',
        boxShadow: 'inset 0 0 0 1px rgba(169,123,38,0.85), 0 0 22px rgba(213,168,82,0.35)',
        background: 'rgba(213,168,82,0.07)',
      }),
    );
    const hot = crop('inbox-overview', { x: s['BUYING SIGNALS'].x - 2, y: s['BUYING SIGNALS'].y + 17, w: 54, h: 22 }, { parent: v.space });
    const ASP = VP3.w / VP3.h;
    const aiB = GEO['chat-autoreply'].boxes.sections['item:AI'];
    const aiA = s['item:AI'];
    const Rb = { x: 1408, y: aiB.y - 12, w: 331, h: 331 / ASP };
    const Ra = { x: 1408, y: aiA.y - 12, w: 331, h: 331 / ASP };
    cue(8.2, 'whip', 0.85, { dur: 0.3 });
    cue(8.58, 'scan', 0.9, { dur: 0.32 });
    hiDefs.forEach(([, tt], i) => cue(tt, i === 1 ? 'badge' : 'tick', i === 1 ? 1 : 0.7));

    return (t) => {
      const vis = t > 8.15 && t < 10.3;
      show(v.vp, vis);
      col(t);
      if (!vis) return;
      const inP = P(t, 8.2, 8.46, E.outExpo);
      // 9.72 → 10.15: this viewport becomes the web window of the ecosystem shot
      const morph = P(t, 9.72, 10.18, E.inOutCubic);
      const rect = lerpRect(VP3, WEBWIN, morph);
      v.setRect(rect, `translateX(${(1 - inP) * 560}px)`);
      v.vp.style.borderRadius = lerp(22, 0, morph) + 'px';
      v.vp.style.borderTopLeftRadius = v.vp.style.borderTopRightRadius = lerp(22, 0, morph) + 'px';
      v.vp.style.borderBottomLeftRadius = v.vp.style.borderBottomRightRadius = lerp(22, 14, morph) + 'px';
      v.vp.style.filter = inP < 1 ? `blur(${(1 - inP) * 12}px)` : 'none';
      op(v.vp, Math.min(inP * 1.4, 1) * (t > 10.12 ? 0 : 1));
      const sp = P(t, 8.56, 8.86, E.inOutCubic);
      let R = lerpRect(Rb, Ra, sp);
      R = lerpRect(R, { x: 0, y: 0, w: 1920, h: 1080 }, morph);
      v.aim(R);
      after.style.clipPath = `inset(0 0 ${(1 - sp) * 100}% 0)`;
      op(handoff, P(t, 9.9, 10.1, E.lin));
      // the scan line rides the reveal edge (in capture space, inside the AI panel)
      scanLine.style.top = lerp(aiA.y, aiA.y + aiA.h + 20, sp) + 'px';
      op(scanLine, sp > 0 && sp < 1 ? 1 : 0);
      his.forEach((h, i) => {
        const tt = hiDefs[i][1];
        const p = P(t, tt, tt + 0.2, E.outCubic) * (1 - P(t, 9.62, 9.8, E.lin));
        op(h, p);
        h.style.transformOrigin = '50% 50%';
        tf(h, `scale(${1.04 - 0.04 * p})`);
      });
      const bp = t - 9.04;
      const pulse = bp > 0 ? Math.exp(-bp * 6) * Math.sin(bp * 18) : 0;
      hot.style.transformOrigin = '30% 50%';
      tf(hot, `scale(${1 + 0.22 * Math.max(0, pulse) + 0.06 * P(t, 9.04, 9.2) * (1 - P(t, 9.5, 9.7))})`);
      op(hot, t > 9.0 && t < 9.9 ? 1 : 0);
      hot.style.filter = `drop-shadow(0 0 ${10 * P(t, 9.04, 9.2)}px rgba(239,68,68,0.6))`;
      before.style.opacity = '1';
    };
  }, { old: [8.15, 10.3], new: [10.65, 12.8] });

  // ─── 6. Web + mobile (9.75 → 12.7) ─────────────────────────────────────────
  scene('eco', 12.8, 15.4, (root) => {
    // web window: same rect the F3 viewport morphs into
    const winWrap = el('div', 'abs', root);
    const bar = el('div', 'window-bar', winWrap);
    bar.innerHTML = '<i></i><i></i><i></i><span class="url"><b>ventaiq.si</b>/dashboard/inbox</span>';
    const win = viewport(winWrap);
    const web = fullShot('chat-handoff', win.space);
    const phones = [
      { shot: 'mobile-inbox', x: 1496, y: 236, scale: 0.9, t: 10.12 },
      { shot: 'mobile-chat', x: 1206, y: 268, scale: 1.0, t: 10.26 },
    ].map((p) => {
      const ph = el('div', 'phone', root, { left: p.x + 'px', top: p.y + 'px', width: '352px', height: (352 - 22) * (2676 / 1236) + 22 + 'px' });
      const scr = el('div', 'screen', ph);
      const img = el('img', '', scr);
      img.src = IMG[p.shot].src;
      el('div', 'cam', ph);
      return { ...p, el: ph };
    });
    const type = line(root, ['Web.', 'Mobile.', 'Always', '<span class="gold">in</span>', '<span class="gold">sync.</span>'], 'label', {
      fontSize: '76px', top: '112px', left: '0px', width: W + 'px', textAlign: 'center',
    });
    const T_TYPE = [10.02, 10.5, 10.98, 11.06, 11.12];
    [10.02, 10.5, 10.98].forEach((tt) => cue(tt, 'type', 0.9));
    cue(9.72, 'pullback', 1, { dur: 0.5 });
    phones.forEach((p) => cue(p.t, 'rise', 0.8, { dur: 0.4 }));
    cue(10.72, 'sync', 0.9, { dur: 0.5 });
    cue(11.32, 'syncPulse', 0.7);
    cue(11.82, 'syncPulse', 0.6);
    cue(12.05, 'riser', 0.9, { dur: 0.5 });

    const svg = svgEl('svg', { class: 'overlay', viewBox: `0 0 ${W} ${H}` }, root);
    const path = svgEl('path', { fill: 'none', stroke: '#A97B26', 'stroke-width': '2.2', 'stroke-linecap': 'round' }, svg);
    const glow = svgEl('path', { fill: 'none', stroke: '#D5A852', 'stroke-width': '10', 'stroke-opacity': '0.16', 'stroke-linecap': 'round' }, svg);
    const pulses = [0, 1].map(() => svgEl('circle', { r: '6', fill: '#16296B' }, svg));
    const ends = [0, 1].map(() => svgEl('circle', { r: '8', fill: 'none', stroke: '#A97B26', 'stroke-width': '1.6' }, svg));
    const note = GEO['chat-handoff'].boxes.bubbles.m5;

    return (t) => {
      const vis = t > 9.7 && t < 12.75;
      [winWrap, svg, type.root, ...phones.map((p) => p.el)].forEach((e) => show(e, vis));
      if (!vis) return;
      // window appears exactly when the F3 viewport finishes morphing
      const wOn = t >= 10.12 ? 1 : 0;
      win.setRect(WEBWIN);
      win.vp.style.borderRadius = '0 0 14px 14px';
      win.aim({ x: 0, y: 0, w: 1920, h: 1080 });
      op(win.vp, wOn);
      Object.assign(bar.style, { left: WEBWIN.x + 'px', top: WEBWIN.y - 34 + 'px', width: WEBWIN.w + 'px' });
      const barP = P(t, 10.12, 10.3, E.outCubic);
      op(bar, barP);
      tf(bar, `translateY(${(1 - barP) * 34}px)`);
      bar.style.clipPath = `inset(0 0 ${0}px 0)`;
      // exit to logo
      const ex = P(t, 12.18, 12.6, E.inCubic);
      tf(winWrap, `translate(${960}px,${540}px) scale(${1 - ex * 0.14}) translate(${-960}px,${-540}px)`);
      winWrap.style.filter = ex > 0 ? `blur(${ex * 10}px)` : 'none';
      op(winWrap, 1 - ex);
      phones.forEach((p, i) => {
        const s = spring(t - p.t, 1.9, 0.72);
        const y = (1 - s) * 760;
        const rot = (1 - s) * (i === 0 ? 8 : 5);
        const drift = Math.sin((t - 10) * 1.2 + i) * 5;
        tf(p.el, `translate(${(1 - s) * 40}px,${y + drift - ex * 30}px) rotate(${rot}deg) scale(${p.scale * (1 - ex * 0.14)})`);
        op(p.el, (t > p.t ? 1 : 0) * (1 - ex));
        p.el.style.filter = (i === 0 ? 'brightness(0.82) ' : '') + (ex > 0 ? `blur(${ex * 10}px)` : '');
      });
      revealWords(type.items, T_TYPE, t, 0.42);
      if (t > 12.16) exitWords(type.items, 12.16, t, 0.26, 0.02);
      // sync thread: the same internal note on web → on Priyanka's phone
      const a = win.map({ x: note.x + note.w, y: note.y + note.h / 2 });
      const chatPhone = phones[1];
      const sx = (352 - 22) / 1236; // phone screen px per mobile-capture px
      const s1 = spring(t - chatPhone.t, 1.9, 0.72);
      const drift1 = Math.sin((t - 10) * 1.2 + 1) * 5;
      const py = chatPhone.y + 11 + (1 - s1) * 760 + drift1 - ex * 30;
      const b = { x: chatPhone.x + 11 + (1 - s1) * 40 + 262 * sx, y: py + 2308 * sx };
      const d = `M ${a.x + 6} ${a.y} C ${a.x + 150} ${a.y - 10}, ${b.x - 170} ${b.y}, ${b.x - 6} ${b.y}`;
      path.setAttribute('d', d);
      glow.setAttribute('d', d);
      const len = path.getTotalLength();
      const draw = P(t, 10.72, 11.18, E.inOutCubic);
      [path, glow].forEach((e) => {
        e.setAttribute('stroke-dasharray', `${len}`);
        e.setAttribute('stroke-dashoffset', `${len * (1 - draw)}`);
        e.setAttribute('opacity', String(1 - ex));
      });
      [11.32, 11.82].forEach((tt, i) => {
        const p = P(t, tt - 0.32, tt, E.inOutSine);
        const pt = path.getPointAtLength(len * p);
        pulses[i].setAttribute('cx', pt.x);
        pulses[i].setAttribute('cy', pt.y);
        pulses[i].setAttribute('opacity', p > 0 && p < 1 ? '1' : '0');
      });
      [a, b].forEach((pt, i) => {
        const since = t - 10.9 - i * 0.25;
        const rp = since > 0 ? (since % 0.5) / 0.5 : 0;
        ends[i].setAttribute('cx', i === 0 ? pt.x + 6 : pt.x - 6);
        ends[i].setAttribute('cy', pt.y);
        ends[i].setAttribute('r', String(6 + rp * 12));
        ends[i].setAttribute('stroke-opacity', String(since > 0 ? (1 - rp) * (1 - ex) : 0));
      });
    };
  }, { old: [9.7, 12.75], new: [12.8, 15.4] });

  // ─── 7. Lockup + CTA (12.35 → 18.0) ────────────────────────────────────────
  scene('end', 15.4, 20.0, (root) => {
    const wrap = el('div', 'layer', root);
    const lock = el('div', 'abs', wrap);
    const markH = 124;
    const markW = Math.round((markH * IMG.mark.naturalWidth) / IMG.mark.naturalHeight);
    const markBox = el('div', 'abs', lock, { width: markW + 'px', height: markH + 'px' });
    const mark = el('img', '', markBox, { width: markW + 'px', height: markH + 'px' });
    mark.src = IMG.mark.src;
    const glint = el('div', 'glint', markBox, {
      WebkitMaskImage: `url(${IMG.mark.src})`, maskImage: `url(${IMG.mark.src})`,
      WebkitMaskSize: '100% 100%', maskSize: '100% 100%',
    });
    const word = el('div', 'type display', lock, { fontSize: '112px', fontWeight: '700', letterSpacing: '-0.035em' });
    const wordLetters = [];
    'VentaIQ'.split('').forEach((ch, i) => {
      const w = el('span', 'w', word);
      const s = el('span', i >= 5 ? 'gold' : '', w);
      s.textContent = ch;
      wordLetters.push(s);
    });
    const head = line(wrap, ['Sell', 'smarter', 'with', 'Venta<span class="gold">IQ</span>.'], 'label', {
      fontSize: '90px', top: '418px', left: '0px', width: W + 'px', textAlign: 'center',
    });
    const sub = el('div', 'type sub', wrap, { fontSize: '40px', top: '546px', left: '0px', width: W + 'px', textAlign: 'center' });
    sub.textContent = 'Your Agentic CRM for conversations, automation and growth.';
    const rule = el('div', 'abs', wrap, { top: '642px', left: '900px', width: '120px', height: '2px', background: 'linear-gradient(90deg, rgba(213,168,82,0), #D5A852, rgba(213,168,82,0))' });
    const avail = el('div', 'type sub', wrap, { fontSize: '35px', top: '672px', left: '0px', width: W + 'px', textAlign: 'center', fontWeight: '600', color: '#5E657B' });
    avail.innerHTML = 'Available on <b style="color:#16203F">Web</b>, <b style="color:#16203F">Google Play</b> and <b style="color:#16203F">App Store</b>';
    const badges = el('div', 'abs', wrap, { top: '742px', left: '0px', width: W + 'px', display: 'flex', justifyContent: 'center', gap: '22px' });
    if (IMG.badgePlay && IMG.badgeApple) {
      [IMG.badgePlay, IMG.badgeApple].forEach((b) => {
        const i = el('img', '', badges, { height: '64px' });
        i.src = b.src;
      });
    }
    const hasBadges = !!(IMG.badgePlay && IMG.badgeApple);
    const pill = el('div', 'pill', wrap);
    pill.innerHTML = 'Start at <span class="gold" style="font-weight:700">ventaiq.si</span>';

    cue(12.5, 'logo', 1);
    cue(12.78, 'glint', 0.8, { dur: 0.6 });
    [13.36, 13.46, 13.56, 13.66].forEach((tt) => cue(tt, 'type', 0.55));
    cue(14.1, 'tick', 0.45);
    cue(14.72, 'tick', 0.45);
    cue(15.42, 'cta', 0.9);
    cue(16.6, 'glint', 0.6, { dur: 0.6 });

    let laid = false;
    return (t) => {
      const vis = t > 12.3;
      show(wrap, vis);
      if (!vis) return;
      if (!laid) {
        const ww = word.getBoundingClientRect().width;
        const total = markW + 30 + ww;
        const lx = (W - total) / 2;
        Object.assign(lock.style, { left: lx + 'px', top: '182px', width: total + 'px', height: markH + 'px' });
        Object.assign(markBox.style, { left: '0px', top: '0px' });
        Object.assign(word.style, { left: markW + 30 + 'px', top: (markH - 112 * 1.02) / 2 - 4 + 'px' });
        const pw = pill.getBoundingClientRect().width;
        Object.assign(pill.style, { left: (W - pw) / 2 + 'px', top: (hasBadges ? 846 : 778) + 'px' });
        laid = true;
      }
      const push = P(t, 12.4, 18.0, E.inOutSine);
      tf(wrap, `translate(960px,540px) scale(${1 + push * 0.025}) translate(-960px,-540px)`);
      const ms = spring(t - 12.5, 1.6, 0.68);
      markBox.style.transformOrigin = '50% 60%';
      tf(markBox, `scale(${0.72 + 0.28 * ms})`);
      op(markBox, P(t, 12.5, 12.68, E.lin));
      markBox.style.filter = `blur(${(1 - P(t, 12.5, 12.8, E.outCubic)) * 14}px) drop-shadow(0 18px 40px rgba(213,168,82,${0.22 * P(t, 12.6, 13.2)}))`;
      const gp1 = P(t, 12.78, 13.38, E.inOutCubic);
      const gp2 = P(t, 16.6, 17.2, E.inOutCubic);
      const gp = gp1 < 1 ? gp1 : gp2;
      glint.style.backgroundPosition = `${lerp(110, -10, gp)}% 0`;
      op(glint, (gp1 > 0 && gp1 < 1) || (gp2 > 0 && gp2 < 1) ? 0.9 : 0);
      wordLetters.forEach((s, i) => {
        const p = P(t, 12.66 + i * 0.035, 13.06 + i * 0.035, E.outExpo);
        tf(s, `translateY(${(1 - p) * 105}%)`);
        s.style.opacity = String(clamp(p * 1.5));
      });
      revealWords(head.items, [13.36, 13.46, 13.56, 13.66], t, 0.46);
      const sp = P(t, 14.1, 14.5, E.outCubic);
      op(sub, sp);
      tf(sub, `translateY(${(1 - sp) * 18}px)`);
      const rp = P(t, 14.55, 14.9, E.outCubic);
      tf(rule, `scaleX(${rp})`);
      op(rule, rp);
      const ap = P(t, 14.72, 15.1, E.outCubic);
      op(avail, ap);
      tf(avail, `translateY(${(1 - ap) * 16}px)`);
      const bpz = P(t, 15.0, 15.4, E.outCubic);
      op(badges, bpz);
      const cs = spring(t - 15.42, 2.1, 0.62);
      pill.style.transformOrigin = '50% 50%';
      tf(pill, `scale(${t > 15.42 ? 0.88 + 0.12 * cs : 0.88})`);
      op(pill, P(t, 15.42, 15.56, E.lin));
      const glow = 0.12 + 0.1 * Math.max(0, Math.sin((t - 15.6) * 2.4)) * P(t, 15.6, 16.0);
      pill.style.boxShadow = `inset 0 0 0 1.5px rgba(213,168,82,0.8), 0 20px 70px rgba(213,168,82,${glow.toFixed(3)})`;
    };
  }, { old: [12.3, 18.01], new: [15.4, 20.0] });

  // ════════════════════════════════════════════════════════════════════════════
  //  Boot
  // ════════════════════════════════════════════════════════════════════════════
  let updaters = [];
  let grainEl;
  let vignette;

  async function boot() {
    const jobs = WEB.map((n) => loadImg(n, `${A}screens/web/${n}.png`));
    jobs.push(loadImg('mobile-inbox', `${A}screens/mobile/mobile-inbox.png`));
    jobs.push(loadImg('mobile-chat', `${A}screens/mobile/mobile-chat.png`));
    jobs.push(loadImg('mark', `${A}brand/ventaiq-mark-cutout.png`));
    // Official store badges: used only if both files are present.
    const optional = [
      loadImg('badgePlay', `${A}badges/google-play-badge.png`).catch(() => null),
      loadImg('badgeApple', `${A}badges/app-store-badge-black.svg`).catch(() => null),
    ];
    const geo = WEB.map((n) =>
      fetch(`${A}screens/web/${n}.json`).then((r) => r.json()).then((j) => (GEO[n] = j)),
    );
    await Promise.all([...jobs, ...optional, ...geo]);
    await Promise.all(Object.values(IMG).map((i) => i.decode().catch(() => {})));
    await Promise.all(
      ['800 100px Sora', '700 100px Sora', '600 40px Sora', '500 30px Manrope', '600 30px Manrope', '800 20px Manrope'].map((f) =>
        document.fonts.load(f),
      ),
    );
    await document.fonts.ready;

    for (const s of scenes) {
      const root = el('div', 'layer', stage);
      root.dataset.scene = s.name;
      let fn;
      if (s.remap) {
        const [a0, a1] = s.remap.old;
        const [b0, b1] = s.remap.new;
        const toOld = (t) => a0 + ((t - b0) * (a1 - a0)) / (b1 - b0);
        const toNew = (x) => b0 + ((x - a0) * (b1 - b0)) / (a1 - a0);
        CUE_REMAP = toNew;
        fn = s.build(root);
        CUE_REMAP = null;
        const inner = fn;
        fn = (t) => inner(toOld(t));
      } else {
        fn = s.build(root);
      }
      updaters.push({ ...s, root, fn });
    }
    grainEl = el('canvas', 'layer', stage, { opacity: '0.04', mixBlendMode: 'overlay', imageRendering: 'pixelated' });
    grainEl.width = W / 2;
    grainEl.height = H / 2;
    grainEl.style.width = W + 'px';
    grainEl.style.height = H + 'px';
    for (let i = 0; i < 4; i++) grains.push(makeGrain(1234 + i * 77));
    vignette = el('div', 'layer', stage, {
      background: 'radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 55%, rgba(22,32,63,0.16) 100%)',
    });
    CUES.sort((a, b) => a.t - b.t);
  }

  function renderAt(t) {
    t = clamp(t, 0, DUR);
    drawBg(t);
    for (const u of updaters) {
      const on = t >= u.t0 && t <= u.t1;
      show(u.root, on);
      if (on) u.fn(t);
    }
    const gi = Math.floor(t * 30) % grains.length;
    const g = grainEl.getContext('2d');
    g.drawImage(grains[gi], 0, 0);
  }

  window.FILM = { W, H, DUR, BEAT };
  window.CUES = CUES;
  window.renderAt = renderAt;
  window.__ready = boot().then(() => {
    renderAt(0);
    return true;
  });
})();
