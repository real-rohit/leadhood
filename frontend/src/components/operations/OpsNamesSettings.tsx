'use client';

import React, { useEffect, useState } from 'react';
import { Button, Group, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useTe } from '@/i18n/task-engine';
import { useT } from '@/i18n/app';
import { OPS_NAV_IDS, useOpsNavLabels, type OpsNavId } from './opsNav';

/** The default name of each Operations menu entry (what an empty box falls back to). */
export function useOpsNavDefaults(): Record<OpsNavId, string> {
  const { t: te } = useTe();
  const { t } = useT();
  return {
    section: t('webWork.shell.navOperations'),
    'sec-work': te('nav.secWork'),
    'sec-watch': te('nav.secWatch'),
    'sec-setup': te('nav.secSetup'),
    'ops-planning': te('plan.navTitle'),
    'ops-kaam-do': te('nav.kaamDo'),
    'ops-follow-up': te('nav.followUp'),
    'ops-forms': t('webWork.shell.nav.forms'),
    'ops-ek-nazar': te('nav.ekNazar'),
    'ops-stock': t('webWork.forms.tabStock'),
    'ops-records': t('webRecords.nav'),
    'ops-workflows': te('nav.workflows'),
    'ops-masters': t('webMasters.nav'),
    'ops-buttons': te('nav.buttons'),
    'ops-people': te('nav.people'),
    'ops-settings': te('nav.opsSettings'),
  };
}

/** Ops settings → Names: the owner renames the Operations menu for the whole team. */
export function OpsNamesSettings() {
  const { t: te } = useTe();
  const queryClient = useQueryClient();
  const defaults = useOpsNavDefaults();
  const { saved } = useOpsNavLabels();
  const [draft, setDraft] = useState<Partial<Record<OpsNavId, string>>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(saved), [JSON.stringify(saved)]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true);
    try {
      const clean: Partial<Record<OpsNavId, string>> = {};
      for (const id of OPS_NAV_IDS) {
        const v = draft[id]?.trim();
        if (v) clean[id] = v;
      }
      await api.patch('/organizations/settings', { opsNavLabels: clean });
      await queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      notifications.show({ color: 'success', message: te('names.saved') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: te('common.failed'), message: err?.message || te('common.tryAgain') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md" maw={720}>
      <Text c="dimmed" size="sm">{te('names.hint')}</Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        {OPS_NAV_IDS.map((id) => (
          <TextInput
            key={id}
            label={defaults[id]}
            placeholder={defaults[id]}
            maxLength={40}
            value={draft[id] ?? ''}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setDraft((d) => ({ ...d, [id]: v }));
            }}
          />
        ))}
      </SimpleGrid>
      <Group>
        <Button onClick={save} loading={busy}>{te('common.save')}</Button>
      </Group>
    </Stack>
  );
}
