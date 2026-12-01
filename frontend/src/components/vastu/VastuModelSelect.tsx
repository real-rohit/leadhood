'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Select } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { VastuService, VASTU_CONFIG_KEY } from '@/services/vastu.service';

/**
 * AI Settings → the model Vastu Map uses to read house plans, for the whole organization. The list comes live from
 * the organization's Gemini key (photo-reading models only). Hidden when the Vastu module is off.
 */
export function VastuModelSelect() {
  const { t } = useT();
  const qc = useQueryClient();
  const config = useQuery({ queryKey: VASTU_CONFIG_KEY, queryFn: VastuService.config, staleTime: 5 * 60_000, retry: false });
  const cfg = config.data?.enabled ? config.data : null;
  const models = useQuery({ queryKey: ['vastu', 'models'], queryFn: VastuService.models, enabled: !!cfg?.aiAvailable, staleTime: 10 * 60_000 });
  const save = useMutation({
    mutationFn: (m: string | null) => VastuService.updateSettings(m),
    onSuccess: () => { qc.invalidateQueries({ queryKey: VASTU_CONFIG_KEY }); notifications.show({ color: 'teal', message: t('webVastu.settings.saved') }); },
    onError: (e: Error) => notifications.show({ color: 'red', message: e.message }),
  });
  if (!cfg) return null;

  const list = (models.data || []).map(m => ({ value: m.value, label: m.name || m.value }));
  // Keep a saved model in the list even if the key no longer offers it.
  if (cfg.aiModel && !list.some(m => m.value === cfg.aiModel)) list.unshift({ value: cfg.aiModel, label: cfg.aiModel });

  return (
    <Select
      label={t('webVastu.settings.aiModelOrg')}
      description={t('webVastu.settings.aiModelHint', { model: cfg.defaultModel })}
      data={list}
      value={cfg.aiModel ?? null}
      onChange={v => save.mutate(v || null)}
      w={{ base: '100%', sm: '50%' }}
      disabled={!cfg.aiAvailable || save.isPending}
      searchable
      clearable
      placeholder={cfg.aiAvailable ? t('webSettings.ai.defaultModel', { model: cfg.defaultModel }) : t('webVastu.settings.noAi')}
      nothingFoundMessage={models.isLoading ? '…' : undefined}
    />
  );
}
