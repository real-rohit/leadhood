'use client';

import { Stack, Table, Text, Title } from '@mantine/core';
import { useT, type AppT } from '@/i18n/app';
import type { Electrical, Plumbing, RoomPoints, SanitaryKey, TapKey, WireRun } from '../lib';
import type { Fmt } from './BuilderTab';

type Props = { elec: Electrical; plumb: Plumbing; multi: boolean; fmt: Fmt };

const PT = ['light', 'fan', 'exhaust', 's6', 's16', 'ac', 'tv', 'data', 'boards'] as const;
const SAN: SanitaryKey[] = ['wc', 'basin', 'shower', 'sink', 'geyser'];
const TAPS: TapKey[] = ['basinTap', 'healthFaucet', 'showerMixer', 'bibTap', 'sinkTap', 'angleValve', 'floorTrap'];

const wireName = (t: AppT, w: WireRun) => (w.sqmm == null ? t('webVastu.bt.w_data') : t(`webVastu.bt.w_${w.key}` as never, { mm: w.sqmm }));
const roomName = (r: { name: string; storeyName: string }, multi: boolean) => (multi ? `${r.name} (${r.storeyName})` : r.name);

/** Label / value rows of the electrical summary (shared by the panel and the CSV). */
function elecSummary(t: AppT, e: Electrical, fmt: Fmt): [string, string][] {
  const m = t('webVastu.bt.u_m');
  return [
    [t('webVastu.bt.e_conduit'), `${fmt(e.conduitM)} ${m} · ${t('webVastu.bt.e_pipes', { n: e.conduitPipes })}`],
    [t('webVastu.bt.e_circuits'), `${e.circuits.light} / ${e.circuits.socket} / ${e.circuits.power}`],
    [t('webVastu.bt.e_mcb'), fmt(e.mcb)],
    [t('webVastu.bt.e_rccb'), fmt(e.rccb)],
    [t('webVastu.bt.e_db'), t('webVastu.bt.e_dbWays', { n: e.dbWays })],
    [t('webVastu.bt.e_earth'), fmt(e.earthPits)],
    [t('webVastu.bt.e_fixtures'), `${e.fixtures.light} / ${e.fixtures.fan} / ${e.fixtures.exhaust}`],
    [t('webVastu.bt.e_load'), `${fmt(e.connectedKw, 1)} kW / ${fmt(e.demandKw, 1)} kW`],
  ];
}

/** Label / value rows of pipes and of the water tanks (shared by the panel and the CSV). */
function pipeRows(t: AppT, p: Plumbing, fmt: Fmt): [string, string][] {
  const m = t('webVastu.bt.u_m');
  return [
    [t('webVastu.bt.p_cpvcAll'), `${fmt(p.cpvcM)} ${m}`],
    [t('webVastu.bt.p_soilAll'), `${fmt(p.soilM)} ${m}`],
    [t('webVastu.bt.p_wasteAll'), `${fmt(p.wasteM)} ${m}`],
    [t('webVastu.bt.p_drain'), `${fmt(p.drainM)} ${m}`],
    [t('webVastu.bt.p_cpvcFit'), fmt(p.cpvcFittings)],
    [t('webVastu.bt.p_pvcFit'), fmt(p.pvcFittings)],
    [t('webVastu.bt.p_chambers'), fmt(p.chambers)],
  ];
}
function waterRows(t: AppT, p: Plumbing, fmt: Fmt): [string, string][] {
  const l = t('webVastu.bt.u_litre');
  return [
    [t('webVastu.bt.people'), fmt(p.people)],
    [t('webVastu.bt.ohTank'), `${fmt(p.ohTankL)} ${l}`],
    [t('webVastu.bt.sump'), `${fmt(p.sumpL)} ${l}`],
    [t('webVastu.bt.disposal'), p.disposal === 'septic' ? t('webVastu.bt.disp_septic', { m3: fmt(p.septicM3, 2) }) : t('webVastu.bt.disp_sewer')],
  ];
}
const sanRows = (t: AppT, p: Plumbing): [string, number][] => [
  ...SAN.map(k => [t(`webVastu.bt.s_${k}` as never), p.sanitary[k]] as [string, number]),
  ...TAPS.map(k => [t(`webVastu.bt.tap_${k}` as never), p.taps[k]] as [string, number]),
].filter(r => r[1] > 0);

