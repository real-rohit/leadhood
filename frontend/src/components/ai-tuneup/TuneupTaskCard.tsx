'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  List,
  Progress,
  Radio,
  SegmentedControl,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCheck, IconClock, IconInfoCircle, IconRefresh, IconRobot } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AI_TUNEUP_QUERY_KEY,
  AiTuneupService,
  type TuneupDecisionItem,
  type TuneupFindingItem,
  type TuneupTask,
} from '@/services/ai-tuneup.service';
import { MistakeLabelRow } from './MistakeLabelRow';
import { choiceLabel, isClosed, relativeTime, SEVERITY_COLOR, STATUS_COLOR, taskText, useNow } from './tuneup-text';

const MAX_ROWS = 15;

function itemId(item: TuneupFindingItem, i: number): string {
  return String(item.id ?? item.mistakeId ?? item.leadId ?? item.conversationId ?? i);
}

function itemLabel(item: TuneupFindingItem): string {
  const v = item.label ?? item.title ?? item.name ?? item.description ?? item.id;
  return v === undefined || v === null ? '' : String(v);
}

function itemDetail(item: TuneupFindingItem): string {
  const v = item.detail ?? item.summary ?? item.note;
  return v === undefined || v === null ? '' : String(v);
}

function itemHref(item: TuneupFindingItem): string | null {
  if (typeof item.href === 'string' && item.href) return item.href;
  if (item.conversationId) return `/dashboard/inbox?conversationId=${item.conversationId}`;
  if (item.leadId) return `/dashboard/leads/${item.leadId}`;
  return null;
}

function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, c] of counts) if (c > n) { best = k; n = c; }
  return best;
}

/**
 * One Tune-up card: what the check found, the one decision it asks for, Done / Skip, and what the
 * agent did. Decision controls and buttons hide when `canAct` is false (managers read only) or on a
 * preview of another week.
 */
