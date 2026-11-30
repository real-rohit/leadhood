'use client';

import { useMemo } from 'react';
import { Badge, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { computeDoctor, scoreBand, type DoctorReport, type Rearrange, type Results, type VastuState } from '../lib';

export const SEV_COLOR = { severe: 'red', major: 'orange', minor: 'yellow' } as const;
export const ELEMENT_COLOR = { water: 'blue', air: 'green', fire: 'red', earth: 'yellow', space: 'gray' } as const;
const BAND = { good: 'teal', ok: 'yellow', bad: 'red' } as const;

/** One line of text for a rearrangement suggestion. */
export function useRearrangeLabel() {
  const { t } = useT();
  return (x: Rearrange) => {
    if (x.kind === 'door') return t('webVastu.doc.optDoor', { code: x.code, name: x.name, zone: x.zone });
    if (x.kind === 'room-spot') return t('webVastu.doc.optSpot', { zone: x.zone });
    return x.option.kind === 'swap' ? t('webVastu.doc.optSwap', { other: x.with ?? '', zone: x.zone }) : t('webVastu.doc.optMove', { zone: x.zone });
  };
}

/**
 * Printable list of every problem with its rearrangement fixes and remedies (upay). Used by the doctor's print view
 * and by the project report / share page.
 */
export function DoctorRemediesSection({ state, results, doc: given }: { state: VastuState; results: Results | null; doc?: DoctorReport | null }) {
  const { t } = useT();
  const label = useRearrangeLabel();
  const computed = useMemo(() => (given === undefined ? computeDoctor(state, results) : null), [given, state, results]);
  const doc = given === undefined ? computed : given;
  if (!doc) return null;
  const b = doc.breakdown;
  const parts: [string, number | null][] = [
    [t('webVastu.doc.overall'), b.overall], [t('webVastu.doc.partRooms'), b.rooms], [t('webVastu.doc.partDoor'), b.door],
    [t('webVastu.doc.partShape'), b.shape], [t('webVastu.doc.partBrahma'), b.brahma], [t('webVastu.doc.partElements'), b.elements],
  ];
  const problems = doc.problems;

  return (
    <Stack gap="sm" className="vastu-report-section vastu-doctor-report">
      <Title order={4}>{t('webVastu.doc.reportRemedies')}</Title>
      <Text size="sm" c="dimmed">{t('webVastu.doc.remedyCount', { n: doc.remedyCount, p: problems.filter(p => p.kind !== 'habits').length })}</Text>
      <Table withTableBorder withColumnBorders fz="sm" className="vastu-report-table">
        <Table.Tbody>
          {parts.map(([name, v]) => (
            <Table.Tr key={name}>
              <Table.Td fw={600}>{name}</Table.Td>
              <Table.Td>{v == null ? t('webVastu.doc.notChecked') : <Badge size="sm" variant="light" color={BAND[scoreBand(v)]}>{v} / 100</Badge>}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Stack gap={4} className="vastu-doctor-item">
        <Text fw={700} size="sm">{t('webVastu.doc.facingTitle', { zone: doc.facing.zone })}</Text>
        <Text size="sm">{doc.facing.info.note}</Text>
        {doc.facing.remedies.map(m => <Text key={m.id} size="sm">• <b>{m.title}</b> — {m.what}</Text>)}
      </Stack>
      <Stack gap="md" component="ol" className="vastu-report-issues">
        {problems.map(p => (
          <li key={p.id} className="vastu-doctor-item">
            <Group gap={6}>
              <Badge size="xs" color={SEV_COLOR[p.severity]}>{t(`webVastu.doc.sev_${p.severity}` as never)}</Badge>
              <Text size="sm" fw={700}>{p.title}</Text>
            </Group>
            <Text size="sm" c="dimmed">{p.reason}</Text>
            {p.rearrange.length > 0 && (
              <Text size="sm"><b>{t('webVastu.doc.reportRearrange')}:</b> {p.rearrange.map(label).join(' · ')}</Text>
            )}
            {p.remedies.map(m => (
              <Text key={m.id} size="sm" mt={2}>
                • <b>{m.title}</b> ({t(`webVastu.doc.prio_${m.priority}` as never)}) — {m.what}
                {' '}<i>{t('webVastu.doc.where')}: {m.where}.</i>
                {m.materials.length > 0 && <> {t('webVastu.doc.materials')}: {m.materials.join(', ')}.</>}
                {' '}{t(`webVastu.doc.el_${m.element}` as never)} · {m.ruler}
              </Text>
            ))}
          </li>
        ))}
      </Stack>
      <Text size="xs" c="dimmed">{t('webVastu.doc.disclaimer')}</Text>
    </Stack>
  );
}
