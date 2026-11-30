'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Badge, Button, Collapse, Group, Loader, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconFlask, IconRefresh } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

/** One replayed past reply (backend ai_rule_replays.cases[]). */
export interface RuleReplayCase {
  kind: 'fail' | 'guard';
  conversationId: string;
  aiMessageId: string;
  customerMessage?: string;
  oldReply: string;
  newDraft: string | null;
  verdict: 'fixed' | 'still_wrong' | 'ok' | 'regressed' | 'error';
  reason?: string | null;
  violatedRule?: string | null;
  /** R7: the same case drafted with today's rules (missing on older runs). */
  baselineDraft?: string | null;
  baselineVerdict?: RuleReplayCase['verdict'] | null;
  baselineReason?: string | null;
}

/** Latest replay test of a pending rule proposal (GET /ai/rules/reviews/:id/replay). */
export interface RuleReplay {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  failTotal: number;
  failFixed: number;
  guardTotal: number;
  guardRegressed: number;
  /** R7 baseline (same cases, today's rules); null/undefined on runs before it existed. */
  baselineFailFixed?: number | null;
  baselineGuardRegressed?: number | null;
  /** R7: the proposal's own effect counted per case (fixed what the baseline left wrong / broke what it kept fine). */
  netFailFixed?: number | null;
  netGuardRegressed?: number | null;
  /** null = older run; false = the test broke too many good replies on its own, not a score. */
  calibrated?: boolean | null;
  costUsd: string | number;
  cases: RuleReplayCase[];
  error?: string | null;
}

const VERDICT: Record<RuleReplayCase['verdict'], { key: AppKey; color: string }> = {
  fixed: { key: 'webAi.behavior.replayVerdictFixed', color: 'success' },
  still_wrong: { key: 'webAi.behavior.replayVerdictStillWrong', color: 'danger' },
  ok: { key: 'webAi.behavior.replayVerdictOk', color: 'success' },
  regressed: { key: 'webAi.behavior.replayVerdictRegressed', color: 'danger' },
  error: { key: 'webAi.behavior.replayVerdictError', color: 'neutral' },
};

const isBusy = (r: RuleReplay | null) => r?.status === 'queued' || r?.status === 'running';

/**
 * Replay test line on an AI Brain pending-review card (self-improving rules, Phase B): result
 * summary, a red warning when good replies got worse, a running state that polls, Run / Run again,
 * and the per-case old reply vs new draft vs verdict.
 */
