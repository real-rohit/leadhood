'use client';

import React, { useEffect, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  Text,
} from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconLock, IconPlayerPlay } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

const QUERY_KEY = ['ai-settings-segment-classification'] as const;
const EDIT_ROLES = ['owner', 'admin', 'manager'];

type Mode = 'auto' | 'review';
type Effective = {
  autoApply: number;
  provisional: number;
  provider: string;
  model: string | null;
  source: 'org' | 'provider_default';
  providerDefaults: { autoApply: number; provisional: number };
};
type Settings = {
  mode: Mode;
  autoApplyThreshold: number | null;
  provisionalThreshold: number | null;
  switchMargin: number;
  recheckEveryMessages: number;
  firstMessages: number;
  requireEvidence: boolean;
  effective: Effective;
};
type Patch = Partial<Omit<Settings, 'effective'>>;

type ReplayOutcome = 'correct' | 'provisional' | 'wrong' | 'none';
type ReplayCase = {
  leadId: string;
  leadName: string | null;
  humanSlug: string;
  predictedSlug: string | null;
  confidence: number;
  evidence: string | null;
  evidenceFound: boolean;
  outcome: ReplayOutcome;
  wouldAutoApply: boolean;
  error?: string | null;
};
type ReplayRow = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  provider: string | null;
  model: string | null;
  total: number;
  correct: number;
  provisional: number;
  wrong: number;
  none: number;
  wouldAutoApplyWrong: number;
  costUsd: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  cases?: ReplayCase[];
};
const REPLAYS_KEY = ['nurture-segment-replays'] as const;
const BACKFILL_KEY = ['nurture-segment-source-backfill'] as const;
type BackfillResult = {
  dryRun: boolean;
  marker: string;
  scanned: number;
  human: number;
  phone: number;
  skipped: number;
};
const OUTCOME_COLOR: Record<ReplayOutcome, string> = { correct: 'success', provisional: 'warning', wrong: 'danger', none: 'neutral' };

const numOrNull = (v: number | string): number | null => (typeof v === 'number' ? v : null);

/**
 * Customer type classification (backend: GET/PUT /ai/settings/segment-classification; MCP
 * get/update_ai_orchestration_settings → segmentClassification). Thresholds with per-model
 * defaults, re-check cadence and the evidence gate.
 */
