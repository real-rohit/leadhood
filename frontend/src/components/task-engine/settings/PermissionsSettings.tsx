'use client';

import React, { useState } from 'react';
import { Alert, Card, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import {
  ACCESS_AREAS,
  TaskEngineAdmin,
  type TaskEngineSettings,
} from '@/services/task-engine.service';
import { SaveBar, useSettingsDraft } from './AlertsSettings';
import { WhoPicker } from './RulesSettings';
import { MY_ACCESS_KEY, memberOptions, useMyAccess, useTeamMembers } from './useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';

/**
 * Settings → Permissions (groups plan G1): who may do what, one row per area,
 * by role and / or by name. The owner always may, and only the owner changes this.
 */
export function PermissionsSettings({
  settings,
  onSaved,
}: {
  settings: TaskEngineSettings;
  onSaved: (s: TaskEngineSettings) => void;
}) {
  const { t } = useTe();
  const qc = useQueryClient();
  const { isOwner } = useMyAccess();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { draft, setDraft, dirty } = useSettingsDraft(settings);
  const [saving, setSaving] = useState(false);
  if (!draft) return null;

  const save = async () => {
    setSaving(true);
    try {
      onSaved(await TaskEngineAdmin.saveSettings({ access: draft.access }));
      void qc.invalidateQueries({ queryKey: MY_ACCESS_KEY });
      notifications.show({ color: 'success', message: t('perm.saved') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md">
      <Alert color={isOwner ? 'info' : 'neutral'} variant="light">
        {isOwner ? t('perm.intro') : t('perm.ownerOnly')}
      </Alert>
      {ACCESS_AREAS.map((area) => (
        <Card key={area} withBorder radius="md" p="md">
          <Stack gap="xs">
            <Stack gap={2}>
              <Title order={5}>{t(`perm.area.${area}` as TeKey)}</Title>
              <Text size="sm" c="dimmed">
                {t(`perm.hint.${area}` as TeKey)}
              </Text>
            </Stack>
            <WhoPicker
              label={t('perm.who')}
              value={draft.access[area]}
              onChange={(who) => setDraft({ ...draft, access: { ...draft.access, [area]: who } })}
              people={people}
              disabled={!isOwner}
              withTemplates
            />
          </Stack>
        </Card>
      ))}
      <Text size="sm" c="dimmed">
        {t('perm.elsewhere')}
      </Text>
      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={() => setDraft(settings)} canEdit={isOwner} />
    </Stack>
  );
}
