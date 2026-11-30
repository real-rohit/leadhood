'use client';

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Code, Group, List, PasswordInput, Radio, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBrandGoogle, IconPlugConnected, IconRefresh } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { WebsiteCheckService, platformName, type ConnectWebsiteInput, type WebflowSiteOption, type WebsiteConnection } from '@/services/website-check.service';

/**
 * G7.3 + G11.5: the business's WordPress or Shopify connection, shared by the website check
 * (fixes) and the blog (publishing there): how it stands, test / reconnect / disconnect, and
 * the connect form with its step-by-step guide.
 */
export function Connected({ connection, canApprove, onReconnect }: { connection: WebsiteConnection; canApprove: boolean; onReconnect: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const disconnect = useMutation({
    mutationFn: () => WebsiteCheckService.disconnect(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['website-connection'] }),
  });
  const pickBlog = useMutation({
    mutationFn: (blogId: string) => WebsiteCheckService.bloggerPickBlog(blogId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['website-connection'] }),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  // G11.5: logs in again and says whether publishing there works now.
  const test = useMutation({
    mutationFn: () => WebsiteCheckService.testConnection(),
    onSuccess: (r) => {
      notifications.show({ color: r.ok ? 'green' : 'red', message: r.ok ? t('webBlogSite.testOk') : (r.problem ?? t('webBlogSite.testFailed')) });
      void queryClient.invalidateQueries({ queryKey: ['website-connection'] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const platform = platformName(connection.platform);
  const plugin = connection.seoPlugin === 'rankmath' ? ' · Rank Math' : connection.seoPlugin === 'yoast' ? ' · Yoast' : '';
  return (
    <Stack gap="xs" mb="sm">
      <Group gap="xs" wrap="wrap">
        <Badge color={connection.status === 'connected' ? 'success' : 'danger'} variant="light" leftSection={<IconPlugConnected size={12} />}>
          {connection.status === 'connected' ? t('webCheck.applyConnected') : t('webCheck.applyBroken')}
        </Badge>
        <Text size="sm">
          {connection.siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')} ({platform}
          {plugin}) · {connection.account}
        </Text>
        <Button size="compact-xs" variant="subtle" leftSection={<IconRefresh size={12} />} loading={test.isPending} onClick={() => test.mutate()}>
          {t('webBlogSite.test')}
        </Button>
        {canApprove && (
          <>
            <Button size="compact-xs" variant="subtle" onClick={onReconnect}>
              {t('webCheck.applyReconnect')}
            </Button>
            <Button size="compact-xs" variant="subtle" color="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>
              {t('webCheck.applyDisconnect')}
            </Button>
          </>
        )}
      </Group>
      {connection.platform === 'blogger' && (connection.blogs?.length ?? 0) > 1 ? (
        <Select
          size="xs"
          w={320}
          label={t('webBlogSite.bloggerBlog')}
          value={connection.blogId ?? null}
          disabled={!canApprove || pickBlog.isPending}
          data={(connection.blogs ?? []).map((b) => ({ value: b.id, label: `${b.name} (${b.url.replace(/^https?:\/\//, '')})` }))}
          onChange={(v) => v && pickBlog.mutate(v)}
          allowDeselect={false}
        />
      ) : null}
      {connection.status === 'failed' && (
        <Alert color="danger" variant="light" icon={<IconAlertTriangle size={16} />} p="xs">
          <Text size="sm">{t('webCheck.applyBrokenHelp', { error: connection.lastError ?? '' })}</Text>
        </Alert>
      )}
      {connection.platform === 'wordpress' && !connection.seoPlugin && (
        <Alert color="warning" variant="light" p="xs">
          <Text size="sm">{t('webCheck.reason_no_seo_plugin')}</Text>
        </Alert>
      )}
    </Stack>
  );
}

export function ConnectForm({
  defaultSite,
  onDone,
  onCancel,
  otherHelp,
  blogPlatforms = false,
}: {
  defaultSite: string;
  onDone: () => void;
  onCancel?: () => void;
  /** What "Other" says (website fixes vs blog publishing). */
  otherHelp?: React.ReactNode;
  /** G11.5: also offer the blog-only platforms (Ghost …): the blog's settings do, the website check doesn't. */
  blogPlatforms?: boolean;
}) {
  const { t } = useT();
  const [platform, setPlatform] = useState<'wordpress' | 'shopify' | 'ghost' | 'webflow' | 'blogger' | 'other'>('wordpress');
  const google = useMutation({
    mutationFn: () => WebsiteCheckService.bloggerConnectUrl(),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const [webflowSites, setWebflowSites] = useState<WebflowSiteOption[] | null>(null);
  const findCollections = useMutation({
    mutationFn: () => WebsiteCheckService.webflowCollections(form.token ?? ''),
    onSuccess: (r) => {
      setWebflowSites(r.sites);
      const first = r.sites.flatMap((x) => x.collections).find((c) => c.usable);
      setForm((f) => ({ ...f, collectionId: first?.id }));
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const [form, setForm] = useState<ConnectWebsiteInput>({ platform: 'wordpress', siteUrl: defaultSite });
  const set = (k: keyof ConnectWebsiteInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.currentTarget.value;
    setForm((f) => ({ ...f, [k]: value }));
  };
  const connect = useMutation({
    mutationFn: () => WebsiteCheckService.connect({ ...form, platform: platform as 'wordpress' | 'shopify' | 'ghost' | 'webflow' }),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webCheck.applyConnectedToast') });
      onDone();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Stack gap="sm">
      <SegmentedControl
        value={platform}
        onChange={(v) => setPlatform(v as typeof platform)}
        data={[
          { value: 'wordpress', label: 'WordPress' },
          { value: 'shopify', label: 'Shopify' },
          ...(blogPlatforms
            ? [
                { value: 'ghost', label: 'Ghost' },
                { value: 'webflow', label: 'Webflow' },
                { value: 'blogger', label: 'Blogger' },
              ]
            : []),
          { value: 'other', label: t('webCheck.applyOther') },
        ]}
        w="fit-content"
      />
      {platform === 'wordpress' && (
        <>
          <List size="sm" type="ordered" spacing={2}>
            <List.Item>{t('webCheck.applyWpStep1')}</List.Item>
            <List.Item>{t('webCheck.applyWpStep2')}</List.Item>
            <List.Item>{t('webCheck.applyWpStep3')}</List.Item>
          </List>
          <TextInput label={t('webCheck.urlLabel')} value={form.siteUrl ?? ''} onChange={set('siteUrl')} />
          <Group grow align="flex-start">
            <TextInput label={t('webCheck.applyWpUser')} value={form.username ?? ''} onChange={set('username')} autoComplete="off" />
            <PasswordInput
              label={t('webCheck.applyWpPassword')}
              placeholder="abcd efgh ijkl mnop qrst uvwx"
              value={form.password ?? ''}
              onChange={set('password')}
              autoComplete="new-password"
            />
          </Group>
        </>
      )}
      {platform === 'shopify' && (
        <>
          <List size="sm" type="ordered" spacing={2}>
            <List.Item>{t('webCheck.applyShopStep1')}</List.Item>
            <List.Item>
              {t('webCheck.applyShopStep2')} <Code>write_products</Code>, <Code>write_content</Code>, <Code>write_files</Code>
            </List.Item>
            <List.Item>{t('webCheck.applyShopStep3')}</List.Item>
          </List>
          <Group grow align="flex-start">
            <TextInput label={t('webCheck.applyShop')} placeholder="your-shop.myshopify.com" value={form.shop ?? ''} onChange={set('shop')} />
            <PasswordInput label={t('webCheck.applyShopToken')} placeholder="shpat_…" value={form.token ?? ''} onChange={set('token')} autoComplete="new-password" />
          </Group>
        </>
      )}
      {platform === 'ghost' && (
        <>
          <List size="sm" type="ordered" spacing={2}>
            <List.Item>{t('webBlogSite.ghostStep1')}</List.Item>
            <List.Item>{t('webBlogSite.ghostStep2')}</List.Item>
          </List>
          <Group grow align="flex-start">
            <TextInput label={t('webBlogSite.ghostUrl')} placeholder="https://yourblog.ghost.io" value={form.siteUrl ?? ''} onChange={set('siteUrl')} />
            <PasswordInput label={t('webBlogSite.ghostKey')} placeholder="6489…:a1b2…" value={form.token ?? ''} onChange={set('token')} autoComplete="new-password" />
          </Group>
        </>
      )}
      {platform === 'webflow' && (
        <>
          <List size="sm" type="ordered" spacing={2}>
            <List.Item>{t('webBlogSite.webflowStep1')}</List.Item>
            <List.Item>{t('webBlogSite.webflowStep2')}</List.Item>
          </List>
          <Group align="flex-end" wrap="nowrap">
            <PasswordInput
              label={t('webBlogSite.webflowToken')}
              value={form.token ?? ''}
              onChange={set('token')}
              autoComplete="new-password"
              style={{ flex: 1 }}
            />
            <Button variant="default" loading={findCollections.isPending} disabled={!form.token?.trim()} onClick={() => findCollections.mutate()}>
              {t('webBlogSite.webflowFind')}
            </Button>
          </Group>
          {webflowSites ? (
            <Radio.Group
              label={t('webBlogSite.webflowPick')}
              value={form.collectionId ?? ''}
              onChange={(v) => setForm((f) => ({ ...f, collectionId: v }))}
            >
              <Stack gap={6} mt={4}>
                {webflowSites.flatMap((site) =>
                  site.collections.map((c) => (
                    <Radio
                      key={c.id}
                      value={c.id}
                      disabled={!c.usable}
                      label={`${c.displayName} (${site.url.replace(/^https?:\/\//, '')}/${c.slug})`}
                      description={
                        !c.fields
                          ? t('webBlogSite.webflowNoBody')
                          : c.unfilled.length
                            ? t('webBlogSite.webflowUnfilled', { fields: c.unfilled.join(', ') })
                            : t('webBlogSite.webflowFields', { fields: Object.entries(c.fields).map(([k, v]) => `${k} → ${v}`).join(', ') })
                      }
                    />
                  )),
                )}
              </Stack>
            </Radio.Group>
          ) : null}
        </>
      )}
      {platform === 'blogger' && (
        <Stack gap="xs">
          <Text size="sm">{t('webBlogSite.bloggerHelp')}</Text>
          <Group>
            <Button leftSection={<IconBrandGoogle size={16} />} loading={google.isPending} onClick={() => google.mutate()}>
              {t('webBlogSite.bloggerSignIn')}
            </Button>
            {onCancel && (
              <Button size="sm" variant="subtle" onClick={onCancel}>
                {t('app.cancel')}
              </Button>
            )}
          </Group>
        </Stack>
      )}
      {platform === 'other' && (otherHelp ?? <Text size="sm">{t('webCheck.applyOtherHelp')}</Text>)}
      {platform !== 'other' && platform !== 'blogger' && (
        <>
          <Text size="xs" c="dimmed">
            {blogPlatforms ? t('webBlogSite.safety') : t('webCheck.applySafety')}
          </Text>
          <Group gap="xs">
            <Button
              size="sm"
              leftSection={<IconPlugConnected size={16} />}
              loading={connect.isPending}
              disabled={platform === 'webflow' && !form.collectionId}
              onClick={() => connect.mutate()}
            >
              {t('webCheck.applyConnect')}
            </Button>
            {onCancel && (
              <Button size="sm" variant="subtle" onClick={onCancel}>
                {t('app.cancel')}
              </Button>
            )}
          </Group>
        </>
      )}
    </Stack>
  );
}
