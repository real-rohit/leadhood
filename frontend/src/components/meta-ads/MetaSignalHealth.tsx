'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconActivityHeartbeat, IconRefresh } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

type Cell = {
  channel: string;
  stage: string;
  eligible: number;
  sent: number;
  pending: number;
  blocked: number;
  notSendable: number;
  reasons: Record<string, number>;
  valueSent: Record<string, number>;
};

export type SignalHealth = {
  windowDays: number;
  settings: Record<string, unknown>;
  grid: Cell[];
  valueChangedAfterSend: number;
  lastErrorByChannel: Record<string, { eventName: string; error: string | null; at: string }>;
  matchStrength30Days: Record<string, Record<string, number>>;
  clickUnknown: { leads: number; withSale: number };
  missingAttribution: { unlinkedSales: number; metaSourceWithoutClick: number; notFromAds: number };
};

type CatchUp = { dryRun: boolean; pending: number; alreadySent: number; tooLate: number; notSendable: number; blocked: number; cap: number };

/** Channel and stage labels (Meta's event names stay as Meta writes them). */
export const CHANNEL_KEY: Record<string, AppKey> = {
  lead_ads: 'webMetaSignals.ch.leadAds',
  ctwa: 'webMetaSignals.ch.ctwa',
  messenger: 'webMetaSignals.ch.messenger',
  instagram: 'webMetaSignals.ch.instagram',
  website: 'webMetaSignals.ch.website',
};
export const STAGE_KEY: Record<string, AppKey> = {
  lead: 'webMetaSignals.st.lead',
  qualified: 'webMetaSignals.st.qualified',
  visit: 'webMetaSignals.st.visit',
  checkout: 'webMetaSignals.st.checkout',
  purchase: 'webMetaSignals.st.purchase',
  payment: 'webMetaSignals.st.payment',
  lost: 'webMetaSignals.st.lost',
  high_intent: 'webMetaSignals.st.highIntent',
};
export const REASON_KEY: Record<string, AppKey> = {
  too_late: 'webMetaSignals.r.tooLate',
  click_too_old: 'webMetaSignals.r.clickTooOld',
  no_click_id: 'webMetaSignals.r.noClickId',
  no_value: 'webMetaSignals.r.noValue',
  estimated_off: 'webMetaSignals.r.estimatedOff',
  cancelled: 'webMetaSignals.r.cancelled',
  not_on_channel: 'webMetaSignals.r.notOnChannel',
  no_waba: 'webMetaSignals.r.noWaba',
  setup_blocked: 'webMetaSignals.r.setupBlocked',
  failed: 'webMetaSignals.r.failed',
  switched_off: 'webMetaSignals.r.switchedOff',
  value_changed_after_send: 'webMetaSignals.r.valueChanged',
  no_ad_attribution: 'webMetaSignals.r.noAdAttribution',
};
export const REASON_HELP_KEY: Record<string, AppKey> = {
  too_late: 'webMetaSignals.r.tooLateHelp',
  click_too_old: 'webMetaSignals.r.clickTooOldHelp',
  no_click_id: 'webMetaSignals.r.noClickIdHelp',
  no_value: 'webMetaSignals.r.noValueHelp',
  estimated_off: 'webMetaSignals.r.estimatedOffHelp',
  cancelled: 'webMetaSignals.r.cancelledHelp',
  not_on_channel: 'webMetaSignals.r.notOnChannelHelp',
  no_waba: 'webMetaSignals.r.noWabaHelp',
  setup_blocked: 'webMetaSignals.r.setupBlockedHelp',
  failed: 'webMetaSignals.r.failedHelp',
  switched_off: 'webMetaSignals.r.switchedOffHelp',
  value_changed_after_send: 'webMetaSignals.r.valueChangedHelp',
  no_ad_attribution: 'webMetaSignals.r.noAdAttributionHelp',
};
export const STRENGTH_COLOR: Record<string, string> = { strong: 'success', good: 'primary', fair: 'warning', weak: 'danger', not_recorded: 'gray' };
export const STRENGTH_KEY: Record<string, AppKey> = {
  strong: 'webMetaSignals.ms.strong',
  good: 'webMetaSignals.ms.good',
  fair: 'webMetaSignals.ms.fair',
  weak: 'webMetaSignals.ms.weak',
  not_recorded: 'webMetaSignals.ms.notRecorded',
};

