'use client';

import React from 'react';
import Link from 'next/link';
import { Anchor, Badge, Card, Group, List, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconLinkOff, IconTrendingDown, IconTargetArrow, IconUnlink } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { BlogHealth } from '@/services/blog.service';

const postLink = (p: { id: string; title: string }) => (
  <Anchor component={Link} href={`/dashboard/website/blog/${p.id}`} size="sm">
    {p.title}
  </Anchor>
);

/**
 * G10.7: older posts that need work — losing clicks, set to the same keyphrase as another post
 * (Google's own "competing" pairs are in the search card), and not linked from any other post.
 */
export function BlogHealthCard({ health }: { health: BlogHealth }) {
  const { t } = useT();
  const competing = health.competing.filter((c) => c.source === 'keyphrase');
  const broken = health.broken?.links ?? [];
  if (!health.decay.length && !competing.length && !health.orphans.length && !broken.length) return null;
  return (
    <Card withBorder radius="md" p="md" mb="md">
      <Title order={4}>{t('webBlogHealth.title')}</Title>
      <Text size="xs" c="dimmed" mb="sm">
        {t('webBlogHealth.help')}
      </Text>
      <SimpleGrid cols={{ base: 1, md: broken.length ? 4 : 3 }} spacing="md">
        {health.decay.length ? (
          <Stack gap={4}>
            <Group gap={6}>
              <IconTrendingDown size={16} />
              <Text size="sm" fw={600}>
                {t('webBlogHealth.decay')}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webBlogHealth.decayHelp')}
            </Text>
            <List size="sm" spacing={4}>
              {health.decay.slice(0, 5).map((d) => (
                <List.Item key={d.id}>
                  {postLink(d)}{' '}
                  <Text span size="xs" c="dimmed">
                    {t('webBlogHealth.decayRow', { before: d.clicksBefore, now: d.clicksNow, change: d.change })}
                  </Text>
                </List.Item>
              ))}
            </List>
          </Stack>
        ) : null}
        {competing.length ? (
          <Stack gap={4}>
            <Group gap={6}>
              <IconTargetArrow size={16} />
              <Text size="sm" fw={600}>
                {t('webBlogHealth.competing')}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webBlogHealth.competingHelp')}
            </Text>
            {competing.slice(0, 5).map((c) => (
              <div key={c.query}>
                <Badge size="xs" variant="light" color="grape" tt="none">
                  “{c.query}”
                </Badge>
                <List size="sm" spacing={2} mt={2}>
                  {c.posts.map((p) => (
                    <List.Item key={p.id}>{postLink(p)}</List.Item>
                  ))}
                </List>
              </div>
            ))}
          </Stack>
        ) : null}
        {health.orphans.length ? (
          <Stack gap={4}>
            <Group gap={6}>
              <IconLinkOff size={16} />
              <Text size="sm" fw={600}>
                {t('webBlogHealth.orphans')}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webBlogHealth.orphansHelp')}
            </Text>
            <List size="sm" spacing={4}>
              {health.orphans.slice(0, 8).map((p) => (
                <List.Item key={p.id}>{postLink(p)}</List.Item>
              ))}
            </List>
          </Stack>
        ) : null}
        {broken.length ? (
          <Stack gap={4}>
            <Group gap={6}>
              <IconUnlink size={16} />
              <Text size="sm" fw={600}>
                {t('webBlogHealth.broken')}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webBlogHealth.brokenHelp')}
            </Text>
            <List size="sm" spacing={4}>
              {broken.slice(0, 8).map((b) => (
                <List.Item key={b.postId + b.url}>
                  {postLink({ id: b.postId, title: b.title })}
                  <Text size="xs" c="dimmed" style={{ wordBreak: 'break-all' }}>
                    {b.url} · {b.status ? t('webBlogHealth.brokenStatus', { n: b.status }) : t('webBlogHealth.brokenGone')}
                  </Text>
                </List.Item>
              ))}
            </List>
          </Stack>
        ) : null}
      </SimpleGrid>
    </Card>
  );
}
