'use client';
import { useEffect } from 'react';
import Link from 'next/link';

import {
  Card,
  Title,
  Text,
  Switch,
  TextInput,
  NumberInput,
  Button,
  Stack,
  Group,
  Anchor,
  PasswordInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OrganizationsService } from '@/services/organizations.service';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type CatalogSyncStatus = {
  enabled?: boolean;
  lastCatalogSyncedAt?: string | null;
  lastCatalogSyncStatus?: string | null;
  lastCatalogSyncError?: string | null;
  lastCatalogSyncCounts?: Record<string, number> | null;
  mirrorCount?: number;
  syncIntervalMinutes?: number;
  embedding?: {
    ready: number;
    pending: number;
    failed: number;
    skipped: number;
    total: number;
    embeddable: number;
    percent: number;
    inProgress: boolean;
  };
};

export default function IntegrationsSettingsPage() {
  const queryClient = useQueryClient();
  const { t } = useT();

  const { data: settings, isLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });

  const { data: syncStatus, refetch: refetchSyncStatus } =
    useQuery<CatalogSyncStatus>({
      queryKey: ['catalog-sync-status'],
      queryFn: () => api.get('/products/catalog-sync/status'),
      enabled: !!settings?.externalIntegrations?.productApi?.enabled,
    });

  const form = useForm({
    initialValues: {
      enabled: false,
      searchUrl: '',
      apiKey: '',
      categoriesUrl: '',
      syncIntervalMinutes: 30,
    },
  });

  const blockBotForm = useForm({
    initialValues: {
      enabled: false,
      baseUrl: 'https://easystone.co.in/api',
      sanctumToken: '',
      userId: 1,
      allowAnyMember: false,
    },
  });

  useEffect(() => {
    if (settings?.externalIntegrations?.productApi) {
      form.setValues({
        enabled: !!settings.externalIntegrations.productApi.enabled,
        searchUrl: settings.externalIntegrations.productApi.searchUrl || '',
        apiKey: settings.externalIntegrations.productApi.apiKey || '',
        categoriesUrl:
          settings.externalIntegrations.productApi.categoriesUrl || '',
        syncIntervalMinutes:
          settings.externalIntegrations.productApi.syncIntervalMinutes || 30,
      });
    }
    const bb = settings?.externalIntegrations?.blockBot;
    if (bb) {
      blockBotForm.setValues({
        enabled: !!bb.enabled,
        baseUrl: bb.baseUrl || 'https://easystone.co.in/api',
        sanctumToken: bb.sanctumToken || '',
        userId: Number(bb.userId) || 1,
        allowAnyMember: !!bb.allowAnyMember,
      });
    }
  }, [settings]);

  const updateSettingsMutation = useMutation({
    mutationFn: (newSettings: Record<string, any>) =>
      OrganizationsService.updateSettings(newSettings),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.integrations.saved'),
        color: 'success',
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.notSaved'),
        message: error?.message || t('webSettings.integrations.saveFailed'),
        color: 'danger',
      });
    },
  });

  const syncNowMutation = useMutation({
    mutationFn: () => api.post('/products/catalog-sync', {}),
    onSuccess: (res: any) => {
      refetchSyncStatus();
      notifications.show({
        title: res?.queued === false ? t('webSettings.integrations.syncRunning') : t('webSettings.integrations.syncQueued'),
        message:
          res?.queued === false
            ? t('webSettings.integrations.syncRunningBody')
            : t('webSettings.integrations.syncStarted'),
        color: 'success',
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('webSettings.integrations.syncFailed'),
        message: error?.message || t('webSettings.integrations.syncStartFailed'),
        color: 'danger',
      });
    },
  });

  const backfillMutation = useMutation({
    mutationFn: () =>
      api.post('/products/catalog-embed-backfill', { force: true }),
    onSuccess: (res: any) => {
      notifications.show({
        title: t('webSettings.integrations.backfillQueued'),
        message: res?.multimodalEmbeddingEnabled
          ? t('webSettings.integrations.backfillMulti', { n: res?.enqueued ?? 0 })
          : t('webSettings.integrations.backfillText', { n: res?.enqueued ?? 0 }),
        color: 'success',
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('webSettings.integrations.backfillFailed'),
        message: error?.message || t('webSettings.integrations.backfillQueueFailed'),
        color: 'danger',
      });
    },
  });

  const handleSubmit = (values: typeof form.values) => {
    const externalIntegrations = {
      ...(settings?.externalIntegrations || {}),
      productApi: {
        ...values,
        syncIntervalMinutes: Math.min(
          1440,
          Math.max(15, Number(values.syncIntervalMinutes) || 30),
        ),
      },
    };

    updateSettingsMutation.mutate({ externalIntegrations });
  };

  const handleBlockBotSubmit = (values: typeof blockBotForm.values) => {
    const externalIntegrations = {
      ...(settings?.externalIntegrations || {}),
      blockBot: {
        enabled: values.enabled,
        baseUrl: values.baseUrl || 'https://easystone.co.in/api',
        sanctumToken: values.sanctumToken,
        userId: Number(values.userId) || 1,
        allowAnyMember: values.allowAnyMember,
      },
    };

    updateSettingsMutation.mutate({ externalIntegrations });
  };

  if (isLoading) return <Text>{t('app.loading')}</Text>;

  return (
    <Stack gap="xl">
      <div>
        <Title order={2}>{t('webSettings.nav.integrations')}</Title>
        <Text c="dimmed">{t('webSettings.integrations.subtitle')}</Text>
      </div>

      <Card withBorder radius="md">
        <Title order={4} mb="md">
{t('webSettings.integrations.extTitle')}        </Title>
        <Text c="dimmed" mb="xl" size="sm">
          {t('webSettings.integrations.extHelp')}
        </Text>

        <form onSubmit={form.onSubmit(handleSubmit)}>
          <Stack gap="md">
            <Switch
              label={t('webSettings.integrations.enableExt')}
              {...form.getInputProps('enabled', { type: 'checkbox' })}
            />

            {form.values.enabled && (
              <>
                <TextInput
                  label={t('webSettings.integrations.searchUrl')}
                  placeholder="https://search.easystone.co.in/indexes/block_forms_index/search"
                  description={t('webSettings.integrations.searchUrlHelp')}
                  {...form.getInputProps('searchUrl')}
                  required
                />
                <TextInput
                  label={t('webSettings.integrations.apiKey')}
                  placeholder="e19551d3bb..."
                  {...form.getInputProps('apiKey')}
                  required
                />
                <TextInput
                  label={t('webSettings.integrations.catUrl')}
                  placeholder="https://easystone.co.in/api/get-categories"
                  {...form.getInputProps('categoriesUrl')}
                />
                <NumberInput
                  label={t('webSettings.integrations.syncFreq')}
                  description={t('webSettings.integrations.syncFreqHelp')}
                  min={15}
                  max={1440}
                  {...form.getInputProps('syncIntervalMinutes')}
                />
                <Group>
                  <Button
                    variant="light"
                    type="button"
                    loading={syncNowMutation.isPending}
                    onClick={() => syncNowMutation.mutate()}
                  >
{t('webSettings.integrations.syncNow')}                  </Button>
                  <Button
                    variant="subtle"
                    type="button"
                    loading={backfillMutation.isPending}
                    onClick={() => backfillMutation.mutate()}
                  >
{t('webSettings.integrations.backfill')}                  </Button>
                  <Text size="sm" c="dimmed">
                    {syncStatus?.lastCatalogSyncedAt
                      ? t('webSettings.integrations.lastSync', { 
                          when: new Date(syncStatus.lastCatalogSyncedAt).toLocaleString(),
                          status: syncStatus.lastCatalogSyncStatus || '—',
                          min: form.values.syncIntervalMinutes || 30,
                          count: syncStatus.mirrorCount ?? 0,
                         })
                      : t('webSettings.integrations.notSynced')}
                  </Text>
                </Group>
                {syncStatus?.lastCatalogSyncError && (
                  <Text size="sm" c="danger">
                    {syncStatus.lastCatalogSyncError}
                  </Text>
                )}
              </>
            )}

            <Group justify="flex-end" mt="md">
              <Button
                type="submit"
                loading={updateSettingsMutation.isPending}
              >
{t('webSettings.integrations.saveInt')}              </Button>
            </Group>
          </Stack>
        </form>
      </Card>

      <Card withBorder radius="md">
        <Title order={4} mb="md">
{t('webSettings.integrations.esTitle')}        </Title>
        <Text c="dimmed" mb="xl" size="sm">
          {t('webSettings.integrations.esHelp')}
        </Text>

        <form onSubmit={blockBotForm.onSubmit(handleBlockBotSubmit)}>
          <Stack gap="md">
            <Switch
              label={t('webSettings.integrations.esConnect')}
              {...blockBotForm.getInputProps('enabled', { type: 'checkbox' })}
            />

            {blockBotForm.values.enabled && (
              <>
                <TextInput
                  label={t('webSettings.integrations.esBase')}
                  placeholder="https://easystone.co.in/api"
                  {...blockBotForm.getInputProps('baseUrl')}
                />
                <PasswordInput
                  label={t('webSettings.integrations.esToken')}
                  description={t('webSettings.integrations.esTokenHelp')}
                  {...blockBotForm.getInputProps('sanctumToken')}
                  required
                />
                <NumberInput
                  label={t('webSettings.integrations.esUser')}
                  min={1}
                  {...blockBotForm.getInputProps('userId')}
                  required
                />
                <Text size="sm" c="dimmed">
                  {t('webSettings.integrations.esGroupsPre')}{' '}
                  <Anchor component={Link} href="/dashboard/whatsapp-groups">
                    {t('webSettings.integrations.esGroupsLink')}
                  </Anchor>{' '}
                  {t('webSettings.integrations.esGroupsPost')}
                </Text>
              </>
            )}

            <Group justify="flex-end" mt="md">
              <Button
                type="submit"
                loading={updateSettingsMutation.isPending}
              >
{t('webSettings.integrations.saveEs')}              </Button>
            </Group>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
