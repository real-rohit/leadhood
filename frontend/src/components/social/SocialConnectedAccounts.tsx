'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Avatar, Badge, Button, Card, Collapse, Group, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconKey, IconPlugConnected, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import {
  SOCIAL_CHANNEL_LABEL,
  SocialChannelAccount,
  SocialOAuthAccount,
  SocialOAuthProvider,
  SocialService,
} from '@/services/social.service';
import { ChannelIcon } from './SocialPostComposer';
import { SocialAppSetupGuide } from './SocialAppSetupGuide';
import { SocialMetaConnect } from './SocialMetaConnect';
import { MetaBusinessConnect } from './MetaBusinessConnect';
import { useT, type AppT } from '@/i18n/app';

const ACCOUNTS_KEY = ['social-accounts'];


function expiryBadge(a: SocialOAuthAccount, t: AppT) {
  if (a.status === 'expired') {
    return (
      <Badge size="xs" color="red" variant="light">
        {t('webMore.social.expiredReconnect')}
      </Badge>
    );
  }
  if (!a.expiresAt) {
    return (
      <Badge size="xs" color="green" variant="light">
        {t('webMore.social.connectedLower')}
      </Badge>
    );
  }
  const days = dayjs(a.expiresAt).diff(dayjs(), 'day');
  return (
    <Tooltip label={t('webMore.social.signInLasts', { date: dayjs(a.expiresAt).format('D MMM YYYY') })}>
      <Badge size="xs" color={days <= 7 ? 'orange' : 'green'} variant="light">
        {days <= 7 ? t('webMore.social.expiresInD', { n: Math.max(days, 0) }) : t('webMore.social.connectedLower')}
      </Badge>
    </Tooltip>
  );
}

/**
 * Settings → connected accounts: Meta accounts (managed in Messenger / Instagram settings) and
 * LinkedIn / YouTube, which connect here with a sign-in button.
 */
