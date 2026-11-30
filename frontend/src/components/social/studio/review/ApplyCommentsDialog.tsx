'use client';

/**
 * "Apply comments": the AI plans typed edit ops from the open comments (or the QA "Fix all"
 * ops), shows each change in plain words with its credit cost, asks before paid generation,
 * applies them as one batch and then shows live progress until the new version is ready.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  Progress,
  Stack,
  Text,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertTriangle, IconCircleCheck, IconSparkles } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { creditsForUsd, useCreditText } from '@/utils/ai-credits-rate';
import type {
  StudioApplyResult,
  StudioReviewApi,
  StudioReviewOp,
  StudioRevisionPlan,
  StudioVersion,
} from '@/services/video-studio-review.service';
import type { StudioProjectUpdatedEvent } from '@/services/video-studio.service';
import {
  errorText,
  opCommentIds,
  opKind,
  opTarget,
  opText,
  planTotals,
  studioCostToConfirm,
  type CommentThread,
  type OpTimelineView,
} from './review.utils';
import type { StudioProjectSubscribe } from './useStudioReview';

type Phase =
  | { kind: 'planning' }
  | { kind: 'plan'; plan: StudioRevisionPlan }
  | { kind: 'planFailed'; error: string }
  | { kind: 'applying'; plan: StudioRevisionPlan }
  | { kind: 'making'; result: StudioApplyResult; progress: number; step: string | null }
  | { kind: 'done'; version: StudioVersion | null };

/** One op in plain words. */
export function describeOp(
  t: AppT,
  op: StudioReviewOp,
  timeline?: OpTimelineView | null,
  toolLabel?: string | null,
): string {
  const target = opTarget(op, timeline);
  const where =
    target.kind === 'scene'
      ? t('webStudioReview.target.scene', { n: target.n })
      : target.kind === 'clip'
        ? t('webStudioReview.target.clip', { n: target.n })
        : t('webStudioReview.target.none');
  const kind = opKind(op);
  switch (kind) {
    case 'regenerateScene':
      return toolLabel || op.tool
        ? t('webStudioReview.op.regenerateSceneWith', { target: where, tool: String(toolLabel || op.tool) })
        : t('webStudioReview.op.regenerateScene', { target: where });
    case 'note':
      return t('webStudioReview.op.note', { text: opText(op) });
    case 'captionText': {
      const text = opText(op);
      return text ? t('webStudioReview.op.captionText', { text }) : t('webStudioReview.op.captionTextPlain');
    }
    case 'other':
      return t('webStudioReview.op.other', { type: op.type });
    default:
      return t(`webStudioReview.op.${kind}` as AppKey, { target: where });
  }
}

