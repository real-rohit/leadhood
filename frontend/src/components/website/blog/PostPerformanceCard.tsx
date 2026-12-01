'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Card, List, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { Bar, BarChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService } from '@/services/blog.service';

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700}>{value}</Text>
    </div>
  );
}

const axis = { fontSize: 11, fill: 'var(--mantine-color-dimmed)' };
const tooltipStyle = {
  background: 'var(--mantine-color-body)',
  border: '1px solid var(--mantine-color-default-border)',
  borderRadius: 6,
  fontSize: 12,
};

/**
 * G10.7: how one post is doing — Google clicks by week, its place on Google for the focus
 * keyphrase by week (two charts, never one with two scales), its results, and its links.
 */
export function PostPerformanceCard({ postId }: { postId: string }) {
  const { t } = useT();
  const { data } = useQuery({ queryKey: ['blog-performance', postId], queryFn: () => BlogService.performance(postId), staleTime: 5 * 60_000 });
  if (!data) return null;
  const weeks = data.weeks.map((w) => ({ ...w, label: dayjs(w.week).format('D MMM') }));
  const hasClicks = weeks.some((w) => w.impressions > 0);
  const hasPosition = weeks.some((w) => w.keyphrasePosition !== null);
  const change = data.clicksPrev4 ? Math.round(((data.clicksLast4 - data.clicksPrev4) / data.clicksPrev4) * 100) : null;
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Text fw={600}>{t('webBlogHealth.postTitle')}</Text>
        <SimpleGrid cols={2} spacing="xs">
          <Stat
            label={t('webBlogHealth.clicks4')}
            value={
              <>
                {data.clicksLast4}
                {change !== null ? (
                  <Text span size="xs" c={change < 0 ? 'red' : 'teal'} ml={6}>
                    {change > 0 ? '+' : ''}
                    {change}%
                  </Text>
                ) : null}
              </>
            }
          />
          <Stat label={t('webBlog.colViews')} value={data.views} />
          <Stat label={t('webBlog.colEnquiries')} value={data.enquiries} />
          <Stat label={t('webBlogSearch.colSales')} value={data.sales} />
        </SimpleGrid>
        {hasClicks ? (
          <div>
            <Text size="xs" fw={600} mb={4}>
              {t('webBlogHealth.clicksByWeek')}
            </Text>
            <ResponsiveContainer width="100%" height={110}>
              <BarChart data={weeks} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                <YAxis tick={axis} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--mantine-color-default-hover)' }} formatter={(v) => [v, t('webBlogHealth.clicks')]} />
                <Bar dataKey="clicks" fill="var(--mantine-primary-color-filled)" radius={[4, 4, 0, 0]} maxBarSize={14} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webBlogHealth.noGoogle')}
          </Text>
        )}
        {data.keyphrase ? (
          hasPosition ? (
            <div>
              <Text size="xs" fw={600} mb={4}>
                {t('webBlogHealth.positionByWeek', { keyphrase: data.keyphrase })}
              </Text>
              <ResponsiveContainer width="100%" height={110}>
                <LineChart data={weeks} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  {/* 1 = top of Google, so the best place is at the top. */}
                  <YAxis reversed domain={[1, 'dataMax']} tick={axis} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [v, t('webBlogHealth.place')]} />
                  <Line
                    type="monotone"
                    dataKey="keyphrasePosition"
                    stroke="var(--mantine-primary-color-filled)"
                    strokeWidth={2}
                    dot={{ r: 4, strokeWidth: 2, fill: 'var(--mantine-color-body)' }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : hasClicks ? (
            <Text size="xs" c="dimmed">
              {t('webBlogHealth.notShownFor', { keyphrase: data.keyphrase })}
            </Text>
          ) : null
        ) : null}
        {data.sameKeyphrase.length ? (
          <Alert color="orange" variant="light" p="xs" icon={<IconAlertTriangle size={16} />}>
            <Text size="xs">{t('webBlogHealth.sameKeyphrase')}</Text>
            {data.sameKeyphrase.map((p) => (
              <Anchor key={p.id} component={Link} href={`/dashboard/website/blog/${p.id}`} size="xs" display="block">
                {p.title}
              </Anchor>
            ))}
          </Alert>
        ) : null}
        <div>
          <Text size="xs" fw={600}>
            {t('webBlogHealth.links', { in: data.links.in.length, own: data.links.outInternal, other: data.links.outExternal })}
          </Text>
          {data.links.in.length ? (
            <List size="xs" mt={2}>
              {data.links.in.slice(0, 5).map((p) => (
                <List.Item key={p.id}>
                  <Anchor component={Link} href={`/dashboard/website/blog/${p.id}`} size="xs">
                    {p.title}
                  </Anchor>
                </List.Item>
              ))}
            </List>
          ) : (
            <Text size="xs" c="orange">
              {t('webBlogHealth.noLinksIn')}
            </Text>
          )}
        </div>
      </Stack>
    </Card>
  );
}
