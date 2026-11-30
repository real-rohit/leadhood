'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Progress,
  Stack,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBolt, IconBrandWhatsapp } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import api from '@/utils/api';
import { getSocket } from '@/utils/socket';
import { BroadcastSkipSummary } from '@/components/broadcasts/BroadcastSkipSummary';
import { BroadcastFailureSummary } from '@/components/broadcasts/BroadcastFailureSummary';
import { BroadcastSpeedGraph } from '@/components/broadcasts/BroadcastSpeedGraph';
import { BroadcastAudienceSummary } from '@/components/broadcasts/BroadcastAudienceSummary';
import { BroadcastDeliveryBreakdown } from '@/components/broadcasts/BroadcastDeliveryBreakdown';
import { BroadcastLiveLog } from '@/components/broadcasts/BroadcastLiveLog';
import { useT, type AppT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

type BroadcastRow = {
  id: string;
  name: string;
  status: string;
  broadcastType?: 'evolution' | 'doubletick_template';
  templateName?: string | null;
  timezoneMode: string;
  allowOverflow: boolean;
  createdAt: string;
  leadQuery?: Record<string, string | undefined> | null;
  filterSpec?: {
    filters?: Array<{ field: string; op: string; value?: unknown }>;
    logic?: 'AND' | 'OR';
    explanation?: string;
  } | null;
  stats?: {
    total: number;
    pending: number;
    sent: number;
    failed: number;
    skipped: number;
    skipReasons?: Record<string, number>;
    rateLimited?: number;
    failedReasons?: Record<string, number>;
  };
  byInstance?: Array<{
    instanceId: string;
    instanceName: string;
    pending: number;
    sent: number;
    failed: number;
  }>;
};

const STATUS_COLOR: Record<string, string> = {
  draft: 'neutral',
  scheduled: 'info',
  running: 'primary',
  paused: 'caution',
  completed: 'success',
  cancelled: 'danger',
};

/** Shown name of a broadcast status (the value stays the API's). */
function broadcastStatusLabel(t: AppT, status: string): string {
  const labels: Record<string, string> = {
    draft: t('webMore.broadcasts.stDraft'),
    scheduled: t('webMore.broadcasts.stScheduled'),
    running: t('webMore.broadcasts.stRunning'),
    paused: t('webMore.broadcasts.stPaused'),
    completed: t('webMore.broadcasts.stCompleted'),
    cancelled: t('webMore.broadcasts.stCancelled'),
  };
  return labels[status] || status;
}

export default function BroadcastsPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<string | null>('evolution');
  useMcpHintsTab(activeTab);

  const { data, isLoading, error } = useQuery<BroadcastRow[]>({
    queryKey: ['broadcasts'],
    queryFn: () => api.get('/v1/broadcasts'),
    // Progress arrives as `broadcast_event` (below). Not every provider
    // emits on every status change, so a slow check runs while one sends.
    refetchInterval: (query) =>
      !query.state.error &&
      Array.isArray(query.state.data) &&
      query.state.data.some((r) => r.status === 'running')
        ? 60_000
        : false,
    retry: 1,
  });

  // One refresh per burst of sends/deliveries, for the list and the
  // per-broadcast breakdown + speed graph (they no longer poll).
  useEffect(() => {
    const socket = getSocket();
    const touched = new Set<string>();
    let timer: number | undefined;
    const onEvent = (payload: { broadcastId?: string }) => {
      if (payload?.broadcastId) touched.add(payload.broadcastId);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['broadcasts'] });
        for (const id of touched) {
          void queryClient.invalidateQueries({ queryKey: ['broadcast-breakdown', id] });
          void queryClient.invalidateQueries({ queryKey: ['broadcast-timeline', id] });
        }
        touched.clear();
      }, 3_000);
    };
    socket.on('broadcast_event', onEvent);
    return () => {
      window.clearTimeout(timer);
      socket.off('broadcast_event', onEvent);
    };
  }, [queryClient]);
  const rows = Array.isArray(data) ? data : [];

  const evolutionRows = useMemo(
    () => rows.filter((r) => !r.broadcastType || r.broadcastType === 'evolution'),
    [rows],
  );

  const doubletickRows = useMemo(
    () => rows.filter((r) => r.broadcastType === 'doubletick_template'),
    [rows],
  );

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      api.post(`/v1/broadcasts/${id}/${action}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['broadcasts'] });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        message: err?.message || t('app.failed'),
      });
    },
  });

  const retryFailed = useMutation({
    mutationFn: (id: string) =>
      api.post<{ retried: number }>(`/v1/broadcasts/${id}/retry-failed`, {}),
    onSuccess: (result, id) => {
      queryClient.invalidateQueries({ queryKey: ['broadcasts'] });
      const row = rows.find((r) => r.id === id);
      notifications.show({
        color: 'primary',
        message:
          t('webMore.broadcasts.retriedQueued', { n: result?.retried ?? 0 }) +
          (row?.status === 'paused' ? ` — ${t('webMore.broadcasts.resumeToSend')}` : ''),
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        message: err?.message || t('webMore.broadcasts.retryFailedErr'),
      });
    },
  });

  const renderCardList = (list: BroadcastRow[], emptyMessage: string) => {
    if (!list.length) {
      return (
        <Card withBorder padding="xl" radius="md" ta="center">
          <Text c="dimmed" size="sm">
            {emptyMessage}
          </Text>
        </Card>
      );
    }

    return list.map((row) => {
      const stats = row.stats || {
        total: 0,
        pending: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
      };
      const done = stats.sent + stats.failed + stats.skipped;
      const pct = stats.total ? Math.round((done / stats.total) * 100) : 0;
      const isDoubleTick = row.broadcastType === 'doubletick_template';

      return (
        <Card key={row.id} withBorder padding="md" radius="md">
          <Group justify="space-between" mb="xs">
            <Group gap="sm">
              <Text fw={600}>{row.name}</Text>
              <Badge color={STATUS_COLOR[row.status] || 'neutral'}>
                {broadcastStatusLabel(t, row.status)}
              </Badge>
              <Badge
                size="sm"
                color={isDoubleTick ? 'primary' : 'primary'}
                variant="light"
              >
                {isDoubleTick ? t('webMore.broadcasts.doubletickTemplate') : t('webMore.broadcasts.unofficialApi')}
              </Badge>
              {row.templateName && (
                <Badge size="xs" variant="outline" color="primary">
                  {row.templateName}
                </Badge>
              )}
              {row.allowOverflow && (
                <Badge variant="light" color="primary">
                  {t('webMore.broadcasts.overflowOn')}
                </Badge>
              )}
            </Group>
            <Group gap="xs">
              {row.status === 'draft' || row.status === 'paused' ? (
                <Button
                  size="xs"
                  variant="light"
                  loading={act.isPending}
                  onClick={() =>
                    act.mutate({
                      id: row.id,
                      action: row.status === 'paused' ? 'resume' : 'start',
                    })
                  }
                >
                  {row.status === 'paused' ? t('webMore.broadcasts.resume') : t('webMore.broadcasts.start')}
                </Button>
              ) : null}
              {row.status === 'running' ? (
                <Button
                  size="xs"
                  variant="light"
                  color="caution"
                  loading={act.isPending}
                  onClick={() => act.mutate({ id: row.id, action: 'pause' })}
                >
                  {t('webMore.broadcasts.pause')}
                </Button>
              ) : null}
              {stats.failed > 0 && row.status !== 'cancelled' ? (
                <Button
                  size="xs"
                  variant="light"
                  color="warning"
                  loading={retryFailed.isPending && retryFailed.variables === row.id}
                  onClick={async () => {
                    if (
                      await askConfirm(t('webMore.broadcasts.retryConfirm', { n: stats.failed }))
                    ) {
                      retryFailed.mutate(row.id);
                    }
                  }}
                >
                  {t('webMore.broadcasts.retryFailedN', { n: stats.failed })}
                </Button>
              ) : null}
              {row.status === 'running' ||
              row.status === 'paused' ||
              row.status === 'draft' ? (
                <Button
                  size="xs"
                  variant="subtle"
                  color="danger"
                  loading={act.isPending}
                  onClick={() => act.mutate({ id: row.id, action: 'cancel' })}
                >
                  {t('app.cancel')}
                </Button>
              ) : null}
            </Group>
          </Group>
          <BroadcastAudienceSummary leadQuery={row.leadQuery} filterSpec={row.filterSpec} />
          <Progress value={pct} mb="xs" />
          <Text size="sm" c="dimmed">
            {t('webMore.broadcasts.statsLine', {
              sent: stats.sent,
              pending: stats.pending,
              failed: stats.failed,
              skipped: stats.skipped,
            })}
          </Text>
          {row.status === 'running' && (
            <BroadcastSpeedGraph broadcastId={row.id} pending={stats.pending} />
          )}
          <BroadcastSkipSummary
            skipped={stats.skipped}
            skipReasons={stats.skipReasons}
          />
          <BroadcastFailureSummary
            broadcastId={row.id}
            failed={stats.failed}
            rateLimited={stats.rateLimited}
            failedReasons={stats.failedReasons}
          />
          {row.byInstance && row.byInstance.length > 0 && (
            <Text size="xs" c="dimmed" mt={4}>
              {row.byInstance
                .map(
                  (inst) =>
                    t('webMore.broadcasts.instLine', { name: inst.instanceName, sent: inst.sent, pending: inst.pending }),
                )
                .join(' · ')}
            </Text>
          )}
          <BroadcastDeliveryBreakdown broadcastId={row.id} />
          <BroadcastLiveLog broadcastId={row.id} />
        </Card>
      );
    });
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Stack gap={0}>
          <Title order={2}>
            {t('webMore.broadcasts.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webMore.broadcasts.subtitle')}
          </Text>
        </Stack>
        <Button onClick={() => router.push('/dashboard/leads')}>
          {t('webMore.broadcasts.createFromLeads')}
        </Button>
      </Group>

      {error ? (
        <Alert color="danger">{(error as Error).message}</Alert>
      ) : isLoading ? (
        <Loader />
      ) : (
        <Tabs value={activeTab} onChange={setActiveTab} variant="pills" radius="md">
          <Tabs.List mb="md">
            <Tabs.Tab
              value="evolution"
              leftSection={<IconBrandWhatsapp size={16} />}
              rightSection={
                <Badge size="xs" circle variant="light" color="primary">
                  {evolutionRows.length}
                </Badge>
              }
            >
              {t('webMore.broadcasts.tabUnofficial')}
            </Tabs.Tab>
            <Tabs.Tab
              value="doubletick"
              leftSection={<IconBolt size={16} />}
              rightSection={
                <Badge size="xs" circle variant="light" color="primary">
                  {doubletickRows.length}
                </Badge>
              }
            >
              {t('webWaCloud.bc.tabOfficial')}
            </Tabs.Tab>
            <Tabs.Tab
              value="all"
              rightSection={
                <Badge size="xs" circle variant="light" color="neutral">
                  {rows.length}
                </Badge>
              }
            >
              {t('webMore.broadcasts.tabAll')}
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="evolution">
            <Stack gap="md">
              {renderCardList(
                evolutionRows,
                t('webMore.broadcasts.emptyUnofficial'),
              )}
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="doubletick">
            <Stack gap="md">
              {renderCardList(
                doubletickRows,
                t('webMore.broadcasts.emptyOfficial'),
              )}
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="all">
            <Stack gap="md">
              {renderCardList(
                rows,
                t('webMore.broadcasts.emptyAll'),
              )}
            </Stack>
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
  );
}
