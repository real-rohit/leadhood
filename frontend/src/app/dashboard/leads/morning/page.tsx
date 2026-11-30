'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Box, Button, Card, Group, Loader, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconMessageCircle, IconRefresh, IconSunrise, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { EPISODE_KEYS, EpisodesService, type MorningItem } from '@/services/episodes.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const REASON_COLOR: Record<string, string> = {
  promise_due: 'danger',
  callback_due: 'warning',
  validity_ending: 'warning',
  matching_lot: 'success',
  prepared_followup: 'primary',
};

function Row({ item, onChange }: { item: MorningItem; onChange: () => void }) {
  const { t } = useT();
  const mark = useMutation({
    mutationFn: (status: 'open' | 'done' | 'dismissed') => EpisodesService.mark(item.id, status),
    onSuccess: onChange,
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const closed = item.status !== 'open';
  return (
    <Card withBorder radius="md" padding="md" style={{ opacity: closed ? 0.6 : 1 }}>
      <Stack gap={8}>
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Box style={{ minWidth: 0 }}>
            <Text fw={600} component={Link} href={`/dashboard/leads/${item.leadId}`} style={{ textDecoration: 'none', color: 'inherit' }}>
              {item.leadName}
            </Text>
            <Text size="xs" c="dimmed">
              {[item.stageName, item.assignedName].filter(Boolean).join(' · ') || t('webEpisodes.morning.unassigned')}
            </Text>
          </Box>
          {closed && <Badge variant="light" color="neutral">{t(`webEpisodes.morning.status.${item.status}` as AppKey)}</Badge>}
        </Group>
        <Stack gap={4}>
          {item.reasons.map((r) => (
            <Group key={`${r.kind}:${r.ref}`} gap={6} wrap="nowrap" align="flex-start">
              <Badge size="sm" variant="light" color={REASON_COLOR[r.kind] || 'neutral'} style={{ textTransform: 'none', flexShrink: 0 }}>
                {t(`webEpisodes.reason.${r.kind}` as AppKey)}
              </Badge>
              {(r.detail || r.at) && (
                <Text size="xs" c="dimmed" style={{ wordBreak: 'break-word' }}>
                  {r.detail}
                  {r.at ? `${r.detail ? ' · ' : ''}${new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
                </Text>
              )}
            </Group>
          ))}
        </Stack>
        {item.nextMove && (
          <Text size="sm">
            <Text span fw={600}>{t('webEpisodes.prep.nextMove')}:</Text> {item.nextMove}
          </Text>
        )}
        <Group gap="xs">
          {item.conversationId && (
            <Button size="compact-sm" leftSection={<IconMessageCircle size={14} />} component={Link} href={`/dashboard/inbox?conversationId=${item.conversationId}`}>
              {t('webEpisodes.morning.openChat')}
            </Button>
          )}
          {!closed ? (
            <>
              <Button size="compact-sm" variant="light" color="success" leftSection={<IconCheck size={14} />} loading={mark.isPending} onClick={() => mark.mutate('done')}>
                {t('webEpisodes.morning.done')}
              </Button>
              <Button size="compact-sm" variant="subtle" color="neutral" leftSection={<IconX size={14} />} disabled={mark.isPending} onClick={() => mark.mutate('dismissed')}>
                {t('webEpisodes.morning.dismiss')}
              </Button>
            </>
          ) : (
            <Button size="compact-sm" variant="subtle" loading={mark.isPending} onClick={() => mark.mutate('open')}>
              {t('webEpisodes.morning.reopen')}
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

/**
 * Leads → Morning list (chat brain v3 P7): who to nudge today and the real reason behind each, built
 * each morning. The list follows the lead list's visibility rule. Nothing here sends a message.
 */
export default function MorningListPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const canRebuild = role === 'owner' || role === 'admin';
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const settings = useQuery({ queryKey: EPISODE_KEYS.settings, queryFn: EpisodesService.settings, staleTime: 60_000 });
  const list = useQuery({
    queryKey: EPISODE_KEYS.morning('today', status),
    queryFn: () => EpisodesService.morning(undefined, status),
    enabled: Boolean(settings.data?.moduleOn),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['episodes', 'morning'] });
  const rebuild = useMutation({
    mutationFn: EpisodesService.rebuildMorning,
    onSuccess: (r) => {
      notifications.show({ color: 'success', title: t('webEpisodes.morning.rebuilt'), message: t('webEpisodes.morning.rebuiltBody', { n: r.leads }) });
      refresh();
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webEpisodes.morning.loadError'), message: errText(e) }),
  });

  return (
    <Box p="md" maw={900}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Group gap="xs" align="flex-start" wrap="nowrap">
            <IconSunrise size={22} style={{ marginTop: 4, flexShrink: 0 }} />
            <Box>
              <Title order={3}>{t('webEpisodes.morning.title')}</Title>
              <Text size="sm" c="dimmed">{t('webEpisodes.morning.subtitle')}</Text>
            </Box>
          </Group>
          {canRebuild && settings.data?.moduleOn && (
            <Button size="sm" variant="light" leftSection={<IconRefresh size={16} />} loading={rebuild.isPending} onClick={() => rebuild.mutate()}>
              {t('webEpisodes.morning.rebuild')}
            </Button>
          )}
        </Group>

        {settings.isLoading ? (
          <Group gap="sm"><Loader size="sm" /><Text c="dimmed">{t('webEpisodes.loading')}</Text></Group>
        ) : settings.isError ? (
          <Alert color="danger" variant="light" title={t('webEpisodes.morning.loadError')}>{errText(settings.error)}</Alert>
        ) : !settings.data?.moduleOn ? (
          <Alert color="primary" variant="light">{t('webEpisodes.moduleOff')}</Alert>
        ) : (
          <>
            <Group justify="space-between" wrap="wrap">
              <SegmentedControl
                size="xs"
                value={status}
                onChange={(v) => setStatus(v as 'open' | 'all')}
                data={[
                  { value: 'open', label: t('webEpisodes.morning.filterOpen', { n: list.data?.counts.open ?? 0 }) },
                  { value: 'all', label: t('webEpisodes.morning.filterAll') },
                ]}
              />
              {list.data && (
                <Text size="xs" c="dimmed">
                  {t('webEpisodes.morning.doneCount', { done: list.data.counts.done, dismissed: list.data.counts.dismissed })}
                </Text>
              )}
            </Group>
            {list.isLoading ? (
              <Group gap="sm"><Loader size="sm" /><Text c="dimmed">{t('webEpisodes.loading')}</Text></Group>
            ) : list.isError ? (
              <Alert color="danger" variant="light" title={t('webEpisodes.morning.loadError')}>{errText(list.error)}</Alert>
            ) : !list.data?.items.length ? (
              <Card withBorder radius="md" padding="lg">
                <Text size="sm" c="dimmed">
                  {settings.data.morningListEnabled ? t('webEpisodes.morning.empty', { hour: settings.data.morningHour }) : t('webEpisodes.morning.disabled')}
                </Text>
              </Card>
            ) : (
              <Stack gap="sm">
                {list.data.items.map((i) => (
                  <Row key={i.id} item={i} onChange={refresh} />
                ))}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Box>
  );
}
