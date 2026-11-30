'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Card, Center, CopyButton, Grid, Group, Loader, Select, Stack, Switch, Text, TextInput, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCopy, IconExternalLink, IconEye, IconInbox, IconLayoutBoard, IconPlayerPause, IconRocket, IconTrash } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { isSocialApprover } from '@/services/social.service';
import { SitesService, type SiteBlock } from '@/services/sites.service';
import { LandingPagesService, SiteFormsService, type LandingCampaign, type LandingPage } from '@/services/site-forms.service';
import { BlockEditor } from '@/components/website/BlockEditor';

type Draft = Partial<Pick<LandingPage, 'title' | 'slug' | 'blocks' | 'campaign' | 'seo'>>;

/** Workstream D: one landing page — sections, campaign tags and its own publish. */
export default function LandingPageEditor() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data: page, isLoading, error } = useQuery({ queryKey: ['landing-page', id], queryFn: () => LandingPagesService.get(id) });
  const { data: forms } = useQuery({ queryKey: ['site-forms'], queryFn: () => SiteFormsService.list() });
  const [draft, setDraft] = useState<Draft>({});
  useEffect(() => setDraft({}), [page?.updatedAt]);
  const v = { ...(page ?? ({} as LandingPage)), ...draft } as LandingPage;
  const campaign: LandingCampaign = v.campaign ?? {};
  const dirty = Object.keys(draft).length > 0;
  const setCampaign = (patch: Partial<LandingCampaign>) => setDraft((d) => ({ ...d, campaign: { ...campaign, ...patch } }));

  const done = (p: LandingPage, message: string) => {
    queryClient.setQueryData(['landing-page', id], p);
    void queryClient.invalidateQueries({ queryKey: ['landing-pages'] });
    notifications.show({ color: 'green', message });
  };
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const save = useMutation({ mutationFn: () => LandingPagesService.update(id, draft), onSuccess: (p) => done(p, t('webSiteForms.saved')), onError });
  const publish = useMutation({
    mutationFn: async () => {
      if (dirty) await LandingPagesService.update(id, draft);
      return LandingPagesService.publish(id);
    },
    onSuccess: (p) => done(p, t('webSiteForms.landing.published')),
    onError,
  });
  const unpublish = useMutation({ mutationFn: () => LandingPagesService.unpublish(id), onSuccess: (p) => done(p, t('webSiteForms.landing.unpublished')), onError });
  const remove = useMutation({
    mutationFn: () => LandingPagesService.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['landing-pages'] });
      router.push('/dashboard/website/landing');
    },
    onError,
  });
  const preview = async () => {
    try {
      const { token, subdomain } = await SitesService.previewToken();
      window.open(`/site-preview/${subdomain}${v.path === '/' ? '' : v.path}?token=${encodeURIComponent(token)}`, '_blank', 'noopener');
    } catch (err) {
      onError(err as Error);
    }
  };

  if (isLoading)
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  if (error || !page) return <Alert color="red">{(error as Error)?.message ?? t('webSiteForms.landing.notFound')}</Alert>;

  return (
    <Box maw={1200}>
      <Button component={Link} href="/dashboard/website/landing" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webSiteForms.landing.title')}
      </Button>
      <Group justify="space-between" align="flex-start" mb="md" wrap="wrap">
        <div>
          <Group gap="xs">
            <Title order={2}>{v.title}</Title>
            <Badge color={page.live ? 'green' : 'gray'} variant="light">
              {page.live ? t('webSiteForms.landing.live') : t('webSiteForms.landing.draft')}
            </Badge>
          </Group>
          <Text c="dimmed" size="sm">
            {page.url}
          </Text>
        </div>
        <Group gap="xs" wrap="wrap">
          <Button variant="default" leftSection={<IconEye size={16} />} onClick={preview}>
            {t('webMore.productParts.preview')}
          </Button>
          <Button component={Link} href={`/dashboard/website/visual?page=${id}`} variant="default" leftSection={<IconLayoutBoard size={16} />}>
            {t('webSiteForms.landing.visual')}
          </Button>
          <Button component={Link} href={`/dashboard/website/submissions`} variant="default" leftSection={<IconInbox size={16} />}>
            {t('webSiteForms.submissionsNav')}
          </Button>
          {page.live && (
            <Button component="a" href={page.url} target="_blank" rel="noopener noreferrer" variant="subtle" leftSection={<IconExternalLink size={16} />}>
              {t('webSiteDomain.open')}
            </Button>
          )}
          {approver && (
            <Button leftSection={<IconRocket size={16} />} loading={publish.isPending} onClick={() => publish.mutate()}>
              {page.live ? t('webSiteForms.landing.republish') : t('webSiteForms.landing.publish')}
            </Button>
          )}
        </Group>
      </Group>
      {!approver && (
        <Alert color="blue" mb="md">
          {t('webSiteForms.landing.ownerPublishes')}
        </Alert>
      )}

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Card withBorder radius="md" p="md">
            <Title order={5} mb="sm">
              {t('webSiteForms.landing.sections')}
            </Title>
            <BlockEditor blocks={v.blocks ?? []} onChange={(blocks: SiteBlock[]) => setDraft((d) => ({ ...d, blocks }))} />
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack>
            <Card withBorder radius="md" p="md">
              <Stack gap="sm">
                <TextInput label={t('webSiteForms.landing.pageName')} value={v.title ?? ''} onChange={(e) => setDraft((d) => ({ ...d, title: e.currentTarget.value }))} />
                <TextInput label={t('webSiteForms.landing.address')} leftSection="/" value={v.slug ?? ''} onChange={(e) => setDraft((d) => ({ ...d, slug: e.currentTarget.value }))} />
                <Textarea label={t('webSiteForms.landing.goal')} autosize minRows={2} value={campaign.goal ?? ''} onChange={(e) => setCampaign({ goal: e.currentTarget.value })} />
                <Select
                  label={t('webSiteForms.landing.form')}
                  clearable
                  data={(forms?.forms ?? []).map((f) => ({ value: f.id, label: f.name }))}
                  value={campaign.formId ?? null}
                  onChange={(formId) => setCampaign({ formId: formId ?? undefined })}
                />
              </Stack>
            </Card>
            <Card withBorder radius="md" p="md">
              <Title order={6}>{t('webSiteForms.landing.utmTitle')}</Title>
              <Text size="xs" c="dimmed" mb="xs">
                {t('webSiteForms.landing.utmHelp')}
              </Text>
              <Stack gap="xs">
                <TextInput label="utm_source" value={campaign.utmSource ?? ''} onChange={(e) => setCampaign({ utmSource: e.currentTarget.value })} />
                <TextInput label="utm_medium" value={campaign.utmMedium ?? ''} onChange={(e) => setCampaign({ utmMedium: e.currentTarget.value })} />
                <TextInput label="utm_campaign" value={campaign.utmCampaign ?? ''} onChange={(e) => setCampaign({ utmCampaign: e.currentTarget.value })} />
                <CopyButton value={page.campaignUrl}>
                  {({ copied, copy }) => (
                    <Button size="xs" variant="light" leftSection={<IconCopy size={12} />} onClick={copy}>
                      {copied ? t('webSiteDomain.copied') : t('webSiteForms.landing.copyLink')}
                    </Button>
                  )}
                </CopyButton>
                <Text size="xs" c="dimmed" style={{ wordBreak: 'break-all' }}>
                  {page.campaignUrl}
                </Text>
              </Stack>
            </Card>
            <Card withBorder radius="md" p="md">
              <Switch
                label={t('webSiteForms.landing.noindex')}
                description={t('webSiteForms.landing.noindexHelp')}
                checked={Boolean(v.seo?.noindex)}
                onChange={(e) => setDraft((d) => ({ ...d, seo: { ...(v.seo ?? {}), noindex: e.currentTarget.checked } }))}
              />
            </Card>
            <Group>
              <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                {t('webSiteForms.saveDraft')}
              </Button>
              {approver && page.live && (
                <Button variant="default" leftSection={<IconPlayerPause size={14} />} loading={unpublish.isPending} onClick={() => unpublish.mutate()}>
                  {t('webSiteForms.landing.takeOffline')}
                </Button>
              )}
              {approver && (
                <Button
                  variant="subtle"
                  color="red"
                  leftSection={<IconTrash size={14} />}
                  loading={remove.isPending}
                  onClick={async () => {
                    if (await askConfirm(t('webSiteForms.landing.deleteConfirm', { name: page.title }), { danger: true })) remove.mutate();
                  }}
                >
                  {t('webSiteForms.delete')}
                </Button>
              )}
            </Group>
            {page.live && page.hasChanges && (
              <Text size="xs" c="dimmed">
                {t('webSiteForms.landing.changesHelp')}
              </Text>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
    </Box>
  );
}
