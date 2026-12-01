import React from 'react';
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { ApiChip, Background, C, Card, EASE, MONO, prog, rise, Score } from '../kit';
import { BrowserFrame, Callout, camera, Cursor, PhoneFrame, Ring, Shot, SHOT_H, SHOT_W, TypeReveal, type Key } from './sim';

/** Element boxes measured in the real app (1440×900 viewport → 0–1), see docs/demo-video-plan.md. */
const B = {
  keyCard: { x: 0.2097, y: 0.2752, w: 0.7681, h: 0.2455 },
  keyBtn: { x: 0.8443, y: 0.4188, w: 0.1189, h: 0.0467 },
  // Hunt form after a key is saved (the key card is gone, so the form sits higher).
  query: { x: 0.2215, y: 0.3984, w: 0.7444, h: 0.0467 },
  start: { x: 0.8678, y: 0.5609, w: 0.0982, h: 0.0467 },
  toast: { x: 0.6833, y: 0.9149, w: 0.3056, h: 0.0673 },
  regSubmit: { x: 0.6201, y: 0.7862, w: 0.2597, h: 0.0467 },
  row1Score: { x: 0.2104, y: 0.2659, w: 0.0556, h: 0.2046 },
  row1Signals: { x: 0.4509, y: 0.2659, w: 0.2987, h: 0.2046 },
  approve: { x: 0.8444, y: 0.8505, w: 0.0684, h: 0.0333 },
  openerCard: { x: 0.5813, y: 0.6924, w: 0.4069, h: 0.2059 },
  cites: { x: 0.5903, y: 0.8065, w: 0.3889, h: 0.0373 },
};
const mid = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Browser viewport on screen. */
const BW = 1500;
const BH = 880;
const BX = (1920 - BW) / 2;
const BY = 58;

/** Screen position (inside the browser content) of a screenshot point under a camera. */
function project(cam: { x: number; y: number; s: number }, px: number, py: number) {
  const imgW = BW * cam.s;
  const imgH = imgW * (SHOT_H / SHOT_W);
  const left = Math.min(0, Math.max(BW - imgW, BW / 2 - cam.x * imgW));
  const top = Math.min(0, Math.max(BH - imgH, BH / 2 - cam.y * imgH));
  return { x: left + px * imgW, y: top + py * imgH };
}

const Caption: React.FC<{ frame: number; step?: string; text: string }> = ({ frame, step, text }) => (
  <div style={{ position: 'absolute', left: 0, right: 0, bottom: 34, display: 'flex', justifyContent: 'center' }}>
    <div
      style={{
        ...rise(frame, 6, 16),
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        background: C.text,
        color: '#fff',
        borderRadius: 999,
        padding: '14px 28px',
        fontSize: 28,
        fontWeight: 650,
        boxShadow: '0 16px 40px rgba(6,48,58,.3)',
      }}
    >
      {step && <span style={{ background: C.brand, color: C.onBrand, borderRadius: 999, padding: '3px 14px', fontSize: 22, fontWeight: 800 }}>{step}</span>}
      {text}
    </div>
  </div>
);

const url = 'leadhood-web.onrender.com/dashboard/prospecting';

// ── Act 1: the problem ──────────────────────────────────────────────────────

const LEADS = [
  'Sharma Traders', 'Gupta Sweets', 'Nova Fitness', 'Kiran Opticals', 'Royal Furnishers', 'Smile Dental Care', 'Blue Lotus Spa', 'Patel Hardware',
  'City Pet Clinic', 'Urban Bakes', 'Shree Textiles', 'Green Leaf Cafe', 'Metro Motors', 'Bright Minds Tutors', 'Om Pharma', 'Lakeview Hotel',
  'Arora Jewellers', 'Fresh Mart', 'Silver Line Travels', 'Sunrise Interiors', 'Maple Kids School', 'Delta Electricals', 'Glow Salon', 'Prime Realty',
];

