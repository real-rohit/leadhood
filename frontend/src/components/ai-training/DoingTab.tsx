'use client';

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Slider,
  Stack,
  Table,
  Text,
  Textarea,
} from '@mantine/core';
import { IconArrowBackUp, IconInfoCircle } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { TeamService } from '@/services/team.service';
import { LEARNING_QUERY_KEY, LearningApi, type AgentVersion, type LearningStatus, type VersionStats } from './learning-api';
import { fmtDate, tk } from './training-text';

const STATUS_COLOR: Record<AgentVersion['status'], string> = { live: 'success', shadow: 'info', draft: 'neutral', retired: 'neutral' };
const scoreColor = (s: number | null) => (s == null ? 'neutral' : s >= 70 ? 'success' : s >= 50 ? 'warning' : 'danger');
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : '–');

/** How it is doing: versions (who approved, test score, rollout, rollback) and ledger counts per version. */
export function DoingTab({ status }: { status: LearningStatus }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const versions = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'versions'], queryFn: LearningApi.versions });
  const stats = useQuery({ queryKey: [...LEARNING_QUERY_KEY, 'stats'], queryFn: LearningApi.stats });
  const team = useQuery({ queryKey: ['team', 'users'], queryFn: TeamService.listUsers, retry: false, staleTime: 300_000 });
  const names = useMemo(() => new Map((team.data ?? []).map((u) => [u.id, u.name])), [team.data]);
  const [rollbackTo, setRollbackTo] = useState<AgentVersion | null>(null);
  const [reason, setReason] = useState('');
  const [percent, setPercent] = useState<number | null>(null);
  const [confirmRollout, setConfirmRollout] = useState(false);

  const invalidate = () => qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
  const rollback = useMutation({
    mutationFn: () => LearningApi.rollback((rollbackTo as AgentVersion).id, reason.trim() || undefined),
    onSuccess: () => {
      setRollbackTo(null);
      setReason('');
      invalidate();
    },
  });
  const rollout = useMutation({
    mutationFn: (p: number) => LearningApi.setRollout(p),
    onSuccess: () => {
      setConfirmRollout(false);
      setPercent(null);
      invalidate();
    },
  });
  const promote = useMutation({ mutationFn: (v: AgentVersion) => LearningApi.promote(v.id, 10), onSuccess: invalidate });

  if (versions.isLoading)
    return (
      <Group gap="sm">
        <Loader size="sm" />
        <Text c="dimmed" size="sm">{t('webAiTraining.doing.loading')}</Text>
      </Group>
    );
  if (versions.isError)
    return (
      <Alert color="danger" variant="light" title={t('webAiTraining.doing.loadError')}>
        <Stack gap="xs">
          <Text size="sm">{readableApiErrorMessage(versions.error)}</Text>
          <Button size="xs" variant="light" w="fit-content" onClick={() => versions.refetch()}>{t('webAiTraining.common.retry')}</Button>
        </Stack>
      </Alert>
    );

  const list = versions.data ?? [];
  if (!list.length)
    return (
      <Card withBorder radius="md" p="lg">
        <Text fw={600}>{t('webAiTraining.knows.noVersionTitle')}</Text>
        <Text size="sm" c="dimmed" mt={4}>{t('webAiTraining.doing.empty')}</Text>
      </Card>
    );

  const live = list.find((v) => v.status === 'live') ?? null;
  const shown = percent ?? live?.rolloutPercent ?? 100;
  const who = (id: string | null, kind?: string) =>
    kind === 'system' && !id ? t('webAiTraining.who.system') : kind === 'ai' ? t('webAiTraining.who.ai') : id ? names.get(id) ?? t('webAiTraining.who.someone') : '–';
  const statsById = new Map((stats.data?.versions ?? []).map((s) => [s.versionId, s]));

  return (
    <Stack gap="lg">
      {live && (
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap">
              <div>
                <Text fw={600}>{t('webAiTraining.doing.liveTitle', { n: live.versionNo })}</Text>
                <Text size="xs" c="dimmed">
                  {live.rolloutPercent < 100
                    ? t('webAiTraining.doing.livePartial', { pct: live.rolloutPercent })
                    : t('webAiTraining.doing.liveAll')}
                </Text>
              </div>
              <Badge color={scoreColor(live.evalScore)} variant="light" tt="none">
                {live.evalScore == null ? t('webAiTraining.doing.noScore') : t('webAiTraining.doing.score', { n: Math.round(live.evalScore) })}
              </Badge>
            </Group>
            {status.can.manageVersions && (
              <>
                <Text size="sm" fw={500}>{t('webAiTraining.doing.rollout')}</Text>
                <Slider
                  min={1}
                  max={100}
                  step={1}
                  value={shown}
                  onChange={setPercent}
                  marks={[{ value: 10, label: '10%' }, { value: 50, label: '50%' }, { value: 100, label: '100%' }]}
                  mb="lg"
                />
                <Group gap="sm">
                  <Button size="sm" disabled={percent == null || percent === live.rolloutPercent} onClick={() => setConfirmRollout(true)}>
                    {t('webAiTraining.doing.saveRollout', { pct: shown })}
                  </Button>
                  <Text size="xs" c="dimmed">{t('webAiTraining.doing.rolloutHelp')}</Text>
                </Group>
              </>
            )}
          </Stack>
        </Card>
      )}

      <Stack gap="xs">
        <Text fw={600}>{t('webAiTraining.doing.history')}</Text>
        <Card withBorder radius="md" p={0}>
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webAiTraining.doing.col.version')}</Table.Th>
                  <Table.Th>{t('webAiTraining.doing.col.change')}</Table.Th>
                  <Table.Th>{t('webAiTraining.doing.col.approvedBy')}</Table.Th>
                  <Table.Th>{t('webAiTraining.doing.col.score')}</Table.Th>
                  <Table.Th>{t('webAiTraining.doing.col.live')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {list.map((v) => (
                  <Table.Tr key={v.id}>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={600}>v{v.versionNo}</Text>
                        <Badge size="sm" variant="light" color={STATUS_COLOR[v.status]} tt="none">
                          {tk(t, `webAiTraining.versionStatus.${v.status}`)}
                          {v.status === 'live' && v.rolloutPercent < 100 ? ` · ${v.rolloutPercent}%` : ''}
                        </Badge>
                        {live && live.rolloutPercent < 100 && live.fallbackVersionId === v.id && (
                          <Badge size="sm" variant="light" color="info" tt="none">
                            {t('webAiTraining.doing.fallback', { pct: 100 - live.rolloutPercent })}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td maw={320}>
                      <Text size="sm" lineClamp={2}>{v.changeSummary || t('webAiTraining.doing.noSummary')}</Text>
                      <Text size="xs" c="dimmed">{t('webAiTraining.doing.contents', { items: v.activeItemCount, facts: v.businessFactCount })}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{who(v.approverId ?? v.authorId, v.approverId ? undefined : v.authorKind)}</Text>
                      <Text size="xs" c="dimmed">{fmtDate(v.createdAt, locale)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={scoreColor(v.evalScore)} tt="none">
                        {v.evalScore == null ? t('webAiTraining.doing.notTested') : Math.round(v.evalScore)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {v.wentLiveAt ? `${fmtDate(v.wentLiveAt, locale)} → ${v.retiredAt ? fmtDate(v.retiredAt, locale) : t('webAiTraining.doing.now')}` : '–'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {status.can.manageVersions && v.status === 'retired' && live && (
                        <Button size="compact-xs" variant="subtle" leftSection={<IconArrowBackUp size={12} />} onClick={() => setRollbackTo(v)}>
                          {t('webAiTraining.doing.rollback')}
                        </Button>
                      )}
                      {status.can.manageVersions && v.status === 'shadow' && (
                        <Button size="compact-xs" variant="subtle" loading={promote.isPending} onClick={() => promote.mutate(v)}>
                          {t('webAiTraining.doing.promote')}
                        </Button>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
        {promote.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(promote.error)}</Alert>}
      </Stack>

      <Stack gap="xs">
        <Text fw={600}>{t('webAiTraining.doing.resultsTitle')}</Text>
        <Text size="xs" c="dimmed">{t('webAiTraining.doing.resultsHelp')}</Text>
        {stats.isLoading && <Loader size="sm" />}
        {stats.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(stats.error)}</Alert>}
        {stats.isSuccess && (
          <Card withBorder radius="md" p={0}>
            <Table.ScrollContainer minWidth={720}>
              <Table verticalSpacing="sm" horizontalSpacing="md">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAiTraining.doing.col.version')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.replies')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.takeovers')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.guardHits')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.visits')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.sales')}</Table.Th>
                    <Table.Th>{t('webAiTraining.doing.col.repeated')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {list.map((v) => (
                    <StatsRow key={v.id} v={v} s={statsById.get(v.id)} min={stats.data.minAiReplies} />
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        )}
        <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
          {t('webAiTraining.doing.customerTypeLater')}
        </Alert>
      </Stack>

      <Modal opened={!!rollbackTo} onClose={() => setRollbackTo(null)} title={t('webAiTraining.doing.rollbackTitle', { n: rollbackTo?.versionNo ?? '' })}>
        <Stack gap="sm">
          <Text size="sm">{t('webAiTraining.doing.rollbackBody', { from: live?.versionNo ?? '', to: rollbackTo?.versionNo ?? '' })}</Text>
          <Textarea label={t('webAiTraining.common.reasonOptional')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          {rollback.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(rollback.error)}</Alert>}
          <Group justify="flex-end">
            <Button variant="subtle" color="neutral" onClick={() => setRollbackTo(null)}>{t('webAiTraining.common.cancel')}</Button>
            <Button color="danger" loading={rollback.isPending} onClick={() => rollback.mutate()}>{t('webAiTraining.doing.rollbackConfirm')}</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={confirmRollout} onClose={() => setConfirmRollout(false)} title={t('webAiTraining.doing.rolloutTitle')}>
        <Stack gap="sm">
          <Text size="sm">{t('webAiTraining.doing.rolloutBody', { pct: shown })}</Text>
          {rollout.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(rollout.error)}</Alert>}
          <Group justify="flex-end">
            <Button variant="subtle" color="neutral" onClick={() => setConfirmRollout(false)}>{t('webAiTraining.common.cancel')}</Button>
            <Button loading={rollout.isPending} onClick={() => rollout.mutate(shown)}>{t('webAiTraining.common.confirm')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function StatsRow({ v, s, min }: { v: AgentVersion; s?: VersionStats; min: number }) {
  const { t } = useT();
  if (!s || !s.enoughData)
    return (
      <Table.Tr>
        <Table.Td><Text size="sm" fw={600}>v{v.versionNo}</Text></Table.Td>
        <Table.Td colSpan={6}>
          <Text size="xs" c="dimmed">{t('webAiTraining.doing.notEnough', { n: s?.aiReplies ?? 0, min })}</Text>
        </Table.Td>
      </Table.Tr>
    );
  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm" fw={600}>v{v.versionNo}</Text>
        {s.matchedBy === 'time_window' && <Text size="xs" c="dimmed">{t('webAiTraining.doing.byTime')}</Text>}
      </Table.Td>
      <Table.Td><Text size="sm">{s.aiReplies}</Text></Table.Td>
      <Table.Td><Text size="sm">{s.takeovers} <Text span size="xs" c="dimmed">({pct(s.takeovers, s.aiReplies)})</Text></Text></Table.Td>
      <Table.Td><Text size="sm">{s.guardHits} <Text span size="xs" c="dimmed">({pct(s.guardHits, s.aiReplies)})</Text></Text></Table.Td>
      <Table.Td><Text size="sm">{s.visits}</Text></Table.Td>
      <Table.Td><Text size="sm">{s.sales}</Text></Table.Td>
      <Table.Td><Text size="xs" c="dimmed">{t('webAiTraining.doing.notMeasured')}</Text></Table.Td>
    </Table.Tr>
  );
}
