'use client';

import React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Card, Group, Paper, ScrollArea, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type BlogPlan, type PostState, type RefreshReason } from '@/services/blog.service';

const STATE_COLOR: Record<PostState, string> = { draft: 'gray', scheduled: 'blue', published: 'teal' };

/** One line saying why a post may need a refresh (G9.3). */
export function useRefreshText() {
  const { t } = useT();
  return (r: RefreshReason) =>
    r.kind === 'clicks'
      ? t('webBlogPlan.reasonClicks', { before: r.before, now: r.now })
      : r.kind === 'product'
        ? t('webBlogPlan.reasonProduct', { product: r.product, date: dayjs(r.changedAt).format('D MMM') })
        : t('webBlogPlan.reasonAge', { months: r.months });
}

/** G9.3: the blog's weeks, a posts-a-week target, and the weeks that still need a post. */
export function BlogCalendar({ plan }: { plan: BlogPlan }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const setTarget = useMutation({
    mutationFn: (n: number) => BlogService.setTarget(n),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['blog-plan'] }),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const shortWeeks = plan.weeks.filter((w) => w.short).length;

  return (
    <Card withBorder radius="md" p="md" mb="md">
      <Group justify="space-between" align="flex-start" mb="sm" wrap="wrap">
        <div>
          <Title order={4}>{t('webBlogPlan.title')}</Title>
          <Text size="sm" c="dimmed">
            {plan.postsPerWeek
              ? shortWeeks
                ? t('webBlogPlan.short', { n: shortWeeks })
                : t('webBlogPlan.onTrack')
              : t('webBlogPlan.noTarget')}
          </Text>
        </div>
        <div>
          <Text size="xs" c="dimmed" mb={4}>
            {t('webBlogPlan.target')}
          </Text>
          <SegmentedControl
            size="xs"
            value={String(plan.postsPerWeek)}
            onChange={(v) => setTarget.mutate(Number(v))}
            data={[
              { value: '0', label: t('webBlogPlan.off') },
              { value: '1', label: '1' },
              { value: '2', label: '2' },
              { value: '3', label: '3' },
            ]}
          />
        </div>
      </Group>
      <ScrollArea type="auto" offsetScrollbars>
        <Group gap="xs" wrap="nowrap" align="stretch">
          {plan.weeks.map((w) => (
            <Paper
              key={w.start}
              withBorder
              radius="sm"
              p="xs"
              miw={130}
              w={130}
              bg={w.current ? 'var(--mantine-color-default-hover)' : undefined}
              style={w.short ? { borderStyle: 'dashed', borderColor: 'var(--mantine-color-orange-filled)' } : undefined}
            >
              <Text size="xs" fw={600} c={w.current ? undefined : 'dimmed'}>
                {w.current ? t('webBlogPlan.thisWeek') : dayjs(w.start).format('D MMM')}
              </Text>
              <Stack gap={4} mt={4}>
                {w.posts.map((p) => (
                  <Link key={p.id} href={`/dashboard/website/blog/${p.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                    <Group gap={4} wrap="nowrap">
                      <Badge size="xs" circle color={STATE_COLOR[p.state]} aria-label={p.state}>
                        {' '}
                      </Badge>
                      <Text size="xs" lineClamp={2}>
                        {p.title}
                      </Text>
                    </Group>
                  </Link>
                ))}
                {w.short ? (
                  <Text size="xs" c="orange">
                    {t('webBlogPlan.needsPost')}
                  </Text>
                ) : null}
              </Stack>
            </Paper>
          ))}
        </Group>
      </ScrollArea>
      {plan.unplanned.length ? (
        <Text size="xs" c="dimmed" mt="xs">
          {t('webBlogPlan.unplanned', { n: plan.unplanned.length })}
        </Text>
      ) : null}
    </Card>
  );
}
