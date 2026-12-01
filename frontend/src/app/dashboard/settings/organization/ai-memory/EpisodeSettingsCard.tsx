'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Divider, Group, Modal, NumberInput, SimpleGrid, Skeleton, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBulb } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { EPISODE_KEYS, EPISODE_LIMITS, EpisodesService, type BuildResult, type EpisodeSettings, type EpisodeSettingsPatch } from '@/services/episodes.service';

type Draft = Omit<EpisodeSettings, 'moduleOn'>;
const KEYS: (keyof Draft)[] = ['builderEnabled', 'builderHour', 'maxEpisodesPerNight', 'quietPrepEnabled', 'quietMinutes', 'prepExpiryHours', 'morningListEnabled', 'morningHour', 'minSample'];
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;

function diff(saved: Draft, draft: Draft): EpisodeSettingsPatch {
  const p: Record<string, unknown> = {};
  for (const k of KEYS) if (saved[k] !== draft[k]) p[k] = draft[k];
  return p as EpisodeSettingsPatch;
}

/**
 * Settings → AI memory → Episodes and background thinking (chat brain v3 P7, organizations.settings.episodes):
 * nightly write-up of finished chats, preparing while the customer is away, the morning list, the minimum
 * sample for "customers like you", plus a dry-run estimate and a limited "write up past chats now".
 */
