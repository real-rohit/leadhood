import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { Background, C, Card, EASE, MONO, prog, rise } from '../kit';

/**
 * Scenes made for the chaptered pitch video (docs/pitch-video-plan.md): the chapter cards, and the
 * API keys, architecture, code structure and process chapters. The problem, solution and demo
 * chapters reuse the submission video's scenes.
 */

export const CHAPTERS = ['Problem statement', 'Solution', 'API keys used', 'Architecture', 'Code structure', 'Demo', 'Process'] as const;

const Eyebrow: React.FC<{ frame: number; n: number; title: string }> = ({ frame, n, title }) => (
  <div style={{ position: 'absolute', left: 120, top: 80 }}>
    <div style={{ ...rise(frame, 0), fontSize: 24, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>
      {String(n).padStart(2, '0')} · {CHAPTERS[n - 1]}
    </div>
    <div style={{ ...rise(frame, 4), fontSize: 58, fontWeight: 800, letterSpacing: -1.4, marginTop: 6 }}>{title}</div>
  </div>
);

// ── Chapter card ────────────────────────────────────────────────────────────

export const ChapterCard: React.FC<{ n: number; sub: string }> = ({ n, sub }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: { damping: 16 } });
  return (
    <AbsoluteFill style={{ background: `radial-gradient(1100px 700px at 80% 0%, rgba(9,208,239,0.22), transparent 60%), ${C.text}`, fontFamily: 'Inter, system-ui, sans-serif', color: '#fff' }}>
      <div style={{ position: 'absolute', left: 160, top: 330 }}>
        <div style={{ fontSize: 200, fontWeight: 850, color: C.brand, lineHeight: 1, letterSpacing: -6, opacity: s, translate: `${(1 - s) * -40}px 0` }}>{String(n).padStart(2, '0')}</div>
        <div style={{ ...rise(frame, 6, 30), fontSize: 96, fontWeight: 800, letterSpacing: -2.5, marginTop: 10 }}>{CHAPTERS[n - 1]}</div>
        <div style={{ ...rise(frame, 12, 20), fontSize: 34, color: '#BFF3FA', marginTop: 18 }}>{sub}</div>
      </div>
      {/* Where this chapter sits among the seven. */}
      <div style={{ position: 'absolute', left: 160, bottom: 110, display: 'flex', gap: 14, alignItems: 'center' }}>
        {CHAPTERS.map((c, i) => {
          const on = i + 1 === n;
          const done = i + 1 < n;
          return (
            <div key={c} style={{ display: 'flex', alignItems: 'center', gap: 14, opacity: prog(frame, 4 + i * 2, 10) }}>
              <div
                style={{
                  height: 12,
                  width: on ? 96 * prog(frame, 10, 20) + 12 : 12,
                  borderRadius: 6,
                  background: on ? C.brand : done ? 'rgba(9,208,239,0.55)' : 'rgba(255,255,255,0.22)',
                }}
              />
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

/** The chapter label in the corner of every scene. */
export const ChapterPill: React.FC<{ n: number; opacity: number }> = ({ n, opacity }) => (
  <div style={{ position: 'absolute', right: 36, top: 22, opacity, fontFamily: 'Inter, system-ui, sans-serif' }}>
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        background: 'rgba(6,48,58,0.88)',
        color: '#fff',
        borderRadius: 999,
        padding: '7px 18px 7px 8px',
        fontSize: 20,
        fontWeight: 650,
        boxShadow: '0 8px 24px rgba(6,48,58,.22)',
      }}
    >
      <span style={{ background: C.brand, color: C.onBrand, borderRadius: 999, padding: '2px 10px', fontWeight: 800, fontSize: 17 }}>{n}/7</span>
      {CHAPTERS[n - 1]}
    </div>
  </div>
);

// ── 03 · API keys used ──────────────────────────────────────────────────────

const Check: React.FC<{ on: number; color?: string }> = ({ on, color = C.hot }) => (
  <svg width="30" height="30" viewBox="0 0 24 24" style={{ opacity: on, scale: String(0.6 + 0.4 * on), flexShrink: 0 }}>
    <circle cx="12" cy="12" r="11" fill={color} />
    <path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const GUARDS = ['Never hard-coded or committed', 'Never logged', 'Never sent to the browser', 'Cache key: SHA-256, without the key', 'Demo mode: no key, no credits'];

export const P03Keys: React.FC = () => {
  const frame = useCurrentFrame();
  const dots = Math.floor(interpolate(frame, [40, 100], [0, 24], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const tested = prog(frame, 120, 14);
  const saved = prog(frame, 240, 14);
  const chain: Array<[string, string, number]> = [
    ['Claude', 'ANTHROPIC_API_KEY set', 350],
    ['Gemini', 'else GEMINI_API_KEY', 375],
    ['Fixed plan', 'no AI key: same tools, template openers', 400],
  ];
  return (
    <Background>
      <Eyebrow frame={frame} n={3} title="Your own key, kept on the server" />
      {/* Scrapingdog key: required */}
      <Card style={{ position: 'absolute', left: 120, top: 270, width: 900, height: 480, padding: '38px 44px', borderColor: C.brand, borderWidth: 2, ...rise(frame, 10) }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ background: C.brand, color: C.onBrand, borderRadius: 999, padding: '4px 16px', fontSize: 20, fontWeight: 800, letterSpacing: 1 }}>REQUIRED</span>
          <span style={{ fontSize: 40, fontWeight: 780 }}>Scrapingdog API key</span>
        </div>
        <div style={{ fontFamily: MONO, fontSize: 22, color: C.brandInk, marginTop: 12 }}>SCRAPINGDOG_API_KEY · or saved per org in Step 1</div>
        <div style={{ marginTop: 34, display: 'flex', gap: 16 }}>
          <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', height: 70, borderRadius: 14, border: `2px solid ${C.border}`, background: '#F6FEFF', display: 'flex', alignItems: 'center', padding: '0 22px', fontSize: 34, letterSpacing: 4, color: C.text }}>
            {'•'.repeat(dots)}
            {frame > 36 && frame < 110 && Math.floor(frame / 8) % 2 === 0 && <span style={{ width: 3, height: 36, background: C.brand, marginLeft: 4 }} />}
          </div>
          <div style={{ flexShrink: 0, height: 70, borderRadius: 14, background: C.brand, color: C.onBrand, display: 'grid', placeItems: 'center', padding: '0 26px', fontSize: 26, fontWeight: 750, whiteSpace: 'nowrap', scale: String(frame > 112 && frame < 120 ? 0.95 : 1) }}>
            Test and save
          </div>
        </div>
        <div style={{ marginTop: 34, display: 'flex', flexDirection: 'column', gap: 20, fontSize: 28 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: 0.25 + 0.75 * tested }}>
            <Check on={tested} />
            Tested with <span style={{ fontFamily: MONO, color: C.brandInk }}>/account</span> (0 credits) before it is saved
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: 0.25 + 0.75 * saved }}>
            <Check on={saved} />
            Powers all 4 apps: Hunts, Leads, Website Check &amp; Review Watch
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: 0.25 + 0.75 * prog(frame, 280, 14) }}>
            <Check on={prog(frame, 280, 14)} />
            One org key opens all 9 APIs + Usage by app
          </div>
        </div>
      </Card>
      {/* AI key: optional */}
      <Card style={{ position: 'absolute', left: 1070, top: 270, width: 730, height: 480, padding: '38px 40px', ...rise(frame, 330) }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ background: C.brandSoft, color: C.brandInk, border: `1.5px solid ${C.brand}`, borderRadius: 999, padding: '3px 16px', fontSize: 20, fontWeight: 800, letterSpacing: 1 }}>OPTIONAL</span>
          <span style={{ fontSize: 38, fontWeight: 780 }}>AI key</span>
        </div>
        <div style={{ fontSize: 26, color: C.dim, marginTop: 16, lineHeight: 1.4 }}>Plans the hunt with tool calling, writes openers. It never computes a score.</div>
        <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {chain.map(([t, s, at], i) => (
            <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 18, ...rise(frame, at, 16) }}>
              <span style={{ width: 46, height: 46, borderRadius: 23, background: i < 2 ? C.text : C.coldBg, color: i < 2 ? '#fff' : C.text, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 22 }}>{i + 1}</span>
              <div>
                <div style={{ fontSize: 30, fontWeight: 750 }}>{t}</div>
                <div style={{ fontFamily: i < 2 ? MONO : undefined, fontSize: 21, color: C.dim }}>{s}</div>
              </div>
            </div>
          ))}
        </div>
      </Card>
      {/* Guardrails */}
      <div style={{ position: 'absolute', left: 120, top: 800, width: 1680, display: 'flex', flexWrap: 'wrap', gap: 14 }}>
        {GUARDS.map((g, i) => (
          <span key={g} style={{ ...rise(frame, 440 + i * 14, 14), background: C.text, color: '#fff', borderRadius: 999, padding: '10px 22px', fontSize: 24, fontWeight: 650 }}>
            🔒 {g}
          </span>
        ))}
      </div>
    </Background>
  );
};

