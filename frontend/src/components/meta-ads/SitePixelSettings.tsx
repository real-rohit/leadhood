'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  Radio,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconRefresh, IconShieldCheck, IconWorldSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { APP_LANGUAGE_OPTIONS } from '@/i18n/languages';

type Kind = 'site' | 'catalog' | 'pitch';
type Settings = {
  enabled: boolean;
  datasetId: string | null;
  consentMode: 'ask' | 'no_ask' | 'off';
  noAskConfirmedBy: string | null;
  noAskConfirmedAt: string | null;
  pageKinds: Record<Kind, boolean>;
  bannerLanguage: string;
  serverCopy: boolean;
};
type SettingsResponse = {
  settings: Settings;
  datasetOptions: Array<{ id: string; name: string; source: string }>;
  freeTextDataset: boolean;
  effectiveDatasetId: string | null;
  conversionsApiDatasetId: string | null;
  conversionsApiEnabled: boolean;
  leadDedupeWarning: boolean;
};
type CheckResponse = {
  datasetId: string | null;
  pages: Array<{
    kind: Kind;
    ref: string;
    title: string;
    loads: boolean;
    reason: string | null;
    consentMode: 'ask' | 'no_ask' | null;
    seenLastDay: number;
    lastSeenAt: string | null;
  }>;
};
type Health = {
  enabled: boolean;
  pages: Array<{ kind: string; ref: string; path: string | null; events: number }>;
  byEvent: Array<{ eventName: string; browser: number; server: number; pending: number; failed: number; skipped: number }>;
  browserEvents: number;
  serverEvents: number;
  dedupeRate: number | null;
  lastServerError: { error: string | null; at: string | null } | null;
};

const KIND_KEY: Record<Kind, AppKey> = {
  site: 'webSitePixel.kindSite',
  catalog: 'webSitePixel.kindCatalog',
  pitch: 'webSitePixel.kindPitch',
};
const KIND_SHORT: Record<string, AppKey> = {
  site: 'webSitePixel.kSite',
  catalog: 'webSitePixel.kCatalog',
  pitch: 'webSitePixel.kPitch',
};
const REASON_KEY: Record<string, AppKey> = {
  switched_off: 'webSitePixel.r.switched_off',
  kind_not_covered: 'webSitePixel.r.kind_not_covered',
  consent_off: 'webSitePixel.r.consent_off',
  no_dataset: 'webSitePixel.r.no_dataset',
  never_kind: 'webSitePixel.r.never_kind',
  other_business: 'webSitePixel.r.other_business',
};

/**
 * Meta pixel on the business's hosted pages (package M5): settings, "check my pages". Read by
 * owner / admin / manager; changed by owner / admin (the server checks it too).
 */
