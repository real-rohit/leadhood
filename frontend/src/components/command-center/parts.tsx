'use client';

import React, { useEffect, useRef, useState } from 'react';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey, type AppT } from '@/i18n/app';

// CSS variables (not hex) so the HUD follows the light / dark appearance set in command-center.css.
const hud = cssVar.hud;

export type Tone = 'cyan' | 'gold' | 'live' | 'alert' | 'warn' | 'violet' | 'dim';

export const toneHex: Record<Tone, string> = {
  cyan: hud.cyan,
  gold: hud.gold,
  live: hud.live,
  alert: hud.alert,
  warn: hud.warn,
  violet: hud.violet,
  dim: hud.textDim,
};

export function Panel({
  title,
  hint,
  accent,
  right,
  className,
  children,
  delay = 0,
}: {
  title: string;
  hint?: React.ReactNode;
  accent?: 'gold' | 'alert' | 'live';
  right?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  delay?: number;
}) {
  return (
    <section
      className={`cc-panel ${className || ''}`}
      data-accent={accent}
      style={{ animationDelay: `${delay}ms` }}
      aria-label={title}
    >
      <div className="cc-panel-head">
        <div className="cc-panel-title">{title}</div>
        {right ?? (hint ? <div className="cc-panel-hint">{hint}</div> : null)}
      </div>
      {children}
    </section>
  );
}

/** Eases from the previous value to the new one, so live changes are visible. */
export function CountUp({
  value,
  format = (n: number) => Math.round(n).toLocaleString('en-IN'),
  duration = 900,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
}) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  const shownRef = useRef(value);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    fromRef.current = from;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const next = fromRef.current + (value - fromRef.current) * eased;
      shownRef.current = next;
      setShown(next);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <>{format(shown)}</>;
}

export function Sparkline({
  values,
  tone = 'cyan',
  height = 26,
}: {
  values: number[];
  tone?: Tone;
  height?: number;
}) {
  const w = 100;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(2)},${(height - 2 - (v / max) * (height - 4)).toFixed(2)}`);
  const stroke = toneHex[tone];
  const id = `spark-${tone}`;
  if (values.length < 2) return <svg className="cc-spark" viewBox={`0 0 ${w} ${height}`} aria-hidden />;
  return (
    <svg className="cc-spark" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity={0.35} />
          <stop offset="100%" stopColor={stroke} stopOpacity={0} />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${pts.join(' ')} ${w},${height}`} fill={`url(#${id})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={stroke} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function arcPath(cx: number, cy: number, r: number, frac: number) {
  const f = Math.max(0, Math.min(0.9999, frac));
  const a0 = -Math.PI / 2;
  const a1 = a0 + f * Math.PI * 2;
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${f > 0.5 ? 1 : 0} 1 ${x1} ${y1}`;
}

export interface ReactorRing {
  label: string;
  value: number; // 0..1
  tone: Tone;
}

