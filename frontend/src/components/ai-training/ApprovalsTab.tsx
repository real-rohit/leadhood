'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconClock, IconMessages, IconPencil, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { TeamService } from '@/services/team.service';
import { useAuthStore } from '@/store/auth.store';
import {
  LEARNING_QUERY_KEY,
  LearningApi,
  messageText,
  splitCorrected,
  type ApproveBody,
  type Candidate,
  type Conflict,
  type LearningStatus,
  type Playbook,
} from './learning-api';
import { classColor, classLabel, fmtDate, kindLabel, riskColor, riskLabel, roleLabel, sourceLabel, tk, whenChips } from './training-text';

const OPEN = ['pending_approval', 'deferred', 'conflict'];
const DECIDED = ['approved', 'rejected'];

export interface OpenChat {
  conversationId: string;
  messageId?: string | null;
}

/** Needs your approval: open changes, questions where two instructions disagree, and what was decided. */
export function ApprovalsTab({ status, onOpenChat }: { status: LearningStatus; onOpenChat: (c: OpenChat) => void }) {
  const { t } = useT();
  const [view, setView] = useState<'open' | 'decided'>('open');
  const open = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'candidates', 'open'], queryFn: () => LearningApi.candidates(OPEN) });
  const decided = useQuery({
    queryKey: [...LEARNING_QUERY_KEY, 'candidates', 'decided'],
    queryFn: () => LearningApi.candidates(DECIDED),
    enabled: view === 'decided',
  });
  const conflicts = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'conflicts'], queryFn: LearningApi.conflicts });
  const playbook = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'playbook'], queryFn: LearningApi.playbook });
  const team = useQuery({ queryKey: ['team', 'users'], queryFn: TeamService.listUsers, retry: false, staleTime: 300_000 });
  const names = useMemo(() => new Map((team.data ?? []).map((u) => [u.id, u.name])), [team.data]);

  const loading = open.isLoading || conflicts.isLoading;
  const error = open.error || conflicts.error;

  const list = open.data ?? [];
  const waiting = list.filter((c) => c.status !== 'conflict');
  const byId = new Map(list.map((c) => [c.id, c]));

  return (
    <Stack gap="lg">
      <SegmentedControl
        w="fit-content"
        value={view}
        onChange={(v) => setView(v as 'open' | 'decided')}
        data={[
          { value: 'open', label: t('webAiTraining.approvals.open', { n: waiting.length + (conflicts.data?.length ?? 0) }) },
          { value: 'decided', label: t('webAiTraining.approvals.decided') },
        ]}
      />

      {view === 'open' && loading && <Loading />}
      {view === 'open' && error && <LoadError error={error} onRetry={() => { open.refetch(); conflicts.refetch(); }} />}

      {view === 'open' && !loading && !error && (
        <>
          {(conflicts.data ?? []).length > 0 && (
            <Stack gap="sm">
              <Text fw={600}>{t('webAiTraining.conflict.title')}</Text>
              {(conflicts.data ?? []).map((c) => (
                <ConflictCard key={c.id} conflict={c} candidate={byId.get(c.candidateId)} playbook={playbook.data} status={status} />
              ))}
            </Stack>
          )}
          {waiting.length === 0 && (conflicts.data ?? []).length === 0 ? (
            <Card withBorder radius="md" p="lg">
              <Text fw={600}>{t('webAiTraining.approvals.emptyTitle')}</Text>
              <Text size="sm" c="dimmed" mt={4}>{t('webAiTraining.approvals.emptyBody')}</Text>
            </Card>
          ) : (
            <Stack gap="sm">
              {waiting.map((c) => (
                <CandidateCard key={c.id} c={c} status={status} names={names} playbook={playbook.data} onOpenChat={onOpenChat} />
              ))}
            </Stack>
          )}
        </>
      )}

      {view === 'decided' && decided.isLoading && <Loading />}
      {view === 'decided' && decided.error && <LoadError error={decided.error} onRetry={() => decided.refetch()} />}
      {view === 'decided' && decided.isSuccess && (
        decided.data.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webAiTraining.approvals.noDecided')}</Text>
        ) : (
          <Stack gap="sm">
            {decided.data.map((c) => (
              <CandidateCard key={c.id} c={c} status={status} names={names} playbook={playbook.data} onOpenChat={onOpenChat} readOnly />
            ))}
          </Stack>
        )
      )}
    </Stack>
  );
}

function Loading() {
  const { t } = useT();
  return (
    <Group gap="sm">
      <Loader size="sm" />
      <Text c="dimmed" size="sm">{t('webAiTraining.approvals.loading')}</Text>
    </Group>
  );
}

