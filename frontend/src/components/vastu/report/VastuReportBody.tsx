'use client';

import { useMemo } from 'react';
import { Badge, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { compassSvg, type Fx, type Results, type VastuState } from '../lib';
import { DoctorRemediesSection } from '../doctor/DoctorReport';

const FX_COLOR: Record<Fx, string> = { good: 'teal', ok: 'yellow', bad: 'red' };

/** One labelled number in the report's summary row. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap={0} className="vastu-report-fact">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700}>{value}</Text>
    </Stack>
  );
}

/**
 * The vastu report of a project: facing, main door pada, score, the compass, the room table and the issues.
 * Used by the printable report page and by the share-link page.
 */
export function VastuReportBody({ state: s, results: r, compass = true }: { state: VastuState; results: Results | null; compass?: boolean }) {
  const { t } = useT();
  const svg = useMemo(
    () => (r && compass
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 700" width="100%" height="100%">${compassSvg(350, 350, 150, { face: r.face, door: r.door?.b, decl: s.decl, solid: true })}</svg>`
      : ''),
    [r, s.decl, compass],
  );

  if (!r) return <Text c="dimmed">{t('webVastu.report.noPlan')}</Text>;

  return (
    <Stack gap="lg">
      <Group gap="xl" wrap="wrap" align="flex-start">
        <Fact label={t('webVastu.report.facing')} value={`${r.face.toFixed(1)}° ${r.z16}`} />
        <Fact label={t('webVastu.report.door')} value={r.door ? `${r.door.pada.code} ${r.door.pada.name} (${r.door.z16})` : t('webVastu.report.notSet')} />
        <Fact label={t('webVastu.report.score')} value={r.score != null ? `${r.score} / 100` : t('webVastu.report.notSet')} />
      </Group>

      {/* Our own SVG markup (compassSvg), no user input. */}
      {svg && <div className="vastu-report-compass" dangerouslySetInnerHTML={{ __html: svg }} />}

      <Stack gap="xs" className="vastu-report-section">
        <Title order={4}>{t('webVastu.report.rooms')}</Title>
        {r.rooms.length ? (
          <Table withTableBorder withColumnBorders fz="sm" className="vastu-report-table">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webVastu.report.room')}</Table.Th>
                <Table.Th>{t('webVastu.report.zone')}</Table.Th>
                <Table.Th>{t('webVastu.report.verdict')}</Table.Th>
                <Table.Th>{t('webVastu.report.ideal')}</Table.Th>
                <Table.Th>{t('webVastu.report.tip')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {r.rooms.map(x => (
                <Table.Tr key={x.id}>
                  <Table.Td fw={600}>{x.name || x.label}</Table.Td>
                  <Table.Td>{x.z}</Table.Td>
                  <Table.Td>{x.fx ? <Badge size="sm" variant="light" color={FX_COLOR[x.fx]}>{x.verdict}</Badge> : x.verdict}</Table.Td>
                  <Table.Td>{x.ideal}</Table.Td>
                  <Table.Td>{x.tip}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : (
          <Text size="sm" c="dimmed">{t('webVastu.report.noRooms')}</Text>
        )}
      </Stack>

      <Stack gap="xs" className="vastu-report-section">
        <Title order={4}>{t('webVastu.report.issues')}</Title>
        {r.issues.length ? (
          <Stack gap={6} component="ol" className="vastu-report-issues">
            {r.issues.map((i, k) => (
              <li key={k}>
                <Text size="sm" fw={600} c={i.severe ? 'red' : undefined}>{i.title}</Text>
                <Text size="sm">{i.fix}</Text>
              </li>
            ))}
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">{t('webVastu.report.noIssues')}</Text>
        )}
      </Stack>

      <DoctorRemediesSection state={s} results={r} />
    </Stack>
  );
}
