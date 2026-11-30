'use client';

import { useMemo, useRef, useState, type MouseEvent } from 'react';
import { Button, Group, SegmentedControl, Text, Title } from '@mantine/core';
import { IconDownload, IconRuler2 } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  FT, dxfFileName, floorDxf, fmtFtIn, plotFrontSide, snapPoint, snapTargets, wallRuns,
  type AreaStatement, type House3D, type Wall3D,
} from '../lib';
import { downloadText } from './download';

type Pt = { x: number; y: number };

const INK = 'var(--mantine-color-dark-7)';
const DIM = 'var(--mantine-color-red-7)';
const PAD = 8;
/** Ruler snaps to a room corner within this many feet. */
const SNAP_FT = 0.75;

/** One dimension line with end ticks and its length written along it (feet, drawing units). */
function DimLine({ a, b, label, size, side = -1 }: { a: Pt; b: Pt; label: string; size: number; side?: 1 | -1 }) {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, tk = size * 0.4;
  const mx = (a.x + b.x) / 2 + nx * size * 0.6 * side, my = (a.y + b.y) / 2 + ny * size * 0.6 * side;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI, up = ang > 90 || ang < -90 ? ang + 180 : ang;
  return (
    <g stroke={DIM} strokeWidth={size * 0.06} fill="none">
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      {[a, b].map((p, i) => <line key={i} x1={p.x - (dx / L + nx) * tk / 1.4} y1={p.y - (dy / L + ny) * tk / 1.4} x2={p.x + (dx / L + nx) * tk / 1.4} y2={p.y + (dy / L + ny) * tk / 1.4} />)}
      <text x={mx} y={my} fill={DIM} stroke="none" fontSize={size} textAnchor="middle" dominantBaseline="central" transform={`rotate(${up} ${mx} ${my})`}>{label}</text>
    </g>
  );
}

/**
 * A storey's plan in feet with room names and inside sizes, a dimension line along every room, overall and
 * setback dimensions, a click-click ruler (snaps to room corners), and DXF download.
 */