// ── 04 · Architecture ───────────────────────────────────────────────────────

type Node = { id: string; x: number; y: number; w: number; t: string; s: string; at: number; tone?: 'dark' | 'ext' | 'brand' };
const NH = 128;
/** Stretches the build-up to the 20-second voice line. */
const K = 1.25;
const NODES: Node[] = [
  { id: 'web', x: 110, y: 290, w: 300, t: 'Web app', s: 'Next.js + Mantine', at: 10 },
  { id: 'android', x: 110, y: 520, w: 300, t: 'Android app', s: 'WebView shell', at: 30 },
  { id: 'api', x: 470, y: 290, w: 300, t: 'NestJS API', s: 'REST + SSE', at: 50, tone: 'brand' },
  { id: 'svc', x: 830, y: 290, w: 300, t: 'HuntService', s: 'hunts · openers · monitors', at: 80, tone: 'brand' },
  { id: 'queue', x: 1190, y: 290, w: 260, t: 'BullMQ', s: 'Redis queue', at: 110 },
  { id: 'agent', x: 1510, y: 290, w: 300, t: 'Hunt agent', s: 'Claude / Gemini / fixed plan', at: 150, tone: 'dark' },
  { id: 'tools', x: 1510, y: 520, w: 300, t: 'HuntToolbox', s: 'one tool per API', at: 200 },
  { id: 'client', x: 1010, y: 520, w: 440, t: 'ScrapingdogClient', s: 'cache · 4 in flight · retries · credits', at: 240, tone: 'brand' },
  { id: 'sd', x: 470, y: 520, w: 480, t: 'api.scrapingdog.com', s: '9 APIs + /account', at: 280, tone: 'ext' },
  { id: 'score', x: 1010, y: 750, w: 440, t: 'Signals + score', s: 'every point keeps its source URL', at: 330, tone: 'brand' },
  { id: 'db', x: 470, y: 750, w: 480, t: 'Postgres', s: 'companies · signals · hunt_events · calls', at: 370, tone: 'dark' },
  { id: 'log', x: 110, y: 750, w: 300, t: 'Live step log', s: 'hunt_events over SSE', at: 410 },
  { id: 'mon', x: 1510, y: 750, w: 300, t: 'Monitor tick', s: 're-runs hunts → alert + email', at: 450 },
];
const N = Object.fromEntries(NODES.map((n) => [n.id, n]));
const R = (id: string) => ({ x: N[id].x + N[id].w, y: N[id].y + NH / 2 });
const L = (id: string) => ({ x: N[id].x, y: N[id].y + NH / 2 });
const T = (id: string) => ({ x: N[id].x + N[id].w / 2, y: N[id].y });
const Bm = (id: string) => ({ x: N[id].x + N[id].w / 2, y: N[id].y + NH });
const EDGES: Array<[{ x: number; y: number }, { x: number; y: number }, number]> = [
  [T('android'), Bm('web'), 40],
  [R('web'), L('api'), 60],
  [R('api'), L('svc'), 90],
  [R('svc'), L('queue'), 120],
  [R('queue'), L('agent'), 160],
  [Bm('agent'), T('tools'), 210],
  [L('tools'), R('client'), 250],
  [L('client'), R('sd'), 290],
  [Bm('client'), T('score'), 340],
  [L('score'), R('db'), 380],
  [L('db'), R('log'), 420],
];

