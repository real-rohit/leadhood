'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  MultiSelect,
  Anchor,
  Badge,
  Button,
  Center,
  Checkbox,
  Divider,
  Drawer,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Timeline,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowsExchange,
  IconBell,
  IconCalendarEvent,
  IconPlayerPause,
  IconPlayerPlay,
  IconPencil,
  IconPhone,
  IconTrash,
} from '@tabler/icons-react';
import {
  TaskEngineAdmin,
  TaskEngineService,
  type ProofType,
  type ScoreColour,
  type TaskOverview,
  type WorkKind,
} from '@/services/task-engine.service';
import { AttachmentList, DelegationGiverPanel, PriorityBadge } from './DelegationFlow';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';
import { memberOptions, useTeamMembers } from './settings/useTaskEngineRefs';
import { AnswerHelpSlip } from './HelpSlipForm';
import { TaskQuestionsBox } from './Questions';
import { NotRequiredCard, kindLabel } from './WorkCard';
import { MoveBlockBox } from './TaskDrawer';
import { groupOptions, useWorkGroups } from './groups';
import { RemindModal } from './RemindModal';
import { AskAgentButton } from '@/components/assistant/AskAgentButton';
import { dialHref } from '@/components/assistant/call/useDial';

const KINDS: WorkKind[] = ['fms', 'checklist', 'delegation', 'material', 'lead'];
const COLOUR: Record<ScoreColour, string> = { red: 'danger', yellow: 'caution', green: 'success' };
const HISTORY_EVENTS = new Set([
  'created', 'done', 'skipped', 'auto_skipped', 'blocked', 'unblocked', 'reassigned', 'escalated',
  'reminded', 'notify_skipped_no_phone', 'notify_skipped', 'reopened', 'instance_started',
  'instance_ended', 'form_logged', 'not_required', 'not_required_approved', 'not_required_rejected',
  'not_required_escalated', 'due_changed', 'promised', 'edited', 'cancelled',
  'held', 'released', 'hold_reminded', 'decided', 'auto_decided', 'block_moved', 'step_moved',
  'progress', 'time_asked', 'time_approved', 'time_rejected', 'check_ok', 'sent_back', 'follow_up',
]);

type Panel = 'date' | 'give' | 'edit' | 'cancel' | 'hold' | null;

const when = (locale: string, iso: string | null | undefined, time = true) =>
  iso
    ? new Date(iso).toLocaleString(locale, {
        day: 'numeric',
        month: 'short',
        ...(time ? { hour: 'numeric', minute: '2-digit' } : {}),
      })
    : '—';

/** A datetime-local value ("YYYY-MM-DDTHH:mm") for an ISO time, in the browser's zone. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function statusLabel(t: TeT, status: string) {
  if (status === 'done') return t('peek.statusDone');
  if (status === 'blocked') return t('work.blocked');
  if (status === 'skipped') return t('peek.statusSkipped');
  if (status === 'on_hold') return t('hold.status');
  return t('peek.statusOpen');
}

function historyLine(t: TeT, locale: string, h: TaskOverview['history'][number]) {
  const label = HISTORY_EVENTS.has(h.event) ? t(`history.${h.event}` as TeKey) : t('history.other');
  const detail =
    (h.event === 'due_changed' || h.event === 'time_asked') && h.to
      ? t('peek.moved', { from: when(locale, h.from), to: when(locale, h.to) })
      : h.event === 'reassigned' && (h.from || h.to)
        ? t('peek.moved', { from: h.from ?? '—', to: h.to ?? '—' })
        : h.event === 'follow_up' && h.to
          ? when(locale, h.to)
          : h.person && h.event !== 'created'
          ? h.person
          : null;
  return { label, detail };
}

/**
 * PC / owner task drawer (docs/task-engine-phase2-plan.md §10): one task of any
 * kind — who does it, who gave it, every date move, history, an open help slip
 * or "not required" — and the actions the server says I may take.
 */
