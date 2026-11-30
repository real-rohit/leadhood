'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Title,
  Text,
  Paper,
  TextInput,
  Textarea,
  Button,
  Stack,
  Group,
  Switch,
  Select,
  Code,
  CopyButton,
  ActionIcon,
  Tooltip,
  Alert,
  Divider,
  TagsInput,
  Modal,
  Table,
  Badge,
  SimpleGrid,
  Anchor,
  ScrollArea,
  Loader,
  Center,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconCopy,
  IconCheck,
  IconInfoCircle,
  IconRefresh,
  IconKey,
  IconListDetails,
  IconExternalLink,
  IconCalendarDown,
} from '@tabler/icons-react';
import Link from 'next/link';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { whatsappProviderLabel } from '@/utils/whatsapp-provider-label';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';

/** IndiaMART Pull API expects IST timestamps as DD-MM-YYYYHH:MM:SS */
function formatIndiamartTimestamp(date: Date, endOfDay: boolean): string {
  const d = dayjs(date);
  const stamp = endOfDay ? d.hour(23).minute(59).second(59) : d.hour(0).minute(0).second(0);
  return stamp.format('DD-MM-YYYYHH:mm:ss');
}

function daysInclusive(start: Date, end: Date): number {
  return dayjs(end).startOf('day').diff(dayjs(start).startOf('day'), 'day') + 1;
}

type PullSummaryItem = {
  uniqueQueryId: string;
  status: string;
  leadId: string | null;
  name: string | null;
  phone: string | null;
  product: string | null;
  queryType: string | null;
  welcomeStatus: string | null;
};

type LastPullSummary = {
  at: string;
  fetched: number;
  created: number;
  duplicates: number;
  ignored: number;
  items: PullSummaryItem[];
  /** IndiaMART's own message when the last pull failed (e.g. expired CRM key). */
  error?: string;
};

type RecentLead = {
  id: string;
  uniqueQueryId: string;
  queryType: string | null;
  source: string;
  welcomeStatus: string;
  leadId: string | null;
  createdAt: string;
  name: string | null;
  phone: string | null;
  product: string | null;
  subject: string | null;
};

type IndiamartConnection = {
  id: string;
  enabled: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  webhookUrl: string;
  lastPullAt: string | null;
  lastPullSummary: LastPullSummary | null;
  pullIntervalMinutes: number;
  acceptedQueryTypes: string[];
  welcomeEnabled: boolean;
  welcomeWhatsappInstanceId: string | null;
  welcomeMessageText: string | null;
  welcomeTemplateName: string | null;
  welcomeTemplateLanguage: string | null;
  welcomeTemplateBodyVars: string[];
};

type WaInstance = {
  id: string;
  name: string;
  provider: string;
  status: string;
  providerInstanceId: string;
};

type DtTemplate = {
  name: string;
  language: string;
  bodyText?: string | null;
};

const QUERY_TYPE_LABEL: Record<string, AppKey> = {
  W: 'webSettings.indiamart.qtW',
  B: 'webSettings.indiamart.qtB',
  P: 'webSettings.indiamart.qtP',
  BIZ: 'webSettings.indiamart.qtBIZ',
  WA: 'webSettings.indiamart.qtWA',
};

/** Row status from the server; known ones get a translated label. */
const STATUS_LABEL: Record<string, AppKey> = {
  created: 'webSettings.indiamart.stCreated',
  duplicate: 'webSettings.indiamart.stDuplicate',
  ignored: 'webSettings.indiamart.stIgnored',
  error: 'webSettings.indiamart.stError',
  imported: 'webSettings.indiamart.stImported',
};

function statusColor(status: string) {
  switch (status) {
    case 'created':
      return 'success';
    case 'duplicate':
      return 'caution';
    case 'ignored':
      return 'neutral';
    case 'error':
      return 'danger';
    default:
      return 'info';
  }
}

