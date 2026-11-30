'use client';

import { useState } from 'react';
import { Alert, Button, Group, NumberInput, SegmentedControl, Stack, Table, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconFileSpreadsheet } from '@tabler/icons-react';
import { useT, type AppT } from '@/i18n/app';
import { FT, fileStem, fmtFtIn, toCsv, type Bars, type BoqOptions, type House3D, type Structure, type Ties } from '../lib';
import type { Fmt } from './BuilderTab';
import { downloadText } from './download';

type Props = {
  model: House3D;
  frame: Structure;
  /** Built-up area (sq ft) and the BOQ's steel thumb rule, for the cross-check. */
  builtUpSqft: number;
  thumbKg: number;
  opt: BoqOptions;
  onOpt: (o: BoqOptions) => void;
  fmt: Fmt;
  projectName: string;
};

const INK = 'var(--mantine-color-dark-7)';
const GRID = 'var(--mantine-color-gray-5)';
const BEAM = 'var(--mantine-color-blue-6)';
const PLINTH = 'var(--mantine-color-teal-7)';
const FOOT = 'var(--mantine-color-orange-7)';
const DIM = 'var(--mantine-color-red-7)';
const WARN = 'var(--mantine-color-red-6)';

const bars = (t: AppT, b: Bars) => t('webVastu.bt.st_bars', { n: b.n, dia: b.dia });
const spacing = (t: AppT, s: Ties) => t('webVastu.bt.st_spacing', { dia: s.dia, s: s.spacing });
const metres = (t: AppT, fmt: Fmt, v: number) => `${fmt(v, 2)} ${t('webVastu.bt.u_m')}`;

/** Element rows (label, concrete m³, steel kg) shared by the panel and the CSV. */
function elementRows(t: AppT, s: Structure): [string, number | null, number][] {
  const T = s.totals;
  return [
    [t('webVastu.bt.st_el_footings'), T.footingsM3, T.steel.footings],
    [t('webVastu.bt.st_el_columns'), T.columnsM3, T.steel.columns],
    [t('webVastu.bt.st_el_plinth'), T.plinthM3, T.steel.plinth],
    [t('webVastu.bt.st_el_beams'), T.beamsM3, T.steel.beams],
    [t('webVastu.bt.st_el_slabs'), null, T.steel.slabs],
  ];
}

/** CSV rows of the structure: schedules and the element summary. */
export function structureCsv(t: AppT, s: Structure, fmt: Fmt): (string | number)[][] {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return [
    [t('webVastu.bt.st_cols')],
    [t('webVastu.bt.st_type'), `${t('webVastu.bt.st_size')} (mm)`, t('webVastu.bt.st_count'), t('webVastu.bt.st_storeys'), t('webVastu.bt.st_main'), t('webVastu.bt.st_ties'), `${t('webVastu.bt.st_concrete')} (m³)`, `${t('webVastu.bt.st_steel')} (kg)`, t('webVastu.bt.st_where')],
    ...s.columnTypes.map(c => [c.type, `${c.b} x ${c.d}`, c.count, c.storeys, bars(t, c.bars), spacing(t, c.ties), r2(c.concreteM3), Math.round(c.steelKg), s.columns.filter(x => x.type === c.type).map(x => x.name).join(' ')]),
    [],
    [t('webVastu.bt.st_beams')],
    [t('webVastu.bt.st_type'), t('webVastu.bt.st_level'), `${t('webVastu.bt.st_size')} (mm)`, t('webVastu.bt.st_count'), `${t('webVastu.bt.st_length')} (m)`, `${t('webVastu.bt.st_span')} (m)`, t('webVastu.bt.st_top'), t('webVastu.bt.st_bottom'), t('webVastu.bt.st_stirrups'), `${t('webVastu.bt.st_concrete')} (m³)`, `${t('webVastu.bt.st_steel')} (kg)`],
    ...s.beamTypes.map(b => [b.type, b.plinth ? t('webVastu.bt.st_plinth') : t('webVastu.bt.st_floor'), `${b.b} x ${b.D}`, b.count, r2(b.totalM), r2(b.maxSpan), bars(t, b.top), bars(t, b.bottom), spacing(t, b.stirrups), r2(b.concreteM3), Math.round(b.steelKg)]),
    [],
    [t('webVastu.bt.st_foots')],
    [t('webVastu.bt.st_type'), `${t('webVastu.bt.st_size')} (m x m x mm)`, t('webVastu.bt.st_count'), `${t('webVastu.bt.st_load')} (kN)`, t('webVastu.bt.st_mesh'), `${t('webVastu.bt.st_concrete')} (m³)`, `${t('webVastu.bt.st_pcc')} (m³)`, `${t('webVastu.bt.st_excav')} (m³)`, `${t('webVastu.bt.st_steel')} (kg)`],
    ...s.footingTypes.map(f => [f.type, `${fmt(f.L, 2)} x ${fmt(f.L, 2)} x ${f.D}`, f.count, Math.round(f.loadKn), spacing(t, f.mesh), r2(f.concreteM3), r2(f.pccM3), r2(f.excavationM3), Math.round(f.steelKg)]),
    [],
    [t('webVastu.bt.st_sum')],
    [t('webVastu.bt.item'), `${t('webVastu.bt.st_concrete')} (m³)`, `${t('webVastu.bt.st_steel')} (kg)`],
    ...elementRows(t, s).map(([l, c, k]) => [l, c == null ? '' : r2(c), Math.round(k)]),
    [t('webVastu.bt.st_elTotal'), r2(s.totals.frameM3), Math.round(s.totals.steel.total)],
  ];
}

