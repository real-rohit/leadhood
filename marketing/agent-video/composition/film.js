/*
 * VentaIQ AI Agent film — deterministic timeline (same engine idea as the launch film).
 *
 * window.renderAt(t) poses every layer for second t; render/render.mjs steps it frame by frame.
 * window.CUES lists every sound and voiceover in-point; audio/score.py and audio/voiceover.py
 * read them, so picture, sound and voice share one clock.
 *
 * Product pixels come only from real captures (assets/screens/web = the Next.js app, mobile =
 * the Flutter app). Cameras, crossfades, highlights, a cursor and captions sit on top; the UI is
 * never redrawn. The Agent Watch ladder in beat 8 is a designed explainer (labelled as such).
 */
(() => {
  const W = 1920;
  const H = 1080;
  const DUR = 100.6;
  const A = '../assets/';
  const BRAND = '../../launch-video/assets/brand/';

  // ── math ────────────────────────────────────────────────────────────────────
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const inv = (a, b, v) => clamp((v - a) / (b - a));
  const E = {
    lin: (t) => t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inCubic: (t) => t * t * t,
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
    inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
    inOutQuart: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - Math.pow(-2 * t + 2, 4) / 2),
  };
  const P = (t, a, b, ease = E.outCubic) => ease(inv(a, b, t));
  function spring(t, freq = 2.2, damp = 0.6) {
    if (t <= 0) return 0;
    const w = 2 * Math.PI * freq;
    const wd = w * Math.sqrt(1 - damp * damp);
    return 1 - Math.exp(-damp * w * t) * (Math.cos(wd * t) + ((damp * w) / wd) * Math.sin(wd * t));
  }

  // ── cues ────────────────────────────────────────────────────────────────────
  const CUES = [];
  const cue = (t, kind, gain = 1, extra = {}) => CUES.push({ t: Math.round(t * 1000) / 1000, kind, gain, ...extra });
  const vo = (t, id) => cue(t, 'vo', 1, { id });

  // ── DOM ─────────────────────────────────────────────────────────────────────
  const stage = document.getElementById('stage');
  function el(tag, cls, parent, style) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (style) Object.assign(e.style, style);
    (parent || stage).appendChild(e);
    return e;
  }
  const show = (e, on) => { e.style.display = on ? '' : 'none'; };
  const op = (e, v) => { e.style.opacity = String(clamp(v)); };
  const tf = (e, s) => { e.style.transform = s; };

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
    'm-edition-tall', 'm-ask-typed', 'm-ask-step1', 'm-ask-step2', 'm-ask-step3', 'm-ask-typing', 'm-answer', 'm-call',
    'm-call-hover', 'm-call-saved-typing', 'm-call-saved', 'm-ap-plan', 'm-ap-open', 'm-ap-run0', 'm-ap-run2', 'm-ap-run4',
    'm-ap-done-burst', 'm-ap-done-burst2', 'm-ap-done', 'm-rahul', 'm-draft-loading', 'm-draft', 'm-prod-step2', 'm-prod-step3',
    'm-products', 'm-camera-photo', 'm-read-step1', 'm-read-step2', 'm-form-tall', 'm-form-burst', 'm-form-done',
    'o-ask-typed', 'o-ask-step1', 'o-ask-step2', 'o-ask-step3', 'o-ask-typing', 'o-confirm', 'o-done-typing', 'o-done',
    'o-directives-tall', 'o-edition-tall', 'o-impact',
  ];
  const PHONE = ['phone-edition-1', 'phone-edition-2', 'phone-edition-3', 'phone-lead'];
  const box = (shot, name) => GEO[shot].boxes[name];
  const pad = (r, p = 8) => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p });

  /** A canvas holding a crop (CSS px of a capture) at the capture's native density. */
  function crop(shot, r, parent, scale = 1, cls = 'abs') {
    const img = IMG[shot];
    const d = img.naturalWidth / (GEO[shot]?.viewport.width || 1440);
    const c = el('canvas', cls, parent);
    c.width = Math.round(r.w * d);
    c.height = Math.round(r.h * d);
    c.getContext('2d').drawImage(img, r.x * d, r.y * d, r.w * d, r.h * d, 0, 0, c.width, c.height);
    c.style.width = r.w * scale + 'px';
    c.style.height = r.h * scale + 'px';
    return c;
  }

  // ── captions ────────────────────────────────────────────────────────────────
  function words(parent, html) {
    const items = [];
    // split on spaces outside tags
    const parts = html.match(/(<[^>]+>[^<]*<\/[^>]+>[^\s<]*|[^\s<]+)/g) || [];
    parts.forEach((w, i) => {
      const wrap = el('span', 'w', parent);
      const inner = el('span', '', wrap);
      inner.innerHTML = w;
      items.push(inner);
      if (i < parts.length - 1) parent.appendChild(document.createTextNode(' '));
    });
    return items;
  }
  const captions = [];
  function caption(root, t0, t1, { kicker, head, sub, top }) {
    const c = el('div', 'cap', root);
    let k = null;
    if (kicker) {
      k = el('div', 'kicker', c);
      k.innerHTML = kicker;
    }
    const h = el('div', 'head', c);
    const items = words(h, head);
    let s = null;
    if (sub) {
      s = el('div', 'sub', c);
      s.innerHTML = sub;
    }
    if (!kicker) h.style.marginTop = '0';
    cue(t0, 'word', 0.5);
    const cap = { c, k, items, s, t0, t1, top };
    captions.push(cap);
    return (t) => {
      const on = t >= t0 - 0.01 && t <= t1;
      show(c, on);
      if (!on) return;
      const out = P(t, t1 - 0.32, t1, E.inCubic);
      op(c, 1 - out);
      tf(c, `translateY(${-out * 14}px)`);
      if (k) {
        const kp = P(t, t0, t0 + 0.4);
        op(k, kp);
        tf(k, `translateX(${(1 - kp) * -16}px)`);
      }
      items.forEach((it, i) => {
        const p = P(t, t0 + 0.06 + i * 0.055, t0 + 0.5 + i * 0.055, E.outExpo);
        tf(it, `translateY(${(1 - p) * 105}%)`);
        it.style.opacity = String(clamp(p * 1.6));
      });
      if (s) {
        const sp = P(t, t0 + 0.35 + items.length * 0.04, t0 + 0.8 + items.length * 0.04);
        op(s, sp);
        tf(s, `translateY(${(1 - sp) * 14}px)`);
      }
    };
  }

  // ── browser window with camera-driven captures ──────────────────────────────
  const WIN = { x: 770, y: 66, w: 1068, h: 948 };
  const VIEW_W = WIN.w;
  const VIEW_H = WIN.h - 38;
  /** Camera keys [[t, {x, y, w}], …] in capture CSS px; eased between keys. */
  function camAt(keys, t) {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) {
      const [a, ra] = keys[i];
      const [b, rb, ease] = keys[i + 1];
      if (t <= b) {
        const p = (ease || E.inOutCubic)(inv(a, b, t));
        return { x: lerp(ra.x, rb.x, p), y: lerp(ra.y, rb.y, p), w: lerp(ra.w, rb.w, p) };
      }
    }
    return keys[keys.length - 1][1];
  }
  const cursorSvg =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 40"><path d="M3 2 L3 31 L10.5 24 L15.5 36 L20.5 34 L15.5 22.5 L26 22.5 Z" fill="#16203F" stroke="#FBFAF6" stroke-width="2.4" stroke-linejoin="round"/></svg>');

  /**
   * frames: [{ at, shot, cam?: keys }] crossfading in order. cam (scene default) moves every frame
   * unless the frame has its own. hl: [[t0, t1, rect]]. cursor: [[t, x, y]], clicks: [t].
   */
  function windowShot(root, t0, t1, { url = 'ventaiq.si/dashboard/agent', frames, cam, hl = [], cursor = [], clicks = [], enter = true, exit = true }) {
    const win = el('div', 'win', root, { left: WIN.x + 'px', top: WIN.y + 'px', width: WIN.w + 'px', height: WIN.h + 'px' });
    const bar = el('div', 'bar', win);
    el('i', '', bar); el('i', '', bar); el('i', '', bar);
    const u = el('div', 'url', bar);
    u.innerHTML = url.replace(/^([^/]+)/, '<b>$1</b>');
    const view = el('div', 'view', win);
    const layers = frames.map((f, i) => {
      const space = el('div', 'space', view);
      const img = el('img', '', space);
      img.src = IMG[f.shot].src;
      const vw = GEO[f.shot].viewport.width;
      img.style.width = vw + 'px';
      img.style.height = (IMG[f.shot].naturalHeight * vw) / IMG[f.shot].naturalWidth + 'px';
      space.style.zIndex = String(i + 1);
      return { ...f, space, end: frames[i + 1] ? frames[i + 1].at : Infinity };
    });
    // overlay space (highlights + cursor) follows the scene camera
    const over = el('div', 'space', view, { zIndex: '50' });
    const hls = hl.map(([a, b, r]) => ({ a, b, r, d: el('div', 'hl', over) }));
    const cur = cursor.length ? el('img', 'cursor', over) : null;
    if (cur) cur.src = cursorSvg;
    const ripples = clicks.map((c) => ({ c, d: el('div', 'ripple', over) }));
    clicks.forEach((c) => cue(c, 'click', 1));
    const FADE = 0.24;
    const place = (sp, r) => {
      const s = VIEW_W / r.w;
      tf(sp, `translate(${-r.x * s}px, ${-r.y * s}px) scale(${s})`);
      return s;
    };
    return (t) => {
      const on = t >= t0 && t <= t1;
      show(win, on);
      if (!on) return;
      const ein = enter ? P(t, t0, t0 + 0.5) : 1;
      const eout = exit ? P(t, t1 - 0.4, t1, E.inCubic) : 0;
      op(win, ein * (1 - eout));
      tf(win, `translateY(${(1 - ein) * 40 + eout * -20}px) scale(${1 - (1 - ein) * 0.02})`);
      const sceneCam = camAt(cam, t);
      layers.forEach((L, i) => {
        const nf = layers[i + 1] ? layers[i + 1].fade ?? FADE : FADE;
        const vis = i === 0 ? t < L.end + nf : t >= L.at && t < L.end + nf;
        show(L.space, vis);
        if (!vis) return;
        op(L.space, i === 0 ? 1 : P(t, L.at, L.at + (L.fade ?? FADE), E.lin));
        place(L.space, L.cam ? camAt(L.cam, t) : sceneCam);
      });
      const s = place(over, sceneCam);
      hls.forEach(({ a, b, r, d }) => {
        const p = P(t, a, a + 0.3) * (1 - P(t, b - 0.3, b));
        show(d, p > 0.001);
        if (p <= 0.001) return;
        const bw = 3 / s;
        Object.assign(d.style, {
          left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', borderWidth: bw + 'px',
          borderRadius: 12 / s + 'px', boxShadow: `0 0 0 ${6 / s}px rgba(201,149,54,0.18), 0 0 ${40 / s}px rgba(201,149,54,0.35)`,
        });
        op(d, p);
        tf(d, `scale(${1 + (1 - p) * 0.04})`);
        d.style.transformOrigin = '50% 50%';
      });
      if (cur) {
        // segments: a new one starts where two keys are more than 1.6 s apart
        const segs = [];
        cursor.forEach((k, i) => {
          if (!i || k[0] - cursor[i - 1][0] > 1.6) segs.push([]);
          segs[segs.length - 1].push(k);
        });
        const seg = segs.find((g, i) => t < (segs[i + 1] ? segs[i + 1][0][0] - 0.3 : Infinity)) || segs[segs.length - 1];
        const keys = seg;
        let x = keys[0][1];
        let y = keys[0][2];
        for (let i = 0; i < keys.length - 1; i++) {
          const [a, ax, ay] = keys[i];
          const [b, bx, by] = keys[i + 1];
          if (t >= a && t <= b) {
            const p = E.inOutCubic(inv(a, b, t));
            x = lerp(ax, bx, p) + Math.sin(p * Math.PI) * 18;
            y = lerp(ay, by, p) - Math.sin(p * Math.PI) * 10;
          } else if (t > b) {
            x = bx;
            y = by;
          }
        }
        const cp = P(t, keys[0][0] - 0.25, keys[0][0]) * (1 - P(t, keys[keys.length - 1][0] + 0.5, keys[keys.length - 1][0] + 0.8));
        show(cur, cp > 0.01);
        const press = clicks.some((c) => t >= c && t < c + 0.12) ? 0.86 : 1;
        Object.assign(cur.style, { left: x + 'px', top: y + 'px' });
        tf(cur, `scale(${(1 / s) * press})`);
        op(cur, cp);
        ripples.forEach(({ c, d }) => {
          const rp = P(t, c, c + 0.5, E.outCubic);
          const vis = t >= c && t < c + 0.5;
          show(d, vis);
          if (!vis) return;
          const r = (10 + rp * 34) / s;
          Object.assign(d.style, { left: x - r + 'px', top: y - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px', borderWidth: 3 / s + 'px' });
          op(d, 1 - rp);
        });
      }
    };
  }

  /** Phone with crossfading screens (each 412×892 logical, shown down to `screenH`). */
  function phoneShot(root, t0, t1, { x, y, w, frames }) {
    const sw = w - 24;
    const screenH = Math.round((sw * 780) / 412); // crop above the test-only "voice typing" note
    const ph = el('div', 'phone', root, { left: x + 'px', top: y + 'px', width: w + 'px', height: screenH + 24 + 'px' });
    const scr = el('div', 'screen', ph);
    el('div', 'cam', ph);
    const imgs = frames.map((f, i) => {
      const im = el('img', '', scr, { zIndex: String(i + 1) });
      im.src = IMG[f.shot].src;
      return { ...f, im, end: frames[i + 1] ? frames[i + 1].at : Infinity };
    });
    cue(t0, 'rise', 0.8);
    return (t) => {
      const on = t >= t0 && t <= t1;
      show(ph, on);
      if (!on) return;
      const sp = spring(t - t0, 1.5, 0.72);
      const out = P(t, t1 - 0.4, t1, E.inCubic);
      tf(ph, `translateY(${(1 - sp) * 260 + out * 60}px) rotate(${(1 - sp) * 4}deg)`);
      op(ph, P(t, t0, t0 + 0.25) * (1 - out));
      imgs.forEach((I, i) => {
        const vis = i === 0 ? t < I.end + 0.3 : t >= I.at && t < I.end + 0.3;
        show(I.im, vis);
        if (vis) op(I.im, i === 0 ? 1 : P(t, I.at, I.at + 0.3, E.lin));
      });
    };
  }

  // ── background ──────────────────────────────────────────────────────────────
  const bg = el('canvas', 'layer');
  bg.width = W;
  bg.height = H;
  const bgx = bg.getContext('2d');
  function drawBg(t) {
    const base = bgx.createRadialGradient(960, 520, 0, 960, 520, 1250);
    base.addColorStop(0, '#F8F5EE');
    base.addColorStop(0.55, '#F1EEE7');
    base.addColorStop(1, '#E2DDD1');
    bgx.fillStyle = base;
    bgx.fillRect(0, 0, W, H);
    const blob = (x, y, r, a, rgb) => {
      const g = bgx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb},${a})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      bgx.fillStyle = g;
      bgx.fillRect(0, 0, W, H);
    };
    const wob = Math.sin(t * 0.35) * 60;
    blob(1300 + wob, 520, 900, 0.07, '22,41,107');
    blob(420 - wob, 640 + wob * 0.3, 700, 0.09, '201,149,54');
    bgx.strokeStyle = 'rgba(22,32,63,0.045)';
    bgx.lineWidth = 1;
    const off = (t * 6) % 64;
    bgx.beginPath();
    for (let x = -64 + off; x < W; x += 64) { bgx.moveTo(x + 0.5, 0); bgx.lineTo(x + 0.5, H); }
    for (let y = -64 + off * 0.5; y < H; y += 64) { bgx.moveTo(0, y + 0.5); bgx.lineTo(W, y + 0.5); }
    bgx.stroke();
  }

  // ════════════════════════════════════════════════════════════════════════════
  //  Scenes
  // ════════════════════════════════════════════════════════════════════════════
  const scenes = [];
  const scene = (name, t0, t1, build) => scenes.push({ name, t0, t1, build });
  const COL = { x: 395, y: 122, w: 920 }; // the agent column, whole width

  // 1 ─ Hook (0 → 6.2)
  scene('hook', 0, 6.3, (root) => {
    const orbWrap = el('div', 'abs', root, { left: '780px', top: '150px', width: '360px', height: '360px' });
    const orb = crop('m-edition-tall', { x: 416, y: 80, w: 104, h: 104 }, orbWrap, 360 / 104);
    orb.style.borderRadius = '50%';
    const glow = el('div', 'abs', orbWrap, { left: '-90px', top: '-90px', width: '540px', height: '540px', borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(201,149,54,0.28), rgba(201,149,54,0))', zIndex: '-1' });
    const head = el('div', 'abs', root, { top: '560px', width: W + 'px', textAlign: 'center', font: "520 108px/1.05 'Fraunces', serif", letterSpacing: '-0.025em', color: '#16203F' });
    const items = words(head, "Your team's <span class=g style=color:#A97B26>AI co-pilot.</span>");
    const sub = el('div', 'abs', root, { top: '718px', width: W + 'px', textAlign: 'center', font: "500 50px/1.2 'Inter', sans-serif", color: '#5E657B' });
    sub.innerHTML = 'It makes sure <b style="color:#16203F">nothing is missed.</b>';
    const tag = el('div', 'abs', root, { top: '860px', width: W + 'px', textAlign: 'center', font: "700 24px/1 'Inter', sans-serif", letterSpacing: '0.3em', color: '#16296B' });
    tag.textContent = 'VENTAIQ AI AGENT';
    vo(0.5, 'hook');
    cue(0.2, 'swell', 1, { dur: 1.2 });
    cue(1.0, 'word', 0.7);
    cue(2.6, 'word', 0.6);
    return (t) => {
      const sp = spring(t - 0.15, 1.2, 0.7);
      const out = P(t, 5.9, 6.3, E.inCubic);
      tf(orbWrap, `scale(${(0.6 + 0.4 * sp) * (1 + 0.03 * Math.sin(t * 2.2)) * (1 - out * 0.2)}) rotate(${t * 18}deg)`);
      op(orbWrap, P(t, 0.1, 0.6) * (1 - out));
      op(glow, 0.6 + 0.4 * Math.sin(t * 2.2));
      items.forEach((it, i) => {
        const p = P(t, 0.9 + i * 0.13, 1.5 + i * 0.13, E.outExpo);
        tf(it, `translateY(${(1 - p) * 105}%)`);
        it.style.opacity = String(clamp(p * 1.6) * (1 - out));
      });
      const s = P(t, 2.6, 3.2);
      op(sub, s * (1 - out));
      tf(sub, `translateY(${(1 - s) * 20}px)`);
      op(tag, P(t, 3.6, 4.2) * (1 - out));
    };
  });

  // 2 ─ Morning Edition (6.2 → 23.2)
  scene('edition', 6.2, 23.3, (root) => {
    const G = 'm-edition-tall';
    const ups = [
      caption(root, 6.4, 9.6, { kicker: '<span class=n>02</span>Morning Edition', head: 'Every morning, a <span class=g>ready-made</span> day page.', sub: 'Written for each member — before they even ask.' }),
      caption(root, 9.7, 13.5, { kicker: '<span class=n>02</span>Morning Edition', head: "The boss's word comes first.", sub: "Harshit's instruction — with his <b>voice note</b>." }),
      caption(root, 13.6, 19.8, { kicker: '<span class=n>02</span>Morning Edition', head: 'Plan. Waiting customers. Pulse. Recap.', sub: "Today's timeline, who needs a reply, how the day is going — and yesterday." }),
      caption(root, 19.9, 23.1, { kicker: '<span class=n>02</span>Morning Edition', head: 'Same page on the <span class=g>phone</span>.', sub: 'Web and Android app, always in step.' }),
    ];
    ups.push(windowShot(root, 6.2, 20.6, {
      frames: [{ at: 6.2, shot: G }],
      cam: [
        [6.2, { x: 395, y: 58, w: 920 }],
        [8.0, { x: 395, y: 58, w: 920 }],
        [9.7, { x: 425, y: 520, w: 860 }],
        [13.4, { x: 425, y: 520, w: 860 }],
        [14.6, { x: 420, y: 1060, w: 870 }],
        [16.2, { x: 420, y: 1060, w: 870 }],
        [17.1, { x: 420, y: 1590, w: 870 }],
        [18.3, { x: 420, y: 1590, w: 870 }],
        [19.2, { x: 420, y: 1720, w: 870 }],
      ],
      hl: [
        [7.0, 8.9, pad(box(G, 'focus'), 4)],
        [10.6, 13.3, pad(box(G, 'voice'), 6)],
        [14.8, 16.3, pad(box(G, 'plan'), 4)],
        [17.2, 18.4, pad(box(G, 'waiting'), 4)],
      ],
    }));
    ups.push(phoneShot(root, 19.9, 23.3, { x: 1070, y: 92, w: 470, frames: [{ at: 19.9, shot: 'phone-edition-1' }, { at: 21.5, shot: 'phone-edition-2' }] }));
    vo(6.5, 'edition1');
    vo(13.8, 'edition2');
    vo(20.4, 'edition3');
    cue(6.2, 'whoosh', 0.6, { dur: 0.4 });
    [9.7, 14.6, 17.1].forEach((tt) => cue(tt - 0.4, 'scroll', 0.4, { dur: 0.8 }));
    return (t) => ups.forEach((u) => u(t));
  });

  // 3+4 ─ Live thinking → one lead at a time → call (23.2 → 41.4)
  scene('think', 23.2, 41.5, (root) => {
    const ans = 'm-answer';
    const card = box(ans, 'card');
    const brief = { x: 430, y: 432, w: 850, h: 56 };
    const ups = [
      caption(root, 23.4, 28.0, { kicker: '<span class=n>03</span>Live thinking', head: 'Ask. <span class=g>Watch it think.</span>', sub: 'Live steps: <b>Thinking… · Picking your next lead… 5 found · Putting it together…</b>' }),
      caption(root, 28.2, 30.4, { kicker: '<span class=n>03</span>Live thinking', head: 'It answers with the lead to call.', sub: 'Not a paragraph — a card you can act on.' }),
      caption(root, 30.5, 35.4, { kicker: '<span class=n>04</span>One lead at a time', head: 'One lead at a time.', sub: 'With the reason — <b>why this lead, now</b> — and a Hot / At-risk tag.' }),
      caption(root, 35.6, 38.8, { kicker: '<span class=n>04</span>One lead at a time', head: 'A brief before you dial.', sub: 'What they want, the last chat, last call and proforma status.' }),
      caption(root, 39.0, 41.4, { kicker: '<span class=n>04</span>One lead at a time', head: 'Tap the outcome. <span class=g>Saved.</span>', sub: '<b>Call saved · follow-up tomorrow 11:00</b>' }),
    ];
    const modalCam = { x: 310, y: 100, w: 820 };
    ups.push(windowShot(root, 23.2, 41.5, {
      frames: [
        { at: 23.2, shot: 'm-ask-typed' }, { at: 24.6, shot: 'm-ask-step1', fade: 0.08 }, { at: 25.5, shot: 'm-ask-step2', fade: 0.08 },
        { at: 26.4, shot: 'm-ask-step3', fade: 0.08 }, { at: 27.4, shot: 'm-ask-typing', fade: 0.08 }, { at: 28.2, shot: ans },
        { at: 35.9, shot: 'm-call' }, { at: 38.4, shot: 'm-call-hover' }, { at: 39.15, shot: 'm-call-saved-typing', fade: 0.08 }, { at: 39.9, shot: 'm-call-saved', fade: 0.08 },
      ],
      cam: [
        [23.2, COL],
        [24.3, COL],
        [25.0, { x: 400, y: 424, w: 560 }],
        [27.2, { x: 400, y: 424, w: 560 }],
        [28.2, { x: 395, y: 120, w: 920 }],
        [30.4, { x: 395, y: 120, w: 920 }],
        [31.2, { x: 405, y: 140, w: 900 }],
        [35.0, { x: 405, y: 140, w: 900 }],
        [35.9, modalCam],
        [38.8, modalCam],
        [39.3, COL],
      ],
      hl: [
        [24.6, 27.3, pad(box('m-ask-step3', 'steps'), 6)],
        [31.4, 33.0, pad(box(ans, 'pill'), 7)],
        [33.0, 35.0, pad(brief, 6)],
        [36.6, 38.2, pad(box('m-call', 'brief'), 6)],
        [40.0, 41.4, pad({ x: 415, y: 710, w: 293, h: 33 }, 6)],
      ],
      cursor: [[34.6, 700, 560], [35.5, 470, 662], [36.2, 470, 662], [38.3, 600, 619], [39.2, 600, 619]],
      clicks: [35.6, 38.95],
    }));
    vo(23.5, 'think');
    vo(30.6, 'lead1');
    vo(35.6, 'lead2');
    for (let tt = 23.25; tt < 24.2; tt += 0.07) cue(tt, 'key', 0.3);
    cue(24.45, 'send', 0.8);
    [24.6, 25.5, 26.4].forEach((tt) => cue(tt, 'tick', 0.7));
    cue(27.4, 'pop', 0.9);
    cue(28.2, 'pop', 0.7);
    cue(31.4, 'shimmer', 0.6, { dur: 0.5 });
    cue(39.9, 'success', 0.9);
    return (t) => ups.forEach((u) => u(t));
  });

  // 5 ─ Autopilot (41.4 → 55.0)
  scene('autopilot', 41.4, 55.1, (root) => {
    const plan = 'm-ap-plan';
    const cardCam = { x: 325, y: 106, w: 820 };
    const ups = [
      caption(root, 41.6, 46.4, { kicker: '<span class=n>05</span>Autopilot', head: '“Do my work.”', sub: 'Autopilot prepares <b>replies, follow-ups, calls and reminders</b> — ready for you to check.' }),
      caption(root, 46.6, 49.9, { kicker: '<span class=n>05</span>Autopilot', head: "Drafts in the customer's own <span class=g>Hinglish</span>.", sub: 'Edit anything. Nothing is sent until you approve.' }),
      caption(root, 50.0, 54.9, { kicker: '<span class=n>05</span>Autopilot', head: 'Approve all. <span class=g>One tap.</span>', sub: 'Messages go out, calls open one by one — <b>7 of 7 done</b>.' }),
    ];
    ups.push(windowShot(root, 41.4, 55.1, {
      frames: [
        { at: 41.4, shot: 'm-edition-tall' }, { at: 43.0, shot: plan }, { at: 46.6, shot: 'm-ap-open' }, { at: 49.9, shot: plan },
        { at: 50.35, shot: 'm-ap-run0' }, { at: 50.95, shot: 'm-ap-run2' }, { at: 51.65, shot: 'm-ap-run4' },
        { at: 52.4, shot: 'm-ap-done-burst' }, { at: 52.8, shot: 'm-ap-done-burst2' }, { at: 53.4, shot: 'm-ap-done' },
      ],
      cam: [
        [41.4, { x: 395, y: 58, w: 920 }],
        [42.5, { x: 395, y: 58, w: 920 }],
        [43.0, cardCam, E.lin],
        [46.4, cardCam],
        [47.1, { x: 425, y: 150, w: 640 }],
        [49.7, { x: 425, y: 150, w: 640 }],
        [50.2, cardCam],
      ],
      hl: [
        [47.3, 49.8, pad(box('m-ap-open', 'draft'), 6)],
        [53.5, 55.0, pad({ x: 415, y: 760, w: 640, h: 40 }, 4)],
      ],
      cursor: [[41.7, 900, 330], [42.4, 1018, 100], [42.9, 1018, 100], [49.6, 900, 640], [50.15, 948, 750], [50.6, 948, 750]],
      clicks: [42.5, 50.2],
    }));
    vo(41.9, 'auto1');
    vo(50.0, 'auto2');
    for (let i = 0; i < 7; i++) cue(43.15 + i * 0.09, 'tick', 0.35);
    [50.95, 51.65, 52.4].forEach((tt) => cue(tt, 'tick', 0.7));
    cue(52.4, 'success', 1);
    cue(52.45, 'confetti', 0.8, { dur: 1.2 });
    return (t) => ups.forEach((u) => u(t));
  });

  // 6 ─ Reply draft + product picker (55.0 → 61.6)
  scene('share', 55.0, 61.7, (root) => {
    const ups = [
      caption(root, 55.2, 58.3, { kicker: '<span class=n>06</span>Replies & products', head: 'Smart reply drafts.', sub: "In the customer's language. You check, then send." }),
      caption(root, 58.4, 61.5, { kicker: '<span class=n>06</span>Replies & products', head: 'The right designs, <span class=g>already ticked.</span>', sub: 'The product picker opens with <b>3 white marbles</b> selected.' }),
    ];
    ups.push(windowShot(root, 55.0, 61.7, {
      frames: [
        { at: 55.0, shot: 'm-rahul' }, { at: 55.8, shot: 'm-draft-loading' }, { at: 56.4, shot: 'm-draft' },
        { at: 58.4, shot: 'm-prod-step2', fade: 0.08 }, { at: 58.9, shot: 'm-prod-step3', fade: 0.08 }, { at: 59.5, shot: 'm-products' },
      ],
      cam: [
        [55.0, COL],
        [56.0, COL],
        [56.5, { x: 440, y: 250, w: 560 }],
        [58.2, { x: 440, y: 250, w: 560 }],
        [58.5, COL],
        [59.5, COL],
        [60.0, { x: 330, y: 100, w: 780 }],
      ],
      hl: [[56.8, 58.3, pad(box('m-draft', 'text'), 6)]],
      cursor: [[55.05, 760, 560], [55.55, 605, 690], [56.0, 605, 690]],
      clicks: [55.6],
    }));
    vo(55.3, 'share');
    cue(58.5, 'tick', 0.6);
    cue(59.5, 'pop', 0.8);
    return (t) => ups.forEach((u) => u(t));
  });

  // 7 ─ Slip photo → form (61.6 → 68.4)
  scene('slip', 61.6, 68.5, (root) => {
    const ups = [
      caption(root, 61.8, 64.2, { kicker: '<span class=n>07</span>Paper to form', head: 'A photo of the slip…', sub: 'The handwritten packing slip from the yard.' }),
      caption(root, 64.3, 68.3, { kicker: '<span class=n>07</span>Paper to form', head: '…becomes a <span class=g>filled form.</span>', sub: 'Party, PI no, lot — and <b>every row</b>. Check, then submit.' }),
    ];
    const formCam = [[64.3, { x: 395, y: 236, w: 920 }], [65.0, { x: 395, y: 236, w: 920 }], [66.3, { x: 395, y: 1416, w: 920 }]];
    ups.push(windowShot(root, 61.6, 68.5, {
      frames: [
        { at: 61.6, shot: 'm-camera-photo' }, { at: 63.1, shot: 'm-read-step1', fade: 0.08 }, { at: 63.7, shot: 'm-read-step2', fade: 0.08 },
        { at: 64.3, shot: 'm-form-tall', cam: formCam }, { at: 66.75, shot: 'm-form-burst', cam: formCam }, { at: 67.3, shot: 'm-form-done', cam: formCam },
      ],
      cam: [
        [61.6, { x: 330, y: 118, w: 780 }],
        [62.9, { x: 330, y: 118, w: 780 }],
        [63.2, { x: 405, y: 350, w: 640 }],
        [64.2, { x: 405, y: 350, w: 640 }],
        [64.3, { x: 395, y: 236, w: 920 }, (p) => (p < 1 ? 0 : 1)],
        [65.0, { x: 395, y: 236, w: 920 }],
        [66.3, { x: 395, y: 1416, w: 920 }],
      ],
      cursor: [[62.2, 760, 520], [62.8, 884, 722], [63.1, 884, 722], [66.0, 1100, 1900], [66.5, 1220, 2137], [66.9, 1220, 2137]],
      clicks: [62.9, 66.6],
      hl: [[64.6, 66.2, pad({ x: 1075, y: 273, w: 220, h: 260 }, 6)]],
    }));
    vo(61.9, 'slip');
    cue(63.1, 'tick', 0.6);
    cue(63.7, 'tick', 0.6);
    cue(64.3, 'pop', 0.8);
    cue(66.75, 'success', 1);
    cue(66.8, 'confetti', 0.7, { dur: 1 });
    return (t) => ups.forEach((u) => u(t));
  });

  // 8a ─ Owner: give the UAE leads to Ankit (68.4 → 76.0)
  scene('owner', 68.4, 76.1, (root) => {
    const ups = [
      caption(root, 68.6, 72.3, { kicker: '<span class=n>08</span>For owners', head: 'Just say it.', sub: '“Give the UAE leads to Ankit and tell him to call today.”' }),
      caption(root, 72.4, 75.9, { kicker: '<span class=n>08</span>For owners', head: 'One confirm — <span class=g>done.</span>', sub: '<b>3 leads moved</b> · instruction sent to Ankit.' }),
    ];
    ups.push(windowShot(root, 68.4, 76.1, {
      frames: [
        { at: 68.4, shot: 'o-ask-typed' }, { at: 69.6, shot: 'o-ask-step1', fade: 0.08 }, { at: 70.3, shot: 'o-ask-step2', fade: 0.08 }, { at: 71.0, shot: 'o-ask-step3', fade: 0.08 },
        { at: 71.8, shot: 'o-ask-typing', fade: 0.08 }, { at: 72.4, shot: 'o-confirm' }, { at: 74.35, shot: 'o-done-typing', fade: 0.08 }, { at: 75.0, shot: 'o-done', fade: 0.08 },
      ],
      cam: [
        [68.4, COL],
        [69.3, COL],
        [69.9, { x: 400, y: 424, w: 560 }],
        [71.7, { x: 400, y: 424, w: 560 }],
        [72.3, COL],
      ],
      hl: [[72.7, 74.0, pad({ x: 440, y: 652, w: 850, h: 136 }, 4)], [69.7, 71.7, pad(box('o-ask-step3', 'steps'), 6)]],
      cursor: [[73.2, 1000, 560], [73.9, 1223, 755], [74.4, 1223, 755]],
      clicks: [74.1],
    }));
    vo(68.7, 'owner1');
    for (let tt = 68.45; tt < 69.4; tt += 0.07) cue(tt, 'key', 0.28);
    cue(69.5, 'send', 0.7);
    [69.6, 70.3, 71.0].forEach((tt) => cue(tt, 'tick', 0.6));
    cue(72.4, 'pop', 0.8);
    cue(75.0, 'success', 0.9);
    return (t) => ups.forEach((u) => u(t));
  });

  // 8b ─ Instructions page (76.0 → 81.0)
  scene('directives', 76.0, 81.1, (root) => {
    const ups = [caption(root, 76.2, 80.9, { kicker: '<span class=n>08</span>For owners', head: 'Instructions, with a <span class=g>voice note.</span>', sub: 'Everyone, a team or one person. See <b>who saw it</b> and <b>who finished</b>.' })];
    ups.push(windowShot(root, 76.0, 81.1, {
      url: 'ventaiq.si/dashboard/agent/directives',
      frames: [{ at: 76.0, shot: 'o-directives-tall' }],
      cam: [[76.0, { x: 360, y: 60, w: 1060 }], [77.6, { x: 360, y: 60, w: 1060 }], [79.4, { x: 360, y: 560, w: 1060 }]],
    }));
    vo(76.4, 'owner2');
    cue(77.2, 'scroll', 0.4, { dur: 0.9 });
    return (t) => ups.forEach((u) => u(t));
  });

  // 8c ─ Agent Watch (81.0 → 86.8): real Focus cards + a designed escalation ladder
  scene('watch', 81.0, 86.9, (root) => {
    const ups = [caption(root, 81.2, 86.7, { kicker: '<span class=n>08</span>Agent Watch', head: 'Nothing slips through.', sub: 'Nudges get louder until the work is done.' })];
    const cards = el('div', 'abs', root, { left: '780px', top: '150px' });
    const lbl = el('div', 'ladder-cap', cards, { left: '0px', top: '-44px', whiteSpace: 'nowrap' });
    lbl.textContent = 'In the app — Focus strip';
    const c1 = el('div', 'abs', cards, { left: '0px', top: '0px', borderRadius: '22px', overflow: 'hidden', boxShadow: '0 24px 60px rgba(22,32,63,0.18)' });
    crop('m-edition-tall', { x: 413, y: 209, w: 286, h: 91 }, c1, 1.82, '');
    const c2 = el('div', 'abs', cards, { left: '548px', top: '0px', borderRadius: '22px', overflow: 'hidden', boxShadow: '0 24px 60px rgba(22,32,63,0.18)' });
    crop('o-edition-tall', { x: 413, y: 209, w: 286, h: 93 }, c2, 1.82, '');
    const ladLbl = el('div', 'ladder-cap', root, { left: '780px', top: '440px', whiteSpace: 'nowrap' });
    ladLbl.textContent = 'How a nudge escalates';
    const lad = el('div', 'ladder', root, { left: '780px', top: '482px' });
    const R = [
      ['#3A6EA5', 'Heads-up', 'Focus card', 'On the agent screen'],
      ['#B7791F', 'Important', 'Push with sound', 'Digest at 10, 2 and 6'],
      ['#C2412D', 'Urgent', 'Alarm', 'Repeats every 15 min, up to 3 times'],
      ['#8B1E3F', 'Critical', 'Manager told', 'Team lead or owner, once a day'],
    ];
    const rungs = R.map(([c, k, tt, d]) => {
      const r = el('div', 'rung', lad);
      el('div', 'bar2', r, { background: c });
      const kk = el('div', 'k', r, { color: c });
      kk.textContent = k;
      el('div', 't', r).textContent = tt;
      el('div', 'd', r).textContent = d;
      return r;
    });
    const arrow = el('div', 'abs', root, { left: '780px', top: '790px', height: '6px', borderRadius: '3px', background: 'linear-gradient(90deg,#3A6EA5,#B7791F,#C2412D,#8B1E3F)' });
    const note = el('div', 'abs', root, { left: '780px', top: '830px', font: "500 22px/1.3 'Inter', sans-serif", color: '#5E657B', width: '1000px' });
    note.textContent = 'Working hours, wait times and who is told are set by the owner on the instructions page.';
    const RT = [81.5, 83.0, 84.2, 85.3];
    RT.forEach((tt, i) => cue(tt, i === 2 ? 'alarm' : 'tick', i === 2 ? 0.55 : 0.6));
    vo(81.2, 'owner3');
    return (t) => {
      ups.forEach((u) => u(t));
      const on = t >= 81.0 && t <= 86.9;
      [cards, ladLbl, lad, arrow, note].forEach((e) => show(e, on));
      if (!on) return;
      const out = P(t, 86.5, 86.9, E.inCubic);
      const cp = P(t, 81.1, 81.6);
      op(cards, cp * (1 - out));
      tf(cards, `translateY(${(1 - cp) * 30}px)`);
      op(ladLbl, P(t, 81.4, 81.8) * (1 - out));
      op(note, P(t, 85.6, 86.0) * (1 - out));
      rungs.forEach((r, i) => {
        const p = P(t, RT[i], RT[i] + 0.4);
        op(r, (0.18 + 0.82 * p) * (1 - out));
        tf(r, `translateY(${(1 - p) * 18}px) scale(${1 + 0.04 * Math.max(0, 1 - Math.abs(t - RT[i] - 0.3) * 3)})`);
      });
      const ap = P(t, 81.5, 85.7, E.inOutSine);
      arrow.style.width = 1000 * ap + 'px';
      op(arrow, 1 - out);
      // critical card pulses once the ladder reaches the top
      const pulse = t > 85.3 ? 0.5 + 0.5 * Math.sin((t - 85.3) * 7) : 0;
      c2.style.boxShadow = `0 24px 60px rgba(22,32,63,0.18), 0 0 0 ${pulse * 8}px rgba(194,65,45,${0.25 * pulse})`;
    };
  });

  // 8d ─ Team board + impact (86.8 → 90.8)
  scene('team', 86.8, 90.9, (root) => {
    const ups = [
      caption(root, 87.0, 88.6, { kicker: '<span class=n>08</span>For owners', head: 'Team board.', sub: 'Who called, who finished, who needs a push.' }),
      caption(root, 88.7, 90.7, { kicker: '<span class=n>08</span>For owners', head: 'Impact you can see.', sub: 'Calls and tasks per day — before vs after.' }),
    ];
    const team = box('o-edition-tall', 'team');
    ups.push(windowShot(root, 86.8, 90.9, {
      frames: [
        { at: 86.8, shot: 'o-edition-tall', cam: [[86.8, { x: 430, y: 1120, w: 850 }], [88.7, { x: 430, y: 1200, w: 850 }]] },
        { at: 88.6, shot: 'o-impact', cam: [[88.6, { x: 285, y: 70, w: 1150 }], [90.9, { x: 300, y: 110, w: 1110 }]] },
      ],
      cam: [[86.8, { x: 430, y: 1120, w: 850 }], [88.6, { x: 430, y: 1200, w: 850 }]],
      hl: [[87.2, 88.5, pad(team, 4)]],
    }));
    vo(86.8, 'owner4');
    cue(88.6, 'whoosh', 0.4, { dur: 0.3 });
    return (t) => ups.forEach((u) => u(t));
  });

  // 9 ─ Close (90.8 → end)
  scene('close', 90.8, DUR, (root) => {
    const wrap = el('div', 'layer', root);
    const lock = el('div', 'abs', wrap, { top: '200px', left: '0px', width: W + 'px', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '30px' });
    const mark = el('img', '', lock, { height: '128px' });
    mark.src = IMG.mark.src;
    const word = el('div', '', lock, { font: "700 112px/1 'Fraunces', serif", letterSpacing: '-0.035em', color: '#16203F' });
    word.innerHTML = 'Venta<span style="color:#A97B26">IQ</span> <span style="font-weight:500">AI Agent</span>';
    const line1 = el('div', 'abs', wrap, { top: '400px', width: W + 'px', textAlign: 'center', font: "500 46px/1.2 'Inter', sans-serif", color: '#5E657B' });
    line1.innerHTML = "Your team's AI co-pilot. <b style='color:#16203F'>Nothing is missed.</b>";
    const row1 = el('div', 'abs', wrap, { top: '540px', width: W + 'px', textAlign: 'center' });
    const p1 = el('span', 'endpill', row1);
    p1.innerHTML = '<span class=g>Off</span> by default';
    const p2 = el('span', 'endpill', row1);
    p2.innerHTML = 'Switch on <span class=g>per member</span>';
    const row2 = el('div', 'abs', wrap, { top: '650px', width: W + 'px', textAlign: 'center' });
    const p3 = el('span', 'endpill', row2);
    p3.innerHTML = 'Runs on <b>Gemini Flash-Lite</b> · about <span class=g>₹0.25</span> per chat turn';
    const foot = el('div', 'abs', wrap, { top: '790px', width: W + 'px', textAlign: 'center', font: "500 26px/1.4 'Inter', sans-serif", color: '#5E657B' });
    foot.innerHTML = 'Morning Edition, Agent Watch, team board and pulse use no AI at all. · Web + Android';
    const tagline = el('div', 'abs', wrap, { top: '930px', width: W + 'px', textAlign: 'center', font: "700 24px/1 'Inter', sans-serif", letterSpacing: '0.3em', color: '#16296B' });
    tagline.textContent = 'VENTAIQ.SI';
    vo(91.1, 'close1');
    vo(98.75, 'close2');
    cue(90.9, 'logo', 1);
    [91.5, 92.8, 94.6].forEach((tt) => cue(tt, 'tick', 0.5));
    cue(98.7, 'swell', 0.8, { dur: 1.5 });
    return (t) => {
      const ms = spring(t - 90.9, 1.6, 0.68);
      tf(lock, `scale(${0.85 + 0.15 * ms})`);
      op(lock, P(t, 90.9, 91.2));
      const l1 = P(t, 91.4, 91.9);
      op(line1, l1);
      tf(line1, `translateY(${(1 - l1) * 18}px)`);
      [[p1, 91.5], [p2, 92.8], [p3, 94.6]].forEach(([p, tt]) => {
        const s = spring(t - tt, 2.1, 0.62);
        p.style.display = 'inline-block';
        tf(p, `scale(${t > tt ? 0.88 + 0.12 * s : 0.88})`);
        op(p, P(t, tt, tt + 0.15, E.lin));
      });
      op(foot, P(t, 96.2, 96.8));
      op(tagline, P(t, 98.7, 99.2));
      tf(wrap, `translate(960px,540px) scale(${1 + P(t, 90.8, DUR, E.inOutSine) * 0.02}) translate(-960px,-540px)`);
    };
  });

  // ════════════════════════════════════════════════════════════════════════════
  //  Boot
  // ════════════════════════════════════════════════════════════════════════════
  let updaters = [];
  let demoChip;
  async function boot() {
    const jobs = WEB.map((n) => loadImg(n, `${A}screens/web/${n}.png`));
    PHONE.forEach((n) => jobs.push(loadImg(n, `${A}screens/mobile/${n}.png`)));
    jobs.push(loadImg('mark', `${BRAND}ventaiq-mark-cutout.png`));
    const geo = WEB.map((n) => fetch(`${A}screens/web/${n}.json`).then((r) => r.json()).then((j) => (GEO[n] = j)));
    await Promise.all([...jobs, ...geo]);
    await Promise.all(Object.values(IMG).map((i) => i.decode().catch(() => {})));
    await Promise.all(["520 74px Fraunces", "700 112px Fraunces", "500 36px Inter", "700 22px Inter", "650 27px Inter"].map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    for (const s of scenes) {
      const root = el('div', 'layer', stage);
      root.dataset.scene = s.name;
      updaters.push({ ...s, root, fn: s.build(root) });
    }
    // vertical centring of captions (after layout)
    for (const c of captions) {
      c.c.style.display = '';
      const h = c.c.getBoundingClientRect().height;
      c.c.style.top = (c.top ?? Math.round(540 - h / 2)) + 'px';
    }
    demoChip = el('div', 'chip-demo', stage);
    demoChip.textContent = 'Demo workspace · sample data';
    el('div', 'layer', stage, { background: 'radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 60%, rgba(22,32,63,0.12) 100%)', pointerEvents: 'none' });
    CUES.sort((a, b) => a.t - b.t);
  }

  function renderAt(t) {
    t = clamp(t, 0, DUR);
    drawBg(t);
    for (const u of updaters) {
      const on = t >= u.t0 - 0.001 && t <= u.t1;
      show(u.root, on);
      if (on) u.fn(t);
    }
    op(demoChip, P(t, 6.4, 7.0) * (1 - P(t, 90.4, 90.8)));
  }

  window.FILM = { W, H, DUR };
  window.CUES = CUES;
  window.renderAt = renderAt;
  window.__ready = boot().then(() => {
    renderAt(0);
    return true;
  });
})();