export function TuneupTaskCard({
  task,
  canAct,
  preview,
  carryOver,
}: {
  task: TuneupTask;
  canAct: boolean;
  preview?: boolean;
  carryOver?: boolean;
}) {
  const { t } = useT();
  const now = useNow();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: AI_TUNEUP_QUERY_KEY });
  const fail = (err: unknown) =>
    notifications.show({ title: t('webTuneup.task.saveFailed'), message: readableApiErrorMessage(err), color: 'danger' });

  const findings = task.findings;
  const closed = isClosed(task);
  const interactive = canAct && !preview && !closed;
  const isLabelTask = task.key === 'label_mistakes';
  const ownerPart = task.ownerPart;
  // Every row is listed (up to MAX_ROWS); maxItems only caps how many rows may carry a decision.
  const items = useMemo(() => (findings?.items ?? []).slice(0, MAX_ROWS), [findings]);
  const hiddenItems = Math.max(0, (findings?.items?.length ?? 0) - items.length);
  const maxDecisions = ownerPart?.maxItems ?? MAX_ROWS;

  const [choice, setChoice] = useState<string | null>(task.decision?.choiceKey ?? null);
  const [note, setNote] = useState<string>(task.decision?.note ?? '');
  const [itemChoices, setItemChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries((task.decision?.items ?? []).map((d) => [d.id, d.choiceKey])),
  );
  const [mode, setMode] = useState<'none' | 'done' | 'skip'>('none');
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');

  const decide = useMutation({
    mutationFn: () => {
      const perItem = !!ownerPart?.perItem;
      const picked: TuneupDecisionItem[] = perItem
        ? Object.entries(itemChoices).map(([id, choiceKey]) => ({ id, choiceKey }))
        : [];
      const key = perItem ? mostCommon(picked.map((p) => p.choiceKey)) : choice;
      if (!key) throw new Error(t('webTuneup.task.decideFirst'));
      return AiTuneupService.decide(task.key, {
        choiceKey: key,
        note: note.trim() || undefined,
        items: perItem ? picked : undefined,
      });
    },
    onSuccess: () => {
      notifications.show({ message: t('webTuneup.task.decisionSaved'), color: 'success', autoClose: 1500 });
      invalidate();
    },
    onError: fail,
  });
  const complete = useMutation({
    mutationFn: () => AiTuneupService.complete(task.key, summary.trim()),
    onSuccess: () => { setMode('none'); invalidate(); },
    onError: fail,
  });
  const skip = useMutation({
    mutationFn: () => AiTuneupService.skip(task.key, reason.trim()),
    onSuccess: () => { setMode('none'); invalidate(); },
    onError: fail,
  });
  const recheck = useMutation({
    mutationFn: () => AiTuneupService.refreshTask(task.key),
    onSuccess: () => {
      notifications.show({ message: t('webTuneup.task.rechecked'), color: 'success', autoClose: 1500 });
      invalidate();
    },
    onError: fail,
  });

  // The server says when a question does not apply this week (no snapshot, watch band, nothing to approve).
  const needsDecision = !!ownerPart && !isLabelTask && findings?.decisionNeeded !== false;
  const hasDecision = !!task.decision?.choiceKey || (task.decision?.items?.length ?? 0) > 0;
  const perItemReady = ownerPart?.perItem ? Object.keys(itemChoices).length > 0 : !!choice;
  const decidedCount = Object.keys(itemChoices).length;
  const atMaxDecisions = !!ownerPart?.perItem && decidedCount >= maxDecisions;
  const engineeringSignal = task.key === 'money_and_cache' && findings && !findings.nothingToDo && !items.length && findings.severity === 'watch';

  const statusKey = `webTuneup.task.status.${task.status}` as 'webTuneup.task.status.pending';
  const severity = findings?.severity;

  return (
    <Card withBorder radius="md" p="lg" h="100%" style={closed ? { opacity: 0.85 } : undefined}>
      <Stack gap="sm" h="100%">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Group gap={6} wrap="wrap">
            <Badge variant={task.kind === 'always_on' ? 'filled' : 'light'} color={task.kind === 'always_on' ? 'primary' : 'accent'} size="sm">
              {t(`webTuneup.task.kind.${task.kind}` as 'webTuneup.task.kind.always_on')}
            </Badge>
            <Badge variant="outline" color="neutral" size="sm" leftSection={<IconClock size={11} />}>
              {t('webTuneup.task.minutes', { n: task.estimatedMinutes })}
            </Badge>
            {carryOver && (
              <Badge variant="light" color="warning" size="sm">
                {t('webTuneup.task.carryOver')}
              </Badge>
            )}
          </Group>
          <Badge color={STATUS_COLOR[task.status] ?? 'neutral'} variant={closed ? 'filled' : 'light'} size="sm">
            {t(statusKey)}
          </Badge>
        </Group>

        <div>
          <Title order={4}>{taskText(t, task.key, 'title', task.title)}</Title>
          <Text size="sm" c="dimmed">
            {taskText(t, task.key, 'why', task.why)}
          </Text>
        </div>

        {/* Findings */}
        <div>
          <Group gap={6} mb={4} wrap="wrap">
            <Text size="sm" fw={600}>
              {t('webTuneup.task.findings')}
            </Text>
            {severity && !findings?.nothingToDo && (
              <Badge size="xs" variant="light" color={SEVERITY_COLOR[severity] ?? 'neutral'}>
                {t(`webTuneup.task.severity.${severity}` as 'webTuneup.task.severity.ok')}
              </Badge>
            )}
            {findings?.computedAt && (
              <Text size="xs" c="dimmed">
                {t('webTuneup.task.checkedAt', { when: relativeTime(t, findings.computedAt, now) })}
              </Text>
            )}
            {task.nightly && (
              <Tooltip label={t('webTuneup.task.nightlyNote')}>
                <IconInfoCircle size={14} style={{ opacity: 0.6 }} />
              </Tooltip>
            )}
          </Group>
          {!findings ? (
            <Text size="sm" c="dimmed" fs="italic">
              {t('webTuneup.task.notChecked')}
            </Text>
          ) : findings.nothingToDo ? (
            <Group gap={6}>
              <IconCheck size={16} color="var(--mantine-color-success-6)" />
              <Text size="sm">{t('webTuneup.task.status.nothing_to_do')}</Text>
            </Group>
          ) : (
            <List size="sm" spacing={2}>
              {findings.summary.map((line, i) => (
                <List.Item key={i}>{line}</List.Item>
              ))}
            </List>
          )}
          {findings?.progress && (
            <Stack gap={2} mt="xs">
              <Progress value={findings.progress.target ? Math.min(100, (findings.progress.done / findings.progress.target) * 100) : 0} color="primary" size="sm" />
              <Text size="xs" c="dimmed">
                {t('webTuneup.task.progress', { done: findings.progress.done, target: findings.progress.target })}
                {findings.progress.done >= findings.progress.target && isLabelTask && ` · ${t('webTuneup.mistakes.allDone')}`}
              </Text>
            </Stack>
          )}
        </div>

        {/* Items */}
        {isLabelTask && items.length > 0 && (
          <Stack gap={0}>
            {items.map((item, i) => (
              <MistakeLabelRow
                key={itemId(item, i)}
                item={item}
                choices={ownerPart?.choices ?? []}
                canAct={interactive || (canAct && !preview && task.status !== 'skipped')}
                onSaved={invalidate}
              />
            ))}
          </Stack>
        )}
        {!isLabelTask && items.length > 0 && (
          <Table withRowBorders={false} verticalSpacing={4} fz="sm">
            <Table.Tbody>
              {items.map((item, i) => {
                const id = itemId(item, i);
                const href = itemHref(item);
                return (
                  <Table.Tr key={id}>
                    <Table.Td style={{ paddingLeft: 0 }}>
                      <Text size="sm" lineClamp={2}>{itemLabel(item)}</Text>
                      {itemDetail(item) && (
                        <Text size="xs" c="dimmed" lineClamp={2}>{itemDetail(item)}</Text>
                      )}
                    </Table.Td>
                    {ownerPart?.perItem && (
                      <Table.Td style={{ whiteSpace: 'nowrap' }}>
                        {interactive ? (
                          <Tooltip label={t('webTuneup.task.maxItemsReached', { n: maxDecisions })} disabled={!(atMaxDecisions && !itemChoices[id])}>
                            <SegmentedControl
                              size="xs"
                              value={itemChoices[id] ?? ''}
                              disabled={atMaxDecisions && !itemChoices[id]}
                              onChange={(v) => v && setItemChoices((s) => ({ ...s, [id]: v }))}
                              data={ownerPart.choices.map((c) => ({ value: c.key, label: choiceLabel(t, task.key, c.key, c.label) }))}
                            />
                          </Tooltip>
                        ) : itemChoices[id] ? (
                          <Badge variant="light" color="primary" size="sm">
                            {choiceLabel(t, task.key, itemChoices[id], itemChoices[id])}
                          </Badge>
                        ) : null}
                      </Table.Td>
                    )}
                    <Table.Td style={{ whiteSpace: 'nowrap', paddingRight: 0, textAlign: 'right' }}>
                      {href && (
                        <Anchor component={Link} href={href} size="xs">
                          {t('webTuneup.task.open')}
                        </Anchor>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        )}
        {hiddenItems > 0 && (
          <Text size="xs" c="dimmed">
            {t('webTuneup.task.moreItems', { n: hiddenItems })}
          </Text>
        )}

        {engineeringSignal && (
          <Alert color="info" variant="light" icon={<IconInfoCircle size={16} />} py="xs">
            <Text size="sm">{t('webTuneup.task.engineeringSignal')}</Text>
          </Alert>
        )}
        {!!ownerPart && !isLabelTask && findings && findings.decisionNeeded === false && !findings.nothingToDo && !closed && (
          <Text size="xs" c="dimmed">
            {t('webTuneup.task.noDecisionThisWeek')}
          </Text>
        )}

        {/* Decision */}
        {needsDecision && !closed && (findings ? !findings.nothingToDo : true) && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {taskText(t, task.key, 'question', ownerPart?.questionKey ?? t('webTuneup.task.decision'))}
            </Text>
            {hasDecision && !interactive && (
              <Text size="sm">
                {t('webTuneup.task.decided', {
                  choice: task.decision?.choiceKey ? choiceLabel(t, task.key, task.decision.choiceKey, task.decision.choiceKey) : '',
                })}
                {task.decision?.via && ` · ${t(`webTuneup.task.decidedVia.${task.decision.via}` as 'webTuneup.task.decidedVia.web')}`}
              </Text>
            )}
            {interactive && !ownerPart?.perItem && (
              <Radio.Group value={choice ?? ''} onChange={(v) => setChoice(v)}>
                <Group gap="md" wrap="wrap">
                  {(ownerPart?.choices ?? []).map((c) => (
                    <Radio key={c.key} value={c.key} label={choiceLabel(t, task.key, c.key, c.label)} />
                  ))}
                </Group>
              </Radio.Group>
            )}
            {interactive && (
              <Group gap="xs" align="flex-end" wrap="wrap">
                <TextInput
                  size="xs"
                  label={t('webTuneup.task.note')}
                  placeholder={t('webTuneup.task.notePlaceholder')}
                  value={note}
                  onChange={(e) => setNote(e.currentTarget.value)}
                  style={{ flex: 1, minWidth: 180 }}
                />
                <Button size="xs" onClick={() => decide.mutate()} loading={decide.isPending} disabled={!perItemReady}>
                  {t('webTuneup.task.saveDecision')}
                </Button>
                {hasDecision && (
                  <Text size="xs" c="dimmed">
                    {t('webTuneup.task.decided', {
                      choice: task.decision?.choiceKey ? choiceLabel(t, task.key, task.decision.choiceKey, task.decision.choiceKey) : '',
                    })}
                    {task.decision?.via === 'mcp' && ` · ${t('webTuneup.task.decidedVia.mcp')}`}
                  </Text>
                )}
              </Group>
            )}
            {!canAct && !preview && (
              <Text size="xs" c="dimmed">
                {t('webTuneup.task.readOnly')}
              </Text>
            )}
          </Stack>
        )}

        {/* Agent progress */}
        {!closed && task.status === 'in_progress' && task.runStartedAt && (
          <Group gap={6}>
            <IconRobot size={14} />
            <Text size="xs" c="dimmed">
              {t('webTuneup.task.agentWorking', { when: relativeTime(t, task.runStartedAt, now) })}
            </Text>
          </Group>
        )}

        {/* Tools */}
        {task.mcpTools?.length > 0 && (
          <Group gap={4} wrap="wrap">
            <Text size="xs" c="dimmed">
              {t('webTuneup.task.tools')}:
            </Text>
            {task.mcpTools.map((tool) => (
              <Badge key={tool.name} size="xs" variant="outline" color={tool.costly ? 'warning' : tool.write ? 'info' : 'neutral'} style={{ textTransform: 'none' }}>
                {tool.name}
                {tool.costly ? ` · ${t('webTuneup.task.toolCostly')}` : ''}
                {tool.write ? ` · ${t('webTuneup.task.toolWrite')}` : ''}
              </Badge>
            ))}
          </Group>
        )}

        {/* Result */}
        {closed && task.status !== 'nothing_to_do' && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed">
              {task.status === 'skipped'
                ? t('webTuneup.task.skippedLine', { when: relativeTime(t, task.doneAt, now) })
                : t('webTuneup.task.doneLine', {
                    who: t(`webTuneup.task.doneBy.${task.doneBy ?? 'user'}` as 'webTuneup.task.doneBy.user'),
                    when: relativeTime(t, task.doneAt, now),
                  })}
              {task.doneBy === 'agent' && task.result?.mcpCalls && (
                <> · {t('webTuneup.task.mcpCalls', { n: task.result.mcpCalls.reduce((s, c) => s + (c.count || 0), 0) })}</>
              )}
            </Text>
            {task.result?.summary && <Text size="sm">{task.result.summary}</Text>}
          </Stack>
        )}

        {/* Actions */}
        {interactive && (
          <Stack gap="xs" mt="auto">
            {mode === 'done' && (
              <Textarea
                size="xs"
                autosize
                minRows={1}
                label={t('webTuneup.task.doneSummary')}
                placeholder={t('webTuneup.task.doneSummaryPlaceholder')}
                value={summary}
                onChange={(e) => setSummary(e.currentTarget.value)}
              />
            )}
            {mode === 'skip' && (
              <Textarea
                size="xs"
                autosize
                minRows={1}
                label={t('webTuneup.task.skipReason')}
                placeholder={t('webTuneup.task.skipReasonPlaceholder')}
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
              />
            )}
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Button
                size="xs"
                variant="subtle"
                leftSection={<IconRefresh size={14} />}
                onClick={() => recheck.mutate()}
                loading={recheck.isPending}
                disabled={task.nightly}
              >
                {t('webTuneup.task.recheck')}
              </Button>
              <Group gap="xs">
                {mode === 'none' && (
                  <>
                    <Button size="xs" variant="default" onClick={() => setMode('skip')}>
                      {t('webTuneup.task.skip')}
                    </Button>
                    <Tooltip label={t('webTuneup.task.decideFirst')} disabled={!(needsDecision && !hasDecision)}>
                      <Button
                        size="xs"
                        leftSection={<IconCheck size={14} />}
                        onClick={() => setMode('done')}
                        disabled={needsDecision && !hasDecision && !(findings?.nothingToDo)}
                      >
                        {t('webTuneup.task.markDone')}
                      </Button>
                    </Tooltip>
                  </>
                )}
                {mode === 'done' && (
                  <>
                    <Button size="xs" variant="default" onClick={() => setMode('none')}>
                      {t('webTuneup.task.cancel')}
                    </Button>
                    <Button size="xs" onClick={() => complete.mutate()} loading={complete.isPending}>
                      {t('webTuneup.task.confirmDone')}
                    </Button>
                  </>
                )}
                {mode === 'skip' && (
                  <>
                    <Button size="xs" variant="default" onClick={() => setMode('none')}>
                      {t('webTuneup.task.cancel')}
                    </Button>
                    <Button size="xs" color="warning" leftSection={<IconAlertTriangle size={14} />} onClick={() => skip.mutate()} loading={skip.isPending} disabled={!reason.trim()}>
                      {t('webTuneup.task.confirmSkip')}
                    </Button>
                  </>
                )}
              </Group>
            </Group>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
