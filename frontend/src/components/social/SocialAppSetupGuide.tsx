'use client';

import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Checkbox,
  Code,
  CopyButton,
  Group,
  List,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCopy, IconExternalLink, IconInfoCircle } from '@tabler/icons-react';
import { SocialOAuthProvider, SocialProviderSetup, SocialService } from '@/services/social.service';
import { useT } from '@/i18n/app';

function CopyField({ value }: { value: string }) {
  const { t } = useT();
  return (
    <Group gap={4} wrap="nowrap">
      <Code style={{ wordBreak: 'break-all' }}>{value}</Code>
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
            <ActionIcon variant="subtle" onClick={copy} aria-label={t('app.copy')}>
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Anchor href={href} target="_blank" rel="noreferrer">
      {children} <IconExternalLink size={12} style={{ verticalAlign: 'middle' }} />
    </Anchor>
  );
}

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <Group align="flex-start" wrap="nowrap" gap="sm">
      <ThemeIcon size={22} radius="xl" variant="light">
        <Text size="xs" fw={700}>
          {n}
        </Text>
      </ThemeIcon>
      <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500}>
          {title}
        </Text>
        {children && (
          <Text size="sm" c="dimmed" component="div">
            {children}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

function LinkedInSteps({ redirectUri }: { redirectUri: string }) {
  const { t } = useT();
  return (
    <Stack gap="sm">
      <Step n={1} title={t('webMore.social.li1Title')}>
        {t('webMore.social.open')}{' '}
        <Ext href="https://www.linkedin.com/developers/apps/new">LinkedIn Developers → Create app</Ext>.{' '}
        {t('webMore.social.li1Body')}
      </Step>
      <Step n={2} title={t('webMore.social.li2Title')}>
        {t('webMore.social.li2Body')}
      </Step>
      <Step n={3} title={t('webMore.social.li3Title')}>
        {t('webMore.social.li3Intro')}
        <List size="sm" mt={4}>
          <List.Item>{t('webMore.social.li3a')}</List.Item>
          <List.Item>{t('webMore.social.li3b')}</List.Item>
        </List>
      </Step>
      <Step n={4} title={t('webMore.social.li4Title')}>
        {t('webMore.social.li4Body')}
        <CopyField value={redirectUri} />
      </Step>
      <Step n={5} title={t('webMore.social.copyKeys')}>
        {t('webMore.social.li5Body')}
      </Step>
    </Stack>
  );
}

function YouTubeSteps({ redirectUri }: { redirectUri: string }) {
  const { t } = useT();
  return (
    <Stack gap="sm">
      <Step n={1} title={t('webMore.social.yt1Title')}>
        {t('webMore.social.open')}{' '}
        <Ext href="https://console.cloud.google.com/projectcreate">Google Cloud → New project</Ext>{' '}
        {t('webMore.social.yt1Body')}
      </Step>
      <Step n={2} title={t('webMore.social.yt2Title')}>
        {t('webMore.social.open')}{' '}
        <Ext href="https://console.cloud.google.com/apis/library/youtube.googleapis.com">YouTube Data API v3</Ext>{' '}
        {t('webMore.social.yt2Body')}
      </Step>
      <Step n={3} title={t('webMore.social.yt3Title')}>
        {t('webMore.social.open')}{' '}
        <Ext href="https://console.cloud.google.com/auth/overview">Google Auth Platform</Ext> → Get started.{' '}
        {t('webMore.social.yt3Body')} <Code>youtube.upload</Code>, <Code>youtube.readonly</Code>.{' '}
        {t('webMore.social.yt3Body2')}
      </Step>
      <Step n={4} title={t('webMore.social.yt4Title')}>
        {t('webMore.social.open')}{' '}
        <Ext href="https://console.cloud.google.com/auth/clients">Clients → Create client</Ext>.{' '}
        {t('webMore.social.yt4Body')}
        <CopyField value={redirectUri} />
      </Step>
      <Step n={5} title={t('webMore.social.copyKeys')}>
        {t('webMore.social.yt5Body')}
      </Step>
      <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} p="xs">
        <Text size="xs">
          {t('webMore.social.ytTestingBefore')}{' '}
          <Ext href="https://support.google.com/youtube/contact/yt_api_form">YouTube API audit</Ext>.{' '}
          {t('webMore.social.ytTestingAfter')}
        </Text>
      </Alert>
    </Stack>
  );
}

/**
 * Step-by-step guide for an org to create its own LinkedIn / Google app and paste the keys.
 * The keys are checked by the server before they are saved.
 */
export function SocialAppSetupGuide({
  provider,
  setup,
  onDone,
}: {
  provider: SocialOAuthProvider;
  setup: SocialProviderSetup;
  onDone?: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const own = setup.ownApp;
  const [clientId, setClientId] = useState(own?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [personal, setPersonal] = useState(own ? own.scopes.includes('w_member_social') : true);
  const [pages, setPages] = useState(own ? own.scopes.includes('w_organization_social') : false);

  const save = useMutation({
    mutationFn: () =>
      SocialService.accounts.saveApp(provider, {
        clientId: clientId.trim(),
        ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
        ...(provider === 'linkedin' ? { linkedinPersonal: personal, linkedinPages: pages } : {}),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
      setClientSecret('');
      notifications.show({
        color: 'green',
        message: res.verified
          ? t('webMore.social.keysChecked')
          : t('webMore.social.keysSavedUnchecked'),
      });
      onDone?.();
    },
    onError: (err: Error) => notifications.show({ color: 'red', title: t('app.notSaved'), message: err.message }),
  });

  const canSave =
    clientId.trim().length > 0 &&
    (clientSecret.trim().length > 0 || (own && own.clientId === clientId.trim())) &&
    (provider !== 'linkedin' || personal || pages);

  return (
    <Stack gap="md">
      {provider === 'linkedin' ? (
        <LinkedInSteps redirectUri={setup.redirectUri} />
      ) : (
        <YouTubeSteps redirectUri={setup.redirectUri} />
      )}
      <Stack gap="xs">
        <TextInput
          label="Client ID"
          value={clientId}
          onChange={(e) => setClientId(e.currentTarget.value)}
          autoComplete="off"
        />
        <PasswordInput
          label="Client Secret"
          placeholder={own ? t('webMore.social.secretSavedPh') : undefined}
          value={clientSecret}
          onChange={(e) => setClientSecret(e.currentTarget.value)}
          autoComplete="new-password"
          description={t('webMore.social.secretHelp')}
        />
        {provider === 'linkedin' && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webMore.social.appProducts')}
            </Text>
            <Checkbox
              checked={personal}
              onChange={(e) => setPersonal(e.currentTarget.checked)}
              label={t('webMore.social.liPersonal')}
            />
            <Checkbox
              checked={pages}
              onChange={(e) => setPages(e.currentTarget.checked)}
              label={t('webMore.social.liPages')}
            />
            <Text size="xs" c="dimmed">
              {t('webMore.social.tickOnlyApproved')}
            </Text>
          </Stack>
        )}
        <Group>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!canSave}>
            {t('webMore.social.checkSaveKeys')}
          </Button>
        </Group>
      </Stack>
    </Stack>
  );
}
