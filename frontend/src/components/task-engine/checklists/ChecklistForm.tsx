'use client';

import { TaskFormPicker } from '../TaskFormPicker';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Drawer,
  Group,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  TaskEngineAdmin,
  type Checklist,
  type ChecklistFrequencyKind,
  type ChecklistHolidayRule,
  type ChecklistInput,
  type ProofType,
  type WorkGroup,
} from '@/services/task-engine.service';
import { MONTH_SHORT, frequencyOptions, holidayOptions, weekdayShort } from '../checklist-labels';
import { groupOptions } from '../groups';
import { useT } from '@/i18n/app';

export const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Draft {
  title: string;
  department: string;
  groupIds: string[];
  doerUserId: string | null;
  kind: ChecklistFrequencyKind;
  weekdays: string[];
  monthDays: string[];
  months: string[];
  time: string;
  proofType: ProofType;
  holidayRule: ChecklistHolidayRule;
  startsOn: string;
  graceMinutes: number | '';
  endsOn: string;
  escalateTo: string[];
  remindBeforeMinutes: number | '';
  formId: string | null;
}

const emptyDraft = (): Draft => ({
  title: '',
  department: '',
  groupIds: [],
  doerUserId: null,
  kind: 'daily',
  weekdays: [],
  monthDays: [],
  months: [],
  time: '10:00',
  proofType: 'none',
  holidayRule: 'next_working_day',
  startsOn: todayKey(),
  graceMinutes: '',
  endsOn: '',
  escalateTo: [],
  remindBeforeMinutes: '',
  formId: null,
});

const fromChecklist = (c: Checklist): Draft => ({
  title: c.title,
  department: c.department ?? '',
  groupIds: c.groupIds ?? [],
  doerUserId: c.doerUserId,
  kind: c.frequency.kind,
  weekdays: (c.frequency.weekdays ?? []).map(String),
  monthDays: (c.frequency.monthDays ?? []).map(String),
  months: (c.frequency.months ?? []).map(String),
  time: c.frequency.time,
  proofType: c.proofType,
  holidayRule: c.holidayRule,
  startsOn: c.startsOn,
  graceMinutes: c.graceMinutes ?? '',
  endsOn: c.endsOn ?? '',
  escalateTo: c.escalateTo ?? [],
  remindBeforeMinutes: c.remindBeforeMinutes ?? '',
  formId: c.formId ?? null,
});