/** Label of a code from a key map; the code itself when unknown. */
export const label = (t: (k: AppKey) => string, map: Record<string, AppKey>, code: string) => (map[code] ? t(map[code]) : code);

const money = (v: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v);

/**
 * Signal health (package M0): per channel and stage, how many ad-lead outcomes Meta was told about,
 * will be told about, refused, or cannot be told about and why. Owner / admin / manager.
 */
export function MetaSignalHealth({ organizationId, canSend }: { organizationId: string; canSend: boolean }) {
  const { t } = useT();
  const [days, setDays] = useState('90');
  const [data, setData] = useState<SignalHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CatchUp | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/organizations/${organizationId}/meta-ads/capi`;

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get<SignalHealth>(`${base}/health?days=${days}`)
      .then(setData)
      .catch((e: any) => setError(e?.message || t('app.unknown')))
      .finally(() => setLoading(false));
  }, [base, days, t]);

  useEffect(() => load(), [load]);

  const catchUp = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const res = await api.post<CatchUp>(`${base}/catch-up?dryRun=${dryRun}`, {});
      if (dryRun) setPreview(res);
      else {
        setPreview(null);
        notifications.show({ title: t('webMetaSignals.catchUpDone'), message: t('webMetaSignals.catchUpDoneBody', { n: res.pending }), color: 'success' });
        load();
      }
    } catch (e: any) {
      notifications.show({ title: t('webMetaSignals.catchUpFailed'), message: e?.message || t('app.unknown'), color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper p="lg" radius="md" withBorder>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <div>
            <Group gap={6}>
              <IconActivityHeartbeat size={18} color="var(--mantine-color-primary-6)" />
              <Title order={4}>{t('webMetaSignals.title')}</Title>
            </Group>
            <Text size="sm" c="dimmed">{t('webMetaSignals.help')}</Text>
          </div>
          <Group gap="xs">
            <SegmentedControl
              size="xs"
              value={days}
              onChange={setDays}
              data={[
                { value: '30', label: t('webMetaSignals.days', { n: 30 }) },
                { value: '90', label: t('webMetaSignals.days', { n: 90 }) },
              ]}
            />
            <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={load} loading={loading}>
              {t('webMetaSignals.refresh')}
            </Button>
          </Group>
        </Group>

        {loading && !data ? (
          <Loader size="sm" />
        ) : error ? (
          <Alert color="danger" title={t('webMetaSignals.loadFailed')}>
            <Group justify="space-between">
              <Text size="sm">{error}</Text>
              <Button size="xs" variant="light" onClick={load}>{t('webMetaSignals.retry')}</Button>
            </Group>
          </Alert>
        ) : !data || data.grid.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webMetaSignals.empty')}</Text>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <Table striped highlightOnHover verticalSpacing={6} fz="sm" miw={640}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMetaSignals.colChannel')}</Table.Th>
                  <Table.Th>{t('webMetaSignals.colStage')}</Table.Th>
                  <Table.Th ta="right">{t('webMetaSignals.colEligible')}</Table.Th>
                  <Table.Th ta="right">{t('webMetaSignals.colSent')}</Table.Th>
                  <Table.Th ta="right">{t('webMetaSignals.colPending')}</Table.Th>
                  <Table.Th ta="right">{t('webMetaSignals.colBlocked')}</Table.Th>
                  <Table.Th>{t('webMetaSignals.colNotSendable')}</Table.Th>
                  <Table.Th ta="right">{t('webMetaSignals.colValue')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.grid.map((c) => (
                  <Table.Tr key={`${c.channel}:${c.stage}`}>
                    <Table.Td>{label(t, CHANNEL_KEY, c.channel)}</Table.Td>
                    <Table.Td>{label(t, STAGE_KEY, c.stage)}</Table.Td>
                    <Table.Td ta="right">{c.eligible}</Table.Td>
                    <Table.Td ta="right">{c.sent}</Table.Td>
                    <Table.Td ta="right">{c.pending || '—'}</Table.Td>
                    <Table.Td ta="right">{c.blocked || '—'}</Table.Td>
                    <Table.Td>
                      {c.notSendable === 0 ? (
                        '—'
                      ) : (
                        <Group gap={4}>
                          {Object.entries(c.reasons)
                            .filter(([r]) => r !== 'setup_blocked' && r !== 'failed')
                            .map(([r, n]) => (
                              <Tooltip key={r} label={label(t, REASON_HELP_KEY, r)} multiline w={280}>
                                <Badge size="sm" variant="light" color="warning">
                                  {label(t, REASON_KEY, r)}: {n}
                                </Badge>
                              </Tooltip>
                            ))}
                        </Group>
                      )}
                    </Table.Td>
                    <Table.Td ta="right">
                      {Object.entries(c.valueSent)
                        .map(([cur, v]) => `${money(v)} ${cur}`)
                        .join(' · ') || '—'}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </div>
        )}

        {data && (
          <Stack gap={6}>
            {data.clickUnknown.leads > 0 && (
              <Text size="sm">
                {t('webMetaSignals.clickUnknown', { n: data.clickUnknown.leads, sales: data.clickUnknown.withSale })}
              </Text>
            )}
            {(data.missingAttribution.metaSourceWithoutClick > 0 || data.missingAttribution.unlinkedSales > 0) && (
              <Text size="sm">
                {t('webMetaSignals.missingAttribution', {
                  meta: data.missingAttribution.metaSourceWithoutClick,
                  unlinked: data.missingAttribution.unlinkedSales,
                })}
              </Text>
            )}
            {data.valueChangedAfterSend > 0 && (
              <Text size="sm" c="dimmed">{t('webMetaSignals.valueChanged', { n: data.valueChangedAfterSend })}</Text>
            )}
            {Object.keys(data.matchStrength30Days).filter((k) => !k.includes(':')).length > 0 && (
              <Group gap="xs">
                <Text size="sm" c="dimmed">{t('webMetaSignals.matchStrength')}</Text>
                {Object.entries(data.matchStrength30Days)
                  .filter(([k]) => !k.includes(':'))
                  .map(([ch, dist]) => {
                    const top = Object.entries(dist).sort((a, b) => b[1] - a[1])[0];
                    return (
                      <Badge key={ch} variant="light" color={STRENGTH_COLOR[top?.[0] || 'gray']}>
                        {label(t, CHANNEL_KEY, ch)}: {label(t, STRENGTH_KEY, top?.[0] || 'not_recorded')}
                      </Badge>
                    );
                  })}
              </Group>
            )}
            <Text size="xs" c="dimmed">{t('webMetaSignals.matchStrengthNote')}</Text>
            {Object.entries(data.lastErrorByChannel).map(([ch, e]) => (
              <Text key={ch} size="xs" c="red">
                {t('webMetaSignals.lastError', { channel: label(t, CHANNEL_KEY, ch), event: e.eventName })}: {e.error}
              </Text>
            ))}
          </Stack>
        )}

        {canSend && (
          <Group>
            <Button variant="light" loading={busy} onClick={() => catchUp(true)}>
              {t('webMetaSignals.catchUp')}
            </Button>
            <Text size="xs" c="dimmed">{t('webMetaSignals.catchUpHelp')}</Text>
          </Group>
        )}
      </Stack>

      <Modal opened={!!preview} onClose={() => setPreview(null)} title={t('webMetaSignals.catchUpTitle')} centered>
        {preview && (
          <Stack gap="sm">
            <Text size="sm">{t('webMetaSignals.catchUpPreview', { n: preview.pending, cap: preview.cap })}</Text>
            <Text size="sm" c="dimmed">
              {t('webMetaSignals.catchUpCounts', { sent: preview.alreadySent, late: preview.tooLate, other: preview.notSendable, blocked: preview.blocked })}
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPreview(null)}>{t('webMetaSignals.cancel')}</Button>
              <Button loading={busy} disabled={preview.pending === 0} onClick={() => catchUp(false)}>
                {t('webMetaSignals.catchUpSend', { n: preview.pending })}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}