export function RuleReplayPanel({ reviewId, initial }: { reviewId: string; initial: RuleReplay | null }) {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const [replay, setReplay] = useState<RuleReplay | null>(initial);
  const [starting, setStarting] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => setReplay(initial), [initial]);

  // Poll while the job is queued / running.
  useEffect(() => {
    if (!isBusy(replay)) return;
    const timer = setInterval(async () => {
      try {
        const latest = (await api.get(`/ai/rules/reviews/${reviewId}/replay`)) as RuleReplay | null;
        if (latest) setReplay(latest);
      } catch {
        // keep the last state; the next tick tries again
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [reviewId, replay]);

  const start = async () => {
    setStarting(true);
    try {
      const row = (await api.post(`/ai/rules/reviews/${reviewId}/replay`, {})) as RuleReplay;
      setReplay(row);
      notifications.show({ message: t('webAi.behavior.replayStarted'), color: 'success' });
    } catch (err: any) {
      notifications.show({
        title: t('webAi.behavior.replayStartFailed'),
        message: err?.response?.data?.message || err?.message || t('webAi.behavior.replayStartFailed'),
        color: 'danger',
      });
    } finally {
      setStarting(false);
    }
  };

  const busy = isBusy(replay);
  const done = replay?.status === 'done';
  const cases = replay?.cases ?? [];
  const cost = creditSpent(replay?.costUsd ?? 0);
  // R7: the proposal's own effect is proposed minus the baseline (today's rules on the same cases).
  const hasBaseline = typeof replay?.baselineGuardRegressed === 'number' || typeof replay?.baselineFailFixed === 'number';
  const baseFixed = Number(replay?.baselineFailFixed ?? 0);
  const baseRegressed = Number(replay?.baselineGuardRegressed ?? 0);
  // Per-case counts from the run when stored; older runs fall back to the aggregate difference.
  const netFixed = typeof replay?.netFailFixed === 'number' ? replay.netFailFixed : Math.max(0, Number(replay?.failFixed ?? 0) - baseFixed);
  const netRegressed =
    typeof replay?.netGuardRegressed === 'number' ? replay.netGuardRegressed : Math.max(0, Number(replay?.guardRegressed ?? 0) - baseRegressed);
  const uncalibrated = done && replay?.calibrated === false;

  return (
    <Paper withBorder p="sm" mt="sm" radius="sm">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6}>
            <IconFlask size={16} color="var(--mantine-color-primary-6)" />
            <Text size="sm" fw={600}>{t('webAi.behavior.replayTitle')}</Text>
          </Group>
          {!replay && <Text size="xs" c="dimmed">{t('webAi.behavior.replayNotRun')}</Text>}
          {busy && (
            <Group gap={6}>
              <Loader size="xs" />
              <Text size="xs" c="dimmed">{t('webAi.behavior.replayRunning')}</Text>
            </Group>
          )}
          {replay?.status === 'failed' && (
            <Text size="xs" c="danger">{t('webAi.behavior.replayFailed', { error: replay.error || '' })}</Text>
          )}
          {done && replay && replay.failTotal + replay.guardTotal === 0 && (
            <Text size="xs" c="dimmed">{t('webAi.behavior.replayNoCases')}</Text>
          )}
          {done && replay && replay.failTotal + replay.guardTotal > 0 && (
            <>
              <Text size="sm" c={uncalibrated ? 'dimmed' : undefined}>
                {t('webAi.behavior.replaySummary', {
                  fixed: replay.failFixed,
                  failTotal: replay.failTotal,
                  regressed: replay.guardRegressed,
                  guardTotal: replay.guardTotal,
                  cost,
                })}
              </Text>
              {hasBaseline && !uncalibrated && (
                <Text size="xs" c="dimmed">
                  {t('webAi.behavior.replayNetLine', { netFixed, netRegressed, baseFixed, baseRegressed })}
                </Text>
              )}
            </>
          )}
        </Stack>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconRefresh size={14} />}
          loading={starting}
          disabled={busy}
          onClick={start}
        >
          {replay ? t('webAi.behavior.replayRunAgain') : t('webAi.behavior.replayRun')}
        </Button>
      </Group>

      {uncalibrated && replay && (
        <Alert mt="xs" color="warning" variant="light" icon={<IconAlertTriangle size={16} />} p="xs">
          <Text size="xs">{t('webAi.behavior.replayNotCalibrated', { n: baseRegressed, guardTotal: replay.guardTotal })}</Text>
        </Alert>
      )}
      {done && !uncalibrated && replay && (hasBaseline ? netRegressed : replay.guardRegressed) > 0 && (
        <Alert mt="xs" color="danger" variant="light" icon={<IconAlertTriangle size={16} />} p="xs">
          <Text size="xs">{t('webAi.behavior.replayRegressionWarn', { n: hasBaseline ? netRegressed : replay.guardRegressed })}</Text>
        </Alert>
      )}

      {cases.length > 0 && (
        <>
          <Button size="compact-xs" variant="subtle" mt="xs" onClick={() => setOpen((o) => !o)}>
            {open ? t('webAi.behavior.replayHideCases') : t('webAi.behavior.replayShowCases', { n: cases.length })}
          </Button>
          <Collapse expanded={open}>
            <Stack gap="xs" mt="xs">
              {cases.map((c) => (
                <Paper key={`${c.kind}-${c.aiMessageId}`} withBorder p="xs" radius="sm">
                  <Group gap={6} mb={4}>
                    <Badge size="xs" variant="light" color={c.kind === 'fail' ? 'warning' : 'info'}>
                      {t(c.kind === 'fail' ? 'webAi.behavior.replayKindFail' : 'webAi.behavior.replayKindGuard')}
                    </Badge>
                    <Badge size="xs" color={VERDICT[c.verdict]?.color ?? 'neutral'}>
                      {t(VERDICT[c.verdict]?.key ?? 'webAi.behavior.replayVerdictError')}
                    </Badge>
                    {c.reason && <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 0 }}>{c.reason}</Text>}
                  </Group>
                  {c.baselineVerdict && (
                    <Group gap={6} mb={4}>
                      <Text size="xs" c="dimmed">{t('webAi.behavior.replayBaseline')}:</Text>
                      <Badge size="xs" variant="outline" color={VERDICT[c.baselineVerdict]?.color ?? 'neutral'}>
                        {t(VERDICT[c.baselineVerdict]?.key ?? 'webAi.behavior.replayVerdictError')}
                      </Badge>
                      {c.baselineReason && <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 0 }}>{c.baselineReason}</Text>}
                    </Group>
                  )}
                  {c.customerMessage && (
                    <Text size="xs" mb={4} style={{ whiteSpace: 'pre-wrap' }}>
                      <Text span fw={600} size="xs">{t('webAi.behavior.replayCustomer')}: </Text>
                      {c.customerMessage}
                    </Text>
                  )}
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <Stack gap={2}>
                      <Text size="xs" fw={600}>{t('webAi.behavior.replayOld')}</Text>
                      <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>{c.oldReply}</Text>
                    </Stack>
                    <Stack gap={2}>
                      <Text size="xs" fw={600}>{t('webAi.behavior.replayNew')}</Text>
                      <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>{c.newDraft || '—'}</Text>
                    </Stack>
                  </SimpleGrid>
                  {c.baselineDraft && c.baselineDraft !== c.newDraft && (
                    <Stack gap={2} mt={4}>
                      <Text size="xs" fw={600} c="dimmed">{t('webAi.behavior.replayBaselineDraft')}</Text>
                      <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>{c.baselineDraft}</Text>
                    </Stack>
                  )}
                </Paper>
              ))}
            </Stack>
          </Collapse>
        </>
      )}
    </Paper>
  );
}