/**
 * Structure tab: the RCC frame from lib/structure.ts — a structural plan per level (grid, columns, beams,
 * footings), column / beam / footing schedules with bar details, concrete and steel by element against the
 * BOQ thumb rule, and checks (Brahmasthan columns, long room spans, overlapping footings). SBC is saved in the BOQ options.
 */
export function StructurePanel({ model, frame: s, builtUpSqft, thumbKg, opt, onOpt, fmt, projectName }: Props) {
  const { t } = useT();
  const u = (unit: string) => t(`webVastu.bt.u_${unit}` as never);
  const [view, setView] = useState('f');
  const level = view === 'f' ? -1 : Math.min(+view, model.storeys.length - 1);
  const wallsOf = model.storeys[Math.max(0, level)]?.walls ?? [];
  const P = (x: number, z: number) => ({ x: (x + model.W / 2) / FT, y: (z + model.D / 2) / FT });
  const mm = (v: number) => v / 1000 / FT;

  // Extent: every storey outline plus the footings.
  const fL = new Map(s.footingTypes.map(f => [f.type, f.L]));
  const xs: number[] = [], zs: number[] = [];
  for (const st of model.storeys) { xs.push(st.box.x - st.box.w / 2, st.box.x + st.box.w / 2); zs.push(st.box.z - st.box.d / 2, st.box.z + st.box.d / 2); }
  for (const c of s.columns) { const h = (fL.get(c.footing) ?? 0) / 2; xs.push(c.x - h, c.x + h); zs.push(c.z - h, c.z + h); }
  const lo = P(Math.min(...xs), Math.min(...zs)), hi = P(Math.max(...xs), Math.max(...zs));
  const span = Math.max(hi.x - lo.x, hi.y - lo.y), fs = Math.max(0.6, Math.min(1.3, span / 40)), bub = fs * 1.1;
  const gx0 = lo.x - 2.5 - 2 * bub, gy0 = lo.y - 2.5 - 2 * bub, pad = 2;
  const vb = `${gx0 - pad} ${gy0 - pad} ${hi.x + 2 - gx0 + 2 * pad} ${hi.y + 2 - gy0 + 2 * pad}`;

  const cols = s.columns.filter(c => level < 0 || c.top >= level);
  const beams = s.beams.filter(b => b.level === level);

  const T = s.totals, perSqft = (kg: number) => (builtUpSqft > 0 ? kg / builtUpSqft : 0);
  const warns: string[] = [];
  const brahma = s.columns.filter(c => c.brahma).map(c => c.name);
  if (brahma.length) warns.push(t('webVastu.bt.st_wBrahma', { names: brahma.join(', ') }));
  for (const r of s.rooms) {
    const room = model.storeys.length > 1 ? `${r.name} (${model.storeys[r.storey]?.name ?? ''})` : r.name;
    if (r.status === 'beam') warns.push(t('webVastu.bt.st_wBeam', { room, span: fmtFtIn(r.short / FT), max: fmtFtIn(s.opt.maxSpanM / FT) }));
    else if (r.status === 'thick') warns.push(t('webVastu.bt.st_wThick', { room, span: fmtFtIn(r.short / FT), mm: r.slabMm }));
  }
  for (const [a, b] of s.overlaps) warns.push(t('webVastu.bt.st_wOverlap', { a, b }));
  for (const c of s.columns) for (const si of c.inRoom) warns.push(t('webVastu.bt.st_wInRoom', { name: c.name, storey: model.storeys[si]?.name ?? '' }));
  const up = s.columns.filter(c => c.upsized).map(c => c.name);
  if (up.length) warns.push(t('webVastu.bt.st_wUpsized', { names: up.join(', ') }));

  const exportCsv = () => downloadText(`${fileStem(projectName)}-structure.csv`, toCsv(structureCsv(t, s, fmt)), 'text/csv;charset=utf-8');

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" className="vastu-builder-noprint vastu-bt-toolbar">
        <NumberInput size="xs" w={240} label={t('webVastu.bt.st_sbc')} description={t('webVastu.bt.st_sbcHelp')} min={50} max={600} step={10}
          value={opt.sbcKnM2} onChange={v => onOpt({ ...opt, sbcKnM2: typeof v === 'number' && v > 0 ? v : s.opt.sbcKnM2 })} />
        <Button size="xs" variant="light" leftSection={<IconFileSpreadsheet size={14} />} onClick={exportCsv}>{t('webVastu.bt.st_csv')}</Button>
      </Group>
      <Text size="sm" c="dimmed">{t('webVastu.bt.st_note')}</Text>

      <section className="vastu-builder-section">
        <Group justify="space-between" mb="xs" wrap="wrap">
          <Title order={5}>{t('webVastu.bt.st_title')}</Title>
          <SegmentedControl size="xs" className="vastu-builder-noprint" value={view} onChange={setView}
            data={[{ value: 'f', label: t('webVastu.bt.st_foundation') }, ...model.storeys.map(st => ({ value: String(st.index), label: t('webVastu.bt.st_roofOf', { name: st.name }) }))]} />
        </Group>
        <svg className="vastu-builder-svg" viewBox={vb}>
          {/* Walls of this level, faint */}
          {wallsOf.map((w, i) => { const a = P(w.x1, w.z1), b = P(w.x2, w.z2); return <line key={`w${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--mantine-color-gray-3)" strokeWidth={w.thick / FT} strokeLinecap="square" />; })}

          {/* Grid lines, bubbles, spacing */}
          {s.grid.x.map((g, i) => {
            const x = P(g.at, 0).x, next = s.grid.x[i + 1];
            return (
              <g key={`gx${g.label}`}>
                <line x1={x} y1={gy0 + 2 * bub} x2={x} y2={hi.y + 1.5} stroke={GRID} strokeWidth={0.05} strokeDasharray="1 0.4 0.2 0.4" />
                <circle cx={x} cy={gy0 + bub} r={bub} fill="var(--mantine-color-white)" stroke={INK} strokeWidth={0.06} />
                <text x={x} y={gy0 + bub} fontSize={fs} fontWeight={700} textAnchor="middle" dominantBaseline="central" fill={INK}>{g.label}</text>
                {next && (
                  <text x={(x + P(next.at, 0).x) / 2} y={gy0 + 2 * bub + fs * 0.9} fontSize={fs * 0.7} textAnchor="middle" fill={DIM}>{fmtFtIn((next.at - g.at) / FT)}</text>
                )}
              </g>
            );
          })}
          {s.grid.z.map((g, i) => {
            const y = P(0, g.at).y, next = s.grid.z[i + 1];
            return (
              <g key={`gz${g.label}`}>
                <line x1={gx0 + 2 * bub} y1={y} x2={hi.x + 1.5} y2={y} stroke={GRID} strokeWidth={0.05} strokeDasharray="1 0.4 0.2 0.4" />
                <circle cx={gx0 + bub} cy={y} r={bub} fill="var(--mantine-color-white)" stroke={INK} strokeWidth={0.06} />
                <text x={gx0 + bub} y={y} fontSize={fs} fontWeight={700} textAnchor="middle" dominantBaseline="central" fill={INK}>{g.label}</text>
                {next && (() => {
                  const my = (y + P(0, next.at).y) / 2, mx = gx0 + 2 * bub + fs * 0.9;
                  return <text x={mx} y={my} fontSize={fs * 0.7} textAnchor="middle" fill={DIM} transform={`rotate(-90 ${mx} ${my})`}>{fmtFtIn((next.at - g.at) / FT)}</text>;
                })()}
              </g>
            );
          })}

          {/* Footings (dashed), on the foundation view */}
          {level < 0 && cols.map(c => {
            const L = (fL.get(c.footing) ?? 0) / FT, p = P(c.x, c.z);
            return (
              <g key={`f${c.name}`}>
                <rect x={p.x - L / 2} y={p.y - L / 2} width={L} height={L} fill="none" stroke={FOOT} strokeWidth={0.07} strokeDasharray="0.45 0.3" />
                <text x={p.x + L / 2 - 0.15} y={p.y + L / 2 - 0.2} fontSize={fs * 0.6} textAnchor="end" fill={FOOT}>{c.footing}</text>
              </g>
            );
          })}

          {/* Beams */}
          {beams.map((b, i) => {
            const a = P(b.x1, b.z1), c = P(b.x2, b.z2), mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2, vert = Math.abs(c.x - a.x) < Math.abs(c.y - a.y);
            return (
              <g key={`b${i}`}>
                <line x1={a.x} y1={a.y} x2={c.x} y2={c.y} stroke={level < 0 ? PLINTH : BEAM} strokeWidth={mm(b.b) * 0.6} strokeOpacity={0.55} />
                {b.span >= 1.5 && (
                  <text x={mx + (vert ? fs * 0.5 : 0)} y={my - (vert ? 0 : fs * 0.45)} fontSize={fs * 0.6} textAnchor={vert ? 'start' : 'middle'} dominantBaseline={vert ? 'central' : 'auto'} fill={level < 0 ? PLINTH : BEAM}>
                    {b.type}
                  </text>
                )}
              </g>
            );
          })}

          {/* Columns */}
          {cols.map(c => {
            const p = P(c.x, c.z), w = mm(c.alongX ? c.d : c.b), h = mm(c.alongX ? c.b : c.d);
            return (
              <g key={`c${c.name}`}>
                <rect x={p.x - w / 2} y={p.y - h / 2} width={w} height={h} fill={c.brahma ? WARN : INK} />
                <text x={p.x + w / 2 + 0.15} y={p.y - h / 2 - 0.15} fontSize={fs * 0.62} fontWeight={700} fill={c.brahma ? WARN : INK}>{c.type}</text>
              </g>
            );
          })}
        </svg>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.st_legend')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.st_checks')}</Title>
        {warns.length ? (
          <Stack gap={6}>
            {warns.map(w => <Alert key={w} color="orange" variant="light" p="xs" icon={<IconAlertTriangle size={16} />}><Text size="sm">{w}</Text></Alert>)}
          </Stack>
        ) : <Text size="sm">{t('webVastu.bt.st_allOk')}</Text>}
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.st_cols')}</Title>
        <Table.ScrollContainer minWidth={720}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.st_type')}</Table.Th><Table.Th>{t('webVastu.bt.st_size')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_count')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_storeys')}</Table.Th><Table.Th>{t('webVastu.bt.st_main')}</Table.Th><Table.Th>{t('webVastu.bt.st_ties')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_concrete')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_steel')}</Table.Th><Table.Th>{t('webVastu.bt.st_where')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {s.columnTypes.map(c => (
                <Table.Tr key={c.type}>
                  <Table.Td fw={700}>{c.type}</Table.Td><Table.Td>{c.b} × {c.d} mm</Table.Td><Table.Td ta="right">{c.count}</Table.Td><Table.Td ta="right">{c.storeys}</Table.Td>
                  <Table.Td>{bars(t, c.bars)}</Table.Td><Table.Td>{spacing(t, c.ties)}</Table.Td>
                  <Table.Td ta="right">{fmt(c.concreteM3, 2)} {u('m3')}</Table.Td><Table.Td ta="right">{fmt(c.steelKg)} {u('kg')}</Table.Td>
                  <Table.Td className="vastu-builder-wrap">{s.columns.filter(x => x.type === c.type).map(x => x.name).join(', ')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.st_beams')}</Title>
        <Table.ScrollContainer minWidth={820}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.st_type')}</Table.Th><Table.Th>{t('webVastu.bt.st_level')}</Table.Th><Table.Th>{t('webVastu.bt.st_size')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_count')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_length')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_span')}</Table.Th>
                <Table.Th>{t('webVastu.bt.st_top')}</Table.Th><Table.Th>{t('webVastu.bt.st_bottom')}</Table.Th><Table.Th>{t('webVastu.bt.st_stirrups')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_concrete')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_steel')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {s.beamTypes.map(b => (
                <Table.Tr key={b.type}>
                  <Table.Td fw={700}>{b.type}</Table.Td><Table.Td>{b.plinth ? t('webVastu.bt.st_plinth') : t('webVastu.bt.st_floor')}</Table.Td><Table.Td>{b.b} × {b.D} mm</Table.Td>
                  <Table.Td ta="right">{b.count}</Table.Td><Table.Td ta="right">{metres(t, fmt, b.totalM)}</Table.Td><Table.Td ta="right">{metres(t, fmt, b.maxSpan)}</Table.Td>
                  <Table.Td>{bars(t, b.top)}</Table.Td><Table.Td>{bars(t, b.bottom)}</Table.Td><Table.Td>{spacing(t, b.stirrups)}</Table.Td>
                  <Table.Td ta="right">{fmt(b.concreteM3, 2)} {u('m3')}</Table.Td><Table.Td ta="right">{fmt(b.steelKg)} {u('kg')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.st_foots')}</Title>
        <Table.ScrollContainer minWidth={760}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.st_type')}</Table.Th><Table.Th>{t('webVastu.bt.st_size')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_count')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_load')}</Table.Th><Table.Th>{t('webVastu.bt.st_mesh')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_concrete')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.st_pcc')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_excav')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_steel')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {s.footingTypes.map(f => (
                <Table.Tr key={f.type}>
                  <Table.Td fw={700}>{f.type}</Table.Td><Table.Td>{fmt(f.L, 2)} × {fmt(f.L, 2)} m × {f.D} mm</Table.Td><Table.Td ta="right">{f.count}</Table.Td>
                  <Table.Td ta="right">{fmt(f.loadKn)} kN</Table.Td><Table.Td>{spacing(t, f.mesh)}</Table.Td><Table.Td ta="right">{fmt(f.concreteM3, 2)} {u('m3')}</Table.Td>
                  <Table.Td ta="right">{fmt(f.pccM3, 2)} {u('m3')}</Table.Td><Table.Td ta="right">{fmt(f.excavationM3, 1)} {u('m3')}</Table.Td><Table.Td ta="right">{fmt(f.steelKg)} {u('kg')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.st_sum')}</Title>
        <Table withTableBorder striped className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr><Table.Th>{t('webVastu.bt.item')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_concrete')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.st_steel')}</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {elementRows(t, s).map(([label, c, kg]) => (
              <Table.Tr key={label}><Table.Td>{label}</Table.Td><Table.Td ta="right">{c == null ? '—' : `${fmt(c, 2)} ${u('m3')}`}</Table.Td><Table.Td ta="right">{fmt(kg)} {u('kg')}</Table.Td></Table.Tr>
            ))}
          </Table.Tbody>
          <Table.Tfoot>
            <Table.Tr>
              <Table.Th>{t('webVastu.bt.st_elTotal')}</Table.Th><Table.Th ta="right">{fmt(T.frameM3, 2)} {u('m3')}</Table.Th>
              <Table.Th ta="right">{fmt(T.steel.total)} {u('kg')} · {t('webVastu.bt.st_perSqft', { n: fmt(perSqft(T.steel.total), 2) })}</Table.Th>
            </Table.Tr>
            <Table.Tr>
              <Table.Th>{t('webVastu.bt.st_thumb', { rate: fmt(opt.steelKgPerSqft, 2) })}</Table.Th><Table.Th />
              <Table.Th ta="right">{fmt(thumbKg)} {u('kg')}</Table.Th>
            </Table.Tr>
          </Table.Tfoot>
        </Table>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.st_steelNote')}</Text>
      </section>
    </Stack>
  );
}