export function SocialConnectedAccounts({
  channels,
  showMeta = true,
}: {
  channels: SocialChannelAccount[];
  /** Settings → Connections draws the Meta cards itself and passes false. */
  showMeta?: boolean;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ACCOUNTS_KEY, queryFn: () => SocialService.accounts.list() });
  const [guideOpen, setGuideOpen] = useState<Record<SocialOAuthProvider, boolean>>({
    linkedin: false,
    youtube: false,
  });
  const toggleGuide = (provider: SocialOAuthProvider) =>
    setGuideOpen((g) => ({ ...g, [provider]: !g[provider] }));

  const connect = useMutation({
    mutationFn: (provider: SocialOAuthProvider) => SocialService.accounts.connect(provider),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const removeApp = useMutation({
    mutationFn: (provider: SocialOAuthProvider) => SocialService.accounts.removeApp(provider),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
      queryClient.invalidateQueries({ queryKey: ['social-channels'] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const disconnect = useMutation({
    mutationFn: (id: string) => SocialService.accounts.disconnect(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
      queryClient.invalidateQueries({ queryKey: ['social-channels'] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const accounts = data?.accounts ?? [];

  const providerBlock = (provider: SocialOAuthProvider, help: React.ReactNode) => {
    const setup = data?.providers[provider];
    const configured = setup?.configured ?? false;
    const rows = accounts.filter((a) => a.provider === provider);
    const label = SOCIAL_CHANNEL_LABEL[provider];
    // The setup guide stays folded until asked for, so the page stays short.
    const showGuide = Boolean(setup) && guideOpen[provider];
    return (
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs">
            <ChannelIcon channel={provider} size={18} />
            <Text size="sm" fw={500}>
              {SOCIAL_CHANNEL_LABEL[provider]}
            </Text>
          </Group>
          {configured && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlugConnected size={14} />}
              loading={connect.isPending && connect.variables === provider}
              onClick={() => connect.mutate(provider)}
            >
              {rows.length ? t('webMore.social.reconnectAdd') : t('webMore.social.connectLabel', { label })}
            </Button>
          )}
        </Group>
        {setup && (
          <Group gap="xs" pl="lg">
            {setup.source === 'org' && setup.ownApp ? (
              <>
                <Text size="xs" c="dimmed">
                  {t('webMore.social.usingOwnApp', { label, id: `${setup.ownApp.clientId.slice(0, 12)}…` })}
                </Text>
                <Anchor size="xs" component="button" onClick={() => toggleGuide(provider)}>
                  {guideOpen[provider] ? t('webMore.social.hideGuide') : t('webMore.social.editKeys')}
                </Anchor>
                <Anchor
                  size="xs"
                  component="button"
                  c="red"
                  onClick={async () => {
                    if (
                      await askConfirm(t('webMore.social.removeKeysConfirm', { label }), { danger: true })
                    ) {
                      removeApp.mutate(provider);
                    }
                  }}
                >
                  {t('webMore.social.removeKeys')}
                </Anchor>
              </>
            ) : setup.source === 'platform' ? (
              <>
                <Text size="xs" c="dimmed">
                  {t('webMore.social.usesVentaiq', { label })}
                </Text>
                <Anchor size="xs" component="button" onClick={() => toggleGuide(provider)}>
                  {guideOpen[provider] ? t('webMore.social.hide') : t('webMore.social.useOwnApp')}
                </Anchor>
              </>
            ) : (
              <Group gap={6}>
                <IconKey size={14} />
                <Text size="xs" fw={500}>
                  {t('webMore.social.oneTimeSetup', { label })}
                </Text>
                <Anchor size="xs" component="button" onClick={() => toggleGuide(provider)}>
                  {guideOpen[provider] ? t('webMore.social.hideGuide') : t('webConnections.showGuide')}
                </Anchor>
              </Group>
            )}
          </Group>
        )}
        {setup && (
          <Collapse expanded={showGuide}>
            <Card withBorder radius="md" p="md" ml="lg" mt={4}>
              <SocialAppSetupGuide
                provider={provider}
                setup={setup}
                onDone={() => setGuideOpen((g) => ({ ...g, [provider]: false }))}
              />
            </Card>
          </Collapse>
        )}
        {rows.map((a) => (
          <Group key={a.id} gap="xs" pl="lg" wrap="nowrap">
            <Avatar src={a.avatarUrl} size={20} radius="xl">
              {a.name.slice(0, 1)}
            </Avatar>
            <Text size="sm" truncate>
              {a.name}
            </Text>
            <Text size="xs" c="dimmed">
              {a.kind === 'organization'
                ? t('webMore.social.companyPage')
                : a.kind === 'person'
                  ? t('webMore.social.personalProfile')
                  : a.handle || t('webMore.social.channel')}
            </Text>
            {expiryBadge(a, t)}
            <Tooltip label={t('webMore.social.disconnect')}>
              <Button
                size="compact-xs"
                variant="subtle"
                color="red"
                aria-label={t('webMore.social.disconnectName', { name: a.name })}
                loading={disconnect.isPending && disconnect.variables === a.id}
                onClick={async () => {
                  if (await askConfirm(t('webMore.social.disconnectConfirm', { name: a.name }), { danger: true })) {
                    disconnect.mutate(a.id);
                  }
                }}
              >
                <IconTrash size={14} />
              </Button>
            </Tooltip>
          </Group>
        ))}
        <Text size="xs" c="dimmed" pl="lg">
          {help}
        </Text>
      </Stack>
    );
  };

  const yt = data?.providers.youtube;
  const ytQuotaText = yt
    ? yt.source === 'org'
      ? ` ${t('webMore.social.ytQuotaOrg', { n: yt.dailyUploadLimit })}`
      : yt.source === 'platform'
        ? ` ${t('webMore.social.ytQuotaPlatform', { n: yt.dailyUploadLimit })}`
        : ''
    : '';
  const li = data?.providers.linkedin;

  const metaConnected = channels.filter((c) => (c.channel === 'facebook' || c.channel === 'instagram') && c.connected);
  const connectedCount =
    (metaConnected.some((c) => c.channel === 'facebook') ? 1 : 0) +
    (metaConnected.some((c) => c.channel === 'instagram') ? 1 : 0) +
    (accounts.some((a) => a.provider === 'linkedin' && a.status === 'connected') ? 1 : 0) +
    (accounts.some((a) => a.provider === 'youtube' && a.status === 'connected') ? 1 : 0);

  return (
    <Stack gap="md">
      {showMeta && (
        <>
          <Text size="xs" c="dimmed">
            {t('webMore.social.platformsConnected', { n: connectedCount })}
          </Text>
          <MetaBusinessConnect />
          <SocialMetaConnect channels={channels} />
        </>
      )}

      {providerBlock(
        'linkedin',
        li?.companyPages
          ? t('webMore.social.liHelpPages')
          : t('webMore.social.liHelpPersonal'),
      )}

      {providerBlock(
        'youtube',
        <>
          {t('webMore.social.ytHelp')}
          {yt && yt.privacyStatus !== 'public' ? ` ${t('webMore.social.ytUploadedAs', { status: yt.privacyStatus })}` : ''}
          {ytQuotaText}
        </>,
      )}

      {accounts.some((a) => a.status === 'expired') && (
        <Alert color="orange" variant="light">
          {t('webMore.social.someExpired')}
        </Alert>
      )}
    </Stack>
  );
}
