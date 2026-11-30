'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Card, Group, Select, SegmentedControl, Skeleton, Slider, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrain } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import {
  BRAIN_V3_KEYS,
  BRAIN_V3_MODELS,
  BrainV3Service,
  type BrainV3Effort,
  type BrainV3Mode,
  type BrainV3Settings,
  type BrainV3SettingsPatch,
} from '@/services/brain-v3.service';
import { OldAiFallbackSwitch, RateRequestsSection } from './RateRequestsSection';

type Draft = Pick<BrainV3Settings, 'mode' | 'rolloutPercent' | 'model' | 'effort'>;

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const STATUS: Record<string, AppKey> = {
  drafted: 'webBrainV3.status.drafted',
  sent: 'webBrainV3.status.sent',
  handover: 'webBrainV3.status.handover',
  blocked: 'webBrainV3.status.blocked',
  error: 'webBrainV3.status.error',
  aborted: 'webBrainV3.status.aborted',
};

/** Only the keys that changed, so a save never rewrites what someone else just changed. */
function diff(saved: Draft, draft: Draft): BrainV3SettingsPatch {
  const patch: BrainV3SettingsPatch = {};
  (['mode', 'rolloutPercent', 'model', 'effort'] as const).forEach((k) => {
    if (saved[k] !== draft[k]) (patch as Record<string, unknown>)[k] = draft[k];
  });
  return patch;
}

/**
 * Settings → AI → Models → Chat brain v3 (P4, organizations.settings.chatBrainV3): mode off / shadow /
 * live, share of chats, model and thinking effort, with what v3 did in the last 7 days. Owner / admin
 * change it; everyone else sees it read-only.
 */