export const P04Arch: React.FC = () => {
  const frame = useCurrentFrame();
  // A request dot that runs the main path once everything is drawn, then loops.
  const path = [L('web'), R('web'), R('api'), R('svc'), R('queue'), Bm('agent'), L('tools'), L('client'), Bm('client'), L('score'), L('db'), R('log')];
  const loop = 150;
  const t = frame < 600 ? -1 : ((frame - 600) % loop) / loop;
  let dot: { x: number; y: number } | null = null;
  if (t >= 0) {
    const seg = t * (path.length - 1);
    const i = Math.min(path.length - 2, Math.floor(seg));
    const f = seg - i;
    dot = { x: path[i].x + (path[i + 1].x - path[i].x) * f, y: path[i].y + (path[i + 1].y - path[i].y) * f };
  }
  return (
    <Background>
      <Eyebrow frame={frame} n={4} title="One hunt, end to end" />
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill={C.brandInk} />
          </marker>
        </defs>
        {EDGES.map(([a, b, at], i) => {
          const p = prog(frame, at * K, 16);
          const d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
          return <path key={i} d={d} stroke={C.brandInk} strokeWidth={3.5} fill="none" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - p} markerEnd={p > 0.95 ? 'url(#ah)' : undefined} />;
        })}
        {dot && <circle cx={dot.x} cy={dot.y} r={11} fill={C.brand} stroke="#fff" strokeWidth={3} />}
      </svg>
      {NODES.map((n) => {
        const s = prog(frame, n.at * K, 16);
        const dark = n.tone === 'dark';
        return (
          <div
            key={n.id}
            style={{
              position: 'absolute',
              left: n.x,
              top: n.y,
              width: n.w,
              height: NH,
              borderRadius: 20,
              background: dark ? C.text : n.tone === 'ext' ? '#fff' : n.tone === 'brand' ? '#fff' : C.bg2,
              border: n.tone === 'ext' ? `3px dashed ${C.brandInk}` : n.tone === 'brand' ? `2px solid ${C.brand}` : `1px solid ${C.border}`,
              boxShadow: '0 14px 34px rgba(6,48,58,0.08)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              opacity: s,
              scale: String(0.9 + 0.1 * s),
            }}
          >
            <div style={{ fontSize: 30, fontWeight: 780, color: dark ? '#fff' : C.text }}>{n.t}</div>
            <div style={{ fontSize: 20, color: dark ? '#BFF3FA' : C.dim, marginTop: 4, padding: '0 12px' }}>{n.s}</div>
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: 120, bottom: 56, fontSize: 26, color: C.dim, ...rise(frame, 560) }}>
        Scores are computed <b style={{ color: C.text }}>in code</b> from Scrapingdog&apos;s answers, never by the model.
      </div>
    </Background>
  );
};

// ── 05 · Code structure ─────────────────────────────────────────────────────

const TREE: Array<[string, string, boolean?]> = [
  ['leadhood/', ''],
  ['├─ backend/', 'NestJS API'],
  ['│  ├─ src/modules/prospecting/', '', true],
  ['│  │  ├─ providers/scrapingdog.client.ts', '', true],
  ['│  │  └─ hunt/', 'agent · tools · scoring', true],
  ['│  └─ src/core/database/migrations/', 'Drizzle'],
  ['├─ frontend/', 'Next.js + Mantine'],
  ['│  └─ src/components/prospecting/hunts/', '', true],
  ['├─ android/', 'WebView shell, Java'],
  ['├─ docker-compose.yml', 'Postgres + Redis'],
  ['└─ render.yaml', 'one-click deploy'],
];

const FILES: Array<[string, string]> = [
  ['scrapingdog.client.ts', 'Endpoints, credits, cache key, rate limit, retries, typed errors'],
  ['hunt.agent.ts · hunt.tools.ts', 'The agent loop, one tool per Scrapingdog API'],
  ['intent.util.ts', 'Signals and the 0–100 score, with caps'],
  ['hunt-openers.util.ts', 'First messages that must cite a signal'],
  ['HuntsPanel · HuntLog · HuntCompanies', 'Key step, live log, scores and brief'],
];

export const P05Code: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <Eyebrow frame={frame} n={5} title="One repo, one module that matters" />
      <div
        style={{
          position: 'absolute',
          left: 120,
          top: 270,
          width: 900,
          height: 620,
          borderRadius: 22,
          background: C.text,
          boxShadow: '0 30px 70px -20px rgba(6,48,58,.5)',
          overflow: 'hidden',
          ...rise(frame, 6),
        }}
      >
        <div style={{ height: 50, display: 'flex', alignItems: 'center', gap: 9, padding: '0 20px', background: '#0A3B47' }}>
          {['#FF6B6B', '#FFC94D', '#3DD68C'].map((c) => (
            <span key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c }} />
          ))}
          <span style={{ marginLeft: 16, fontFamily: MONO, fontSize: 18, color: '#9FDCE6' }}>github.com/real-rohit/leadhood</span>
        </div>
        <div style={{ padding: '26px 34px', fontFamily: MONO, fontSize: 25, lineHeight: 1.78 }}>
          {TREE.map(([p, c, hot], i) => {
            const at = 14 + i * 12;
            const glow = hot ? prog(frame, 230 + i * 8, 14) : 0;
            return (
              <div key={i} style={{ opacity: prog(frame, at, 10), whiteSpace: 'pre', display: 'flex', gap: 18 }}>
                <span style={{ color: hot ? `rgb(${255 - 246 * glow}, ${255 - 47 * glow}, ${255 - 16 * glow})` : '#fff', fontWeight: hot && glow > 0.5 ? 700 : 400 }}>{p}</span>
                {c && <span style={{ color: '#7FE6F5' }}>{c}</span>}
              </div>
            );
          })}
        </div>
      </div>
      <div style={{ position: 'absolute', left: 1080, top: 270, width: 720, display: 'flex', flexDirection: 'column', gap: 18 }}>
        {FILES.map(([f, d], i) => (
          <Card key={f} style={{ padding: '20px 26px', ...rise(frame, 240 + i * 30) }}>
            <div style={{ fontFamily: MONO, fontSize: 23, color: C.brandInk, fontWeight: 650 }}>{f}</div>
            <div style={{ fontSize: 24, color: C.text, marginTop: 6 }}>{d}</div>
          </Card>
        ))}
      </div>
    </Background>
  );
};

