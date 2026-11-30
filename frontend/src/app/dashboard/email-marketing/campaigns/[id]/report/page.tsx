'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { STATUS_COLOR, campaignStatusLabel, skipReasonLabel, type CampaignStats } from '@/components/email-marketing/types';

type Report = {
  campaign: { id: string; name: string; status: string; subject: string; startedAt: string | null; completedAt: string | null };
  totals: CampaignStats;
  rates: { openRate: number; clickRate: number; clickToOpenRate: number; unsubscribeRate: number; bounceRate: number };
  skipReasons: Record<string, number>;
  links: Array<{ url: string; clicks: number; people: number }>;
  timeline: Array<{ hour: string; opens: number; clicks: number }>;
};

type Recipient = {
  id: string;
  leadId: string | null;
  email: string;
  name: string | null;
  status: string;
  skipReason: string | null;
  error: string | null;
  sentAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  unsubscribedAt: string | null;
  bouncedAt: string | null;
  repliedAt: string | null;
};

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <Card withBorder radius="md" padding="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      <Text fz={26} fw={700}>{value}</Text>
      {sub && <Text size="xs" c="dimmed">{sub}</Text>}
    </Card>
  );
}

export default function EmailCampaignReportPage() {
  const { t, locale } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activity, setActivity] = useState('all');
  const report = useQuery<Report>({
    queryKey: ['email-report', id],
    queryFn: () => api.get(`/v1/email-marketing/campaigns/${id}/report`),
    refetchInterval: (q) => (q.state.data?.campaign.status === 'sending' ? 20_000 : false),
  });
  const recipients = useQuery<{ recipients: Recipient[] }>({
    queryKey: ['email-recipients', id, activity],
    queryFn: () =>
      api.get(`/v1/email-marketing/campaigns/${id}/recipients`, activity === 'all' ? { limit: 200 } : ['failed', 'skipped'].includes(activity) ? { status: activity, limit: 200 } : { activity, limit: 200 }),
  });

  if (report.error) return <Alert color="danger">{(report.error as Error).message}</Alert>;
  if (!report.data) return <Group justify="center" p="xl"><Loader /></Group>;
  const r = report.data;
  const s = r.totals;
  const maxHour = Math.max(1, ...r.timeline.map((h) => h.opens + h.clicks));
  const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) : '');

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Anchor size="sm" onClick={() => router.push(`/dashboard/email-marketing/campaigns/${id}`)}>
          <Group gap={4}><IconArrowLeft size={14} />{r.campaign.name}</Group>
        </Anchor>
        <Group gap="xs">
          <Title order={3}>{t('webEmailMarketing.report.title')}</Title>
          <Badge color={STATUS_COLOR[r.campaign.status] || 'neutral'}>{campaignStatusLabel(t, r.campaign.status)}</Badge>
        </Group>
        <Text size="sm" c="dimmed">{r.campaign.subject}</Text>
      </Stack>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }}>
        <Stat label={t('webEmailMarketing.stats.sent')} value={s.sent} sub={s.pending ? t('webEmailMarketing.stats.pending', { n: s.pending }) : undefined} />
        <Stat label={t('webEmailMarketing.stats.opened')} value={`${r.rates.openRate}%`} sub={String(s.opened)} />
        <Stat label={t('webEmailMarketing.stats.clicked')} value={`${r.rates.clickRate}%`} sub={t('webEmailMarketing.report.ctor', { n: r.rates.clickToOpenRate })} />
        <Stat label={t('webEmailMarketing.stats.replied')} value={s.replied} />
        <Stat label={t('webEmailMarketing.stats.unsubscribed')} value={s.unsubscribed} sub={`${r.rates.unsubscribeRate}%`} />
        <Stat label={t('webEmailMarketing.stats.bounced')} value={s.bounced} sub={`${r.rates.bounceRate}%`} />
      </SimpleGrid>
      <Text size="xs" c="dimmed">{t('webEmailMarketing.report.opensNote')}</Text>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder radius="md" padding="md">
          <Text fw={600} mb="sm">{t('webEmailMarketing.report.links')}</Text>
          {!r.links.length ? (
            <Text size="sm" c="dimmed">{t('webEmailMarketing.report.noClicks')}</Text>
          ) : (
            <Stack gap={6}>
              {r.links.map((l) => (
                <Group key={l.url} justify="space-between" wrap="nowrap">
                  <Text size="sm" truncate style={{ minWidth: 0 }}>{l.url}</Text>
                  <Text size="sm" fw={600} style={{ whiteSpace: 'nowrap' }}>{t('webEmailMarketing.report.clicksPeople', { clicks: l.clicks, people: l.people })}</Text>
                </Group>
              ))}
            </Stack>
          )}
        </Card>
        <Card withBorder radius="md" padding="md">
          <Text fw={600} mb="sm">{t('webEmailMarketing.report.skipped', { n: s.skipped + s.failed })}</Text>
          <Stack gap={4}>
            {Object.entries(r.skipReasons).map(([k, n]) => (
              <Group key={k} justify="space-between"><Text size="sm">{skipReasonLabel(t, k)}</Text><Text size="sm" fw={600}>{n}</Text></Group>
            ))}
            {s.failed > 0 && <Group justify="space-between"><Text size="sm">{t('webEmailMarketing.report.failed')}</Text><Text size="sm" fw={600}>{s.failed}</Text></Group>}
            {!Object.keys(r.skipReasons).length && !s.failed && <Text size="sm" c="dimmed">{t('webEmailMarketing.report.noneSkipped')}</Text>}
          </Stack>
        </Card>
      </SimpleGrid>

      {r.timeline.length > 0 && (
        <Card withBorder radius="md" padding="md">
          <Text fw={600} mb="sm">{t('webEmailMarketing.report.timeline')}</Text>
          <Group gap={2} align="flex-end" h={120} wrap="nowrap" style={{ overflowX: 'auto' }}>
            {r.timeline.map((h) => (
              <div key={h.hour} title={`${fmt(h.hour)} · ${t('webEmailMarketing.stats.opened')}: ${h.opens} · ${t('webEmailMarketing.stats.clicked')}: ${h.clicks}`} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%', minWidth: 10, flex: 1 }}>
                <div style={{ height: `${(h.clicks / maxHour) * 100}%`, background: 'var(--mantine-color-success-6)', borderRadius: '2px 2px 0 0' }} />
                <div style={{ height: `${(h.opens / maxHour) * 100}%`, background: 'var(--mantine-color-primary-4)' }} />
              </div>
            ))}
          </Group>
          <Group gap="md" mt={6}>
            <Group gap={4}><div style={{ width: 10, height: 10, background: 'var(--mantine-color-primary-4)' }} /><Text size="xs">{t('webEmailMarketing.stats.opened')}</Text></Group>
            <Group gap={4}><div style={{ width: 10, height: 10, background: 'var(--mantine-color-success-6)' }} /><Text size="xs">{t('webEmailMarketing.stats.clicked')}</Text></Group>
          </Group>
        </Card>
      )}

      <Card withBorder radius="md" padding="md">
        <Group justify="space-between" mb="sm">
          <Text fw={600}>{t('webEmailMarketing.report.people')}</Text>
          <SegmentedControl
            size="xs"
            value={activity}
            onChange={setActivity}
            data={[
              { value: 'all', label: t('app.all') },
              { value: 'opened', label: t('webEmailMarketing.stats.opened') },
              { value: 'clicked', label: t('webEmailMarketing.stats.clicked') },
              { value: 'replied', label: t('webEmailMarketing.stats.replied') },
              { value: 'unsubscribed', label: t('webEmailMarketing.stats.unsubscribed') },
              { value: 'bounced', label: t('webEmailMarketing.stats.bounced') },
              { value: 'skipped', label: t('webEmailMarketing.report.skippedShort') },
            ]}
          />
        </Group>
        {recipients.isLoading ? (
          <Loader size="sm" />
        ) : recipients.error ? (
          <Text c="danger" size="sm">{(recipients.error as Error).message}</Text>
        ) : !(recipients.data?.recipients || []).length ? (
          <Text size="sm" c="dimmed">{t('app.nothingHere')}</Text>
        ) : (
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.name')}</Table.Th>
                  <Table.Th>{t('app.status')}</Table.Th>
                  <Table.Th>{t('webEmailMarketing.report.activity')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(recipients.data?.recipients || []).map((p) => (
                  <Table.Tr key={p.id} style={{ cursor: p.leadId ? 'pointer' : undefined }} onClick={() => p.leadId && router.push(`/dashboard/leads/${p.leadId}`)}>
                    <Table.Td>
                      <Text size="sm" fw={500}>{p.name || p.email}</Text>
                      {p.name && <Text size="xs" c="dimmed">{p.email}</Text>}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{p.status === 'skipped' && p.skipReason ? skipReasonLabel(t, p.skipReason) : p.error || p.status}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        {p.openedAt && <Badge size="xs" variant="light">{t('webEmailMarketing.stats.opened')}</Badge>}
                        {p.clickedAt && <Badge size="xs" variant="light" color="success">{t('webEmailMarketing.stats.clicked')}</Badge>}
                        {p.repliedAt && <Badge size="xs" variant="light" color="info">{t('webEmailMarketing.stats.replied')}</Badge>}
                        {p.unsubscribedAt && <Badge size="xs" variant="light" color="caution">{t('webEmailMarketing.stats.unsubscribed')}</Badge>}
                        {p.bouncedAt && <Badge size="xs" variant="light" color="danger">{t('webEmailMarketing.stats.bounced')}</Badge>}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </Stack>
  );
}