/** CSV rows of the electrical and plumbing take-off. */
export function elecPlumbCsv(t: AppT, e: Electrical, p: Plumbing, multi: boolean, fmt: Fmt): (string | number)[][] {
  return [
    [t('webVastu.bt.elecTitle')],
    [t('webVastu.bt.room'), ...PT.map(k => t(`webVastu.bt.pt_${k}` as never))],
    ...e.rooms.map(r => [roomName(r, multi), ...PT.map(k => r[k])]),
    [t('webVastu.bt.total'), ...PT.map(k => e.totals[k])],
    [],
    [t('webVastu.bt.wiringTitle')],
    [t('webVastu.bt.item'), `${t('webVastu.bt.qty')} (${t('webVastu.bt.u_m')})`, t('webVastu.bt.coils')],
    ...e.wires.map(w => [wireName(t, w), w.m, w.coils]),
    [],
    [t('webVastu.bt.elecSumTitle')],
    ...elecSummary(t, e, fmt),
    [],
    [t('webVastu.bt.plumbTitle')],
    [t('webVastu.bt.room'), t('webVastu.bt.item'), t('webVastu.bt.p_cpvc'), t('webVastu.bt.p_soil'), t('webVastu.bt.p_waste')],
    ...p.rooms.map(r => [roomName(r, multi), t(`webVastu.bt.wk_${r.kind}` as never), r.cpvcM, r.soilM, r.wasteM]),
    [],
    [t('webVastu.bt.pipesTitle')],
    ...pipeRows(t, p, fmt),
    [],
    [t('webVastu.bt.sanitaryTitle')],
    ...sanRows(t, p),
    [],
    [t('webVastu.bt.waterTitle')],
    ...waterRows(t, p, fmt),
  ];
}

/** Two-column label / value table. */
function KV({ rows }: { rows: [string, string | number][] }) {
  return (
    <Table withTableBorder striped className="vastu-builder-table" fz="sm">
      <Table.Tbody>
        {rows.map(([k, v]) => <Table.Tr key={k}><Table.Td className="vastu-builder-wrap">{k}</Table.Td><Table.Td ta="right">{v}</Table.Td></Table.Tr>)}
      </Table.Tbody>
    </Table>
  );
}

/** Electrical points per room, wires in coils, DB / MCB / RCCB, plumbing per wet room, sanitary ware and water tanks. */
export function ElecPlumbPanel({ elec, plumb, multi, fmt }: Props) {
  const { t } = useT();
  const m = t('webVastu.bt.u_m');
  const cell = (r: RoomPoints | Electrical['totals'], k: (typeof PT)[number]) => (r[k] ? r[k] : '·');
  return (
    <Stack gap="lg">
      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.elecTitle')}</Title>
        <Table.ScrollContainer minWidth={720}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.room')}</Table.Th>
                {PT.map(k => <Table.Th key={k} ta="right">{t(`webVastu.bt.pt_${k}` as never)}</Table.Th>)}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {elec.rooms.filter(r => PT.some(k => r[k])).map((r, i) => (
                <Table.Tr key={`${r.roomId ?? 'o'}${i}`}>
                  <Table.Td className="vastu-builder-wrap">{roomName(r, multi)}</Table.Td>
                  {PT.map(k => <Table.Td key={k} ta="right">{cell(r, k)}</Table.Td>)}
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.total')}</Table.Th>
                {PT.map(k => <Table.Th key={k} ta="right">{elec.totals[k]}</Table.Th>)}
              </Table.Tr>
            </Table.Tfoot>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.wiringTitle')}</Title>
        <Table withTableBorder striped className="vastu-builder-table" fz="sm">
          <Table.Thead>
            <Table.Tr><Table.Th>{t('webVastu.bt.item')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.qty')}</Table.Th><Table.Th ta="right">{t('webVastu.bt.coils')}</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {elec.wires.map(w => (
              <Table.Tr key={w.key}><Table.Td className="vastu-builder-wrap">{wireName(t, w)}</Table.Td><Table.Td ta="right">{fmt(w.m)} {m}</Table.Td><Table.Td ta="right">{w.coils}</Table.Td></Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.coilsHint')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.elecSumTitle')}</Title>
        <KV rows={elecSummary(t, elec, fmt)} />
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.elecNote')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.plumbTitle')}</Title>
        <Table.ScrollContainer minWidth={560}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.room')}</Table.Th>
                <Table.Th>{t('webVastu.bt.item')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.p_cpvc')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.p_soil')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.p_waste')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {plumb.rooms.map((r, i) => (
                <Table.Tr key={`${r.roomId ?? 'w'}${i}`}>
                  <Table.Td className="vastu-builder-wrap">{roomName(r, multi)}</Table.Td>
                  <Table.Td>{t(`webVastu.bt.wk_${r.kind}` as never)}</Table.Td>
                  <Table.Td ta="right">{fmt(r.cpvcM, 1)}</Table.Td>
                  <Table.Td ta="right">{r.soilM ? fmt(r.soilM, 1) : '—'}</Table.Td>
                  <Table.Td ta="right">{fmt(r.wasteM, 1)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.pipesTitle')}</Title>
        <KV rows={pipeRows(t, plumb, fmt)} />
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.sanitaryTitle')}</Title>
        <KV rows={sanRows(t, plumb)} />
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.plumbNote')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.waterTitle')}</Title>
        <KV rows={waterRows(t, plumb, fmt)} />
      </section>
    </Stack>
  );
}
