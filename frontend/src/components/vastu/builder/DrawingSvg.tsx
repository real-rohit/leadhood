'use client';

import { Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { fmtFtIn, type DrawKind, type Drawing } from '../lib';

const FILL: Record<DrawKind, string> = {
  wall: 'var(--mantine-color-gray-0)',
  slab: 'var(--mantine-color-gray-5)',
  door: 'var(--mantine-color-orange-2)',
  window: 'var(--mantine-color-blue-1)',
  parapet: 'var(--mantine-color-gray-2)',
  roof: 'var(--mantine-color-red-3)',
  ground: 'var(--mantine-color-yellow-1)',
  cut: 'var(--mantine-color-dark-5)',
};
const INK = 'var(--mantine-color-dark-7)';

/** Front elevation or section (lib/builder-tools.ts Drawing) as SVG: y up in feet, level marks on the right. */
export function DrawingSvg({ drawing: d, title, kind }: { drawing: Drawing; title: string; kind: 'elevation' | 'section' }) {
  const { t } = useT();
  const w = d.u1 - d.u0, fs = Math.max(0.7, Math.min(1.3, Math.max(w, d.top) / 45));
  const x0 = d.u0 - 6, x1 = d.u1 + 6 + fs * 11, yTop = -(d.top + 3), yBot = 4 + fs * 2;
  const level = (name: string) => (name === 'roof' ? t('webVastu.bt.lvl_roof') : name === 'parapet' ? t('webVastu.bt.lvl_parapet') : name);
  const sw = fs * 0.05;
  return (
    <section className="vastu-builder-section">
      <Title order={5} mt="lg" mb="xs">{title}</Title>
      <svg className="vastu-builder-svg" viewBox={`${x0} ${yTop} ${x1 - x0} ${yBot - yTop}`}>
        {d.rects.map((r, i) => (
          <rect key={i} x={r.u} y={-(r.y + r.h)} width={r.w} height={r.h} fill={FILL[r.kind]} stroke={r.kind === 'ground' ? 'none' : INK} strokeWidth={r.kind === 'cut' ? 0 : sw} />
        ))}
        {d.polys.map((p, i) => (
          <polygon key={`p${i}`} points={p.pts.map(([u, y]) => `${u},${-y}`).join(' ')} fill={FILL[p.kind]} stroke={INK} strokeWidth={sw} />
        ))}
        <line x1={x0} y1={0} x2={d.u1 + 6} y2={0} stroke={INK} strokeWidth={sw * 2} />
        {d.labels.map((l, i) => (
          <text key={`l${i}`} x={l.u} y={-l.y} fontSize={fs * 0.8} textAnchor="middle" fill="var(--mantine-color-gray-7)">{l.text}</text>
        ))}
        {/* Levels */}
        {d.levels.map((l, i) => (
          <g key={`v${i}`}>
            <line x1={d.u0 - 2} y1={-l.y} x2={d.u1 + 3} y2={-l.y} stroke="var(--mantine-color-blue-6)" strokeWidth={sw} strokeDasharray={`${fs * 0.5} ${fs * 0.3}`} />
            <path d={`M${d.u1 + 3} ${-l.y}l${fs * 0.4} ${-fs * 0.6}h${-fs * 0.8}z`} fill="var(--mantine-color-blue-6)" />
            <text x={d.u1 + 4} y={-l.y} fontSize={fs * 0.75} dominantBaseline="central" fill="var(--mantine-color-blue-8)">{level(l.label)} +{fmtFtIn(l.y)}</text>
          </g>
        ))}
        {/* Overall width */}
        <g stroke="var(--mantine-color-red-7)" strokeWidth={sw}>
          <line x1={d.u0} y1={2} x2={d.u1} y2={2} />
          <line x1={d.u0} y1={1.4} x2={d.u0} y2={2.6} />
          <line x1={d.u1} y1={1.4} x2={d.u1} y2={2.6} />
        </g>
        <text x={(d.u0 + d.u1) / 2} y={2 + fs * 1.1} fontSize={fs * 0.8} textAnchor="middle" fill="var(--mantine-color-red-7)">{fmtFtIn(w)}</text>
        {kind === 'section' && (
          <>
            <text x={d.u0} y={2 + fs * 1.1} fontSize={fs * 0.75} fill="var(--mantine-color-gray-7)">{t('webVastu.bt.secFront')}</text>
            <text x={d.u1} y={2 + fs * 1.1} fontSize={fs * 0.75} textAnchor="end" fill="var(--mantine-color-gray-7)">{t('webVastu.bt.secBack')}</text>
          </>
        )}
      </svg>
    </section>
  );
}
