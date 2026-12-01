'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { BASE } from '../shared';
import { ENDPOINT_NAME, HOT_SCORE, type Usage } from './types';

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card withBorder radius="md" padding="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      <Text fz={26} fw={700} lh={1.2}>{value}</Text>
      {hint && <Text size="xs" c="dimmed">{hint}</Text>}
    </Card>
  );
}

/** Scrapingdog usage: credits and calls per endpoint, cache hits, cost per lead. One hunt when listId is given. */
export function UsagePanel({ listId }: { listId?: string }) {
  const { t } = useT();
  const [days, setDays] = useState('30');
  const usage = useQuery<Usage>({
    queryKey: ['scrapingdog-usage', days, listId ?? null],
    queryFn: () => api.get(`${BASE}/scrapingdog/usage?days=${days}${listId ? `&listId=${listId}` : ''}`),
    refetchInterval: 15_000,
  });
  if (usage.error) return <Alert color="danger">{(usage.error as Error).message}</Alert>;
  if (usage.isLoading || !usage.data) return <Group justify="center" p="xl"><Loader /></Group>;
  const u = usage.data;
  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text fw={600}>{listId ? t('webLeadhood.usage.thisHunt') : t('webLeadhood.usage.title')}</Text>
        {!listId && (
          <SegmentedControl
            size="xs"
            value={days}
            onChange={setDays}
            data={[
              { value: '7', label: t('webLeadhood.usage.days', { n: 7 }) },
              { value: '30', label: t('webLeadhood.usage.days', { n: 30 }) },
              { value: '90', label: t('webLeadhood.usage.days', { n: 90 }) },
            ]}
          />
        )}
      </Group>
      {u.demoMode && <Alert color="info" variant="light">{t('webLeadhood.sd.demo')}</Alert>}
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <Stat label={t('webLeadhood.usage.credits')} value={u.totals.credits} hint={t('webLeadhood.usage.calls', { n: u.totals.live })} />
        <Stat label={t('webLeadhood.usage.perLead')} value={u.totals.creditsPerLead ?? '—'} hint={t('webLeadhood.usage.leads', { n: u.totals.leads })} />
        <Stat label={t('webLeadhood.usage.perHotLead')} value={u.totals.creditsPerHotLead ?? '—'} hint={t('webLeadhood.usage.hotLeads', { n: u.totals.hotLeads, score: HOT_SCORE })} />
        <Stat label={t('webLeadhood.usage.cache')} value={`${u.totals.cacheHitRate}%`} hint={t('webLeadhood.usage.saved', { n: u.totals.savedCredits })} />
      </SimpleGrid>
      {!!u.byFeature?.length && (
        <Card withBorder radius="md" padding="md">
          <Text fw={600} mb="xs">{t('webLeadhood.sdApps.usage.byApp')}</Text>
          <Group gap="sm" wrap="wrap">
            {u.byFeature.map((f) => (
              <Badge key={f.feature} size="lg" variant="light" color="info" style={{ textTransform: 'none' }}>
                {t(`webLeadhood.sdApps.feature.${f.feature}` as any)} · {f.credits}
              </Badge>
            ))}
          </Group>
        </Card>
      )}
      {!u.byEndpoint.length ? (
        <Card withBorder padding="xl" radius="md" ta="center">
          <Text fw={600}>{t('webLeadhood.usage.emptyTitle')}</Text>
          <Text size="sm" c="dimmed">{t('webLeadhood.usage.emptyHelp')}</Text>
        </Card>
      ) : (
        <Card withBorder padding={0} radius="md">
          <Table.ScrollContainer minWidth={640}>
            <Table striped highlightOnHover verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webLeadhood.usage.endpoint')}</Table.Th>
                  <Table.Th ta="right">{t('webLeadhood.usage.liveCalls')}</Table.Th>
                  <Table.Th ta="right">{t('webLeadhood.usage.cacheHits')}</Table.Th>
                  <Table.Th ta="right">{t('webLeadhood.usage.errors')}</Table.Th>
                  <Table.Th ta="right">{t('webLeadhood.usage.credits')}</Table.Th>
                  <Table.Th ta="right">{t('webLeadhood.usage.avgTime')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {u.byEndpoint.map((e) => (
                  <Table.Tr key={e.endpoint}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{ENDPOINT_NAME[e.endpoint] ?? e.endpoint}</Text>
                      {e.creditsPerCall != null && <Text size="xs" c="dimmed">{t('webLeadhood.usage.perCall', { n: e.creditsPerCall })}</Text>}
                    </Table.Td>
                    <Table.Td ta="right">{e.live}</Table.Td>
                    <Table.Td ta="right">{e.cacheHits ? <Badge variant="light" color="success">{e.cacheHits}</Badge> : 0}</Table.Td>
                    <Table.Td ta="right">{e.errors ? <Badge variant="light" color="danger">{e.errors}</Badge> : 0}</Table.Td>
                    <Table.Td ta="right"><Text size="sm" fw={600}>{e.credits}</Text></Table.Td>
                    <Table.Td ta="right">{e.avgMs ? `${(e.avgMs / 1000).toFixed(1)} s` : '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}
