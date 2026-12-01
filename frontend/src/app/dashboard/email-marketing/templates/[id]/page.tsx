'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Button, Card, Grid, Group, Loader, Menu, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconDeviceFloppy, IconWorld } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { BlockEditor } from '@/components/email-marketing/BlockEditor';
import { EmailPreview } from '@/components/email-marketing/EmailPreview';
import { AiWriteButton } from '@/components/email-marketing/AiWriteButton';
import { useEmailEditorData } from '@/components/email-marketing/useEmailEditorData';
import { errorMessage, type EmailBlock, type Template } from '@/components/email-marketing/types';

type Draft = { name: string; subject: string; preheader: string; blocks: EmailBlock[] };

export default function EmailTemplateEditorPage() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { mergeFields, productOptions } = useEmailEditorData();
  const template = useQuery<Template>({ queryKey: ['email-template', id], queryFn: () => api.get(`/v1/email-marketing/templates/${id}`) });
  const sitePages = useQuery<Array<{ id: string; title: string; slug: string }>>({ queryKey: ['email-site-pages'], queryFn: () => api.get('/v1/email-marketing/templates/site-pages') });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (template.data && !dirty) setDraft({ name: template.data.name, subject: template.data.subject, preheader: template.data.preheader, blocks: template.data.blocks });
  }, [template.data, dirty]);

  const patch = (p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: () => api.patch<Template>(`/v1/email-marketing/templates/${id}`, draft),
    onSuccess: (saved) => {
      setDirty(false);
      qc.setQueryData(['email-template', id], saved);
      qc.invalidateQueries({ queryKey: ['email-templates'] });
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const fromSite = useMutation({
    mutationFn: (pageId: string) => api.get<{ blocks: EmailBlock[] }>(`/v1/email-marketing/templates/site-pages/${pageId}/blocks`),
    onSuccess: (res) => {
      if (!res.blocks.length) notifications.show({ color: 'warning', message: t('webEmailMarketing.templates.siteNothing') });
      else patch({ blocks: [...(draft?.blocks || []), ...res.blocks] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  if (template.error) return <Alert color="danger">{(template.error as Error).message}</Alert>;
  if (!draft) return <Group justify="center" p="xl"><Loader /></Group>;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Stack gap={2}>
          <Anchor size="sm" onClick={() => router.push('/dashboard/email-marketing?tab=templates')}>
            <Group gap={4}><IconArrowLeft size={14} />{t('webEmailMarketing.tab.templates')}</Group>
          </Anchor>
          <Title order={3}>{draft.name}</Title>
        </Stack>
        <Group gap="xs">
          <Menu withinPortal>
            <Menu.Target>
              <Button variant="light" leftSection={<IconWorld size={16} />} loading={fromSite.isPending}>{t('webEmailMarketing.templates.fromSite')}</Button>
            </Menu.Target>
            <Menu.Dropdown>
              {!(sitePages.data || []).length && <Menu.Item disabled>{t('webEmailMarketing.templates.noSitePages')}</Menu.Item>}
              {(sitePages.data || []).map((p) => (
                <Menu.Item key={p.id} onClick={() => fromSite.mutate(p.id)}>{p.title || `/${p.slug}`}</Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
          <Button leftSection={<IconDeviceFloppy size={16} />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>{t('app.save')}</Button>
        </Group>
      </Group>
      <Grid gap="md">
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Card withBorder radius="md" padding="md">
            <Stack gap="sm">
              <Group justify="space-between">
                <Text fw={600}>{t('webEmailMarketing.editor.content')}</Text>
                <AiWriteButton onWritten={(w) => patch({ subject: w.subject, preheader: w.preheader, blocks: w.blocks })} />
              </Group>
              <TextInput label={t('webEmailMarketing.templates.name')} value={draft.name} onChange={(e) => patch({ name: e.currentTarget.value })} />
              <TextInput label={t('webEmailMarketing.editor.subject')} value={draft.subject} onChange={(e) => patch({ subject: e.currentTarget.value })} />
              <TextInput label={t('webEmailMarketing.editor.preheader')} description={t('webEmailMarketing.editor.preheaderHelp')} value={draft.preheader} onChange={(e) => patch({ preheader: e.currentTarget.value })} />
              <BlockEditor blocks={draft.blocks} onChange={(blocks) => patch({ blocks })} mergeFields={mergeFields} products={productOptions} />
            </Stack>
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <div style={{ position: 'sticky', top: 16 }}>
            <EmailPreview subject={draft.subject} preheader={draft.preheader} blocks={draft.blocks} />
          </div>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
