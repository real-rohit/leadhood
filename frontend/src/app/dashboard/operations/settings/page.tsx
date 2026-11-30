'use client';

import React, { Suspense } from 'react';
import { Center, Loader, Stack } from '@mantine/core';
import { PageIntro } from '@/components/operations/PageIntro';
import { useTe } from '@/i18n/task-engine';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { TaskEngineSettingsView } from '@/components/task-engine/settings/TaskEngineSettingsView';
import { OpsNamesSettings } from '@/components/operations/OpsNamesSettings';
import { useOpsNavLabels } from '@/components/operations/opsNav';

/** Ops settings: rules, alerts, calendar, questions, permissions… for all of Operations. */
export default function OpsSettingsPage() {
  return (
    <Suspense fallback={<Center h={300}><Loader /></Center>}>
      <OpsSettings />
    </Suspense>
  );
}

function OpsSettings() {
  const { t } = useTe();
  const { hasPermission } = usePermissions();
  const { label } = useOpsNavLabels();
  return (
    <Stack gap="lg">
      <PageIntro title={label('ops-settings', t('nav.opsSettings'))} line={t('ops.intro.settings')} />
      <TaskEngineSettingsView
        only={['rules', 'alerts', 'calendar', 'missing', 'questions', 'permissions', 'history']}
        extra={
          hasPermission(Permission.MANAGE_SETTINGS)
            ? [{ value: 'names', label: t('names.tab'), panel: <OpsNamesSettings /> }]
            : []
        }
      />
    </Stack>
  );
}
