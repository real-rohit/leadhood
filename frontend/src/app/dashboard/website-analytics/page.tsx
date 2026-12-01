'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  Alert,
  Anchor,
  Badge,
  Card,
  Center,
  Group,
  Loader,
  Progress,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useT, type AppKey } from '@/i18n/app';
import {
  siteAnalyticsService,
  type SiteAnalytics,
  type SiteDemoLead,
  type SiteKeyCount,
} from '@/services/site-analytics.service';

const KEY = ['site-analytics'];
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card withBorder radius="md" p="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={700}>
        {value.toLocaleString('en-IN')}
      </Text>
    </Card>
  );
}

function KeyTable({ title, rows }: { title: string; rows: SiteKeyCount[] }) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="md">
      <Text fw={600} mb="xs">
        {title}
      </Text>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webSiteAnalytics.none')}
        </Text>
      ) : (
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webSiteAnalytics.col.name')}</Table.Th>
              <Table.Th ta="right">{t('webSiteAnalytics.visits')}</Table.Th>
              <Table.Th ta="right">{t('webSiteAnalytics.visitors')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.slice(0, 10).map((r) => (
              <Table.Tr key={r.key}>
                <Table.Td>
                  <Text size="sm" style={{ wordBreak: 'break-all' }}>
                    {r.key}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">{r.visits}</Table.Td>
                <Table.Td ta="right">{r.visitors}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Card>
  );
}

function LeadJourney({ lead }: { lead: SiteDemoLead }) {
  const { t } = useT();
  const j = lead.journey;
  if (!j) {
    return (
      <Text size="sm" c="dimmed">
        {t('webSiteAnalytics.noJourney')}
      </Text>
    );
  }
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge variant="light">
          {t('webSiteAnalytics.journey.source')}: {j.source}
        </Badge>
        {j.campaign ? (
          <Badge variant="light" color="info">
            {t('webSiteAnalytics.journey.campaign')}: {j.campaign}
          </Badge>
        ) : null}
        <Badge variant="outline">{t('webSiteAnalytics.journey.visits', { n: j.visits })}</Badge>
        {j.device ? <Badge variant="outline">{j.device}</Badge> : null}
        {j.lang ? <Badge variant="outline">{j.lang}</Badge> : null}
      </Group>
      <Text size="sm">
        {t('webSiteAnalytics.journey.firstSeen')}: {fmtDate(j.firstSeen)} · {t('webSiteAnalytics.journey.landing')}:{' '}
        {j.landingPath ?? '/'}
      </Text>
      <Text size="sm" fw={600}>
        {t('webSiteAnalytics.journey.sections')}
      </Text>
      <Group gap={6}>
        {j.sections.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSiteAnalytics.none')}
          </Text>
        ) : (
          j.sections.map((s) => (
            <Badge key={s.id} variant="light" color="success">
              {t(`webSiteAnalytics.section.${s.id}` as AppKey)} · {t('webSiteAnalytics.seconds', { n: s.seconds })}
            </Badge>
          ))
        )}
      </Group>
      <Text size="sm" fw={600}>
        {t('webSiteAnalytics.journey.clicks')}
      </Text>
      <Group gap={6}>
        {j.clicks.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSiteAnalytics.none')}
          </Text>
        ) : (
          j.clicks.map((c, i) => (
            <Badge key={`${c.name}-${c.detail}-${i}`} variant="outline">
              {t(`webSiteAnalytics.click.${c.name}` as AppKey)}
              {c.detail ? ` · ${c.detail}` : ''} × {c.count}
            </Badge>
          ))
        )}
      </Group>
    </Stack>
  );
}

