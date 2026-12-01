'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Card, Center, Group, Loader, Progress, SegmentedControl, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { PitchService } from '@/services/pitch.service';
import { useT } from '@/i18n/app';

/** 75000 → "1m 15s". */
export function readTime(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

const DEVICE_KEY = {
  mobile: 'webPitch.stats.device.mobile',
  tablet: 'webPitch.stats.device.tablet',
  desktop: 'webPitch.stats.device.desktop',
} as const;

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card withBorder padding="sm">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      <Text fz={26} fw={700} lh={1.2}>{value}</Text>
      {hint && <Text size="xs" c="dimmed">{hint}</Text>}
    </Card>
  );
}

/** How visitors read a pitch: totals, time per section, clicks and the latest visits. */
export function PitchAnalyticsPanel({ pitchId }: { pitchId: string }) {
  const { t } = useT();
  const [days, setDays] = useState('0');
  const q = useQuery({
    queryKey: ['pitches', 'analytics', pitchId, days],
    queryFn: () => PitchService.analytics(pitchId, Number(days) || undefined),
    refetchInterval: 30_000,
  });

  if (q.isLoading) return <Center p="xl"><Loader /></Center>;
  if (q.isError || !q.data) return <Alert color="red">{t('webPitch.stats.loadFailed')}</Alert>;
  const a = q.data;
  const maxSectionMs = Math.max(1, ...a.sections.map((s) => s.totalMs));

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <Text size="sm" c="dimmed">{t('webPitch.stats.intro')}</Text>
        <SegmentedControl
          size="xs"
          value={days}
          onChange={setDays}
          data={[
            { value: '7', label: t('webPitch.stats.days7') },
            { value: '30', label: t('webPitch.stats.days30') },
            { value: '0', label: t('webPitch.stats.allTime') },
          ]}
        />
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }}>
        <Stat label={t('webPitch.stats.visits')} value={String(a.totals.visits)} hint={t('webPitch.stats.visitors', { n: a.totals.visitors })} />
        <Stat label={t('webPitch.stats.avgTime')} value={readTime(a.totals.avgActiveMs)} />
        <Stat label={t('webPitch.stats.totalTime')} value={readTime(a.totals.totalActiveMs)} />
        <Stat label={t('webPitch.stats.avgScroll')} value={`${a.totals.avgScroll}%`} />
        <Stat label={t('webPitch.stats.lastVisit')} value={a.totals.lastVisitAt ? new Date(a.totals.lastVisitAt).toLocaleDateString() : '—'} hint={a.totals.lastVisitAt ? new Date(a.totals.lastVisitAt).toLocaleTimeString() : undefined} />
      </SimpleGrid>

      {a.totals.visits === 0 ? (
        <Alert color="gray">{t('webPitch.stats.none')}</Alert>
      ) : (
        <>
          <Card withBorder>
            <Title order={5} mb="xs">{t('webPitch.stats.sections')}</Title>
            <Text size="xs" c="dimmed" mb="sm">{t('webPitch.stats.sectionsHint')}</Text>
            <Table.ScrollContainer minWidth={560}>
              <Table verticalSpacing={6}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webPitch.stats.section')}</Table.Th>
                    <Table.Th>{t('webPitch.stats.reached')}</Table.Th>
                    <Table.Th>{t('webPitch.stats.avgRead')}</Table.Th>
                    <Table.Th w="35%">{t('webPitch.stats.share')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {a.sections.map((s) => (
                    <Table.Tr key={s.key}>
                      <Table.Td><Text size="sm" fw={500}>{s.label}</Text></Table.Td>
                      <Table.Td><Text size="sm">{s.reachedPct}% <Text span c="dimmed" size="xs">({s.reached})</Text></Text></Table.Td>
                      <Table.Td><Text size="sm">{readTime(s.avgMs)}</Text></Table.Td>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          <Progress value={(s.totalMs / maxSectionMs) * 100} style={{ flex: 1 }} />
                          <Text size="xs" c="dimmed" w={56} ta="right">{readTime(s.totalMs)}</Text>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>

          <Card withBorder>
            <Title order={5} mb="sm">{t('webPitch.stats.clicks')}</Title>
            {a.clicks.length === 0 ? (
              <Text size="sm" c="dimmed">{t('webPitch.stats.noClicks')}</Text>
            ) : (
              <Table.ScrollContainer minWidth={480}>
                <Table verticalSpacing={6}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webPitch.stats.clicked')}</Table.Th>
                      <Table.Th>{t('webPitch.stats.section')}</Table.Th>
                      <Table.Th>{t('webPitch.stats.times')}</Table.Th>
                      <Table.Th>{t('webPitch.stats.inVisits')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {a.clicks.map((c, i) => (
                      <Table.Tr key={i}>
                        <Table.Td><Text size="sm">{c.label}</Text></Table.Td>
                        <Table.Td><Text size="sm" c="dimmed">{c.sectionLabel ?? '—'}</Text></Table.Td>
                        <Table.Td><Text size="sm">{c.count}</Text></Table.Td>
                        <Table.Td><Text size="sm">{c.visits}</Text></Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>

          <Card withBorder>
            <Title order={5} mb="sm">{t('webPitch.stats.latest')}</Title>
            <Stack gap="xs">
              {a.visits.map((v) => (
                <Card key={v.id} withBorder padding="xs">
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Group gap="xs">
                      <Text size="sm" fw={600}>{when(v.startedAt)}</Text>
                      {v.device && v.device in DEVICE_KEY && (
                        <Badge variant="light" size="sm">{t(DEVICE_KEY[v.device as keyof typeof DEVICE_KEY])}</Badge>
                      )}
                    </Group>
                    <Text size="sm" c="dimmed">
                      {t('webPitch.stats.visitLine', { time: readTime(v.activeMs), scroll: v.maxScroll, n: v.sectionsRead })}
                    </Text>
                  </Group>
                  {v.topSection && <Text size="xs" mt={4}>{t('webPitch.stats.mostRead', { section: v.topSection })}</Text>}
                  {v.clicks.length > 0 && (
                    <Text size="xs" c="dimmed" mt={2}>
                      {t('webPitch.stats.clickedList', { list: v.clicks.map((c) => c.label).join(' → ') })}
                    </Text>
                  )}
                </Card>
              ))}
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  );
}
