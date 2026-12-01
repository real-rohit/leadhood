'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Group, Modal, NumberInput, SegmentedControl, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDatabaseImport, IconLock } from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';
import {
  MEMORY_KEYS,
  MEMORY_MODES,
  MEMORY_SURFACES,
  MemoryService,
  type MemoryMode,
  type MemorySettingsPatch,
  type MemoryState,
  type MemorySurface,
} from '@/services/memory.service';
import { LedgerSettingsCard } from './LedgerSettingsCard';
import { EpisodeSettingsCard } from './EpisodeSettingsCard';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Draft = Omit<MemoryState, 'enabled'>;

/** Only the keys that changed, so a save never rewrites what someone else just changed. */
function diff(saved: Draft, draft: Draft): MemorySettingsPatch {
  const patch: MemorySettingsPatch = {};
  if (saved.mode !== draft.mode) patch.mode = draft.mode;
  if (saved.retentionDays !== draft.retentionDays) patch.retentionDays = draft.retentionDays;
  if (saved.reflect !== draft.reflect) patch.reflect = draft.reflect;
  if (saved.customerFile !== draft.customerFile) patch.customerFile = draft.customerFile;
  const surfaces: Partial<Record<MemorySurface, boolean>> = {};
  for (const k of MEMORY_SURFACES) if (saved.surfaces[k] !== draft.surfaces[k]) surfaces[k] = draft.surfaces[k];
  if (Object.keys(surfaces).length) patch.surfaces = surfaces;
  return patch;
}

/**
 * Settings → AI memory (agent memory v2, organizations.settings.memory): mode, per-surface
 * switches, retention, nightly reflect, and "copy old memory now" (backfill). Owner / admin change
 * them; the agentMemoryV2 module itself is switched by Super Admin.
 */