function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useT();
  return (
    <Alert color="danger" variant="light" title={t('webAiTraining.approvals.loadError')}>
      <Stack gap="xs">
        <Text size="sm">{readableApiErrorMessage(error)}</Text>
        <Button size="xs" variant="light" w="fit-content" onClick={onRetry}>{t('webAiTraining.common.retry')}</Button>
      </Stack>
    </Alert>
  );
}

function personName(t: ReturnType<typeof useT>['t'], names: Map<string, string>, kind: string, id: string | null, role: string | null) {
  if (kind === 'ai') return t('webAiTraining.who.ai');
  if (kind === 'system') return t('webAiTraining.who.system');
  const n = id ? names.get(id) : null;
  const r = roleLabel(t, role);
  return n ? (r ? `${n} (${r})` : n) : r || t('webAiTraining.who.someone');
}

function CandidateCard({
  c,
  status,
  names,
  playbook,
  onOpenChat,
  readOnly,
}: {
  c: Candidate;
  status: LearningStatus;
  names: Map<string, string>;
  playbook?: Playbook;
  onOpenChat: (o: OpenChat) => void;
  readOnly?: boolean;
}) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'approve' | 'edit' | 'reject' | 'later' | null>(null);
  const p = c.proposal ?? {};
  const { why, corrected } = splitCorrected(c.inputText);
  const conv = c.evidence.find((e) => e.kind === 'conversation')?.id ?? null;
  const msg = c.evidence.find((e) => e.kind === 'message')?.id ?? null;
  const otherEvidence = c.evidence.filter((e) => e.kind !== 'conversation' && e.kind !== 'message');
  const tested = c.decisions.find((d) => d.evaluationId);
  const edit = c.decisions.find((d) => d.decision === 'edited' && d.edit);
  const finalDecision = [...c.decisions].reverse().find((d) => d.decision !== 'edited');
  const mayDecide0 = status.on && (c.whoCanApprove === 'owner' ? status.can.decideOwnerItems : status.can.decideAdminItems);
  const meId = useAuthStore((s) => s.userProfile?.id ?? null);
  // The server never lets someone approve their own proposal (the owner confirming their own teaching aside).
  const selfProposed = !!meId && c.proposerId === meId && status.role !== 'owner' && c.learningClass !== 'fact';
  const mayDecide = mayDecide0 && !selfProposed;
  const blockedReason = selfProposed
    ? t('webAiTraining.approvals.notOwn')
    : !status.on
    ? t('webAiTraining.off.short')
    : c.whoCanApprove === 'owner'
      ? t('webAiTraining.approvals.ownerOnly')
      : t('webAiTraining.approvals.ownerAdminOnly');

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap={6} wrap="wrap">
            <Badge variant="light" color={classColor[c.learningClass]} tt="none">{classLabel(t, c.learningClass)}</Badge>
            {p.kind && <Badge variant="outline" color="neutral" tt="none">{kindLabel(t, p.kind)}</Badge>}
            <Badge variant="dot" color={riskColor(c.riskTier)} tt="none">{riskLabel(t, c.riskTier)}</Badge>
            {c.status === 'deferred' && (
              <Badge variant="light" color="neutral" tt="none" leftSection={<IconClock size={10} />}>
                {t('webAiTraining.approvals.later', { date: fmtDate(c.reviewAt, locale) })}
              </Badge>
            )}
            {c.status === 'approved' && <Badge color="success" variant="light" tt="none">{t('webAiTraining.status.approved')}</Badge>}
            {c.status === 'rejected' && <Badge color="danger" variant="light" tt="none">{t('webAiTraining.status.rejected')}</Badge>}
          </Group>
          <Text size="xs" c="dimmed">
            {t('webAiTraining.approvals.from', {
              source: sourceLabel(t, c.source),
              who: personName(t, names, c.proposerKind, c.proposerId, c.proposerRole),
              date: fmtDate(c.createdAt, locale),
            })}
          </Text>
        </Group>

        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
          <Paper withBorder p="sm" radius="sm" bg="var(--color-bg-subtle)">
            <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.noticed')}</Text>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} lineClamp={8}>{why}</Text>
            {c.note && <Text size="xs" c="dimmed" mt={6} style={{ whiteSpace: 'pre-wrap' }}>{c.note}</Text>}
          </Paper>
          <Paper withBorder p="sm" radius="sm">
            <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.wants')}</Text>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{p.doText}</Text>
            {c.learningClass === 'briefing_edit' && p.briefingEdit ? (
              <Stack gap={4} mt={6}>
                <Text size="xs" c="dimmed">
                  {p.briefingEdit.target === 'handbook' ? t('webBrainEditor.editOfTopic', { topic: p.briefingEdit.topic ?? '' }) : t('webBrainEditor.editOfBriefing')}
                </Text>
                <Paper withBorder p="xs" radius="sm" bg="var(--mantine-color-danger-light)">
                  <Text size="xs" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} lineClamp={10}>{p.briefingEdit.before || t('webBrainEditor.nothingBefore')}</Text>
                </Paper>
                <Paper withBorder p="xs" radius="sm" bg="var(--mantine-color-success-light)">
                  <Text size="xs" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} lineClamp={10}>{p.briefingEdit.after}</Text>
                </Paper>
              </Stack>
            ) : null}
            <Group gap={4} mt={6} wrap="wrap">
              {(whenChips(t, p.when).length ? whenChips(t, p.when) : [t('webAiTraining.understood.always')]).map((x) => (
                <Badge key={x} size="xs" variant="light" color="neutral" tt="none">{x}</Badge>
              ))}
            </Group>
          </Paper>
        </SimpleGrid>

        {(corrected || edit) && (
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            {corrected && (
              <>
                <Paper withBorder p="sm" radius="sm">
                  <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.before')}</Text>
                  {conv ? (
                    <Stack gap={4} align="flex-start">
                      {msg && <OriginalReply conversationId={conv} messageId={msg} />}
                      <Button size="compact-xs" variant="subtle" onClick={() => onOpenChat({ conversationId: conv, messageId: msg })}>
                        {t('webAiTraining.approvals.seeOriginal')}
                      </Button>
                    </Stack>
                  ) : (
                    <Text size="xs" c="dimmed">{t('webAiTraining.approvals.noOriginal')}</Text>
                  )}
                </Paper>
                <Paper withBorder p="sm" radius="sm" style={{ borderColor: 'var(--color-status-success-fg)' }}>
                  <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.after')}</Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{corrected}</Text>
                </Paper>
              </>
            )}
            {!corrected && edit && (
              <>
                <Paper withBorder p="sm" radius="sm">
                  <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.editBefore')}</Text>
                  <Text size="sm">{String(edit.edit?.before?.doText ?? '')}</Text>
                </Paper>
                <Paper withBorder p="sm" radius="sm">
                  <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.approvals.editAfter')}</Text>
                  <Text size="sm">{String(edit.edit?.after?.doText ?? '')}</Text>
                </Paper>
              </>
            )}
          </SimpleGrid>
        )}

        <Group gap="md" wrap="wrap">
          {conv ? (
            <Button
              size="compact-sm"
              variant="light"
              leftSection={<IconMessages size={14} />}
              onClick={() => onOpenChat({ conversationId: conv, messageId: msg })}
            >
              {t('webAiTraining.approvals.evidenceChat')}
            </Button>
          ) : (
            <Text size="xs" c="dimmed">{t('webAiTraining.approvals.noChat')}</Text>
          )}
          {otherEvidence.length > 0 && (
            <Text size="xs" c="dimmed">{t('webAiTraining.approvals.otherEvidence', { n: otherEvidence.length })}</Text>
          )}
          {tested ? (
            <Button component={Link} href="/dashboard/ai-tests" size="compact-sm" variant="subtle">
              {t('webAiTraining.approvals.tested')}
            </Button>
          ) : (
            <Text size="xs" c="dimmed">{t('webAiTraining.approvals.notTested')}</Text>
          )}
        </Group>

        {readOnly || c.status === 'approved' || c.status === 'rejected' ? (
          finalDecision && (
            <Text size="xs" c="dimmed">
              {t('webAiTraining.approvals.decidedBy', {
                decision: tk(t, `webAiTraining.decision.${['approved', 'rejected', 'deferred', 'auto_rejected', 'auto_approved'].includes(finalDecision.decision) ? finalDecision.decision : 'approved'}`),
                who: personName(t, names, finalDecision.deciderKind, finalDecision.deciderId, finalDecision.deciderRole),
                date: fmtDate(finalDecision.at, locale),
              })}
              {finalDecision.reason ? ` · ${finalDecision.reason}` : ''}
            </Text>
          )
        ) : (
          <Stack gap={6}>
            <Text size="xs" c="dimmed">
              {c.whoCanApprove === 'owner' ? t('webAiTraining.understood.ownerApproves') : t('webAiTraining.understood.adminApproves')}
              {selfProposed ? ` ${t('webAiTraining.approvals.notOwn')}` : ''}
            </Text>
            <Group gap="xs" wrap="wrap">
              <Tooltip label={blockedReason} disabled={mayDecide}>
                <Button size="sm" leftSection={<IconCheck size={14} />} disabled={!mayDecide} onClick={() => setMode('approve')}>
                  {t('webAiTraining.approvals.approve')}
                </Button>
              </Tooltip>
              <Button size="sm" variant="light" leftSection={<IconPencil size={14} />} disabled={!mayDecide} onClick={() => setMode('edit')}>
                {t('webAiTraining.approvals.editApprove')}
              </Button>
              <Button size="sm" variant="light" color="danger" leftSection={<IconX size={14} />} disabled={!mayDecide} onClick={() => setMode('reject')}>
                {t('webAiTraining.approvals.reject')}
              </Button>
              <Button size="sm" variant="subtle" color="neutral" leftSection={<IconClock size={14} />} disabled={!mayDecide} onClick={() => setMode('later')}>
                {t('webAiTraining.approvals.laterButton')}
              </Button>
            </Group>
          </Stack>
        )}
      </Stack>

      <DecideModal
        mode={mode}
        candidate={c}
        playbook={playbook}
        onClose={() => setMode(null)}
        onDone={() => {
          setMode(null);
          qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
        }}
      />
    </Card>
  );
}

