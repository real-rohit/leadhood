'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Avatar, Badge, Button, Checkbox, Group, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandFacebook, IconInfoCircle, IconTrash } from '@tabler/icons-react';
import { MetaDiscovery, SocialChannelAccount, SocialService } from '@/services/social.service';
import { loadFacebookSdk } from '@/utils/facebook-sdk';
import { useT } from '@/i18n/app';
import { ChannelIcon } from './SocialPostComposer';

type Pick = { facebook: boolean; instagram: boolean };

/**
 * Facebook Pages + Instagram: one Meta login, then tick the accounts to add. Replaces the
 * old per-account token forms in Messenger / Instagram settings.
 */
export function SocialMetaConnect({ channels }: { channels: SocialChannelAccount[] }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: status } = useQuery({ queryKey: ['social-meta-status'], queryFn: () => SocialService.meta.status() });
  const [discovery, setDiscovery] = useState<MetaDiscovery | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [signingIn, setSigningIn] = useState(false);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['social-channels'] });
    queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
  };

  const discover = useMutation({
    mutationFn: (login: { code?: string; accessToken?: string }) => SocialService.meta.connect(login),
    onSuccess: (d) => {
      setDiscovery(d);
      // Everything new is ticked; the person unticks what they don't want.
      setPicks(
        Object.fromEntries(
          d.pages.map((p) => [
            p.pageId,
            { facebook: !p.alreadyFacebook, instagram: Boolean(p.instagram) && !p.alreadyInstagram },
          ]),
        ),
      );
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const save = useMutation({
    mutationFn: () =>
      SocialService.meta.save({
        sessionId: discovery!.sessionId,
        selections: Object.entries(picks).map(([pageId, p]) => ({ pageId, ...p })),
      }),
    onSuccess: (res) => {
      notifications.show({
        color: 'green',
        message: t('webMore.social.metaSaved', { fb: res.facebook, ig: res.instagram }),
      });
      if (res.skipped.length) {
        notifications.show({
          color: 'orange',
          message: t('webMore.social.metaIgSkipped', { names: res.skipped.join(', ') }),
        });
      }
      setDiscovery(null);
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const disconnect = useMutation({
    mutationFn: (c: SocialChannelAccount) => SocialService.meta.disconnect(c.channel as 'facebook' | 'instagram', c.instanceId),
    onSuccess: refresh,
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const signIn = async () => {
    if (!status?.appId) return;
    setSigningIn(true);
    try {
      const FB = await loadFacebookSdk(status.appId, status.graphVersion);
      FB.login(
        (res) => {
          setSigningIn(false);
          const auth = res?.authResponse;
          if (auth?.code) discover.mutate({ code: auth.code });
          else if (auth?.accessToken) discover.mutate({ accessToken: auth.accessToken });
          // No auth response: the popup was closed, nothing to do.
        },
        status.configId
          ? { config_id: status.configId, response_type: 'code', override_default_response_type: true }
          : { scope: status.scopes.join(','), return_scopes: true },
      );
    } catch (err) {
      setSigningIn(false);
      notifications.show({ color: 'red', message: (err as Error).message || t('webMore.social.metaSessionLost') });
    }
  };

  const meta = channels.filter((c) => c.channel === 'facebook' || c.channel === 'instagram');
  const nothingTicked = !Object.values(picks).some((p) => p.facebook || p.instagram);

  return (
    <Stack gap={6}>
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs">
          <ChannelIcon channel="facebook" size={18} />
          <ChannelIcon channel="instagram" size={18} />
          <Text size="sm" fw={500}>
            Facebook & Instagram
          </Text>
        </Group>
        {status?.configured && (
          <Button
            size="xs"
            variant="light"
            leftSection={<IconBrandFacebook size={14} />}
            loading={signingIn || discover.isPending}
            onClick={signIn}
          >
            {meta.length ? t('webMore.social.metaAddMore') : t('webMore.social.metaSignIn')}
          </Button>
        )}
      </Group>

      {status && !status.configured && (
        <Alert color="orange" variant="light" icon={<IconInfoCircle size={16} />} ml="lg">
          {t('webMore.social.metaNotSetUp')}
        </Alert>
      )}

      {meta.length === 0 && status?.configured && (
        <Text size="sm" c="dimmed" pl="lg">
          {t('webMore.social.metaNone')}
        </Text>
      )}
      {meta.map((c) => (
        <Group key={`${c.channel}-${c.instanceId}`} gap="xs" pl="lg" wrap="nowrap">
          <ChannelIcon channel={c.channel} />
          <Text size="sm" truncate>
            {c.name}
          </Text>
          <Badge size="xs" color={c.connected ? 'green' : 'red'} variant="light">
            {c.connected ? t('webMore.social.connectedLower') : t('webMore.social.needsReconnect')}
          </Badge>
          <Tooltip label={t('webMore.social.disconnect')}>
            <Button
              size="compact-xs"
              variant="subtle"
              color="red"
              aria-label={t('webMore.social.disconnectName', { name: c.name })}
              loading={disconnect.isPending && disconnect.variables?.instanceId === c.instanceId}
              onClick={async () => {
                if (await askConfirm(t('webMore.social.metaDisconnectConfirm', { name: c.name }), { danger: true })) disconnect.mutate(c);
              }}
            >
              <IconTrash size={14} />
            </Button>
          </Tooltip>
        </Group>
      ))}
      <Text size="xs" c="dimmed" pl="lg">
        {t('webMore.social.metaHelp')}
      </Text>

      <Modal
        opened={Boolean(discovery)}
        onClose={() => setDiscovery(null)}
        title={t('webMore.social.metaPickTitle')}
        size="lg"
      >
        {discovery && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webMore.social.metaPickHelp')}
            </Text>
            {discovery.missingPermissions.length > 0 && (
              <Alert color="orange" variant="light">
                {t('webMore.social.metaMissingPerms', { list: discovery.missingPermissions.join(', ') })}
              </Alert>
            )}
            {discovery.pages.length === 0 && <Text size="sm">{t('webMore.social.metaNoPages')}</Text>}
            {discovery.pages.map((p) => {
              const pick = picks[p.pageId] ?? { facebook: false, instagram: false };
              const setPick = (patch: Partial<Pick>) => setPicks((s) => ({ ...s, [p.pageId]: { ...pick, ...patch } }));
              return (
                <Stack key={p.pageId} gap={4} p="xs" style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 8 }}>
                  <Group gap="xs" wrap="nowrap">
                    <Avatar src={p.avatarUrl} size={28} radius="xl">
                      {p.name.slice(0, 1)}
                    </Avatar>
                    <Checkbox
                      checked={pick.facebook}
                      onChange={(e) => setPick({ facebook: e.currentTarget.checked })}
                      label={`${p.name} · ${t('webMore.social.metaFbPage')}`}
                    />
                    {p.alreadyFacebook && (
                      <Badge size="xs" variant="light" color="gray">
                        {t('webMore.social.metaAlready')}
                      </Badge>
                    )}
                  </Group>
                  {p.instagram ? (
                    <Group gap="xs" pl={36} wrap="nowrap">
                      <Checkbox
                        checked={pick.instagram}
                        onChange={(e) => setPick({ instagram: e.currentTarget.checked })}
                        label={`${p.instagram.username ? `@${p.instagram.username}` : p.instagram.name || p.instagram.id} · Instagram`}
                      />
                      {p.alreadyInstagram && (
                        <Badge size="xs" variant="light" color="gray">
                          {t('webMore.social.metaAlready')}
                        </Badge>
                      )}
                    </Group>
                  ) : (
                    <Text size="xs" c="dimmed" pl={36}>
                      {t('webMore.social.metaIgNone')}
                    </Text>
                  )}
                </Stack>
              );
            })}
            <Group justify="flex-end">
              <Button loading={save.isPending} disabled={nothingTicked} onClick={() => save.mutate()}>
                {t('webMore.social.metaSave')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
