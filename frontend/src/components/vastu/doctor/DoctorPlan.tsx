'use client';

import { useMemo, type ChangeEvent } from 'react';
import { Badge, Group, Switch, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import {
  Z16, floorBox, mandalaOnPlan, planSizeM,
  type DevtaNature, type Fx, type PlanPoint, type Results, type VastuState,
} from '../lib';
import { SEV_COLOR } from './DoctorReport';

export interface DoctorLayers {
  zones: boolean;
  mandala: boolean;
  devtas: boolean;
  marma: boolean;
  markers: boolean;
}

/** A spot drawn on the plan: a problem, a remedy or a place to move something to. */
export interface DoctorMarker {
  id: string;
  at: PlanPoint;
  label: string;
  kind: 'problem' | 'remedy' | 'target';
  severity?: keyof typeof SEV_COLOR;
  active?: boolean;
}

const VW = 1000;
const FILL: Record<Fx | 'none', string> = {
  good: 'var(--mantine-color-green-1)', ok: 'var(--mantine-color-yellow-1)', bad: 'var(--mantine-color-red-1)', none: 'var(--mantine-color-gray-1)',
};
const EDGE: Record<Fx | 'none', string> = {
  good: 'var(--mantine-color-green-7)', ok: 'var(--mantine-color-yellow-8)', bad: 'var(--mantine-color-red-7)', none: 'var(--mantine-color-gray-6)',
};
const NATURE_FILL: Record<DevtaNature, string> = {
  auspicious: 'var(--mantine-color-teal-3)', neutral: 'var(--mantine-color-yellow-3)', inauspicious: 'var(--mantine-color-red-3)',
};
const NATURE_BADGE: Record<DevtaNature, string> = { auspicious: 'teal', neutral: 'yellow', inauspicious: 'red' };
const MARK_COLOR = { problem: 'var(--mantine-color-red-6)', remedy: 'var(--mantine-color-violet-6)', target: 'var(--mantine-color-green-6)' } as const;

type Props = {
  state: VastuState;
  results: Results | null;
  planSrc: string | null;
  layers: DoctorLayers;
  onLayers: (l: DoctorLayers) => void;
  markers: DoctorMarker[];
  onMarker?: (id: string) => void;
};

/**
 * Read-only plan for the doctor: rooms coloured by verdict, the 16 zones, the 81-pada Vastu Purusha Mandala with
 * devta names and marma points over the built area, and markers for the problem / remedy that is picked.
 */
export function DoctorPlan({ state: s, results: r, planSrc, layers, onLayers, markers, onMarker }: Props) {
  const { t } = useT();
  const { Wm, Dm } = planSizeM(s);
  const VH = Wm && Dm ? VW * Dm / Wm : VW;
  const mandala = useMemo(() => mandalaOnPlan(s), [s]);
  if (!Wm || !Dm) return <div className="vastu-plan-empty"><Text c="dimmed">{t('webVastu.doc.planEmpty')}</Text></div>;

  const X = (fx: number) => fx * VW, Y = (fy: number) => fy * VH;
  const cx = VW / 2, cy = VH / 2, fs = Math.max(14, Math.min(24, VW / 36));
  const floor = s.generated && s.floorsData ? s.floorsData[s.curFloor || 0] ?? null : null;
  const B = floorBox(s);
  const verdict = new Map((r?.rooms ?? []).map(rm => [rm.id, rm]));
  const screenAngle = (b: number) => b + (+s.decl || 0) - s.rot;
  const toEdge = (deg: number, pad: number) => {
    const a = deg * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
    const k = Math.min(Math.abs(dx) > 1e-6 ? (VW / 2 + pad) / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? (VH / 2 + pad) / Math.abs(dy) : Infinity);
    return { x: cx + k * dx, y: cy + k * dy };
  };
  const cellW = X(B.w) / 9, cellH = Y(B.h) / 9, dfs = Math.max(8, Math.min(15, Math.min(cellW, cellH) / 5.5));
  const pad = 90;
  const toggle = (k: keyof DoctorLayers) => (e: ChangeEvent<HTMLInputElement>) => onLayers({ ...layers, [k]: e.currentTarget.checked });
  const pts = (ps: PlanPoint[]) => ps.map(p => `${X(p.fx)},${Y(p.fy)}`).join(' ');

  return (
    <div className="vastu-plan">
      <Group className="vastu-plan-bar vs-doc-layers" gap="md" wrap="nowrap">
        <Switch size="xs" checked={layers.zones} onChange={toggle('zones')} label={t('webVastu.doc.layerZones')} />
        <Switch size="xs" checked={layers.mandala} onChange={toggle('mandala')} label={t('webVastu.doc.layerMandala')} />
        <Switch size="xs" checked={layers.devtas} onChange={toggle('devtas')} label={t('webVastu.doc.layerDevtas')} />
        <Switch size="xs" checked={layers.marma} onChange={toggle('marma')} label={t('webVastu.doc.layerMarma')} />
        <Switch size="xs" checked={layers.markers} onChange={toggle('markers')} label={t('webVastu.doc.layerMarkers')} />
      </Group>

      <svg className="vastu-plan-svg" viewBox={`${-pad} ${-pad} ${VW + pad * 2} ${VH + pad * 2}`} preserveAspectRatio="xMidYMid meet">
        <rect x={0} y={0} width={VW} height={VH} fill="var(--color-bg-card)" stroke="var(--mantine-color-gray-5)" strokeDasharray="10 6" strokeWidth={2} />
        {planSrc && !floor && (
          <svg x={0} y={0} width={VW} height={VH} preserveAspectRatio="none" opacity={0.4} pointerEvents="none"
            viewBox={`${s.crop.x * (s.img?.w ?? 1)} ${s.crop.y * (s.img?.h ?? 1)} ${s.crop.w * (s.img?.w ?? 1)} ${s.crop.h * (s.img?.h ?? 1)}`}>
            <image href={planSrc} width={s.img?.w ?? 1} height={s.img?.h ?? 1} />
          </svg>
        )}

        {/* rooms: designed rectangles, AI room boxes, or plain markers */}
        {floor ? floor.rects.map((rc, i) => {
          const v = floor.rooms[i] ? verdict.get(floor.rooms[i].id) : undefined, fx = v?.fx ?? 'none';
          return (
            <g key={`r${i}`}>
              <rect x={X(rc.x)} y={Y(rc.y)} width={X(rc.w)} height={Y(rc.h)} fill={FILL[fx]} stroke="var(--mantine-color-dark-6)" strokeWidth={3} />
              <text x={X(rc.x + rc.w / 2)} y={Y(rc.y + rc.h / 2)} textAnchor="middle" dominantBaseline="central" fontSize={fs * 0.8} fontWeight={700} className="vastu-plan-lbl">{rc.name}</text>
            </g>
          );
        }) : (r?.rooms ?? []).map(rm => {
          const box = s.rooms.find(x => x.id === rm.id)?.box, fx = rm.fx ?? 'none';
          return (
            <g key={rm.id}>
              {box && <rect x={X(box.x)} y={Y(box.y)} width={X(box.w)} height={Y(box.h)} fill={FILL[fx]} fillOpacity={0.6} stroke="var(--mantine-color-dark-6)" strokeWidth={2} />}
              <circle cx={X(rm.pos.fx)} cy={Y(rm.pos.fy)} r={12} fill={EDGE[fx]} stroke="var(--mantine-color-white)" strokeWidth={3} />
              <text x={X(rm.pos.fx)} y={Y(rm.pos.fy) + 30} textAnchor="middle" fontSize={fs * 0.75} fontWeight={700} className="vastu-plan-lbl">{rm.label}</text>
            </g>
          );
        })}
        <rect x={X(B.x)} y={Y(B.y)} width={X(B.w)} height={Y(B.h)} fill="none" stroke="var(--mantine-color-dark-9)" strokeWidth={floor ? 6 : 0} />
        <rect x={X(B.x + B.w / 3)} y={Y(B.y + B.h / 3)} width={X(B.w / 3)} height={Y(B.h / 3)} fill="none" stroke="var(--mantine-color-orange-7)" strokeDasharray="8 6" strokeWidth={2} />

        {/* Vastu Purusha Mandala */}
        {layers.mandala && (
          <g pointerEvents="none">
            {mandala.devtas.map(d => (
              <polygon key={d.id} points={pts(d.outline)} fill={NATURE_FILL[d.nature]} fillOpacity={d.ring === 'brahma' ? 0.18 : 0.3}
                stroke="var(--mantine-color-gray-7)" strokeWidth={d.ring === 'outer' ? 1 : 1.5} />
            ))}
            {layers.devtas && mandala.devtas.map(d => (
              <text key={`n${d.id}`} x={X(d.label.fx)} y={Y(d.label.fy)} textAnchor="middle" dominantBaseline="central"
                fontSize={d.ring === 'brahma' ? dfs * 2 : dfs} fontWeight={d.ring === 'outer' ? 500 : 700} className="vastu-doctor-devta">
                {d.name}
                <title>{`${d.name}${d.pada ? ` (${d.pada})` : ''} · ${t(`webVastu.doc.nat_${d.nature}` as never)} — ${d.meaning}`}</title>
              </text>
            ))}
          </g>
        )}
        {layers.marma && (
          <g>
            {mandala.lines.map(l => (
              <line key={l.id} x1={X(l.a.fx)} y1={Y(l.a.fy)} x2={X(l.b.fx)} y2={Y(l.b.fy)} stroke="var(--mantine-color-orange-6)" strokeWidth={1.5} strokeDasharray="6 5" pointerEvents="none" />
            ))}
            {mandala.marma.map(m => (
              <g key={m.id}>
                <circle cx={X(m.at.fx)} cy={Y(m.at.fy)} r={10} fill="var(--mantine-color-red-6)" stroke="var(--mantine-color-white)" strokeWidth={3} />
                <title>{t('webVastu.doc.marmaHint')}</title>
              </g>
            ))}
          </g>
        )}

        {/* 16 zones from the plan centre */}
        {layers.zones && (
          <g pointerEvents="none">
            {Z16.map((z, i) => {
              const edge = toEdge(screenAngle(i * 22.5 + 11.25), 0), lbl = toEdge(screenAngle(i * 22.5), 36);
              return (
                <g key={z}>
                  <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke="var(--mantine-color-blue-5)" strokeWidth={1.5} strokeDasharray="4 6" />
                  <text x={lbl.x} y={lbl.y} textAnchor="middle" dominantBaseline="central" fontSize={fs * 0.85} fontWeight={700}
                    fill={z === 'N' ? 'var(--mantine-color-red-7)' : 'var(--mantine-color-blue-8)'}>{z}</text>
                </g>
              );
            })}
          </g>
        )}

        {s.door && (
          <g>
            <circle cx={X(s.door.fx)} cy={Y(s.door.fy)} r={15} fill="var(--mantine-color-orange-6)" stroke="var(--mantine-color-white)" strokeWidth={4} />
            <text x={X(s.door.fx)} y={Y(s.door.fy) + 36} textAnchor="middle" fontSize={fs * 0.7} fontWeight={700} fill="var(--mantine-color-orange-8)">{t('webVastu.doc.mainDoor')}</text>
          </g>
        )}

        {/* problem / remedy / target markers */}
        {layers.markers && markers.map(m => (
          <g key={m.id} transform={`translate(${X(m.at.fx)} ${Y(m.at.fy)})`} className={onMarker ? 'vastu-doctor-marker' : undefined} onClick={onMarker ? () => onMarker(m.id) : undefined}>
            <circle r={m.active ? 30 : 20} fill={m.kind === 'problem' && m.severity ? `var(--mantine-color-${SEV_COLOR[m.severity]}-5)` : MARK_COLOR[m.kind]} fillOpacity={0.3}
              stroke={m.kind === 'problem' && m.severity ? `var(--mantine-color-${SEV_COLOR[m.severity]}-7)` : MARK_COLOR[m.kind]} strokeWidth={m.active ? 5 : 3}
              className={m.active ? 'vastu-pulse' : undefined} />
            <text y={-(m.active ? 40 : 30)} textAnchor="middle" fontSize={fs * 0.75} fontWeight={800} className="vastu-doctor-mark-lbl">{m.label}</text>
          </g>
        ))}

        <g transform={`translate(${VW + 40} ${-40}) rotate(${screenAngle(0)})`} pointerEvents="none">
          <path d="M0 -30 L-12 12 L0 4 L12 12 Z" fill="var(--mantine-color-red-7)" />
          <text y={-38} textAnchor="middle" fontSize={fs * 0.8} fontWeight={800}>N</text>
        </g>
      </svg>
      {layers.mandala && (
        <Group className="vastu-plan-hint" gap={6} wrap="wrap">
          <Text size="xs" c="dimmed">{t('webVastu.doc.mandalaNote', { side: t(`webVastu.doc.side_${mandala.northSide}` as never), off: Math.round(mandala.offset) })}</Text>
          {(['auspicious', 'neutral', 'inauspicious'] as DevtaNature[]).map(n => (
            <Badge key={n} size="xs" variant="light" color={NATURE_BADGE[n]}>{t(`webVastu.doc.nat_${n}` as never)}</Badge>
          ))}
        </Group>
      )}
    </div>
  );
}
