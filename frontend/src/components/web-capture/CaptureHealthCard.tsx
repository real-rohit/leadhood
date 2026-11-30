'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Card, Group, Loader, Stack, Table, Text, Title } from '@mantine/core';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

interface Site {
  site: string;
  status: 'green' | 'red' | 'unknown';
  runs: number;
  read: number;
  saved: number;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastBrokenAt: string | null;
  lastError: string | null;
  brokenUrl: string | null;
}

interface Health {
  latestVersion: string;
  minVersion: string;
  sites: Site[];
  members: { userId: string; name: string; version: string | null; lastSeenAt: string; outdated: boolean; blocked: boolean }[];
}

interface Run {
  id: string;
  site: string;
  kind: string;
  version: string | null;
  read: number;
  saved: number;
  skipped: number;
  failed: number;
  readerBroken: boolean;
  error: string | null;
  createdAt: string;
  userName: string | null;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–';

/** Health lights per site, extension versions per member and the latest capture sessions. */
export function CaptureHealthCard() {
  const { t } = useT();
  const healthQ = useQuery({
    queryKey: ['capture-health'],
    queryFn: () => api.get<Health>('/capture/health'),
    refetchInterval: 120_000,
  });
  const runsQ = useQuery({
    queryKey: ['capture-runs'],
    queryFn: () => api.get<{ items: Run[] }>('/capture/runs', { limit: 15 }),
    refetchInterval: 120_000,
  });
  const h = healthQ.data;
  if (healthQ.isLoading) return <Loader size="sm" />;
  if (!h) return null;
  const red = h.sites.filter((s) => s.status === 'red');
  const old = h.members.filter((m) => m.outdated);
  const runs = runsQ.data?.items ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Title order={4}>{t('webCaptureHealth.title')}</Title>
      <Text size="sm" c="dimmed" mb="sm">
        {t('webCaptureHealth.intro')}
      </Text>

      {red.map((s) => (
        <Alert key={s.site} color="danger" mb="xs" title={t('webCaptureHealth.brokenTitle', { site: s.site })}>
          {t('webCaptureHealth.brokenBody')}
          {s.lastError ? ` ${s.lastError}.` : ''}
          {s.brokenUrl ? ` ${s.brokenUrl}` : ''}
        </Alert>
      ))}
      {old.length > 0 && (
        <Alert color="warning" mb="xs" title={t('webCaptureHealth.updateTitle', { v: h.latestVersion })}>
          {old.map((m) => `${m.name} (${m.version ?? '?'})`).join(', ')}
          {old.some((m) => m.blocked) ? ` — ${t('webCaptureHealth.blockedNote', { min: h.minVersion })}` : ''}
        </Alert>
      )}

      {h.sites.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureHealth.noRuns')}
        </Text>
      ) : (
        <Stack gap={6}>
          {h.sites.map((s) => (
            <Group key={s.site} justify="space-between" wrap="nowrap">
              <Group gap="xs">
                <Badge color={s.status === 'green' ? 'success' : s.status === 'red' ? 'danger' : 'gray'}>
                  {s.status === 'green' ? t('webCaptureHealth.ok') : s.status === 'red' ? t('webCaptureHealth.broken') : t('webCaptureHealth.unknown')}
                </Badge>
                <Text size="sm" fw={600}>
                  {s.site}
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webCaptureHealth.siteLine', { read: s.read, saved: s.saved, last: when(s.lastRunAt) })}
              </Text>
            </Group>
          ))}
        </Stack>
      )}

      {runs.length > 0 && (
        <>
          <Text fw={600} mt="md" mb={4}>
            {t('webCaptureHealth.recent')}
          </Text>
          <Table.ScrollContainer minWidth={520}>
            <Table verticalSpacing={4}>
              <Table.Tbody>
                {runs.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <Text size="xs">{when(r.createdAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.userName ?? '–'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">
                        {r.site} · {r.kind}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">
                        {t('webCaptureHealth.runLine', { read: r.read, saved: r.saved, failed: r.failed })}
                        {r.readerBroken ? ` · ${t('webCaptureHealth.broken')}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {r.version ?? ''}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </>
      )}
    </Card>
  );
}
