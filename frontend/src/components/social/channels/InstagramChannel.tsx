'use client';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';

import { env } from '@/config/env.config';
import { useState, useEffect } from 'react';
import {
  Anchor,
  Title,
  Text,
  Paper,
  TextInput,
  Button,
  Stack,
  Group,
  Badge,
  Code,
  CopyButton,
  ActionIcon,
  Tooltip,
  Alert,
  Select,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { IconCopy, IconCheck, IconBrandInstagram, IconInfoCircle, IconAlertCircle } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

type InstagramTokenHealth = {
  expiresAt: string | null;
  refreshedAt: string | null;
  daysRemaining: number | null;
  state: 'ok' | 'expiring' | 'expired' | 'invalid';
  error: string | null;
  username: string | null;
};

export function InstagramChannel() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const { t } = useT();
  const [loading, setLoading] = useState(true);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [instanceStatus, setInstanceStatus] = useState<string | null>(null);
  const [tokenHealth, setTokenHealth] = useState<InstagramTokenHealth | null>(null);
  const [verifyToken, setVerifyToken] = useState<string>('');
  const [webhookUrl, setWebhookUrl] = useState<string>('');
  const [aiMode, setAiMode] = useState<string>('active');
  const [igInstance, setIgInstance] = useState<any | null>(null);
  // An org can connect several Instagram accounts: the settings below are for the picked one.
  const [accounts, setAccounts] = useState<any[]>([]);

  const form = useForm({
    initialValues: {
      appId: '',
      appSecret: '',
      pageId: '',
      instagramAccountId: '',
      pageAccessToken: '',
    },
  });

  const applyInstance = (instance: any) => {
    if (!instance) return;
    setInstanceId(instance.id);
    setInstanceStatus(instance.status || null);
    setVerifyToken(instance.verifyToken || '');
    setAiMode(instance.aiMode || 'active');
    setTokenHealth(instance.tokenHealth || null);
    setIgInstance(instance);
  };

  const showAccount = (instance: any) => {
    applyInstance(instance);
    form.setValues({
      appId: instance.appId || '',
      // Secrets come back masked; blank on save keeps the stored value.
      appSecret: '',
      pageId: instance.pageId || '',
      instagramAccountId: instance.instagramAccountId || '',
      pageAccessToken: '',
    });
  };

  useEffect(() => {
    // Generate Webhook URL based on current origin
    if (typeof window !== 'undefined') {
      const envWebhook = process.env.NEXT_PUBLIC_WEBHOOK_URL;
      if (envWebhook) {
        setWebhookUrl(`${envWebhook}/instagram`);
      } else {
        const origin = window.location.origin;
        const baseUrl = env.NEXT_PUBLIC_API_URL || origin.replace('3000', '4000');
        setWebhookUrl(`${baseUrl}/webhooks/instagram`);
      }
    }

    if (!organizationId) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    const fetchInstance = async () => {
      try {
        setLoading(true);
        const res = await api.get<any>(`/organizations/${organizationId}/instagram-instances`);

        const list = Array.isArray(res) ? res : res ? [res] : [];
        if (isMounted) {
          setAccounts(list);
          if (list[0]) showAccount(list[0]);
        }
      } catch (error) {
        console.error('Failed to fetch Instagram instance', error);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    fetchInstance();

    return () => {
      isMounted = false;
    };
  }, [organizationId]);



  const accountLabel = (a: any) =>
    a?.tokenHealth?.username ? `@${a.tokenHealth.username}` : a?.name || a?.instagramAccountId || a?.id;

  const handleSave = async (values: typeof form.values) => {
    try {
      const res: any = await api.post(`/organizations/${organizationId}/instagram-instances`, {
        ...values,
        ...(instanceId ? { instanceId } : {}),
      });
      const saved = Array.isArray(res) ? res[0] : res;
      applyInstance(saved);
      if (saved?.id) {
        setAccounts((prev) =>
          prev.some((a) => a.id === saved.id) ? prev.map((a) => (a.id === saved.id ? saved : a)) : [...prev, saved],
        );
      }
      const health = saved?.tokenHealth as InstagramTokenHealth | undefined;
      if (health?.state === 'invalid' || health?.state === 'expired') {
        notifications.show({
          title: t('webSettings.instagram.tokenInvalid'),
          message: health.error || t('webSettings.instagram.tokenRejected'),
          color: 'danger',
        });
        return;
      }
      notifications.show({
        title: t('app.saved'),
        message: health?.username
          ? t('webSettings.instagram.connectedAs', { user: health.username })
          : t('webSettings.instagram.savedBody'),
        color: 'success',
      });
    } catch (error: any) {
      notifications.show({
        title: t('app.notSaved'),
        message: error.response?.data?.message || t('webSettings.messenger.saveFailed'),
        color: 'danger',
      });
    }
  };

  const generateVerifyToken = async () => {
    if (!instanceId) return;
    try {
      const res: any = await api.post(`/organizations/${organizationId}/instagram-instances/${instanceId}/generate-verify-token`);
      setVerifyToken(res[0].verifyToken);
      setAccounts((prev) => prev.map((x) => (x.id === instanceId ? { ...x, verifyToken: res[0].verifyToken } : x)));
      notifications.show({
        title: t('app.done'),
        message: t('webSettings.messenger.tokenNew'),
        color: 'success',
      });
    } catch (error: any) {
      notifications.show({
        title: t('app.failed'),
        message: t('webSettings.instagram.tokenGenFailed'),
        color: 'danger',
      });
    }
  };

  const handleAiModeChange = async (val: string | null) => {
    if (!val || !instanceId) return;
    try {
      await api.patch(`/organizations/${organizationId}/instagram-instances/${instanceId}/ai-mode`, { aiMode: val });
      setAiMode(val);
      setAccounts((prev) => prev.map((a) => (a.id === instanceId ? { ...a, aiMode: val } : a)));
      notifications.show({ title: t('app.saved'), message: t('webSettings.messenger.aiModeSaved'), color: 'success' });
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webSettings.messenger.aiModeFailed'), color: 'danger' });
    }
  };

  if (loading) {
    return <Text>{t('app.loading')}</Text>;
  }

  return (
    <Stack gap="xl" maw={800}>
      <div>
        <Group mb="xs">
          <IconBrandInstagram size={32} />
          <Title order={3}>{t('webSettings.instagram.title')}</Title>
          <DoItWithAgentButton playbooks={['ig_fb_page']} />
        </Group>
        <Text c="dimmed">
{t('webSettings.instagram.subtitle')}        </Text>
      </div>

      {accounts.length > 1 && (
        <Select
          label={t('webSettings.instagram.accountPick')}
          description={t('webSettings.instagram.accountPickHelp')}
          data={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
          value={instanceId}
          allowDeselect={false}
          onChange={(id) => {
            const next = accounts.find((a) => a.id === id);
            if (next) showAccount(next);
          }}
        />
      )}

      {tokenHealth && (
        <Alert
          icon={
            tokenHealth.state === 'ok' ? (
              <IconInfoCircle size={16} />
            ) : (
              <IconAlertCircle size={16} />
            )
          }
          color={
            tokenHealth.state === 'ok'
              ? 'success'
              : tokenHealth.state === 'expiring'
                ? 'caution'
                : 'danger'
          }
          title={
            tokenHealth.state === 'ok'
              ? tokenHealth.username
                ? t('webSettings.instagram.connectedAsTitle', { user: tokenHealth.username })
                : t('webSettings.instagram.healthy')
              : tokenHealth.state === 'expiring'
                ? t('webSettings.instagram.expiring')
                : t('webSettings.instagram.reconnect')
          }
        >
          {tokenHealth.state === 'ok' && (
            <Text size="sm">
              {t('webSettings.instagram.okBody', { 
                when: `${
                  tokenHealth.expiresAt
                    ? new Date(tokenHealth.expiresAt).toLocaleDateString()
                    : t('webSettings.instagram.in60')
                }${
                  tokenHealth.daysRemaining != null
                    ? ` (${t('webSettings.instagram.daysLeft', { n: tokenHealth.daysRemaining })})`
                    : ''
                }`,
               })}{' '}
              {t('webSettings.instagram.okBody2')}
            </Text>
          )}
          {tokenHealth.state === 'expiring' && (
            <Text size="sm">
              {t('webSettings.instagram.expiringBody', { 
                date: tokenHealth.expiresAt
                  ? ` (${new Date(tokenHealth.expiresAt).toLocaleDateString()})`
                  : '',
               })}
            </Text>
          )}
          {(tokenHealth.state === 'expired' || tokenHealth.state === 'invalid') && (
            <Text size="sm">
              {t('webSettings.instagram.expiredBody')}
              {tokenHealth.error ? ` ${tokenHealth.error}` : ''}
            </Text>
          )}
        </Alert>
      )}

      {instanceStatus === 'ERROR' && !tokenHealth && (
        <Alert icon={<IconAlertCircle size={16} />} color="danger" title={t('webSettings.instagram.disconnected')}>
{t('webSettings.instagram.disconnectedBody')}        </Alert>
      )}

      {instanceId && (
        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Title order={4}>{t('webSettings.instagram.aiConfig')}</Title>
            <Group grow>
              <Select
                label={t('webSettings.messenger.aiMode')}
                description={t('webSettings.instagram.aiModeHelp')}
                data={[
                  { value: 'active', label: t('webSettings.messenger.modeActive') },
                  { value: 'passive', label: t('webSettings.messenger.modePassive') },
                  { value: 'disabled', label: t('webSettings.messenger.modeOff') }
                ]}
                value={aiMode}
                onChange={handleAiModeChange}
              />
            </Group>
          </Stack>
        </Paper>
      )}

      {instanceId && igInstance && (
        <Paper withBorder p="md" radius="md">
          <Title order={4}>{t('webSettings.messenger.autoFu')}</Title>
          <Text size="sm" c="dimmed">
              {t('webSettings.instagram.autoFuBody', { 
                state:
                  igInstance.followupsEnabled !== false
                    ? t('webSettings.escalations.on')
                    : t('webSettings.escalations.off'),
               })}{' '}
              <Anchor href="/dashboard/ai-orchestration?tab=followups" size="sm">
                {t('webSettings.messenger.autoFuLink')}
              </Anchor>
              .
            </Text>
        </Paper>
      )}

      <Paper withBorder p="md" radius="md">
        <form onSubmit={form.onSubmit(handleSave)}>
          <Stack gap="md">
            <Title order={4}>{t('webSettings.instagram.creds')}</Title>
            <Alert icon={<IconInfoCircle size={16} />} color="info">
{t('webSettings.instagram.credsHelp')}            </Alert>
            
            <TextInput
              label="App ID"
              placeholder={t('webSettings.instagram.appIdPh')}
              {...form.getInputProps('appId')}
            />
            
            <TextInput
              label="App Secret"
              type="password"
              placeholder={
                igInstance?.hasAppSecret
                  ? t('webSettings.messenger.secretSaved', { hint: igInstance.appSecret })
                  : t('webSettings.messenger.appSecretPh')
              }
              {...form.getInputProps('appSecret')}
            />

            {/* Removed Facebook Page ID since we shifted to standalone Instagram API */}

            <TextInput
              label={t('webSettings.instagram.accountId')}
              description={t('webSettings.instagram.accountIdHelp')}
              placeholder={t('webSettings.instagram.accountIdPh')}
              {...form.getInputProps('instagramAccountId')}
            />

            <TextInput
              label={t('webSettings.instagram.token')}
              description={t('webSettings.instagram.tokenHelp')}
              type="password"
              placeholder={
                igInstance?.hasAccessToken
                  ? t('webSettings.messenger.secretSaved', { hint: igInstance.pageAccessToken })
                  : undefined
              }
              {...form.getInputProps('pageAccessToken')}
            />

            <Group justify="flex-end">
              <Button type="submit">{t('webSettings.instagram.saveCreds')}</Button>
            </Group>
          </Stack>
        </form>
      </Paper>

      {instanceId && (
        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Title order={4}>{t('webSettings.instagram.webhook')}</Title>
            <Text c="dimmed" size="sm">
{t('webSettings.instagram.webhookHelp')}            </Text>

            <div>
              <Text fw={500} size="sm" mb={4}>{t('webSettings.messenger.callback')}</Text>
              <Group gap="xs">
                <Code block style={{ flex: 1 }}>{webhookUrl}</Code>
                <CopyButton value={webhookUrl} timeout={2000}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? t('app.copied') : t('app.copy')} withArrow position="right">
                      <ActionIcon color={copied ? 'primary' : 'neutral'} onClick={copy} variant="subtle">
                        {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
            </div>

            <div>
              <Text fw={500} size="sm" mb={4}>{t('webSettings.messenger.verify')}</Text>
              <Group gap="xs">
                <Code block style={{ flex: 1 }}>{verifyToken}</Code>
                <CopyButton value={verifyToken} timeout={2000}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? t('app.copied') : t('app.copy')} withArrow position="right">
                      <ActionIcon color={copied ? 'primary' : 'neutral'} onClick={copy} variant="subtle">
                        {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
            </div>

            <Group mt="xs">
              <Button variant="light" size="xs" onClick={generateVerifyToken}>
{t('webSettings.instagram.genToken')}              </Button>
            </Group>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
