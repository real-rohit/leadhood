'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Center, Group, List, Loader, Paper, Progress, SimpleGrid, Stack, Table, Text, ThemeIcon, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCheck, IconInfoCircle, IconRefresh, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

export type GoalStage = 'qualified' | 'visit' | 'purchase';
type CheckKey = 'dataset' | 'flowing' | 'formLeads' | 'stageEvents' | 'stageSent' | 'share' | 'instant';
export type StageReadiness = {
  stage: GoalStage;
  eventName: string;
  ready: boolean;
  checks: { key: CheckKey; ok: boolean; level: 'block' | 'warn'; text: string }[];
  reasons: string[];
  stat: {
    cohortLeads: number;
    reachedIn28Days: number;
    share: number | null;
    medianDays: number | null;
    eventsLast28Days: number;
    sentLast28Days: number;
    reachedWithinHour?: number;
  } | null;
};
export type GoalReadinessView = {
  connected: boolean;
  recommendedStage: GoalStage | null;
  stages: StageReadiness[];
  signals: { capiEnabled: boolean; datasetLinked: boolean; formLeadsLast28Days: number; leadAdsSentLast7Days: number; lastLeadAdsError: string | null };
  rules: { minFormLeads: number; minShare: number; maxShare: number; minStageEvents: number };
  docs: Record<string, string>;
};

type Verdict = 'move' | 'not_ready' | 'keep' | 'already' | 'not_available';
type MigrationRow = {
  adsetId: string;
  adsetName: string;
  campaignName: string;
  adType: 'instant_form' | 'whatsapp' | 'messenger' | 'instagram_dm' | 'other';
  currentGoal: string | null;
  suggestedGoal: string | null;
  verdict: Verdict;
};
type Proposal = {
  id: string;
  objectId: string;
  objectName: string | null;
  proposed: { stage?: GoalStage; from?: string | null };
  metrics: { share?: number | null };
  status: 'open' | 'applied' | 'dismissed' | 'expired';
  canApply: boolean;
  error: string | null;
};
type MigrationView = { connected: boolean; recommendedStage: GoalStage | null; rows: MigrationRow[]; proposals: Proposal[] };

