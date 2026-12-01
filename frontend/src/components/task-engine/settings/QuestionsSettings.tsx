'use client';

import React, { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import {
  TaskEngineAdmin,
  type AskChannel,
  type QuestionReceiver,
  type QuestionSettings,
  type TaskEngineSettings,
} from '@/services/task-engine.service';
import { SaveBar, useSettingsDraft } from './AlertsSettings';
import { memberOptions, useTeamMembers } from './useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';

const KINDS: QuestionReceiver['kind'][] = ['assigner', 'pc', 'owner', 'users'];
const ROLES = ['owner', 'admin', 'manager', 'pc'] as const;

/** An ordered list of who gets it: the giver, the PC, the owner or named people. */
function ReceiverList({
  label,
  value,
  onChange,
  people,
  allowAssigner,
  disabled,
}: {
  label: string;
  value: QuestionReceiver[];
  onChange: (v: QuestionReceiver[]) => void;
  people: { value: string; label: string }[];
  allowAssigner: boolean;
  disabled?: boolean;
}) {
  const { t } = useTe();
  const kinds = allowAssigner ? KINDS : KINDS.filter((k) => k !== 'assigner');
  const set = (i: number, r: QuestionReceiver) => onChange(value.map((x, j) => (j === i ? r : x)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...value];
    const [item] = next.splice(i, 1);
    next.splice(i + d, 0, item);
    onChange(next);
  };
  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      {value.map((r, i) => (
        <Group key={i} gap="xs" wrap="nowrap" align="flex-start">
          <Text size="sm" c="dimmed" w={20} pt={6}>
            {i + 1}.
          </Text>
          <Select
            w={190}
            allowDeselect={false}
            data={kinds.map((k) => ({ value: k, label: t(`q.set.receiver.${k}` as TeKey) }))}
            value={r.kind}
            onChange={(k) => k && set(i, k === 'users' ? { kind: 'users', userIds: [] } : { kind: k as QuestionReceiver['kind'] })}
            disabled={disabled}
          />
          {r.kind === 'users' && (
            <MultiSelect
              style={{ flex: 1 }}
              data={people}
              value={r.userIds ?? []}
              onChange={(ids) => set(i, { kind: 'users', userIds: ids })}
              placeholder={t('q.set.receiver.people')}
              searchable
              disabled={disabled}
            />
          )}
          {!disabled && (
            <Group gap={2} wrap="nowrap" ml="auto">
              <ActionIcon variant="subtle" color="gray" disabled={i === 0} onClick={() => move(i, -1)} aria-label="up">
                <IconArrowUp size={16} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="gray"
                disabled={i === value.length - 1}
                onClick={() => move(i, 1)}
                aria-label="down"
              >
                <IconArrowDown size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="red" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="remove">
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          )}
        </Group>
      ))}
      {!disabled && (
        <Group>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPlus size={14} />}
            onClick={() => onChange([...value, { kind: kinds.includes('pc') ? 'pc' : kinds[0] }])}
          >
            {t('q.set.addStep')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Title order={5}>{title}</Title>
        {children}
      </Stack>
    </Card>
  );
}

/**
 * Settings → Questions: how workers ask. Every choice is the owner's, and one
 * plant / chain may differ from the org (same scope picker as Rules).
 */
export function QuestionsSettings({
  settings,
  onSaved,
  canEdit,
  saveTo,
}: {
  settings: TaskEngineSettings;
  onSaved: (s: TaskEngineSettings) => void;
  canEdit: boolean;
  saveTo?: (patch: Partial<TaskEngineSettings>) => Promise<TaskEngineSettings>;
}) {
  const { t } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { draft, setDraft, dirty } = useSettingsDraft(settings);
  const [saving, setSaving] = useState(false);
  if (!draft) return null;
  const q = draft.questions;
  const set = (patch: Partial<QuestionSettings>) => setDraft({ ...draft, questions: { ...q, ...patch } });
  const off = !canEdit;

  const save = async () => {
    if (q.enabled && q.askModes.includes('route') && !q.routeOrder.length) {
      notifications.show({ color: 'danger', message: t('q.set.noRoute') });
      return;
    }
    setSaving(true);
    try {
      onSaved(await (saveTo ?? TaskEngineAdmin.saveSettings)({ questions: draft.questions }));
      notifications.show({ color: 'success', message: t('q.set.saved') });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const channelData = (list: ('app' | 'web' | 'whatsapp' | 'inapp')[]) =>
    list.map((c) => ({ value: c, label: t(`q.set.channel.${c}` as TeKey) }));

  return (
    <Stack gap="md">
      <Alert color="info" variant="light">
        {t('q.set.intro')}
      </Alert>

      <Section title={t('q.set.enabled')}>
        <Switch checked={q.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} disabled={off} label={t('q.set.enabled')} />
        <MultiSelect
          label={t('q.set.askModes')}
          description={t('q.set.modesHint')}
          data={[
            { value: 'route', label: t('q.set.mode.route') },
            { value: 'pick', label: t('q.set.mode.pick') },
          ]}
          value={q.askModes}
          onChange={(v) => v.length && set({ askModes: v as QuestionSettings['askModes'] })}
          disabled={off || !q.enabled}
        />
        {q.askModes.includes('route') && (
          <ReceiverList
            label={t('q.set.routeOrder')}
            value={q.routeOrder}
            onChange={(v) => set({ routeOrder: v })}
            people={people}
            allowAssigner
            disabled={off || !q.enabled}
          />
        )}
        {q.askModes.includes('pick') && (
          <Stack gap="xs">
            <Text size="sm" fw={500}>
              {t('q.set.pickFrom')}
            </Text>
            <Switch
              label={t('q.set.pickAnyone')}
              checked={q.pickFrom.anyone}
              onChange={(e) => set({ pickFrom: { ...q.pickFrom, anyone: e.currentTarget.checked } })}
              disabled={off || !q.enabled}
            />
            {!q.pickFrom.anyone && (
              <>
                <MultiSelect
                  label={t('q.set.pickRoles')}
                  data={ROLES.map((r) => ({ value: r, label: t(`hold.role.${r}` as TeKey) }))}
                  value={q.pickFrom.roles}
                  onChange={(v) => set({ pickFrom: { ...q.pickFrom, roles: v as QuestionSettings['pickFrom']['roles'] } })}
                  disabled={off || !q.enabled}
                />
                <MultiSelect
                  label={t('q.set.pickPeople')}
                  data={people}
                  value={q.pickFrom.userIds}
                  onChange={(v) => set({ pickFrom: { ...q.pickFrom, userIds: v } })}
                  searchable
                  clearable
                  disabled={off || !q.enabled}
                />
              </>
            )}
          </Stack>
        )}
      </Section>

      <Section title={t('q.set.inquiry')}>
        <Switch
          label={t('q.set.allowInquiry')}
          checked={q.allowGeneralInquiry}
          onChange={(e) => set({ allowGeneralInquiry: e.currentTarget.checked })}
          disabled={off || !q.enabled}
        />
        {q.allowGeneralInquiry && (
          <>
            <ReceiverList
              label={t('q.set.inquiryTargets')}
              value={q.inquiryTargets}
              onChange={(v) => set({ inquiryTargets: v })}
              people={people}
              allowAssigner={false}
              disabled={off || !q.enabled}
            />
            <Select
              label={t('q.set.delivery')}
              allowDeselect={false}
              data={(['all', 'worker_picks', 'sequence'] as const).map((d) => ({
                value: d,
                label: t(`q.set.delivery.${d}` as TeKey),
              }))}
              value={q.inquiryDelivery}
              onChange={(v) => v && set({ inquiryDelivery: v as QuestionSettings['inquiryDelivery'] })}
              disabled={off || !q.enabled}
            />
          </>
        )}
      </Section>

      <Section title={t('q.set.askChannels')}>
        <MultiSelect
          label={t('q.set.askChannels')}
          data={channelData(['app', 'web', 'whatsapp'])}
          value={q.askChannels}
          onChange={(v) => set({ askChannels: v as AskChannel[] })}
          disabled={off || !q.enabled}
        />
        {q.askChannels.includes('whatsapp') && (
          <Text size="xs" c="dimmed">
            {t('q.set.waNote')}
          </Text>
        )}
        <MultiSelect
          label={t('q.set.alertChannels')}
          data={channelData(['inapp', 'whatsapp'])}
          value={q.alertChannels}
          onChange={(v) => set({ alertChannels: v as QuestionSettings['alertChannels'] })}
          disabled={off || !q.enabled}
        />
        <MultiSelect
          label={t('q.set.answerChannels')}
          data={channelData(['inapp', 'whatsapp'])}
          value={q.answerChannels}
          onChange={(v) => set({ answerChannels: v as QuestionSettings['answerChannels'] })}
          disabled={off || !q.enabled}
        />
        <Group>
          <Switch label={t('q.set.photo')} checked={q.allowPhoto} onChange={(e) => set({ allowPhoto: e.currentTarget.checked })} disabled={off || !q.enabled} />
          <Switch label={t('q.set.voice')} checked={q.allowVoice} onChange={(e) => set({ allowVoice: e.currentTarget.checked })} disabled={off || !q.enabled} />
        </Group>
      </Section>

      <Section title={t('q.set.fallback')}>
        <NumberInput
          label={t('q.set.hours')}
          min={1}
          max={336}
          value={q.answerWithinHours}
          onChange={(v) => set({ answerWithinHours: Math.max(1, Number(v) || 1) })}
          disabled={off || !q.enabled}
          w={200}
        />
        <ReceiverList
          label={t('q.set.fallback')}
          value={q.fallbackChain}
          onChange={(v) => set({ fallbackChain: v })}
          people={people}
          allowAssigner={false}
          disabled={off || !q.enabled}
        />
        <Switch
          label={t('q.set.latePc')}
          checked={q.remindPcWhenTaskLate}
          onChange={(e) => set({ remindPcWhenTaskLate: e.currentTarget.checked })}
          disabled={off || !q.enabled}
        />
        <NumberInput
          label={t('q.set.autoClose')}
          min={0}
          max={365}
          value={q.autoCloseAfterDays}
          onChange={(v) => set({ autoCloseAfterDays: Math.max(0, Number(v) || 0) })}
          disabled={off || !q.enabled}
          w={260}
        />
      </Section>

      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onReset={() => setDraft(settings)} canEdit={canEdit} />
    </Stack>
  );
}
