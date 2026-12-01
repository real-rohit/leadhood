'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Divider, Group, NumberInput, SimpleGrid, Skeleton, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMessageCircleCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  FOLLOWUPS_V3_KEYS,
  FOLLOWUPS_V3_LIMITS,
  FollowupsV3Service,
  type FollowupsV3Settings,
  type FollowupsV3SettingsPatch,
} from '@/services/followups-v3.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
type BoolKey = Exclude<keyof FollowupsV3Settings, 'winBackDailyCap' | 'winBackMinPriceDropPercent' | 'winBackCooldownDays'>;
type NumKey = keyof typeof FOLLOWUPS_V3_LIMITS;

function diff(saved: FollowupsV3Settings, draft: FollowupsV3Settings): FollowupsV3SettingsPatch {
  const p: Record<string, unknown> = {};
  for (const k of Object.keys(draft) as (keyof FollowupsV3Settings)[]) if (saved[k] !== draft[k]) p[k] = draft[k];
  return p as FollowupsV3SettingsPatch;
}

/**
 * AI Orchestration → Follow-ups: follow-ups, hand-overs and win-backs written from what is known about each
 * customer (chat brain v3 P14, organizations.settings.followupsV3). Off by default.
 */
export function FollowupsV3Card({ canChange: canChangeProp }: { canChange?: boolean }) {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const canChange = canChangeProp ?? (!!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? ''));
  const qc = useQueryClient();
  const q = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.settings, queryFn: FollowupsV3Service.getSettings, retry: false });
  const stats = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.stats, queryFn: FollowupsV3Service.stats, retry: false });
  const [draft, setDraft] = useState<FollowupsV3Settings | null>(null);
  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);

  const save = useMutation({
    mutationFn: (patch: FollowupsV3SettingsPatch) => FollowupsV3Service.updateSettings(patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['followups-v3'] });
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webFollowupsV3.card.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  const head = (
    <Group gap="xs" wrap="nowrap" align="flex-start">
      <IconMessageCircleCheck size={18} style={{ marginTop: 2, flexShrink: 0 }} />
      <Box>
        <Text fw={700}>{t('webFollowupsV3.card.title')}</Text>
        <Text size="sm" c="dimmed">{t('webFollowupsV3.card.help')}</Text>
      </Box>
    </Group>
  );

  if (q.isLoading || (!q.isError && !draft)) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Skeleton height={20} width="60%" />
          <Skeleton height={20} width="40%" />
        </Stack>
      </Card>
    );
  }
  if (q.isError || !q.data || !draft) {
    return (
      <Card withBorder radius="md" padding="lg">
        <Stack gap="sm">
          {head}
          <Alert color="danger" variant="light" title={t('webFollowupsV3.card.loadError')}>{errText(q.error)}</Alert>
        </Stack>
      </Card>
    );
  }

  const patch = diff(q.data, draft);
  const dirty = Object.keys(patch).length > 0;
  const set = (p: Partial<FollowupsV3Settings>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const locked = !canChange;
  const sw = (k: BoolKey, label: string, help: string, disabled = false) => (
    <Switch
      disabled={locked || disabled}
      checked={draft[k]}
      onChange={(e) => set({ [k]: e.currentTarget.checked } as Partial<FollowupsV3Settings>)}
      label={label}
      description={help}
    />
  );
  const num = (k: NumKey, label: string, help: string) => (
    <NumberInput
      label={label}
      description={help}
      min={FOLLOWUPS_V3_LIMITS[k][0]}
      max={FOLLOWUPS_V3_LIMITS[k][1]}
      allowDecimal={false}
      disabled={locked || !draft.enabled || !draft.winBack}
      value={draft[k]}
      onChange={(v) =>
        set({ [k]: Math.max(FOLLOWUPS_V3_LIMITS[k][0], Math.min(FOLLOWUPS_V3_LIMITS[k][1], Math.round(Number(v) || FOLLOWUPS_V3_LIMITS[k][0]))) } as Partial<FollowupsV3Settings>)
      }
    />
  );
  const off = !draft.enabled;
  const s30 = stats.data?.last30Days || {};
  const cost = Object.values(s30).reduce((a, b) => a + (b.costUsd || 0), 0);

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        {head}
        {!canChange && <Alert color="primary" variant="light">{t('webFollowupsV3.card.readOnly')}</Alert>}
        {sw('enabled', t('webFollowupsV3.card.enabled'), t('webFollowupsV3.card.enabledHelp'))}

        <Divider label={t('webFollowupsV3.card.sectionFollowups')} labelPosition="left" />
        {sw('contextDrafts', t('webFollowupsV3.card.contextDrafts'), t('webFollowupsV3.card.contextDraftsHelp'), off)}
        {sw('truthfulTemplates', t('webFollowupsV3.card.truthfulTemplates'), t('webFollowupsV3.card.truthfulTemplatesHelp'), off)}
        {sw('bestTime', t('webFollowupsV3.card.bestTime'), t('webFollowupsV3.card.bestTimeHelp'), off)}
        {sw('promisedTimes', t('webFollowupsV3.card.promisedTimes'), t('webFollowupsV3.card.promisedTimesHelp'), off)}

        <Divider label={t('webFollowupsV3.card.sectionHandover')} labelPosition="left" />
        {sw('handoverContext', t('webFollowupsV3.card.handoverContext'), t('webFollowupsV3.card.handoverContextHelp'), off)}
        {sw('holdingLine', t('webFollowupsV3.card.holdingLine'), t('webFollowupsV3.card.holdingLineHelp'), off)}
        {sw('hotLeadAlert', t('webFollowupsV3.card.hotLeadAlert'), t('webFollowupsV3.card.hotLeadAlertHelp'), off)}

        <Divider label={t('webFollowupsV3.card.sectionLost')} labelPosition="left" />
        {sw('lostReasons', t('webFollowupsV3.card.lostReasons'), t('webFollowupsV3.card.lostReasonsHelp'), off)}
        {sw('winBack', t('webFollowupsV3.card.winBack'), t('webFollowupsV3.card.winBackHelp'), off)}
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          {num('winBackDailyCap', t('webFollowupsV3.card.dailyCap'), t('webFollowupsV3.card.dailyCapHelp'))}
          {num('winBackMinPriceDropPercent', t('webFollowupsV3.card.minDrop'), t('webFollowupsV3.card.minDropHelp'))}
          {num('winBackCooldownDays', t('webFollowupsV3.card.cooldown'), t('webFollowupsV3.card.cooldownHelp'))}
        </SimpleGrid>

        {stats.data && (
          <Text size="xs" c="dimmed">
            {t('webFollowupsV3.card.stats', {
              drafts: s30.draft?.count ?? 0,
              failed: s30.draft?.failedChecks ?? 0,
              handovers: s30.handover?.count ?? 0,
              alerts: s30.hot_alert?.count ?? 0,
              lost: s30.lost_reason?.count ?? 0,
              cost: usd(cost),
            })}
          </Text>
        )}
        <Group justify="space-between" wrap="wrap">
          <Button component={Link} href="/dashboard/followups/win-back" variant="light" size="sm">
            {t('webFollowupsV3.card.openWinback')}
          </Button>
          {canChange && (
            <Group gap="xs">
              <Button size="sm" variant="subtle" disabled={!dirty || save.isPending} onClick={() => setDraft({ ...q.data })}>
                {t('webFollowupsV3.card.reset')}
              </Button>
              <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(patch)}>
                {t('app.save')}
              </Button>
            </Group>
          )}
        </Group>
      </Stack>
    </Card>
  );
}
