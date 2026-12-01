'use client';

import React from 'react';
import Link from 'next/link';
import { Anchor, Badge, Card, Group, List, Stack, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import type { BlogSearch, PostSearch } from '@/services/blog.service';

/** G9.6: what to do next from Google's numbers: merge competing posts, write about missed searches. */
export function BlogSearchCard({ search }: { search: BlogSearch }) {
  const { t } = useT();
  if (!search.source) {
    return (
      <Card withBorder radius="md" p="md" mb="md">
        <Text size="sm" c="dimmed">
          {t('webBlogSearch.noData')}{' '}
          <Anchor component={Link} href="/dashboard/website/search" size="sm">
            {t('webBlogSearch.connect')}
          </Anchor>
        </Text>
      </Card>
    );
  }
  if (!search.merge.length && !search.write.length) return null;
  return (
    <Card withBorder radius="md" p="md" mb="md">
      <Title order={4}>{t('webBlogSearch.title')}</Title>
      <Text size="xs" c="dimmed" mb="sm">
        {search.source === 'platform' ? t('webBlogSearch.fromPlatform') : t('webBlogSearch.fromOwn')}
      </Text>
      <Stack gap="sm">
        {search.merge.map((m) => (
          <div key={m.query}>
            <Group gap={6}>
              <Badge size="xs" color="grape" variant="light">
                {t('webBlogSearch.merge')}
              </Badge>
              <Text size="sm" fw={600}>
                “{m.query}”
              </Text>
            </Group>
            <List size="sm" mt={4}>
              {m.posts.map((p) => (
                <List.Item key={p.id}>
                  <Anchor component={Link} href={`/dashboard/website/blog/${p.id}`} size="sm">
                    {p.title}
                  </Anchor>{' '}
                  <Text span size="xs" c="dimmed">
                    {t('webBlogSearch.shown', { n: p.impressions, pos: p.position })}
                  </Text>
                </List.Item>
              ))}
            </List>
            <Text size="xs" c="dimmed" mt={4}>
              {t('webBlogSearch.mergeHelp')}{' '}
              <Anchor component={Link} href="/dashboard/website/redirects" size="xs">
                {t('webBlogSearch.redirects')}
              </Anchor>
            </Text>
          </div>
        ))}
        {search.write.map((w) => (
          <Group key={w.query} gap={6} wrap="nowrap">
            <Badge size="xs" color="blue" variant="light">
              {t('webBlogSearch.write')}
            </Badge>
            <Text size="sm">
              “{w.query}”{' '}
              <Text span size="xs" c="dimmed">
                {t('webBlogSearch.shown', { n: w.impressions, pos: w.position })}
              </Text>
            </Text>
          </Group>
        ))}
        {search.write.length ? (
          <Text size="xs" c="dimmed">
            {t('webBlogSearch.writeHelp')}
          </Text>
        ) : null}
      </Stack>
    </Card>
  );
}

/** G9.6: one post's numbers on Google (editor side panel). */
export function PostSearchCard({ stats }: { stats: PostSearch | undefined }) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="md">
      <Text fw={600} mb={4}>
        {t('webBlogSearch.onGoogle')}
      </Text>
      {!stats ? (
        <Text size="xs" c="dimmed">
          {t('webBlogSearch.postNoData')}
        </Text>
      ) : (
        <Stack gap={6}>
          <Text size="sm">
            {t('webBlogSearch.postTotals', { clicks: stats.clicks, n: stats.impressions, pos: stats.position ?? '–' })}
          </Text>
          {stats.searches.length ? (
            <List size="xs" spacing={2}>
              {stats.searches.map((s) => (
                <List.Item key={s.query}>
                  {s.query}{' '}
                  <Text span size="xs" c="dimmed">
                    {t('webBlogSearch.searchLine', { clicks: s.clicks, n: s.impressions, pos: s.position })}
                  </Text>
                </List.Item>
              ))}
            </List>
          ) : null}
        </Stack>
      )}
    </Card>
  );
}
