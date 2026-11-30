'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Badge, Box, Button, Card, Grid, Group, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconExternalLink, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { LocalPagesService, type LocalInput, type LocalPage } from '@/services/local-pages.service';
import { SitesService, siteUrl } from '@/services/sites.service';
import { GoogleBadge, LocalIssues } from '@/components/website/local/LocalIssues';

/** G9.5: one local page — the owner's words, the Google checks, and approval. */
export default function LocalPageEditor() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: page } = useQuery({ queryKey: ['local-page', id], queryFn: () => LocalPagesService.get(id) });
  const { data: mine } = useQuery({ queryKey: ['my-site'], queryFn: () => SitesService.get() });
  const [draft, setDraft] = useState<LocalInput>({});
  useEffect(() => setDraft({}), [page?.updatedAt]);
  const v = { ...(page ?? ({} as LocalPage)), ...draft } as LocalPage;
  const dirty = Object.keys(draft).length > 0;
  const set = <K extends keyof LocalInput>(k: K, value: LocalInput[K]) => setDraft((d) => ({ ...d, [k]: value }));

  const setPage = (p: LocalPage) => {
    queryClient.setQueryData(['local-page', id], p);
    void queryClient.invalidateQueries({ queryKey: ['local-pages'] });
  };
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const save = useMutation({
    mutationFn: () => LocalPagesService.update(id, draft),
    onSuccess: (p) => {
      setPage(p);
      notifications.show({ color: 'green', message: t('webLocal.saved') });
    },
    onError,
  });
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await LocalPagesService.update(id, draft);
      return LocalPagesService.publish(id);
    },
    onSuccess: setPage,
    onError,
  });
  const unpublish = useMutation({ mutationFn: () => LocalPagesService.unpublish(id), onSuccess: setPage, onError });
  const remove = useMutation({
    mutationFn: () => LocalPagesService.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['local-pages'] });
      router.push('/dashboard/website/local');
    },
    onError,
  });

  if (!page) return null;
  const subdomain = mine?.site?.site.subdomain;
  const liveUrl = subdomain && page.status === 'published' ? siteUrl(subdomain, page.path) : null;
  const faqs = v.faqs ?? [];

  return (
    <Box maw={1200}>
      <Group justify="space-between" mb="xs" wrap="wrap">
        <Button component={Link} href="/dashboard/website/local" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />}>
          {t('webLocal.back')}
        </Button>
        <Group gap="xs">
          <Badge variant="light" color={page.status === 'published' ? 'teal' : 'gray'}>
            {page.status === 'published' ? t('webLocal.live') : t('webLocal.draft')}
          </Badge>
          <GoogleBadge page={page} />
          {liveUrl && (
            <Button component="a" href={liveUrl} target="_blank" rel="noopener noreferrer" size="xs" variant="subtle" rightSection={<IconExternalLink size={14} />}>
              {t('webLocal.view')}
            </Button>
          )}
          <Button size="xs" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webLocal.save')}
          </Button>
        </Group>
      </Group>

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Stack gap="sm">
            <TextInput label={t('webLocal.pageTitle')} maxLength={160} value={v.title ?? ''} onChange={(e) => set('title', e.currentTarget.value)} />
            <Textarea
              label={t('webLocal.intro')}
              description={t('webLocal.introHelp')}
              autosize
              minRows={4}
              maxLength={4000}
              value={v.intro ?? ''}
              onChange={(e) => set('intro', e.currentTarget.value)}
            />
            <Textarea
              label={t('webLocal.localWork')}
              description={t('webLocal.localWorkHelp')}
              autosize
              minRows={3}
              maxLength={4000}
              value={v.localWork ?? ''}
              onChange={(e) => set('localWork', e.currentTarget.value)}
            />
            <Textarea
              label={t('webLocal.delivery')}
              description={t('webLocal.deliveryHelp')}
              autosize
              minRows={2}
              maxLength={1500}
              value={v.deliveryNote ?? ''}
              onChange={(e) => set('deliveryNote', e.currentTarget.value)}
            />
            <Text fw={500} size="sm">
              {t('webLocal.faqs')}
            </Text>
            {faqs.map((f, i) => (
              <Card key={i} withBorder radius="sm" p="xs">
                <Group align="flex-start" wrap="nowrap" gap="xs">
                  <Stack gap={4} style={{ flex: 1 }}>
                    <TextInput
                      size="xs"
                      placeholder={t('webLocal.question')}
                      aria-label={t('webLocal.question')}
                      maxLength={200}
                      value={f.q}
                      onChange={(e) => set('faqs', faqs.map((x, j) => (j === i ? { ...x, q: e.currentTarget.value } : x)))}
                    />
                    <Textarea
                      size="xs"
                      placeholder={t('webLocal.answer')}
                      aria-label={t('webLocal.answer')}
                      autosize
                      minRows={2}
                      maxLength={1000}
                      value={f.a}
                      onChange={(e) => set('faqs', faqs.map((x, j) => (j === i ? { ...x, a: e.currentTarget.value } : x)))}
                    />
                  </Stack>
                  <ActionIcon variant="subtle" color="red" aria-label={t('webLocal.delete')} onClick={() => set('faqs', faqs.filter((_, j) => j !== i))}>
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              </Card>
            ))}
            {faqs.length < 8 ? (
              <Button variant="subtle" size="xs" w="fit-content" leftSection={<IconPlus size={14} />} onClick={() => set('faqs', [...faqs, { q: '', a: '' }])}>
                {t('webLocal.addFaq')}
              </Button>
            ) : null}
          </Stack>
        </Grid.Col>

        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack gap="md">
            <Card withBorder radius="md" p="md">
              <Stack gap="xs">
                <Text fw={600}>{t('webLocal.checks')}</Text>
                <Text size="xs" c="dimmed">
                  {t('webLocal.words', { n: page.ownWords })} · {t('webLocal.cityLine', { enquiries: page.proof.enquiries, customers: page.proof.customers })}
                </Text>
                {page.indexable ? (
                  <Text size="sm" c="teal">
                    {t('webLocal.checksOk')}
                  </Text>
                ) : (
                  <>
                    <LocalIssues issues={page.issues} />
                    <Text size="xs" c="dimmed">
                      {t('webLocal.checksNo')}
                    </Text>
                  </>
                )}
              </Stack>
            </Card>
            <Card withBorder radius="md" p="md">
              <Stack gap="xs">
                {page.status === 'draft' ? (
                  <Button loading={publish.isPending} onClick={() => publish.mutate()}>
                    {t('webLocal.publish')}
                  </Button>
                ) : (
                  <Button variant="default" loading={unpublish.isPending} onClick={() => unpublish.mutate()}>
                    {t('webLocal.unpublish')}
                  </Button>
                )}
                {page.status === 'published' ? (
                  <Text size="xs" c="dimmed">
                    {t('webLocal.numbers', { views: page.views, clicks: page.whatsappClicks, enquiries: page.enquiries })}
                  </Text>
                ) : null}
                <Button variant="subtle" color="red" leftSection={<IconTrash size={14} />} loading={remove.isPending} onClick={() => remove.mutate()}>
                  {t('webLocal.delete')}
                </Button>
              </Stack>
            </Card>
          </Stack>
        </Grid.Col>
      </Grid>
    </Box>
  );
}
