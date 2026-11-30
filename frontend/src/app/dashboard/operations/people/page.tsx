'use client';

import React, { Suspense } from 'react';
import { Center, Loader, Stack } from '@mantine/core';
import { PageIntro } from '@/components/operations/PageIntro';
import { useTe } from '@/i18n/task-engine';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import { TaskEngineSettingsView } from '@/components/task-engine/settings/TaskEngineSettingsView';
import { UrlTabs, useOpsNavLabels } from '@/components/operations/opsNav';
import TeamsPage from '../teams/page';
import GroupsOverviewPage from '../groups/page';

/** People: teams and roles, the groups' overview, and group setup. */
export default function PeoplePage() {
  return (
    <Suspense fallback={<Center h={300}><Loader /></Center>}>
      <People />
    </Suspense>
  );
}

function People() {
  const { t } = useTe();
  const { can } = useMyAccess();
  const { label } = useOpsNavLabels();
  const tabs = [
    { value: 'teams', label: t('nav.teams'), panel: <TeamsPage /> },
    { value: 'groups', label: t('nav.groups'), panel: <GroupsOverviewPage /> },
    ...(can('groups')
      ? [{ value: 'group-setup', label: t('nav.tabGroupSetup'), panel: <TaskEngineSettingsView only={['groups']} /> }]
      : []),
  ];
  return (
    <Stack gap="lg">
      <PageIntro title={label('ops-people', t('nav.people'))} line={t('ops.intro.people')} />
      <UrlTabs tabs={tabs} />
    </Stack>
  );
}