export function ChatBrainV3Card({ canChange }: { canChange: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: BRAIN_V3_KEYS.settings, queryFn: () => BrainV3Service.settings(), retry: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (q.data) setDraft({ mode: q.data.mode, rolloutPercent: q.data.rolloutPercent, model: q.data.model, effort: q.data.effort });
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: BrainV3SettingsPatch) => BrainV3Service.updateSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(BRAIN_V3_KEYS.settings, next);
      notifications.show({ color: 'success', message: t('webBrainV3.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webBrainV3.saveFailed'), message: errText(e) }),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconBrain size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webBrainV3.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webBrainV3.help')}
        </Text>
      </Box>
    </Group>
  );

  if (q.isLoading || (!q.isError && !draft)) {
    return (
      <Card withBorder radius="md" padding="lg" mt="lg">
        <Stack gap="sm">
          {head}
          <Skeleton height={32} width={280} />
          <Skeleton height={20} width="60%" />
        </Stack>
      </Card>
    );
  }
  if (q.isError || !q.data || !draft) {
    return (
      <Card withBorder radius="md" padding="lg" mt="lg">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webBrainV3.loadFailed')}>
            {errText(q.error)}
          </Alert>
        </Stack>
      </Card>
    );
  }

  const data = q.data;
  const saved: Draft = { mode: data.mode, rolloutPercent: data.rolloutPercent, model: data.model, effort: data.effort };
  const patch = diff(saved, draft);
  const dirty = Object.keys(patch).length > 0;
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const locked = !canChange || !data.moduleOn;
  const onSave = () => {
    const goingLive = draft.mode === 'live' && (saved.mode !== 'live' || draft.rolloutPercent > saved.rolloutPercent);
    if (goingLive && typeof window !== 'undefined' && !window.confirm(t('webBrainV3.liveConfirm'))) return;
    save.mutate(patch);
  };

  return (
    <Card withBorder radius="md" padding="lg" mt="lg">
      <Stack gap="md">
        {head}
        {!data.moduleOn ? (
          <Alert color="primary" variant="light">{t('webBrainV3.moduleOff')}</Alert>
        ) : !data.config.seeded ? (
          <Alert color="warning" variant="light">{t('webBrainV3.notSeeded')}</Alert>
        ) : null}
        {!canChange ? <Text size="xs" c="dimmed">{t('webBrainV3.ownerOnly')}</Text> : null}

        <Stack gap={4}>
          <Text size="sm" fw={600}>{t('webBrainV3.mode')}</Text>
          <SegmentedControl
            disabled={locked}
            value={draft.mode}
            onChange={(v) => set({ mode: v as BrainV3Mode })}
            data={[
              { value: 'off', label: t('webBrainV3.modeOff') },
              { value: 'shadow', label: t('webBrainV3.modeShadow') },
              { value: 'live', label: t('webBrainV3.modeLive') },
            ]}
            style={{ alignSelf: 'flex-start' }}
          />
        </Stack>

        <Stack gap={4}>
          <Group justify="space-between">
            <Text size="sm" fw={600}>{t('webBrainV3.rollout')}</Text>
            <Text size="sm" fw={600}>{draft.rolloutPercent}%</Text>
          </Group>
          <Slider
            disabled={locked || draft.mode === 'off'}
            min={0}
            max={100}
            step={5}
            value={draft.rolloutPercent}
            onChange={(v) => set({ rolloutPercent: v })}
            marks={[{ value: 10 }, { value: 50 }, { value: 100 }]}
            label={(v) => `${v}%`}
          />
          <Text size="xs" c="dimmed">{t('webBrainV3.rolloutHelp')}</Text>
        </Stack>

        <Group grow align="flex-start" wrap="wrap">
          <Select
            label={t('webBrainV3.model')}
            disabled={locked}
            value={draft.model}
            onChange={(v) => v && set({ model: v })}
            data={BRAIN_V3_MODELS.map((m) => ({ value: m, label: m }))}
            allowDeselect={false}
            miw={200}
          />
          <Select
            label={t('webBrainV3.effort')}
            disabled={locked}
            value={draft.effort}
            onChange={(v) => v && set({ effort: v as BrainV3Effort })}
            data={[
              { value: 'low', label: t('webBrainV3.effortLow') },
              { value: 'medium', label: t('webBrainV3.effortMedium') },
              { value: 'high', label: t('webBrainV3.effortHigh') },
            ]}
            allowDeselect={false}
            miw={160}
          />
        </Group>

        <Group gap="lg" wrap="wrap">
          <Text size="xs" c="dimmed">
            {t('webBrainV3.version')}: {data.config.versionId}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webBrainV3.handbook')}: {data.config.handbookTopics}
          </Text>
        </Group>

        <OldAiFallbackSwitch on={data.oldAiFallback !== false} locked={locked} />

        <RateRequestsSection rates={data.rates} locked={locked} />

        <Stack gap={4}>
          <Text size="sm" fw={600}>{t('webBrainV3.last7')}</Text>
          {data.last7Days.turns === 0 ? (
            <Text size="sm" c="dimmed">{t('webBrainV3.noTurns')}</Text>
          ) : (
            <>
              <Group gap="xs" wrap="wrap">
                <Badge variant="light" color="gray">
                  {t('webBrainV3.turns')}: {data.last7Days.turns}
                </Badge>
                {Object.entries(data.last7Days.byStatus).map(([s, n]) => (
                  <Badge key={s} variant="light" color={s === 'error' || s === 'blocked' ? 'danger' : 'gray'}>
                    {STATUS[s] ? t(STATUS[s]) : s}: {n}
                  </Badge>
                ))}
              </Group>
              <Group gap="lg" wrap="wrap">
                {data.last7Days.avgCostUsd !== null ? (
                  <Text size="xs" c="dimmed">
                    {t('webBrainV3.avgCost')}: ${data.last7Days.avgCostUsd.toFixed(4)}
                  </Text>
                ) : null}
                {data.last7Days.avgLatencyMs !== null ? (
                  <Text size="xs" c="dimmed">
                    {t('webBrainV3.avgTime')}: {(data.last7Days.avgLatencyMs / 1000).toFixed(1)} s
                  </Text>
                ) : null}
              </Group>
            </>
          )}
        </Stack>

        <Group justify="flex-end">
          <Button disabled={!dirty || locked} loading={save.isPending} onClick={onSave}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