const startLabel = (locale: string, key: string) =>
  new Date(`${key}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

/** Add or change a checklist, in a drawer (opened from "Add a task" or a row's Edit). */
export function ChecklistForm({
  opened,
  editing,
  people,
  groups,
  onClose,
  onSaved,
}: {
  opened: boolean;
  /** null = a new checklist. */
  editing: Checklist | null;
  people: { value: string; label: string }[];
  groups: WorkGroup[] | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale } = useT();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (opened) setDraft(editing ? fromChecklist(editing) : emptyDraft());
  }, [opened, editing]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const nums = (list: string[]) => list.map(Number).filter((n) => Number.isFinite(n));

  const save = async () => {
    const body: ChecklistInput = {
      title: draft.title,
      department: draft.department.trim() || null,
      groupIds: draft.groupIds,
      doerUserId: draft.doerUserId ?? undefined,
      frequency: {
        kind: draft.kind,
        time: draft.time,
        ...(draft.kind === 'daily' || draft.kind === 'weekly' ? { weekdays: nums(draft.weekdays) } : {}),
        ...(draft.kind !== 'daily' && draft.kind !== 'weekly' ? { monthDays: nums(draft.monthDays) } : {}),
        ...(draft.kind === 'quarterly' || draft.kind === 'yearly' ? { months: nums(draft.months) } : {}),
      },
      proofType: draft.proofType,
      holidayRule: draft.holidayRule,
      startsOn: draft.startsOn,
      graceMinutes: draft.graceMinutes === '' ? null : Number(draft.graceMinutes),
      endsOn: draft.endsOn || null,
      escalateTo: draft.escalateTo,
      remindBeforeMinutes: draft.remindBeforeMinutes === '' ? null : Number(draft.remindBeforeMinutes),
      formId: draft.formId,
    };
    setSaving(true);
    try {
      const saved = editing
        ? await TaskEngineAdmin.updateChecklist(editing.id, body)
        : await TaskEngineAdmin.createChecklist(body);
      notifications.show({
        color: 'success',
        message: editing ? t('checklist.changed') : t('checklist.added', { title: saved.title }),
      });
      onSaved();
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const dayOptions = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
  const weekdayOptions = Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: weekdayShort(t, i) }));
  const monthOptions = MONTH_SHORT.map((m, i) => ({ value: String(i + 1), label: m }));

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="md"
      title={
        <Group gap="xs">
          <Text fw={700}>{editing ? t('checklist.editTitle') : t('checklist.add')}</Text>
          {editing?.locked && (
            <Badge color="info" variant="light">
              {t('checklist.started')}
            </Badge>
          )}
        </Group>
      }
    >
      <Stack gap="sm">
        <TextInput
          label={t('checklist.colTask')}
          placeholder={t('checklist.titlePlaceholder')}
          value={draft.title}
          onChange={(e) => set('title', e.currentTarget.value)}
          data-autofocus
        />
        <Group grow align="flex-start">
          <Select
            label={t('checklist.colDoer')}
            data={people}
            value={draft.doerUserId}
            onChange={(v) => set('doerUserId', v)}
            searchable
          />
          <TextInput
            label={t('checklist.department')}
            value={draft.department}
            onChange={(e) => set('department', e.currentTarget.value)}
          />
        </Group>
        {(groups?.length ?? 0) > 0 && (
          <MultiSelect
            label={t('chain.groups')}
            data={groupOptions(groups)}
            value={draft.groupIds}
            onChange={(v) => set('groupIds', v)}
            searchable
            clearable
          />
        )}
        <Group grow align="flex-start">
          <Select
            label={t('checklist.howOften')}
            data={frequencyOptions(t)}
            value={draft.kind}
            allowDeselect={false}
            onChange={(v) => set('kind', (v as ChecklistFrequencyKind) ?? 'daily')}
          />
          <TextInput
            label={t('checklist.time')}
            type="time"
            value={draft.time}
            onChange={(e) => set('time', e.currentTarget.value)}
          />
        </Group>
        {(draft.kind === 'daily' || draft.kind === 'weekly') && (
          <MultiSelect
            label={draft.kind === 'daily' ? t('checklist.whichDaysDaily') : t('checklist.whichDay')}
            data={weekdayOptions}
            value={draft.weekdays}
            onChange={(v) => set('weekdays', v)}
            placeholder={draft.kind === 'daily' ? t('checklist.everyDay') : weekdayShort(t, 1)}
          />
        )}
        {(draft.kind === 'quarterly' || draft.kind === 'yearly') && (
          <MultiSelect
            label={t('checklist.whichMonths')}
            data={monthOptions}
            value={draft.months}
            onChange={(v) => set('months', v)}
            placeholder={draft.kind === 'quarterly' ? 'Jan / Apr / Jul / Oct' : 'Jan'}
          />
        )}
        {draft.kind !== 'daily' && draft.kind !== 'weekly' && (
          <MultiSelect
            label={t('checklist.whichDate')}
            description={t('checklist.lastDayHint')}
            data={dayOptions}
            value={draft.monthDays}
            onChange={(v) => set('monthDays', v)}
            placeholder={draft.kind === 'fortnightly' ? `1 ${t('common.and')} 15` : '1'}
          />
        )}
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('checklist.colProof')}
          </Text>
          <SegmentedControl
            value={draft.proofType}
            onChange={(v) => set('proofType', v as ProofType)}
            data={[
              { value: 'none', label: t('proof.none') },
              { value: 'photo', label: t('proof.photo') },
              { value: 'number', label: t('proof.number') },
            ]}
          />
        </Stack>
        <TaskFormPicker value={draft.formId} onChange={(v) => set('formId', v)} />
        <Select
          label={t('checklist.onHoliday')}
          data={holidayOptions(t)}
          value={draft.holidayRule}
          allowDeselect={false}
          onChange={(v) => set('holidayRule', (v as ChecklistHolidayRule) ?? 'next_working_day')}
        />
        <Group grow align="flex-start">
          <TextInput
            label={t('checklist.startsOn')}
            type="date"
            value={draft.startsOn}
            onChange={(e) => set('startsOn', e.currentTarget.value)}
          />
          <NumberInput
            label={t('checklist.grace')}
            placeholder={t('checklist.default')}
            min={0}
            max={1440}
            value={draft.graceMinutes}
            onChange={(v) => set('graceMinutes', v === '' ? '' : Number(v))}
          />
        </Group>

        <Divider label={t('checklist.rulesTitle')} labelPosition="left" mt="xs" />
        <Group grow align="flex-start">
          <TextInput
            label={t('checklist.endsOn')}
            type="date"
            value={draft.endsOn}
            onChange={(e) => set('endsOn', e.currentTarget.value)}
          />
          <NumberInput
            label={t('checklist.remindBefore')}
            placeholder="—"
            min={5}
            max={1440}
            value={draft.remindBeforeMinutes}
            onChange={(v) => set('remindBeforeMinutes', v === '' ? '' : Number(v))}
          />
        </Group>
        <MultiSelect
          label={t('checklist.escalateTo')}
          data={people}
          value={draft.escalateTo}
          onChange={(v) => set('escalateTo', v)}
          searchable
          clearable
        />

        <Button mt="sm" onClick={() => void save()} loading={saving} disabled={!draft.title.trim() || !draft.doerUserId}>
          {editing ? t('common.save') : t('checklist.saveStarts', { date: startLabel(locale, draft.startsOn) })}
        </Button>
        {editing?.locked ? (
          <Alert color="info" variant="light" p="xs">
            {t('checklist.lockedNote')}
          </Alert>
        ) : (
          <Text size="xs" c="dimmed">
            {t('checklist.saveNote')}
          </Text>
        )}
      </Stack>
    </Drawer>
  );
}
