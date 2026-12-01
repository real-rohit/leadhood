'use client';

import React, { useMemo, useState } from 'react';
import { Badge, Button, Group, Loader, SegmentedControl, SimpleGrid, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { MudFace } from './MudFace';
import { fmtWhen, get, post, put, type FeedEvent, type RetryItem, type WatchdogList } from './api';
import s from './bcc.module.css';

const STATES: RetryItem['state'][] = ['waiting', 'retrying', 'needs_look', 'recovered', 'gave_up'];
const COLOR: Record<RetryItem['state'], string> = { waiting: 'yellow', retrying: 'blue', needs_look: 'orange', recovered: 'green', gave_up: 'red' };

export function WatchdogTab({ feed, onOpenRun }: { feed: FeedEvent[]; onOpenRun: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<string>('open');
  const lastEvent = useMemo(() => [...feed].reverse().find((e) => e.kind === 'watchdog')?.id ?? '', [feed]);
  const q = useQuery({ queryKey: ['bcc', 'watchdog', lastEvent], queryFn: () => get<WatchdogList>('/watchdog'), refetchInterval: 30_000 });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const counts = useMemo(() => Object.fromEntries(STATES.map((st) => [st, items.filter((i) => i.state === st).length])), [items]);
  const shown = items.filter((i) => (filter === 'open' ? ['waiting', 'retrying', 'needs_look'].includes(i.state) : filter === 'all' ? true : i.state === filter));
  const refresh = () => qc.invalidateQueries({ queryKey: ['bcc', 'watchdog'] });
  const onErr = (e: unknown) => notifications.show({ color: 'red', message: (e as Error)?.message || t('webBotCenter.failed') });
  const toggle = useMutation({ mutationFn: (enabled: boolean) => put('/watchdog/settings', { enabled }), onSuccess: refresh, onError: onErr });
  const retry = useMutation({ mutationFn: (id: string) => post(`/watchdog/${id}/retry`), onSuccess: refresh, onError: onErr });
  const giveUp = useMutation({ mutationFn: (id: string) => post(`/watchdog/${id}/give-up`), onSuccess: refresh, onError: onErr });
  if (q.isLoading) return <Loader />;
  const enabled = q.data?.settings.enabled ?? true;
  return (
    <Stack gap="sm">
      <div className={s.tablet}>
        <Group justify="space-between" wrap="wrap">
          <Group wrap="nowrap">
            <MudFace mood={counts.retrying ? 'working' : counts.waiting || counts.needs_look ? 'thinking' : enabled ? 'idle' : 'sleeping'} hue="indigo" size={64} />
            <div>
              <Text fw={700}>{t('webBotCenter.watchdogTitle')}</Text>
              <Text size="sm" c="dimmed">{t('webBotCenter.watchdogHelp', { steps: (q.data?.backoffMinutes ?? []).map((m) => (m >= 60 ? `${m / 60}h` : `${m}m`)).join(' → ') })}</Text>
            </div>
          </Group>
          <Switch checked={enabled} onChange={(e) => toggle.mutate(e.currentTarget.checked)} label={enabled ? t('webBotCenter.watchdogOn') : t('webBotCenter.watchdogOff')} />
        </Group>
      </div>
      <SimpleGrid cols={{ base: 2, sm: 5 }}>
        {STATES.map((st) => (
          <div key={st} className={s.lane}>
            <div className={s.statValue}>{counts[st] ?? 0}</div>
            <div className={s.statLabel}>{t(`webBotCenter.state.${st}`)}</div>
          </div>
        ))}
      </SimpleGrid>
      <SegmentedControl
        size="xs"
        value={filter}
        onChange={setFilter}
        data={[{ value: 'open', label: t('webBotCenter.openTasks') }, ...STATES.map((st) => ({ value: st, label: t(`webBotCenter.state.${st}`) })), { value: 'all', label: t('webBotCenter.all') }]}
        style={{ overflowX: 'auto' }}
      />
      {shown.length === 0 ? (
        <Stack align="center" py="lg" gap={4}>
          <MudFace mood="idle" hue="sage" size={90} />
          <Text c="dimmed" size="sm">{t('webBotCenter.noStuck')}</Text>
        </Stack>
      ) : null}
      {shown.map((it) => (
        <div key={it.id} className={s.tablet}>
          <Group justify="space-between" wrap="wrap" mb={6}>
            <Group gap={8} wrap="wrap">
              <Text fw={700}>{it.employeeName}</Text>
              <Badge color={COLOR[it.state]}>{t(`webBotCenter.state.${it.state}`)}</Badge>
              <Badge variant="outline">{t(`webBotCenter.reason.${it.reason}`)}</Badge>
              <Badge variant="outline">{t('webBotCenter.attemptsN', { n: it.attempts, max: q.data?.backoffMinutes.length ?? 6 })}</Badge>
              {it.nextAt ? <Text size="xs" c="dimmed">{t('webBotCenter.nextTry', { at: fmtWhen(it.nextAt) })}</Text> : null}
            </Group>
            <Group gap={6}>
              <Button size="compact-sm" variant="light" onClick={() => onOpenRun(it.lastRunId || it.runId)}>{t('webBotCenter.openRun')}</Button>
              {it.state !== 'recovered' && it.state !== 'retrying' ? (
                <Button size="compact-sm" loading={retry.isPending && retry.variables === it.id} onClick={() => retry.mutate(it.id)}>
                  {t('webBotCenter.retryNow')}
                </Button>
              ) : null}
              {['waiting', 'needs_look'].includes(it.state) ? (
                <Button size="compact-sm" variant="subtle" color="red" onClick={() => giveUp.mutate(it.id)}>
                  {t('webBotCenter.giveUp')}
                </Button>
              ) : null}
            </Group>
          </Group>
          {it.detail ? <Text size="xs" c="dimmed" mb={6} className={s.mono}>{it.detail}</Text> : null}
          <div className={s.timeline}>
            {it.history.map((h, i) => (
              <div key={i} className={s.timelineDot}>
                <Text size="xs">
                  <b>{fmtWhen(h.at)}</b> · {h.ok ? '✓' : '✕'} {h.note}
                </Text>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Stack>
  );
}
