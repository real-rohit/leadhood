'use client';

import { Button, Group, NumberInput, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { IconFileSpreadsheet } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { FURNITURE, fileStem, fmtFtIn, toCsv, type AreaStatement, type Boq, type BoqOptions, type CostLine, type Rates } from '../lib';
import type { Fmt } from './BuilderTab';
import { downloadText } from './download';
import { QuoteButton } from './QuoteButton';
import { LocalRates } from './LocalRates';

type Props = {
  area: AreaStatement;
  bq: Boq;
  lines: CostLine[];
  total: number;
  perSqft: number;
  opt: BoqOptions;
  onOpt: (o: BoqOptions) => void;
  rates: Rates;
  onRates: (r: Rates) => void;
  fmt: Fmt;
  projectName: string;
  /** Catalog product id per stone name, for the quote. */
  stoneIds: Record<string, string>;
  /** More sections for the CSV (electrical, plumbing, interiors, project plan). */
  extraCsv?: (string | number)[][];
  /** Plot centre, for local market rates. */
  center?: { lat: number; lng: number } | null;
};

const num = (v: string | number) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** BOQ from the 3D model, flooring per stone, door / window schedule and the cost estimate with editable rates. */
export function BoqPanel({ area, bq, lines, total, perSqft, opt, onOpt, rates, onRates, fmt, projectName, stoneIds, extraCsv = [], center }: Props) {
  const { t } = useT();
  const u = (unit: string) => t(`webVastu.bt.u_${unit}` as never);
  const kind = (k: string) => t(`webVastu.bt.kind_${k}` as never);
  const lineName = (l: CostLine) =>
    l.key === 'stone' ? t('webVastu.bt.c_stone', { name: l.stone ?? '' })
    : l.key === 'furniture' ? t('webVastu.bt.c_furniture', { name: FURNITURE[l.item as keyof typeof FURNITURE]?.label ?? l.item ?? '' })
    : t(`webVastu.bt.c_${l.key}` as never);
  const setRate = (l: CostLine, v: number) =>
    onRates(
      l.key === 'stone' ? { ...rates, stone: { ...rates.stone, [l.stone ?? '']: v } }
      : l.key === 'furniture' ? { ...rates, furniture: { ...rates.furniture, [l.item ?? '']: v } }
      : ({ ...rates, [l.key]: v } as Rates),
    );
  const stoneName = (s: string) => s || t('webVastu.bt.openNoStone');

  /** Quantity rows: label, quantity text. */
  const qty: [string, string][] = [
    [t('webVastu.bt.q_wall'), `${fmt(bq.wallM3, 2)} ${u('m3')}`],
    ...(bq.parapetM3 ? [[t('webVastu.bt.q_parapet'), `${fmt(bq.parapetM3, 2)} ${u('m3')}`] as [string, string]] : []),
    [t('webVastu.bt.q_bricks'), `${fmt(bq.bricks)} ${u('nos')}`],
    [t('webVastu.bt.q_mortar'), `${fmt(bq.mortarCement, 1)} ${u('bag')} / ${fmt(bq.mortarSand, 2)} ${u('m3')}`],
    [t('webVastu.bt.q_plasterInt'), `${fmt(bq.plasterIntSqft)} ${u('sqft')}`],
    [t('webVastu.bt.q_plasterExt'), `${fmt(bq.plasterExtSqft)} ${u('sqft')}`],
    [t('webVastu.bt.q_plasterMix'), `${fmt(bq.plasterCement, 1)} ${u('bag')} / ${fmt(bq.plasterSand, 2)} ${u('m3')}`],
    [t('webVastu.bt.q_paintInt'), `${fmt(bq.paintIntSqft)} ${u('sqft')}`],
    [t('webVastu.bt.q_paintExt'), `${fmt(bq.paintExtSqft)} ${u('sqft')}`],
    ...bq.slabs.map(s => [t('webVastu.bt.q_slab', { name: s.name }), `${fmt(s.areaSqft)} ${u('sqft')} · ${fmt(s.m3, 2)} ${u('m3')}`] as [string, string]),
    [t('webVastu.bt.q_concrete'), `${fmt(bq.concreteCement, 1)} ${u('bag')} / ${fmt(bq.concreteSand, 2)} ${u('m3')} / ${fmt(bq.concreteAgg, 2)} ${u('m3')}`],
    [t('webVastu.bt.q_steel'), `${fmt(bq.steelKg)} ${u('kg')}`],
    [t('webVastu.bt.q_skirting'), `${fmt(bq.skirtingRft)} ${u('rft')}`],
  ];

  const exportCsv = () => {
    const rows: (string | number)[][] = [
      [projectName], [t('webVastu.bt.note')], [],
      [t('webVastu.bt.areaTitle')],
      [t('webVastu.bt.plotArea'), area.plotSqft, t('webVastu.bt.sqft')],
      [t('webVastu.bt.builtUp'), area.totalBuiltUp, t('webVastu.bt.sqft')],
      [t('webVastu.bt.carpet'), area.totalCarpet, t('webVastu.bt.sqft')],
      [t('webVastu.bt.coverage'), area.coveragePct, '%'],
      [t('webVastu.bt.far'), area.far],
      [],
      [t('webVastu.bt.floor'), t('webVastu.bt.room'), t('webVastu.bt.size'), t('webVastu.bt.carpetSize'), `${t('webVastu.bt.carpet')} (${t('webVastu.bt.sqft')})`],
      ...area.storeys.flatMap(st => st.rooms.filter(r => !r.outside).map(r => [st.name, r.name, `${fmtFtIn(r.w)} x ${fmtFtIn(r.d)}`, `${fmtFtIn(r.carpetW)} x ${fmtFtIn(r.carpetD)}`, r.carpetSqft])),
      [],
      [t('webVastu.bt.boqTitle')],
      [t('webVastu.bt.item'), t('webVastu.bt.qty')],
      ...qty,
      [],
      [t('webVastu.bt.flooringTitle')],
      [t('webVastu.bt.stone'), `${t('webVastu.bt.area')} (${t('webVastu.bt.sqft')})`, `${t('webVastu.bt.order')} (${t('webVastu.bt.sqft')})`, t('webVastu.bt.rooms')],
      ...bq.flooring.map(f => [stoneName(f.stone), f.sqft, f.stone ? f.orderSqft : '', f.rooms.join('; ')]),
      [],
      [t('webVastu.bt.openingsTitle')],
      [t('webVastu.bt.item'), t('webVastu.bt.size'), t('webVastu.bt.count')],
      ...bq.openings.map(o => [kind(o.kind), `${fmtFtIn(o.w)} x ${fmtFtIn(o.h)}`, o.count]),
      [],
      [t('webVastu.bt.costTitle')],
      [t('webVastu.bt.item'), t('webVastu.bt.qty'), t('webVastu.bt.unit'), t('webVastu.bt.rate'), t('webVastu.bt.amount')],
      ...lines.map(l => [lineName(l), l.qty, u(l.unit), l.rate, l.amount]),
      [t('webVastu.bt.total'), '', '', '', total],
      [t('webVastu.bt.perSqft'), '', '', '', perSqft],
      ...extraCsv,
    ];
    downloadText(`${fileStem(projectName)}-boq.csv`, toCsv(rows), 'text/csv;charset=utf-8');
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" className="vastu-builder-noprint vastu-bt-toolbar">
        <SimpleGrid cols={2} spacing="xs">
          <NumberInput size="xs" label={t('webVastu.bt.optSteel')} min={0} step={0.25} decimalScale={2} value={opt.steelKgPerSqft} onChange={v => onOpt({ ...opt, steelKgPerSqft: num(v) })} />
          <NumberInput size="xs" label={t('webVastu.bt.optWastage')} min={0} max={30} decimalScale={1} value={opt.wastagePct} onChange={v => onOpt({ ...opt, wastagePct: num(v) })} />
        </SimpleGrid>
        <Group gap="xs">
          <LocalRates center={center} rates={rates} onRates={onRates} fmt={fmt} />
          <QuoteButton flooring={bq.flooring} rates={rates} stoneIds={stoneIds} projectName={projectName} />
          <Button size="xs" variant="light" leftSection={<IconFileSpreadsheet size={14} />} onClick={exportCsv}>{t('webVastu.bt.csv')}</Button>
        </Group>
      </Group>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.boqTitle')}</Title>
        <Table withTableBorder striped className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr><Table.Th>{t('webVastu.bt.item')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.qty')}</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {qty.map(([label, v]) => (
              <Table.Tr key={label}><Table.Td className="vastu-builder-wrap">{label}</Table.Td><Table.Td ta="right">{v}</Table.Td></Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.flooringTitle')}</Title>
        <Table.ScrollContainer minWidth={480}>
          <Table withTableBorder className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.stone')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.area')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.order')}</Table.Th>
                <Table.Th>{t('webVastu.bt.rooms')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {bq.flooring.map(f => (
                <Table.Tr key={f.stone || '-'}>
                  <Table.Td fw={600} className="vastu-builder-wrap">{stoneName(f.stone)}</Table.Td>
                  <Table.Td ta="right">{fmt(f.sqft)} {u('sqft')}</Table.Td>
                  <Table.Td ta="right">{f.stone ? `${fmt(f.orderSqft)} ${u('sqft')}` : '—'}</Table.Td>
                  <Table.Td className="vastu-builder-wrap"><Text size="xs">{f.rooms.join(', ')}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.openingsTitle')}</Title>
        <Table withTableBorder className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr><Table.Th>{t('webVastu.bt.item')}</Table.Th><Table.Th>{t('webVastu.bt.size')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.count')}</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {bq.openings.map(o => (
              <Table.Tr key={`${o.kind}${o.w}${o.h}`}><Table.Td>{kind(o.kind)}</Table.Td><Table.Td>{fmtFtIn(o.w)} × {fmtFtIn(o.h)}</Table.Td><Table.Td ta="right">{o.count}</Table.Td></Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.costTitle')}</Title>
        <Table.ScrollContainer minWidth={560}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.item')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.qty')}</Table.Th>
                <Table.Th>{t('webVastu.bt.unit')}</Table.Th>
                <Table.Th>{t('webVastu.bt.rate')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.amount')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {lines.map(l => (
                <Table.Tr key={`${l.key}${l.stone ?? ''}${l.item ?? ''}`}>
                  <Table.Td className="vastu-builder-wrap">{lineName(l)}</Table.Td>
                  <Table.Td ta="right">{fmt(l.qty, l.unit === 'm3' ? 2 : 0)}</Table.Td>
                  <Table.Td>{u(l.unit)}</Table.Td>
                  <Table.Td>
                    <NumberInput size="xs" w={110} min={0} hideControls thousandSeparator="," prefix="₹" value={l.rate} onChange={v => setRate(l, num(v))} aria-label={`${t('webVastu.bt.rate')} ${lineName(l)}`} />
                  </Table.Td>
                  <Table.Td ta="right">₹{fmt(l.amount)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr>
                <Table.Th colSpan={4}>{t('webVastu.bt.total')}</Table.Th>
                <Table.Th ta="right">₹{fmt(total)}</Table.Th>
              </Table.Tr>
              <Table.Tr>
                <Table.Td colSpan={4}>{t('webVastu.bt.perSqft')} ({fmt(area.totalBuiltUp)} {u('sqft')})</Table.Td>
                <Table.Td ta="right">₹{fmt(perSqft)}</Table.Td>
              </Table.Tr>
            </Table.Tfoot>
          </Table>
        </Table.ScrollContainer>
      </section>
    </Stack>
  );
}