export function ApplyCommentsDialog({
  opened,
  onClose,
  api,
  projectId,
  threads,
  commentIds,
  presetOps,
  timeline,
  subscribe,
  onLanded,
}: {
  opened: boolean;
  onClose: () => void;
  api: StudioReviewApi;
  projectId: string;
  threads: CommentThread[];
  /** Comments to apply (all open ones when empty). */
  commentIds?: string[];
  /** QA "Fix all": price and check these ops through the plan, then apply them. */
  presetOps?: StudioReviewOp[];
  timeline?: OpTimelineView | null;
  subscribe: StudioProjectSubscribe;
  /** The new version is saved (reload the project / versions / comments). */
  onLanded: (version: StudioVersion | null) => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const [phase, setPhase] = useState<Phase>({ kind: 'planning' });
  const [on, setOn] = useState<boolean[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [costAsk, setCostAsk] = useState<{ usd: number; answer: (ok: boolean) => void } | null>(null);
  const run = useRef(0);
  const numberOf = useMemo(() => new Map(threads.map((th) => [th.root.id, th.number])), [threads]);
  const phone = useMediaQuery('(max-width: 48em)') ?? false;

  const plan = async () => {
    const id = ++run.current;
    setPhase({ kind: 'planning' });
    setError(null);
    try {
      // "Fix all" prices and checks the QA's own ops; otherwise the AI plans from the comments.
      const p = await api.planRevision(projectId, presetOps ? { ops: presetOps } : { commentIds });
      if (id !== run.current) return;
      setOn(p.items.map((it) => it.available));
      setPhase({ kind: 'plan', plan: p });
    } catch (err) {
      if (id !== run.current) return;
      setPhase({ kind: 'planFailed', error: errorText(err) });
    }
  };

  useEffect(() => {
    if (opened) void plan();
    else run.current += 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  // While new scenes and the preview are made: progress from the socket, and the version is
  // read again until its preview exists (the preview starts by itself when the scenes settle).
  const makingVersionId = phase.kind === 'making' ? (phase.result.version?.id ?? null) : null;
  const making = phase.kind === 'making';
  useEffect(() => {
    if (!making) return;
    const stop = subscribe(projectId, (ev: StudioProjectUpdatedEvent) => {
      if (ev.status === 'failed') setError(ev.error || '');
      setPhase((ph) =>
        ph.kind !== 'making'
          ? ph
          : { ...ph, progress: Math.max(ph.progress, ev.progress ?? 0), step: ev.step ?? ph.step },
      );
    });
    let live = true;
    const poll = setInterval(async () => {
      try {
        const list = await api.listVersions(projectId);
        const v = list.versions.find((x) => x.id === makingVersionId);
        if (live && v && (v.previewKey || v.previewUrl)) setPhase({ kind: 'done', version: v });
      } catch {
        // The next tick tries again.
      }
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(poll);
      stop();
    };
  }, [making, makingVersionId, projectId, subscribe, api]);

  const landed = useRef<string | null>(null);
  useEffect(() => {
    const v = phase.kind === 'making' ? phase.result.version : phase.kind === 'done' ? phase.version : null;
    // Once when the version is saved, again when its preview is ready.
    const key = `${phase.kind}:${v?.id ?? 'none'}`;
    if ((phase.kind === 'making' || phase.kind === 'done') && landed.current !== key) {
      landed.current = key;
      onLanded(v);
    }
    if (phase.kind === 'planning') landed.current = null;
  }, [phase, onLanded]);

  const askCost = (usd: number) => new Promise<boolean>((resolve) => setCostAsk({ usd, answer: resolve }));

  const apply = async (p: StudioRevisionPlan) => {
    const chosen = p.items.filter((_, i) => on[i]);
    if (!chosen.length) return;
    const ops = chosen.map((it) => it.op);
    const totals = planTotals(chosen);
    const ids = [...new Set([...p.commentIds, ...ops.flatMap(opCommentIds)])];
    let confirmCostUsd: number | undefined;
    if (totals.usd > 0) {
      if (!(await askCost(totals.usd))) return;
      confirmCostUsd = totals.usd;
    }
    setPhase({ kind: 'applying', plan: p });
    setError(null);
    try {
      let res: StudioApplyResult;
      try {
        res = await api.applyRevision(projectId, { ops, confirmCostUsd, commentIds: ids.length ? ids : undefined });
      } catch (err) {
        const usd = studioCostToConfirm(err);
        if (usd === null) throw err;
        if (!(await askCost(usd))) {
          setPhase({ kind: 'plan', plan: p });
          return;
        }
        res = await api.applyRevision(projectId, { ops, confirmCostUsd: usd, commentIds: ids.length ? ids : undefined });
      }
      setPhase(res.working ? { kind: 'making', result: res, progress: 0, step: null } : { kind: 'done', version: res.version });
    } catch (err) {
      setError(errorText(err));
      setPhase({ kind: 'plan', plan: p });
    }
  };

  const answer = (ok: boolean) => {
    costAsk?.answer(ok);
    setCostAsk(null);
  };

  const title = presetOps ? t('webStudioReview.apply.fixTitle') : t('webStudioReview.apply.title');
  const vn = (v: StudioVersion | null | undefined) => v?.number;

  return (
    <>
      <Modal opened={opened} onClose={onClose} title={title} size="lg" centered fullScreen={phone}>
        {phase.kind === 'planning' && (
          <Group gap="sm" py="lg" justify="center">
            <Loader size="sm" />
            <Text size="sm">{t('webStudioReview.apply.planning')}</Text>
          </Group>
        )}

        {phase.kind === 'planFailed' && (
          <Stack gap="sm">
            <Alert color="danger" variant="light" icon={<IconAlertTriangle size={16} />}>
              {t('webStudioReview.apply.planFailed', { error: phase.error })}
            </Alert>
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                {t('webStudioReview.apply.close')}
              </Button>
              <Button onClick={() => void plan()}>{t('webStudioReview.apply.retry')}</Button>
            </Group>
          </Stack>
        )}

        {(phase.kind === 'plan' || phase.kind === 'applying') && (
          <PlanView
            plan={phase.plan}
            on={on}
            setOn={setOn}
            busy={phase.kind === 'applying'}
            error={error}
            numberOf={numberOf}
            timeline={timeline}
            onCancel={onClose}
            onApply={() => void apply(phase.plan)}
          />
        )}

        {phase.kind === 'making' && (
          <Stack gap="sm" py="sm">
            <Group gap="sm">
              <IconSparkles size={20} />
              <Text fw={600}>
                {vn(phase.result.version)
                  ? t('webStudioReview.apply.making', { n: vn(phase.result.version)! })
                  : t('webStudioReview.apply.makingAny')}
              </Text>
            </Group>
            <Progress
              value={Math.round(phase.progress <= 1 ? phase.progress * 100 : phase.progress)}
              animated
              striped
            />
            {phase.step && (
              <Text size="xs" c="dimmed">
                {t(`webStudioProcess.step.${phase.step}` as AppKey)}
              </Text>
            )}
            {phase.result.regenerated.length > 0 && (
              <Text size="xs" c="dimmed">
                {t('webStudioReview.apply.scenes', {
                  n: phase.result.regenerated.filter((r) => r.status === 'generating' || r.status === 'planned').length,
                })}
              </Text>
            )}
            {[phase.result.previewNote, ...phase.result.notes, ...phase.result.warnings]
              .filter((x): x is string => !!x)
              .map((x, i) => (
                <Text key={i} size="xs" c="dimmed">
                  {x}
                </Text>
              ))}
            {phase.result.regenerated
              .filter((r) => r.status === 'failed')
              .map((r) => (
                <Alert key={r.brollId} color="danger" variant="light">
                  {t('webStudioReview.apply.sceneFailed', { error: r.error ?? '' })}
                </Alert>
              ))}
            <Text size="xs" c="dimmed">
              {t('webStudioReview.apply.makingHelp')}
            </Text>
            {error !== null && (
              <Alert color="danger" variant="light">
                {t('webStudioReview.apply.failed', { error })}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                {t('webStudioReview.apply.close')}
              </Button>
            </Group>
          </Stack>
        )}

        {phase.kind === 'done' && (
          <Stack gap="sm" py="sm" align="center">
            <IconCircleCheck size={40} color={cssVar.status.success.fg} />
            <Text fw={700}>
              {vn(phase.version)
                ? t('webStudioReview.apply.done', { n: vn(phase.version)! })
                : t('webStudioReview.apply.doneAny')}
            </Text>
            <Text size="sm" c="dimmed" ta="center">
              {t('webStudioReview.apply.doneHelp')}
            </Text>
            <Button onClick={onClose}>
              {vn(phase.version) ? t('webStudioReview.apply.watch', { n: vn(phase.version)! }) : t('webStudioReview.apply.close')}
            </Button>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!costAsk} onClose={() => answer(false)} title={t('webStudioReview.apply.costTitle')} centered size="sm">
        <Stack gap="md">
          <Text size="sm">{t('webStudioReview.apply.costBody', { cost: creditCost(costAsk?.usd ?? 0) })}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => answer(false)}>
              {t('webStudioReview.compose.cancel')}
            </Button>
            <Button onClick={() => answer(true)}>
              {t('webStudioReview.apply.costConfirm', { cost: creditCost(costAsk?.usd ?? 0) })}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

const POLL_MS = 5000;

function PlanView({
  plan,
  on,
  setOn,
  busy,
  error,
  numberOf,
  timeline,
  onCancel,
  onApply,
}: {
  plan: StudioRevisionPlan;
  on: boolean[];
  setOn: (v: boolean[]) => void;
  busy: boolean;
  error: string | null;
  numberOf: Map<string, number>;
  timeline?: OpTimelineView | null;
  onCancel: () => void;
  onApply: () => void;
}) {
  const { t } = useT();
  const { cost: creditCost, rate: creditRate } = useCreditText();
  const totals = planTotals(plan.items, on);
  // Items priced only in USD count in the total too (as credits, rounded up).
  const totalCredits = Math.round((totals.credits + (creditsForUsd(totals.usd, creditRate) ?? 0)) * 100) / 100;
  const chosen = on.filter(Boolean).length;
  if (!plan.items.length)
    return (
      <Stack gap="sm">
        <Alert color="warning" variant="light">
          {t('webStudioReview.apply.nothing')}
        </Alert>
        {plan.notes.map((n, i) => (
          <Text key={i} size="sm" c="dimmed">
            {n}
          </Text>
        ))}
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {t('webStudioReview.apply.close')}
          </Button>
        </Group>
      </Stack>
    );
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {t('webStudioReview.apply.intro')}
      </Text>
      <Stack gap={6}>
        {plan.items.map((it, i) => {
          const label = describeOp(t, it.op, timeline, it.toolLabel);
          const nums = opCommentIds(it.op)
            .map((id) => numberOf.get(id))
            .filter((n): n is number => !!n);
          return (
            <Paper key={i} withBorder radius="md" p="xs">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <Checkbox
                  mt={2}
                  checked={!!on[i]}
                  disabled={busy || !it.available}
                  aria-label={label}
                  onChange={(e) => {
                    const next = [...on];
                    next[i] = e.currentTarget.checked;
                    setOn(next);
                  }}
                />
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={600}>
                    {label}
                  </Text>
                  {it.op.reason && (
                    <Text size="xs" c="dimmed">
                      {it.op.reason}
                    </Text>
                  )}
                  {nums.length > 0 && (
                    <Text size="xs" c="dimmed">
                      {t('webStudioReview.apply.forComments', { list: nums.join(', ') })}
                    </Text>
                  )}
                  {!it.available && (
                    <Text size="xs" c="danger">
                      {t('webStudioReview.apply.unavailable', { reason: it.unavailableReason ?? '' })}
                    </Text>
                  )}
                </Stack>
                <Badge variant="light" color={it.credits > 0 || it.usd > 0 ? 'warning' : 'success'} style={{ flexShrink: 0 }}>
                  {it.credits > 0
                    ? t('webStudioReview.apply.credits', { n: it.credits })
                    : it.usd > 0
                      ? creditCost(it.usd)
                      : t('webStudioReview.apply.free')}
                </Badge>
              </Group>
            </Paper>
          );
        })}
      </Stack>
      {plan.notes.length > 0 && (
        <Alert variant="light" color="primary" title={t('webStudioReview.apply.notes')}>
          <Stack gap={4}>
            {plan.notes.map((n, i) => (
              <Text key={i} size="sm">
                {n}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}
      {plan.warnings.map((w, i) => (
        <Text key={i} size="xs" c="warning">
          {w}
        </Text>
      ))}
      {plan.spendBlocked && (
        <Alert color="warning" variant="light">
          {plan.spendBlocked}
        </Alert>
      )}
      {totals.paid > 0 && (
        <Text size="xs" c="warning">
          {t('webStudioReview.apply.paidWarn', { n: totals.paid })}
        </Text>
      )}
      {error !== null && (
        <Alert color="danger" variant="light">
          {t('webStudioReview.apply.failed', { error })}
        </Alert>
      )}
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text size="sm" fw={600}>
          {t('webStudioReview.apply.total', { n: totalCredits })}
        </Text>
        <Group gap="xs">
          <Button variant="default" onClick={onCancel} disabled={busy}>
            {t('webStudioReview.compose.cancel')}
          </Button>
          <Button loading={busy} disabled={!chosen} onClick={onApply}>
            {totalCredits > 0
              ? t('webStudioReview.apply.confirm', { n: totalCredits })
              : t('webStudioReview.apply.confirmFree')}
          </Button>
        </Group>
      </Group>
    </Stack>
  );
}
