'use client';

import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconClock, IconInfoCircle, IconRefresh } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { InsightAccount, SocialInsightsOverview, SocialService } from '@/services/social.service';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppT } from '@/i18n/app';
import { ChannelIcon } from './SocialPostComposer';

const count = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('en-IN').format(n);
const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const weekdayName = (t: AppT, i: number) => t(`webSocialSuite.day.${WEEKDAY_KEYS[i] ?? 'sun'}`);
const hourLabel = (h: number) => dayjs().hour(h).minute(0).format('h A');

type Metric = 'reach' | 'views' | 'engagement' | 'newFollowers';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg">
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Card>
  );
}

/** One line per account for the chosen metric, by day. */
function TrendChart({ accounts, metric }: { accounts: InsightAccount[]; metric: Metric }) {
  const { t } = useT();
  const rows = useMemo(() => {
    const byDay = new Map<string, Record<string, number | string | null>>();
    for (const a of accounts) {
      for (const d of a.daily) {
        const row = byDay.get(d.day) ?? { day: d.day };
        row[a.instanceId] = d[metric];
        byDay.set(d.day, row);
      }
    }
    return [...byDay.values()].sort((x, y) => String(x.day).localeCompare(String(y.day)));
  }, [accounts, metric]);

  if (!rows.length) {
    return (
      <Center py="xl">
        <Text size="sm" c="dimmed">
          {t('webSocialSuite.insights.noDaily')}
        </Text>
      </Center>
    );
  }
  return (
    <div style={{ width: '100%', height: 260 }}>
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={cssVar.bg.hover} />
          <XAxis dataKey="day" tickFormatter={(d: string) => dayjs(d).format('D MMM')} fontSize={11} minTickGap={24} />
          <YAxis fontSize={11} allowDecimals={false} />
          <Tooltip labelFormatter={(d) => dayjs(String(d)).format('ddd, D MMM')} />
          <Legend />
          {accounts.map((a) => (
            <Line
              key={a.instanceId}
              type="monotone"
              dataKey={a.instanceId}
              name={a.name}
              stroke={a.channel === 'facebook' ? cssVar.brand.facebook : cssVar.brand.instagram}
              strokeWidth={2}
              dot={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function BestTimeCard({ data }: { data: SocialInsightsOverview }) {
  const { t } = useT();
  const best = data.bestTimes;
  const peak = Math.max(1, ...best.byWeekday.map((v) => v ?? 0));
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Group gap={6}>
          <IconClock size={16} />
          <Title order={5}>{t('webSocialSuite.insights.bestTime')}</Title>
        </Group>
        {best.enough ? (
          <>
            <Group gap="xs">
              {best.slots.map((s, i) => (
                <Badge key={`${s.weekday}-${s.hour}`} size="lg" variant={i === 0 ? 'filled' : 'light'}>
                  {weekdayName(t, s.weekday)} · {hourLabel(s.hour)}
                </Badge>
              ))}
            </Group>
            <Text size="xs" c="dimmed">
              {t('webSocialSuite.insights.bestTimeHelp', { n: best.basedOnPosts, tz: data.timezone })}
            </Text>
            <Group gap={6} align="flex-end" wrap="nowrap" mt={4} style={{ height: 72 }}>
              {best.byWeekday.map((v, i) => (
                <Stack key={WEEKDAY_KEYS[i]} gap={2} align="center" style={{ flex: 1 }} justify="flex-end" h="100%">
                  <div
                    title={v === null ? '' : String(v)}
                    style={{
                      width: '100%',
                      maxWidth: 36,
                      height: `${Math.max(4, Math.round(((v ?? 0) / peak) * 48))}px`,
                      borderRadius: 4,
                      background: v === null ? cssVar.bg.hover : cssVar.brand.instagram,
                      opacity: v === null ? 1 : 0.35 + 0.65 * ((v ?? 0) / peak),
                    }}
                  />
                  <Text size="xs" c="dimmed">
                    {weekdayName(t, i).slice(0, 3)}
                  </Text>
                </Stack>
              ))}
            </Group>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            {t('webSocialSuite.insights.bestTimeNotYet', { n: best.basedOnPosts })}
          </Text>
        )}
      </Stack>
    </Card>
  );
}

/**
 * Social Media → Insights: Facebook Page insights and Instagram insights in one place:
 * followers, reach, views, engagement, best time to post, top posts, and what posts brought in.
 */
export function SocialInsights({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [days, setDays] = useState('28');
  const [metric, setMetric] = useState<Metric>('reach');
  const key = ['social-insights', days];
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => SocialService.insights.get(Number(days)),
    staleTime: 5 * 60_000,
  });
  const refresh = useMutation({
    mutationFn: () => SocialService.insights.refresh(Number(days)),
    onSuccess: (fresh) => {
      queryClient.setQueryData(key, fresh);
      notifications.show({ color: 'green', message: t('webSocialSuite.insights.refreshed') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  if (isLoading) {
    return (
      <Center py="xl">
        <Stack align="center" gap="xs">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            {t('webSocialSuite.insights.loading')}
          </Text>
        </Stack>
      </Center>
    );
  }
  if (error || !data) {
    return (
      <Alert color="red" title={t('webSocialSuite.insights.loadFailed')}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{(error as Error | null)?.message}</Text>
          <Button size="xs" variant="light" onClick={() => refetch()}>
            {t('webSocialSuite.tryAgain')}
          </Button>
        </Stack>
      </Alert>
    );
  }
  if (!data.connected) {
    return (
      <Card withBorder radius="md" p="xl">
        <Stack align="center" gap="xs">
          <Title order={4}>{t('webSocialSuite.insights.emptyTitle')}</Title>
          <Text size="sm" c="dimmed" ta="center" maw={520}>
            {t('webSocialSuite.insights.emptyText')}
          </Text>
          <Button onClick={onOpenSettings}>{t('webSocialSuite.connectAccounts')}</Button>
        </Stack>
      </Card>
    );
  }

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <div>
          <Title order={4}>{t('webSocialSuite.insights.title')}</Title>
          <Text size="xs" c="dimmed">
            {t('webSocialSuite.insights.subtitle', {
              from: dayjs(data.range.from).format('D MMM'),
              to: dayjs(data.range.to).format('D MMM'),
            })}
          </Text>
        </div>
        <Group gap="xs">
          <SegmentedControl
            size="xs"
            value={days}
            onChange={setDays}
            data={[
              { value: '7', label: t('webSocialSuite.daysN', { n: 7 }) },
              { value: '28', label: t('webSocialSuite.daysN', { n: 28 }) },
              { value: '90', label: t('webSocialSuite.daysN', { n: 90 }) },
            ]}
          />
          <Button
            size="xs"
            variant="light"
            leftSection={<IconRefresh size={14} />}
            loading={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {t('webSocialSuite.insights.refresh')}
          </Button>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
        <Stat label={t('webSocialSuite.insights.followers')} value={count(data.totals.followers)} hint={t('webSocialSuite.insights.newN', { n: count(data.totals.newFollowers) })} />
        <Stat label={t('webSocialSuite.insights.reach')} value={count(data.totals.reach)} />
        <Stat label={t('webSocialSuite.insights.views')} value={count(data.totals.views)} />
        <Stat label={t('webSocialSuite.insights.engagement')} value={count(data.totals.engagement)} />
        <Stat label={t('webSocialSuite.insights.enquiries')} value={count(data.attribution.enquiries)} hint={t('webSocialSuite.insights.clicksN', { n: count(data.attribution.clicks) })} />
        <Stat label={t('webSocialSuite.insights.sales')} value={count(data.attribution.won)} hint={data.attribution.revenue ? money(data.attribution.revenue) : undefined} />
      </SimpleGrid>

      {data.accounts
        .filter((a) => a.error)
        .map((a) => (
          <Alert key={a.instanceId} color="orange" icon={<IconInfoCircle size={16} />} title={a.name}>
            {a.error}
          </Alert>
        ))}

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" mb="xs">
          <Title order={5}>{t('webSocialSuite.insights.trend')}</Title>
          <SegmentedControl
            size="xs"
            value={metric}
            onChange={(v) => setMetric(v as Metric)}
            data={[
              { value: 'reach', label: t('webSocialSuite.insights.reach') },
              { value: 'views', label: t('webSocialSuite.insights.views') },
              { value: 'engagement', label: t('webSocialSuite.insights.engagement') },
              { value: 'newFollowers', label: t('webSocialSuite.insights.newFollowers') },
            ]}
          />
        </Group>
        <TrendChart accounts={data.accounts} metric={metric} />
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card withBorder radius="md" p="md">
          <Title order={5} mb="xs">
            {t('webSocialSuite.insights.byAccount')}
          </Title>
          <ScrollArea>
            <Table verticalSpacing={6} miw={460}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSocialSuite.insights.account')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.followers')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.reach')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.engagement')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.visits')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.accounts.map((a) => (
                  <Table.Tr key={a.instanceId}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <ChannelIcon channel={a.channel} size={16} />
                        <Text size="sm" lineClamp={1}>
                          {a.name}
                        </Text>
                      </Group>
                    </Table.Td>
                    <Table.Td ta="right">
                      {count(a.followers)}
                      {a.newFollowers ? (
                        <Text span size="xs" c="teal">
                          {' '}
                          +{count(a.newFollowers)}
                        </Text>
                      ) : null}
                    </Table.Td>
                    <Table.Td ta="right">{count(a.reach)}</Table.Td>
                    <Table.Td ta="right">{count(a.engagement)}</Table.Td>
                    <Table.Td ta="right">{count(a.visits)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          <Text size="xs" c="dimmed" mt="xs">
            {t('webSocialSuite.insights.reachNote')}
          </Text>
        </Card>
        <BestTimeCard data={data} />
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Title order={5} mb="xs">
          {t('webSocialSuite.insights.topPosts')}
        </Title>
        {data.topPosts.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSocialSuite.insights.noPosts')}
          </Text>
        ) : (
          <ScrollArea>
            <Table verticalSpacing={6} miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSocialSuite.insights.post')}</Table.Th>
                  <Table.Th>{t('webSocialSuite.insights.posted')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.reach')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.likes')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.comments')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.shares')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.saves')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.topPosts.map((p) => (
                  <Table.Tr key={`${p.channel}-${p.id}`}>
                    <Table.Td maw={320}>
                      <Group gap={6} wrap="nowrap">
                        <ChannelIcon channel={p.channel} size={16} />
                        {p.permalink ? (
                          <Anchor href={p.permalink} target="_blank" rel="noreferrer" size="sm" lineClamp={1}>
                            {p.caption || t('webSocialSuite.insights.noCaption')}
                          </Anchor>
                        ) : (
                          <Text size="sm" lineClamp={1}>
                            {p.caption || t('webSocialSuite.insights.noCaption')}
                          </Text>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {p.postedAt ? dayjs(p.postedAt).format('D MMM, h A') : '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">{count(p.reach)}</Table.Td>
                    <Table.Td ta="right">{count(p.likes)}</Table.Td>
                    <Table.Td ta="right">{count(p.comments)}</Table.Td>
                    <Table.Td ta="right">{count(p.shares)}</Table.Td>
                    <Table.Td ta="right">{p.channel === 'instagram' ? count(p.saves) : '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      <Card withBorder radius="md" p="md">
        <Title order={5}>{t('webSocialSuite.insights.leadsTitle')}</Title>
        <Text size="xs" c="dimmed" mb="xs">
          {t('webSocialSuite.insights.leadsHelp')}
        </Text>
        {data.attribution.posts.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSocialSuite.insights.leadsEmpty')}
          </Text>
        ) : (
          <ScrollArea>
            <Table verticalSpacing={6} miw={520}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSocialSuite.insights.post')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.clicks')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.enquiries')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.sales')}</Table.Th>
                  <Table.Th ta="right">{t('webSocialSuite.insights.revenue')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.attribution.posts.map((p) => (
                  <Table.Tr key={p.postId}>
                    <Table.Td maw={320}>
                      <Text size="sm" lineClamp={1}>
                        {p.caption || t('webSocialSuite.insights.noCaption')}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">{count(p.clicks)}</Table.Td>
                    <Table.Td ta="right">{count(p.enquiries)}</Table.Td>
                    <Table.Td ta="right">{count(p.won)}</Table.Td>
                    <Table.Td ta="right">{p.revenue ? money(p.revenue) : '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      <Text size="xs" c="dimmed">
        {t('webSocialSuite.insights.updated', { time: dayjs(data.generatedAt).format('D MMM, h:mm A') })}
      </Text>
    </Stack>
  );
}
