'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Card,
  Center,
  Group,
  Loader,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import dayjs from 'dayjs';
import {
  PerformanceTotals,
  SOCIAL_CHANNEL_LABEL,
  SocialService,
} from '@/services/social.service';
import { useT } from '@/i18n/app';
import { ChannelIcon } from './SocialPostComposer';
import { SocialAuditCard, SocialBriefCard } from './SocialGrowthCards';
import { SocialReviewsCard } from './SocialReviewsCard';

const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
const count = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('en-IN').format(n);

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size={strong ? 'xl' : 'lg'} c={strong ? 'primary' : undefined}>
        {value}
      </Text>
    </Card>
  );
}

/**
 * Social Media → Performance: what posts brought in. Enquiries and sales come from tracked
 * WhatsApp links; reach from the Instagram insights sync.
 */
export function SocialPerformance() {
  const { t } = useT();
  const [days, setDays] = useState('30');
  const { data, isLoading, error } = useQuery({
    queryKey: ['social-performance', days],
    queryFn: () => SocialService.performance(Number(days)),
  });

  const totalsRow = (row: PerformanceTotals, withPosts = true) => (
    <>
      {withPosts && <Table.Td ta="right">{count(row.posts)}</Table.Td>}
      <Table.Td ta="right">{row.reach ? count(row.reach) : '—'}</Table.Td>
      <Table.Td ta="right">{count(row.clicks)}</Table.Td>
      <Table.Td ta="right">{count(row.enquiries)}</Table.Td>
      <Table.Td ta="right">{count(row.won)}</Table.Td>
      <Table.Td ta="right" fw={600}>
        {money(row.revenue)}
      </Table.Td>
    </>
  );
  const head = (first: string, withPosts = true) => (
    <Table.Thead>
      <Table.Tr>
        <Table.Th>{first}</Table.Th>
        {withPosts && <Table.Th ta="right">{t('webMore.social.perfPosts')}</Table.Th>}
        <Table.Th ta="right">{t('webMore.social.perfReach')}</Table.Th>
        <Table.Th ta="right">{t('webMore.social.perfClicks')}</Table.Th>
        <Table.Th ta="right">{t('webMore.social.perfEnquiries')}</Table.Th>
        <Table.Th ta="right">{t('webMore.social.perfWon')}</Table.Th>
        <Table.Th ta="right">{t('webMore.social.perfRevenue')}</Table.Th>
      </Table.Tr>
    </Table.Thead>
  );
  const formatName = (format: string, label: string | null) =>
    label ?? (format === 'own' ? t('webMore.social.perfOwn') : format === 'ai_other' ? t('webMore.social.perfAiOther') : format);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Title order={4}>{t('webMore.social.perfTitle')}</Title>
          <Text size="sm" c="dimmed" maw={720}>
            {t('webMore.social.perfHelp')}
          </Text>
        </div>
        <SegmentedControl
          value={days}
          onChange={setDays}
          data={['7', '30', '90'].map((d) => ({ value: d, label: t('webMore.social.perfDays', { n: d }) }))}
        />
      </Group>

      <SocialBriefCard />
      <SocialAuditCard />
      <SocialReviewsCard />

      {isLoading && (
        <Center py="xl">
          <Loader />
        </Center>
      )}
      {error && <Alert color="red">{(error as Error).message}</Alert>}

      {data && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
            <Stat label={t('webMore.social.perfPosts')} value={count(data.totals.posts)} />
            <Stat label={t('webMore.social.perfReach')} value={data.totals.reach ? count(data.totals.reach) : '—'} />
            <Stat label={t('webMore.social.perfClicks')} value={count(data.totals.clicks)} />
            <Stat label={t('webMore.social.perfEnquiries')} value={count(data.totals.enquiries)} strong />
            <Stat label={t('webMore.social.perfWon')} value={count(data.totals.won)} />
            <Stat label={t('webMore.social.perfRevenue')} value={money(data.totals.revenue)} strong />
          </SimpleGrid>

          {!data.hasInstagramInsights && (
            <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} p="xs">
              <Text size="xs">{t('webMore.social.perfNoInsights')}</Text>
            </Alert>
          )}

          {(
            [
              ['webMore.social.perfWebsite', data.website],
              ['webMore.social.perfOwnWebsite', data.ownWebsite],
            ] as const
          ).map(([label, row]) =>
            row && (row.enquiries > 0 || row.won > 0) ? (
              <Card key={label} withBorder radius="md" p="sm">
                <Group gap="xs">
                  <Badge variant="light">{t(label)}</Badge>
                  <Text size="sm">
                    {t('webMore.social.perfWebsiteLine', {
                      e: count(row.enquiries),
                      w: count(row.won),
                      r: money(row.revenue),
                    })}
                  </Text>
                </Group>
              </Card>
            ) : null,
          )}

          {data.posts.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webMore.social.perfEmpty')}
            </Text>
          ) : (
            <>
              <SimpleGrid cols={{ base: 1, xl: 2 }} spacing="md">
                <Card withBorder radius="md" p="sm">
                  <Text fw={600} size="sm" mb="xs">
                    {t('webMore.social.perfByChannel')}
                  </Text>
                  <Table.ScrollContainer minWidth={520}>
                    <Table verticalSpacing={6} fz="sm">
                      {head('')}
                      <Table.Tbody>
                        {data.byChannel.map((row) => (
                          <Table.Tr key={row.channel}>
                            <Table.Td>
                              <Group gap={6} wrap="nowrap">
                                <ChannelIcon channel={row.channel} />
                                {SOCIAL_CHANNEL_LABEL[row.channel] ?? row.channel}
                              </Group>
                            </Table.Td>
                            {totalsRow(row)}
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                </Card>
                <Card withBorder radius="md" p="sm">
                  <Text fw={600} size="sm" mb="xs">
                    {t('webMore.social.perfByFormat')}
                  </Text>
                  <Table.ScrollContainer minWidth={520}>
                    <Table verticalSpacing={6} fz="sm">
                      {head('')}
                      <Table.Tbody>
                        {data.byFormat.map((row) => (
                          <Table.Tr key={row.format}>
                            <Table.Td>{formatName(row.format, row.label)}</Table.Td>
                            {totalsRow(row)}
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                </Card>
              </SimpleGrid>

              <Card withBorder radius="md" p="sm">
                <Text fw={600} size="sm" mb="xs">
                  {t('webMore.social.perfPostList')}
                </Text>
                <Table.ScrollContainer minWidth={760}>
                  <Table verticalSpacing={6} fz="sm" highlightOnHover>
                    {head('', false)}
                    <Table.Tbody>
                      {data.posts.map((post) => (
                        <Table.Tr key={post.postId}>
                          <Table.Td maw={360}>
                            <Text size="sm" lineClamp={2}>
                              {post.caption}
                            </Text>
                            <Group gap={6} mt={2}>
                              <Text size="xs" c="dimmed">
                                {post.publishedAt ? dayjs(post.publishedAt).format('D MMM') : ''}
                              </Text>
                              {post.channels.map((c) =>
                                c.permalink ? (
                                  <Anchor
                                    key={c.channel}
                                    href={c.permalink}
                                    target="_blank"
                                    rel="noopener"
                                    aria-label={`${t('webMore.social.perfOpen')} ${SOCIAL_CHANNEL_LABEL[c.channel]}`}
                                  >
                                    <ChannelIcon channel={c.channel} size={14} />
                                  </Anchor>
                                ) : (
                                  <ChannelIcon key={c.channel} channel={c.channel} size={14} />
                                ),
                              )}
                            </Group>
                          </Table.Td>
                          {totalsRow(post.totals, false)}
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
            </>
          )}
        </>
      )}
    </Stack>
  );
}
