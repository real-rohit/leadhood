'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Title,
  Text,
  Paper,
  TextInput,
  PasswordInput,
  Button,
  Stack,
  Group,
  Switch,
  Alert,
  Divider,
  Badge,
  Code,
  List,
  ThemeIcon,
  NumberInput,
  Select,
  Anchor,
  Collapse,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconInfoCircle,
  IconRefresh,
  IconPlugConnected,
  IconCheck,
  IconBrandMeta,
} from '@tabler/icons-react';
import Link from 'next/link';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { MetaConnectStatusCard, MetaReconnectBanner } from '@/components/social/MetaBusinessConnect';
import { useT } from '@/i18n/app';
import { MetaGrowthSections } from '@/components/meta-ads/MetaGrowthSections';
import { MetaSignalHealth } from '@/components/meta-ads/MetaSignalHealth';
import { SitePixelHealth, SitePixelSettings } from '@/components/meta-ads/SitePixelSettings';

type MetaAdsConnection = {
  id: string;
  enabled: boolean;
  adAccountId: string | null;
  pageId: string | null;
  hasAccessToken: boolean;
  /** 'meta_login' = the Connect Meta sign-in supplies the token; the token itself never comes back. */
  tokenSource: 'meta_login' | 'manual' | null;
  syncIntervalMinutes: number;
  lastSyncAt: string | null;
  lastSyncSummary: {
    at?: string;
    forms?: number;
    fetched?: number;
    upserted?: number;
    matched?: number;
    insightsUpserted?: number;
  } | null;
  status: string;
};

