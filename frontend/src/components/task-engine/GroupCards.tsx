'use client';

import React from 'react';
import Link from 'next/link';
import { Badge, Card, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import type { GroupNumbers } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

const pct = (v: number | null) => (v == null ? '—' : v === 0 ? '0%' : `−${Math.abs(v)}%`);

/** The numbers of one group (its sub-groups included), as a clickable card. */
export function GroupCard({
  href,
  title,
  subtitle,
  color,
  n,
}: {
  /** Omitted: a plain card (e.g. the group's own total on its page). */
  href?: string;
  title: string;
  subtitle?: string | null;
  color?: string | null;
  n: GroupNumbers;
}) {
  const { t } = useTe();
  const style = { borderLeft: color ? `4px solid var(--mantine-color-${color}-6)` : undefined };
  const content = (
    <Stack gap={6}>
      <Group justify="space-between" wrap="nowrap">
        <Text fw={700} truncate>
          {title}
        </Text>
        {n.blockers > 0 && (
          <Badge color="danger" size="sm">
            {t('groupsOv.blockers', { n: n.blockers })}
          </Badge>
        )}
      </Group>
      {subtitle && (
        <Text size="xs" c="dimmed" truncate>
          {subtitle}
        </Text>
      )}
      <Text size="sm" c="dimmed">
        {t('groupsOv.chainsLine', { on: n.chainsOn, all: n.chains, running: n.running, checklists: n.checklists })}
      </Text>
      <SimpleGrid cols={4} spacing={4}>
        <Num v={n.open} label={t('groupsOv.open')} />
        <Num v={n.late} label={t('groupsOv.late')} red={n.late > 0} />
        <Num v={n.blocked + n.held} label={t('groupsOv.stuck')} />
        <Num v={n.decisions} label={t('groupsOv.decisions')} />
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {t('groupsOv.week', { notDone: pct(n.notDonePct), late: pct(n.latePct) })}
        {n.warnings > 0 ? ` · ${t('groupsOv.warnings', { n: n.warnings })}` : ''}
      </Text>
    </Stack>
  );
  return href ? (
    <Card component={Link} href={href} withBorder radius="md" p="md" style={style}>
      {content}
    </Card>
  ) : (
    <Card withBorder radius="md" p="md" style={style}>
      {content}
    </Card>
  );
}

function Num({ v, label, red }: { v: number; label: string; red?: boolean }) {
  return (
    <Stack gap={0} align="center">
      <Text fw={700} size="lg" c={red ? 'danger.7' : undefined}>
        {v}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Stack>
  );
}
