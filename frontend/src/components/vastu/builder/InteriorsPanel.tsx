'use client';

import { Badge, Button, Group, Select, Stack, Table, Text, Title } from '@mantine/core';
import { useT, type AppT } from '@/i18n/app';
import { CEILING_KINDS, FURNITURE_RATES, type CeilingChoice as RoomCeiling, type CeilingKind, type CeilingPlan, type FurnitureLine, type Rates, type RoomDesignQty } from '../lib';
import type { Fmt } from './BuilderTab';

/** Saved ceiling choices (HouseDesign.ceiling). */
export type CeilingChoice = Record<string, RoomCeiling>;

type Props = {
  ceiling: CeilingPlan;
  furniture: FurnitureLine[];
  /** Room Design quantities (walls, borders, bathroom, kitchen). */
  rooms?: RoomDesignQty;
  rates: Rates;
  multi: boolean;
  fmt: Fmt;
  /** Saved choices; with `onCeiling` absent the selects are read-only. */
  saved: CeilingChoice | undefined;
  onCeiling?: (c: CeilingChoice) => void;
};

const KINDS: CeilingKind[] = CEILING_KINDS;

/** Room Design quantity → its cost key / rate and unit. */
const RD_LINES: { q: keyof RoomDesignQty; key: keyof Rates; unit: 'sqft' | 'rft' | 'nos' }[] = [
  { q: 'wallStone', key: 'wallStone', unit: 'sqft' }, { q: 'wallpaper', key: 'wallpaper', unit: 'sqft' }, { q: 'wallWood', key: 'wallWood', unit: 'sqft' },
  { q: 'wallFluted', key: 'wallFluted', unit: 'sqft' }, { q: 'dado', key: 'dado', unit: 'sqft' }, { q: 'featureLed', key: 'featureLed', unit: 'rft' },
  { q: 'borderRft', key: 'floorBorder', unit: 'rft' }, { q: 'bathTile', key: 'bathTile', unit: 'sqft' }, { q: 'vanity', key: 'vanity', unit: 'nos' },
  { q: 'wcWall', key: 'wcWall', unit: 'nos' }, { q: 'glass', key: 'glassPartition', unit: 'sqft' }, { q: 'tub', key: 'tub', unit: 'nos' },
  { q: 'niche', key: 'niche', unit: 'nos' }, { q: 'mirrorCab', key: 'mirrorCab', unit: 'nos' }, { q: 'kitBase', key: 'kitBase', unit: 'rft' },
  { q: 'kitWall', key: 'kitWall', unit: 'rft' }, { q: 'kitTall', key: 'kitTall', unit: 'nos' }, { q: 'island', key: 'island', unit: 'nos' },
  { q: 'counterSqft', key: 'counterStone', unit: 'sqft' }, { q: 'splashSqft', key: 'splash', unit: 'sqft' }, { q: 'hob', key: 'hob', unit: 'nos' },
  { q: 'chimney', key: 'chimney', unit: 'nos' },
];
const rdRows = (q: RoomDesignQty | undefined, r: Rates) => (q ? RD_LINES.filter(l => q[l.q] > 0).map(l => ({ ...l, qty: q[l.q], rate: r[l.key] as number })) : []);
const roomName = (r: { name: string; storeyName: string }, multi: boolean) => (multi ? `${r.name} (${r.storeyName})` : r.name);
const rateOf = (r: Rates, f: FurnitureLine) => r.furniture[f.kind] ?? FURNITURE_RATES[f.kind];

/** CSV rows of the false ceiling and the furniture schedule. */
export function interiorsCsv(t: AppT, c: CeilingPlan, furniture: FurnitureLine[], rates: Rates, multi: boolean, rooms?: RoomDesignQty): (string | number)[][] {
  return [
    [t('webVastu.bt.ceilTitle')],
    [t('webVastu.bt.room'), t('webVastu.bt.item'), `${t('webVastu.bt.area')} (${t('webVastu.bt.sqft')})`, t('webVastu.bt.c_board'), t('webVastu.bt.c_perim'), t('webVastu.bt.c_section'), t('webVastu.bt.c_led'), t('webVastu.bt.c_down')],
    ...c.rooms.map(r => [roomName(r, multi), `${t(`webVastu.bt.ceil_${r.kind}` as never)}${r.suggested ? ` (${t('webVastu.bt.suggested')})` : ''}`, r.sqft, r.boardSqft, r.perimeterRft, r.sectionRft, r.ledRft, r.downlights]),
    [t('webVastu.bt.total'), '', c.sqft, c.boardSqft, c.perimeterRft, c.sectionRft, c.ledRft, c.downlights],
    [],
    [t('webVastu.bt.furnTitle')],
    [t('webVastu.bt.item'), t('webVastu.bt.count'), t('webVastu.bt.rate'), t('webVastu.bt.amount')],
    ...furniture.map(f => (f.bath ? [f.label, f.count, t('webVastu.bt.furnInSanitary'), ''] : [f.label, f.count, rateOf(rates, f), f.count * rateOf(rates, f)])),
    [],
    [t('webVastu.rd.qtyTitle')],
    [t('webVastu.bt.item'), t('webVastu.bt.count'), t('webVastu.bt.rate'), t('webVastu.bt.amount')],
    ...rdRows(rooms, rates).map(l => [t(`webVastu.bt.c_${l.key}` as never), `${Math.round(l.qty * 10) / 10} ${l.unit}`, l.rate, l.qty * l.rate]),
  ];
}