function Body({ data }: { data: SiteAnalytics }) {
  const { t } = useT();
  const visited = data.funnel[0]?.visitors || 0;
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <Stat label={t('webSiteAnalytics.visitors')} value={data.totals.visitors} />
        <Stat label={t('webSiteAnalytics.visits')} value={data.totals.visits} />
        <Stat label={t('webSiteAnalytics.pageviews')} value={data.totals.pageviews} />
        <Stat label={t('webSiteAnalytics.demoLeads')} value={data.demoLeads.length} />
      </SimpleGrid>

      {data.totals.visits === 0 ? <Alert color="info">{t('webSiteAnalytics.empty')}</Alert> : null}

      <Card withBorder radius="md" p="md">
        <Text fw={600} mb="sm">
          {t('webSiteAnalytics.trend')}
        </Text>
        <div style={{ width: '100%', height: 240 }}>
          <ResponsiveContainer>
            <AreaChart data={data.trend}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} width={40} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="visitors"
                name={t('webSiteAnalytics.visitors')}
                stroke="var(--color-status-info-fg)"
                fill="var(--color-status-info-fg)"
                fillOpacity={0.15}
              />
              <Area
                type="monotone"
                dataKey="visits"
                name={t('webSiteAnalytics.visits')}
                stroke="var(--color-status-success-fg)"
                fill="var(--color-status-success-fg)"
                fillOpacity={0.08}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder radius="md" p="md">
          <Text fw={600} mb="sm">
            {t('webSiteAnalytics.funnel')}
          </Text>
          <Stack gap="sm">
            {data.funnel.map((f) => {
              const pct = visited ? Math.round((f.visitors / visited) * 1000) / 10 : 0;
              return (
                <div key={f.step}>
                  <Group justify="space-between" mb={4}>
                    <Text size="sm">{t(`webSiteAnalytics.funnel.${f.step}` as AppKey)}</Text>
                    <Text size="sm" fw={600}>
                      {f.visitors} · {pct}%
                    </Text>
                  </Group>
                  <Progress value={pct} />
                </div>
              );
            })}
          </Stack>
        </Card>
        <Card withBorder radius="md" p="md">
          <Text fw={600} mb="sm">
            {t('webSiteAnalytics.scroll')}
          </Text>
          <SimpleGrid cols={4}>
            {(['p25', 'p50', 'p75', 'p100'] as const).map((k) => (
              <div key={k}>
                <Text size="xs" c="dimmed">
                  {k.slice(1)}%
                </Text>
                <Text size="lg" fw={700}>
                  {data.scroll[k]}%
                </Text>
              </div>
            ))}
          </SimpleGrid>
        </Card>
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Text fw={600}>{t('webSiteAnalytics.sections')}</Text>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webSiteAnalytics.sectionsHelp')}
        </Text>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webSiteAnalytics.col.section')}</Table.Th>
              <Table.Th>{t('webSiteAnalytics.col.reach')}</Table.Th>
              <Table.Th ta="right">{t('webSiteAnalytics.col.avgTime')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.sections.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>{t(`webSiteAnalytics.section.${s.id}` as AppKey)}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Progress value={s.reachPct} style={{ flex: 1, minWidth: 60 }} />
                    <Text size="sm" w={52} ta="right">
                      {s.reachPct}%
                    </Text>
                  </Group>
                </Table.Td>
                <Table.Td ta="right">{t('webSiteAnalytics.seconds', { n: s.avgSeconds })}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>

      <Card withBorder radius="md" p="md">
        <Text fw={600} mb="sm">
          {t('webSiteAnalytics.clicks')}
        </Text>
        {data.clicks.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSiteAnalytics.none')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={480}>
            <Table striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSiteAnalytics.col.click')}</Table.Th>
                  <Table.Th>{t('webSiteAnalytics.col.detail')}</Table.Th>
                  <Table.Th>{t('webSiteAnalytics.col.where')}</Table.Th>
                  <Table.Th ta="right">{t('webSiteAnalytics.col.count')}</Table.Th>
                  <Table.Th ta="right">{t('webSiteAnalytics.visits')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.clicks.map((c) => (
                  <Table.Tr key={`${c.name}-${c.detail ?? ''}`}>
                    <Table.Td>{t(`webSiteAnalytics.click.${c.name}` as AppKey)}</Table.Td>
                    <Table.Td>{c.detail ?? '—'}</Table.Td>
                    <Table.Td>{c.section ? t(`webSiteAnalytics.section.${c.section}` as AppKey) : '—'}</Table.Td>
                    <Table.Td ta="right">{c.clicks}</Table.Td>
                    <Table.Td ta="right">{c.visits}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <KeyTable title={t('webSiteAnalytics.sources')} rows={data.sources} />
        <KeyTable title={t('webSiteAnalytics.campaigns')} rows={data.campaigns} />
        <KeyTable title={t('webSiteAnalytics.mediums')} rows={data.mediums} />
        <KeyTable title={t('webSiteAnalytics.landingPages')} rows={data.landingPages} />
        <KeyTable title={t('webSiteAnalytics.devices')} rows={data.devices} />
        <KeyTable title={t('webSiteAnalytics.languages')} rows={data.languages} />
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Text fw={600}>{t('webSiteAnalytics.leads')}</Text>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webSiteAnalytics.leadsHelp')}
        </Text>
        {data.demoLeads.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSiteAnalytics.none')}
          </Text>
        ) : (
          <Accordion variant="separated">
            {data.demoLeads.map((l) => (
              <Accordion.Item key={l.leadId} value={l.leadId}>
                <Accordion.Control>
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Text size="sm" fw={600}>
                      {l.name || '—'}
                      {l.company ? ` · ${l.company}` : ''}
                      {l.city ? ` · ${l.city}` : ''}
                    </Text>
                    <Group gap="xs">
                      {l.journey ? <Badge variant="light">{l.journey.source}</Badge> : null}
                      <Text size="xs" c="dimmed">
                        {fmtDate(l.requestedAt)}
                      </Text>
                    </Group>
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="xs">
                    <Group gap="sm">
                      {l.phone ? <Text size="sm">{l.phone}</Text> : null}
                      <Anchor component={Link} href={`/dashboard/leads/${l.leadId}`} size="sm">
                        {t('webSiteAnalytics.openLead')}
                      </Anchor>
                    </Group>
                    <LeadJourney lead={l} />
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
            ))}
          </Accordion>
        )}
      </Card>
    </Stack>
  );
}

/** Leadhood workspace → Website analytics (owners / admins of the Leadhood workspace, super admins). */
export default function WebsiteAnalyticsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [days, setDays] = useState('30');
  const access = useQuery({ queryKey: [...KEY, 'access'], queryFn: siteAnalyticsService.access, staleTime: 10 * 60_000 });
  const stats = useQuery({
    queryKey: [...KEY, days],
    queryFn: () => siteAnalyticsService.stats(Number(days)),
    enabled: access.data?.allowed === true,
  });
  const save = useMutation({
    mutationFn: (enabled: boolean) => siteAnalyticsService.saveSettings(enabled),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webSiteAnalytics.saved') });
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  if (access.isLoading) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }
  if (access.data?.allowed !== true) {
    // Not an error: these numbers are ventaiq.ai's own visitors, shown only in the Leadhood workspace.
    return <Alert color="info">{access.isError ? t('webSiteAnalytics.loadError') : t('webSiteAnalytics.notAllowed')}</Alert>;
  }

  return (
    <Stack gap="md" p={{ base: 'sm', sm: 'md' }}>
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webSiteAnalytics.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webSiteAnalytics.subtitle')}
          </Text>
        </div>
        <SegmentedControl
          value={days}
          onChange={setDays}
          data={['7', '30', '90'].map((d) => ({ value: d, label: t('webSiteAnalytics.days', { n: d }) }))}
        />
      </Group>

      <Card withBorder radius="md" p="md">
        <Switch
          label={t('webSiteAnalytics.collect')}
          description={t('webSiteAnalytics.collectHelp')}
          checked={stats.data?.settings.enabled ?? true}
          disabled={!stats.data || save.isPending}
          onChange={(e) => save.mutate(e.currentTarget.checked)}
        />
      </Card>

      {stats.isLoading ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : stats.error ? (
        <Alert color="danger">
          {t('webSiteAnalytics.loadError')} {errMsg(stats.error)}
        </Alert>
      ) : stats.data ? (
        <Body data={stats.data} />
      ) : null}
    </Stack>
  );
}