/** The core: three live ratios as concentric rings around the event rate. */
export function Reactor({
  rings,
  center,
  centerLabel,
  status,
  statusTone,
}: {
  rings: ReactorRing[];
  center: React.ReactNode;
  centerLabel: string;
  status: string;
  statusTone: Tone;
}) {
  const size = 240;
  const c = size / 2;
  const radii = [100, 86, 72];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      <svg className="cc-svg" viewBox={`0 0 ${size} ${size}`} width="100%" style={{ maxWidth: 260 }} role="img" aria-label={`${centerLabel}: ${status}`}>
        <defs>
          <radialGradient id="cc-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={hud.cyan} stopOpacity={0.35} />
            <stop offset="60%" stopColor={hud.cyan} stopOpacity={0.05} />
            <stop offset="100%" stopColor={hud.cyan} stopOpacity={0} />
          </radialGradient>
        </defs>
        <g className="cc-spin">
          <circle cx={c} cy={c} r={114} fill="none" stroke={hud.edgeStrong} strokeWidth={1} strokeDasharray="2 6" />
        </g>
        <g className="cc-spin-rev">
          {Array.from({ length: 60 }, (_, i) => {
            const a = (i / 60) * Math.PI * 2;
            const r1 = i % 5 === 0 ? 104 : 107;
            return (
              <line
                key={i}
                x1={c + r1 * Math.cos(a)}
                y1={c + r1 * Math.sin(a)}
                x2={c + 110 * Math.cos(a)}
                y2={c + 110 * Math.sin(a)}
                stroke={i % 5 === 0 ? hud.cyan : hud.edge}
                strokeWidth={1}
              />
            );
          })}
        </g>
        {rings.map((ring, i) => (
          <g key={ring.label}>
            <circle cx={c} cy={c} r={radii[i] - 4} fill="none" stroke={hud.grid} strokeWidth={7} />
            <path
              d={arcPath(c, c, radii[i] - 4, ring.value)}
              fill="none"
              stroke={toneHex[ring.tone]}
              strokeWidth={7}
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 5px ${toneHex[ring.tone]})`, transition: 'd 1s ease' }}
            />
          </g>
        ))}
        <circle cx={c} cy={c} r={60} fill="url(#cc-core)" />
        <circle cx={c} cy={c} r={52} fill={hud.bgDeep} stroke={hud.edge} />
        <text x={c} y={c + 4} textAnchor="middle" fontSize={30} fontWeight={700} fill={hud.text}>
          {center}
        </text>
        <text x={c} y={c + 22} textAnchor="middle" fontSize={8} letterSpacing={2} fill={hud.textDim}>
          {centerLabel}
        </text>
      </svg>
      <div className="cc-legend" style={{ justifyContent: 'center' }}>
        {rings.map((r) => (
          <span key={r.label}>
            <i style={{ background: toneHex[r.tone] }} />
            {r.label} <b className="cc-mono" style={{ color: toneHex[r.tone] }}>{Math.round(r.value * 100)}%</b>
          </span>
        ))}
      </div>
      <div className={`cc-feed-tag cc-status cc-tone-${statusTone}`}>
        {status}
      </div>
    </div>
  );
}

export interface RadarBlip {
  id: string;
  ageMs: number;
  tone: Tone;
}

function hashAngle(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 360) * (Math.PI / 180);
}

/** Sweeping radar: each recent event is a blip that drifts outward as it ages. */
export function Radar({ blips, size = 150, windowMs = 5 * 60_000 }: { blips: RadarBlip[]; size?: number; windowMs?: number }) {
  const { t } = useT();
  const c = size / 2;
  const R = c - 6;
  return (
    <svg className="cc-svg" viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={t('webSales.command.radarAria', { n: blips.length })}>
      <defs>
        <linearGradient id="cc-sweep-g" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor={hud.cyan} stopOpacity={0} />
          <stop offset="100%" stopColor={hud.cyan} stopOpacity={0.45} />
        </linearGradient>
      </defs>
      <circle cx={c} cy={c} r={R} fill={hud.bgDeep} stroke={hud.edgeStrong} />
      {[0.33, 0.66].map((k) => (
        <circle key={k} cx={c} cy={c} r={R * k} fill="none" stroke={hud.edge} strokeDasharray="2 4" />
      ))}
      <line x1={c - R} y1={c} x2={c + R} y2={c} stroke={hud.grid} />
      <line x1={c} y1={c - R} x2={c} y2={c + R} stroke={hud.grid} />
      <g className="cc-sweep">
        <path d={`M ${c} ${c} L ${c + R} ${c} A ${R} ${R} 0 0 0 ${c + R * Math.cos(-0.7)} ${c + R * Math.sin(-0.7)} Z`} fill="url(#cc-sweep-g)" />
        <line x1={c} y1={c} x2={c + R} y2={c} stroke={hud.cyan} strokeWidth={1.2} />
      </g>
      {blips.map((b) => {
        const a = hashAngle(b.id);
        const r = 8 + Math.min(1, b.ageMs / windowMs) * (R - 12);
        return (
          <circle
            key={b.id}
            className="cc-blip"
            cx={c + r * Math.cos(a)}
            cy={c + r * Math.sin(a)}
            r={3}
            fill={toneHex[b.tone]}
            style={{ filter: `drop-shadow(0 0 4px ${toneHex[b.tone]})` }}
          />
        );
      })}
      <circle cx={c} cy={c} r={3} fill={hud.cyan} />
    </svg>
  );
}

export interface FlowBucket {
  index: number;
  inbound: number;
  human: number;
  ai: number;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_KEYS = MONTHS.map((m) => `webSales.command.month${m}` as AppKey);

function bucketLabel(t: AppT, unit: 'hour' | 'day' | 'month', index: number, long = false) {
  if (unit === 'hour') return long ? `${index % 12 || 12} ${index < 12 ? 'AM' : 'PM'}` : String(index % 12 || 12);
  if (unit === 'month') return MONTH_KEYS[index - 1] ? t(MONTH_KEYS[index - 1]) : String(index);
  return String(index);
}

/** Signal over the period: customer messages rise above the axis, replies (human + AI) fall below. */
export function FlowChart({
  buckets,
  unit,
  current,
}: {
  buckets: FlowBucket[];
  unit: 'hour' | 'day' | 'month';
  current: number;
}) {
  const { t } = useT();
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 200;
  const mid = H / 2;
  const pad = 22;
  const n = Math.max(1, buckets.length);
  const bw = (W - pad * 2) / n;
  const max = Math.max(1, ...buckets.map((b) => Math.max(b.inbound, b.human + b.ai)));
  const scale = (v: number) => (v / max) * (mid - 18);
  const currentPos = Math.max(0, buckets.findIndex((b) => b.index === current));
  const shownPos = hover ?? currentPos;
  const b = buckets[shownPos] || { index: current, inbound: 0, human: 0, ai: 0 };
  const labelEvery = unit === 'hour' ? 3 : unit === 'day' ? 5 : 1;

  return (
    <div>
      <div className="cc-legend" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <span>
          <i style={{ background: hud.cyan }} />{t('webSales.command.customers')}
          <i style={{ background: hud.gold, marginLeft: 12 }} />{t('webSales.command.team')}
          <i style={{ background: hud.violet, marginLeft: 12 }} />AI
        </span>
        <span className="cc-mono" style={{ color: hud.text }}>
          {unit === 'day' ? t('webSales.command.dayN', { n: b.index }) : bucketLabel(t, unit, b.index, true)} · {t('webSales.command.flowIn')} {b.inbound} · {t('webSales.command.flowTeam')} {b.human} · AI {b.ai}
        </span>
      </div>
      <svg className="cc-svg" viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" style={{ height: 200 }} onMouseLeave={() => setHover(null)}>
        <line x1={pad} y1={mid} x2={W - pad} y2={mid} stroke={hud.edgeStrong} />
        {[0.5, 1].map((k) => (
          <g key={k}>
            <line x1={pad} y1={mid - k * (mid - 18)} x2={W - pad} y2={mid - k * (mid - 18)} stroke={hud.grid} strokeDasharray="3 5" />
            <line x1={pad} y1={mid + k * (mid - 18)} x2={W - pad} y2={mid + k * (mid - 18)} stroke={hud.grid} strokeDasharray="3 5" />
          </g>
        ))}
        {buckets.map((row, i) => {
          const x = pad + i * bw;
          const future = i > currentPos;
          const inH = scale(row.inbound);
          const huH = scale(row.human);
          const aiH = scale(row.ai);
          const gap = Math.min(3, bw * 0.15);
          return (
            <g key={row.index} opacity={future ? 0.25 : 1} onMouseEnter={() => setHover(i)} style={{ cursor: 'crosshair' }}>
              <rect x={x} y={0} width={bw} height={H} fill={i === shownPos ? hud.cyanFaint : 'transparent'} />
              <rect x={x + gap} y={mid - inH} width={bw - gap * 2} height={inH} fill={hud.cyan} opacity={0.85} rx={1} />
              <rect x={x + gap} y={mid} width={bw - gap * 2} height={huH} fill={hud.gold} opacity={0.85} rx={1} />
              <rect x={x + gap} y={mid + huH} width={bw - gap * 2} height={aiH} fill={hud.violet} opacity={0.85} rx={1} />
              {(i % labelEvery === 0 || unit === 'month') && (
                <text x={x + bw / 2} y={H - 2} textAnchor="middle" fontSize={9} fill={hud.textFaint}>
                  {bucketLabel(t, unit, row.index)}
                </text>
              )}
            </g>
          );
        })}
        <line
          x1={pad + (currentPos + 0.5) * bw}
          y1={6}
          x2={pad + (currentPos + 0.5) * bw}
          y2={H - 14}
          stroke={hud.live}
          strokeWidth={1.2}
          strokeDasharray="4 3"
          style={{ filter: `drop-shadow(0 0 4px ${hud.live})` }}
        />
        <text x={pad + (currentPos + 0.5) * bw} y={10} textAnchor="middle" fontSize={8} fill={hud.live} letterSpacing={1.5}>
          {t('webSales.command.now')}
        </text>
      </svg>
    </div>
  );
}

const DAY_KEYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((d) => `webSales.command.day${d}` as AppKey);

/** When customers write: weekday × hour, last 7 days. */
export function Heatmap({ grid, todayIndex, currentHour }: { grid: number[][]; todayIndex: number; currentHour: number }) {
  const { t } = useT();
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const max = Math.max(1, ...grid.flat());
  const cell = 14;
  const gap = 2;
  const left = 30;
  const W = left + 24 * (cell + gap);
  const H = 7 * (cell + gap) + 14;
  let peak = { d: 0, h: 0, v: 0 };
  grid.forEach((row, d) => row.forEach((v, h) => { if (v > peak.v) peak = { d, h, v }; }));
  const sel = hover ?? (peak.v > 0 ? peak : null);

  return (
    <div>
      <svg className="cc-svg" viewBox={`0 0 ${W} ${H}`} width="100%" onMouseLeave={() => setHover(null)} role="img" aria-label={t('webSales.command.heatmapAria')}>
        {grid.map((row, d) => (
          <g key={d}>
            <text x={0} y={d * (cell + gap) + cell - 3} fontSize={8} fill={d === todayIndex ? hud.gold : hud.textFaint}>
              {t(DAY_KEYS[d])}
            </text>
            {row.map((v, h) => (
              <rect
                key={h}
                className="cc-heat-cell"
                x={left + h * (cell + gap)}
                y={d * (cell + gap)}
                width={cell}
                height={cell}
                rx={2}
                fill={v === 0 ? hud.grid : hud.cyan}
                fillOpacity={v === 0 ? 1 : 0.15 + 0.85 * (v / max)}
                stroke={d === todayIndex && h === currentHour ? hud.gold : 'none'}
                onMouseEnter={() => setHover({ d, h })}
              />
            ))}
          </g>
        ))}
        {[0, 6, 12, 18, 23].map((h) => (
          <text key={h} x={left + h * (cell + gap) + cell / 2} y={H - 2} fontSize={8} textAnchor="middle" fill={hud.textFaint}>
            {String(h).padStart(2, '0')}
          </text>
        ))}
      </svg>
      <div className="cc-panel-hint" style={{ marginTop: 6 }}>
        {sel
          ? `${hover ? '' : `${t('webSales.command.peak')} · `}${t(DAY_KEYS[sel.d])} ${String(sel.h).padStart(2, '0')}:00 → ${t('webSales.command.nMsgs', { n: grid[sel.d][sel.h] })}`
          : t('webSales.command.noTraffic7d')}
      </div>
    </div>
  );
}
