'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Group, NumberInput, Skeleton, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconHistory } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  LEDGER_KEYS,
  LEDGER_RETENTION_MAX,
  LEDGER_RETENTION_MIN,
  LedgerService,
  type LedgerSettings,
  type LedgerSettingsPatch,
} from '@/services/ledger.service';

type Draft = Pick<LedgerSettings, 'enabled' | 'retentionMonths' | 'archiveEnabled'>;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Only the keys that changed, so a save never rewrites what someone else just changed. */
function diff(saved: Draft, draft: Draft): LedgerSettingsPatch {
  const patch: LedgerSettingsPatch = {};
  if (saved.enabled !== draft.enabled) patch.enabled = draft.enabled;
  if (saved.retentionMonths !== draft.retentionMonths) patch.retentionMonths = draft.retentionMonths;
  if (saved.archiveEnabled !== draft.archiveEnabled) patch.archiveEnabled = draft.archiveEnabled;
  return patch;
}

/**
 * Settings → AI memory → Experience log (chat brain v3 P1, organizations.settings.ledger): record the full
 * log on / off, retention months (default 24), nightly archive (off; a dry run for now). Shown whether or
 * not memory v2 is on: the log is the evidence later learning reads.
 */
export function LedgerSettingsCard({ canChange }: { canChange: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: LEDGER_KEYS.settings, queryFn: () => LedgerService.settings(), retry: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (q.data) setDraft({ enabled: q.data.enabled, retentionMonths: q.data.retentionMonths, archiveEnabled: q.data.archiveEnabled });
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: LedgerSettingsPatch) => LedgerService.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(LEDGER_KEYS.settings, next);
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webMemory.ledger.savedBody') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconHistory size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webMemory.ledger.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webMemory.ledger.help')}
        </Text>
      </Box>
    </Group>
  );

  if (q.isLoading || (!q.isError && !draft)) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Skeleton height={20} width="60%" />
          <Skeleton height={36} width={260} />
        </Stack>
      </Card>
    );
  }
  if (q.isError || !q.data || !draft) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webMemory.ledger.loadError')}>
            {errText(q.error)}
          </Alert>
        </Stack>
      </Card>
    );
  }

  const saved: Draft = { enabled: q.data.enabled, retentionMonths: q.data.retentionMonths, archiveEnabled: q.data.archiveEnabled };
  const patch = diff(saved, draft);
  const dirty = Object.keys(patch).length > 0;
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const total = Object.values(q.data.last30Days ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        {head}
        <Switch
          disabled={!canChange}
          checked={draft.enabled}
          onChange={(e) => set({ enabled: e.currentTarget.checked })}
          label={t('webMemory.ledger.enabledLabel')}
          description={t('webMemory.ledger.enabledHelp')}
        />
        <NumberInput
          label={t('webMemory.ledger.retentionLabel')}
          description={t('webMemory.ledger.retentionHelp')}
          min={LEDGER_RETENTION_MIN}
          max={LEDGER_RETENTION_MAX}
          step={6}
          allowDecimal={false}
          disabled={!canChange}
          value={draft.retentionMonths}
          onChange={(v) =>
            set({ retentionMonths: Math.max(LEDGER_RETENTION_MIN, Math.min(LEDGER_RETENTION_MAX, Math.round(Number(v) || LEDGER_RETENTION_MIN))) })
          }
          w={260}
        />
        <Switch
          disabled={!canChange}
          checked={draft.archiveEnabled}
          onChange={(e) => set({ archiveEnabled: e.currentTarget.checked })}
          label={t('webMemory.ledger.archiveLabel')}
          description={t('webMemory.ledger.archiveHelp')}
        />
        <Text size="xs" c="dimmed">
          {total > 0 ? t('webMemory.ledger.last30', { n: total }) : t('webMemory.ledger.empty')}
        </Text>
        {canChange && (
          <Group>
            <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(patch)}>
              {t('app.save')}
            </Button>
            <Button size="sm" variant="subtle" disabled={!dirty || save.isPending} onClick={() => setDraft({ ...saved })}>
              {t('webMemory.settings.reset')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
