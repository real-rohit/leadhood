'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Select, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import api from '@/utils/api';
import { BRAIN_V3_KEYS, BrainV3Service, type BrainV3Settings, type BrainV3SettingsPatch } from '@/services/brain-v3.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * F4 "Rate on request" (settings.chatBrainV3Rates): a product without a price raises a rate request
 * for the team instead of handing the chat over; optional price ranges from the business's own data;
 * optional WhatsApp group that also hears about each request. Each change saves at once.
 */
export function RateRequestsSection({ rates, locked }: { rates: BrainV3Settings['rates']; locked: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const groupsQ = useQuery({
    queryKey: ['whatsapp-group-pick', 'list', ''],
    queryFn: () => api.get<{ items: Array<{ id: string; subject: string }> }>('/whatsapp-groups', { limit: 100 }),
    staleTime: 60_000,
    enabled: !locked,
  });
  const save = useMutation({
    mutationFn: (patch: BrainV3SettingsPatch) => BrainV3Service.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(BRAIN_V3_KEYS.settings, next);
      notifications.show({ color: 'success', message: t('webBrainV3.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webBrainV3.saveFailed'), message: errText(e) }),
  });
  const items = Array.isArray(groupsQ.data?.items) ? groupsQ.data.items : [];
  const data = [{ value: '', label: t('webBrainV3.rates.noGroup') }, ...items.map((g) => ({ value: g.id, label: g.subject || g.id }))];
  if (rates.groupId && !data.some((o) => o.value === rates.groupId)) data.push({ value: rates.groupId, label: rates.groupId });

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>{t('webBrainV3.rates.title')}</Text>
      <Text size="xs" c="dimmed">{t('webBrainV3.rates.help')}</Text>
      <Switch
        label={t('webBrainV3.rates.enabled')}
        description={t('webBrainV3.rates.enabledHelp')}
        checked={rates.enabled}
        disabled={locked || save.isPending}
        onChange={(e) => save.mutate({ rateRequests: e.currentTarget.checked })}
      />
      <Switch
        label={t('webBrainV3.rates.ranges')}
        description={t('webBrainV3.rates.rangesHelp')}
        checked={rates.showRanges}
        disabled={locked || save.isPending || !rates.enabled}
        onChange={(e) => save.mutate({ showRateRanges: e.currentTarget.checked })}
      />
      <Select
        label={t('webBrainV3.rates.group')}
        description={t('webBrainV3.rates.groupHelp')}
        data={data}
        value={rates.groupId ?? ''}
        searchable
        allowDeselect={false}
        disabled={locked || save.isPending || !rates.enabled}
        onChange={(v) => save.mutate({ rateRequestGroupId: v ?? '' })}
        maw={420}
      />
    </Stack>
  );
}

/** F7 "Old AI fallback when the new AI fails" (settings.chatBrainV3OldAiFallback, default on). */
export function OldAiFallbackSwitch({ on, locked }: { on: boolean; locked: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: BrainV3SettingsPatch) => BrainV3Service.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(BRAIN_V3_KEYS.settings, next);
      notifications.show({ color: 'success', message: t('webBrainV3.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webBrainV3.saveFailed'), message: errText(e) }),
  });
  return (
    <Switch
      label={t('webBrainV3.fallback.title')}
      description={t('webBrainV3.fallback.help')}
      checked={on}
      disabled={locked || save.isPending}
      onChange={(e) => save.mutate({ oldAiFallback: e.currentTarget.checked })}
    />
  );
}