export function TaskPeekDrawer({
  taskId,
  onClose,
  onChanged,
  onOpenPerson,
}: {
  taskId: string | null;
  onClose: () => void;
  /** After any change, so the page behind refreshes. */
  onChanged?: () => void;
  /** Opens that person's work (PersonDrawer). */
  onOpenPerson?: (userId: string, name: string | null) => void;
}) {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<Panel>(null);
  const [reminding, setReminding] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-task-overview', taskId],
    queryFn: () => TaskEngineAdmin.taskOverview(taskId!),
    enabled: !!taskId,
    retry: false,
  });
  useEffect(() => setPanel(null), [taskId]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['task-engine-task-overview', taskId] });
    onChanged?.();
  };
  const closeAfter = () => {
    onChanged?.();
    onClose();
  };

  return (
    <Drawer
      opened={!!taskId}
      onClose={onClose}
      position="right"
      size="lg"
      title={data ? <Title order={4}>{data.title}</Title> : null}
    >
      {isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : error || !data ? (
        <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
      ) : (
        <Stack gap="md">
          <Group gap={6}>
            {data.kind && (KINDS as string[]).includes(data.kind) && (
              <Badge variant="light">{kindLabel(t, data.kind as WorkKind)}</Badge>
            )}
            {data.colour && (
              <Badge color={COLOUR[data.colour]} variant={data.colour === 'green' ? 'light' : 'filled'}>
                {t(`colour.${data.colour}` as TeKey)}
              </Badge>
            )}
            <Badge color={data.status === 'done' ? 'success' : data.status === 'blocked' || data.status === 'on_hold' ? 'warning' : 'neutral'} variant="light">
              {statusLabel(t, data.status)}
            </Badge>
            {data.lateLabel && (
              <Badge color="danger" variant="filled">
                {t('work.lateBy', { late: data.lateLabel })}
              </Badge>
            )}
          </Group>

          {data.leadId && (
            <Group>
              <AskAgentButton leadId={data.leadId} />
            </Group>
          )}

          {data.description && (
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {data.description}
            </Text>
          )}

          <SimpleGrid cols={2} spacing="sm" verticalSpacing="xs">
            <Fact label={t('peek.doer')}>
              {data.doer ? (
                <Stack gap={2} align="flex-start">
                  {onOpenPerson ? (
                    <Anchor size="sm" fw={600} onClick={() => onOpenPerson(data.doer!.userId, data.doer!.name)}>
                      {data.doer.name ?? '—'}
                    </Anchor>
                  ) : (
                    <Text size="sm" fw={600}>
                      {data.doer.name ?? '—'}
                    </Text>
                  )}
                  {data.doer.phone ? (
                    <Anchor size="xs" href={dialHref(`+${data.doer.phone.replace(/[^\d]/g, '')}`)}>
                      <Group gap={4} wrap="nowrap">
                        <IconPhone size={12} />
                        {t('followUp.call')}
                      </Group>
                    </Anchor>
                  ) : (
                    <Text size="xs" c="dimmed">
                      {t('followUp.noNumber')}
                    </Text>
                  )}
                </Stack>
              ) : data.candidates.length ? (
                <Text size="sm">{t('peek.shared', { names: data.candidates.map((c) => c.name ?? '—').join(', ') })}</Text>
              ) : (
                '—'
              )}
            </Fact>
            <Fact label={t('peek.givenBy')}>{data.givenBy?.name ?? '—'}</Fact>
            <Fact label={t('peek.givenOn')}>{when(locale, data.createdAt)}</Fact>
            <Fact label={t('peek.due')}>
              <Text size="sm">{data.dueAt ? when(locale, data.dueAt) : t('work.noDeadline')}</Text>
              {data.dueChangeCount > 0 && (
                <Text size="xs" c="dimmed">
                  {t('peek.firstDue', { date: when(locale, data.firstDueAt, false) })} ·{' '}
                  {t('work.dateChanged', { n: data.dueChangeCount })}
                </Text>
              )}
            </Fact>
            {data.completedAt && <Fact label={t('peek.doneOn')}>{when(locale, data.completedAt)}</Fact>}
            <Fact label={t('peek.proof')}>
              {data.proofType === 'photo'
                ? t('work.proofPhoto')
                : data.proofType === 'number'
                  ? t('work.proofNumber')
                  : t('peek.proofNone')}
            </Fact>
            {data.block && (
              <Fact label={t('board.item')}>
                <Anchor component={Link} href={`/dashboard/operations/blocks/${data.block.instanceId}`} size="sm">
                  {[data.block.blockNumber, data.block.stepName].filter(Boolean).join(' · ') || t('peek.openBlock')}
                </Anchor>
              </Fact>
            )}
          </SimpleGrid>

          {data.block?.howTo && (
            <Paper withBorder radius="md" p="sm">
              <Text fw={700} size="sm">
                {t('peek.howTo')}
              </Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {data.block.howTo}
              </Text>
            </Paper>
          )}

          {data.hold && (
            <Paper withBorder radius="md" p="sm" style={{ borderColor: 'var(--mantine-color-warning-5)' }}>
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2}>
                  <Text fw={700} size="sm">
                    {t('hold.bannerTitle', { reason: data.hold.reason ?? '—' })}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {[
                      data.hold.by ? t('history.by', { name: data.hold.by }) : null,
                      data.hold.at ? when(locale, data.hold.at, false) : null,
                      data.hold.heldDays != null ? t('hold.days', { n: data.hold.heldDays }) : null,
                      data.hold.until ? t('hold.untilShort', { date: when(locale, data.hold.until, false) }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {data.hold.note && <Text size="sm">“{data.hold.note}”</Text>}
                  <Text size="xs" c="dimmed">
                    {data.hold.pausesClock ? t('hold.clockStopped') : t('hold.clockRuns')}
                  </Text>
                </Stack>
                {data.can.release && <ReleaseButton taskId={data.taskId} onDone={refresh} />}
              </Group>
            </Paper>
          )}

          {data.notRequired && data.can.decideNotRequired && (
            <Stack gap={4}>
              <Text fw={700} size="sm">
                {t('peek.nrTitle')}
              </Text>
              <NotRequiredCard
                row={{
                  taskId: data.taskId,
                  title: data.title,
                  status: data.notRequired.status,
                  reason: data.notRequired.reason,
                  note: data.notRequired.note,
                  byName: data.notRequired.by ?? '—',
                  at: data.notRequired.at,
                  movedOn: data.notRequired.movedOn,
                }}
                onDone={refresh}
              />
            </Stack>
          )}

          {data.formSlip && (
            <Paper withBorder radius="md" p="sm">
              <Group justify="space-between" wrap="nowrap">
                <Text fw={700} size="sm">
                  {t('hist.closingSlip')} · {data.formSlip.formName}
                </Text>
                {data.formSlip.edited && (
                  <Badge color="warning" variant="light" size="sm">
                    {t('hist.edited')}
                  </Badge>
                )}
              </Group>
              <Stack gap={2} mt={6}>
                {data.formSlip.answers.map((a) => (
                  <Text key={a.label} size="sm">
                    <b>{a.label}:</b> {a.value}
                  </Text>
                ))}
              </Stack>
              <Button
                component={Link}
                href={`/dashboard/operations/forms/${data.formSlip.formId}?mode=fill&edit=${data.formSlip.submissionId}`}
                variant="light"
                size="xs"
                mt="sm"
              >
                {data.formSlip.canEdit ? t('hist.openFix') : t('hist.openSlip')}
              </Button>
            </Paper>
          )}

          {data.helpSlip && (
            <Paper withBorder radius="md" p="sm" style={{ borderColor: 'var(--mantine-color-warning-5)' }}>
              <Text fw={700} size="sm">
                {t('peek.slipTitle')}
              </Text>
              <Text size="xs" c="dimmed" mb={6}>
                {t('peek.slipFor', { by: data.helpSlip.raisedBy ?? '—', names: data.helpSlip.solvers.join(', ') || '—' })}
              </Text>
              <Text size="sm" mb="xs">
                {data.helpSlip.problem}
              </Text>
              {data.helpSlip.canAnswer ? (
                <AnswerHelpSlip slipId={data.helpSlip.id} solutions={data.helpSlip.solutions} onDone={refresh} />
              ) : (
                <Stack gap={2}>
                  {data.helpSlip.solutions.map((s, i) => (
                    <Text key={i} size="sm" c="dimmed">
                      {i + 1}. {s}
                    </Text>
                  ))}
                </Stack>
              )}
            </Paper>
          )}

          <TaskQuestionsBox taskId={data.taskId} taskTitle={data.title} />

          {(data.can.changeDue || data.can.reassign || data.can.edit || data.can.cancel || data.can.remind || data.can.hold) && (
            <Stack gap="xs">
              <Divider label={t('peek.actions')} labelPosition="left" />
              <Group gap="xs">
                {data.can.changeDue && (
                  <Button size="xs" variant={panel === 'date' ? 'filled' : 'light'} leftSection={<IconCalendarEvent size={14} />} onClick={() => setPanel(panel === 'date' ? null : 'date')}>
                    {t('followUp.newDate')}
                  </Button>
                )}
                {(data.can.edit || data.can.reassign) && (
                  <Button size="xs" variant={panel === 'give' ? 'filled' : 'light'} leftSection={<IconArrowsExchange size={14} />} onClick={() => setPanel(panel === 'give' ? null : 'give')}>
                    {t('peek.giveTo')}
                  </Button>
                )}
                {data.can.edit && (
                  <Button size="xs" variant={panel === 'edit' ? 'filled' : 'light'} leftSection={<IconPencil size={14} />} onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>
                    {t('peek.edit')}
                  </Button>
                )}
                {data.can.remind && (
                  <Button size="xs" variant="light" color="primary" leftSection={<IconBell size={14} />} onClick={() => setReminding(true)}>
                    {t('peek.remind')}
                  </Button>
                )}
                {data.can.hold && (
                  <Button size="xs" variant={panel === 'hold' ? 'filled' : 'light'} color="warning" leftSection={<IconPlayerPause size={14} />} onClick={() => setPanel(panel === 'hold' ? null : 'hold')}>
                    {t('hold.button')}
                  </Button>
                )}
                {data.can.cancel && (
                  <Button size="xs" variant={panel === 'cancel' ? 'filled' : 'light'} color="danger" leftSection={<IconTrash size={14} />} onClick={() => setPanel(panel === 'cancel' ? null : 'cancel')}>
                    {t('peek.cancelTask')}
                  </Button>
                )}
              </Group>
              {panel === 'hold' && <HoldForm task={data} onDone={() => { setPanel(null); refresh(); }} />}
              {panel === 'date' && <NewDateForm task={data} onDone={() => { setPanel(null); refresh(); }} />}
              {panel === 'give' && <GiveToForm task={data} onDone={() => { setPanel(null); refresh(); }} />}
              {panel === 'edit' && <EditForm task={data} onDone={() => { setPanel(null); refresh(); }} />}
              {panel === 'cancel' && <CancelForm task={data} onDone={closeAfter} />}
            </Stack>
          )}

          {data.moveBlock && (
            <MoveBlockBox
              instanceId={data.moveBlock.instanceId}
              moveBlock={data.moveBlock}
              onDone={(name) => {
                notifications.show({ color: 'success', message: t('move.done', { step: name }) });
                closeAfter();
              }}
            />
          )}

          <PriorityBadge priority={data.priority} />
          <AttachmentList items={data.attachments} />
          {data.delegationFlow && <DelegationGiverPanel data={data} onChanged={refresh} />}

          <Stack gap="xs">
            <Divider label={t('peek.history')} labelPosition="left" />
            {!data.history.length ? (
              <Text size="sm" c="dimmed">
                {t('peek.noHistory')}
              </Text>
            ) : (
              <Timeline bulletSize={10} lineWidth={2}>
                {data.history.map((h, i) => {
                  const { label, detail } = historyLine(t, locale, h);
                  return (
                    <Timeline.Item key={i} title={<Text size="sm" fw={600}>{label}</Text>}>
                      {detail && <Text size="sm">{detail}</Text>}
                      {h.note && (
                        <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                          “{h.note}”
                        </Text>
                      )}
                      <Text size="xs" c="dimmed">
                        {when(locale, h.at)}
                        {h.by ? ` · ${t('history.by', { name: h.by })}` : ''}
                      </Text>
                    </Timeline.Item>
                  );
                })}
              </Timeline>
            )}
          </Stack>

          {data.doer && (
            <RemindModal
              opened={reminding}
              userIds={[data.doer.userId]}
              onClose={() => setReminding(false)}
              onSent={refresh}
            />
          )}
        </Stack>
      )}
    </Drawer>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {typeof children === 'string' ? <Text size="sm">{children}</Text> : children}
    </Stack>
  );
}

function useAction() {
  const { t } = useTe();
  const [saving, setSaving] = useState(false);
  const run = async (fn: () => Promise<unknown>, okMessage: string, onDone: () => void) => {
    setSaving(true);
    try {
      await fn();
      notifications.show({ color: 'success', message: okMessage });
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return { saving, run };
}

/** Nayi date — counted as a date move (delegation colour). */
export function NewDateForm({ task, onDone }: { task: { taskId: string; title: string; dueAt: string | null }; onDone: () => void }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  const [due, setDue] = useState(toLocalInput(task.dueAt));
  const [note, setNote] = useState('');
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="xs">
        <TextInput label={t('followUp.newDueLabel')} type="datetime-local" value={due} onChange={(e) => setDue(e.currentTarget.value)} />
        <Textarea label={t('followUp.noteLabel')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={2} />
        <Text size="xs" c="dimmed">
          {t('followUp.newDateHint')}
        </Text>
        <Button
          loading={saving}
          disabled={!due}
          onClick={() =>
            void run(
              () => TaskEngineAdmin.changeDue(task.taskId, { dueAt: new Date(due).toISOString(), note: note.trim() || undefined }),
              t('followUp.dateSet'),
              onDone,
            )
          }
        >
          {t('common.save')}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Hold: one of the owner's reasons, an optional note and a date to look again. */
function HoldForm({ task, onDone }: { task: TaskOverview; onDone: () => void }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const reason = task.holdReasons.find((r) => r.id === reasonId);
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="xs">
        <Select
          label={t('hold.reason')}
          placeholder={t('hold.pickReason')}
          data={task.holdReasons.map((r) => ({ value: r.id, label: r.label }))}
          value={reasonId}
          onChange={setReasonId}
        />
        {reason && (
          <Text size="xs" c="dimmed">
            {reason.pausesClock ? t('hold.willStopClock') : t('hold.willKeepClock')}
          </Text>
        )}
        <TextInput
          label={reason?.noteRequired ? `${t('hold.note')} *` : t('hold.note')}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <TextInput type="date" label={t('hold.until')} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
        <Button
          color="warning"
          loading={saving}
          disabled={!reason || (reason.noteRequired && !note.trim())}
          onClick={() =>
            void run(
              () =>
                TaskEngineService.hold(task.taskId, {
                  reasonId: reasonId!,
                  note: note.trim() || undefined,
                  until: until ? new Date(`${until}T09:00:00`).toISOString() : null,
                }),
              t('hold.done'),
              onDone,
            )
          }
        >
          {t('hold.button')}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Release: back on the worker's list with the time that was left. */
export function ReleaseButton({ taskId, onDone, size = 'xs' }: { taskId: string; onDone: () => void; size?: 'xs' | 'sm' }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  return (
    <Button
      size={size}
      color="success"
      variant="light"
      loading={saving}
      leftSection={<IconPlayerPlay size={14} />}
      onClick={() => void run(() => TaskEngineService.releaseHold(taskId), t('hold.releasedToast'), onDone)}
    >
      {t('hold.release')}
    </Button>
  );
}

/** Delegation → a new doer (they get "New task"); a chain step → the engine's reassign. */
function GiveToForm({ task, onDone }: { task: TaskOverview; onDone: () => void }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members).filter((m) => m.value !== task.doer?.userId);
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [whatsapp, setWhatsapp] = useState(false);
  const isDelegation = task.kind === 'delegation';
  const name = people.find((p) => p.value === to)?.label ?? '';
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="xs">
        <Select label={t('peek.giveToLabel')} data={people} value={to} onChange={setTo} searchable placeholder={t('peek.sameDoer')} />
        {!isDelegation && (
          <TextInput label={t('peek.giveToNote')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        )}
        {isDelegation && (
          <Checkbox label={t('peek.whatsappToo')} checked={whatsapp} onChange={(e) => setWhatsapp(e.currentTarget.checked)} />
        )}
        <Button
          loading={saving}
          disabled={!to}
          onClick={() =>
            void run(
              () =>
                isDelegation
                  ? TaskEngineAdmin.updateDelegation(task.taskId, { assigneeUserId: to!, whatsapp })
                  : TaskEngineService.reassign(task.taskId, { toUserId: to!, note: note.trim() || undefined }),
              t('peek.given', { name }),
              onDone,
            )
          }
        >
          {t('peek.giveTo')}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Delegation title / detail / proof (the date has its own button: every move is counted). */
function EditForm({ task, onDone }: { task: TaskOverview; onDone: () => void }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [proof, setProof] = useState<ProofType>(task.proofType ?? 'none');
  const [whatsapp, setWhatsapp] = useState(false);
  const { data: workGroups } = useWorkGroups();
  const [groupIds, setGroupIds] = useState<string[]>(task.groupIds ?? []);
  const groupsChanged = JSON.stringify(groupIds) !== JSON.stringify(task.groupIds ?? []);
  const changed =
    title.trim() !== task.title ||
    (description.trim() || null) !== (task.description ?? null) ||
    proof !== (task.proofType ?? 'none') ||
    groupsChanged;
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="xs">
        <TextInput label={t('peek.titleLabel')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
        <Textarea label={t('peek.descLabel')} value={description} onChange={(e) => setDescription(e.currentTarget.value)} autosize minRows={2} />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('peek.proof')}
          </Text>
          <SegmentedControl
            size="xs"
            value={proof}
            onChange={(v) => setProof(v as ProofType)}
            data={[
              { value: 'none', label: t('peek.proofNone') },
              { value: 'photo', label: t('work.proofPhoto') },
              { value: 'number', label: t('work.proofNumber') },
            ]}
          />
        </Stack>
        {(workGroups?.length ?? 0) > 0 && (
          <MultiSelect
            label={t('delegation.groups')}
            data={groupOptions(workGroups)}
            value={groupIds}
            onChange={setGroupIds}
            searchable
            clearable
          />
        )}
        <Checkbox label={t('peek.whatsappToo')} checked={whatsapp} onChange={(e) => setWhatsapp(e.currentTarget.checked)} />
        <Button
          loading={saving}
          disabled={!changed || !title.trim()}
          onClick={() =>
            void run(
              () =>
                TaskEngineAdmin.updateDelegation(task.taskId, {
                  ...(title.trim() !== task.title ? { title: title.trim() } : {}),
                  ...((description.trim() || null) !== (task.description ?? null) ? { description: description.trim() || null } : {}),
                  ...(proof !== (task.proofType ?? 'none') ? { proofType: proof } : {}),
                  ...(groupsChanged ? { groupIds } : {}),
                  whatsapp,
                }),
              t('peek.changed'),
              onDone,
            )
          }
        >
          {t('common.save')}
        </Button>
      </Stack>
    </Paper>
  );
}

function CancelForm({ task, onDone }: { task: TaskOverview; onDone: () => void }) {
  const { t } = useTe();
  const { saving, run } = useAction();
  const [reason, setReason] = useState('');
  return (
    <Paper withBorder radius="md" p="sm" style={{ borderColor: 'var(--mantine-color-danger-5)' }}>
      <Stack gap="xs">
        <Text size="sm">{t('peek.cancelConfirm', { name: task.doer?.name ?? '—' })}</Text>
        <TextInput label={t('peek.reasonLabel')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
        <Button
          color="danger"
          loading={saving}
          onClick={() =>
            void run(
              () => TaskEngineAdmin.cancelDelegation(task.taskId, { reason: reason.trim() || undefined }),
              t('peek.cancelled'),
              onDone,
            )
          }
        >
          {t('peek.cancelTask')}
        </Button>
      </Stack>
    </Paper>
  );
}
