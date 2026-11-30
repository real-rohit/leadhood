'use client';

import React, { Suspense } from 'react';
import { Center, Loader, Stack } from '@mantine/core';
import { PageIntro } from '@/components/operations/PageIntro';
import { useQuery } from '@tanstack/react-query';
import { useTe } from '@/i18n/task-engine';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { TaskEngineService } from '@/services/task-engine.service';
import { TaskEngineSettingsView } from '@/components/task-engine/settings/TaskEngineSettingsView';
import { UrlTabs, useOpsNavLabels } from '@/components/operations/opsNav';
import ChecklistMasterPage from '../checklists/page';
import OperationsFormsPage from '../forms/page';

/** Workflows: how work runs — FMS chains (+ go-live), checklists and forms, one place. */
export default function WorkflowsPage() {
  return (
    <Suspense fallback={<Center h={300}><Loader /></Center>}>
      <Workflows />
    </Suspense>
  );
}

function Workflows() {
  const { t } = useTe();
  const { t: ta } = useT();
  const { isAgent } = usePermissions();
  const { label } = useOpsNavLabels();
  const { data: status } = useQuery({
    queryKey: ['task-engine-status'],
    queryFn: () => TaskEngineService.status(),
  });
  const tabs = [
    { value: 'fms', label: t('nav.tabFms'), panel: <TaskEngineSettingsView only={['chain', 'golive', 'live']} /> },
    ...(!isAgent && status?.active
      ? [{ value: 'checklists', label: t('nav.checklists'), panel: <ChecklistMasterPage /> }]
      : []),
    { value: 'forms', label: ta('webWork.shell.nav.forms'), panel: <OperationsFormsPage /> },
  ];
  return (
    <Stack gap="lg">
      <PageIntro title={label('ops-workflows', t('nav.workflows'))} line={t('ops.intro.workflows')} />
      <UrlTabs tabs={tabs} />
    </Stack>
  );
}
