'use client';

import { OpsPageTitle } from '@/components/operations/opsNav';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Card, Group, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconSearch, IconUser } from '@tabler/icons-react';
import { TaskEngineAdmin, type BlockNow } from '@/services/task-engine.service';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';

const STATUS_COLOR: Record<string, string> = { running: 'info', done: 'success', split: 'neutral', stopped: 'neutral' };

const NOW_COLOR: Record<BlockNow['state'], string> = {
  waiting: 'info',
  planned: 'info',
  held: 'warning',
  todo: 'neutral',
  in_progress: 'success',
  blocked: 'warning',
};

const shortDay = (locale: string, iso: string) =>
  new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

/** "Planned for 24 Oct", "On hold"… for where the item stands at its step. */
function nowStateText(t: TeT, locale: string, now: BlockNow): string {
  if (now.state === 'planned') {
    return now.plannedFor
      ? t('blocks.now.planned', { date: shortDay(locale, `${now.plannedFor}T00:00:00`) })
      : t('blocks.now.plannedNoDate');
  }
  return NOW_COLOR[now.state] ? t(`blocks.now.${now.state}` as TeKey) : t('blocks.now.todo');
}

/** Block dhundo: type a block number, open its journey. */
export default function BlockSearchPage() {
  const { t: tr, locale } = useTe();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isFetching } = useQuery({
    queryKey: ['task-engine-block-search', debounced],
    queryFn: () => TaskEngineAdmin.searchBlocks(debounced),
    enabled: debounced.length >= 1,
  });

  return (
    <Stack gap="lg" maw={640} mx="auto">
      <OpsPageTitle>{tr('board.find', { item: tr('board.item') })}</OpsPageTitle>
      <TextInput
        size="lg"
        placeholder={tr('blocks.placeholder')}
        leftSection={<IconSearch size={18} />}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
        autoFocus
      />
      {debounced && !isFetching && (data ?? []).length === 0 && (
        <Text c="dimmed">{tr('blocks.notFound')}</Text>
      )}
      <Stack gap="sm">
        {(data ?? []).map((b) => (
          <UnstyledButton key={b.instanceId} component={Link} href={`/dashboard/operations/blocks/${b.instanceId}`}>
            <Card withBorder radius="md" p="md">
              <Group justify="space-between">
                <Text fw={700} size="lg">
                  {b.blockNumber}
                </Text>
                <Badge color={STATUS_COLOR[b.status] ?? 'neutral'} variant="light">
                  {STATUS_COLOR[b.status] ? tr(`blocks.status.${b.status}` as TeKey) : b.status}
                </Badge>
              </Group>
              {b.now ? (
                <Stack gap={4} mt={6}>
                  {(b.now.chainName || b.now.stepName) && (
                    <Text fw={600}>{[b.now.chainName, b.now.stepName].filter(Boolean).join(' · ')}</Text>
                  )}
                  <Group gap="xs">
                    <Badge color={NOW_COLOR[b.now.state] ?? 'neutral'} variant="light">
                      {nowStateText(tr, locale, b.now)}
                    </Badge>
                    {b.now.since && (
                      <Text size="sm" c="dimmed">
                        {tr('blocks.now.since', { date: shortDay(locale, b.now.since) })}
                      </Text>
                    )}
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <IconUser size={16} />
                    <Text size="sm">{b.now.people.length ? b.now.people.join(', ') : tr('board.unassigned')}</Text>
                  </Group>
                </Stack>
              ) : (
                <Text size="sm" c="dimmed">
                  {b.status === 'running' && b.now === null ? `${tr('blocks.now.noOpenTask')} · ` : ''}
                  {tr('blocks.arrived', { date: shortDay(locale, b.startedAt) })}
                </Text>
              )}
            </Card>
          </UnstyledButton>
        ))}
      </Stack>
    </Stack>
  );
}