const STAGES: GoalStage[] = ['qualified', 'visit', 'purchase'];
const KNOWN_GOALS = ['LEAD_GENERATION', 'QUALITY_LEAD', 'CONVERSATIONS', 'LINK_CLICKS', 'OFFSITE_CONVERSIONS'] as const;
type KnownGoal = (typeof KNOWN_GOALS)[number];
const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 1000) / 10}%`);
const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
const VERDICT_COLOR: Record<Verdict, string> = { move: 'success', not_ready: 'warning', keep: 'neutral', already: 'info', not_available: 'neutral' };

/** One readiness check in plain words, built here from its key and the numbers (so it translates). */
function useCheckText() {
  const { t } = useT();
  return (c: StageReadiness['checks'][number], r: StageReadiness, view: GoalReadinessView) => {
    const s = r.stat;
    const stage = t(`webMetaGoals.stage.${r.stage}`);
    switch (c.key) {
      case 'dataset':
        return t(c.ok ? 'webMetaGoals.check.datasetOk' : 'webMetaGoals.check.datasetNo');
      case 'flowing':
        return c.ok ? t('webMetaGoals.check.flowingOk', { n: view.signals.leadAdsSentLast7Days }) : t('webMetaGoals.check.flowingNo');
      case 'formLeads':
        return t(c.ok ? 'webMetaGoals.check.leadsOk' : 'webMetaGoals.check.leadsNo', { n: view.signals.formLeadsLast28Days, min: view.rules.minFormLeads });
      case 'stageEvents':
        return t(c.ok ? 'webMetaGoals.check.eventsOk' : 'webMetaGoals.check.eventsNo', { n: s?.eventsLast28Days ?? 0, min: view.rules.minStageEvents, stage });
      case 'stageSent':
        return c.ok ? t('webMetaGoals.check.sentOk', { n: s?.sentLast28Days ?? 0, stage }) : t('webMetaGoals.check.sentNo', { stage });
      case 'share':
        if (s?.share == null) return t('webMetaGoals.check.shareUnknown');
        if (c.ok) return t('webMetaGoals.check.shareOk', { share: pct(s.share), stage });
        return t(s.share < view.rules.minShare ? 'webMetaGoals.check.shareLow' : 'webMetaGoals.check.shareHigh', { share: pct(s.share), stage });
      case 'instant':
        return c.ok
          ? t('webMetaGoals.check.instantOk', { stage })
          : t('webMetaGoals.check.instantNo', { n: s?.reachedWithinHour ?? 0, total: s?.reachedIn28Days ?? 0, stage });
    }
  };
}

/**
 * Stage picker + readiness for Meta's Conversion leads goal (instant-form ads). Each stage shows the
 * share of ad form leads that reach it within 28 days and the median days; the deepest stage inside
 * Meta's 1% to 40% is marked recommended. Below, the chosen stage's checks with plain reasons.
 */
export function GoalReadinessPanel({
  view,
  value,
  onChange,
  disabled,
}: {
  view: GoalReadinessView;
  value: GoalStage;
  onChange?: (s: GoalStage) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const checkText = useCheckText();
  const chosen = view.stages.find((s) => s.stage === value) ?? view.stages[0];
  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>{t('webMetaGoals.stageTitle')}</Text>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
        {STAGES.map((stage) => {
          const r = view.stages.find((s) => s.stage === stage);
          const s = r?.stat;
          const selected = value === stage;
          const inBand = s?.share != null && s.share >= view.rules.minShare && s.share <= view.rules.maxShare;
          return (
            <UnstyledButton
              key={stage}
              disabled={disabled || !onChange}
              onClick={() => onChange?.(stage)}
              aria-pressed={selected}
              style={{
                border: `1px solid ${selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
                borderRadius: 'var(--mantine-radius-md)',
                padding: 'var(--mantine-spacing-sm)',
                background: selected ? 'var(--mantine-primary-color-light)' : undefined,
              }}
            >
              <Group justify="space-between" gap={4} wrap="nowrap">
                <Text size="sm" fw={600}>{t(`webMetaGoals.stage.${stage}`)}</Text>
                {view.recommendedStage === stage ? (
                  <Badge size="xs" color="success" variant="light">{t('webMetaGoals.recommended')}</Badge>
                ) : r && !r.ready ? (
                  <Badge size="xs" color="neutral" variant="light">{t('webMetaGoals.notReady')}</Badge>
                ) : null}
              </Group>
              <Text size="xl" fw={600} mt={4}>{pct(s?.share)}</Text>
              <Text size="xs" c="dimmed">{t('webMetaGoals.shareLabel')}</Text>
              <Progress mt={6} size="sm" value={Math.min(100, ((s?.share ?? 0) / view.rules.maxShare) * 100)} color={inBand ? 'success' : 'warning'} />
              <Text size="xs" c="dimmed" mt={6}>
                {s?.medianDays != null ? t('webMetaGoals.medianDays', { n: s.medianDays }) : t('webMetaGoals.medianNone')}
                {' · '}
                {t('webMetaGoals.events28', { n: s?.eventsLast28Days ?? 0 })}
              </Text>
            </UnstyledButton>
          );
        })}
      </SimpleGrid>
      <Text size="xs" c="dimmed">{t('webMetaGoals.band')}</Text>
      {chosen && (
        <Paper withBorder radius="md" p="sm">
          <Group gap={6} mb={6}>
            <Text size="sm" fw={600}>{t('webMetaGoals.checksTitle', { stage: t(`webMetaGoals.stage.${chosen.stage}`) })}</Text>
            <Badge size="xs" variant="light" color={chosen.ready ? 'success' : 'danger'}>{t(chosen.ready ? 'webMetaGoals.ready' : 'webMetaGoals.notReady')}</Badge>
          </Group>
          <Stack gap={4}>
            {chosen.checks.map((c) => (
              <Group key={c.key} gap={8} wrap="nowrap" align="flex-start">
                <ThemeIcon size={18} radius="xl" variant="light" color={c.ok ? 'success' : c.level === 'block' ? 'danger' : 'warning'}>
                  {c.ok ? <IconCheck size={12} /> : c.level === 'block' ? <IconX size={12} /> : <IconAlertTriangle size={12} />}
                </ThemeIcon>
                <Text size="sm">{checkText(c, chosen, view)}</Text>
              </Group>
            ))}
          </Stack>
          {view.signals.lastLeadAdsError && !chosen.checks.find((c) => c.key === 'flowing')?.ok && (
            <Text size="xs" c="dimmed" mt={6}>{t('webMetaGoals.lastError', { error: view.signals.lastLeadAdsError })}</Text>
          )}
        </Paper>
      )}
      <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />} title={t('webMetaGoals.setupTitle')}>
        <List size="sm" spacing={2}>
          <List.Item>{t('webMetaGoals.setup1')}</List.Item>
          <List.Item>{t('webMetaGoals.setup2')}</List.Item>
          <List.Item>{t('webMetaGoals.setup3', { stage: t(`webMetaGoals.stage.${value}`) })}</List.Item>
          <List.Item>{t('webMetaGoals.setup4')}</List.Item>
        </List>
        <Anchor size="xs" href={view.docs.conversionLeads} target="_blank" rel="noreferrer">{t('webMetaGoals.metaGuide')}</Anchor>
      </Alert>
    </Stack>
  );
}

