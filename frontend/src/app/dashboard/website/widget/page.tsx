'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Code,
  CopyButton,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowLeft, IconCheck, IconCopy, IconDeviceFloppy } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { WebsiteWidgetService, type WebsiteWidget, type WebsiteWidgetInput } from '@/services/website-widget.service';

const PLATFORMS: { value: string; title: string; steps: AppKey }[] = [
  { value: 'wordpress', title: 'WordPress', steps: 'webWidget.stepsWordpress' },
  { value: 'shopify', title: 'Shopify', steps: 'webWidget.stepsShopify' },
  { value: 'wix', title: 'Wix', steps: 'webWidget.stepsWix' },
  { value: 'squarespace', title: 'Squarespace', steps: 'webWidget.stepsSquarespace' },
  { value: 'other', title: '', steps: 'webWidget.stepsOther' },
];

/** G7.5: one script tag adds a tracked WhatsApp button and an enquiry form to any website. */
export default function WebsiteWidgetPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const { data: w } = useQuery({ queryKey: ['website-widget'], queryFn: () => WebsiteWidgetService.get() });
  const [draft, setDraft] = useState<WebsiteWidgetInput>({});
  const [previewKey, setPreviewKey] = useState(0);
  // The form starts from what is saved, each time it is saved.
  useEffect(() => {
    if (w) setDraft({});
  }, [w]);

  const save = useMutation({
    mutationFn: () => WebsiteWidgetService.update(draft),
    onSuccess: (saved) => {
      queryClient.setQueryData(['website-widget'], saved);
      setPreviewKey((k) => k + 1);
      notifications.show({ color: 'green', message: t('webWidget.saved') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  if (!w) return null;
  const v = { ...w, ...draft } as WebsiteWidget;
  const set = <K extends keyof WebsiteWidgetInput>(k: K, value: WebsiteWidgetInput[K]) => setDraft((d) => ({ ...d, [k]: value }));
  const dirty = Object.keys(draft).length > 0;

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Title order={2}>{t('webWidget.title')}</Title>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webWidget.subtitle')}
      </Text>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Stack gap="md">
          <Card withBorder radius="md" p="md">
            <Stack gap="sm">
              <TextInput
                label={t('webWidget.siteUrl')}
                description={t('webWidget.siteUrlHelp')}
                placeholder="www.yourbusiness.com"
                value={v.siteUrl ?? ''}
                onChange={(e) => set('siteUrl', e.currentTarget.value)}
                disabled={!canEdit}
              />
              <Switch label={t('webWidget.button')} checked={v.buttonEnabled} onChange={(e) => set('buttonEnabled', e.currentTarget.checked)} disabled={!canEdit} />
              {v.buttonEnabled && !w.whatsappReady && (
                <Alert color="warning" variant="light" p="xs" icon={<IconAlertTriangle size={16} />}>
                  <Text size="sm">{t('webWidget.noWhatsapp')}</Text>
                </Alert>
              )}
              <Switch label={t('webWidget.form')} description={t('webWidget.formHelp')} checked={v.formEnabled} onChange={(e) => set('formEnabled', e.currentTarget.checked)} disabled={!canEdit} />
              <Group grow align="flex-start">
                <TextInput
                  label={t('webWidget.buttonText')}
                  placeholder={v.language === 'hindi' ? 'WhatsApp पर बात करें' : 'Chat on WhatsApp'}
                  maxLength={40}
                  value={v.buttonText ?? ''}
                  onChange={(e) => set('buttonText', e.currentTarget.value)}
                  disabled={!canEdit}
                />
                <Select
                  label={t('webWidget.language')}
                  data={[
                    { value: 'english', label: 'English' },
                    { value: 'hindi', label: 'हिन्दी' },
                  ]}
                  value={v.language}
                  onChange={(val) => val && set('language', val as WebsiteWidget['language'])}
                  allowDeselect={false}
                  disabled={!canEdit}
                />
              </Group>
              <div>
                <Text size="sm" fw={500} mb={4}>
                  {t('webWidget.position')}
                </Text>
                <SegmentedControl
                  value={v.position}
                  onChange={(val) => set('position', val as WebsiteWidget['position'])}
                  data={[
                    { value: 'left', label: t('webWidget.left') },
                    { value: 'right', label: t('webWidget.right') },
                  ]}
                  disabled={!canEdit}
                />
              </div>
              <Switch
                label={t('webWidget.watch')}
                description={
                  w.lastWatchAt ? t('webWidget.watchLast', { when: dayjs(w.lastWatchAt).format('D MMM, HH:mm') }) : t('webWidget.watchHelp')
                }
                checked={v.watchEnabled}
                onChange={(e) => set('watchEnabled', e.currentTarget.checked)}
                disabled={!canEdit}
              />
              {canEdit ? (
                <Group>
                  <Button leftSection={<IconDeviceFloppy size={16} />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                    {t('webWidget.save')}
                  </Button>
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  {t('webWidget.askOwner')}
                </Text>
              )}
            </Stack>
          </Card>

          <Card withBorder radius="md" p="md">
            <Group justify="space-between" mb="xs">
              <Text fw={600}>{t('webWidget.install')}</Text>
              {w.lastSeenAt ? (
                <Badge color="success" variant="light">
                  {t('webWidget.installed')}
                </Badge>
              ) : (
                <Badge color="neutral" variant="light">
                  {t('webWidget.notSeen')}
                </Badge>
              )}
            </Group>
            <Text size="sm" c="dimmed" mb="xs">
              {w.lastSeenAt
                ? t('webWidget.seenOn', { page: w.lastSeenPage ?? '', when: dayjs(w.lastSeenAt).format('D MMM, HH:mm') })
                : t('webWidget.installHelp')}
            </Text>
            <Group gap={4} wrap="nowrap" align="flex-start">
              <Code block style={{ flex: 1, minWidth: 0, wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
                {w.scriptTag}
              </Code>
              <CopyButton value={w.scriptTag}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
                    <ActionIcon variant="subtle" onClick={copy} aria-label={t('app.copy')}>
                      {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
            </Group>
            <Accordion variant="separated" mt="sm">
              {PLATFORMS.map((p) => (
                <Accordion.Item key={p.value} value={p.value}>
                  <Accordion.Control>{p.title || t('webWidget.otherSite')}</Accordion.Control>
                  <Accordion.Panel>
                    <Text size="sm" style={{ whiteSpace: 'pre-line' }}>
                      {t(p.steps)}
                    </Text>
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
          </Card>
        </Stack>

        <Card withBorder radius="md" p="md">
          <Text fw={600}>{t('webWidget.preview')}</Text>
          <Text size="sm" c="dimmed" mb="sm">
            {t('webWidget.previewHelp')}
          </Text>
          <Preview
            key={previewKey}
            src={`${w.scriptSrc}?preview=1&v=${previewKey}`}
            title={t('webWidget.preview')}
            heading={t('webWidget.previewPageTitle')}
            body={t('webWidget.previewPageBody')}
          />
        </Card>
      </SimpleGrid>
    </Box>
  );
}

/** A plain page running the real script in preview mode (nothing is sent or counted). */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function Preview({ src, title, heading, body }: { src: string; title: string; heading: string; body: string }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;font:15px/1.5 system-ui,sans-serif}header,section{padding:20px}header{border-bottom:1px solid}h1{margin:0;font-size:22px}p{max-width:42ch}</style></head><body><header><h1>${esc(heading)}</h1></header><section><p>${esc(body)}</p></section><script src="${esc(src)}" async></script></body></html>`;
  return (
    <iframe
      title={title}
      srcDoc={doc}
      sandbox="allow-scripts allow-forms allow-popups"
      style={{ width: '100%', height: 560, border: '1px solid var(--mantine-color-default-border)', borderRadius: 8, background: 'var(--mantine-color-body)' }}
    />
  );
}
