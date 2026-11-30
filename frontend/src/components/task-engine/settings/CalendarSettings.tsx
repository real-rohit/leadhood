'use client';

import React, { useState } from 'react';
import {
  ActionIcon,
  Button,
  Card,
  Chip,
  Group,
  Select,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { TaskEngineAdmin, type TaskEngineSettings } from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from './useTaskEngineRefs';
import { SaveBar, useSettingsDraft } from './AlertsSettings';
import { weekdayShort } from '../checklist-labels';
import { useTe } from '@/i18n/task-engine';

/** Settings → Reasons + calendar: skip / help reasons, working days, holidays, leave with backup. */
export function CalendarSettings({
  settings,
  onSaved,
  canEdit,
  saveTo,
}: {
  settings: TaskEngineSettings;
  onSaved: (s: TaskEngineSettings) => void;
  canEdit: boolean;
  /** Save somewhere else than the org settings (a group / chain override, G4). */
  saveTo?: (patch: Partial<TaskEngineSettings>) => Promise<TaskEngineSettings>;
}) {
  const { t } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { draft, setDraft, dirty } = useSettingsDraft(settings);
  const [saving, setSaving] = useState(false);
  if (!draft) return null;

  const save = async () => {
    const badLeave = draft.leaves.find((l) => !l.userId || !l.from || !l.to || l.from > l.to);
    if (badLeave) {
      notifications.show({ color: 'danger', message: t('calendar.badLeave') });
      return;
    }
    setSaving(true);
    try {
      onSaved(
        await (saveTo ?? TaskEngineAdmin.saveSettings)({
          skipReasons: draft.skipReasons,
          helpSlip: { ...draft.helpSlip, reasons: draft.helpSlip.reasons },
          workingDays: draft.workingDays,
          holidays: draft.holidays.filter((h) => h.date),
          leaves: draft.leaves,
        }),
      );
      notifications.show({ color: 'success', message: t('common.saved') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="lg">
      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('calendar.reasons')}</Title>
          <TagsInput
            label={t('calendar.skipReasons')}
            value={draft.skipReasons}
            onChange={(v) => setDraft({ ...draft, skipReasons: v })}
            disabled={!canEdit}
          />
          <TagsInput
            label={t('calendar.blockReasons')}
            value={draft.helpSlip.reasons}
            onChange={(v) => setDraft({ ...draft, helpSlip: { ...draft.helpSlip, reasons: v } })}
            disabled={!canEdit}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('calendar.daysTitle')}</Title>
          <Text size="sm" c="dimmed">
            {t('calendar.daysHint')}
          </Text>
          <Chip.Group
            multiple
            value={draft.workingDays.map(String)}
            onChange={(v) => setDraft({ ...draft, workingDays: (v as string[]).map(Number).sort() })}
          >
            <Group gap="xs">
              {Array.from({ length: 7 }, (_, i) => (
                <Chip key={i} value={String(i)} disabled={!canEdit}>
                  {weekdayShort(t, i)}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
          <Text size="sm" fw={600} mt="sm">
            {t('calendar.holidays')}
          </Text>
          {draft.holidays.map((h, i) => (
            <Group key={i} gap="xs" align="flex-end">
              <TextInput
                type="date"
                label={i === 0 ? t('calendar.date') : undefined}
                value={h.date}
                onChange={(e) =>
                  setDraft({ ...draft, holidays: draft.holidays.map((x, j) => (j === i ? { ...x, date: e.currentTarget.value } : x)) })
                }
                disabled={!canEdit}
              />
              <TextInput
                label={i === 0 ? t('calendar.name') : undefined}
                placeholder="Diwali"
                value={h.label ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, holidays: draft.holidays.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)) })
                }
                disabled={!canEdit}
              />
              {canEdit && (
                <ActionIcon variant="subtle" color="danger" onClick={() => setDraft({ ...draft, holidays: draft.holidays.filter((_, j) => j !== i) })} mb={4}>
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
          ))}
          {canEdit && (
            <Button size="xs" variant="light" w="fit-content" leftSection={<IconPlus size={14} />} onClick={() => setDraft({ ...draft, holidays: [...draft.holidays, { date: '' }] })}>
              {t('calendar.addHoliday')}
            </Button>
          )}
        </Stack>
      </Card>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Title order={5}>{t('calendar.leaveTitle')}</Title>
          <Text size="sm" c="dimmed">
            {t('calendar.leaveHint')}
          </Text>
          {draft.leaves.map((l, i) => {
            const setLeave = (patch: Partial<typeof l>) =>
              setDraft({ ...draft, leaves: draft.leaves.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <Group key={i} gap="xs" align="flex-end" wrap="wrap">
                <Select label={t('glance.colPerson')} w={180} data={people} value={l.userId || null} onChange={(v) => setLeave({ userId: v ?? '' })} searchable disabled={!canEdit} />
                <TextInput type="date" label={t('calendar.from')} value={l.from} onChange={(e) => setLeave({ from: e.currentTarget.value })} disabled={!canEdit} />
                <TextInput type="date" label={t('calendar.to')} value={l.to} onChange={(e) => setLeave({ to: e.currentTarget.value })} disabled={!canEdit} />
                <Select label="Backup" w={180} data={people} value={l.backupUserId ?? null} onChange={(v) => setLeave({ backupUserId: v })} searchable clearable disabled={!canEdit} />
                {canEdit && (
                  <ActionIcon variant="subtle" color="danger" onClick={() => setDraft({ ...draft, leaves: draft.leaves.filter((_, j) => j !== i) })} mb={4}>
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
            );
          })}
          {canEdit && (
            <Button size="xs" variant="light" w="fit-content" leftSection={<IconPlus size={14} />} onClick={() => setDraft({ ...draft, leaves: [...draft.leaves, { userId: '', from: '', to: '', backupUserId: null }] })}>
              {t('calendar.addLeave')}
            </Button>
          )}
        </Stack>
      </Card>

      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={() => setDraft(settings)} canEdit={canEdit} />
    </Stack>
  );
}