// ── 07 · Process ────────────────────────────────────────────────────────────

const BUILD: Array<[string, string]> = [
  ['Spec', 'One prompt: the agent, the score, the guardrails'],
  ['Standalone repo', 'Clean local and deploy wiring'],
  ['Docs first', "Scrapingdog's docs read page by page"],
  ['Agent + scoring', 'Tools, budget, sourced signals, openers'],
  ['Screens + Android', 'Key step, live log, brief, usage'],
  ['Local stack tests', 'A whole hunt with recorded answers'],
  ['Deploy', 'One Render blueprint, free tier'],
];

export const P07Process: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cw = 222;
  const gap = 21;
  const x0 = 120;
  const lineP = interpolate(frame, [20, 400], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });
  return (
    <Background>
      <Eyebrow frame={frame} n={7} title="How we built it, with Claude Code" />
      {/* Timeline */}
      <div style={{ position: 'absolute', left: x0 + cw / 2, top: 342, width: (cw + gap) * 6 * lineP, height: 6, borderRadius: 3, background: C.brand }} />
      {BUILD.map(([t, s], i) => {
        const at = 20 + i * 62;
        const sp = spring({ frame: frame - at, fps, config: { damping: 14 } });
        const last = i === BUILD.length - 1;
        return (
          <div key={t} style={{ position: 'absolute', left: x0 + i * (cw + gap), top: 320, width: cw }}>
            <div
              style={{
                width: 50,
                height: 50,
                borderRadius: 25,
                margin: '0 auto',
                background: C.brand,
                color: C.onBrand,
                display: 'grid',
                placeItems: 'center',
                fontWeight: 850,
                fontSize: 24,
                scale: String(sp),
              }}
            >
              {i + 1}
            </div>
            <div
              style={{
                marginTop: 26,
                height: 260,
                borderRadius: 20,
                padding: '24px 20px',
                background: last ? C.text : '#fff',
                border: `1px solid ${last ? C.text : C.border}`,
                boxShadow: '0 18px 40px rgba(6,48,58,0.08)',
                opacity: sp,
                translate: `0 ${(1 - sp) * 30}px`,
              }}
            >
              <div style={{ fontSize: 29, fontWeight: 780, lineHeight: 1.15, color: last ? '#fff' : C.text }}>{t}</div>
              <div style={{ fontSize: 23, color: last ? '#BFF3FA' : C.dim, marginTop: 14, lineHeight: 1.4 }}>{s}</div>
            </div>
          </div>
        );
      })}
      {/* Checks */}
      <div style={{ position: 'absolute', left: 120, top: 740, display: 'flex', gap: 18 }}>
        {[
          ['npx jest', 'prospecting specs'],
          ['tsc --noEmit', 'backend + frontend'],
          ['Every call has a purpose', '4 apps share 1 key & cache'],
          ['Scores in code', 'never by the model'],
        ].map(([a, b], i) => (
          <div key={a} style={{ ...rise(frame, 420 + i * 12, 16), display: 'flex', alignItems: 'center', gap: 14, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 16, padding: '14px 22px' }}>
            <Check on={prog(frame, 428 + i * 12, 12)} />
            <div>
              <div style={{ fontFamily: i < 2 ? MONO : undefined, fontSize: 23, fontWeight: 700 }}>{a}</div>
              <div style={{ fontSize: 20, color: C.dim }}>{b}</div>
            </div>
          </div>
        ))}
      </div>
    </Background>
  );
};
