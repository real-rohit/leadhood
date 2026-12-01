'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Group, NumberInput, Select, Stack, Switch, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { LEARNING_QUERY_KEY, LearningApi, type LearningSettings, type LearningStatus } from './learning-api';

/** The four learning settings (owner only; others read them). */
export function TrainingSettingsDrawer({ opened, onClose, status }: { opened: boolean; onClose: () => void; status: LearningStatus }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState<LearningSettings>(status.settings);
  useEffect(() => {
    if (opened) setForm(status.settings);
  }, [opened, status.settings]);
  const editable = status.can.editSettings;
  const save = useMutation({
    mutationFn: () =>
      LearningApi.updateSettings({
        tier2Approvers: form.tier2Approvers,
        tier1AutoApply: form.tier1AutoApply,
        playbookCap: form.playbookCap,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
      onClose();
    },
  });
  const dirty =
    form.tier2Approvers !== status.settings.tier2Approvers ||
    form.tier1AutoApply !== status.settings.tier1AutoApply ||
    form.playbookCap !== status.settings.playbookCap;

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="md" title={t('webAiTraining.settings.title')}>
      <Stack gap="lg">
        {!editable && <Alert color="info" variant="light">{t('webAiTraining.settings.ownerOnly')}</Alert>}
        <Select
          label={t('webAiTraining.settings.approvers')}
          description={t('webAiTraining.settings.approversHelp')}
          disabled={!editable}
          allowDeselect={false}
          value={form.tier2Approvers}
          onChange={(v) => setForm({ ...form, tier2Approvers: (v as LearningSettings['tier2Approvers']) ?? 'owner' })}
          data={[
            { value: 'owner', label: t('webAiTraining.settings.approversOwner') },
            { value: 'owner_admin', label: t('webAiTraining.settings.approversOwnerAdmin') },
          ]}
        />
        <Switch
          label={t('webAiTraining.settings.autoApply')}
          description={t('webAiTraining.settings.autoApplyHelp')}
          disabled={!editable}
          checked={form.tier1AutoApply}
          onChange={(e) => setForm({ ...form, tier1AutoApply: e.currentTarget.checked })}
        />
        <NumberInput
          label={t('webAiTraining.settings.cap')}
          description={t('webAiTraining.settings.capHelp')}
          disabled={!editable}
          min={5}
          max={200}
          clampBehavior="strict"
          value={form.playbookCap}
          onChange={(v) => setForm({ ...form, playbookCap: Number(v) || 40 })}
        />
        <Stack gap={4}>
          <Switch label={t('webAiTraining.settings.crossBusiness')} disabled checked={false} onChange={() => undefined} />
          <Text size="xs" c="dimmed">{t('webAiTraining.settings.crossBusinessHelp')}</Text>
        </Stack>
        {save.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(save.error)}</Alert>}
        {editable && (
          <Group justify="flex-end">
            <Button variant="subtle" color="neutral" onClick={onClose}>{t('webAiTraining.common.cancel')}</Button>
            <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>{t('webAiTraining.common.save')}</Button>
          </Group>
        )}
      </Stack>
    </Drawer>
  );
}
