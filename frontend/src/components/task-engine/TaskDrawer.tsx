'use client';

import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Center,
  Checkbox,
  Drawer,
  Group,
  Loader,
  Modal,
  Paper,
  Radio,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import Link from 'next/link';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowRight,
  IconCheck,
  IconLock,
  IconPlayerSkipForward,
  IconRoute,
} from '@tabler/icons-react';
import {
  OpsDynamicForm,
  emptyValuesForFields,
  type OpsFormValues,
} from '@/components/operations/OpsDynamicForm';
import { OpsCameraCaptureContext } from '@/components/operations/OpsFileAttachments';
import { HelpSlipForm } from './HelpSlipForm';
import { TaskQuestionsBox } from './Questions';
import { StepNewDateBox, buttonHidden, buttonLabel } from './DelegationFlow';
import { PlanClaim } from './PlanClaim';
import { OpsFormsService } from '@/services/operations.service';
import { TaskEngineService, type MyWorkCard, type TaskDetail } from '@/services/task-engine.service';
import { memberOptions, useMyAccess, useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useTe, type TeT } from '@/i18n/task-engine';
import { formTitle, lockedMap, requiredProgress, withoutHidden } from './worker-form';

const dayLabel = (locale: string, iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '—';

const draftKey = (taskId: string, formId: string) => `te-draft:${taskId}:${formId}`;

function readDraft(taskId: string, formId: string): OpsFormValues | null {
  try {
    const raw = window.localStorage.getItem(draftKey(taskId, formId));
    return raw ? (JSON.parse(raw) as OpsFormValues) : null;
  } catch {
    return null;
  }
}

function writeDraft(taskId: string, formId: string, values: OpsFormValues | null) {
  try {
    if (values) window.localStorage.setItem(draftKey(taskId, formId), JSON.stringify(values));
    else window.localStorage.removeItem(draftKey(taskId, formId));
  } catch {
    // private window / storage blocked — the form still works, only no draft
  }
}

/** What happens after Done; `toast` = the short form shown after submitting. */
function nextLine(t: TeT, next: TaskDetail['forms'][number]['next'], toast = false): string | null {
  if (next.kind === 'end') return t('drawer.nextEnd');
  if (next.kind === 'stop') return t('drawer.nextStop');
  if (next.kind !== 'step') return null;
  const who = next.people.length ? next.people.join(' / ') : t('drawer.nobodySet');
  const when = next.within ? `, ${t('drawer.within', { time: next.within })}` : '';
  const prefix = toast
    ? t('drawer.nextTask')
    : next.dependsOnAnswer
      ? t('drawer.nextDepends')
      : t('drawer.nextAuto');
  return `${prefix} ${next.stepName} → ${who}${when}`;
}

/**
 * One factory task, opened from Mera kaam (mockups 2 & 3): block info, taiyari
 * strip, the step's Ops Form with the block already filled in, and the three
 * buttons. "Ho gaya" is the form submit itself — the engine closes the task.
 */
export function TaskDrawer({
  taskId,
  opened,
  onClose,
  initialAction,
  card,
  onChanged,
  onBehalfOf,
}: {
  /** The member whose Tasks view this is opened from: a form filled here is done for them. */
  onBehalfOf?: string | null;
  taskId: string | null;
  opened: boolean;
  onClose: () => void;
  /** The Mera kaam card of this task: its planned day and "I'm doing it". */
  card?: MyWorkCard | null;
  /** After "I'm doing it" / "Give back" (refresh the work list). */
  onChanged?: () => void;
  /** Open straight into "Not required" or the help slip (buttons on a Mera kaam card). */
  initialAction?: 'skip' | 'help' | null;
}) {
  const { t, locale } = useTe();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const queryClient = useQueryClient();
  // Owner's permission "reassign" (Settings → Permissions).
  const canReassign = useMyAccess().can('reassign');
  const { data: detail, isLoading, error } = useQuery({
    queryKey: ['task-engine-task', taskId],
    queryFn: () => TaskEngineService.taskDetail(taskId!),
    enabled: opened && !!taskId,
    retry: false,
  });

  const [formId, setFormId] = useState<string | null>(null);
  useEffect(() => {
    setFormId(detail?.forms[0]?.id ?? null);
  }, [detail?.task.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: form, isLoading: formLoading } = useQuery({
    queryKey: ['ops-form', formId],
    queryFn: () => OpsFormsService.getForm(formId!),
    enabled: !!formId,
  });
  const chosen = detail?.forms.find((f) => f.id === formId) ?? null;

  const [values, setValues] = useState<OpsFormValues>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!form || !chosen || !taskId) return;
    const base = emptyValuesForFields(form.fields ?? []);
    const draft = readDraft(taskId, chosen.id) ?? {};
    // The block always comes from the task, never from an old draft.
    setValues({ ...base, ...draft, ...chosen.prefill });
    setReady(true);
  }, [form?.id, chosen?.id, taskId]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onFieldChange = (key: string, value: unknown) => {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      if (taskId && chosen) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => writeDraft(taskId, chosen.id, next), 400);
      }
      return next;
    });
  };

  const [kitting, setKitting] = useState<string[]>([]);
  useEffect(() => setKitting(detail?.step.kittingDone ?? []), [detail?.task.id, detail?.step.kittingDone]);
  const kittingItems = detail?.step.kittingItems ?? [];
  const kittingReady = kittingItems.every((item) => kitting.includes(item));
  const toggleKitting = async (item: string, on: boolean) => {
    if (!taskId) return;
    const next = on ? [...new Set([...kitting, item])] : kitting.filter((k) => k !== item);
    setKitting(next);
    try {
      await TaskEngineService.setKitting(taskId, next);
    } catch (err: any) {
      setKitting(kitting);
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    }
  };

  // The form as the worker sees it: answers the card shows are not drawn twice.
  const shownFields = withoutHidden(form?.fields ?? [], chosen?.hidden);
  const progress =
    form && ready
      ? requiredProgress(form.fields ?? [], values, [...(chosen?.locked ?? []), ...(chosen?.hidden ?? [])])
      : { filled: 0, total: 0 };
  const left = progress.total - progress.filled;
  const [problemOpen, setProblemOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const afterAction = (message: string) => {
    notifications.show({ color: 'success', title: t('work.doneToast'), message });
    // The engine moves the block a moment after the slip is saved.
    setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
    }, 800);
    onClose();
  };

  const submit = async () => {
    if (!taskId || !chosen) return;
    setSubmitting(true);
    try {
      // Through the task: the item and its copied answers go in as filled; a form task closes.
      await TaskEngineService.submitTaskForm(taskId, {
        formId: chosen.id,
        payload: values,
        ...(onBehalfOf ? { onBehalfOf } : {}),
      });
      writeDraft(taskId, chosen.id, null);
      afterAction(nextLine(t, chosen.next, true) ?? t('drawer.formSent'));
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('drawer.formFailed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSubmitting(false);
    }
  };

  const [skipOpen, setSkipOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  useEffect(() => {
    if (!detail || detail.task.id !== taskId) return;
    if (initialAction === 'skip') setSkipOpen(true);
    if (initialAction === 'help') setBlockOpen(true);
  }, [detail?.task.id, taskId, initialAction]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = (() => {
    if (isLoading || !detail) {
      if (error) {
        return (
          <Center h={200}>
            <Text c="dimmed">{(error as any)?.message || t('drawer.openFailed')}</Text>
          </Center>
        );
      }
      return (
        <Center h={200}>
          <Loader />
        </Center>
      );
    }
    const { task, step, block } = detail;
    // The chain names its items (Block, Order…); never assumed here.
    const item = block.label?.trim() || t('myWork.task');
    const nr = task.notRequired;
    const nrWaiting = nr && (nr.status === 'pending' || nr.status === 'escalated') && !nr.movedOn;
    return (
      <Stack gap="md" pb={120}>
        <Paper
          p="sm"
          radius="md"
          bg={task.isLate ? 'danger.7' : 'var(--mantine-color-default-hover)'}
          c={task.isLate ? 'white' : undefined}
        >
          <Group justify="space-between" wrap="nowrap">
            <Text fw={600} size="md">
              {task.dueAt
                ? t(task.isLate ? 'drawer.wasDue' : 'drawer.isDue', { date: dayLabel(locale, task.dueAt) })
                : t('work.noDeadline')}
            </Text>
            {task.isLate && (
              <Text fw={700} size="md">
                {t('work.lateBy', { late: task.lateLabel })}
              </Text>
            )}
          </Group>
          {task.calendarFrom && task.dueAt && (
            <Text size="xs" mt={4} c={task.isLate ? 'white' : 'dimmed'}>
              {t('scope.calendarFrom', { name: task.calendarFrom })}
            </Text>
          )}
        </Paper>

        {card && card.id === taskId && (
          <PlanClaim card={card} onChanged={() => onChanged?.()} />
        )}

        {task.status === 'blocked' && (
          <Alert color="warning" icon={<IconAlertTriangle size={18} />} title={t('drawer.blockedTitle')}>
            {task.block?.reason}
            {task.block?.need ? ` — ${task.block.need}` : ''}. {t('drawer.blockedText')}
          </Alert>
        )}

        {nrWaiting && (
          <Alert color="info" icon={<IconPlayerSkipForward size={18} />} title={t('work.nrWaiting')}>
            {nr.reason}
            {nr.note ? ` — ${nr.note}` : ''}. {t('drawer.nrWaitingText')}
          </Alert>
        )}
        {task.sideTask && (
          <Alert color="danger" icon={<IconAlertTriangle size={18} />} title={t('drawer.sideTitle')}>
            {nr?.decisionNote ? `${nr.decisionNote}. ` : ''}
            {t('drawer.sideText')}
          </Alert>
        )}

        {task.description?.trim() ? (
          <Paper withBorder p="md" radius="md">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
              {t('drawer.whatToDo')}
            </Text>
            <Text size="md" style={{ whiteSpace: 'pre-wrap' }}>
              {task.description.trim()}
            </Text>
          </Paper>
        ) : null}

        {block.number || block.info.length ? (
          <ItemCard
            t={t}
            title={block.number ? `${item} ${block.number}` : item}
            rows={[
              ...block.info.map((r) => ({ label: r.label, value: r.value })),
              ...(detail.kind !== 'form' ? [{ label: t('drawer.started'), value: dayLabel(locale, block.arrivedAt) }] : []),
            ]}
            journeyHref={block.instanceId ? `/dashboard/operations/blocks/${block.instanceId}` : null}
          />
        ) : null}

        {taskId && <ActionButtonsBar place="task" ctx={{ taskId }} />}

        {kittingItems.length > 0 && (
          <Paper
            withBorder
            p="md"
            radius="md"
            bg={kittingReady ? 'var(--mantine-color-success-light)' : 'var(--mantine-color-danger-light)'}
          >
            <Text size="sm" fw={700} mb="xs">
              {t('drawer.kitting')} — {kittingReady ? t('drawer.kittingReady') : t('drawer.kittingCheck')}
            </Text>
            <Stack gap="xs">
              {kittingItems.map((item) => (
                <Checkbox
                  key={item}
                  size="md"
                  label={item}
                  checked={kitting.includes(item)}
                  onChange={(e) => void toggleKitting(item, e.currentTarget.checked)}
                />
              ))}
            </Stack>
          </Paper>
        )}

        {detail.decision && taskId ? (
          <DecisionBox
            taskId={taskId}
            decision={detail.decision}
            onDone={(name) => afterAction(t('decide.sent', { step: name }))}
          />
        ) : detail.forms.length === 0 ? (
          <Alert color="caution" title={t('drawer.noFormTitle')}>
            {t('drawer.noFormText')}
          </Alert>
        ) : (
          <Paper withBorder p="md" radius="md">
            {detail.forms.length > 1 && (
              <SegmentedControl
                fullWidth
                size="md"
                mb="md"
                value={formId ?? undefined}
                onChange={setFormId}
                data={detail.forms.map((f) => ({ value: f.id, label: f.name }))}
              />
            )}
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
              {formTitle(t, chosen?.name ?? step.name)}
              {step.proof === 'photo' ? ` · ${t('drawer.photoRequired')}` : ''}
            </Text>
            {progress.total > 0 && (
              <Text size="sm" fw={700} mb="sm" c={progress.filled >= progress.total ? 'success' : undefined}>
                {t('drawer.fillThese', { filled: progress.filled, total: progress.total })}
              </Text>
            )}
            {formLoading || !ready || !form ? (
              <Center h={120}>
                <Loader size="sm" />
              </Center>
            ) : (
              <OpsCameraCaptureContext.Provider value={detail.cameraOnly}>
                <OpsDynamicForm
                  fields={shownFields}
                  values={values}
                  onChange={onFieldChange}
                  mediaContextId={form.id}
                  formId={form.id}
                  standaloneForm
                  lockedKeys={lockedMap(chosen?.locked, block.number ? `${item} ${block.number}` : item)}
                  exceptSubmissionId={chosen?.edit?.submissionId}
                />
              </OpsCameraCaptureContext.Provider>
            )}
          </Paper>
        )}

        {chosen && nextLine(t, chosen.next) && (
          <Text size="sm" c="dimmed">
            {nextLine(t, chosen.next)}
          </Text>
        )}

        {detail.moveBlock && (
          <MoveBlockBox
            instanceId={block.instanceId}
            moveBlock={detail.moveBlock}
            onDone={(name) => afterAction(t('move.done', { step: name }))}
          />
        )}

        {canReassign && taskId && (
          <ReassignBox taskId={taskId} onDone={() => afterAction(t('drawer.reassigned'))} />
        )}

        {taskId && !buttonHidden(detail.buttons, 'ask') && (
          <TaskQuestionsBox
            taskId={taskId}
            taskTitle={detail.task.title}
            askLabel={detail.buttons?.labels?.ask?.trim() || undefined}
          />
        )}
      </Stack>
    );
  })();

  return (
    <>
      <Drawer
        opened={opened}
        onClose={onClose}
        position="right"
        size={isMobile ? '100%' : 'lg'}
        title={
          detail ? (
            <Stack gap={0}>
              <Text fw={700} size="lg">
                {detail.task.title}
              </Text>
              <Text size="sm" c="dimmed">
                {[
                  detail.kind !== 'form' ? t('drawer.stepOf', { n: detail.step.number, total: detail.step.total }) : null,
                  detail.task.shared ? t('drawer.sharedNote') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </Stack>
          ) : (
            t('myWork.task')
          )
        }
      >
        {body}
        {detail && (
          <Box
            pos="sticky"
            bottom={0}
            pt="sm"
            pb="md"
            style={{ background: 'var(--mantine-color-body)', borderTop: '1px solid var(--mantine-color-default-border)' }}
          >
            <Stack gap="xs">
              {!detail.decision && (
                <Button
                  size="lg"
                  h={52}
                  color="success"
                  leftSection={<IconCheck size={20} />}
                  loading={submitting}
                  disabled={!chosen || !ready || !kittingReady || left > 0}
                  onClick={submit}
                >
                  {!kittingReady
                    ? t('drawer.finishKitting')
                    : left > 0
                      ? t('drawer.fillMore', { n: left })
                      : buttonLabel(t, detail.buttons, 'done', 'drawer.submit')}
                </Button>
              )}
              <Button
                variant="subtle"
                color="warning"
                leftSection={<IconAlertTriangle size={18} />}
                onClick={() => setProblemOpen(true)}
              >
                {detail.task.status === 'blocked' ? t('drawer.slipOpen') : t('drawer.problem')}
              </Button>
            </Stack>
          </Box>
        )}
      </Drawer>

      {detail && taskId && (
        <Modal opened={problemOpen} onClose={() => setProblemOpen(false)} title={t('drawer.problemTitle')} centered>
          <Stack gap="sm">
            {detail.kind !== 'form' &&
                  detail.step.skipMode !== 'off' &&
                  !detail.task.sideTask &&
                  !detail.decision &&
                  !buttonHidden(detail.buttons, 'notRequired') && (
              <Button
                size="md"
                variant="default"
                leftSection={<IconPlayerSkipForward size={18} />}
                onClick={() => {
                  setProblemOpen(false);
                  setSkipOpen(true);
                }}
                disabled={detail.task.notRequired?.status === 'pending' || detail.task.notRequired?.status === 'escalated'}
              >
                {buttonLabel(t, detail.buttons, 'notRequired', 'work.notRequired')}
              </Button>
            )}
            {!buttonHidden(detail.buttons, 'helpSlip') && (
              <Button
                size="md"
                variant="light"
                color="warning"
                leftSection={<IconAlertTriangle size={18} />}
                onClick={() => {
                  setProblemOpen(false);
                  setBlockOpen(true);
                }}
                disabled={detail.task.status === 'blocked'}
              >
                {detail.task.status === 'blocked'
                  ? t('drawer.slipOpen')
                  : buttonLabel(t, detail.buttons, 'helpSlip', 'work.helpSlip')}
              </Button>
            )}
            {detail.newDate && detail.task.status !== 'blocked' && (
              <StepNewDateBox
                taskId={taskId}
                title={detail.task.title}
                newDate={detail.newDate}
                label={buttonLabel(t, detail.buttons, 'newDate', 'work.newDate')}
                onChanged={() => {
                  setProblemOpen(false);
                  void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
                  onClose();
                }}
                size="md"
              />
            )}
          </Stack>
        </Modal>
      )}

      {detail && taskId && (
        <SkipModal
          opened={skipOpen}
          onClose={() => setSkipOpen(false)}
          reasons={detail.skipReasons}
          needsConfirm={detail.notRequiredNeedsConfirm}
          waits={detail.notRequiredWaits}
          onDone={(res) => {
            setSkipOpen(false);
            afterAction(
              res.waiting
                ? t('drawer.skipWaiting')
                : res.status === 'pending'
                  ? t('drawer.skipPending', { step: detail.step.name })
                  : t('drawer.skipDone', { step: detail.step.name }),
            );
          }}
          taskId={taskId}
        />
      )}
      <HelpSlipForm
        task={detail && taskId ? { id: taskId, title: detail.task.title } : null}
        opened={blockOpen}
        onClose={() => setBlockOpen(false)}
        onDone={() => {
          setBlockOpen(false);
          afterAction(t('slip.sent'));
        }}
      />
    </>
  );
}

/** Decision at a step: one big button per step the decider may send the block to. */
function DecisionBox({
  taskId,
  decision,
  onDone,
}: {
  taskId: string;
  decision: NonNullable<TaskDetail['decision']>;
  onDone: (stepName: string) => void;
}) {
  const { t, locale } = useTe();
  const [note, setNote] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  // Suggested first, then the chain order.
  const options = [...decision.options].sort((a, b) => Number(b.suggested) - Number(a.suggested));
  const send = async (key: string, name: string) => {
    setSending(key);
    try {
      await TaskEngineService.decide(taskId, { toStepKey: key, note: note.trim() || undefined });
      onDone(name);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(null);
    }
  };
  return (
    <Paper withBorder p="md" radius="md">
      <Group gap={8} mb={4}>
        <IconRoute size={20} />
        <Text fw={700} size="md">
          {t('decide.title')}
        </Text>
      </Group>
      <Text size="sm" c="dimmed" mb="sm">
        {t('decide.hint')}
      </Text>
      {decision.answers.length > 0 && (
        <Paper p="sm" radius="sm" mb="sm" bg="var(--mantine-color-default-hover)">
          <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
            {t('decide.answers')}
          </Text>
          <SimpleGrid cols={2} spacing={6}>
            {decision.answers.map((a) => (
              <Box key={`${a.label}:${a.value}`}>
                <Text size="xs" c="dimmed">
                  {a.label}
                </Text>
                <Text size="sm" fw={600}>
                  {a.value}
                </Text>
              </Box>
            ))}
          </SimpleGrid>
        </Paper>
      )}
      <Stack gap="xs">
        {options.map((o) => (
          <Button
            key={o.key}
            size="lg"
            h={52}
            variant={o.suggested ? 'filled' : 'default'}
            color={o.suggested ? 'primary' : undefined}
            justify="space-between"
            rightSection={o.back ? <IconArrowBackUp size={18} /> : <IconArrowRight size={18} />}
            loading={sending === o.key}
            disabled={!!sending && sending !== o.key}
            onClick={() => void send(o.key, o.name)}
          >
            <Group gap={8} wrap="nowrap">
              <span>{o.name}</span>
              {o.suggested && (
                <Badge size="sm" color="white" variant="outline">
                  {t('decide.suggested')}
                </Badge>
              )}
              {o.back && (
                <Badge size="sm" color="warning" variant="light">
                  {t('decide.back')}
                </Badge>
              )}
            </Group>
          </Button>
        ))}
      </Stack>
      <Textarea
        mt="sm"
        label={t('decide.note')}
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
        autosize
        minRows={1}
      />
      {decision.autoAt && (
        <Text size="xs" c="dimmed" mt={6}>
          {t('decide.autoAt', {
            time: new Date(decision.autoAt).toLocaleString(locale, {
              day: 'numeric',
              month: 'short',
              hour: 'numeric',
              minute: '2-digit',
            }),
          })}
        </Text>
      )}
    </Paper>
  );
}

/** Owner / PC (owner's setting): send the block to any step, with a reason. */
export function MoveBlockBox({
  instanceId,
  moveBlock,
  onDone,
}: {
  instanceId: string;
  moveBlock: NonNullable<TaskDetail['moveBlock']>;
  onDone: (stepName: string) => void;
}) {
  const { t } = useTe();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!to || !reason) return;
    setSaving(true);
    try {
      await TaskEngineService.moveBlock(instanceId, { toStepKey: to, reason, note: note.trim() || undefined });
      onDone(moveBlock.steps.find((s) => s.key === to)?.name ?? to);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  if (!open)
    return (
      <Button variant="subtle" leftSection={<IconRoute size={16} />} onClick={() => setOpen(true)} w="fit-content">
        {t('move.title')}
      </Button>
    );
  return (
    <Paper withBorder p="md" radius="md">
      <Text size="sm" fw={600} mb="xs">
        {t('move.title')}
      </Text>
      <Stack gap="xs">
        <Select
          label={t('move.step')}
          data={moveBlock.steps.map((s, i) => ({ value: s.key, label: `${i + 1}. ${s.name}` }))}
          nothingFoundMessage={t('plan.entry.noMatch')}
          value={to}
          onChange={setTo}
          searchable
        />
        <Select
          label={t('move.reason')}
          data={moveBlock.reasons}
          value={reason}
          onChange={setReason}
          searchable
        />
        <Textarea label={t('move.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={1} />
        <Text size="xs" c="dimmed">
          {t('move.hint')}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setOpen(false)}>
            {t('common.back')}
          </Button>
          <Button onClick={() => void save()} loading={saving} disabled={!to || !reason}>
            {t('move.send')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/** Owner / PC: give this task to one person (the "Reassign karein?" from late alerts). */
function ReassignBox({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const { t } = useTe();
  const { data: members } = useTeamMembers();
  const [to, setTo] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!to) return;
    setSaving(true);
    try {
      await TaskEngineService.reassign(taskId, { toUserId: to });
      setTo(null);
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Paper withBorder p="md" radius="md">
      <Text size="sm" fw={600} mb="xs">
        {t('drawer.giveSomeoneElse')}
      </Text>
      <Group align="flex-end" wrap="nowrap">
        <Select
          placeholder={t('assign.pickPerson')}
          data={memberOptions(members)}
          value={to}
          onChange={setTo}
          searchable
          style={{ flex: 1 }}
        />
        <Button variant="default" onClick={() => void save()} loading={saving} disabled={!to}>
          {t('drawer.give')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed" mt={6}>
        {t('drawer.reassignNote')}
      </Text>
    </Paper>
  );
}

/** "Not required" with a reason; what happens next is the org's rule (Rules setup). */
export function SkipModal({
  opened,
  onClose,
  reasons,
  needsConfirm,
  waits,
  taskId,
  onDone,
}: {
  opened: boolean;
  onClose: () => void;
  reasons: string[];
  needsConfirm: boolean;
  waits: boolean;
  taskId: string;
  onDone: (res: { status: string; waiting: boolean }) => void;
}) {
  const { t } = useTe();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const res = await TaskEngineService.skip(taskId, { reason, note: note.trim() || undefined });
      setReason('');
      setNote('');
      onDone(res);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('drawer.skipFailed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('drawer.skipTitle')} centered>
      <Stack>
        <Radio.Group value={reason} onChange={setReason}>
          <Stack gap="sm">
            {reasons.map((r) => (
              <Radio key={r} value={r} label={r} size="md" />
            ))}
          </Stack>
        </Radio.Group>
        <Textarea
          label={t('drawer.skipNote')}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          autosize
          minRows={2}
          size="md"
        />
        <Text size="sm" c="dimmed">
          {waits ? t('drawer.skipWaits') : needsConfirm ? t('drawer.skipNeedsOk') : t('drawer.skipPlain')}
        </Text>
        <Button size="lg" h={52} onClick={save} loading={saving} disabled={!reason}>
          {waits ? t('drawer.sendForOk') : t('drawer.skipSend')}
        </Button>
      </Stack>
    </Modal>
  );
}

/** The item this work is about: its number, the first facts, the rest on tap. */
function ItemCard({
  t,
  title,
  rows,
  journeyHref,
}: {
  t: TeT;
  title: string;
  rows: { label: string; value: string }[];
  journeyHref: string | null;
}) {
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, 4);
  return (
    <Paper withBorder p="md" radius="md">
      <Group gap={6} mb="xs" wrap="nowrap">
        <IconLock size={16} color="var(--mantine-color-dimmed)" />
        <Text fw={700} size="md">
          {title}
        </Text>
      </Group>
      {shown.length > 0 && (
        <SimpleGrid cols={2} spacing="sm">
          {shown.map((row, i) => (
            <Box key={`${row.label}-${i}`}>
              <Text size="sm" c="dimmed">
                {row.label}
              </Text>
              <Text size="md" fw={600}>
                {row.value || '—'}
              </Text>
            </Box>
          ))}
        </SimpleGrid>
      )}
      <Group gap="md" mt="sm">
        {rows.length > 4 && (
          <Anchor component="button" type="button" size="sm" onClick={() => setOpen((v) => !v)}>
            {open ? t('drawer.lessDetails') : `${t('drawer.moreDetails')} (${rows.length - 4})`}
          </Anchor>
        )}
        {journeyHref && (
          <Anchor component={Link} href={journeyHref} size="sm">
            {t('drawer.fullJourney')} ›
          </Anchor>
        )}
      </Group>
    </Paper>
  );
}
