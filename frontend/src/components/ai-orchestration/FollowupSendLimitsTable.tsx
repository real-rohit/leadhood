'use client';

import React, { useEffect, useState } from 'react';
import {
  Badge,
  Card,
  Group,
  Loader,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { timeZoneSelectData } from '@/utils/timezones';
import { reportingTimeZone } from '@/utils/reporting-timezone';
import { useT, type AppT } from '@/i18n/app';

type Channel = 'whatsapp' | 'instagram' | 'messenger';
type Row = any & { _channel: Channel };

const EVOLUTION_DEFAULTS = { perHour: 15, gap: 60, perDay: 100 };

const asList = (data: unknown): any[] =>
  Array.isArray(data) ? data.filter(Boolean) : data && typeof data === 'object' && (data as any).id ? [data] : [];

const isSandbox = (i: any) =>
  String(i.providerInstanceId || '').startsWith('playground_instance_') || /playground dummy/i.test(i.name || '');

const optionalInt = (val: string | number): number | null => {
  if (val === '' || val === null || val === undefined) return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? Math.round(n) : null;
};

function channelLabel(t: AppT, row: Row): { label: string; color: string; limited: boolean } {
  if (row._channel === 'instagram') return { label: 'Instagram', color: 'highlight', limited: false };
  if (row._channel === 'messenger') return { label: 'Messenger', color: 'info', limited: false };
  if (String(row.provider || '').includes('doubletick'))
    return { label: 'WhatsApp · Double Tick', color: 'primary', limited: false };
  if (row.provider === 'meta_cloud')
    return { label: t('webWaCloud.limits.cloudApi'), color: 'success', limited: false };
  return { label: t('webAi.limits.waUnofficial'), color: 'info', limited: true };
}

/**
 * One row per connected number/page: auto follow-ups on/off, today's queue, send limits and send
 * window (§10bg). Replaces the copies that lived on the WhatsApp / Instagram / Messenger settings
 * pages and the Follow-ups page "Channel settings" modal. Saves each cell on blur.
 */
function LimitsRow({
  row,
  queued,
  onSave,
}: {
  row: Row;
  queued: number;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useT();
  const ch = channelLabel(t, row);
  const off = row.followupsEnabled === false;
  const [hour, setHour] = useState<string | number>(row.followupMaxPerHour ?? '');
  const [gap, setGap] = useState<string | number>(row.followupMinGapSeconds ?? '');
  const [day, setDay] = useState<string | number>(row.followupMaxPerDay ?? '');
  const [start, setStart] = useState(row.followupStartTime || '');
  const [end, setEnd] = useState(row.followupEndTime || '');
  useEffect(() => {
    setHour(row.followupMaxPerHour ?? '');
    setGap(row.followupMinGapSeconds ?? '');
    setDay(row.followupMaxPerDay ?? '');
    setStart(row.followupStartTime || '');
    setEnd(row.followupEndTime || '');
  }, [row.followupMaxPerHour, row.followupMinGapSeconds, row.followupMaxPerDay, row.followupStartTime, row.followupEndTime]);

  // Number's own zone, else the org's (the backend falls back the same way).
  const tz = row.followupTimezone || reportingTimeZone();
  const saveInt = (key: string, val: string | number, current: unknown) => {
    const next = optionalInt(val);
    if (next !== (current ?? null)) onSave({ [key]: next });
  };
  const saveTime = (key: string, val: string, current: unknown) => {
    const next = val || null;
    if (next !== (current || null)) onSave({ [key]: next, followupTimezone: tz });
  };

  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm" fw={600}>
          {row.name}
        </Text>
        <Badge size="xs" variant="light" color={ch.color} style={{ textTransform: 'none' }}>
          {ch.label}
        </Badge>
      </Table.Td>
      <Table.Td>
        <Switch
          size="sm"
          checked={!off}
          onChange={(e) => onSave({ followupsEnabled: e.currentTarget.checked })}
          aria-label={t('webAi.limits.autoFor', { name: row.name })}
        />
      </Table.Td>
      <Table.Td>
        <Text size="sm">{queued}</Text>
      </Table.Td>
      <Table.Td>
        <NumberInput
          size="xs"
          w={80}
          min={1}
          max={200}
          allowDecimal={false}
          disabled={off}
          placeholder={ch.limited ? String(EVOLUTION_DEFAULTS.perHour) : t('webAi.limits.noLimit')}
          value={hour}
          onChange={setHour}
          onBlur={() => saveInt('followupMaxPerHour', hour, row.followupMaxPerHour)}
        />
      </Table.Td>
      <Table.Td>
        <NumberInput
          size="xs"
          w={80}
          min={5}
          max={3600}
          allowDecimal={false}
          disabled={off}
          placeholder={ch.limited ? String(EVOLUTION_DEFAULTS.gap) : t('webAi.limits.noLimit')}
          value={gap}
          onChange={setGap}
          onBlur={() => saveInt('followupMinGapSeconds', gap, row.followupMinGapSeconds)}
        />
      </Table.Td>
      <Table.Td>
        <NumberInput
          size="xs"
          w={80}
          min={1}
          max={1000}
          allowDecimal={false}
          disabled={off}
          placeholder={ch.limited ? String(EVOLUTION_DEFAULTS.perDay) : t('webAi.limits.noLimit')}
          value={day}
          onChange={setDay}
          onBlur={() => saveInt('followupMaxPerDay', day, row.followupMaxPerDay)}
        />
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <TextInput
            size="xs"
            type="time"
            w={100}
            disabled={off}
            value={start}
            onChange={(e) => setStart(e.currentTarget.value)}
            onBlur={() => saveTime('followupStartTime', start, row.followupStartTime)}
            aria-label={t('webAi.limits.windowStart')}
          />
          <Text size="xs" c="dimmed">
            –
          </Text>
          <TextInput
            size="xs"
            type="time"
            w={100}
            disabled={off}
            value={end}
            onChange={(e) => setEnd(e.currentTarget.value)}
            onBlur={() => saveTime('followupEndTime', end, row.followupEndTime)}
            aria-label={t('webAi.limits.windowEnd')}
          />
        </Group>
      </Table.Td>
      <Table.Td>
        <Select
          size="xs"
          w={220}
          searchable
          disabled={off}
          data={timeZoneSelectData(tz)}
          value={tz}
          onChange={(v) => v && v !== row.followupTimezone && onSave({ followupTimezone: v })}
          comboboxProps={{ withinPortal: true }}
        />
      </Table.Td>
    </Table.Tr>
  );
}

export function FollowupSendLimitsTable() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;

  const { data: audience, isLoading: audienceLoading } = useQuery<{
    followupAudience: 'campaign_only' | 'all_leads';
  }>({
    queryKey: ['followup-campaign-settings'],
    queryFn: () => api.get('/v1/followups/campaigns/settings'),
  });
  const { data: waRaw } = useQuery<any>({
    queryKey: ['whatsapp-instances', organizationId],
    queryFn: () => api.get(`/organizations/${organizationId}/whatsapp-instances`),
    // Status-only numbers never send follow-ups (select keeps the shared cache complete).
    select: (rows: any) => (Array.isArray(rows) ? rows.filter((i: any) => i.purpose !== 'status_only') : rows),
    enabled: !!organizationId,
  });
  const { data: igRaw } = useQuery<any>({
    queryKey: ['instagram-instances', organizationId],
    queryFn: () => api.get(`/organizations/${organizationId}/instagram-instances`),
    enabled: !!organizationId,
  });
  const { data: msRaw } = useQuery<any>({
    queryKey: ['messenger-instances', organizationId],
    queryFn: () => api.get(`/organizations/${organizationId}/messenger-instances`),
    enabled: !!organizationId,
  });
  const { data: queues = [] } = useQuery<Array<{ instanceId: string; queued: number }>>({
    queryKey: ['followup-instance-queues'],
    queryFn: () => api.get('/v1/followups/campaigns/instance-queues'),
    refetchInterval: 30000,
  });
  const queued = new Map(queues.map((q) => [q.instanceId, q.queued]));

  const audienceMutation = useMutation({
    mutationFn: (followupAudience: 'campaign_only' | 'all_leads') =>
      api.patch('/v1/followups/campaigns/settings', { followupAudience }) as Promise<{ cancelled?: number }>,
    onSuccess: (data) => {
      ['followup-campaign-settings', 'followup-campaigns', 'followup-instance-queues', 'followups-summary', 'followups-monitor-list'].forEach(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      );
      if ((data?.cancelled || 0) > 0)
        notifications.show({ color: 'info', message: t('webAi.limits.cancelledOld', { n: data.cancelled }) });
    },
    onError: (err: any) =>
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('webAi.limits.audienceFailed') }),
  });

  const patch = useMutation({
    mutationFn: ({ channel, id, body }: { channel: Channel; id: string; body: Record<string, unknown> }) =>
      api.patch(`/organizations/${organizationId}/${channel}-instances/${id}/followups`, body),
    onSuccess: () => {
      ['whatsapp-instances', 'instagram-instances', 'messenger-instances', 'followup-instance-queues', 'followup-campaigns'].forEach(
        (key) => queryClient.invalidateQueries({ queryKey: [key] }),
      );
      notifications.show({ color: 'success', message: t('webAi.limits.saved') });
    },
    onError: (err: any) =>
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.notSaved') }),
  });

  const rows: Row[] = [
    ...asList(waRaw).filter((i) => !isSandbox(i)).map((i) => ({ ...i, _channel: 'whatsapp' as const })),
    ...asList(igRaw).map((i) => ({ ...i, _channel: 'instagram' as const })),
    ...asList(msRaw).map((i) => ({ ...i, _channel: 'messenger' as const })),
  ];

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webAi.limits.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webAi.limits.intro', {
              perHour: EVOLUTION_DEFAULTS.perHour,
              gap: EVOLUTION_DEFAULTS.gap,
              perDay: EVOLUTION_DEFAULTS.perDay,
            })}
          </Text>
        </div>

        <Group gap="sm" wrap="wrap">
          <Text size="sm" fw={500}>
            {t('webAi.limits.whoGets')}
          </Text>
          {audienceLoading ? (
            <Loader size="xs" />
          ) : (
            <SegmentedControl
              size="xs"
              value={audience?.followupAudience || 'all_leads'}
              onChange={(v) => audienceMutation.mutate(v as 'campaign_only' | 'all_leads')}
              data={[
                { value: 'all_leads', label: t('webAi.limits.allLeads') },
                { value: 'campaign_only', label: t('webAi.limits.onlyCampaigns') },
              ]}
            />
          )}
        </Group>

        <ScrollArea type="auto">
          <Table verticalSpacing="xs" miw={960}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAi.limits.colNumber')}</Table.Th>
                <Table.Th>{t('webAi.limits.colAuto')}</Table.Th>
                <Table.Th>{t('webAi.limits.colQueued')}</Table.Th>
                <Table.Th>{t('webAi.limits.colPerHour')}</Table.Th>
                <Table.Th>{t('webAi.limits.colGap')}</Table.Th>
                <Table.Th>{t('webAi.limits.colPerDay')}</Table.Th>
                <Table.Th>{t('webAi.limits.colWindow')}</Table.Th>
                <Table.Th>{t('webAi.limits.colTimezone')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((row) => (
                <LimitsRow
                  key={`${row._channel}-${row.id}`}
                  row={row}
                  queued={queued.get(row.id) || 0}
                  onSave={(body) => patch.mutate({ channel: row._channel, id: row.id, body })}
                />
              ))}
              {rows.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={8}>
                    <Text size="sm" c="dimmed">
                      {t('webAi.limits.none')}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Stack>
    </Card>
  );
}
