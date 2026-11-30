'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { animate } from 'motion/react';
import { Area, AreaChart, ResponsiveContainer } from 'recharts';
import { motionSeconds, useFirstEntrance, useMotionOk } from './motion';
import classes from './widgets.module.css';

/** A big number that counts up from its last value (no animation when motion is off). */
export function CountUp({ value: raw, format }: { value: number | null | undefined; format?: (n: number) => string }) {
  // A missing or broken number shows 0, never "NaN" / "undefined".
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  const ok = useMotionOk();
  const [shown, setShown] = useState(ok ? 0 : value);
  const from = useRef(ok ? 0 : value);
  useEffect(() => {
    if (!ok) {
      setShown(value);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, {
      duration: motionSeconds('spatialSlow') * 1.6,
      ease: [0.05, 0.7, 0.1, 1],
      onUpdate: (v) => setShown(v),
    });
    from.current = value;
    return () => controls.stop();
  }, [value, ok]);
  const n = Number.isInteger(value) ? Math.round(shown) : Math.round(shown * 10) / 10;
  return <span className={classes.num}>{format ? format(n) : n.toLocaleString()}</span>;
}

/** Loading: the widget's own rhythm (a numeral block over a couple of label lines). */
export function Skeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className={classes.skeleton} aria-hidden data-testid="widget-skeleton">
      <div className={classes.skelBig} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={classes.skelLine} style={{ width: `${86 - i * 20}%` }} />
      ))}
    </div>
  );
}

/** Nothing to show: a big friendly icon and one short line. */
export function Empty({ icon, text, tone }: { icon: ReactNode; text: string; tone?: 'neutral' }) {
  return (
    <div className={classes.empty}>
      <div
        className={classes.emptyIcon}
        style={tone === 'neutral' ? { background: 'var(--color-bg-subtle)', color: 'var(--color-text-secondary)' } : undefined}
      >
        {icon}
      </div>
      <div className={classes.emptyText}>{text}</div>
    </div>
  );
}

/** A soft area sparkline (recharts). `color` is a CSS variable, e.g. `var(--color-series-1)`. */
export function Sparkline({ data, color, id: key = 'spark' }: { data: number[]; color: string; id?: string }) {
  const enter = useFirstEntrance(`spark:${key}`);
  const rows = data.map((v, i) => ({ i, v }));
  const id = `spark-${color.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <div className={classes.spark}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.45} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="v"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            fill={`url(#${id})`}
            dot={false}
            activeDot={false}
            isAnimationActive={enter}
            animationDuration={Math.round(motionSeconds('spatialSlow') * 1000)}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Progress ring (0–100). Colour follows the score: red under 40, amber under 80, green above. */
export function Ring({ pct, size, children, tone }: { pct: number; size: number; children?: ReactNode; tone?: string }) {
  const ok = useMotionOk();
  const stroke = Math.max(7, Math.round(size / 10));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct));
  const color = tone ?? (p >= 80 ? 'var(--color-status-success-fg)' : p >= 40 ? 'var(--color-status-warning-fg)' : 'var(--color-status-danger-fg)');
  const [drawn, setDrawn] = useState(ok ? 0 : p);
  useEffect(() => {
    if (!ok) return setDrawn(p);
    const id = requestAnimationFrame(() => setDrawn(p));
    return () => cancelAnimationFrame(id);
  }, [p, ok]);
  return (
    <div className={classes.ring} style={{ '--ring': `${size}px` } as CSSProperties}>
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${Math.round(p)}%`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="color-mix(in srgb, var(--color-border-default) 60%, transparent)" strokeWidth={stroke} />
        <circle
          className={classes.ringArc}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - drawn / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className={classes.ringCenter}>{children}</div>
    </div>
  );
}