export default function MetaAdsSettingsPage() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const { t } = useT();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [connection, setConnection] = useState<MetaAdsConnection | null>(null);
  // System User token paste: only for businesses that cannot use Connect Meta.
  const [showAdvanced, setShowAdvanced] = useState(false);

  const form = useForm({
    initialValues: {
      enabled: false,
      adAccountId: '',
      accessToken: '',
      pageId: '',
      syncIntervalMinutes: 60,
    },
  });

  const load = useCallback(async () => {
    if (!organizationId) return;
    setLoading(true);
    try {
      const data = await api.get<MetaAdsConnection>(
        `/organizations/${organizationId}/meta-ads`,
      );
      setConnection(data);
      // A pasted token is in use: show it open so it can be changed.
      if (data?.tokenSource === 'manual') setShowAdvanced(true);
      form.setValues({
        enabled: data.enabled,
        adAccountId: data.adAccountId || '',
        accessToken: '',
        pageId: data.pageId || '',
        syncIntervalMinutes: data.syncIntervalMinutes || 60,
      });
    } catch (err: any) {
      notifications.show({
        title: t('webSettings.metaAds.loadFailed'),
        message: err?.message || t('app.unknown'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async () => {
    if (!organizationId) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        enabled: form.values.enabled,
        adAccountId: form.values.adAccountId.trim() || null,
        pageId: form.values.pageId.trim() || null,
        syncIntervalMinutes: form.values.syncIntervalMinutes,
      };
      if (form.values.accessToken.trim()) {
        payload.accessToken = form.values.accessToken.trim();
      }
      const data = await api.patch<MetaAdsConnection>(
        `/organizations/${organizationId}/meta-ads`,
        payload,
      );
      setConnection(data);
      form.setFieldValue('accessToken', '');
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.metaAds.saved'),
        color: 'success',
      });
    } catch (err: any) {
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('app.unknown'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!organizationId) return;
    setTesting(true);
    try {
      const result = await api.post<{
        ok: boolean;
        name?: string | null;
        adAccountId?: string;
      }>(`/organizations/${organizationId}/meta-ads/test`, {});
      notifications.show({
        title: t('webSettings.metaAds.okTitle'),
        message: result.name
          ? t('webSettings.metaAds.reached', { name: result.name })
          : t('webSettings.metaAds.tokenOk'),
        color: 'success',
      });
      await load();
    } catch (err: any) {
      notifications.show({
        title: t('webSettings.metaAds.connFailed'),
        message: err?.message || t('webSettings.metaAds.checkPerms'),
        color: 'danger',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSync = async () => {
    if (!organizationId) return;
    setSyncing(true);
    try {
      const summary = await api.post<{
        fetched: number;
        matched: number;
        upserted: number;
        insightsUpserted: number;
      }>(`/organizations/${organizationId}/meta-ads/sync`, {});
      notifications.show({
        title: t('webSettings.metaAds.syncDone'),
        message: t('webSettings.metaAds.syncBody', { fetched: summary.fetched, matched: summary.matched, spend: summary.insightsUpserted }),
        color: 'success',
      });
      await load();
    } catch (err: any) {
      notifications.show({
        title: t('webSettings.integrations.syncFailed'),
        message: err?.message || t('app.unknown'),
        color: 'danger',
      });
    } finally {
      setSyncing(false);
    }
  };

  if (!organizationId) {
    return <Text c="dimmed">{t('webSettings.metaAds.signIn')}</Text>;
  }

  return (
    <Stack gap="lg" maw={820}>
      <MetaReconnectBanner href="/dashboard/settings/connections" />
      <MetaConnectStatusCard href="/dashboard/settings/connections" />
      <div>
        <Group gap="sm" mb={4}>
          <ThemeIcon variant="light" color="info" size="lg">
            <IconBrandMeta size={20} />
          </ThemeIcon>
          <Title order={2}>{t('webSettings.nav.metaAds')}</Title>
          {connection?.status && (
            <Badge
              color={
                connection.status === 'connected'
                  ? 'success'
                  : connection.status === 'error'
                    ? 'danger'
                    : 'neutral'
              }
            >
              {connection.status}
            </Badge>
          )}
        </Group>
        <Text c="dimmed" size="sm">
          {t('webSettings.metaAds.subtitle')}
        </Text>
      </div>

      <Paper withBorder p="md" radius="md">
        <Stack gap="md">
          <Switch
            label={t('webSettings.metaAds.autoSync')}
            description={t('webSettings.metaAds.autoSyncHelp')}
            disabled={loading}
            {...form.getInputProps('enabled', { type: 'checkbox' })}
          />

          <TextInput
            label={t('webSettings.metaAds.adAccount')}
            placeholder="act_1234567890"
            description={t('webSettings.metaAds.adAccountHelp')}
            disabled={loading}
            {...form.getInputProps('adAccountId')}
          />

          <TextInput
            label={t('webSettings.metaAds.pageId')}
            placeholder={t('webSettings.metaAds.pageIdPh')}
            description={t('webSettings.metaAds.pageIdHelp')}
            disabled={loading}
            {...form.getInputProps('pageId')}
          />

          <div>
            <Anchor component="button" type="button" size="sm" onClick={() => setShowAdvanced((v) => !v)}>
              {showAdvanced ? t('webSettings.metaAds.advancedHide') : t('webSettings.metaAds.advancedShow')}
            </Anchor>
            <Collapse expanded={showAdvanced}>
              <Stack gap="sm" mt="sm">
                <Alert icon={<IconInfoCircle size={16} />} title={t('webSettings.metaAds.needTitle')} color="info">
                  <Text size="sm" mb="xs">
                    {t('webSettings.metaAds.needBody1')}{' '}
                    <strong>System User</strong> {t('webSettings.metaAds.needBody2')}
                  </Text>
                  <List size="sm" spacing={4} mb="sm">
                    <List.Item>
                      <Code>leads_retrieval</Code> — {t('webSettings.metaAds.permLeads')}
                    </List.Item>
                    <List.Item>
                      <Code>ads_read</Code> — {t('webSettings.metaAds.permAds')}
                    </List.Item>
                    <List.Item>
                      <Code>ads_management</Code> — {t('webSettings.metaAds.permMgmt')}
                    </List.Item>
                  </List>
                  <Text size="sm" mb="xs">
                    {t('webSettings.metaAds.steps')}
                  </Text>
                  <List size="sm" type="ordered" spacing={4}>
                    <List.Item>
                      {t('webSettings.metaAds.step1')}
                    </List.Item>
                    <List.Item>
                      {t('webSettings.metaAds.step2')}
                    </List.Item>
                    <List.Item>
                      {t('webSettings.metaAds.step3')}
                    </List.Item>
                    <List.Item>
                      {t('webSettings.metaAds.step4a')} <Code>act_XXXXXXXX</Code>{' '}
                      {t('webSettings.metaAds.step4b')}
                    </List.Item>
                    <List.Item>
                      {t('webSettings.metaAds.step5a')}{' '}
                      <Code>leads_retrieval</Code> + <Code>ads_read</Code>
                    </List.Item>
                  </List>
                </Alert>
                <TextInput
                  label={t('webSettings.metaAds.token')}
                  placeholder={
                    connection?.hasAccessToken ? t('webMetaConnect.tokenSavedPh') : t('webSettings.metaAds.tokenPh')
                  }
                  description={
                    connection?.tokenSource === 'meta_login'
                      ? t('webMetaConnect.tokenFromLogin')
                      : t('webSettings.metaAds.tokenHelp')
                  }
                  disabled={loading}
                  autoComplete="off"
                  {...form.getInputProps('accessToken')}
                />
              </Stack>
            </Collapse>
          </div>

          <NumberInput
            label={t('webSettings.metaAds.interval')}
            min={15}
            disabled={loading}
            {...form.getInputProps('syncIntervalMinutes')}
          />

          <Group>
            <Button loading={saving} onClick={handleSave}>
              {t('app.save')}
            </Button>
            <Button
              variant="light"
              leftSection={<IconPlugConnected size={16} />}
              loading={testing}
              onClick={handleTest}
            >
{t('webSettings.metaAds.test')}            </Button>
            <Button
              variant="light"
              color="primary"
              leftSection={<IconRefresh size={16} />}
              loading={syncing}
              onClick={handleSync}
            >
{t('webSettings.metaAds.syncNow')}            </Button>
          </Group>

          {connection?.lastSyncAt && (
            <>
              <Divider />
              <Group gap="xs">
                <IconCheck size={16} color="var(--mantine-color-primary-6)" />
                <Text size="sm">
                  {t('webSettings.metaAds.lastSync', { when: new Date(connection.lastSyncAt).toLocaleString() })}
                  {connection.lastSyncSummary
                    ? ` — ${t('webSettings.metaAds.lastSyncSummary', { 
                        fetched: connection.lastSyncSummary.fetched ?? 0,
                        matched: connection.lastSyncSummary.matched ?? 0,
                        spend: connection.lastSyncSummary.insightsUpserted ?? 0,
                       })}`
                    : ''}
                </Text>
              </Group>
            </>
          )}
        </Stack>
      </Paper>

      <MetaCapiSection organizationId={organizationId} />
      <MetaSignalHealth
        organizationId={organizationId}
        canSend={['owner', 'admin', 'super_admin'].includes(String(userProfile?.role || ''))}
      />
      {/* M5: website pixel status (our own counts) next to the signal health, then its settings. */}
      <SitePixelHealth />
      <SitePixelSettings canEdit={['owner', 'admin', 'super_admin'].includes(String(userProfile?.role || ''))} />

      <MetaGrowthSections organizationId={organizationId} />

      <Text size="sm" c="dimmed">
        {t('webSettings.metaAds.after1')}{' '}
        <Text span component={Link} href="/dashboard/meta-ads" c="info" inherit>
          {t('webSettings.metaAds.after2')}
        </Text>{' '}
        {t('webSettings.metaAds.after3')}
      </Text>
    </Stack>
  );
}

type MetaCapiStatus = {
  enabled: boolean;
  datasetId: string | null;
  testEventCode: string | null;
  wabaId: string | null;
  whatsappDatasetId: string | null;
  whatsappToken: { saved: boolean; hint: string | null };
  ctwaRoute: { datasetId: string | null; datasetSource: 'whatsapp' | 'main'; tokenSource: 'whatsapp' | 'main' };
  ctwaSetupIssue: { reason: string; message: string; blockedEvents: number } | null;
  currency: string;
  messagingDatasetId?: string | null;
  realtime?: boolean;
  sendCheckout?: boolean;
  paymentEvent?: 'add_payment_info' | 'purchase' | 'off';
  sendDisqualified?: boolean;
  skipLowQuality?: boolean;
  sendHighIntent?: boolean;
  /** Days without a reply before a messaged form lead counts as Disqualified; null = off. */
  noReplyDays?: number | null;
  salesLedgerPurchases?: boolean;
  saleValueMode?: 'exact_and_estimated' | 'exact_only';
  personAttribution?: boolean;
  personAttributionDays?: number;
  extraIdentifiers?: boolean;
  ctwaHashedFallback?: boolean;
  ctwaPageId?: string | null;
  lastRun: { at: string; sent: number; failed: number; blocked?: number; skippedNoWabaId: number } | null;
  lastRealtimeRun?: { at: string; sent: number; failed: number; blocked?: number } | null;
  last30Days: Array<{ channel: string; eventName: string; status: string; n: number }>;
  valueSent30Days?: Array<{ eventName: string; currency: string | null; events: number; value: number }>;
  latency7Days?: { events: number; avgSeconds: number | null; medianSeconds: number | null; within5Minutes: number };
  recentErrors: Array<{ eventName: string; error: string | null; updatedAt: string }>;
};

/** Conversions API: sends ad leads' funnel stages back to Meta so ads find more leads like the good ones. */
function MetaCapiSection({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const [status, setStatus] = useState<MetaCapiStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sending, setSending] = useState(false);
  const [finding, setFinding] = useState(false);
  const form = useForm({
    initialValues: {
      enabled: false,
      datasetId: '',
      testEventCode: '',
      wabaId: '',
      whatsappDatasetId: '',
      whatsappAccessToken: '',
      messagingDatasetId: '',
      currency: '',
      realtime: true,
      sendCheckout: true,
      paymentEvent: 'add_payment_info',
      sendDisqualified: true,
      skipLowQuality: true,
      sendHighIntent: false,
      noReplyDays: '3',
      salesLedgerPurchases: false,
      saleValueMode: 'exact_and_estimated',
      personAttribution: false,
      personAttributionDays: 90,
      extraIdentifiers: false,
      ctwaHashedFallback: false,
      ctwaPageId: '',
    },
  });
  const base = `/organizations/${organizationId}/meta-ads/capi`;

  const apply = (data: MetaCapiStatus) => {
    setStatus(data);
    form.setValues({
      enabled: data.enabled,
      datasetId: data.datasetId || '',
      testEventCode: data.testEventCode || '',
      wabaId: data.wabaId || '',
      whatsappDatasetId: data.whatsappDatasetId || '',
      // Write-only: the saved token is never sent back, only "saved" + its hint.
      whatsappAccessToken: '',
      messagingDatasetId: data.messagingDatasetId || '',
      currency: data.currency || '',
      realtime: data.realtime !== false,
      sendCheckout: data.sendCheckout !== false,
      paymentEvent: data.paymentEvent || 'add_payment_info',
      sendDisqualified: data.sendDisqualified !== false,
      skipLowQuality: data.skipLowQuality !== false,
      sendHighIntent: data.sendHighIntent === true,
      noReplyDays: data.noReplyDays == null ? '0' : String(data.noReplyDays),
      salesLedgerPurchases: data.salesLedgerPurchases === true,
      saleValueMode: data.saleValueMode || 'exact_and_estimated',
      personAttribution: data.personAttribution === true,
      personAttributionDays: data.personAttributionDays ?? 90,
      extraIdentifiers: data.extraIdentifiers === true,
      ctwaHashedFallback: data.ctwaHashedFallback === true,
      ctwaPageId: data.ctwaPageId || '',
    });
  };

  useEffect(() => {
    api
      .get<MetaCapiStatus>(base)
      .then(apply)
      .catch(() => setStatus(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const fail = (title: string, err: any) =>
    notifications.show({ title, message: err?.message || t('app.unknown'), color: 'danger' });

  const save = async () => {
    setSaving(true);
    try {
      apply(
        await api.patch<MetaCapiStatus>(base, {
          enabled: form.values.enabled,
          datasetId: form.values.datasetId.trim() || null,
          testEventCode: form.values.testEventCode.trim() || null,
          wabaId: form.values.wabaId.trim() || null,
          whatsappDatasetId: form.values.whatsappDatasetId.trim() || null,
          messagingDatasetId: form.values.messagingDatasetId.trim() || null,
          currency: form.values.currency.trim() || null,
          realtime: form.values.realtime,
          sendCheckout: form.values.sendCheckout,
          paymentEvent: form.values.paymentEvent,
          sendDisqualified: form.values.sendDisqualified,
          skipLowQuality: form.values.skipLowQuality,
          sendHighIntent: form.values.sendHighIntent,
          noReplyDays: Number(form.values.noReplyDays) || 0,
          salesLedgerPurchases: form.values.salesLedgerPurchases,
          saleValueMode: form.values.saleValueMode,
          personAttribution: form.values.personAttribution,
          personAttributionDays: Number(form.values.personAttributionDays) || 90,
          extraIdentifiers: form.values.extraIdentifiers,
          ctwaHashedFallback: form.values.ctwaHashedFallback,
          ctwaPageId: form.values.ctwaPageId.trim() || null,
          // Sent only when a new one is typed; the saved token stays otherwise.
          ...(form.values.whatsappAccessToken.trim()
            ? { whatsappAccessToken: form.values.whatsappAccessToken.trim() }
            : {}),
        }),
      );
      notifications.show({ title: t('app.saved'), message: t('webSettings.metaAds.capiSaved'), color: 'success' });
    } catch (err: any) {
      fail(t('app.notSaved'), err);
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const res = await api.post<{ eventsReceived: number }>(`${base}/test`, {});
      notifications.show({
        title: t('webSettings.metaAds.capiTestOk'),
        message: t('webSettings.metaAds.capiTestBody', { n: res.eventsReceived }),
        color: 'success',
      });
    } catch (err: any) {
      fail(t('webSettings.metaAds.capiTestFailed'), err);
    } finally {
      setTesting(false);
    }
  };

  const clearWaToken = async () => {
    setSaving(true);
    try {
      apply(await api.patch<MetaCapiStatus>(base, { whatsappAccessToken: null }));
      notifications.show({ title: t('app.saved'), message: t('webSettings.metaAds.capiSaved'), color: 'success' });
    } catch (err: any) {
      fail(t('app.notSaved'), err);
    } finally {
      setSaving(false);
    }
  };

  const findWaDataset = async () => {
    setFinding(true);
    try {
      const res = await api.post<{ datasetId: string; created: boolean; status: MetaCapiStatus }>(
        `${base}/whatsapp-dataset`,
        {},
      );
      apply(res.status);
      notifications.show({
        title: t('webSettings.metaAds.capiWaDatasetFound'),
        message: t(
          res.created ? 'webSettings.metaAds.capiWaDatasetCreatedBody' : 'webSettings.metaAds.capiWaDatasetFoundBody',
          { id: res.datasetId },
        ),
        color: 'success',
      });
    } catch (err: any) {
      fail(t('webSettings.metaAds.capiWaDatasetFailed'), err);
    } finally {
      setFinding(false);
    }
  };

  const sendNow = async (resendFailed = false) => {
    setSending(true);
    try {
      const res = await api.post<{ sent: number; failed: number; blocked?: number }>(
        `${base}/send${resendFailed ? '?resendFailed=true' : ''}`,
        {},
      );
      notifications.show({
        title: t('webSettings.metaAds.capiSent'),
        message: t('webSettings.metaAds.capiSentBody', {
          sent: res.sent ?? 0,
          failed: res.failed ?? 0,
          blocked: res.blocked ?? 0,
        }),
        color: res.failed || res.blocked ? 'warning' : 'success',
      });
      apply(await api.get<MetaCapiStatus>(base));
    } catch (err: any) {
      fail(t('webSettings.metaAds.capiTestFailed'), err);
    } finally {
      setSending(false);
    }
  };

  const sentByEvent = new Map<string, number>();
  for (const r of status?.last30Days || []) {
    if (r.status === 'sent') sentByEvent.set(r.eventName, (sentByEvent.get(r.eventName) || 0) + r.n);
  }

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webSettings.metaAds.capiTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webSettings.metaAds.capiHelp')}</Text>
        </div>

        <List size="sm" spacing={4}>
          <List.Item>{t('webSettings.metaAds.capiFormEvents')} <Code>Lead</Code> → <Code>Qualified</Code> → <Code>Visit</Code> → <Code>InitiateCheckout</Code> → <Code>Purchase</Code></List.Item>
          <List.Item>{t('webSettings.metaAds.capiWaEvents')} <Code>LeadSubmitted</Code> → <Code>QualifiedLead</Code> → <Code>InitiateCheckout</Code> → <Code>Purchase</Code></List.Item>
          <List.Item>{t('webSettings.metaAds.capiChatEvents')}</List.Item>
          <List.Item>{t('webSettings.metaAds.capiOrderValue')}</List.Item>
          <List.Item>{t('webSettings.metaAds.capiWindow')}</List.Item>
        </List>

        <Switch
          label={t('webSettings.metaAds.capiOn')}
          description={t('webSettings.metaAds.capiOnHelp')}
          disabled={!status}
          {...form.getInputProps('enabled', { type: 'checkbox' })}
        />
        <Switch
          label={t('webSettings.metaAds.capiRealtime')}
          description={t('webSettings.metaAds.capiRealtimeHelp')}
          disabled={!status}
          {...form.getInputProps('realtime', { type: 'checkbox' })}
        />
        <TextInput
          label={t('webSettings.metaAds.capiDataset')}
          description={t('webSettings.metaAds.capiDatasetHelp')}
          placeholder="1234567890123456"
          disabled={!status}
          {...form.getInputProps('datasetId')}
        />
        <TextInput
          label={t('webSettings.metaAds.capiWaba')}
          description={t('webSettings.metaAds.capiWabaHelp')}
          disabled={!status}
          {...form.getInputProps('wabaId')}
        />
        <TextInput
          label={t('webSettings.metaAds.capiWaDataset')}
          description={t('webSettings.metaAds.capiWaDatasetHelp')}
          disabled={!status}
          {...form.getInputProps('whatsappDatasetId')}
        />
        <PasswordInput
          label={t('webSettings.metaAds.capiWaToken')}
          description={
            status?.whatsappToken?.saved
              ? `${t('webSettings.metaAds.capiWaTokenHelp')} ${t('webSettings.metaAds.capiWaTokenSaved', { hint: status.whatsappToken.hint || '' })}`
              : t('webSettings.metaAds.capiWaTokenHelp')
          }
          autoComplete="off"
          disabled={!status}
          {...form.getInputProps('whatsappAccessToken')}
        />
        <Group gap="xs">
          <Button
            variant="light"
            loading={finding}
            onClick={findWaDataset}
            disabled={!status?.wabaId}
            title={t('webSettings.metaAds.capiFindWaDatasetHelp')}
          >
            {t('webSettings.metaAds.capiFindWaDataset')}
          </Button>
          {status?.whatsappToken?.saved && (
            <Button variant="subtle" color="danger" onClick={clearWaToken} disabled={saving}>
              {t('webSettings.metaAds.capiWaTokenClear')}
            </Button>
          )}
        </Group>
        <Text size="xs" c="dimmed">{t('webSettings.metaAds.capiFindWaDatasetHelp')}</Text>
        {status?.wabaId && status.ctwaRoute?.datasetId && (
          <Text size="sm" c="dimmed">
            {t('webSettings.metaAds.capiCtwaRoute', {
              id: status.ctwaRoute.datasetId,
              dataset: t(status.ctwaRoute.datasetSource === 'whatsapp' ? 'webSettings.metaAds.capiRouteWhatsapp' : 'webSettings.metaAds.capiRouteMain'),
              token: t(status.ctwaRoute.tokenSource === 'whatsapp' ? 'webSettings.metaAds.capiRouteWhatsapp' : 'webSettings.metaAds.capiRouteMain'),
            })}
          </Text>
        )}
        <TextInput
          label={t('webSettings.metaAds.capiMessagingDataset')}
          description={t('webSettings.metaAds.capiMessagingDatasetHelp')}
          disabled={!status}
          {...form.getInputProps('messagingDatasetId')}
        />

        <Divider label={t('webSettings.metaAds.capiOrdersTitle')} labelPosition="left" />
        <Switch
          label={t('webSettings.metaAds.capiSendCheckout')}
          description={t('webSettings.metaAds.capiSendCheckoutHelp')}
          disabled={!status}
          {...form.getInputProps('sendCheckout', { type: 'checkbox' })}
        />
        <Select
          label={t('webSettings.metaAds.capiPaymentEvent')}
          description={t('webSettings.metaAds.capiPaymentEventHelp')}
          allowDeselect={false}
          disabled={!status}
          data={[
            { value: 'add_payment_info', label: t('webSettings.metaAds.capiPaymentInfo') },
            { value: 'purchase', label: t('webSettings.metaAds.capiPaymentPurchase') },
            { value: 'off', label: t('webSettings.metaAds.capiPaymentOff') },
          ]}
          value={form.values.paymentEvent}
          onChange={(v) => form.setFieldValue('paymentEvent', v || 'add_payment_info')}
        />
        <TextInput
          label={t('webSettings.metaAds.capiCurrency')}
          description={t('webSettings.metaAds.capiCurrencyHelp')}
          placeholder="INR"
          maxLength={3}
          disabled={!status}
          {...form.getInputProps('currency')}
        />
        <Switch
          label={t('webSettings.metaAds.capiSendDisqualified')}
          description={t('webSettings.metaAds.capiSendDisqualifiedHelp')}
          disabled={!status}
          {...form.getInputProps('sendDisqualified', { type: 'checkbox' })}
        />
        <Select
          label={t('webSettings.metaAds.capiNoReply')}
          description={t('webSettings.metaAds.capiNoReplyHelp')}
          disabled={!status || !form.values.sendDisqualified}
          data={[
            { value: '0', label: t('webSettings.metaAds.capiNoReplyOff') },
            ...['2', '3', '4', '5'].map((d) => ({ value: d, label: t('webSettings.metaAds.capiNoReplyDays', { days: d }) })),
          ]}
          allowDeselect={false}
          {...form.getInputProps('noReplyDays')}
        />
        <Switch
          label={t('webSettings.metaAds.capiSkipLowQuality')}
          description={t('webSettings.metaAds.capiSkipLowQualityHelp')}
          disabled={!status}
          {...form.getInputProps('skipLowQuality', { type: 'checkbox' })}
        />
        <Switch
          label={t('webAdAi.capi.highIntent')}
          description={t('webAdAi.capi.highIntentHelp')}
          disabled={!status}
          {...form.getInputProps('sendHighIntent', { type: 'checkbox' })}
        />

        <Divider label={t('webMetaSignals.set.title')} labelPosition="left" />
        <Switch
          label={t('webMetaSignals.set.sales')}
          description={t('webMetaSignals.set.salesHelp')}
          disabled={!status}
          {...form.getInputProps('salesLedgerPurchases', { type: 'checkbox' })}
        />
        <Select
          label={t('webMetaSignals.set.valueMode')}
          description={t('webMetaSignals.set.valueModeHelp')}
          allowDeselect={false}
          disabled={!status || !form.values.salesLedgerPurchases}
          data={[
            { value: 'exact_and_estimated', label: t('webMetaSignals.set.valueBoth') },
            { value: 'exact_only', label: t('webMetaSignals.set.valueExact') },
          ]}
          value={form.values.saleValueMode}
          onChange={(v) => form.setFieldValue('saleValueMode', v || 'exact_and_estimated')}
        />
        <Switch
          label={t('webMetaSignals.set.person')}
          description={t('webMetaSignals.set.personHelp')}
          disabled={!status}
          {...form.getInputProps('personAttribution', { type: 'checkbox' })}
        />
        <NumberInput
          label={t('webMetaSignals.set.personDays')}
          description={t('webMetaSignals.set.personDaysHelp')}
          min={7}
          max={365}
          disabled={!status || !form.values.personAttribution}
          {...form.getInputProps('personAttributionDays')}
        />
        <Switch
          label={t('webMetaSignals.set.identifiers')}
          description={t('webMetaSignals.set.identifiersHelp')}
          disabled={!status}
          {...form.getInputProps('extraIdentifiers', { type: 'checkbox' })}
        />
        <Switch
          label={t('webMetaSignals.set.hashed')}
          description={t('webMetaSignals.set.hashedHelp')}
          disabled={!status}
          {...form.getInputProps('ctwaHashedFallback', { type: 'checkbox' })}
        />
        <TextInput
          label={t('webMetaSignals.set.pageId')}
          description={t('webMetaSignals.set.pageIdHelp')}
          disabled={!status || !form.values.ctwaHashedFallback}
          {...form.getInputProps('ctwaPageId')}
        />

        <TextInput
          label={t('webSettings.metaAds.capiTestCode')}
          description={t('webSettings.metaAds.capiTestCodeHelp')}
          placeholder="TEST12345"
          disabled={!status}
          {...form.getInputProps('testEventCode')}
        />

        <Group>
          <Button loading={saving} onClick={save} disabled={!status}>
            {t('app.save')}
          </Button>
          <Button variant="light" loading={testing} onClick={test} disabled={!status?.datasetId}>
            {t('webSettings.metaAds.capiTest')}
          </Button>
          <Button variant="light" color="primary" loading={sending} onClick={() => sendNow()} disabled={!status?.datasetId}>
            {t('webSettings.metaAds.capiSendNow')}
          </Button>
          {(status?.ctwaSetupIssue || status?.recentErrors?.length) ? (
            <Button variant="subtle" loading={sending} onClick={() => sendNow(true)} disabled={!status?.datasetId}>
              {t('webSettings.metaAds.capiResendFailed')}
            </Button>
          ) : null}
        </Group>

        {status?.lastRun && (
          <Text size="sm">
            {t('webSettings.metaAds.capiLastRun', {
              when: new Date(status.lastRun.at).toLocaleString(),
              sent: status.lastRun.sent,
              failed: status.lastRun.failed,
              blocked: status.lastRun.blocked ?? 0,
            })}
          </Text>
        )}
        {status?.lastRealtimeRun && (
          <Text size="sm">
            {t('webSettings.metaAds.capiLastRealtimeRun', {
              when: new Date(status.lastRealtimeRun.at).toLocaleString(),
              sent: status.lastRealtimeRun.sent,
              failed: status.lastRealtimeRun.failed,
            })}
          </Text>
        )}
        {status?.latency7Days && status.latency7Days.events > 0 && status.latency7Days.medianSeconds != null && (
          <Text size="sm" c="dimmed">
            {t('webSettings.metaAds.capiLatency', {
              minutes: Math.max(1, Math.round(status.latency7Days.medianSeconds / 60)),
              fast: status.latency7Days.within5Minutes,
              total: status.latency7Days.events,
            })}
          </Text>
        )}
        {(status?.valueSent30Days || []).filter((v) => v.eventName === 'Purchase' && v.value > 0).length > 0 && (
          <Group gap="xs">
            <Text size="sm" c="dimmed">{t('webSettings.metaAds.capiValue30d')}</Text>
            {(status?.valueSent30Days || [])
              .filter((v) => v.eventName === 'Purchase' && v.value > 0)
              .map((v) => (
                <Badge key={v.currency || '-'} variant="light" color="success">
                  {new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v.value)} {v.currency || status?.currency} · {v.events}
                </Badge>
              ))}
          </Group>
        )}
        {sentByEvent.size > 0 && (
          <Group gap="xs">
            <Text size="sm" c="dimmed">{t('webSettings.metaAds.capi30d')}</Text>
            {[...sentByEvent.entries()].map(([name, n]) => (
              <Badge key={name} variant="light">{name}: {n}</Badge>
            ))}
          </Group>
        )}
        {status?.ctwaSetupIssue && (
          <Alert color="warning" title={t('webSettings.metaAds.capiSetupIssue', { n: status.ctwaSetupIssue.blockedEvents })}>
            <Text size="sm">
              {status.ctwaSetupIssue.reason === 'wa_permission'
                ? t('webSettings.metaAds.capiIssuePermission')
                : t('webSettings.metaAds.capiIssueNoDataset')}
            </Text>
          </Alert>
        )}
        {!status?.ctwaSetupIssue && status?.recentErrors?.[0]?.error && (
          <Alert color="danger" title={t('webSettings.metaAds.capiLastError')}>
            <Text size="sm">{status.recentErrors[0].eventName}: {status.recentErrors[0].error}</Text>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}
