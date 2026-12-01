'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  MultiSelect,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type PlanEntry,
  type PlanEntryInput,
  type PlanEntryKind,
  type WorkTeam,
} from '@/services/task-engine.service';
import { OpsFormsService } from '@/services/operations.service';
import { memberOptions, useTeamMembers } from '../settings/useTaskEngineRefs';
import { weekdayShort } from '../checklist-labels';
import { addDays } from './shared';
import { formSource, formUses, itemSource } from '@/components/operations/sourceLabel';

export interface EntryDraftSeed {
  kind?: PlanEntryKind;
  date: string;
  teamId?: string | null;
  userIds?: string[];
  formId?: string;
  checklistId?: string;
  templateId?: string;
  taskIds?: string[];
  stepKey?: string;
}

type Stage = { stepKey: string | null; date: string; userIds: string[] };

/**
 * Make or change a plan card: a form to fill, a one-off job, a checklist change,
 * or a route (chain items through your own stages, a day and people each).
 */
export function EntryModal({
  opened,
  seed,
  entry,
  teams,
  onClose,
  onSaved,
}: {
  opened: boolean;
  seed: EntryDraftSeed | null;
  /** Editing an existing card (else a new one from seed). */
  entry: PlanEntry | null;
  teams: WorkTeam[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { data: forms } = useQuery({ queryKey: ['ops-forms-list'], queryFn: () => OpsFormsService.listForms(), enabled: opened });
  const { data: checklists } = useQuery({ queryKey: ['task-engine-checklists'], queryFn: () => TaskEngineAdmin.checklists(), enabled: opened });
  const { data: chains } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates(), enabled: opened });
  const { data: open } = useQuery({ queryKey: ['task-engine-planning-open'], queryFn: () => TaskEngineAdmin.planningOpen(), enabled: opened });

  const [kind, setKind] = useState<PlanEntryKind>('task');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [time, setTime] = useState('18:00');
  const [teamId, setTeamId] = useState<string | null>(null);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [formId, setFormId] = useState<string | null>(null);
  const [checklistId, setChecklistId] = useState<string | null>(null);
  const [action, setAction] = useState<'start' | 'pause' | 'stop' | 'handover'>('start');
  const [proof, setProof] = useState<'none' | 'photo' | 'number'>('none');
  const [repeatOn, setRepeatOn] = useState(false);
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [until, setUntil] = useState('');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    const e = entry;
    const s = seed;
    setKind(e?.kind ?? s?.kind ?? 'task');
    setTitle(e?.title ?? '');
    setNote(e?.note ?? '');
    setDate(e?.date ?? s?.date ?? '');
    setEndDate(e?.endDate ?? '');
    setTime(e?.payload.time ?? '18:00');
    setTeamId(e?.teamId ?? s?.teamId ?? null);
    setUserIds(e?.userIds ?? s?.userIds ?? []);
    setFormId(e?.payload.formId ?? s?.formId ?? null);
    setChecklistId(e?.payload.checklistId ?? s?.checklistId ?? null);
    setAction(e?.payload.checklistAction ?? 'start');
    setProof(e?.payload.proofType ?? 'none');
    setRepeatOn(!!e?.repeat);
    setWeekdays((e?.repeat?.weekdays ?? []).map(String));
    setUntil(e?.repeat?.until ?? '');
    setTemplateId(e?.payload.templateId ?? s?.templateId ?? null);
    setTaskIds(e?.payload.taskIds ?? s?.taskIds ?? []);
    const d0 = e?.date ?? s?.date ?? '';
    setStages(
      e?.payload.stages?.map((x) => ({ ...x })) ??
        (s?.stepKey ? [{ stepKey: s.stepKey, date: d0, userIds: s.userIds ?? [] }] : [{ stepKey: null, date: d0, userIds: [] }]),
    );
  }, [opened, entry, seed]);

  const uses = useMemo(() => formUses(chains), [chains]);
  const chain = (chains ?? []).find((c) => c.id === templateId) ?? null;
  const stepOptions = (chain?.steps ?? []).filter((s) => s.active).sort((a, b) => a.seq - b.seq).map((s) => ({ value: s.key, label: s.name }));
  const itemOptions = useMemo(
    () =>
      (open?.items ?? [])
        .filter((it) => !templateId || it.templateId === templateId)
        .map((it) => ({ value: it.taskId, label: itemSource({ number: it.number, title: it.title, chainName: templateId ? null : it.chainName, stepName: it.stepName }) })),
    [open, templateId],
  );
  const waitingIn = (id: string) => (open?.items ?? []).filter((it) => it.templateId === id).length;
  const fmt = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
  const nameOf = (ids: string[]) => ids.map((id) => people.find((p) => p.value === id)?.label).filter(Boolean).join(', ');
  // One plain sentence of what Save will do (Move items).
  const routeSummary = () => {
    if (!templateId || !taskIds.length) return null;
    const parts = stages
      .filter((st) => st.stepKey)
      .map((st) =>
        t('plan.entry.summaryStage', {
          day: fmt(st.date),
          who: nameOf(st.userIds) || t('plan.entry.summaryAnyone'),
          step: stepOptions.find((o) => o.value === st.stepKey)?.label ?? '',
        }),
      );
    if (!parts.length) return null;
    return t('plan.entry.summary', { n: taskIds.length, chain: chain?.name ?? '', stages: parts.join('; ') });
  };
  const autoTitle = () => {
    if (kind === 'form') return `${t('plan.entry.fillForm')}: ${forms?.find((f) => f.id === formId)?.name ?? ''}`;
    if (kind === 'checklist') return `${t(`plan.entry.cl.${action}`)}: ${checklists?.find((c) => c.id === checklistId)?.title ?? ''}`;
    if (kind === 'route') return `${t('plan.entry.route')}: ${chain?.name ?? ''} · ${taskIds.length}`;
    return title;
  };

  const save = async () => {
    const body: PlanEntryInput = {
      ...(entry ? {} : { kind }),
      title: kind === 'task' ? title : title.trim() || autoTitle(),
      note: note.trim() || null,
      date,
      endDate: kind === 'checklist' && action === 'pause' ? endDate || null : null,
      teamId,
      userIds,
      payload: {
        ...(kind === 'form' ? { formId: formId ?? undefined, time } : {}),
        ...(kind === 'task' ? { proofType: proof, time } : {}),
        ...(kind === 'checklist' ? { checklistId: checklistId ?? undefined, checklistAction: action } : {}),
        ...(kind === 'route'
          ? {
              templateId: templateId ?? undefined,
              taskIds,
              stages: stages.filter((s) => s.stepKey && s.date).map((s) => ({ stepKey: s.stepKey!, date: s.date, userIds: s.userIds })),
            }
          : {}),
      },
      repeat:
        repeatOn && (kind === 'form' || kind === 'task')
          ? { every: weekdays.length ? 'weekly' : 'daily', weekdays: weekdays.map(Number), until: until || null }
          : null,
    };
    setSaving(true);
    try {
      if (entry) await TaskEngineAdmin.updatePlanEntry(entry.id, body);
      else await TaskEngineAdmin.createPlanEntry(body);
      notifications.show({ color: 'success', message: t('plan.saved') });
      onSaved();
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!entry) return;
    setSaving(true);
    try {
      await TaskEngineAdmin.deletePlanEntry(entry.id);
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const whoFields = (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
      <Select label={t('plan.entry.team')} data={teams.map((x) => ({ value: x.id, label: x.name }))} value={teamId} onChange={setTeamId} clearable searchable />
      <MultiSelect label={t('plan.entry.people')} data={people} value={userIds} onChange={setUserIds} searchable clearable />
    </SimpleGrid>
  );
  const kinds: { value: PlanEntryKind; label: string }[] = [
    { value: 'task', label: t('plan.entry.kind.task') },
    { value: 'form', label: t('plan.entry.kind.form') },
    { value: 'checklist', label: t('plan.entry.kind.checklist') },
    { value: 'route', label: t('plan.entry.kind.route') },
  ];

  return (
    <Modal opened={opened} onClose={onClose} size="lg" title={<Text fw={700}>{entry ? t('plan.entry.edit') : t('plan.entry.new')}</Text>}>
      <Stack gap="sm">
        {!entry && <SegmentedControl data={kinds} value={kind} onChange={(v) => setKind(v as PlanEntryKind)} fullWidth />}
        <Alert variant="light" color="info" p="xs">
          <Text size="sm">{t(`plan.entry.help.${kind}`)}</Text>
        </Alert>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput type="date" label={t('plan.day')} value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          {(kind === 'form' || kind === 'task') && (
            <TextInput type="time" label={t('checklist.time')} value={time} onChange={(e) => setTime(e.currentTarget.value)} />
          )}
        </SimpleGrid>

        {kind === 'task' && (
          <>
            <TextInput label={t('plan.entry.what')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} data-autofocus />
            {whoFields}
            <Select
              label={t('checklist.colProof')}
              data={(['none', 'photo', 'number'] as const).map((p) => ({ value: p, label: t(`proof.${p}`) }))}
              value={proof}
              onChange={(v) => setProof((v as typeof proof) ?? 'none')}
              allowDeselect={false}
            />
          </>
        )}

        {kind === 'form' && (
          <>
            <Select
              label={t('plan.entry.form')}
              data={(forms ?? []).filter((f) => f.status !== 'archived').map((f) => ({ value: f.id, label: formSource(f, uses.get(f.id)) }))}
              value={formId}
              onChange={setFormId}
              searchable
              nothingFoundMessage={t('plan.entry.noForms')}
            />
            {whoFields}
          </>
        )}

        {kind === 'checklist' && (
          <>
            <Select
              label={t('plan.entry.checklist')}
              data={(checklists ?? []).map((c) => ({ value: c.id, label: `${c.title}${c.doerName ? ` · ${c.doerName}` : ''}` }))}
              value={checklistId}
              onChange={setChecklistId}
              searchable
              nothingFoundMessage={t('plan.entry.noChecklists')}
            />
            <SegmentedControl
              data={(['start', 'pause', 'stop', 'handover'] as const).map((a) => ({ value: a, label: t(`plan.entry.cl.${a}`) }))}
              value={action}
              onChange={(v) => setAction(v as typeof action)}
              fullWidth
            />
            {action === 'pause' && (
              <TextInput type="date" label={t('checklist.pauseUntil')} value={endDate} onChange={(e) => setEndDate(e.currentTarget.value)} />
            )}
            {action === 'handover' && (
              <Select label={t('checklist.handoverTo')} data={people} value={userIds[0] ?? null} onChange={(v) => setUserIds(v ? [v] : [])} searchable />
            )}
          </>
        )}

        {kind === 'route' && (
          <>
            <Select
              label={t('plan.entry.chain')}
              data={(chains ?? []).filter((c) => c.kind === 'fms' && c.active).map((c) => ({ value: c.id, label: t('plan.entry.chainCount', { name: c.name, n: waitingIn(c.id) }) }))}
              value={templateId}
              onChange={(v) => {
                setTemplateId(v);
                setStages([{ stepKey: null, date, userIds: [] }]);
              }}
              disabled={!!entry}
            />
            {templateId && !itemOptions.length && !entry ? (
              <Alert variant="light" color="warning" p="xs">
                <Text size="sm">
                  {chain?.startFormId && forms?.find((f) => f.id === chain.startFormId)
                    ? t('plan.entry.noItemsForm', { chain: chain.name, form: forms.find((f) => f.id === chain.startFormId)!.name })
                    : t('plan.entry.noItems', { chain: chain?.name ?? '' })}
                </Text>
              </Alert>
            ) : (
            <MultiSelect
              label={t('plan.entry.items')}
              placeholder={templateId ? undefined : t('plan.entry.pickChainFirst')}
              data={itemOptions}
              value={taskIds}
              onChange={setTaskIds}
              searchable
              clearable
              disabled={!!entry || !templateId}
              maxDropdownHeight={260}
              nothingFoundMessage={t('plan.entry.noMatch')}
            />
            )}
            <Text size="sm" fw={600}>
              {t('plan.entry.stages')}
            </Text>
            {stages.map((st, i) => (
              <Group key={i} gap="xs" align="flex-end" wrap="nowrap">
                <Text size="sm" w={20}>
                  {i + 1}.
                </Text>
                <Select
                  placeholder={templateId ? t('plan.nextStep') : t('plan.entry.pickChainFirst')}
                  data={stepOptions}
                  value={st.stepKey}
                  onChange={(v) => setStages((cur) => cur.map((x, j) => (j === i ? { ...x, stepKey: v } : x)))}
                  style={{ flex: 1 }}
                  disabled={!!entry || !templateId}
                />
                <TextInput
                  type="date"
                  value={st.date}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setStages((cur) => cur.map((x, j) => (j === i ? { ...x, date: v } : x)));
                  }}
                  w={150}
                  disabled={!!entry}
                />
                <MultiSelect
                  placeholder={t('plan.who')}
                  data={people}
                  value={st.userIds}
                  onChange={(v) => setStages((cur) => cur.map((x, j) => (j === i ? { ...x, userIds: v } : x)))}
                  w={170}
                  searchable
                  disabled={!!entry}
                />
                {!entry && (
                  <ActionIcon variant="subtle" color="danger" onClick={() => setStages((cur) => cur.filter((_, j) => j !== i))} aria-label="remove">
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
            ))}
            {!entry && (
              <Button
                variant="subtle"
                size="xs"
                leftSection={<IconPlus size={14} />}
                onClick={() =>
                  setStages((cur) => [...cur, { stepKey: null, date: cur.length ? addDays(cur[cur.length - 1].date || date, 1) : date, userIds: [] }])
                }
              >
                {t('plan.entry.addStage')}
              </Button>
            )}
            {routeSummary() && (
              <Alert variant="light" color="success" p="xs">
                <Text size="sm">{routeSummary()}</Text>
              </Alert>
            )}
          </>
        )}

        {(kind === 'form' || kind === 'task') && (
          <>
            <Switch label={t('plan.entry.repeat')} checked={repeatOn} onChange={(e) => setRepeatOn(e.currentTarget.checked)} />
            {repeatOn && (
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <MultiSelect
                  label={t('checklist.whichDaysDaily')}
                  placeholder={weekdays.length ? undefined : t('checklist.everyDay')}
                  data={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: weekdayShort(t, i) }))}
                  value={weekdays}
                  onChange={setWeekdays}
                />
                <TextInput type="date" label={t('plan.entry.until')} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
              </SimpleGrid>
            )}
          </>
        )}
        {kind !== 'task' && (
          <TextInput label={t('plan.entry.titleOptional')} placeholder={autoTitle()} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
        )}
        <TextInput label={t('plan.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        <Group justify="space-between" mt="xs">
          {entry ? (
            <Button variant="subtle" color="danger" leftSection={<IconTrash size={14} />} loading={saving} onClick={() => void remove()}>
              {t('plan.entry.remove')}
            </Button>
          ) : (
            <span />
          )}
          <Button loading={saving} disabled={!date || (kind === 'task' && !title.trim())} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