/** False ceiling per room (a choice per room, suggestions flagged) with its quantities, and the furniture schedule. */
export function InteriorsPanel({ ceiling, furniture, rooms, rates, multi, fmt, saved, onCeiling }: Props) {
  const { t } = useT();
  const kindData = KINDS.map(k => ({ value: k, label: t(`webVastu.bt.ceil_${k}` as never) }));
  const pick = (roomId: string, kind: CeilingKind) => onCeiling?.({ ...(saved ?? {}), [roomId]: { ...(saved?.[roomId] ?? {}), kind } });
  const rd = rdRows(rooms, rates), rdTotal = rd.reduce((s, l) => s + l.qty * l.rate, 0);
  const keepSuggested = () => onCeiling?.({ ...Object.fromEntries(ceiling.rooms.map(r => [r.roomId, { kind: r.kind }])), ...(saved ?? {}) });
  const furnTotal = furniture.filter(f => !f.bath).reduce((s, f) => s + f.count * rateOf(rates, f), 0);
  const num = (n: number) => (n ? fmt(n) : '—');
  return (
    <Stack gap="lg">
      <section className="vastu-builder-section">
        <Group justify="space-between" mb={4}>
          <Title order={5}>{t('webVastu.bt.ceilTitle')}</Title>
          {onCeiling && ceiling.rooms.some(r => r.suggested) && (
            <Button className="vastu-builder-noprint" size="compact-xs" variant="subtle" onClick={keepSuggested}>{t('webVastu.bt.ceilKeep')}</Button>
          )}
        </Group>
        <Text size="xs" c="dimmed" mb="xs" className="vastu-builder-noprint">{t('webVastu.bt.ceilHelp')}</Text>
        <Table.ScrollContainer minWidth={1040}>
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.room')}</Table.Th>
                <Table.Th>{t('webVastu.bt.item')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.area')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.c_board')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.c_perim')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.c_section')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.c_led')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.c_down')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {ceiling.rooms.map(r => (
                <Table.Tr key={`${r.storey}:${r.roomId}`}>
                  <Table.Td className="vastu-builder-wrap" miw={150}>{roomName(r, multi)}</Table.Td>
                  <Table.Td>
                    <Group gap={6} wrap="nowrap">
                      <Select size="xs" w={190} data={kindData} value={r.kind} allowDeselect={false} disabled={!onCeiling}
                        onChange={v => v && pick(r.roomId, v as CeilingKind)} aria-label={`${t('webVastu.bt.ceilTitle')} ${r.name}`} />
                      {r.suggested && <Badge size="xs" variant="light" color="gray" style={{ flexShrink: 0 }}>{t('webVastu.bt.suggested')}</Badge>}
                    </Group>
                  </Table.Td>
                  <Table.Td ta="right">{fmt(r.sqft)}</Table.Td>
                  <Table.Td ta="right">{num(r.boardSqft)}</Table.Td>
                  <Table.Td ta="right">{num(r.perimeterRft)}</Table.Td>
                  <Table.Td ta="right">{num(r.sectionRft)}</Table.Td>
                  <Table.Td ta="right">{num(r.ledRft)}</Table.Td>
                  <Table.Td ta="right">{num(r.downlights)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr>
                <Table.Th colSpan={2}>{t('webVastu.bt.total')}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.sqft)}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.boardSqft)}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.perimeterRft)}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.sectionRft)}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.ledRft)}</Table.Th>
                <Table.Th ta="right">{fmt(ceiling.downlights)}</Table.Th>
              </Table.Tr>
            </Table.Tfoot>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.ceilNote')}</Text>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb={4}>{t('webVastu.rd.qtyTitle')}</Title>
        <Text size="xs" c="dimmed" mb="xs" className="vastu-builder-noprint">{t('webVastu.rd.qtyHelp')}</Text>
        {rd.length === 0 ? <Text size="sm" c="dimmed">{t('webVastu.rd.qtyEmpty')}</Text> : (
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.item')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.count')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.rate')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.amount')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rd.map(l => (
                <Table.Tr key={l.q}>
                  <Table.Td className="vastu-builder-wrap">{t(`webVastu.bt.c_${l.key}` as never)}</Table.Td>
                  <Table.Td ta="right">{fmt(l.qty)} {t(`webVastu.rd.u_${l.unit}` as never)}</Table.Td>
                  <Table.Td ta="right">₹{fmt(l.rate)}</Table.Td>
                  <Table.Td ta="right">₹{fmt(l.qty * l.rate)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr><Table.Th colSpan={3}>{t('webVastu.bt.total')}</Table.Th><Table.Th ta="right">₹{fmt(rdTotal)}</Table.Th></Table.Tr>
            </Table.Tfoot>
          </Table>
        )}
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.furnTitle')}</Title>
        {furniture.length === 0 ? <Text size="sm" c="dimmed">{t('webVastu.bt.furnEmpty')}</Text> : (
          <Table withTableBorder striped className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.item')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.count')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.rate')}</Table.Th>
                <Table.Th ta="right">{t('webVastu.bt.amount')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {furniture.map(f => (
                <Table.Tr key={f.kind}>
                  <Table.Td className="vastu-builder-wrap">{f.label}</Table.Td>
                  <Table.Td ta="right">{f.count}</Table.Td>
                  {f.bath
                    ? <Table.Td colSpan={2} ta="right"><Text span size="xs" c="dimmed">{t('webVastu.bt.furnInSanitary')}</Text></Table.Td>
                    : <><Table.Td ta="right">₹{fmt(rateOf(rates, f))}</Table.Td><Table.Td ta="right">₹{fmt(f.count * rateOf(rates, f))}</Table.Td></>}
                </Table.Tr>
              ))}
            </Table.Tbody>
            <Table.Tfoot>
              <Table.Tr><Table.Th colSpan={3}>{t('webVastu.bt.total')}</Table.Th><Table.Th ta="right">₹{fmt(furnTotal)}</Table.Th></Table.Tr>
            </Table.Tfoot>
          </Table>
        )}
      </section>
    </Stack>
  );
}