export function SegmentClassificationCard() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const queryClient = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || EDIT_ROLES.includes(userRole || '');

  const { data: saved, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<Settings>('/ai/settings/segment-classification'),
  });

  const [mode, setMode] = useState<Mode>('auto');
  const [autoT, setAutoT] = useState<number | null>(null);
  const [provT, setProvT] = useState<number | null>(null);
  const [margin, setMargin] = useState(0.15);
  const [recheck, setRecheck] = useState(5);
  const [first, setFirst] = useState(3);
  const [requireEvidence, setRequireEvidence] = useState(true);
  const reset = (s: Settings) => {
    setMode(s.mode);
    setAutoT(s.autoApplyThreshold);
    setProvT(s.provisionalThreshold);
    setMargin(s.switchMargin);
    setRecheck(s.recheckEveryMessages);
    setFirst(s.firstMessages);
    setRequireEvidence(s.requireEvidence);
  };
  useEffect(() => {
    if (saved) reset(saved);
  }, [saved]);

  const dirty =
    !!saved &&
    (mode !== saved.mode ||
      autoT !== saved.autoApplyThreshold ||
      provT !== saved.provisionalThreshold ||
      margin !== saved.switchMargin ||
      recheck !== saved.recheckEveryMessages ||
      first !== saved.firstMessages ||
      requireEvidence !== saved.requireEvidence);

  const save = useMutation({
    mutationFn: (body: Patch) => api.put<Settings>('/ai/settings/segment-classification', body),
    onSuccess: (res) => {
      queryClient.setQueryData(QUERY_KEY, res);
      notifications.show({ message: t('webAi.segClass.saved'), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.segClass.saveFailed'), message: err.message, color: 'danger' }),
  });

  const saveAll = () =>
    save.mutate({
      mode,
      autoApplyThreshold: autoT,
      provisionalThreshold: provT,
      switchMargin: margin,
      recheckEveryMessages: recheck,
      firstMessages: first,
      requireEvidence,
    });

  const eff = saved?.effective;
  const provider = eff?.provider ?? '';
  const disabled = !canEdit || isLoading || save.isPending;

  // Customer type accuracy: replay runs (backend /v1/nurture/segment-replays; MCP run/get/list_segment_replay).
  const { data: replays } = useQuery({
    queryKey: REPLAYS_KEY,
    queryFn: () => api.get<ReplayRow[]>('/v1/nurture/segment-replays?limit=5'),
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === 'queued' || r.status === 'running') ? 5000 : false),
  });
  const runReplay = useMutation({
    mutationFn: () => api.post<ReplayRow>('/v1/nurture/segment-replays', {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: REPLAYS_KEY });
      notifications.show({ message: t('webAi.segClass.replayStarted'), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({
        title: t('webAi.segClass.replayTitle'),
        message: /daily replay limit/i.test(err.message) ? t('webAi.segClass.replayCapReached') : err.message,
        color: 'warning',
      }),
  });
  // One-off: types set before segment_source existed are unprotected (backend
  // /v1/nurture/segment-sources/backfill; MCP backfill_segment_sources). dryRun counts them first.
  const { data: backfillPreview } = useQuery({
    queryKey: BACKFILL_KEY,
    queryFn: () => api.post<BackfillResult>('/v1/nurture/segment-sources/backfill', { dryRun: true }),
    enabled: canEdit,
  });
  const runBackfill = useMutation({
    mutationFn: () => api.post<BackfillResult>('/v1/nurture/segment-sources/backfill', { dryRun: false }),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: BACKFILL_KEY });
      notifications.show({
        title: t('webAi.segClass.backfillTitle'),
        message: t('webAi.segClass.backfillDone', { human: r.human, phone: r.phone, skipped: r.skipped, marker: r.marker }),
        color: 'success',
      });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.segClass.backfillFailed'), message: err.message, color: 'danger' }),
  });
  const backfillCount = (backfillPreview?.human ?? 0) + (backfillPreview?.phone ?? 0);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: openRun } = useQuery({
    queryKey: [...REPLAYS_KEY, openId],
    queryFn: () => api.get<ReplayRow>(`/v1/nurture/segment-replays/${openId}`),
    enabled: !!openId,
  });
  const statusLabel = (s: ReplayRow['status']) =>
    s === 'queued'
      ? t('webAi.segClass.replayStatusQueued')
      : s === 'running'
        ? t('webAi.segClass.replayStatusRunning')
        : s === 'failed'
          ? t('webAi.segClass.replayStatusFailed')
          : t('webAi.segClass.replayStatusDone');
  const outcomeLabel = (o: ReplayOutcome) =>
    o === 'correct'
      ? t('webAi.segClass.outcomeCorrect')
      : o === 'provisional'
        ? t('webAi.segClass.outcomeProvisional')
        : o === 'wrong'
          ? t('webAi.segClass.outcomeWrong')
          : t('webAi.segClass.outcomeNone');

  return (
    <Card withBorder radius="md" p="lg">
      <Text fw={600} mb={4}>{t('webAi.segClass.title')}</Text>
      <Text size="sm" c="dimmed" mb="md">{t('webAi.segClass.intro')}</Text>

      {eff && (
        <Group gap="xs" mb="md">
          <Badge variant="light" color={eff.source === 'org' ? 'primary' : 'neutral'}>
            {t('webAi.segClass.modelLine', {
              provider: eff.provider,
              model: eff.model ?? '—',
              auto: eff.providerDefaults.autoApply,
              provisional: eff.providerDefaults.provisional,
            })}
          </Badge>
        </Group>
      )}

      <Stack gap="md">
        <div>
          <Text size="sm" fw={500} mb={4}>{t('webAi.segClass.mode')}</Text>
          <SegmentedControl
            value={mode}
            onChange={(v) => setMode(v as Mode)}
            disabled={disabled}
            data={[
              { value: 'auto', label: t('webAi.segClass.modeAuto') },
              { value: 'review', label: t('webAi.segClass.modeReview') },
            ]}
          />
        </div>

        <Group grow align="flex-start">
          <NumberInput
            label={t('webAi.segClass.autoThreshold')}
            description={t('webAi.segClass.autoThresholdHelp', {
              provider,
              value: eff?.providerDefaults.autoApply ?? '',
            })}
            value={autoT ?? ''}
            placeholder={eff ? String(eff.providerDefaults.autoApply) : ''}
            onChange={(v) => setAutoT(numOrNull(v))}
            min={0.3}
            max={0.99}
            step={0.05}
            decimalScale={2}
            disabled={disabled}
          />
          <NumberInput
            label={t('webAi.segClass.provisionalThreshold')}
            description={t('webAi.segClass.provisionalThresholdHelp', {
              value: eff?.providerDefaults.provisional ?? '',
            })}
            value={provT ?? ''}
            placeholder={eff ? String(eff.providerDefaults.provisional) : ''}
            onChange={(v) => setProvT(numOrNull(v))}
            min={0.3}
            max={0.99}
            step={0.05}
            decimalScale={2}
            disabled={disabled}
          />
        </Group>
        {canEdit && (
          <Button
            variant="subtle"
            size="xs"
            disabled={disabled || (autoT === null && provT === null)}
            onClick={() => {
              setAutoT(null);
              setProvT(null);
            }}
            style={{ alignSelf: 'flex-start' }}
          >
            {t('webAi.segClass.useDefaults', { provider })}
          </Button>
        )}

        <NumberInput
          label={t('webAi.segClass.margin')}
          description={t('webAi.segClass.marginHelp')}
          value={margin}
          onChange={(v) => setMargin(typeof v === 'number' ? v : 0.15)}
          min={0.05}
          max={0.3}
          step={0.05}
          decimalScale={2}
          disabled={disabled}
          maw={360}
        />
        <Group grow>
          <NumberInput
            label={t('webAi.segClass.recheckEvery')}
            value={recheck}
            onChange={(v) => setRecheck(typeof v === 'number' ? v : 5)}
            min={2}
            max={20}
            disabled={disabled}
          />
          <NumberInput
            label={t('webAi.segClass.firstMessages')}
            value={first}
            onChange={(v) => setFirst(typeof v === 'number' ? v : 3)}
            min={1}
            max={10}
            disabled={disabled}
          />
        </Group>
        <Switch
          checked={requireEvidence}
          onChange={(e) => setRequireEvidence(e.currentTarget.checked)}
          disabled={disabled}
          label={t('webAi.segClass.requireEvidence')}
          description={t('webAi.segClass.requireEvidenceHelp')}
        />
      </Stack>

      {canEdit ? (
        <Group justify="flex-end" gap="xs" mt="md">
          <Button variant="default" disabled={!dirty || save.isPending} onClick={() => saved && reset(saved)}>
            {t('webAi.ruleImprove.undoChanges')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={saveAll}>
            {t('app.save')}
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="dimmed" mt="md">{t('webAi.stopLabels.onlyManagers')}</Text>
      )}

      {canEdit && backfillPreview && backfillPreview.scanned > 0 && (
        <>
          <Divider my="lg" />
          <Group justify="space-between" align="flex-start">
            <div>
              <Text fw={600}>{t('webAi.segClass.backfillTitle')}</Text>
              <Text size="xs" c="dimmed" maw={640}>
                {t('webAi.segClass.backfillHelp', { count: backfillPreview.scanned })}
              </Text>
            </div>
            <Button
              size="xs"
              variant="light"
              leftSection={<IconLock size={14} />}
              loading={runBackfill.isPending}
              disabled={backfillCount === 0}
              onClick={() => runBackfill.mutate()}
            >
              {t('webAi.segClass.backfillRun', { count: backfillCount })}
            </Button>
          </Group>
        </>
      )}

      <Divider my="lg" />
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Text fw={600}>{t('webAi.segClass.replayTitle')}</Text>
          <Text size="xs" c="dimmed" maw={640}>{t('webAi.segClass.replayHelp')}</Text>
        </div>
        {canEdit && (
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlayerPlay size={14} />}
            loading={runReplay.isPending}
            disabled={(replays ?? []).some((r) => r.status === 'queued' || r.status === 'running')}
            onClick={() => runReplay.mutate()}
          >
            {t('webAi.segClass.replayRun')}
          </Button>
        )}
      </Group>
      {!replays?.length ? (
        <Text size="sm" c="dimmed">{t('webAi.segClass.replayNoRuns')}</Text>
      ) : (
        <Table withTableBorder={false} verticalSpacing="xs" fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              <Table.Th>{t('webAi.segClass.replayColDate')}</Table.Th>
              <Table.Th>{t('webAi.segClass.replayColModel')}</Table.Th>
              <Table.Th>{t('webAi.segClass.replayAccuracy')}</Table.Th>
              <Table.Th>{t('webAi.segClass.outcomeProvisional')}</Table.Th>
              <Table.Th>{t('webAi.segClass.outcomeWrong')}</Table.Th>
              <Table.Th>{t('webAi.segClass.replayWouldAutoApplyWrong')}</Table.Th>
              <Table.Th>{t('webAi.segClass.replayColCases')}</Table.Th>
              <Table.Th>{t('webAi.segClass.replayColCost')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {replays.map((r) => {
              const open = openId === r.id;
              const cases = open ? openRun?.cases ?? [] : [];
              return (
                <React.Fragment key={r.id}>
                  <Table.Tr>
                    <Table.Td>
                      <ActionIcon variant="subtle" size="sm" onClick={() => setOpenId(open ? null : r.id)} disabled={r.status !== 'done' && r.status !== 'failed'}>
                        {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                      </ActionIcon>
                    </Table.Td>
                    <Table.Td>
                      {new Date(r.createdAt).toLocaleString()}
                      {r.status !== 'done' && (
                        <Badge ml={6} size="xs" variant="light" color={r.status === 'failed' ? 'danger' : 'warning'}>
                          {statusLabel(r.status)}
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>{r.provider ? `${r.provider} / ${r.model ?? '—'}` : '—'}</Table.Td>
                    <Table.Td>{r.total ? `${r.correct}/${r.total} (${Math.round((100 * r.correct) / r.total)}%)` : '—'}</Table.Td>
                    <Table.Td>{r.provisional}</Table.Td>
                    <Table.Td>{r.wrong}</Table.Td>
                    <Table.Td>
                      {r.wouldAutoApplyWrong > 0 ? (
                        <Badge size="xs" color="danger" variant="light">{r.wouldAutoApplyWrong}</Badge>
                      ) : (
                        r.wouldAutoApplyWrong
                      )}
                    </Table.Td>
                    <Table.Td>{r.total}</Table.Td>
                    <Table.Td>{creditSpent(r.costUsd || 0)}</Table.Td>
                  </Table.Tr>
                  {open && (
                    <Table.Tr>
                      <Table.Td colSpan={9} p={0}>
                        <div>
                          {r.error && <Text size="xs" c="danger" px="sm" pt="xs">{r.error}</Text>}
                          {!cases.length ? (
                            <Text size="xs" c="dimmed" p="sm">{t('webAi.segClass.replayNoCases')}</Text>
                          ) : (
                            <Table fz="xs" verticalSpacing={4} withTableBorder={false}>
                              <Table.Thead>
                                <Table.Tr>
                                  <Table.Th>{t('webAi.segClass.replayCaseLead')}</Table.Th>
                                  <Table.Th>{t('webAi.segClass.replayCaseStaff')}</Table.Th>
                                  <Table.Th>{t('webAi.segClass.replayCaseAi')}</Table.Th>
                                  <Table.Th>{t('webAi.segClass.replayCaseConfidence')}</Table.Th>
                                  <Table.Th>{t('webAi.segClass.replayCaseEvidence')}</Table.Th>
                                  <Table.Th>{t('webAi.segClass.replayCaseOutcome')}</Table.Th>
                                </Table.Tr>
                              </Table.Thead>
                              <Table.Tbody>
                                {cases.map((c) => (
                                  <Table.Tr key={c.leadId}>
                                    <Table.Td>{c.leadName || c.leadId.slice(0, 8)}</Table.Td>
                                    <Table.Td>{c.humanSlug}</Table.Td>
                                    <Table.Td>{c.predictedSlug ?? '—'}</Table.Td>
                                    <Table.Td>{c.confidence.toFixed(2)}</Table.Td>
                                    <Table.Td>
                                      <Text size="xs" c={c.evidenceFound ? undefined : 'dimmed'} lineClamp={2}>
                                        {c.error || c.evidence || '—'}
                                      </Text>
                                    </Table.Td>
                                    <Table.Td>
                                      <Badge size="xs" variant="light" color={OUTCOME_COLOR[c.outcome]}>{outcomeLabel(c.outcome)}</Badge>
                                    </Table.Td>
                                  </Table.Tr>
                                ))}
                              </Table.Tbody>
                            </Table>
                          )}
                        </div>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </React.Fragment>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
    </Card>
  );
}
