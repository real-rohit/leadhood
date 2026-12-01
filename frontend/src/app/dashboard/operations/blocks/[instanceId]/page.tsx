'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Anchor,
  Badge,
  Center,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Timeline,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconArrowLeft } from '@tabler/icons-react';
import { TaskEngineAdmin, type JourneyRow } from '@/services/task-engine.service';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';
import { StepDataPanel } from '@/components/task-engine/StepDataPanel';

const KNOWN_STATUS = ['running', 'done', 'split', 'stopped'];

function rowColor(r: JourneyRow): string {
  if (r.status === 'done') return r.late ? 'warning' : 'success';
  if (r.status === 'open' || r.status === 'blocked') return r.late ? 'danger' : 'info';
  return 'neutral';
}

function RowBadge({ r }: { r: JourneyRow }) {
  const { t } = useTe();
  if (r.kind === 'golive' || r.kind === 'arrived') return null;
  if (r.status === 'done')
    return (
      <Badge color={r.late ? 'warning' : 'success'} variant="light">
        {r.late ? `${t('work.doneToast')} · ${t('work.lateBy', { late: r.lateLabel })}` : t('work.doneToast')}
      </Badge>
    );
  if (r.status === 'skipped')
    return (
      <Badge color="neutral" variant="light">
        {t('journey.notNeeded')}
      </Badge>
    );
  if (r.status === 'blocked')
    return (
      <Badge color="warning" variant="filled">
        {t('work.blocked')}
        {r.late ? ` · ${t('work.lateBy', { late: r.lateLabel })}` : ''}
      </Badge>
    );
  if (r.status === 'open')
    return r.late ? (
      <Badge color="danger" variant="filled">
        {t('work.lateBy', { late: r.lateLabel })}
      </Badge>
    ) : (
      <Badge color="info" variant="light">
        {t('journey.hereNow')}
      </Badge>
    );
  return (
    <Badge color="neutral" variant="outline">
      {t('journey.remaining')}
    </Badge>
  );
}

