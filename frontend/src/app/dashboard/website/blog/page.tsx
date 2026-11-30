'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Box, Button, Card, Group, Modal, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconPlus, IconSettings, IconWriting } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type BlogPostRow } from '@/services/blog.service';
import { StateBadge } from '@/components/website/blog/StateBadge';
import { BlogIdeas } from '@/components/website/blog/BlogIdeas';
import { BlogCalendar, useRefreshText } from '@/components/website/blog/BlogCalendar';
import { BlogSearchCard } from '@/components/website/blog/BlogSearchCard';
import { BlogHealthCard } from '@/components/website/blog/BlogHealthCard';
import { PublishingSettingsModal } from '@/components/website/blog/editor/PublishingSettingsModal';
import { ScoreBadge } from '@/components/website/blog/SeoPanel';
import { analyzePost, resolveSeoTemplate } from '@/lib/seo-analysis';
import { useAuthStore } from '@/store/auth.store';

/** G9.1: the blog of the business's Leadhood site. */
export default function BlogListPage() {
  const { t } = useT();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const { data: posts = [], isLoading } = useQuery({ queryKey: ['blog-posts'], queryFn: () => BlogService.list() });
  const { data: plan } = useQuery({ queryKey: ['blog-plan'], queryFn: () => BlogService.plan() });
  const [settingsOpen, setSettingsOpen] = useState(false);
  // G11.5: back from the Blogger sign-in at Google: say how it went and show the settings.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('blogger');
    if (!result) return;
    notifications.show(
      result === 'connected'
        ? { color: 'green', message: t('webBlogSite.bloggerConnected') }
        : { color: 'red', message: t(result === 'no_blog' ? 'webBlogSite.bloggerNoBlog' : 'webBlogSite.bloggerFailed') },
    );
    params.delete('blogger');
    window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    setSettingsOpen(true);
  }, [t]);
  // G10.7: older posts that need work, and links in and out of each live post.
  const { data: health } = useQuery({ queryKey: ['blog-health'], queryFn: () => BlogService.health(), staleTime: 5 * 60_000 });
  const refreshText = useRefreshText();
  const orgName = useAuthStore((st) => st.userProfile?.organizationName) ?? '';
  // G10.2: each post's SEO score, the same checks as the editor.
  const seoScore = (p: BlogPostRow) =>
    analyzePost({
      title: p.title,
      seoTitle: resolveSeoTemplate(p.seoTitle || '%title% %sep% %site%', { title: p.title, site: orgName, excerpt: p.excerpt ?? '' }),
      metaDescription: p.seoDescription || p.excerpt || '',
      slug: p.slug,
      html: p.bodyHtml,
      coverAlt: p.coverAlt,
      hasCover: Boolean(p.coverUrl),
      focusKeyphrase: p.focusKeyphrase ?? '',
      relatedKeyphrases: p.relatedKeyphrases,
      siteHost: null,
      otherKeyphrases: posts.filter((o) => o.id !== p.id && o.focusKeyphrase).map((o) => o.focusKeyphrase!),
    }).seo.score;
  const create = useMutation({
    mutationFn: () => BlogService.create({ title }),
    onSuccess: (post) => router.push(`/dashboard/website/blog/${post.id}`),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Group justify="space-between" align="flex-start" wrap="wrap" mb="md">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webBlog.title')}</Title>
          <Text c="dimmed">{t('webBlog.subtitle')}</Text>
        </div>
        <Group gap="xs">
          <Button variant="default" leftSection={<IconSettings size={16} />} onClick={() => setSettingsOpen(true)}>
            {t('webBlogPublish.settings')}
          </Button>
          <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>
            {t('webBlog.new')}
          </Button>
        </Group>
      </Group>

      {plan ? <BlogCalendar plan={plan} /> : null}
      {plan ? <BlogSearchCard search={plan.search} /> : null}
      {health ? <BlogHealthCard health={health} /> : null}
      <BlogIdeas />

      {isLoading ? null : posts.length === 0 ? (
        <Card withBorder radius="md" p="lg">
          <Group gap="sm" align="flex-start" wrap="nowrap">
            <IconWriting size={28} />
            <div>
              <Text fw={600}>{t('webBlog.empty')}</Text>
              <Text size="sm" c="dimmed">
                {t('webBlog.emptyHelp')}
              </Text>
            </div>
          </Group>
        </Card>
      ) : (
        <Card withBorder radius="md" p="sm">
          <Table.ScrollContainer minWidth={900}>
            <Table verticalSpacing={8} fz="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webBlog.colPost')}</Table.Th>
                  <Table.Th>{t('webBlog.colState')}</Table.Th>
                  <Table.Th>{t('webSeo.colScore')}</Table.Th>
                  <Table.Th ta="right">{t('webBlog.colViews')}</Table.Th>
                  <Table.Th ta="right">{t('webBlog.colClicks')}</Table.Th>
                  <Table.Th ta="right">{t('webBlogSearch.colGoogle')}</Table.Th>
                  <Table.Th ta="right">{t('webBlog.colEnquiries')}</Table.Th>
                  <Table.Th ta="right">{t('webBlogSearch.colSales')}</Table.Th>
                  <Table.Th ta="right">{t('webBlogHealth.colLinks')}</Table.Th>
                  <Table.Th>{t('webBlog.colUpdated')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {posts.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td>
                      <Link href={`/dashboard/website/blog/${p.id}`} style={{ color: 'inherit', fontWeight: 600 }}>
                        {p.title}
                      </Link>
                      <Text size="xs" c="dimmed">
                        {p.path} · {t('webBlog.minutes', { n: p.readingMinutes })}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <StateBadge post={p} />
                        {plan?.refresh[p.id] ? (
                          <Tooltip multiline w={260} label={plan.refresh[p.id].map(refreshText).join(' · ')}>
                            <Badge size="sm" variant="light" color="orange">
                              {t('webBlogPlan.needsRefresh')}
                            </Badge>
                          </Tooltip>
                        ) : null}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <ScoreBadge label={String(seoScore(p))} score={seoScore(p)} />
                    </Table.Td>
                    <Table.Td ta="right">{p.views}</Table.Td>
                    <Table.Td ta="right">{p.whatsappClicks}</Table.Td>
                    <Table.Td ta="right">{plan?.search.byPost[p.id]?.clicks ?? '–'}</Table.Td>
                    <Table.Td ta="right" fw={600}>
                      {p.enquiries}
                    </Table.Td>
                    <Table.Td ta="right">{p.sales}</Table.Td>
                    <Table.Td ta="right">
                      {health?.links[p.id] ? (
                        <Text span size="sm" c={health.links[p.id].in ? undefined : 'orange'}>
                          {health.links[p.id].in} / {health.links[p.id].outInternal + health.links[p.id].outExternal}
                        </Text>
                      ) : (
                        '–'
                      )}
                    </Table.Td>
                    <Table.Td>{dayjs(p.updatedAt).format('D MMM YYYY')}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Modal opened={creating} onClose={() => setCreating(false)} title={t('webBlog.new')}>
        <Stack gap="sm">
          <TextInput
            label={t('webBlog.postTitle')}
            placeholder={t('webBlog.titlePlaceholder')}
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && title.trim()) create.mutate();
            }}
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCreating(false)}>
              {t('app.cancel')}
            </Button>
            <Button disabled={!title.trim()} loading={create.isPending} onClick={() => create.mutate()}>
              {t('webBlog.startWriting')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <PublishingSettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </Box>
  );
}
