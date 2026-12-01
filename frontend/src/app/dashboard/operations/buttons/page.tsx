'use client';

import React, { Suspense } from 'react';
import { Center, Loader, Stack } from '@mantine/core';
import { PageIntro } from '@/components/operations/PageIntro';
import { useTe } from '@/i18n/task-engine';
import { useOpsNavLabels } from '@/components/operations/opsNav';
import { ActionButtonsList } from '@/components/action-buttons/ActionButtonsSetup';

/** Buttons: the owner's buttons on any screen, doing any of the owner-set actions. */
export default function ButtonsPage() {
  return (
    <Suspense fallback={<Center h={300}><Loader /></Center>}>
      <Buttons />
    </Suspense>
  );
}

function Buttons() {
  const { t } = useTe();
  const { label } = useOpsNavLabels();
  return (
    <Stack gap="lg">
      <PageIntro title={label('ops-buttons', t('nav.buttons'))} line={t('ab.intro')} />
      <ActionButtonsList />
    </Stack>
  );
}