export default function IndiamartSettingsPage() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const { t } = useT();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [connection, setConnection] = useState<IndiamartConnection | null>(
    null,
  );
  const [waInstances, setWaInstances] = useState<WaInstance[]>([]);
  const [templates, setTemplates] = useState<DtTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [pullSummary, setPullSummary] = useState<LastPullSummary | null>(null);
  const [recentLeads, setRecentLeads] = useState<RecentLead[]>([]);
  const [historyRange, setHistoryRange] = useState<
    [Date | null, Date | null]
  >([dayjs().subtract(2, 'day').toDate(), dayjs().subtract(1, 'day').toDate()]);
  const [importingHistory, setImportingHistory] = useState(false);

  const form = useForm({
    initialValues: {
      enabled: false,
      apiKey: '',
      pullIntervalMinutes: '10',
      welcomeEnabled: false,
      welcomeWhatsappInstanceId: '' as string | null,
      welcomeMessageText:
        'Hi {{name}}, thanks for your enquiry on IndiaMART about {{product}}. How can we help you?',
      welcomeTemplateName: '' as string | null,
      welcomeTemplateLanguage: 'en',
      welcomeTemplateBodyVars: [] as string[],
    },
  });

  const selectedWa = useMemo(
    () =>
      waInstances.find((i) => i.id === form.values.welcomeWhatsappInstanceId) ||
      null,
    [waInstances, form.values.welcomeWhatsappInstanceId],
  );
  // Official numbers (DoubleTick, WhatsApp Cloud API): the welcome goes out as an approved template.
  const isDoubletick = selectedWa?.provider === 'doubletick' || selectedWa?.provider === 'meta_cloud';

  const load = useCallback(async () => {
    if (!organizationId) return;
    try {
      setLoading(true);
      const [conn, instances] = await Promise.all([
        api.get<IndiamartConnection>(
          `/organizations/${organizationId}/indiamart`,
        ),
        api.get<WaInstance[]>(
          `/organizations/${organizationId}/whatsapp-instances`,
        ),
      ]);
      setConnection(conn);
      setWaInstances(instances || []);
      if (conn.lastPullSummary) setPullSummary(conn.lastPullSummary);
      form.setValues({
        enabled: conn.enabled,
        // The server never sends the saved key back; leave the box empty to keep it.
        apiKey: '',
        pullIntervalMinutes: String(conn.pullIntervalMinutes || 10),
        welcomeEnabled: conn.welcomeEnabled,
        welcomeWhatsappInstanceId: conn.welcomeWhatsappInstanceId,
        welcomeMessageText:
          conn.welcomeMessageText ||
          'Hi {{name}}, thanks for your enquiry on IndiaMART about {{product}}. How can we help you?',
        welcomeTemplateName: conn.welcomeTemplateName,
        welcomeTemplateLanguage: conn.welcomeTemplateLanguage || 'en',
        welcomeTemplateBodyVars: conn.welcomeTemplateBodyVars || [],
      });
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webSettings.indiamart.loadFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- form is stable; t only for the error toast
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const loadTemplates = async () => {
      if (!organizationId || !selectedWa || !['doubletick', 'meta_cloud'].includes(selectedWa.provider)) {
        setTemplates([]);
        return;
      }
      try {
        setLoadingTemplates(true);
        const data = await api.get<{ templates: DtTemplate[] }>(
          `/organizations/${organizationId}/whatsapp-instances/${selectedWa.id}/doubletick-templates`,
        );
        setTemplates(data?.templates || []);
      } catch {
        setTemplates([]);
      } finally {
        setLoadingTemplates(false);
      }
    };
    void loadTemplates();
  }, [organizationId, selectedWa?.id, selectedWa?.provider]);

  const openPullDetails = async (summaryOverride?: LastPullSummary | null) => {
    if (!organizationId) return;
    setDetailsOpen(true);
    if (summaryOverride) setPullSummary(summaryOverride);
    try {
      setDetailsLoading(true);
      const data = await api.get<{
        lastPullAt: string | null;
        lastPullSummary: LastPullSummary | null;
        recentLeads: RecentLead[];
      }>(`/organizations/${organizationId}/indiamart/pull-details`);
      if (data.lastPullSummary) setPullSummary(data.lastPullSummary);
      setRecentLeads(data.recentLeads || []);
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webSettings.indiamart.detailsFailed'),
        color: 'danger',
      });
    } finally {
      setDetailsLoading(false);
    }
  };

  const handleSave = async (values: typeof form.values) => {
    if (!organizationId) return;
    try {
      setSaving(true);
      const body: Record<string, unknown> = {
        enabled: values.enabled,
        pullIntervalMinutes: Number(values.pullIntervalMinutes) || 10,
        welcomeEnabled: values.welcomeEnabled,
        welcomeWhatsappInstanceId: values.welcomeWhatsappInstanceId || null,
        welcomeMessageText: values.welcomeMessageText || null,
        welcomeTemplateName: values.welcomeTemplateName || null,
        welcomeTemplateLanguage: values.welcomeTemplateLanguage || 'en',
        welcomeTemplateBodyVars: values.welcomeTemplateBodyVars || [],
      };
      if (values.apiKey.trim()) {
        body.apiKey = values.apiKey.trim();
      }
      const updated = await api.patch<IndiamartConnection>(
        `/organizations/${organizationId}/indiamart`,
        body,
      );
      setConnection(updated);
      form.setValues({
        ...values,
        apiKey: '',
      });
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.indiamart.saved'),
        color: 'success',
      });
    } catch (err: any) {
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('app.tryAgain'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePull = async () => {
    if (!organizationId) return;
    try {
      setPulling(true);
      const result = await api.post<LastPullSummary>(
        `/organizations/${organizationId}/indiamart/pull`,
        {},
      );
      setPullSummary(result);
      notifications.show({
        title: t('webSettings.indiamart.pullDone'),
        message: t('webSettings.indiamart.fetchedBody', { fetched: result.fetched, created: result.created, dups: result.duplicates, ignored: result.ignored }),
        color: 'success',
      });
      await load();
      await openPullDetails(result);
    } catch (err: any) {
      notifications.show({
        title: t('webSettings.indiamart.pullFailed'),
        message: err?.message || t('webSettings.indiamart.pullFailedBody'),
        color: 'danger',
      });
    } finally {
      setPulling(false);
    }
  };

  const handleImportHistory = async () => {
    if (!organizationId) return;
    const [start, end] = historyRange;
    if (!start || !end) {
      notifications.show({
        title: t('webSettings.indiamart.pickDates'),
        message: t('webSettings.indiamart.pickDatesBody'),
        color: 'caution',
      });
      return;
    }
    if (dayjs(end).isBefore(dayjs(start), 'day')) {
      notifications.show({
        title: t('webSettings.indiamart.badRange'),
        message: t('webSettings.indiamart.badRangeBody'),
        color: 'caution',
      });
      return;
    }
    const span = daysInclusive(start, end);
    if (span > 7) {
      notifications.show({
        title: t('webSettings.indiamart.tooLong'),
        message: t('webSettings.indiamart.tooLongBody'),
        color: 'caution',
      });
      return;
    }

    try {
      setImportingHistory(true);
      const result = await api.post<LastPullSummary>(
        `/organizations/${organizationId}/indiamart/pull`,
        {
          startTime: formatIndiamartTimestamp(start, false),
          endTime: formatIndiamartTimestamp(end, true),
          force: true,
        },
      );
      setPullSummary(result);
      notifications.show({
        title: t('webSettings.indiamart.histDone'),
        message: t('webSettings.indiamart.fetchedBody', { fetched: result.fetched, created: result.created, dups: result.duplicates, ignored: result.ignored }),
        color: 'success',
      });
      await load();
      await openPullDetails(result);
    } catch (err: any) {
      notifications.show({
        title: t('webSettings.indiamart.histFailed'),
        message: err?.message || t('webSettings.indiamart.histFailedBody'),
        color: 'danger',
      });
    } finally {
      setImportingHistory(false);
    }
  };

  const setHistoryPreset = (days: number) => {
    const end = dayjs().subtract(1, 'day').toDate();
    const start = dayjs()
      .subtract(days, 'day')
      .toDate();
    setHistoryRange([start, end]);
  };

  const handleRotateToken = async () => {
    if (!organizationId) return;
    try {
      const updated = await api.post<IndiamartConnection>(
        `/organizations/${organizationId}/indiamart/rotate-webhook-token`,
        {},
      );
      setConnection(updated);
      notifications.show({
        title: t('webSettings.indiamart.rotated'),
        message: t('webSettings.indiamart.rotatedBody'),
        color: 'caution',
      });
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webSettings.messenger.tokenFailed'),
        color: 'danger',
      });
    }
  };

  const summaryItems = pullSummary?.items?.length
    ? pullSummary.items
    : recentLeads.map((r) => ({
        uniqueQueryId: r.uniqueQueryId,
        status: r.source === 'pull' ? 'imported' : r.source,
        leadId: r.leadId,
        name: r.name,
        phone: r.phone,
        product: r.product,
        queryType: r.queryType,
        welcomeStatus: r.welcomeStatus,
      }));

  if (loading) return <Text>{t('app.loading')}</Text>;

  return (
    <Stack gap="xl" maw={720}>
      <div>
        <Title order={2}>IndiaMART</Title>
        <Text c="dimmed">
          {t('webSettings.indiamart.subtitle')}
        </Text>
      </div>

      <Alert icon={<IconInfoCircle size={16} />} color="info" variant="light">
        {t('webSettings.indiamart.setupHelp')}
      </Alert>

      <Paper withBorder p="md" radius="md">
        <form onSubmit={form.onSubmit(handleSave)}>
          <Stack gap="md">
            <Switch
              label={t('webSettings.indiamart.enable')}
              description={t('webSettings.indiamart.enableHelp')}
              {...form.getInputProps('enabled', { type: 'checkbox' })}
            />

            <TextInput
              label={t('webSettings.indiamart.apiKey')}
              description={t('webSettings.indiamart.apiKeyHelp')}
              placeholder={connection?.apiKeyMasked || t('webSettings.indiamart.apiKeyPh')}
              leftSection={<IconKey size={16} />}
              {...form.getInputProps('apiKey')}
            />

            <Select
              label={t('webSettings.indiamart.interval')}
              data={['5', '10', '15', '30', '60']}
              {...form.getInputProps('pullIntervalMinutes')}
            />

            <Group>
              <Text size="sm" c="dimmed">
                {t('webSettings.indiamart.lastPull', { 
                  when: connection?.lastPullAt
                    ? new Date(connection.lastPullAt).toLocaleString()
                    : t('webSettings.liveConnect.never'),
                 })}
                {connection?.lastPullSummary
                  ? ` · ${t('webSettings.indiamart.lastPullCounts', { fetched: connection.lastPullSummary.fetched, created: connection.lastPullSummary.created })}`
                  : ''}
              </Text>
              <Button
                variant="subtle"
                leftSection={<IconListDetails size={16} />}
                onClick={() => void openPullDetails()}
                disabled={!connection?.lastPullAt && !connection?.lastPullSummary}
              >
{t('webSettings.indiamart.viewDetails')}              </Button>
              <Button
                variant="light"
                leftSection={<IconRefresh size={16} />}
                loading={pulling}
                onClick={() => void handlePull()}
                disabled={!connection?.hasApiKey || !form.values.enabled}
              >
{t('webSettings.indiamart.pullNow')}              </Button>
            </Group>
            {connection?.lastPullSummary?.error ? (
              <Alert icon={<IconInfoCircle size={16} />} color="danger" variant="light">
                {connection.lastPullSummary.error}
              </Alert>
            ) : null}

            <Divider label={t('webSettings.indiamart.older')} labelPosition="left" />

            <Alert icon={<IconInfoCircle size={16} />} color="neutral" variant="light">
              {t('webSettings.indiamart.olderHelp')}
            </Alert>

            <Group align="flex-end" wrap="wrap">
              <DatePickerInput
                type="range"
                label={t('webSettings.indiamart.range')}
                description={t('webSettings.indiamart.rangeHelp')}
                placeholder={t('webSettings.indiamart.rangePh')}
                value={historyRange}
                onChange={(v) =>
                  setHistoryRange(v as [Date | null, Date | null])
                }
                maxDate={new Date()}
                allowSingleDateInRange
                clearable
                w={320}
                disabled={!connection?.hasApiKey || !form.values.enabled}
              />
              <Button
                variant="light"
                leftSection={<IconCalendarDown size={16} />}
                loading={importingHistory}
                onClick={() => void handleImportHistory()}
                disabled={
                  !connection?.hasApiKey ||
                  !form.values.enabled ||
                  !historyRange[0] ||
                  !historyRange[1]
                }
              >
{t('webSettings.indiamart.importRange')}              </Button>
            </Group>

            <Group gap="xs">
              <Text size="xs" c="dimmed">
{t('webSettings.indiamart.quick')}              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => setHistoryPreset(1)}
              >
                {t('app.yesterday')}
              </Button>
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => setHistoryPreset(3)}
              >
{t('webSettings.indiamart.last3')}              </Button>
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => setHistoryPreset(7)}
              >
{t('webSettings.indiamart.last7')}              </Button>
            </Group>

            <Divider label={t('webSettings.indiamart.push')} labelPosition="left" />

            <div>
              <Text size="sm" fw={500} mb={4}>
{t('webSettings.indiamart.listener')}              </Text>
              <Group gap="xs" wrap="nowrap">
                <Code
                  block
                  style={{ flex: 1, wordBreak: 'break-all', fontSize: 12 }}
                >
                  {connection?.webhookUrl || '—'}
                </Code>
                <CopyButton value={connection?.webhookUrl || ''}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
                      <ActionIcon
                        variant="light"
                        onClick={copy}
                        disabled={!connection?.webhookUrl}
                      >
                        {copied ? (
                          <IconCheck size={16} />
                        ) : (
                          <IconCopy size={16} />
                        )}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
              <Button
                mt="sm"
                size="xs"
                variant="subtle"
                color="warning"
                onClick={() => void handleRotateToken()}
              >
{t('webSettings.indiamart.rotate')}              </Button>
            </div>

            <Divider label={t('webSettings.indiamart.welcome')} labelPosition="left" />

            <Switch
              label={t('webSettings.indiamart.welcomeOn')}
              description={t('webSettings.indiamart.welcomeOnHelp')}
              {...form.getInputProps('welcomeEnabled', { type: 'checkbox' })}
            />

            {form.values.welcomeEnabled && (
              <>
                <Select
                  label={t('webSettings.indiamart.instance')}
                  placeholder={t('webSettings.indiamart.instancePh')}
                  data={waInstances.map((i) => ({
                    value: i.id,
                    label: `${i.name} (${whatsappProviderLabel(i.provider)}) · ${i.status}`,
                  }))}
                  searchable
                  clearable
                  {...form.getInputProps('welcomeWhatsappInstanceId')}
                />

                {!isDoubletick && (
                  <Textarea
                    label={t('webSettings.indiamart.welcome')}
                    description={t('webSettings.indiamart.placeholders', { list: '{{name}}, {{product}}' })}
                    minRows={3}
                    {...form.getInputProps('welcomeMessageText')}
                  />
                )}

                {isDoubletick && (
                  <>
                    <Select
                      label={t('webSettings.indiamart.template')}
                      placeholder={
                        loadingTemplates ? t('app.loading') : t('webSettings.indiamart.templatePh')
                      }
                      data={templates.map((t) => ({
                        value: t.name,
                        label: `${t.name} (${t.language || 'en'})`,
                      }))}
                      searchable
                      disabled={loadingTemplates}
                      value={form.values.welcomeTemplateName}
                      onChange={(v) => {
                        form.setFieldValue('welcomeTemplateName', v);
                        const t = templates.find((x) => x.name === v);
                        if (t?.language) {
                          form.setFieldValue(
                            'welcomeTemplateLanguage',
                            t.language,
                          );
                        }
                      }}
                    />
                    <TextInput
                      label={t('webSettings.indiamart.templateLang')}
                      {...form.getInputProps('welcomeTemplateLanguage')}
                    />
                    <TagsInput
                      label={t('webSettings.indiamart.bodyVars')}
                      description={t('webSettings.indiamart.bodyVarsHelp', { nums: '{{1}}, {{2}}', names: '{{name}} / {{product}}' })}
                      placeholder={t('webSettings.indiamart.addVar')}
                      {...form.getInputProps('welcomeTemplateBodyVars')}
                    />
                  </>
                )}
              </>
            )}

            <Group justify="flex-end" mt="md">
              <Button type="submit" loading={saving}>
                {t('webSettings.escalations.save')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>

      <Modal
        opened={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        title={t('webSettings.indiamart.detailsTitle')}
        size="xl"
      >
        {detailsLoading ? (
          <Center py="xl">
            <Loader />
          </Center>
        ) : (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {pullSummary?.at
                ? t('webSettings.indiamart.lastPull', { when: new Date(pullSummary.at).toLocaleString() })
                : connection?.lastPullAt
                  ? t('webSettings.indiamart.lastPull', { when: new Date(connection.lastPullAt).toLocaleString() })
                  : t('webSettings.indiamart.noSummary')}
            </Text>

            {pullSummary && (
              <SimpleGrid cols={{ base: 2, sm: 4 }}>
                <Paper withBorder p="sm" radius="md">
                  <Text size="xs" c="dimmed">
{t('webSettings.indiamart.fetched')}                  </Text>
                  <Text fw={700} size="xl">
                    {pullSummary.fetched}
                  </Text>
                </Paper>
                <Paper withBorder p="sm" radius="md">
                  <Text size="xs" c="dimmed">
{t('webSettings.indiamart.new')}                  </Text>
                  <Text fw={700} size="xl" c="success">
                    {pullSummary.created}
                  </Text>
                </Paper>
                <Paper withBorder p="sm" radius="md">
                  <Text size="xs" c="dimmed">
{t('webSettings.indiamart.dups')}                  </Text>
                  <Text fw={700} size="xl" c="caution.7">
                    {pullSummary.duplicates}
                  </Text>
                </Paper>
                <Paper withBorder p="sm" radius="md">
                  <Text size="xs" c="dimmed">
{t('webSettings.indiamart.ignoredErr')}                  </Text>
                  <Text fw={700} size="xl" c="neutral.7">
                    {pullSummary.ignored}
                  </Text>
                </Paper>
              </SimpleGrid>
            )}

            <Divider
              label={
                pullSummary?.items?.length
                  ? t('webSettings.indiamart.inLast')
                  : t('webSettings.indiamart.recentLeads')
              }
              labelPosition="left"
            />

            {!summaryItems.length ? (
              <Text c="dimmed" size="sm">
{t('webSettings.indiamart.noLeads')}              </Text>
            ) : (
              <ScrollArea h={360}>
                <Table striped highlightOnHover withTableBorder>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('app.name')}</Table.Th>
                      <Table.Th>{t('app.phone')}</Table.Th>
                      <Table.Th>{t('webSettings.indiamart.product')}</Table.Th>
                      <Table.Th>{t('webSettings.productFields.type')}</Table.Th>
                      <Table.Th>{t('app.status')}</Table.Th>
                      <Table.Th>{t('webSettings.routing.lead')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {summaryItems.map((item, idx) => (
                      <Table.Tr
                        key={`${item.uniqueQueryId || 'row'}-${idx}`}
                      >
                        <Table.Td>{item.name || '—'}</Table.Td>
                        <Table.Td>{item.phone || '—'}</Table.Td>
                        <Table.Td>
                          <Text size="sm" lineClamp={2}>
                            {item.product || '—'}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge variant="light" size="sm">
                            {item.queryType
                              ? QUERY_TYPE_LABEL[item.queryType]
                                ? t(QUERY_TYPE_LABEL[item.queryType])
                                : item.queryType
                              : '—'}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          <Badge
                            color={statusColor(item.status)}
                            variant="light"
                            size="sm"
                          >
                            {STATUS_LABEL[item.status] ? t(STATUS_LABEL[item.status]) : item.status}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          {item.leadId ? (
                            <Anchor
                              component={Link}
                              href={`/dashboard/leads?leadId=${item.leadId}`}
                              size="sm"
                            >
                              {t('app.open')} <IconExternalLink size={12} />
                            </Anchor>
                          ) : (
                            '—'
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