export default function AiMemorySettingsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const canChange = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');

  const q = useQuery({ queryKey: MEMORY_KEYS.settings, queryFn: () => MemoryService.settings(), retry: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (q.data) setDraft({ mode: q.data.mode, surfaces: { ...q.data.surfaces }, retentionDays: q.data.retentionDays, reflect: q.data.reflect, customerFile: !!q.data.customerFile });
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: MemorySettingsPatch) => MemoryService.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(MEMORY_KEYS.settings, next);
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webMemory.settings.savedBody') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const [backfillOpen, setBackfillOpen] = useState(false);
  const backfill = useMutation({
    mutationFn: () => MemoryService.backfill(),
    onSuccess: (r) => {
      setBackfillOpen(false);
      notifications.show({
        color: 'success',
        title: t('webMemory.settings.backfillDone'),
        message: t('webMemory.settings.backfillResult', { assistant: r.assistant ?? 0, employees: r.employees ?? 0, skipped: r.skipped ?? 0 }),
      });
      void qc.invalidateQueries({ queryKey: ['memory', 'facts'] });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const header = (
    <Box>
      <Title order={3}>{t('webMemory.settings.title')}</Title>
      <Text size="sm" c="dimmed">
        {t('webMemory.settings.subtitle')}
      </Text>
    </Box>
  );

  if (q.isLoading)
    return (
      <Stack maw={820}>
        {header}
        <LedgerSettingsCard canChange={canChange} />
        <EpisodeSettingsCard canChange={canChange} />
      </Stack>
    );
  if (q.isError || !q.data?.enabled || !draft) {
    return (
      <Stack maw={820}>
        {header}
        <Alert color="neutral" variant="light" title={t('webMemory.settings.offTitle')}>
          {t('webMemory.settings.offBody')}
        </Alert>
        <LedgerSettingsCard canChange={canChange} />
        <EpisodeSettingsCard canChange={canChange} />
      </Stack>
    );
  }

  const saved: Draft = { mode: q.data.mode, surfaces: q.data.surfaces, retentionDays: q.data.retentionDays, reflect: q.data.reflect, customerFile: !!q.data.customerFile };
  const patch = diff(saved, draft);
  const dirty = Object.keys(patch).length > 0;
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  return (
    <Stack gap="lg" maw={820}>
      {header}
      {!canChange && (
        <Alert color="warning" icon={<IconLock size={16} />}>
          {t('webMemory.settings.ownerOnly')}
        </Alert>
      )}

      <Card withBorder radius="md" padding="lg">
        <Stack gap="xs">
          <Text fw={700}>{t('webMemory.settings.modeTitle')}</Text>
          <SegmentedControl
            value={draft.mode}
            disabled={!canChange}
            onChange={(v) => set({ mode: v as MemoryMode })}
            data={MEMORY_MODES.map((m) => ({ value: m, label: t(`webMemory.settings.mode.${m}` as AppKey) }))}
            aria-label={t('webMemory.settings.modeTitle')}
            w="fit-content"
          />
          <Text size="sm" c="dimmed">
            {t(`webMemory.settings.modeHelp.${draft.mode}` as AppKey)}
          </Text>
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          <Box>
            <Text fw={700}>{t('webMemory.settings.surfacesTitle')}</Text>
            <Text size="sm" c="dimmed">
              {t('webMemory.settings.surfacesHelp')}
            </Text>
          </Box>
          {MEMORY_SURFACES.map((k) => (
            <Switch
              key={k}
              disabled={!canChange || draft.mode === 'off'}
              checked={draft.surfaces[k]}
              onChange={(e) => set({ surfaces: { ...draft.surfaces, [k]: e.currentTarget.checked } })}
              label={t(`webMemory.settings.surface.${k}` as AppKey)}
              description={t(`webMemory.settings.surfaceHelp.${k}` as AppKey)}
            />
          ))}
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          <NumberInput
            label={t('webMemory.settings.retentionLabel')}
            description={t('webMemory.settings.retentionHelp')}
            min={0}
            max={3650}
            step={30}
            allowDecimal={false}
            disabled={!canChange}
            value={draft.retentionDays}
            onChange={(v) => set({ retentionDays: Math.max(0, Math.min(3650, Math.round(Number(v) || 0))) })}
            w={260}
          />
          <Switch
            disabled={!canChange}
            checked={draft.reflect}
            onChange={(e) => set({ reflect: e.currentTarget.checked })}
            label={t('webMemory.settings.reflectLabel')}
            description={t('webMemory.settings.reflectHelp')}
          />
          <Switch
            disabled={!canChange}
            checked={draft.customerFile}
            onChange={(e) => set({ customerFile: e.currentTarget.checked })}
            label={t('webMemory.settings.customerFileLabel')}
            description={t('webMemory.settings.customerFileHelp')}
          />
        </Stack>
      </Card>

      {canChange && (
        <Group>
          <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(patch)}>
            {t('app.save')}
          </Button>
          <Button variant="subtle" disabled={!dirty || save.isPending} onClick={() => setDraft({ ...saved, surfaces: { ...saved.surfaces } })}>
            {t('webMemory.settings.reset')}
          </Button>
        </Group>
      )}

      <Card withBorder radius="md" padding="lg">
        <Stack gap="xs">
          <Text fw={700}>{t('webMemory.settings.backfillTitle')}</Text>
          <Text size="sm" c="dimmed">
            {t('webMemory.settings.backfillHelp')}
          </Text>
          <Button w="fit-content" variant="light" leftSection={<IconDatabaseImport size={16} />} disabled={!canChange} onClick={() => setBackfillOpen(true)}>
            {t('webMemory.settings.backfillButton')}
          </Button>
        </Stack>
      </Card>

      <LedgerSettingsCard canChange={canChange} />
      <EpisodeSettingsCard canChange={canChange} />

      <Modal opened={backfillOpen} onClose={() => setBackfillOpen(false)} title={t('webMemory.settings.backfillConfirmTitle')} size="md">
        <Stack gap="sm">
          <Text size="sm">{t('webMemory.settings.backfillConfirmBody')}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="xs" onClick={() => setBackfillOpen(false)}>
              {t('webMemory.common.cancel')}
            </Button>
            <Button size="xs" loading={backfill.isPending} onClick={() => backfill.mutate()}>
              {t('webMemory.settings.backfillConfirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
