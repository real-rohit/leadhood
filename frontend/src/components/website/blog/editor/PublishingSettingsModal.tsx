'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, CopyButton, Group, Modal, Radio, SegmentedControl, Stack, Switch, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BlogService, type BlogPublishingInput } from '@/services/blog.service';
import { BlogWebsiteSection } from './BlogWebsiteSection';
import { platformName } from '@/services/website-check.service';

function Copyable({ value, label }: { value: string; label: string }) {
  const { t } = useT();
  return (
    <Group gap="xs" wrap="nowrap" align="flex-end">
      <TextInput size="xs" label={label} value={value} readOnly style={{ flex: 1 }} onFocus={(e) => e.currentTarget.select()} />
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Button size="xs" variant="default" leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />} onClick={copy}>
            {copied ? t('webBlogPreview.copied') : t('webBlogPublish.copy')}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

/**
 * G11.4: how the business publishes its blog — where articles live for Google (main address),
 * what "Publish" does on the website, the RSS feed, and a developer webhook.
 */
export function PublishingSettingsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: s } = useQuery({ queryKey: ['blog-publishing'], queryFn: () => BlogService.publishing(), enabled: opened });
  const [form, setForm] = useState<BlogPublishingInput>({});
  useEffect(() => {
    if (s && opened) setForm({ mainAddress: s.mainAddress, redirectToWebsite: s.redirectToWebsite, websiteMode: s.websiteMode, webhookUrl: s.webhookUrl ?? '' });
  }, [s, opened]);
  const save = useMutation({
    mutationFn: (input: BlogPublishingInput) => BlogService.updatePublishing(input),
    onSuccess: (next) => {
      queryClient.setQueryData(['blog-publishing'], next);
      notifications.show({ color: 'green', message: t('webBlog.saved') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const test = useMutation({
    mutationFn: () => BlogService.testWebhook(),
    onSuccess: (r) =>
      notifications.show({
        color: r.sent ? 'green' : 'red',
        message: r.sent ? t('webBlogPublish.webhookOk', { n: r.status ?? 200 }) : t('webBlogPublish.webhookFailed', { error: r.error ?? String(r.status ?? '') }),
      }),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const platform = platformName(s?.website?.platform);
  const site = s?.website?.siteUrl.replace(/^https?:\/\//, '') ?? '';

  return (
    <Modal opened={opened} onClose={onClose} title={t('webBlogPublish.settings')} size="lg">
      {s ? (
        <Stack gap="lg">
          {/* G11.5: connect the website (and bring in its posts) right here. */}
          <BlogWebsiteSection />
          <Radio.Group
            label={t('webBlogPublish.mainLabel')}
            description={t('webBlogPublish.mainHelp')}
            value={form.mainAddress ?? 'website'}
            onChange={(m) => setForm((f) => ({ ...f, mainAddress: m as 'website' | 'ventaiq' }))}
          >
            <Stack gap={6} mt="xs">
              <Radio
                value="website"
                label={s.website ? t('webBlogPublish.mainWebsite', { site }) : t('webBlogPublish.mainWebsiteNone')}
                description={t('webBlogPublish.mainWebsiteHelp')}
                disabled={!s.website}
              />
              <Radio value="ventaiq" label={t('webBlogPublish.mainVentaiq')} description={t('webBlogPublish.mainVentaiqHelp')} />
            </Stack>
          </Radio.Group>
          {/* G11.5: one address per post: the Leadhood page sends readers to the website copy. */}
          {s.website && (form.mainAddress ?? 'website') === 'website' ? (
            <Switch
              checked={form.redirectToWebsite ?? true}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setForm((f) => ({ ...f, redirectToWebsite: on }));
              }}
              label={t('webBlogPublish.redirectLabel', { site })}
              description={t('webBlogPublish.redirectHelp')}
            />
          ) : null}
          {s.website ? (
            <div>
              <Text size="sm" fw={500}>
                {t('webBlogPublish.modeLabel', { platform })}
              </Text>
              <Text size="xs" c="dimmed" mb={6}>
                {t('webBlogPublish.modeHelp')}
              </Text>
              <SegmentedControl
                size="xs"
                value={form.websiteMode ?? 'draft'}
                onChange={(m) => setForm((f) => ({ ...f, websiteMode: m as 'draft' | 'publish' }))}
                data={[
                  { value: 'draft', label: t('webBlogPublish.modeDraft', { platform }) },
                  { value: 'publish', label: t('webBlogPublish.modePublish', { platform }) },
                ]}
              />
            </div>
          ) : null}
          {s.feedUrl ? (
            <div>
              <Copyable value={s.feedUrl} label={t('webBlogPublish.feed')} />
              <Text size="xs" c="dimmed" mt={4}>
                {t('webBlogPublish.feedHelp')}
              </Text>
            </div>
          ) : null}
          <div>
            <TextInput
              label={t('webBlogPublish.webhook')}
              description={t('webBlogPublish.webhookHelp')}
              placeholder="https://"
              maxLength={500}
              value={form.webhookUrl ?? ''}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setForm((f) => ({ ...f, webhookUrl: value }));
              }}
            />
            {s.webhookSecret ? (
              <Stack gap={6} mt="xs">
                <Copyable value={s.webhookSecret} label={t('webBlogPublish.secret')} />
                <Text size="xs" c="dimmed">
                  {t('webBlogPublish.secretHelp')}
                </Text>
                <Group gap="xs">
                  <Button size="xs" variant="default" loading={test.isPending} onClick={() => test.mutate()}>
                    {t('webBlogPublish.webhookTest')}
                  </Button>
                  <Button size="xs" variant="subtle" color="red" onClick={() => save.mutate({ newSecret: true })}>
                    {t('webBlogPublish.newSecret')}
                  </Button>
                </Group>
              </Stack>
            ) : null}
          </div>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t('webBlogEditor.close')}
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate({ ...form, webhookUrl: form.webhookUrl?.trim() || null })}>
              {t('webBlogPublish.save')}
            </Button>
          </Group>
        </Stack>
      ) : null}
    </Modal>
  );
}