function rowLines(t: TeT, locale: string, r: JourneyRow): string[] {
  const dayLabel = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';
  const lines: string[] = [];
  if (r.kind === 'arrived') {
    lines.push([r.by, dayLabel(r.at), r.note].filter(Boolean).join(' · '));
  } else if (r.kind === 'golive') {
    lines.push(`${dayLabel(r.at)} · ${r.note ?? ''}`);
  } else if (r.kind === 'future') {
    lines.push(
      [r.by, r.note, r.expectedAt ? t('journey.expectedBy', { date: dayLabel(r.expectedAt) }) : null]
        .filter(Boolean)
        .join(' · '),
    );
    if (r.dependsOnAnswer) lines.push(t('journey.routeDepends'));
  } else {
    const who = r.by ?? '';
    if (r.status === 'done')
      lines.push(
        [who, dayLabel(r.at), r.dueAt ? t('drawer.wasDue', { date: dayLabel(r.dueAt) }) : null]
          .filter(Boolean)
          .join(' · '),
      );
    else if (r.status === 'skipped')
      lines.push(
        [who ? t('journey.skippedBy', { name: who }) : t('journey.skipped'), dayLabel(r.at), r.note ? `"${r.note}"` : null]
          .filter(Boolean)
          .join(' · '),
      );
    else
      lines.push(
        [
          who,
          r.dueAt ? t(r.late ? 'drawer.wasDue' : 'drawer.isDue', { date: dayLabel(r.dueAt) }) : t('work.noDeadline'),
          r.status === 'blocked' && r.note ? r.note : null,
          r.late ? t('journey.noFormYet') : null,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    if (r.fromParent) lines.push(t('journey.onParent'));
  }
  return lines.filter(Boolean);
}

/** Block ka safar (mockup 4): every step of one block — who, when, late or on time, what comes next. */
export default function BlockJourneyPage() {
  const { t, locale } = useTe();
  const params = useParams<{ instanceId: string }>();
  const instanceId = params?.instanceId;
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-journey', instanceId],
    queryFn: () => TaskEngineAdmin.journey(instanceId!),
    enabled: !!instanceId,
  });

  if (isLoading) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }
  if (error || !data?.instance) {
    return (
      <Center h={300}>
        <Text c="dimmed">{(error as any)?.message || t('journey.notFound')}</Text>
      </Center>
    );
  }
  const { instance, counts, rows } = data;
  const sub = [
    // The owner's first two info answers; older servers send quality / marka only.
    ...(instance.facts?.length
      ? [
          instance.facts[0].value,
          instance.facts[1]
            ? `${instance.facts[1].label} ${instance.facts[1].value}`
            : null,
        ]
      : [
          instance.quality,
          instance.marka ? `${t('journey.mark')} ${instance.marka}` : null,
        ]),
    KNOWN_STATUS.includes(instance.status) ? t(`journey.status.${instance.status}` as TeKey) : instance.status,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Stack gap="lg" maw={640} mx="auto" pb="xl">
      <Anchor component={Link} href="/dashboard/operations/blocks" size="sm">
        <Group gap={4}>
          <IconArrowLeft size={14} /> {t('board.find', { item: t('board.item') })}
        </Group>
      </Anchor>
      <Stack gap={2}>
        <Title order={2}>{instance.blockNumber}</Title>
        <Text c="dimmed">{sub}</Text>
        {instance.status === 'running' && instance.expectedFinish && (
          <Text size="sm" fw={600} c="primary">
            {t('journey.readyBy', {
              date: new Date(instance.expectedFinish).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
            })}
            {instance.expectedFinishDependsOnAnswers ? ` · ${t('journey.readyByMayChange')}` : ''}
          </Text>
        )}
        {instance.buyToSaleDays != null && (
          <Text size="sm" fw={600}>
            {t('journey.buyToSale', { n: instance.buyToSaleDays })}
          </Text>
        )}
        {instance.parentInstanceId && (
          <Anchor component={Link} href={`/dashboard/operations/blocks/${instance.parentInstanceId}`} size="sm">
            {t('journey.parentJourney')}
          </Anchor>
        )}
      </Stack>

      <SimpleGrid cols={3} spacing="sm">
        <Paper p="md" radius="md" bg="var(--mantine-color-success-light)">
          <Text fz={26} fw={800}>
            {counts.done}
          </Text>
          <Text size="sm">{t('journey.done')}</Text>
        </Paper>
        <Paper p="md" radius="md" bg={counts.late ? 'var(--mantine-color-danger-light)' : 'var(--mantine-color-default-hover)'}>
          <Text fz={26} fw={800}>
            {counts.late}
          </Text>
          <Text size="sm">{t('followUp.colLate')}</Text>
        </Paper>
        <Paper p="md" radius="md" bg="var(--mantine-color-default-hover)">
          <Text fz={26} fw={800}>
            {counts.remaining}
          </Text>
          <Text size="sm">{t('journey.remaining')}</Text>
        </Paper>
      </SimpleGrid>

      <Paper withBorder p="lg" radius="md">
        <Timeline bulletSize={18} lineWidth={2} active={rows.filter((r) => r.status === 'done' || r.status === 'skipped' || r.kind === 'arrived' || r.kind === 'golive').length - 1}>
          {rows.map((r, i) => (
            <Timeline.Item
              key={`${r.kind}-${r.taskId ?? r.stepKey ?? i}`}
              color={rowColor(r)}
              lineVariant={r.kind === 'future' ? 'dashed' : 'solid'}
              title={
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Text
                    fw={700}
                    size="md"
                    td={r.status === 'skipped' ? 'line-through' : undefined}
                    c={r.kind === 'future' || r.status === 'skipped' ? 'dimmed' : undefined}
                  >
                    {r.stepName}
                  </Text>
                  <RowBadge r={r} />
                </Group>
              }
            >
              {rowLines(t, locale, r).map((line) => (
                <Text key={line} size="sm" c="dimmed">
                  {line}
                </Text>
              ))}
            </Timeline.Item>
          ))}
        </Timeline>
      </Paper>

      <StepDataPanel instanceId={instance.id} />
    </Stack>
  );
}