export function SitePixelSettings({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [freeId, setFreeId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [check, setCheck] = useState<CheckResponse | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get<SettingsResponse>('/sites/pixel')
      .then((r) => {
        setData(r);
        setDraft(r.settings);
        setFreeId(r.settings.datasetId || '');
      })
      .catch((e: any) => setError(e?.message || t('webSitePixel.loadFailed')))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => load(), [load]);

  const save = async (confirmNoAsk = false) => {
    if (!draft || !data) return;
    if (draft.consentMode === 'no_ask' && data.settings.consentMode !== 'no_ask' && !confirmNoAsk) {
      setConfirmOpen(true);
      return;
    }
    setSaving(true);
    try {
      const r = await api.patch<SettingsResponse>('/sites/pixel', {
        enabled: draft.enabled,
        datasetId: data.freeTextDataset ? freeId.trim() || null : draft.datasetId,
        consentMode: draft.consentMode,
        ...(confirmNoAsk ? { confirmNoAsk: true } : {}),
        pageKinds: draft.pageKinds,
        bannerLanguage: draft.bannerLanguage,
        serverCopy: draft.serverCopy,
      });
      setData(r);
      setDraft(r.settings);
      setConfirmOpen(false);
      notifications.show({ color: 'success', message: t('webSitePixel.saved') });
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('app.unknown') });
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      setCheck(await api.post<CheckResponse>('/sites/pixel/check', {}));
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('app.unknown') });
    } finally {
      setChecking(false);
    }
  };

  if (loading) {
    return (
      <Paper withBorder p="lg" radius="md">
        <Group justify="center">
          <Loader size="sm" />
        </Group>
      </Paper>
    );
  }
  if (error || !data || !draft) {
    return (
      <Paper withBorder p="lg" radius="md">
        <Alert color="danger" title={t('webSitePixel.loadFailed')}>
          <Button size="xs" variant="light" onClick={load}>
            {t('webSitePixel.retry')}
          </Button>
        </Alert>
      </Paper>
    );
  }

  const disabled = !canEdit || saving;
  const datasetSelect = [
    { value: '', label: t('webSitePixel.datasetDefault', { id: data.conversionsApiDatasetId || '—' }) },
    ...data.datasetOptions.map((o) => ({ value: o.id, label: o.name && o.name !== o.id ? `${o.name} (${o.id})` : o.id })),
  ];
  const languages = [
    { value: 'auto', label: t('webSitePixel.bannerAuto') },
    ...APP_LANGUAGE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  ];

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <div style={{ flex: '1 1 320px' }}>
            <Group gap="xs">
              <IconShieldCheck size={18} />
              <Title order={4}>{t('webSitePixel.title')}</Title>
            </Group>
            <Text size="sm" c="dimmed" mt={4}>
              {t('webSitePixel.help')}
            </Text>
          </div>
          <Switch
            checked={draft.enabled}
            disabled={disabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.currentTarget.checked })}
            label={t('webSitePixel.enabled')}
            labelPosition="left"
          />
        </Group>
        <Text size="xs" c="dimmed">
          {t('webSitePixel.privacy')}
        </Text>
        {!canEdit && (
          <Alert color="gray" variant="light">
            {t('webSitePixel.readOnly')}
          </Alert>
        )}

        {data.freeTextDataset ? (
          <TextInput
            label={t('webSitePixel.datasetFree')}
            description={data.effectiveDatasetId ? t('webSitePixel.datasetHelp') : t('webSitePixel.noDataset')}
            value={freeId}
            disabled={disabled}
            inputMode="numeric"
            onChange={(e) => setFreeId(e.currentTarget.value.replace(/[^\d]/g, ''))}
          />
        ) : (
          <Select
            label={t('webSitePixel.dataset')}
            description={t('webSitePixel.datasetHelp')}
            data={datasetSelect}
            value={draft.datasetId || ''}
            disabled={disabled}
            allowDeselect={false}
            onChange={(v) => setDraft({ ...draft, datasetId: v || null })}
          />
        )}
        {data.leadDedupeWarning && (
          <Alert color="warning" variant="light">
            {t('webSitePixel.leadDedupe')}
          </Alert>
        )}

        <Radio.Group
          label={t('webSitePixel.consent')}
          value={draft.consentMode}
          onChange={(v) => setDraft({ ...draft, consentMode: v as Settings['consentMode'] })}
        >
          <Stack gap="xs" mt="xs">
            <Radio value="ask" disabled={disabled} label={t('webSitePixel.consentAsk')} description={t('webSitePixel.consentAskHelp')} />
            <Radio value="no_ask" disabled={disabled} label={t('webSitePixel.consentNoAsk')} description={t('webSitePixel.consentNoAskHelp')} />
            <Radio value="off" disabled={disabled} label={t('webSitePixel.consentOff')} description={t('webSitePixel.consentOffHelp')} />
          </Stack>
        </Radio.Group>

        <Checkbox.Group
          label={t('webSitePixel.kinds')}
          value={(Object.keys(draft.pageKinds) as Kind[]).filter((k) => draft.pageKinds[k])}
          onChange={(v) =>
            setDraft({ ...draft, pageKinds: { site: v.includes('site'), catalog: v.includes('catalog'), pitch: v.includes('pitch') } })
          }
        >
          <Stack gap="xs" mt="xs">
            {(['site', 'catalog', 'pitch'] as Kind[]).map((k) => (
              <Checkbox key={k} value={k} disabled={disabled} label={t(KIND_KEY[k])} />
            ))}
          </Stack>
        </Checkbox.Group>

        <Select
          label={t('webSitePixel.bannerLanguage')}
          data={languages}
          value={draft.bannerLanguage}
          disabled={disabled || draft.consentMode !== 'ask'}
          allowDeselect={false}
          onChange={(v) => setDraft({ ...draft, bannerLanguage: v || 'auto' })}
          maw={360}
        />

        <Switch
          checked={draft.serverCopy}
          disabled={disabled}
          onChange={(e) => setDraft({ ...draft, serverCopy: e.currentTarget.checked })}
          label={t('webSitePixel.serverCopy')}
          description={t('webSitePixel.serverCopyHelp')}
        />
        <Text size="xs" c="dimmed">
          {t('webSitePixel.serverRule')}
        </Text>

        <Group justify="space-between">
          <Button variant="default" leftSection={<IconWorldSearch size={16} />} loading={checking} onClick={runCheck}>
            {t('webSitePixel.check')}
          </Button>
          {canEdit && (
            <Button loading={saving} onClick={() => void save()}>
              {t('webSitePixel.save')}
            </Button>
          )}
        </Group>

        {check && (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {t('webSitePixel.checkHelp')}
            </Text>
            {check.pages.length === 0 ? (
              <Text size="sm">{t('webSitePixel.checkEmpty')}</Text>
            ) : (
              <Table.ScrollContainer minWidth={420}>
                <Table striped withTableBorder fz="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webSitePixel.colPage')}</Table.Th>
                      <Table.Th>{t('webSitePixel.colLoads')}</Table.Th>
                      <Table.Th ta="right">{t('webSitePixel.colSeen')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {check.pages.map((p) => (
                      <Table.Tr key={`${p.kind}:${p.ref}`}>
                        <Table.Td>
                          <Text size="sm" fw={500}>
                            {p.title}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {t(KIND_SHORT[p.kind])} · {p.ref}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {p.loads ? (
                            <Badge color="success" variant="light">
                              {p.consentMode === 'no_ask' ? t('webSitePixel.loadsNoAsk') : t('webSitePixel.loadsAsk')}
                            </Badge>
                          ) : (
                            <Badge color="gray" variant="light">
                              {p.reason && REASON_KEY[p.reason] ? t(REASON_KEY[p.reason]) : p.reason}
                            </Badge>
                          )}
                        </Table.Td>
                        <Table.Td ta="right">{p.seenLastDay}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Stack>
        )}
      </Stack>

      <Modal opened={confirmOpen} onClose={() => setConfirmOpen(false)} title={t('webSitePixel.confirmTitle')} centered>
        <Stack>
          <Text size="sm">{t('webSitePixel.confirmBody')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmOpen(false)}>
              {t('webSitePixel.cancel')}
            </Button>
            <Button color="warning" loading={saving} onClick={() => void save(true)}>
              {t('webSitePixel.confirmYes')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}

const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`);

/** Website pixel status for M0's signal health area: our own counts, last 24 hours. */
export function SitePixelHealth() {
  const { t } = useT();
  const [data, setData] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get<Health>('/sites/pixel/health?hours=24')
      .then(setData)
      .catch((e: any) => setError(e?.message || t('app.unknown')))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => load(), [load]);

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <div>
            <Title order={5}>{t('webSitePixel.healthTitle')}</Title>
            <Text size="xs" c="dimmed">
              {t('webSitePixel.healthHelp')}
            </Text>
          </div>
          <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={load} loading={loading}>
            {t('webSitePixel.refresh')}
          </Button>
        </Group>
        {error ? (
          <Alert color="danger">
            {error}{' '}
            <Button size="xs" variant="light" onClick={load}>
              {t('webSitePixel.retry')}
            </Button>
          </Alert>
        ) : loading && !data ? (
          <Group justify="center">
            <Loader size="sm" />
          </Group>
        ) : !data ? null : !data.enabled ? (
          <Text size="sm" c="dimmed">
            {t('webSitePixel.healthOff')}
          </Text>
        ) : data.browserEvents === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSitePixel.healthEmpty')}
          </Text>
        ) : (
          <>
            <Text size="sm" fw={500}>
              {t('webSitePixel.dedupe', { rate: pct(data.dedupeRate) })}
            </Text>
            <Table.ScrollContainer minWidth={480}>
              <Table withTableBorder fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webSitePixel.colEvent')}</Table.Th>
                    <Table.Th ta="right">{t('webSitePixel.colBrowser')}</Table.Th>
                    <Table.Th ta="right">{t('webSitePixel.colServer')}</Table.Th>
                    <Table.Th ta="right">{t('webSitePixel.colWaiting')}</Table.Th>
                    <Table.Th ta="right">{t('webSitePixel.colFailed')}</Table.Th>
                    <Table.Th ta="right">{t('webSitePixel.colSkipped')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.byEvent.map((e) => (
                    <Table.Tr key={e.eventName}>
                      <Table.Td>{e.eventName}</Table.Td>
                      <Table.Td ta="right">{e.browser}</Table.Td>
                      <Table.Td ta="right">{e.server}</Table.Td>
                      <Table.Td ta="right">{e.pending}</Table.Td>
                      <Table.Td ta="right">{e.failed}</Table.Td>
                      <Table.Td ta="right">{e.skipped}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            <Text size="xs" c="dimmed">
              {t('webSitePixel.leadNote')}
            </Text>
            <Text size="sm" fw={500} mt="xs">
              {t('webSitePixel.pagesSeen')}
            </Text>
            <Stack gap={2}>
              {data.pages.slice(0, 10).map((p) => (
                <Group key={`${p.kind}|${p.ref}|${p.path}`} justify="space-between" wrap="nowrap">
                  <Text size="xs" truncate>
                    {t(KIND_SHORT[p.kind] || 'webSitePixel.kSite')} · {p.path || p.ref}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {p.events}
                  </Text>
                </Group>
              ))}
            </Stack>
            {data.lastServerError?.error && (
              <Alert color="warning" variant="light">
                {t('webSitePixel.lastError', { error: data.lastServerError.error })}
              </Alert>
            )}
          </>
        )}
      </Stack>
    </Paper>
  );
}
