'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Drawer, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { IconBrandMeta } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { CHANNEL_KEY, REASON_HELP_KEY, REASON_KEY, STAGE_KEY, STRENGTH_COLOR, STRENGTH_KEY, label } from './MetaSignalHealth';

type LeadSignals = {
  attribution: {
    own: Array<{ source: string; adName: string | null; campaignName: string | null; createdTime: string | null; hasLeadgenId: boolean; hasClickId: boolean; clickIdRecovered: boolean }>;
    kind: 'own' | 'linked' | 'click_unknown' | 'none';
    link: { kind: string; rule: string | null; originLeadId: string | null; clickAt: string | null; adId: string | null } | null;
  };
  sent: Array<{ channel: string; milestone: string; eventName: string; eventTime: string; status: string; value: number | null; currency: string | null; valueStanding: string | null; matchStrength: string | null; error: string | null }>;
  waiting: Array<{ channel: string; stage: string; eventName: string; eventTime: string; status: string; reason: string | null; value: number | null; currency: string | null; matchStrength: string | null }>;
};

const KIND_KEY: Record<string, AppKey> = {
  own: 'webMetaSignals.lead.kindOwn',
  linked: 'webMetaSignals.lead.kindLinked',
  click_unknown: 'webMetaSignals.lead.kindUnknown',
  none: 'webMetaSignals.lead.kindNone',
};
const RULE_KEY: Record<string, AppKey> = {
  merged: 'webMetaSignals.rule.merged',
  previous_deal: 'webMetaSignals.rule.previousDeal',
  same_customer: 'webMetaSignals.rule.sameCustomer',
  same_phone: 'webMetaSignals.rule.samePhone',
};
const STATUS_KEY: Record<string, AppKey> = {
  sent: 'webMetaSignals.status.sent',
  failed: 'webMetaSignals.status.failed',
  blocked: 'webMetaSignals.status.blocked',
  pending: 'webMetaSignals.status.pending',
  not_sendable: 'webMetaSignals.status.notSendable',
};

const when = (iso: string | null, locale: string) => (iso ? new Date(iso).toLocaleString(locale) : '—');
const money = (v: number | null, cur: string | null) =>
  v == null ? '—' : `${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(v)} ${cur || ''}`.trim();

/** "What Meta knows about this lead" (package M0). Owner / admin / manager only; opens a drawer. */
export function MetaLeadSignalsCard({ organizationId, leadId }: { organizationId: string; leadId: string }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['meta-lead-signals', organizationId, leadId],
    queryFn: () => api.get<LeadSignals>(`/organizations/${organizationId}/meta-ads/capi/leads/${leadId}`),
    enabled: open && Boolean(organizationId && leadId),
    retry: false,
  });
  const d = q.data;

  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Group justify="space-between" align="center">
        <Group gap={6}>
          <IconBrandMeta size={18} color="var(--mantine-color-primary-6)" />
          <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webMetaSignals.lead.title')}</Text>
        </Group>
        <Button size="xs" variant="light" onClick={() => setOpen(true)}>{t('webMetaSignals.lead.open')}</Button>
      </Group>

      <Drawer opened={open} onClose={() => setOpen(false)} position="right" size="lg" title={t('webMetaSignals.lead.title')}>
        {q.isLoading ? (
          <Loader size="sm" />
        ) : q.isError ? (
          <Alert color="danger" title={t('webMetaSignals.loadFailed')}>
            <Group justify="space-between">
              <Text size="sm">{(q.error as any)?.message || t('app.unknown')}</Text>
              <Button size="xs" variant="light" onClick={() => q.refetch()}>{t('webMetaSignals.retry')}</Button>
            </Group>
          </Alert>
        ) : d ? (
          <Stack gap="md">
            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webMetaSignals.lead.click')}</Text>
              <Badge variant="light" color={d.attribution.kind === 'own' || d.attribution.kind === 'linked' ? 'success' : 'warning'}>
                {label(t, KIND_KEY, d.attribution.kind)}
              </Badge>
              {d.attribution.link?.kind === 'linked' && (
                <Text size="sm" c="dimmed">
                  {t('webMetaSignals.lead.linkedHow', {
                    rule: label(t, RULE_KEY, d.attribution.link.rule || ''),
                    when: when(d.attribution.link.clickAt, locale),
                  })}
                </Text>
              )}
              {d.attribution.own.slice(0, 3).map((a, i) => (
                <Text key={i} size="xs" c="dimmed">
                  {[a.campaignName, a.adName].filter(Boolean).join(' · ') || t('webMetaSignals.lead.unknownAd')} — {when(a.createdTime, locale)}
                  {a.clickIdRecovered ? ` · ${t('webMetaSignals.lead.recovered')}` : ''}
                </Text>
              ))}
              {d.attribution.kind === 'click_unknown' && <Text size="xs" c="dimmed">{t('webMetaSignals.r.noClickIdHelp')}</Text>}
            </Stack>

            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webMetaSignals.lead.sent')}</Text>
              {d.sent.length === 0 ? (
                <Text size="xs" c="dimmed">{t('webMetaSignals.lead.noneSent')}</Text>
              ) : (
                <Table fz="xs" verticalSpacing={4}>
                  <Table.Tbody>
                    {d.sent.map((e, i) => (
                      <Table.Tr key={i}>
                        <Table.Td>{e.eventName}</Table.Td>
                        <Table.Td>{label(t, CHANNEL_KEY, e.channel)}</Table.Td>
                        <Table.Td>{when(e.eventTime, locale)}</Table.Td>
                        <Table.Td>{money(e.value, e.currency)}{e.valueStanding === 'estimated' ? ` (${t('webMetaSignals.lead.estimated')})` : ''}</Table.Td>
                        <Table.Td>
                          <Badge size="xs" variant="light" color={e.status === 'sent' ? 'success' : 'danger'}>{label(t, STATUS_KEY, e.status)}</Badge>
                        </Table.Td>
                        <Table.Td>
                          {e.matchStrength && (
                            <Badge size="xs" variant="dot" color={STRENGTH_COLOR[e.matchStrength]}>{label(t, STRENGTH_KEY, e.matchStrength)}</Badge>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>

            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webMetaSignals.lead.waiting')}</Text>
              {d.waiting.length === 0 ? (
                <Text size="xs" c="dimmed">{t('webMetaSignals.lead.noneWaiting')}</Text>
              ) : (
                d.waiting.map((w, i) => (
                  <Stack key={i} gap={0}>
                    <Group gap={6}>
                      <Text size="xs" fw={600}>{label(t, STAGE_KEY, w.stage)}</Text>
                      <Text size="xs" c="dimmed">{label(t, CHANNEL_KEY, w.channel)} · {when(w.eventTime, locale)} · {money(w.value, w.currency)}</Text>
                      <Badge size="xs" variant="light" color={w.status === 'pending' ? 'primary' : 'warning'}>{label(t, STATUS_KEY, w.status)}</Badge>
                    </Group>
                    {w.reason && (
                      <Text size="xs" c="dimmed">
                        {label(t, REASON_KEY, w.reason)}: {label(t, REASON_HELP_KEY, w.reason)}
                      </Text>
                    )}
                  </Stack>
                ))
              )}
            </Stack>
            <Text size="xs" c="dimmed">{t('webMetaSignals.lead.privacy')}</Text>
          </Stack>
        ) : null}
      </Drawer>
    </Card>
  );
}