/** Chat ads: Meta documents no quality goal; the ad keeps Conversations. */
export function MessagingGoalNote({ objective }: { objective: 'whatsapp' | 'messenger' | 'instagram_dm' }) {
  const { t } = useT();
  return (
    <Alert variant="light" color="neutral" icon={<IconInfoCircle size={16} />} title={t('webMetaGoals.chatTitle')}>
      <Text size="sm">{t(`webMetaGoals.chatNote.${objective}`)}</Text>
    </Alert>
  );
}

/** Loads the readiness for the wizard and the boost modal. */
export function useGoalReadiness(organizationId: string, enabled = true) {
  return useQuery({
    queryKey: ['meta-goal-readiness', organizationId],
    queryFn: () => api.get<GoalReadinessView>(`/organizations/${organizationId}/meta-ads/manager/goals/readiness`),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/**
 * Ads manager → "Move to better goals": each running ad set, its goal now and what it should move
 * to; proposals apply as a paused copy (undo from the change log). Never applied automatically.
 */
export function GoalMigrationSection({ base, organizationId, canManage }: { base: string; organizationId: string; canManage: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['meta-goal-migration', organizationId];
  const view = useQuery({ queryKey: key, queryFn: () => api.get<MigrationView>(`${base}/goals/migration`), retry: false });
  const after = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['meta-manager-changes', organizationId] });
    void qc.invalidateQueries({ queryKey: ['meta-manager-campaigns', organizationId] });
  };
  const refresh = useMutation({ mutationFn: () => api.post<MigrationView>(`${base}/goals/migration/refresh`, {}), onSuccess: (v) => qc.setQueryData(key, v), onError });
  const apply = useMutation({
    mutationFn: (id: string) => api.post(`${base}/goals/proposals/${id}/apply`, {}),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webMetaGoals.appliedMsg') });
      after();
    },
    onError,
  });
  const dismiss = useMutation({ mutationFn: (id: string) => api.post(`${base}/goals/proposals/${id}/dismiss`, {}), onSuccess: after, onError });
  const goalName = (g: string | null) => (!g ? '—' : KNOWN_GOALS.includes(g as KnownGoal) ? t(`webMetaGoals.goalName.${g as KnownGoal}`) : g);
  const data = view.data;
  const open = (data?.proposals ?? []).filter((p) => p.status === 'open');
  const done = (data?.proposals ?? []).filter((p) => p.status === 'applied' || p.status === 'dismissed').slice(0, 5);
  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webMetaGoals.migrationTitle')}</Title>
          <Text size="sm" c="dimmed">{t('webMetaGoals.migrationHelp')}</Text>
        </div>
        <Button variant="light" leftSection={<IconRefresh size={16} />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
          {t('webMetaGoals.migrationRefresh')}
        </Button>
      </Group>
      {view.isLoading ? (
        <Center py="md"><Loader size="sm" /></Center>
      ) : view.isError ? (
        <Alert color="danger" title={t('app.loadFailed')}>
          {(view.error as Error).message}
          <Button size="xs" variant="light" ml="sm" onClick={() => view.refetch()}>{t('app.retry')}</Button>
        </Alert>
      ) : !data?.rows.length ? (
        <Text size="sm" c="dimmed" py="sm">{t('webMetaGoals.migrationNone')}</Text>
      ) : (
        <Stack gap="sm">
          {open.map((p) => (
            <Paper key={p.id} withBorder p="sm" radius="md">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Badge variant="light" color="success">{t('webMetaGoals.proposalBadge')}</Badge>
                    <Text size="sm" fw={600} lineClamp={1}>{p.objectName || p.objectId}</Text>
                  </Group>
                  <Text size="sm" mt={4}>
                    {t('webMetaGoals.proposalText', { from: goalName(p.proposed.from ?? null), stage: t(`webMetaGoals.stage.${p.proposed.stage ?? 'qualified'}`), share: pct(p.metrics.share) })}
                  </Text>
                  <Text size="xs" c="dimmed">{t('webMetaGoals.proposalHow')}</Text>
                  {p.error && <Text size="xs" c="danger">{p.error}</Text>}
                </div>
                {canManage && (
                  <Group gap="xs" wrap="nowrap">
                    <Button
                      size="xs"
                      loading={apply.isPending && apply.variables === p.id}
                      onClick={() => void askConfirm(t('webMetaGoals.applyConfirm', { name: p.objectName || p.objectId })).then((ok) => ok && apply.mutate(p.id))}
                    >
                      {t('webMetaGoals.apply')}
                    </Button>
                    <Button size="xs" variant="default" loading={dismiss.isPending && dismiss.variables === p.id} onClick={() => dismiss.mutate(p.id)}>
                      {t('webAdsManager.dismiss')}
                    </Button>
                  </Group>
                )}
              </Group>
            </Paper>
          ))}
          {done.map((p) => (
            <Text key={p.id} size="xs" c="dimmed">
              {p.objectName || p.objectId} · {t(p.status === 'applied' ? 'webMetaGoals.wasApplied' : 'webMetaGoals.wasDismissed')}
            </Text>
          ))}
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webMetaGoals.colAdset')}</Table.Th>
                  <Table.Th>{t('webMetaGoals.colNow')}</Table.Th>
                  <Table.Th>{t('webMetaGoals.colMoveTo')}</Table.Th>
                  <Table.Th>{t('webMetaGoals.colVerdict')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.rows.map((r) => (
                  <Table.Tr key={r.adsetId}>
                    <Table.Td>
                      <Text size="sm" fw={500} lineClamp={1}>{r.adsetName}</Text>
                      <Text size="xs" c="dimmed" lineClamp={1}>{r.campaignName}</Text>
                    </Table.Td>
                    <Table.Td><Text size="sm">{goalName(r.currentGoal)}</Text></Table.Td>
                    <Table.Td><Text size="sm">{r.suggestedGoal ? goalName(r.suggestedGoal) : '—'}</Text></Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={VERDICT_COLOR[r.verdict]}>{t(`webMetaGoals.verdict.${r.verdict}`)}</Badge>
                      <Text size="xs" c="dimmed" mt={2}>
                        {r.verdict === 'not_available' && (r.adType === 'whatsapp' || r.adType === 'messenger' || r.adType === 'instagram_dm')
                          ? t(`webMetaGoals.chatNote.${r.adType}`)
                          : t(`webMetaGoals.verdictHelp.${r.verdict}`)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Text size="xs" c="dimmed">{t('webMetaGoals.neverAuto')}</Text>
        </Stack>
      )}
    </Paper>
  );
}