export function EpisodeSettingsCard({ canChange }: { canChange: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: EPISODE_KEYS.overview, queryFn: EpisodesService.overview, retry: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [days, setDays] = useState(30);
  const [max, setMax] = useState(50);
  const [estimate, setEstimate] = useState<BuildResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (q.data) {
      const { moduleOn: _m, ...rest } = q.data.settings;
      void _m;
      setDraft(rest);
    }
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: EpisodeSettingsPatch) => EpisodesService.updateSettings(patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['episodes'] });
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webEpisodes.settings.savedBody') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const since = () => new Date(Date.now() - days * 86_400_000).toISOString();
  const est = useMutation({
    mutationFn: () => EpisodesService.estimate({ since: since(), maxEpisodes: max }),
    onSuccess: setEstimate,
    onError: (e) => notifications.show({ color: 'danger', title: t('webEpisodes.settings.estimateFailed'), message: errText(e) }),
  });
  const build = useMutation({
    mutationFn: () => EpisodesService.build({ since: since(), maxEpisodes: max }),
    onSuccess: () => {
      setConfirm(false);
      notifications.show({ color: 'success', title: t('webEpisodes.settings.buildStarted'), message: t('webEpisodes.settings.buildStartedBody') });
      setTimeout(() => void qc.invalidateQueries({ queryKey: EPISODE_KEYS.overview }), 5000);
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('webEpisodes.settings.buildFailed'), message: errText(e) }),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconBulb size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webEpisodes.settings.title')}</Text>
        <Text size="sm" c="dimmed">{t('webEpisodes.settings.help')}</Text>
      </Box>
    </Group>
  );

  if (q.isLoading || (!q.isError && !draft)) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Skeleton height={20} width="60%" />
        </Stack>
      </Card>
    );
  }
  if (q.isError || !q.data || !draft) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webEpisodes.settings.loadError')}>{errText(q.error)}</Alert>
        </Stack>
      </Card>
    );
  }

  const { moduleOn, ...savedRest } = q.data.settings;
  const patch = diff(savedRest, draft);
  const dirty = Object.keys(patch).length > 0;
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const locked = !canChange || !moduleOn;
  const num = (k: keyof typeof EPISODE_LIMITS, label: string, help: string) => (
    <NumberInput
      label={label}
      description={help}
      min={EPISODE_LIMITS[k][0]}
      max={EPISODE_LIMITS[k][1]}
      allowDecimal={false}
      disabled={locked}
      value={draft[k] as number}
      onChange={(v) => set({ [k]: Math.max(EPISODE_LIMITS[k][0], Math.min(EPISODE_LIMITS[k][1], Math.round(Number(v) || EPISODE_LIMITS[k][0]))) } as Partial<Draft>)}
    />
  );
  const s30 = q.data.last30Days;
  const total = Object.values(q.data.episodes).reduce((a, b) => a + b, 0);

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        {head}
        {!moduleOn && <Alert color="primary" variant="light">{t('webEpisodes.moduleOff')}</Alert>}

        <Switch disabled={locked} checked={draft.builderEnabled} onChange={(e) => set({ builderEnabled: e.currentTarget.checked })} label={t('webEpisodes.settings.builderLabel')} description={t('webEpisodes.settings.builderHelp')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {num('builderHour', t('webEpisodes.settings.builderHour'), t('webEpisodes.settings.hourHelp'))}
          {num('maxEpisodesPerNight', t('webEpisodes.settings.maxPerNight'), t('webEpisodes.settings.maxPerNightHelp'))}
        </SimpleGrid>
        <Switch disabled={locked} checked={draft.quietPrepEnabled} onChange={(e) => set({ quietPrepEnabled: e.currentTarget.checked })} label={t('webEpisodes.settings.quietLabel')} description={t('webEpisodes.settings.quietHelp')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {num('quietMinutes', t('webEpisodes.settings.quietMinutes'), t('webEpisodes.settings.quietMinutesHelp'))}
          {num('prepExpiryHours', t('webEpisodes.settings.expiryHours'), t('webEpisodes.settings.expiryHoursHelp'))}
        </SimpleGrid>
        <Switch disabled={locked} checked={draft.morningListEnabled} onChange={(e) => set({ morningListEnabled: e.currentTarget.checked })} label={t('webEpisodes.settings.morningLabel')} description={t('webEpisodes.settings.morningHelp')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {num('morningHour', t('webEpisodes.settings.morningHour'), t('webEpisodes.settings.hourHelp'))}
          {num('minSample', t('webEpisodes.settings.minSample'), t('webEpisodes.settings.minSampleHelp'))}
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          {total
            ? t('webEpisodes.settings.stats', { n: total, built: s30.episodesBuilt, cost: usd(s30.episodeCostUsd), preps: s30.quietPreps, prepCost: usd(s30.quietPrepCostUsd) })
            : t('webEpisodes.settings.noEpisodes')}
        </Text>
        {canChange && moduleOn && (
          <Group>
            <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(patch)}>{t('app.save')}</Button>
            <Button size="sm" variant="subtle" disabled={!dirty || save.isPending} onClick={() => setDraft({ ...savedRest })}>{t('webMemory.settings.reset')}</Button>
          </Group>
        )}

        {canChange && moduleOn && (
          <>
            <Divider />
            <Text fw={600} size="sm">{t('webEpisodes.settings.pastTitle')}</Text>
            <Text size="xs" c="dimmed">{t('webEpisodes.settings.pastHelp')}</Text>
            <Group align="flex-end" wrap="wrap">
              <NumberInput w={160} label={t('webEpisodes.settings.daysBack')} min={1} max={365} allowDecimal={false} value={days} onChange={(v) => { setDays(Math.max(1, Math.min(365, Math.round(Number(v) || 30)))); setEstimate(null); }} />
              <NumberInput w={160} label={t('webEpisodes.settings.maxEpisodes')} min={1} max={500} allowDecimal={false} value={max} onChange={(v) => { setMax(Math.max(1, Math.min(500, Math.round(Number(v) || 50)))); setEstimate(null); }} />
              <Button variant="light" loading={est.isPending} onClick={() => est.mutate()}>{t('webEpisodes.settings.estimate')}</Button>
              <Button disabled={!estimate?.estimate?.stretches} onClick={() => setConfirm(true)}>{t('webEpisodes.settings.build')}</Button>
            </Group>
            {estimate?.estimate && (
              <Text size="xs">{t('webEpisodes.settings.estimateResult', { n: estimate.estimate.stretches, cost: usd(estimate.estimate.costUsd) })}</Text>
            )}
            {q.data.lastManualRun && (
              <Text size="xs" c="dimmed">
                {q.data.lastManualRun.finishedAt
                  ? q.data.lastManualRun.error
                    ? t('webEpisodes.settings.lastRunError')
                    : t('webEpisodes.settings.lastRun', { n: q.data.lastManualRun.result?.built ?? 0, cost: usd(q.data.lastManualRun.result?.costUsd ?? 0) })
                  : t('webEpisodes.settings.running')}
              </Text>
            )}
          </>
        )}
      </Stack>
      <Modal opened={confirm} onClose={() => setConfirm(false)} title={t('webEpisodes.settings.confirmTitle')} size="md">
        <Stack gap="sm">
          <Text size="sm">{t('webEpisodes.settings.confirmBody', { n: estimate?.estimate?.stretches ?? 0, cost: usd(estimate?.estimate?.costUsd ?? 0) })}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="xs" onClick={() => setConfirm(false)}>{t('webEpisodes.cancel')}</Button>
            <Button size="xs" loading={build.isPending} onClick={() => build.mutate()}>{t('webEpisodes.settings.build')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