export function PlanDrawing({ model, area, projectName }: { model: House3D; area: AreaStatement; projectName: string }) {
  const { t } = useT();
  const [pick, setPick] = useState(0);
  const [ruler, setRuler] = useState(false);
  const [pts, setPts] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const si = Math.min(pick, model.storeys.length - 1);
  const st = model.storeys[si];
  const rooms = area.storeys[si]?.rooms ?? [];
  const Wf = model.W / FT, Df = model.D / FT;
  const P = (x: number, z: number): Pt => ({ x: (x + model.W / 2) / FT, y: (z + model.D / 2) / FT });
  const targets = useMemo(() => snapTargets(model, st), [model, st]);
  const fs = Math.max(0.7, Math.min(1.4, Math.max(Wf, Df) / 55));

  const toFt = (e: MouseEvent<SVGSVGElement>): Pt | null => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return snapPoint({ x: p.x, y: p.y }, targets, SNAP_FT);
  };
  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    if (!ruler) return;
    const p = toFt(e);
    if (p) setPts(cur => (cur.length >= 2 ? [p] : [...cur, p]));
  };
  const onMove = (e: MouseEvent<SVGSVGElement>) => { if (ruler && pts.length === 1) setHover(toFt(e)); };
  const end = pts.length === 2 ? pts[1] : pts.length === 1 ? hover : null;

  const b = st.box, b0 = P(b.x - b.w / 2, b.z - b.d / 2), b1 = P(b.x + b.w / 2, b.z + b.d / 2);
  const cx = (b0.x + b1.x) / 2, cy = (b0.y + b1.y) / 2;
  const front = plotFrontSide(model);
  const road = front === 'bottom' ? { x: Wf / 2, y: Df + 5.5, r: 0 } : front === 'top' ? { x: Wf / 2, y: -5.5, r: 0 } : front === 'left' ? { x: -5.5, y: Df / 2, r: -90 } : { x: Wf + 5.5, y: Df / 2, r: 90 };

  const wall = (w: Wall3D, i: number) => {
    const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1) || 1, ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L;
    const at = (s: number) => P(w.x1 + ux * s, w.z1 + uz * s);
    return (
      <g key={i}>
        {wallRuns(w).map(([s0, s1], k) => { const p = at(s0), q = at(s1); return <line key={k} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={INK} strokeWidth={w.thick / FT} strokeLinecap="square" />; })}
        {w.openings.map((o, k) => {
          const a = at(o.at - o.width / 2), c = at(o.at + o.width / 2), wf = o.width / FT;
          if (o.kind === 'window') return <line key={`o${k}`} x1={a.x} y1={a.y} x2={c.x} y2={c.y} stroke="var(--mantine-color-blue-6)" strokeWidth={0.12} />;
          // Door leaf (open at 90°) and its swing arc.
          const lx = a.x - uz * wf, ly = a.y + ux * wf, sweep = (lx - a.x) * (c.y - a.y) - (ly - a.y) * (c.x - a.x) > 0 ? 1 : 0;
          const col = o.kind === 'main' ? 'var(--mantine-color-orange-7)' : 'var(--mantine-color-gray-7)';
          return <path key={`o${k}`} d={`M${a.x} ${a.y}L${lx} ${ly}A${wf} ${wf} 0 0 ${sweep} ${c.x} ${c.y}`} fill="none" stroke={col} strokeWidth={0.08} />;
        })}
      </g>
    );
  };

  return (
    <section className="vastu-builder-section">
      <Group justify="space-between" mb="xs" wrap="wrap">
        <Title order={5}>{t('webVastu.bt.planTitle')}</Title>
        <Group gap="xs" className="vastu-builder-noprint">
          {model.storeys.length > 1 && (
            <SegmentedControl size="xs" value={String(si)} onChange={v => { setPick(+v); setPts([]); }}
              data={model.storeys.map(s => ({ value: String(s.index), label: s.name }))} />
          )}
          <Button size="xs" variant={ruler ? 'filled' : 'default'} leftSection={<IconRuler2 size={14} />} onClick={() => { setRuler(r => !r); setPts([]); setHover(null); }}>
            {t('webVastu.bt.ruler')}
          </Button>
          {pts.length > 0 && <Button size="xs" variant="subtle" onClick={() => setPts([])}>{t('webVastu.bt.rulerClear')}</Button>}
          <Button size="xs" variant="light" leftSection={<IconDownload size={14} />}
            onClick={() => downloadText(dxfFileName(projectName, si), floorDxf(model, si, { plot: 'PLOT', title: `${projectName} - ${st.name}` }), 'application/dxf')}>
            {t('webVastu.bt.dxf')}
          </Button>
        </Group>
      </Group>
      {ruler && <Text size="xs" c="dimmed" mb={4} className="vastu-builder-noprint">{t('webVastu.bt.rulerHelp')}</Text>}
      <svg
        ref={svgRef}
        className={`vastu-builder-svg${ruler ? ' is-ruler' : ''}`}
        viewBox={`${-PAD} ${-PAD} ${Wf + 2 * PAD} ${Df + 2 * PAD}`}
        onClick={onClick}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* Plot, its size, the road */}
        <rect x={0} y={0} width={Wf} height={Df} fill="none" stroke="var(--mantine-color-gray-5)" strokeWidth={0.1} strokeDasharray="0.6 0.4" />
        <DimLine a={{ x: 0, y: -3 }} b={{ x: Wf, y: -3 }} label={fmtFtIn(Wf)} size={fs} />
        <DimLine a={{ x: -3, y: Df }} b={{ x: -3, y: 0 }} label={fmtFtIn(Df)} size={fs} />
        <text x={road.x} y={road.y} fontSize={fs} fontWeight={700} textAnchor="middle" dominantBaseline="central" fill="var(--mantine-color-gray-6)" transform={`rotate(${road.r} ${road.x} ${road.y})`}>{t('webVastu.bt.road')}</text>

        {/* Rooms */}
        {st.slabs.map((sl, i) => {
          const p = P(sl.x - sl.w / 2, sl.z - sl.d / 2), w = sl.w / FT, d = sl.d / FT, r = rooms[i];
          const lf = Math.max(0.45, Math.min(fs, Math.min(w, d) / 6));
          const cw = r?.outside ? w : r?.carpetW ?? w, cd = r?.outside ? d : r?.carpetD ?? d;
          return (
            <g key={i}>
              <rect x={p.x} y={p.y} width={w} height={d} fill={sl.outside ? 'var(--mantine-color-gray-1)' : sl.type === 'open' ? 'var(--mantine-color-orange-0)' : 'var(--mantine-color-white)'} stroke={sl.outside ? 'var(--mantine-color-gray-4)' : 'none'} strokeWidth={0.06} strokeDasharray={sl.outside ? '0.5 0.3' : undefined} />
              <text x={p.x + w / 2} y={p.y + d / 2 - lf * 0.2} fontSize={lf} fontWeight={700} textAnchor="middle" fill={INK}>{sl.name}</text>
              <text x={p.x + w / 2} y={p.y + d / 2 + lf * 1.0} fontSize={lf * 0.8} textAnchor="middle" fill="var(--mantine-color-gray-7)">{fmtFtIn(cw)} × {fmtFtIn(cd)}</text>
              {!sl.outside && w >= 6 && d >= 6 && (
                <>
                  <DimLine a={{ x: p.x + (w - cw) / 2, y: p.y + 1.1 }} b={{ x: p.x + (w + cw) / 2, y: p.y + 1.1 }} label={fmtFtIn(cw)} size={lf * 0.7} side={1} />
                  <DimLine a={{ x: p.x + 1.1, y: p.y + (d + cd) / 2 }} b={{ x: p.x + 1.1, y: p.y + (d - cd) / 2 }} label={fmtFtIn(cd)} size={lf * 0.7} side={1} />
                </>
              )}
            </g>
          );
        })}
        {st.walls.map(wall)}

        {/* Built area overall + setbacks */}
        <DimLine a={{ x: b0.x, y: b0.y - 1.4 }} b={{ x: b1.x, y: b0.y - 1.4 }} label={fmtFtIn(b1.x - b0.x)} size={fs * 0.85} />
        <DimLine a={{ x: b0.x - 1.4, y: b1.y }} b={{ x: b0.x - 1.4, y: b0.y }} label={fmtFtIn(b1.y - b0.y)} size={fs * 0.85} />
        {b0.y > 0.2 && <DimLine a={{ x: cx, y: 0 }} b={{ x: cx, y: b0.y }} label={fmtFtIn(b0.y)} size={fs * 0.75} side={1} />}
        {Df - b1.y > 0.2 && <DimLine a={{ x: cx, y: b1.y }} b={{ x: cx, y: Df }} label={fmtFtIn(Df - b1.y)} size={fs * 0.75} side={1} />}
        {b0.x > 0.2 && <DimLine a={{ x: 0, y: cy }} b={{ x: b0.x, y: cy }} label={fmtFtIn(b0.x)} size={fs * 0.75} />}
        {Wf - b1.x > 0.2 && <DimLine a={{ x: b1.x, y: cy }} b={{ x: Wf, y: cy }} label={fmtFtIn(Wf - b1.x)} size={fs * 0.75} />}

        {/* Ruler */}
        {pts[0] && <circle cx={pts[0].x} cy={pts[0].y} r={0.3} fill="var(--mantine-color-violet-6)" />}
        {pts[0] && end && (
          <g pointerEvents="none">
            <line x1={pts[0].x} y1={pts[0].y} x2={end.x} y2={end.y} stroke="var(--mantine-color-violet-6)" strokeWidth={0.12} strokeDasharray={pts.length === 2 ? undefined : '0.4 0.3'} />
            <circle cx={end.x} cy={end.y} r={0.3} fill="var(--mantine-color-violet-6)" />
            <rect x={(pts[0].x + end.x) / 2 - fs * 2.6} y={(pts[0].y + end.y) / 2 - fs * 1.9} width={fs * 5.2} height={fs * 1.4} rx={fs * 0.3} fill="var(--mantine-color-violet-6)" />
            <text x={(pts[0].x + end.x) / 2} y={(pts[0].y + end.y) / 2 - fs * 1.2} fontSize={fs * 0.9} fontWeight={700} textAnchor="middle" dominantBaseline="central" fill="var(--mantine-color-white)">
              {fmtFtIn(Math.hypot(end.x - pts[0].x, end.y - pts[0].y))}
            </text>
          </g>
        )}
      </svg>
    </section>
  );
}