/** The AI reply a fixed reply replaces (same cached query as the chat drawer). */
function OriginalReply({ conversationId, messageId }: { conversationId: string; messageId: string }) {
  const q = useQuery({
    queryKey: [...LEARNING_QUERY_KEY, 'chat', conversationId],
    queryFn: () => LearningApi.messages(conversationId),
    staleTime: 300_000,
  });
  const m = q.data?.find((x) => x.id === messageId);
  if (q.isLoading) return <Loader size="xs" />;
  if (!m) return null;
  return (
    <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} lineClamp={6}>
      {messageText(m.content)}
    </Text>
  );
}

function DecideModal({
  mode,
  candidate,
  playbook,
  onClose,
  onDone,
}: {
  mode: 'approve' | 'edit' | 'reject' | 'later' | null;
  candidate: Candidate;
  playbook?: Playbook;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useT();
  const [doText, setDoText] = useState(candidate.proposal?.doText ?? '');
  const [rollout, setRollout] = useState<'live' | '10'>('live');
  const [retireId, setRetireId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('7');
  const [result, setResult] = useState<string | null>(null);
  const full = !!playbook && playbook.activeCount >= playbook.cap && candidate.learningClass !== 'fact' && candidate.learningClass !== 'policy';

  const m = useMutation({
    mutationFn: async () => {
      if (mode === 'reject') return LearningApi.reject(candidate.id, reason.trim() || undefined);
      if (mode === 'later') {
        const d = new Date(Date.now() + Number(days) * 86_400_000);
        return LearningApi.defer(candidate.id, d.toISOString());
      }
      const body: ApproveBody = { rollout: rollout === 'live' ? 'live' : 10 };
      if (mode === 'edit' && doText.trim() !== (candidate.proposal?.doText ?? '')) body.edit = { doText: doText.trim() };
      if (retireId) body.retireItemId = retireId;
      if (reason.trim()) body.reason = reason.trim();
      return LearningApi.approve(candidate.id, body);
    },
    onSuccess: (r: any) => {
      const outcome = r?.outcome as string | undefined;
      if (outcome === 'conflict' || outcome === 'blocked_by_higher_authority') setResult(outcome);
      else onDone();
    },
  });

  const title =
    mode === 'reject'
      ? t('webAiTraining.approvals.rejectTitle')
      : mode === 'later'
        ? t('webAiTraining.approvals.laterTitle')
        : mode === 'edit'
          ? t('webAiTraining.approvals.editTitle')
          : t('webAiTraining.approvals.approveTitle');

  return (
    <Modal opened={!!mode} onClose={onClose} title={title}>
      <Stack gap="sm">
        {mode === 'edit' && (
          <Textarea label={t('webAiTraining.understood.doText')} autosize minRows={3} value={doText} onChange={(e) => setDoText(e.currentTarget.value)} />
        )}
        {(mode === 'approve' || mode === 'edit') && (
          <>
            {mode === 'approve' && <Text size="sm">“{candidate.proposal?.doText}”</Text>}
            {candidate.learningClass !== 'fact' && candidate.learningClass !== 'policy' && (
              <Select
                label={t('webAiTraining.approvals.rollout')}
                value={rollout}
                onChange={(v) => setRollout((v as 'live' | '10') ?? 'live')}
                allowDeselect={false}
                data={[
                  { value: 'live', label: t('webAiTraining.approvals.rolloutAll') },
                  { value: '10', label: t('webAiTraining.approvals.rollout10') },
                ]}
              />
            )}
            {full && (
              <Select
                label={t('webAiTraining.approvals.retireToFit')}
                description={t('webAiTraining.approvals.retireToFitHelp', { cap: playbook!.cap })}
                value={retireId}
                onChange={setRetireId}
                searchable
                data={playbook!.items.map((i) => ({ value: i.id, label: i.doText.slice(0, 120) }))}
              />
            )}
            {candidate.learningClass === 'policy' && <Alert color="info" variant="light">{t('webAiTraining.understood.policyNote')}</Alert>}
          </>
        )}
        {mode === 'later' && (
          <Select
            label={t('webAiTraining.approvals.laterWhen')}
            value={days}
            onChange={(v) => setDays(v ?? '7')}
            allowDeselect={false}
            data={[
              { value: '1', label: t('webAiTraining.approvals.laterTomorrow') },
              { value: '7', label: t('webAiTraining.approvals.laterWeek') },
              { value: '30', label: t('webAiTraining.approvals.laterMonth') },
            ]}
          />
        )}
        {mode !== 'later' && (
          <Textarea label={t('webAiTraining.common.reasonOptional')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
        )}
        {m.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(m.error)}</Alert>}
        {result && <Alert color="warning" variant="light">{tk(t, `webAiTraining.result.${result}`)}</Alert>}
        <Group justify="flex-end">
          <Button variant="subtle" color="neutral" onClick={result ? onDone : onClose}>
            {result ? t('webAiTraining.common.close') : t('webAiTraining.common.cancel')}
          </Button>
          {!result && (
            <Button
              color={mode === 'reject' ? 'danger' : undefined}
              loading={m.isPending}
              disabled={(mode === 'edit' && !doText.trim()) || (full && (mode === 'approve' || mode === 'edit') && !retireId)}
              onClick={() => m.mutate()}
            >
              {mode === 'reject'
                ? t('webAiTraining.approvals.reject')
                : mode === 'later'
                  ? t('webAiTraining.approvals.laterButton')
                  : t('webAiTraining.approvals.approve')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

function ConflictCard({
  conflict,
  candidate,
  playbook,
  status,
}: {
  conflict: Conflict;
  candidate?: Candidate;
  playbook?: Playbook;
  status: LearningStatus;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const existing = playbook?.items.find((i) => i.id === conflict.activeItemId);
  const m = useMutation({
    mutationFn: (d: 'keep_existing' | 'use_new' | 'both') => LearningApi.resolveConflict(conflict.id, d),
    onSuccess: () => qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY }),
  });
  const may = status.on && status.can.decideOwnerItems;
  return (
    <Card withBorder radius="md" p="md" style={{ borderColor: 'var(--color-status-warning-fg)' }}>
      <Stack gap="sm">
        <Text size="sm" fw={600}>{t('webAiTraining.conflict.question')}</Text>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
          <Paper withBorder p="sm" radius="sm">
            <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.conflict.existing')}</Text>
            <Text size="sm">{existing?.doText ?? t('webAiTraining.conflict.missing')}</Text>
          </Paper>
          <Paper withBorder p="sm" radius="sm">
            <Text size="xs" fw={600} c="dimmed" mb={4}>{t('webAiTraining.conflict.incoming')}</Text>
            <Text size="sm">{candidate?.proposal?.doText ?? t('webAiTraining.conflict.missing')}</Text>
          </Paper>
        </SimpleGrid>
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>{conflict.question}</Text>
        {m.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(m.error)}</Alert>}
        <Group gap="xs" wrap="wrap">
          <Button size="sm" variant="light" disabled={!may} loading={m.isPending && m.variables === 'keep_existing'} onClick={() => m.mutate('keep_existing')}>
            {t('webAiTraining.conflict.keep')}
          </Button>
          <Button size="sm" variant="light" disabled={!may} loading={m.isPending && m.variables === 'use_new'} onClick={() => m.mutate('use_new')}>
            {t('webAiTraining.conflict.useNew')}
          </Button>
          <Button size="sm" variant="subtle" disabled={!may} loading={m.isPending && m.variables === 'both'} onClick={() => m.mutate('both')}>
            {t('webAiTraining.conflict.both')}
          </Button>
          {!may && <Text size="xs" c="dimmed">{t('webAiTraining.approvals.ownerOnly')}</Text>}
        </Group>
      </Stack>
    </Card>
  );
}