export const S01Sheet: React.FC = () => {
  const frame = useCurrentFrame();
  const scrollY = frame * 2.6;
  const calls = Math.min(500, Math.floor(interpolate(frame, [10, 200], [0, 214], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })));
  return (
    <Background>
      <div style={{ position: 'absolute', left: 140, top: 110, ...rise(frame, 0) }}>
        <div style={{ fontSize: 26, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>Every morning</div>
        <div style={{ fontSize: 74, fontWeight: 800, letterSpacing: -2, lineHeight: 1.05, marginTop: 10, width: 640 }}>
          500 leads.
          <br />
          Who do you call?
        </div>
        <div style={{ marginTop: 40, display: 'flex', gap: 22 }}>
          {[
            ['Calls made', String(calls)],
            ['Replies', '0'],
          ].map(([k, v]) => (
            <Card key={k} style={{ padding: '18px 26px', minWidth: 210 }}>
              <div style={{ fontSize: 20, color: C.dim, fontWeight: 600 }}>{k}</div>
              <div style={{ fontSize: 54, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: k === 'Replies' ? C.red : C.text }}>{v}</div>
            </Card>
          ))}
        </div>
      </div>
      <Card style={{ position: 'absolute', right: 140, top: 90, width: 860, height: 900, overflow: 'hidden', padding: 0 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '60px 1fr 220px 170px', padding: '18px 26px', fontSize: 19, fontWeight: 700, color: C.dim, borderBottom: `1px solid ${C.border}`, background: '#F3FBFD' }}>
          <span>#</span>
          <span>Business</span>
          <span>Phone</span>
          <span>Status</span>
        </div>
        <div style={{ position: 'relative', height: 840, overflow: 'hidden' }}>
          <div style={{ translate: `0 ${-scrollY % (LEADS.length * 64)}px` }}>
            {[...LEADS, ...LEADS, ...LEADS].map((n, i) => {
              const stampAt = 20 + i * 9;
              const stamped = frame > stampAt && i % 3 !== 1;
              return (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '60px 1fr 220px 170px', alignItems: 'center', height: 64, padding: '0 26px', fontSize: 23, borderBottom: '1px solid #EEF7F9' }}>
                  <span style={{ color: C.dim, fontFamily: MONO, fontSize: 19 }}>{String(i + 1).padStart(3, '0')}</span>
                  <span style={{ fontWeight: 600 }}>{n}</span>
                  <span style={{ fontFamily: MONO, fontSize: 19, color: C.dim }}>+91 9{String(8000000 + i * 7919).slice(0, 4)} {String(10000 + i * 313).slice(0, 5)}</span>
                  <span>
                    {stamped ? (
                      <span style={{ color: C.red, background: C.redBg, fontWeight: 800, fontSize: 17, letterSpacing: 1, padding: '4px 10px', borderRadius: 6, opacity: prog(frame, stampAt, 6), display: 'inline-block', scale: String(1.6 - 0.6 * prog(frame, stampAt, 6)) }}>
                        NO REPLY
                      </span>
                    ) : (
                      <span style={{ color: C.dim, fontSize: 19 }}>Not called</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(transparent 70%, #fff)' }} />
        </div>
      </Card>
    </Background>
  );
};

const GAPS: Array<{ text: string; sub: string; x: number; y: number; icon: string }> = [
  { text: 'Website breaks on phones', sub: 'no mobile layout, no contact form', x: 170, y: 250, icon: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2' },
  { text: "Not on Google's first page", sub: '"best dental clinic in Pune"', x: 1230, y: 250, icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5' },
  { text: "Missing from Google's AI answer", sub: 'AI Mode names other clinics', x: 170, y: 690, icon: 'M12 3l2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5z' },
  { text: '1★ reviews, no reply', sub: '"the final results were still…"', x: 1230, y: 690, icon: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z' },
];

export const S02Gaps: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14 } });
  return (
    <Background>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 80, textAlign: 'center', fontSize: 52, fontWeight: 800, letterSpacing: -1.2, ...rise(frame, 0) }}>
        Good businesses lose customers to gaps <span style={{ color: C.brandInk }}>they can't see</span>
      </div>
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        {GAPS.map((g, i) => {
          const p = prog(frame, 24 + i * 22, 16);
          const x2 = g.x + 260;
          const y2 = g.y + 60;
          return <line key={i} x1={960} y1={560} x2={960 + (x2 - 960) * p} y2={560 + (y2 - 560) * p} stroke={C.brand} strokeWidth={3} strokeDasharray="8 8" />;
        })}
      </svg>
      <Card style={{ position: 'absolute', left: 960 - 230, top: 560 - 120, width: 460, padding: 30, textAlign: 'center', scale: String(0.6 + 0.4 * pop), opacity: pop }}>
        <div style={{ fontSize: 22, color: C.dim, fontWeight: 600 }}>A dental clinic in Pune</div>
        <div style={{ fontSize: 40, fontWeight: 800, marginTop: 6 }}>4.7★ · 888 reviews</div>
        <div style={{ fontSize: 22, color: C.dim, marginTop: 8 }}>Busy, well liked… and invisible online</div>
      </Card>
      {GAPS.map((g, i) => {
        const at = 30 + i * 22;
        return (
          <div key={i} style={{ position: 'absolute', left: g.x, top: g.y, width: 520, ...rise(frame, at, 20) }}>
            <Card style={{ padding: '22px 26px', display: 'flex', gap: 18, alignItems: 'center', borderColor: '#F7C6C0' }}>
              <div style={{ width: 58, height: 58, borderRadius: 16, background: C.redBg, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={C.red} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={g.icon} />
                </svg>
              </div>
              <div>
                <div style={{ fontSize: 28, fontWeight: 750 }}>{g.text}</div>
                <div style={{ fontSize: 21, color: C.dim, marginTop: 4 }}>{g.sub}</div>
              </div>
            </Card>
          </div>
        );
      })}
    </Background>
  );
};

const Dots: React.FC<{ frame: number; at: number; lit: number; label: string; big: string; tone: string }> = ({ frame, at, lit, label, big, tone }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 46, ...rise(frame, at) }}>
    <div style={{ width: 380 }}>
      <div style={{ fontSize: 96, fontWeight: 850, letterSpacing: -3, color: tone, fontVariantNumeric: 'tabular-nums' }}>{big}</div>
      <div style={{ fontSize: 28, fontWeight: 600, color: C.dim }}>{label}</div>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(15, 52px)', gap: 12 }}>
      {Array.from({ length: 15 }).map((_, i) => {
        const on = i < lit;
        const p = prog(frame, at + 8 + i * 2, 8);
        return <div key={i} style={{ width: 52, height: 52, borderRadius: 14, background: on ? C.brand : '#D7E7EA', opacity: p, scale: String(0.5 + 0.5 * p) }} />;
      })}
    </div>
  </div>
);

export const S03Stats: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <div style={{ position: 'absolute', left: 150, top: 110 }}>
        <div style={{ ...rise(frame, 0), fontSize: 26, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>A live Leadhood hunt</div>
        <div style={{ ...rise(frame, 4), fontSize: 64, fontWeight: 800, letterSpacing: -1.5, marginTop: 10 }}>We checked 15 dental clinics in Pune.</div>
      </div>
      <div style={{ position: 'absolute', left: 150, top: 380, display: 'flex', flexDirection: 'column', gap: 70 }}>
        <Dots frame={frame} at={30} lit={0} big="0 / 15" label={'in Google\'s top results for "best dental clinic in Pune"'} tone={C.red} />
        <Dots frame={frame} at={90} lit={3} big="12 / 15" label="never named by Google AI Mode" tone={C.red} />
      </div>
      <div style={{ position: 'absolute', left: 150, bottom: 70, fontSize: 22, color: C.dim, ...rise(frame, 150) }}>
        Source: Scrapingdog Google Search and Google AI Mode APIs, live run on 30 Nov 2026.
      </div>
    </Background>
  );
};

// ── Act 2: the solution ────────────────────────────────────────────────────

export const S04Logo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const H = 200;
  const W = (H * 469) / 100;
  const symW = (H * 1438) / 1454;
  const left = (1920 - W) / 2;
  const top = 360;
  const quads = [
    { clip: 'inset(0 50% 50% 0)', dx: -1, dy: -1 },
    { clip: 'inset(0 0 50% 50%)', dx: 1, dy: -1 },
    { clip: 'inset(50% 50% 0 0)', dx: -1, dy: 1 },
    { clip: 'inset(50% 0 0 50%)', dx: 1, dy: 1 },
  ];
  const wipe = interpolate(frame, [52, 78], [0, 1], { easing: EASE, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <Background>
      {quads.map((q, i) => {
        const s = spring({ frame: frame - 6 - i * 6, fps, config: { damping: 13, mass: 0.7 } });
        return (
          <Img
            key={i}
            src={staticFile('leadhood-symbol.svg')}
            style={{
              position: 'absolute',
              left,
              top: top + (H - H) / 2,
              width: symW,
              height: H,
              clipPath: q.clip,
              opacity: Math.min(1, s * 1.4),
              translate: `${(1 - s) * q.dx * 160}px ${(1 - s) * q.dy * 160}px`,
              rotate: `${(1 - s) * 90 * q.dx}deg`,
            }}
          />
        );
      })}
      <div style={{ position: 'absolute', left: left + symW, top, width: W - symW, height: H, overflow: 'hidden', clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)` }}>
        <Img src={staticFile('leadhood-wordmark.svg')} style={{ position: 'absolute', left: -symW, top: 0, height: H, width: W }} />
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 640, textAlign: 'center', fontSize: 54, fontWeight: 700, letterSpacing: -1, ...rise(frame, 86) }}>
        Find businesses ready to grow, <span style={{ color: C.brandInk }}>and show them how.</span>
      </div>
    </Background>
  );
};

const FLOW = [
  { t: 'You type one sentence', s: '"Dental clinics in Pune with weak websites"' },
  { t: 'AI agent plans', s: 'tool calling · credit budget' },
  { t: '9 Scrapingdog APIs', s: 'Maps · Search · AI Mode · Reviews · Jobs · News…' },
  { t: 'Signals with sources', s: 'every point links to a page' },
  { t: 'Score 0–100', s: 'hot 40+ · warm 25+' },
  { t: 'A message that offers the fix', s: 'sent only after you approve' },
];

export const S05Flow: React.FC = () => {
  const frame = useCurrentFrame();
  const colX = (i: number) => 150 + (i % 3) * 560;
  const rowY = (i: number) => (i < 3 ? 300 : 650);
  return (
    <Background>
      <div style={{ position: 'absolute', left: 150, top: 100 }}>
        <div style={{ ...rise(frame, 0), fontSize: 26, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>How Leadhood works</div>
        <div style={{ ...rise(frame, 4), fontSize: 60, fontWeight: 800, letterSpacing: -1.5, marginTop: 8 }}>From one sentence to a first message</div>
      </div>
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        {FLOW.slice(0, -1).map((_, i) => {
          const at = 20 + i * 26 + 12;
          const p = prog(frame, at, 16);
          let d: string;
          if (i === 2) d = `M ${colX(2) + 230} ${rowY(2) + 160} C ${colX(2) + 230} ${rowY(2) + 260}, ${colX(3) + 230} ${rowY(3) - 100}, ${colX(3) + 230} ${rowY(3)}`;
          else d = `M ${colX(i) + 470} ${rowY(i) + 80} L ${colX(i + 1) - 10} ${rowY(i + 1) + 80}`;
          return <path key={i} d={d} fill="none" stroke={C.brand} strokeWidth={5} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - p} />;
        })}
      </svg>
      {FLOW.map((n, i) => {
        const at = 20 + i * 26;
        return (
          <Card key={i} style={{ position: 'absolute', left: colX(i), top: rowY(i), width: 470, height: 160, padding: '26px 30px', ...rise(frame, at, 18), borderColor: i === 2 ? C.brand : C.border }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <span style={{ width: 40, height: 40, borderRadius: 20, background: C.brand, color: C.onBrand, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 22 }}>{i + 1}</span>
              <span style={{ fontSize: 32, fontWeight: 750 }}>{n.t}</span>
            </div>
            <div style={{ fontSize: 22, color: C.dim, marginTop: 14 }}>{n.s}</div>
          </Card>
        );
      })}
    </Background>
  );
};

// ── Act 3: the product (website simulation) ──────────────────────────────

export const S06Key: React.FC = () => {
  const frame = useCurrentFrame();
  const shots = ['02-register-filled.png', '03-key-step.png', '04-key-filled.png', '05-key-ok.png'];
  const at = [0, 62, 120, 168];
  let i = 0;
  for (let k = 0; k < at.length; k++) if (frame >= at[k]) i = k;
  const mix = i < at.length - 1 ? interpolate(frame, [at[i + 1] - 8, at[i + 1]], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 0;
  const keyMid = mid(B.keyCard);
  const keys: Key[] = [
    { f: 0, x: 0.5, y: 0.5, s: 1 },
    { f: 56, x: 0.5, y: 0.5, s: 1 },
    { f: 80, x: keyMid.x + 0.05, y: keyMid.y, s: 1.32 },
    { f: 164, x: keyMid.x + 0.05, y: keyMid.y, s: 1.32 },
    { f: 194, x: mid(B.toast).x, y: mid(B.toast).y, s: 1.45 },
    { f: 999, x: mid(B.toast).x, y: mid(B.toast).y, s: 1.45 },
  ];
  const toast = project(camera(210, keys), B.toast.x, B.toast.y);
  const cam = camera(frame, keys);
  const sub = project(camera(40, keys), mid(B.regSubmit).x, mid(B.regSubmit).y);
  const btn = project(camera(150, keys), mid(B.keyBtn).x, mid(B.keyBtn).y);
  return (
    <Background>
      <BrowserFrame x={BX} y={BY} w={BW} h={BH} url={i === 0 ? 'leadhood-web.onrender.com/register' : url}>
        <Shot src={shots[i]} next={shots[i + 1]} mix={mix} w={BW} h={BH} cam={cam} />
        <Cursor
          frame={frame}
          keys={[
            { f: 14, x: sub.x - 160, y: sub.y + 120 },
            { f: 40, x: sub.x, y: sub.y, click: true },
            { f: 120, x: btn.x - 220, y: btn.y + 90 },
            { f: 150, x: btn.x, y: btn.y, click: true },
          ]}
        />
        <Callout frame={frame} at={200} x={toast.x - 140} y={toast.y - 190}>
          Tested with Scrapingdog's <span style={{ fontFamily: MONO, color: C.brand }}>/account</span> (0 credits) before it's saved. The key is never shown again.
        </Callout>
      </BrowserFrame>
      <Caption frame={frame} step="STEP 1" text="Sign up with email · connect your own Scrapingdog key" />
    </Background>
  );
};

export const S07Hunt: React.FC = () => {
  const frame = useCurrentFrame();
  const q = mid(B.query);
  const keys: Key[] = [
    { f: 0, x: 0.58, y: 0.42, s: 1.28 },
    { f: 999, x: 0.62, y: 0.46, s: 1.38 },
  ];
  const cam = camera(frame, keys);
  const start = project(camera(120, keys), mid(B.start).x, mid(B.start).y);
  return (
    <Background>
      <BrowserFrame x={BX} y={BY} w={BW} h={BH} url={url}>
        <Shot src="06-hunt-typed.png" w={BW} h={BH} cam={cam}>
          <TypeReveal frame={frame} start={8} dur={64} x={B.query.x + 0.008} y={B.query.y + 0.006} w={0.24} h={B.query.h - 0.012} />
          <Ring frame={frame} at={6} x={B.query.x - 0.004} y={B.query.y - 0.008} w={B.query.w + 0.008} h={B.query.h + 0.016} />
        </Shot>
        <Cursor
          frame={frame}
          keys={[
            { f: 80, x: start.x - 260, y: start.y + 60 },
            { f: 118, x: start.x, y: start.y, click: true },
          ]}
        />
      </BrowserFrame>
      <Caption frame={frame} step="STEP 2" text="Say who to find, in plain words" />
      <span style={{ display: 'none' }}>{q.x}</span>
    </Background>
  );
};

const STEPS: Array<{ text: string; api: string; cr: number }> = [
  { text: 'Planning: collect dental clinics in Pune first', api: '', cr: 0 },
  { text: 'Google Maps: 15 businesses for "dental clinic Pune"', api: 'Google Maps', cr: 5 },
  { text: 'Google: "best dental clinic in Pune": 0 of 15 in the top results', api: 'Google Search', cr: 5 },
  { text: 'AI Mode: "best dental clinic in Pune": 3 of 15 named or cited', api: 'Google AI Mode', cr: 10 },
  { text: 'Website audit, Clinic A: no meta description, thin home page (14 words)', api: 'Web Scraping', cr: 1 },
  { text: 'Google reviews, Clinic A: 2 recent 1–2★ reviews', api: 'Maps Reviews', cr: 5 },
  { text: 'Google Jobs, Clinic B: no open roles found', api: 'Google Jobs', cr: 5 },
  { text: 'Google News, Clinic C: nothing recent', api: 'Google News', cr: 5 },
  { text: '12 openers written, waiting for your approval', api: '', cr: 0 },
];

export const S08Agent: React.FC = () => {
  const frame = useCurrentFrame();
  const gap = 36;
  const shown = STEPS.filter((_, i) => frame >= 14 + i * gap).length;
  const raw = STEPS.slice(0, shown).reduce((a, s) => a + s.cr, 0);
  const credits = shown >= STEPS.length ? 82 : raw; // the real run's total (17 calls) after all steps
  const budget = 350;
  return (
    <Background>
      <div style={{ position: 'absolute', left: 110, top: 70 }}>
        <div style={{ ...rise(frame, 0), fontSize: 24, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>Step 3 · the agent hunts, live</div>
        <div style={{ ...rise(frame, 4), fontSize: 54, fontWeight: 800, letterSpacing: -1.3, marginTop: 6 }}>One tool per Scrapingdog API. Every step streams in.</div>
      </div>
      <Card style={{ position: 'absolute', left: 110, top: 230, width: 1130, height: 770, padding: '30px 36px', overflow: 'hidden' }}>
        <div style={{ fontSize: 24, fontWeight: 750, marginBottom: 18 }}>Agent steps</div>
        {STEPS.map((s, i) => {
          const at = 14 + i * gap;
          if (frame < at) return null;
          return (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '13px 0', borderBottom: '1px solid #EEF7F9', ...rise(frame, at, 14) }}>
              <span style={{ width: 30, height: 30, borderRadius: 15, background: s.api ? C.hotBg : C.brandSoft, color: s.api ? C.hot : C.brandInk, display: 'grid', placeItems: 'center', fontSize: 18, fontWeight: 800, flexShrink: 0 }}>
                {s.api ? '✓' : '•'}
              </span>
              <span style={{ fontSize: 24, flex: 1, fontStyle: s.api ? 'normal' : 'italic', color: s.api ? C.text : C.dim }}>{s.text}</span>
              {s.api && <ApiChip name={s.api} style={{ fontSize: 18, padding: '4px 12px' }} />}
            </div>
          );
        })}
      </Card>
      <div style={{ position: 'absolute', left: 1280, top: 230, width: 530, display: 'flex', flexDirection: 'column', gap: 22 }}>
        <Card style={{ padding: '26px 30px', ...rise(frame, 10) }}>
          <div style={{ fontSize: 21, color: C.dim, fontWeight: 600 }}>Scrapingdog credits this hunt</div>
          <div style={{ fontSize: 64, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>
            {credits}
            <span style={{ fontSize: 28, color: C.dim, fontWeight: 600 }}> / {budget} budget</span>
          </div>
          <div style={{ height: 16, borderRadius: 8, background: C.coldBg, marginTop: 14, overflow: 'hidden' }}>
            <div style={{ width: `${(credits / budget) * 100}%`, height: '100%', background: C.brand, borderRadius: 8 }} />
          </div>
        </Card>
        <Card style={{ padding: '24px 30px', ...rise(frame, 20) }}>
          <div style={{ fontSize: 21, color: C.dim, fontWeight: 600, marginBottom: 14 }}>Under the hood</div>
          {[
            ['Tool calling', 'the model picks each Scrapingdog call'],
            ['Server-Sent Events', 'each step reaches the screen at once'],
            ['Credit budget', 'costs are in every tool description'],
            ['72 h cache', 'a repeat call costs 0 credits'],
          ].map(([k, v], i) => (
            <div key={k} style={{ display: 'flex', gap: 14, alignItems: 'baseline', padding: '8px 0', ...rise(frame, 40 + i * 30, 12) }}>
              <span style={{ fontFamily: MONO, fontSize: 21, color: C.brandInk, fontWeight: 600, width: 230 }}>{k}</span>
              <span style={{ fontSize: 21, color: C.dim }}>{v}</span>
            </div>
          ))}
        </Card>
      </div>
    </Background>
  );
};

export const S09Scores: React.FC = () => {
  const frame = useCurrentFrame();
  const keys: Key[] = [
    { f: 0, x: 0.5, y: 0.5, s: 1 },
    { f: 40, x: 0.42, y: 0.37, s: 1.7 },
    { f: 999, x: 0.42, y: 0.37, s: 1.7 },
  ];
  const cam = camera(frame, keys);
  const parts: Array<[string, number, string]> = [
    ['Weak website', 15, 'Web Scraping'],
    ['Not in AI answers', 10, 'Google AI Mode'],
    ['Not on Google', 10, 'Google Search'],
    ['Review complaints', 8, 'Maps Reviews'],
  ];
  const total = parts.filter((_, i) => frame >= 90 + i * 26).reduce((a, p) => a + p[1], 0);
  return (
    <Background>
      <BrowserFrame x={BX} y={BY} w={BW} h={BH} url={url + '/hunts/dental-pune'}>
        <Shot src="08-companies.png" w={BW} h={BH} cam={cam}>
          <Ring frame={frame} at={48} x={B.row1Score.x} y={B.row1Score.y} w={B.row1Signals.x + B.row1Signals.w - B.row1Score.x} h={B.row1Score.h} />
        </Shot>
      </BrowserFrame>
      <Card style={{ position: 'absolute', right: 120, top: 260, width: 560, padding: '28px 32px', ...rise(frame, 80, 20) }}>
        <div style={{ fontSize: 22, color: C.dim, fontWeight: 600 }}>How Clinic A's score adds up</div>
        {parts.map(([k, v, api], i) => (
          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 0', borderBottom: '1px solid #EEF7F9', ...rise(frame, 90 + i * 26, 12) }}>
            <span style={{ fontFamily: MONO, fontWeight: 800, fontSize: 26, color: C.hot, width: 70 }}>+{v}</span>
            <span style={{ fontSize: 25, fontWeight: 650, flex: 1 }}>{k}</span>
            <span style={{ fontSize: 18, color: C.brandInk }}>{api}</span>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 18 }}>
          <span style={{ fontSize: 24, fontWeight: 700 }}>Intent score</span>
          <Score value={total} size={34} />
        </div>
        <div style={{ fontSize: 19, color: C.dim, marginTop: 12, ...rise(frame, 200) }}>Each kind of point has a cap, so no single finding makes a lead hot. Hot is 40+.</div>
      </Card>
      <Caption frame={frame} step="STEP 4" text="Every point is a real gap or buying moment, with its source" />
    </Background>
  );
};

export const S10Brief: React.FC = () => {
  const frame = useCurrentFrame();
  const om = mid(B.openerCard);
  const keys: Key[] = [
    { f: 0, x: 0.78, y: 0.45, s: 1.25 },
    { f: 40, x: om.x - 0.02, y: om.y, s: 1.75 },
    { f: 999, x: om.x - 0.02, y: om.y, s: 1.75 },
  ];
  const cam = camera(frame, keys);
  const ap = project(camera(150, keys), mid(B.approve).x, mid(B.approve).y);
  const mix = interpolate(frame, [152, 160], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <Background>
      <BrowserFrame x={BX} y={BY} w={BW} h={BH} url={url + '/hunts/dental-pune'}>
        <Shot src="10-brief-opener.png" next="11-brief-approved.png" mix={mix} w={BW} h={BH} cam={cam}>
          <Ring frame={frame} at={70} x={B.cites.x - 0.004} y={B.cites.y - 0.004} w={B.cites.w + 0.008} h={B.cites.h + 0.008} />
        </Shot>
        <Cursor
          frame={frame}
          keys={[
            { f: 110, x: ap.x - 240, y: ap.y - 120 },
            { f: 148, x: ap.x, y: ap.y, click: true },
          ]}
        />
        <Callout frame={frame} at={78} x={40} y={40} side="left">
          The opener must cite a stored signal, so the AI can't invent a reason.
        </Callout>
      </BrowserFrame>
      <Caption frame={frame} step="STEP 5" text="A first message that offers the fix · nothing is sent until you approve" />
    </Background>
  );
};

export const S11Phone: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 6, fps, config: { damping: 16 } });
  const shrink = interpolate(s, [0, 1], [1, 0.74]);
  const cam = { x: 0.6, y: 0.4, s: 1 };
  return (
    <Background>
      <div style={{ position: 'absolute', left: BX, top: BY, width: BW, height: BH + 46, transformOrigin: '0% 50%', scale: String(shrink), translate: `${-60 * s}px ${60 * s}px` }}>
        <BrowserFrame x={0} y={0} w={BW} h={BH} url={url}>
          <Shot src="09-brief.png" w={BW} h={BH} cam={cam} />
        </BrowserFrame>
      </div>
      <PhoneFrame x={1920 - 520 + (1 - s) * 600} y={120} w={400} src="13-phone-brief.png" scroll={interpolate(frame, [40, 160], [0, 0.35], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} />
      <div style={{ position: 'absolute', left: 140, top: 900, display: 'flex', gap: 16, ...rise(frame, 30) }}>
        {['Web app', 'Android app', 'Same account'].map((t) => (
          <span key={t} style={{ background: C.text, color: '#fff', fontSize: 26, fontWeight: 700, borderRadius: 999, padding: '12px 24px' }}>
            {t}
          </span>
        ))}
      </div>
    </Background>
  );
};

// ── Act 4: why Scrapingdog, engineering ─────────────────────────────────

const APIS: Array<[string, string, string]> = [
  ['Google Maps', 'Who are the businesses?', '5'],
  ['Web Scraping', 'Is their website good?', '1'],
  ['Google Search', 'Can customers find them?', '5'],
  ['Google AI Overview', "Does Google's AI mention them?", '5'],
  ['Google AI Mode', "Does Google's AI recommend them?", '10'],
  ['Maps Reviews', 'Are customers unhappy?', '5'],
  ['Google Jobs', 'Are they hiring?', '5'],
  ['Google News', 'Funding or a new branch?', '5'],
  ['Company Profile', 'How big are they?', '10'],
];

export const S12Apis: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <div style={{ position: 'absolute', left: 120, top: 70 }}>
        <div style={{ ...rise(frame, 0), fontSize: 24, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>Built on Scrapingdog</div>
        <div style={{ ...rise(frame, 4), fontSize: 58, fontWeight: 800, letterSpacing: -1.4, marginTop: 6 }}>9 APIs, each answers one question</div>
      </div>
      <div style={{ position: 'absolute', left: 120, top: 250, width: 1680, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 22 }}>
        {APIS.map(([name, q, cr], i) => (
          <Card key={name} style={{ padding: '24px 28px', ...rise(frame, 12 + i * 7, 22) }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <ApiChip name={name} style={{ fontSize: 21 }} />
              <span style={{ fontFamily: MONO, fontSize: 20, color: C.dim }}>{cr} cr</span>
            </div>
            <div style={{ fontSize: 30, fontWeight: 700, marginTop: 16 }}>{q}</div>
          </Card>
        ))}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 70, display: 'flex', justifyContent: 'center', ...rise(frame, 100) }}>
        <span style={{ fontSize: 30, fontWeight: 750, border: `3px solid ${C.brandInk}`, color: C.brandInk, borderRadius: 14, padding: '10px 26px', rotate: '-2deg' }}>
          Our rule: no API without a reason
        </span>
      </div>
    </Background>
  );
};

const ENG: Array<[string, string, string]> = [
  ['72 h response cache', 'SHA-256 of endpoint + params', 'A repeat call costs 0 credits'],
  ['Batching', 'one Search / AI Mode call', 'Checks 20 companies at once'],
  ['Rate-safe', '4 in flight under a limit of 5', 'Backoff with jitter, honours Retry-After'],
  ['Proof for every point', 'source URL + endpoint stored', 'Openers must cite a signal id'],
];

export const S13Eng: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <Background>
      <div style={{ position: 'absolute', left: 120, top: 80 }}>
        <div style={{ ...rise(frame, 0), fontSize: 24, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>Engineering</div>
        <div style={{ ...rise(frame, 4), fontSize: 58, fontWeight: 800, letterSpacing: -1.4, marginTop: 6 }}>Every credit counted</div>
      </div>
      <div style={{ position: 'absolute', left: 120, top: 300, width: 1680, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 24 }}>
        {ENG.map(([t, tech, what], i) => {
          const s = spring({ frame: frame - 12 - i * 10, fps, config: { damping: 15 } });
          return (
            <Card key={t} style={{ padding: '30px 28px', height: 420, opacity: s, rotate: `x ${(1 - s) * 70}deg`, transformOrigin: '50% 0%' }}>
              <div style={{ width: 64, height: 64, borderRadius: 18, background: C.brand, color: C.onBrand, display: 'grid', placeItems: 'center', fontWeight: 850, fontSize: 30 }}>{i + 1}</div>
              <div style={{ fontSize: 34, fontWeight: 780, marginTop: 26, lineHeight: 1.15 }}>{t}</div>
              <div style={{ fontFamily: MONO, fontSize: 20, color: C.brandInk, marginTop: 16 }}>{tech}</div>
              <div style={{ fontSize: 25, color: C.dim, marginTop: 18, lineHeight: 1.4 }}>{what}</div>
            </Card>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: 120, bottom: 80, fontSize: 25, color: C.dim, ...rise(frame, 70) }}>
        One Scrapingdog key powers <b style={{ color: C.text }}>4 apps</b>: Prospecting Hunts · Leads Check · Website AI Visibility · Review Watch
      </div>
    </Background>
  );
};

// ── Act 5: close ────────────────────────────────────────────────────────

export const S14Close: React.FC = () => {
  const frame = useCurrentFrame();
  const links: Array<[string, string]> = [
    ['Live app', 'leadhood-web.onrender.com'],
    ['Code', 'github.com/real-rohit/leadhood'],
    ['Android', 'leadhood-web.onrender.com/download/leadhood.apk'],
  ];
  return (
    <Background>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 30 }}>
        <Img src={staticFile('leadhood-wordmark.svg')} style={{ height: 150, width: 'auto', ...rise(frame, 0) }} />
        <div style={{ fontSize: 50, fontWeight: 700, letterSpacing: -1, ...rise(frame, 8) }}>
          Find businesses ready to grow, <span style={{ color: C.brandInk }}>and show them how.</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 20 }}>
          {links.map(([k, v], i) => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 20, ...rise(frame, 24 + i * 10) }}>
              <span style={{ width: 150, textAlign: 'right', fontSize: 26, color: C.dim, fontWeight: 600 }}>{k}</span>
              <span style={{ fontFamily: MONO, fontSize: 32, fontWeight: 600, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 12, padding: '8px 18px' }}>{v}</span>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 28, color: C.dim, marginTop: 24, ...rise(frame, 70) }}>
          Built on <b style={{ color: C.brandInk }}>Scrapingdog</b> · 4 apps · 9 APIs · web + Android
        </div>
      </AbsoluteFill>
    </Background>
  );
};
