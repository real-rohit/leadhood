'use client';

import { Badge, Button, Group, NumberInput, Paper, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { fmtFtIn, type AreaStatement, type ByeLaws, type Check } from '../lib';
import type { Fmt } from './BuilderTab';

type Props = {
  area: AreaStatement;
  checks: Check[];
  laws: ByeLaws;
  onLaws: (l: ByeLaws) => void;
  onResetLaws: () => void;
  fmt: Fmt;
};

const num = (v: string | number) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Area statement (per floor and total, room carpet table), bye-law inputs and the pass / fail check. */
export function AreaPanel({ area, checks, laws, onLaws, onResetLaws, fmt }: Props) {
  const { t } = useT();
  const sq = (n: number) => `${fmt(n)} ${t('webVastu.bt.sqft')}`;
  const value = (c: Check, v: number) =>
    c.key === 'coverage' ? `${fmt(v, 1)} %`
    : c.key === 'far' ? fmt(v, 2)
    : c.key === 'parking' ? fmt(v)
    : fmtFtIn(v);
  const fact = (label: string, v: string, hint?: string) => (
    <Paper withBorder p="xs" radius="md">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700}>{v}</Text>
      {hint && <Text size="xs" c="dimmed">{hint}</Text>}
    </Paper>
  );
  const sbInput = (k: keyof ByeLaws['setbacks'], label: string) => (
    <NumberInput size="xs" label={label} min={0} step={0.5} decimalScale={2} value={laws.setbacks[k]}
      onChange={v => onLaws({ ...laws, setbacks: { ...laws.setbacks, [k]: num(v) } })} />
  );
  return (
    <Stack gap="lg">
      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.areaTitle')}</Title>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
          {fact(t('webVastu.bt.plotArea'), sq(area.plotSqft), area.plotSource === 'shape' ? t('webVastu.bt.plotFromShape') : t('webVastu.bt.plotFromSize'))}
          {fact(t('webVastu.bt.builtUp'), sq(area.totalBuiltUp))}
          {fact(t('webVastu.bt.carpet'), sq(area.totalCarpet))}
          {fact(t('webVastu.bt.open'), sq(area.openSqft))}
          {fact(t('webVastu.bt.coverage'), `${fmt(area.coveragePct, 1)} %`)}
          {fact(t('webVastu.bt.far'), fmt(area.far, 2))}
          {fact(t('webVastu.bt.height'), fmtFtIn(area.heightFt))}
          {fact(t('webVastu.bt.parking'), area.parkingSpaces === 1 ? t('webVastu.bt.car1') : t('webVastu.bt.cars', { n: area.parkingSpaces }))}
        </SimpleGrid>
      </section>

      {area.storeys.map(st => (
        <section key={st.index} className="vastu-builder-section">
          <Group justify="space-between" mb={4}>
            <Text fw={600}>{st.name}</Text>
            <Text size="sm" c="dimmed">{t('webVastu.bt.builtUp')}: {sq(st.builtUpSqft)} · {t('webVastu.bt.carpet')}: {sq(st.carpetSqft)}</Text>
          </Group>
          <Table.ScrollContainer minWidth={480}>
            <Table striped withTableBorder className="vastu-builder-table" fz="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webVastu.bt.room')}</Table.Th>
                  <Table.Th>{t('webVastu.bt.size')}</Table.Th>
                  <Table.Th>{t('webVastu.bt.carpetSize')}</Table.Th>
                  <Table.Th ta="right">{t('webVastu.bt.carpet')} ({t('webVastu.bt.sqft')})</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {st.rooms.map((r, i) => (
                  <Table.Tr key={`${r.roomId ?? 'o'}${i}`}>
                    <Table.Td className="vastu-builder-wrap">{r.name}{r.outside && <Text span size="xs" c="dimmed"> ({t('webVastu.bt.outside')})</Text>}</Table.Td>
                    <Table.Td>{fmtFtIn(r.w)} × {fmtFtIn(r.d)}</Table.Td>
                    <Table.Td>{r.outside ? '—' : `${fmtFtIn(r.carpetW)} × ${fmtFtIn(r.carpetD)}`}</Table.Td>
                    <Table.Td ta="right">{r.outside ? '—' : fmt(r.carpetSqft)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
              <Table.Tfoot>
                <Table.Tr>
                  <Table.Th colSpan={3}>{t('webVastu.bt.total')}</Table.Th>
                  <Table.Th ta="right">{fmt(st.carpetSqft)}</Table.Th>
                </Table.Tr>
              </Table.Tfoot>
            </Table>
          </Table.ScrollContainer>
        </section>
      ))}
      <Text size="xs" c="dimmed">{t('webVastu.bt.wallNote')}</Text>

      <section className="vastu-builder-section">
        <Group justify="space-between" mb={4}>
          <Title order={5}>{t('webVastu.bt.lawsTitle')}</Title>
          <Button className="vastu-builder-noprint" size="compact-xs" variant="subtle" onClick={onResetLaws}>{t('webVastu.bt.lawReset')}</Button>
        </Group>
        <Text size="xs" c="dimmed" mb="xs">{t('webVastu.bt.lawsHelp')}</Text>
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
          <NumberInput size="xs" label={t('webVastu.bt.lawCoverage')} min={0} max={100} decimalScale={1} value={laws.coverage} onChange={v => onLaws({ ...laws, coverage: num(v) })} />
          <NumberInput size="xs" label={t('webVastu.bt.lawFar')} min={0} step={0.05} decimalScale={2} value={laws.far} onChange={v => onLaws({ ...laws, far: num(v) })} />
          <NumberInput size="xs" label={t('webVastu.bt.lawHeight')} min={0} value={laws.maxHeightFt} onChange={v => onLaws({ ...laws, maxHeightFt: num(v) })} />
          <NumberInput size="xs" label={t('webVastu.bt.lawParking')} min={0} allowDecimal={false} value={laws.parking} onChange={v => onLaws({ ...laws, parking: num(v) })} />
          {sbInput('front', t('webVastu.bt.lawFront'))}
          {sbInput('back', t('webVastu.bt.lawBack'))}
          {sbInput('left', t('webVastu.bt.lawLeft'))}
          {sbInput('right', t('webVastu.bt.lawRight'))}
        </SimpleGrid>
      </section>

      <section className="vastu-builder-section">
        <Title order={5} mb="xs">{t('webVastu.bt.checkTitle')}</Title>
        <Table.ScrollContainer minWidth={420}>
          <Table withTableBorder className="vastu-builder-table" fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.bt.rule')}</Table.Th>
                <Table.Th>{t('webVastu.bt.actual')}</Table.Th>
                <Table.Th>{t('webVastu.bt.allowed')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {checks.map(c => (
                <Table.Tr key={c.key}>
                  <Table.Td className="vastu-builder-wrap">{t(`webVastu.bt.chk_${c.key}` as never)}</Table.Td>
                  <Table.Td>{value(c, c.actual)}</Table.Td>
                  <Table.Td>{t(c.kind === 'max' ? 'webVastu.bt.atMost' : 'webVastu.bt.atLeast', { v: value(c, c.limit) })}</Table.Td>
                  <Table.Td><Badge color={c.pass ? 'teal' : 'red'} variant="light">{c.pass ? t('webVastu.bt.pass') : t('webVastu.bt.fail')}</Badge></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed" mt={4}>{t('webVastu.bt.setbackNote')}</Text>
      </section>
    </Stack>
  );
}
