'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Card, Center, CopyButton, Group, Loader, Modal, Select, SimpleGrid, Stack, Switch, Text, TextInput, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCopy, IconPlus, IconSparkles, IconWorldWww } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { LandingPagesService, SiteFormsService } from '@/services/site-forms.service';

/** Workstream D: campaign landing pages — one focused page per offer, with its own form and UTM tags. */
export default function LandingPagesPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['landing-pages'], queryFn: () => LandingPagesService.list() });
  const { data: forms } = useQuery({ queryKey: ['site-forms'], queryFn: () => SiteFormsService.list() });
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState('');
  const [title, setTitle] = useState('');
  const [formId, setFormId] = useState<string | null>(null);
  const [utmSource, setUtmSource] = useState('');
  const [useAi, setUseAi] = useState(true);

  const generate = useMutation({
    mutationFn: (ai: boolean) => LandingPagesService.generate({ goal, title: title || undefined, formId: formId ?? undefined, utmSource: utmSource || undefined, useAi: ai }),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ['landing-pages'] });
      void queryClient.invalidateQueries({ queryKey: ['site-forms'] });
      notifications.show({ color: 'green', message: p.usedAi ? t('webSiteForms.landing.generatedAi') : t('webSiteForms.landing.generatedTemplate') });
      router.push(`/dashboard/website/landing/${p.id}`);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Group justify="space-between" align="flex-start" mb="md" wrap="wrap">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webSiteForms.landing.title')}</Title>
          <Text c="dimmed">{t('webSiteForms.landing.subtitle')}</Text>
        </div>
        <Group gap="xs">
          <Button component={Link} href="/dashboard/website/domains" variant="default" leftSection={<IconWorldWww size={16} />}>
            {t('webSiteForms.domains.nav')}
          </Button>
          <Button leftSection={<IconSparkles size={16} />} onClick={() => setOpen(true)}>
            {t('webSiteForms.landing.new')}
          </Button>
        </Group>
      </Group>
      {data && !data.sitePublished && (
        <Alert color="yellow" mb="md">
          {t('webSiteForms.landing.publishSiteFirst')}
        </Alert>
      )}

      {isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : error ? (
        <Alert color="red">{(error as Error).message}</Alert>
      ) : !data?.pages.length ? (
        <Card withBorder radius="md" p="xl">
          <Stack align="center" gap="xs">
            <Text fw={600}>{t('webSiteForms.landing.emptyTitle')}</Text>
            <Text c="dimmed" ta="center" maw={540}>
              {t('webSiteForms.landing.emptyHelp')}
            </Text>
            <Button mt="sm" leftSection={<IconSparkles size={16} />} onClick={() => setOpen(true)}>
              {t('webSiteForms.landing.new')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {data.pages.map((p) => (
            <Card key={p.id} withBorder radius="md" component={Link} href={`/dashboard/website/landing/${p.id}`}>
              <Group justify="space-between" mb={4} wrap="nowrap">
                <Text fw={600} truncate>
                  {p.title}
                </Text>
                <Badge color={p.live ? (p.hasChanges ? 'yellow' : 'green') : 'gray'} variant="light">
                  {p.live ? (p.hasChanges ? t('webSiteForms.landing.liveChanges') : t('webSiteForms.landing.live')) : t('webSiteForms.landing.draft')}
                </Badge>
              </Group>
              <Text size="sm" c="dimmed" lineClamp={2}>
                {p.campaign.goal || p.path}
              </Text>
              <Group mt="sm" gap="lg">
                <Text size="sm">{t('webSiteForms.landing.statViews', { n: p.stats?.views ?? 0 })}</Text>
                <Text size="sm">{t('webSiteForms.landing.statLeads', { n: p.stats?.submissions ?? 0 })}</Text>
                <Text size="sm" fw={600}>
                  {(p.stats?.rate ?? 0).toFixed(1)}%
                </Text>
              </Group>
              <Group mt="xs" gap="xs" onClick={(e) => e.preventDefault()}>
                <CopyButton value={p.campaignUrl}>
                  {({ copied, copy }) => (
                    <Button size="xs" variant="subtle" leftSection={<IconCopy size={12} />} onClick={copy}>
                      {copied ? t('webSiteDomain.copied') : t('webSiteForms.landing.copyLink')}
                    </Button>
                  )}
                </CopyButton>
              </Group>
            </Card>
          ))}
        </SimpleGrid>
      )}

      <Modal opened={open} onClose={() => setOpen(false)} title={t('webSiteForms.landing.new')} size="lg">
        <Stack>
          <Textarea
            label={t('webSiteForms.landing.goal')}
            description={t('webSiteForms.landing.goalHelp')}
            placeholder={t('webSiteForms.landing.goalPh')}
            autosize
            minRows={2}
            maxLength={300}
            value={goal}
            onChange={(e) => setGoal(e.currentTarget.value)}
            data-autofocus
          />
          <TextInput label={t('webSiteForms.landing.pageName')} placeholder={t('webSiteForms.landing.pageNamePh')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
          <Select
            label={t('webSiteForms.landing.form')}
            placeholder={t('webSiteForms.landing.formNew')}
            clearable
            data={(forms?.forms ?? []).filter((f) => f.status === 'active').map((f) => ({ value: f.id, label: f.name }))}
            value={formId}
            onChange={setFormId}
          />
          <TextInput label={t('webSiteForms.landing.utmSource')} description={t('webSiteForms.landing.utmSourceHelp')} placeholder="qr, hoarding, facebook" value={utmSource} onChange={(e) => setUtmSource(e.currentTarget.value)} />
          <Switch label={t('webSiteForms.landing.useAi')} description={t('webSiteForms.landing.useAiHelp')} checked={useAi} onChange={(e) => setUseAi(e.currentTarget.checked)} />
          <Group justify="flex-end">
            <Button variant="default" leftSection={<IconPlus size={14} />} disabled={goal.trim().length < 5} loading={generate.isPending && generate.variables === false} onClick={() => generate.mutate(false)}>
              {t('webSiteForms.landing.blank')}
            </Button>
            <Button leftSection={<IconSparkles size={14} />} disabled={goal.trim().length < 5 || !useAi} loading={generate.isPending && generate.variables === true} onClick={() => generate.mutate(true)}>
              {t('webSiteForms.landing.generate')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Box>
  );
}
