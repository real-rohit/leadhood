'use client';

import React, { useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import {
  TaskEngineAdmin,
  type HelpSlipCategory,
  type HoldGroup,
  type HoldReason,
  type HoldWho,
  type TaskEngineSettings,
  type WorkKind,
} from '@/services/task-engine.service';
import { SaveBar, useSettingsDraft } from './AlertsSettings';
import { memberOptions, useTeamMembers } from './useTaskEngineRefs';
import { TE_LANGUAGES, TE_LANGUAGE_QUERY, useTe, type TeKey } from '@/i18n/task-engine';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const KINDS: WorkKind[] = ['fms', 'decision', 'checklist', 'delegation', 'material', 'lead'];
const HOLD_GROUPS: HoldGroup[] = ['customer', 'material', 'machine', 'owner', 'other'];
const HOLD_ROLES: HoldWho['roles'] = ['owner', 'admin', 'manager', 'pc'];

/** Who may hold / release with a reason: roles and / or named people. */
export function WhoPicker({
  label,
  value,
  onChange,
  people,
  disabled,
  withTemplates,
  withScope,
}: {
  label: string;
  value: HoldWho;
  onChange: (v: HoldWho) => void;
  people: { value: string; label: string }[];
  disabled?: boolean;
  /** Also pick member templates (Settings → Permissions). */
  withTemplates?: boolean;
  /** Offer "Only the owner / Chosen people / Everyone" first. */
  withScope?: boolean;
}) {
  const { t } = useTe();
  const scope: 'owner' | 'chosen' | 'everyone' = value.everyone
    ? 'everyone'
    : !value.roles.length && !value.userIds.length && !(value.teamRoles ?? []).length
      ? 'owner'
      : 'chosen';
  const { data: teamsOv } = useQuery({
    queryKey: ['task-engine-teams-overview'],
    queryFn: () => TaskEngineAdmin.teamsOverview(),
    staleTime: 60_000,
  });
  const { data: templates } = useQuery({
    queryKey: ['member-templates'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/organizations/member-templates'),
    enabled: !!withTemplates,
    staleTime: 60_000,
  });
  const teamRoles = (teamsOv?.roles ?? []).filter((r) => r.key !== 'worker');
  const scopeControl = withScope ? (
    <Stack gap={2}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      <SegmentedControl
        data={[
          { value: 'owner', label: t('who.onlyOwner') },
          { value: 'chosen', label: t('who.chosen') },
          { value: 'everyone', label: t('who.everyone') },
        ]}
        value={scope}
        onChange={(v) =>
          onChange(
            v === 'everyone'
              ? { ...value, everyone: true }
              : v === 'owner'
                ? { roles: [], userIds: [] }
                : { ...value, everyone: false, roles: value.roles.length ? value.roles : ['admin'] },
          )
        }
        disabled={disabled}
      />
    </Stack>
  ) : null;
  if (withScope && scope !== 'chosen') return scopeControl;
  return (
    <Stack gap={4}>
      {scopeControl}
      <MultiSelect
        label={withScope ? undefined : label}
        data={HOLD_ROLES.map((r) => ({ value: r, label: t(`hold.role.${r}` as TeKey) }))}
        value={value.roles}
        onChange={(v) => onChange({ ...value, roles: v as HoldWho['roles'] })}
        disabled={disabled}
      />
      <MultiSelect
        placeholder={t('hold.alsoPeople')}
        data={people}
        value={value.userIds}
        onChange={(v) => onChange({ ...value, userIds: v })}
        searchable
        clearable
        disabled={disabled}
      />
      {teamRoles.length > 0 && (
        <MultiSelect
          placeholder={t('hold.alsoTeamRoles')}
          data={teamRoles.map((r) => ({ value: r.key, label: r.name }))}
          value={value.teamRoles ?? []}
          onChange={(v) => onChange({ ...value, teamRoles: v })}
          clearable
          disabled={disabled}
        />
      )}
      {withTemplates && (templates?.length ?? 0) > 0 && (
        <MultiSelect
          placeholder={t('hold.alsoTemplates')}
          data={(templates ?? []).map((tp) => ({ value: tp.id, label: tp.name }))}
          value={value.templateIds ?? []}
          onChange={(v) => onChange({ ...value, templateIds: v })}
          clearable
          disabled={disabled}
        />
      )}
    </Stack>
  );
}

function Section({
  title,
  hint,
  later,
  children,
}: {
  title: string;
  hint?: string;
  later?: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTe();
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Stack gap={2}>
            <Title order={5}>{title}</Title>
            {hint && (
              <Text size="sm" c="dimmed">
                {hint}
              </Text>
            )}
          </Stack>
          {later && (
            <Badge variant="light" color="neutral" style={{ flexShrink: 0 }}>
              {t('rules.later')}
            </Badge>
          )}
        </Group>
        {children}
      </Stack>
    </Card>
  );
}

/**
 * Rules setup (Phase 2 §3.3): every business rule of the work system in one place,
 * owner-editable. Nothing here is hard-coded in the product — these are only the
 * starting values. Sections for parts not built yet are saved now and marked.
 */
export function RulesSettings({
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
  const queryClient = useQueryClient();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { draft, setDraft, dirty } = useSettingsDraft(settings);
  const [saving, setSaving] = useState(false);
  if (!draft) return null;

  const patch = <K extends keyof TaskEngineSettings>(key: K, value: Partial<TaskEngineSettings[K]>) =>
    setDraft({ ...draft, [key]: { ...(draft[key] as object), ...value } as TaskEngineSettings[K] });
  const setCategories = (categories: HelpSlipCategory[]) => patch('helpSlip', { categories });

  const badTimes = draft.helpSlip.digestTimes.filter((t) => !HHMM.test(t));
  const save = async () => {
    if (badTimes.length) {
      notifications.show({ color: 'danger', message: t('rules.badDigestTime') });
      return;
    }
    if (!HHMM.test(draft.delegation.defaultTime)) {
      notifications.show({ color: 'danger', message: t('rules.badDelegationTime') });
      return;
    }
    if (draft.helpSlip.categories.some((c) => !c.label.trim())) {
      notifications.show({ color: 'danger', message: t('rules.categoryName') });
      return;
    }
    if (draft.hold.reasons.some((r) => !r.label.trim())) {
      notifications.show({ color: 'danger', message: t('hold.reasonName') });
      return;
    }
    setSaving(true);
    try {
      onSaved(
        await (saveTo ?? TaskEngineAdmin.saveSettings)({
          language: draft.language,
          roles: draft.roles,
          score: draft.score,
          notRequired: draft.notRequired,
          proof: draft.proof,
          delegation: draft.delegation,
          checklist: draft.checklist,
          commitment: draft.commitment,
          whatsappReplies: draft.whatsappReplies,
          hold: draft.hold,
          moveBlock: draft.moveBlock,
          stepData: draft.stepData,
          helpSlip: {
            ...settings.helpSlip,
            categories: draft.helpSlip.categories,
            digestTimes: draft.helpSlip.digestTimes,
            requireSolutions: draft.helpSlip.requireSolutions,
            allowNoIdea: draft.helpSlip.allowNoIdea,
          },
        }),
      );
      notifications.show({ color: 'success', message: t('rules.saved') });
      // The org default may have changed what everyone reads.
      void queryClient.invalidateQueries({ queryKey: TE_LANGUAGE_QUERY });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.notSaved'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const { score, notRequired: nr, delegation, commitment, helpSlip } = draft;

  return (
    <Stack gap="md">
      <Alert color="info" variant="light">
        {t('rules.intro')}
      </Alert>

      <Section title={t('rules.languageTitle')} hint={t('rules.languageHint')}>
        <Select
          data={TE_LANGUAGES}
          value={draft.language ?? 'english'}
          allowDeselect={false}
          onChange={(v) => setDraft({ ...draft, language: (v as TaskEngineSettings['language']) ?? 'english' })}
          disabled={!canEdit}
          maw={320}
        />
      </Section>

      <Section title={t('rules.pcTitle')} hint={t('rules.pcHint')}>
        <MultiSelect
          data={people}
          value={draft.roles.pcUserIds}
          onChange={(v) => patch('roles', { pcUserIds: v })}
          placeholder={t('rules.pcNone')}
          searchable
          disabled={!canEdit}
        />
      </Section>

      <Section title={t('rules.testTitle')} hint={t('rules.testHint')}>
        <MultiSelect
          data={people}
          value={draft.roles.testUserIds ?? []}
          onChange={(v) => patch('roles', { testUserIds: v })}
          placeholder={t('rules.testNone')}
          searchable
          disabled={!canEdit}
        />
      </Section>

      <Section
        title={t('rules.scoreTitle')}
        hint={t('rules.scoreHint')}
      >
        <Text size="sm" fw={600}>
          {t('rules.scoreKinds')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          {KINDS.map((kind) => (
            <Switch
              key={kind}
              label={t(`rules.kind.${kind}` as TeKey)}
              checked={score.kinds[kind]}
              onChange={(e) =>
                patch('score', { kinds: { ...score.kinds, [kind]: e.currentTarget.checked } })
              }
              disabled={!canEdit}
            />
          ))}
        </SimpleGrid>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Select
            label={t('rules.weekStarts')}
            data={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: t(`weekdayLong.${i}` as TeKey) }))}
            value={String(score.weekStartsOn)}
            allowDeselect={false}
            onChange={(v) => patch('score', { weekStartsOn: Number(v ?? 1) })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.grace')}
            description={t('rules.graceHint')}
            min={0}
            max={1440}
            value={score.graceMinutes}
            onChange={(v) => patch('score', { graceMinutes: Number(v) || 0 })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.greenUpTo')}
            description={t('rules.greenHint')}
            min={-100}
            max={0}
            value={score.thresholds.greenMin}
            onChange={(v) => patch('score', { thresholds: { ...score.thresholds, greenMin: Number(v) || 0 } })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.yellowUpTo')}
            description={t('rules.yellowHint')}
            min={-100}
            max={0}
            value={score.thresholds.yellowMin}
            onChange={(v) => patch('score', { thresholds: { ...score.thresholds, yellowMin: Number(v) || 0 } })}
            disabled={!canEdit}
          />
        </SimpleGrid>
      </Section>

      <Section title={t('rules.nrTitle')} hint={t('rules.nrHint')}>
        <Switch
          label={t('rules.nrNeedsOk')}
          description={t('rules.nrNeedsOkHint')}
          checked={nr.needsConfirm}
          onChange={(e) => patch('notRequired', { needsConfirm: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <MultiSelect
            label={t('rules.nrWho')}
            data={people}
            value={nr.confirmUserIds}
            onChange={(v) => patch('notRequired', { confirmUserIds: v })}
            placeholder={t('rules.emptyPc')}
            searchable
            disabled={!canEdit || !nr.needsConfirm}
          />
          <Select
            label={t('rules.nrWhilePending')}
            data={[
              { value: 'open_next', label: t('rules.nrOpenNext') },
              { value: 'wait', label: t('rules.nrWait') },
            ]}
            value={nr.whilePending}
            allowDeselect={false}
            onChange={(v) => patch('notRequired', { whilePending: (v as 'open_next' | 'wait') ?? 'open_next' })}
            disabled={!canEdit || !nr.needsConfirm}
          />
          <NumberInput
            label={t('rules.nrHours')}
            min={1}
            max={336}
            value={nr.noReplyAfterHours}
            onChange={(v) => patch('notRequired', { noReplyAfterHours: Number(v) || 24 })}
            disabled={!canEdit || !nr.needsConfirm}
          />
          <Select
            label={t('rules.nrNoReply')}
            data={[
              { value: 'escalate', label: t('rules.nrEscalate') },
              { value: 'auto_approve', label: t('rules.nrAutoOk') },
            ]}
            value={nr.noReplyAction}
            allowDeselect={false}
            onChange={(v) =>
              patch('notRequired', { noReplyAction: (v as 'escalate' | 'auto_approve') ?? 'escalate' })
            }
            disabled={!canEdit || !nr.needsConfirm}
          />
          {nr.noReplyAction === 'escalate' && (
            <MultiSelect
              label={t('rules.nrEscalateTo')}
              data={people}
              value={nr.escalateToUserIds}
              onChange={(v) => patch('notRequired', { escalateToUserIds: v })}
              placeholder={t('rules.emptyOwner')}
              searchable
              disabled={!canEdit || !nr.needsConfirm}
            />
          )}
        </SimpleGrid>
        <Text size="sm" c="dimmed">
          {t('rules.nrNote')}
        </Text>
      </Section>

      <Section title={t('checklist.colProof')}>
        <Switch
          label={t('rules.cameraOnly')}
          description={t('rules.cameraOnlyHint')}
          checked={draft.proof.cameraOnly}
          onChange={(e) => patch('proof', { cameraOnly: e.currentTarget.checked })}
          disabled={!canEdit}
        />
      </Section>

      <Section title={t('rules.delegationTitle')} hint={t('rules.delegationHint')}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <NumberInput
            label={t('rules.yellowAfter')}
            min={1}
            max={20}
            value={delegation.yellowAfterChanges}
            onChange={(v) => patch('delegation', { yellowAfterChanges: Number(v) || 1 })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.redAfter')}
            min={1}
            max={20}
            value={delegation.redAfterChanges}
            onChange={(v) => patch('delegation', { redAfterChanges: Number(v) || 2 })}
            disabled={!canEdit}
          />
        </SimpleGrid>
        <TextInput
          label={t('rules.defaultTime')}
          description={t('rules.defaultTimeHint')}
          value={delegation.defaultTime}
          onChange={(e) => patch('delegation', { defaultTime: e.currentTarget.value })}
          error={HHMM.test(delegation.defaultTime) ? undefined : t('rules.hhmmExample')}
          disabled={!canEdit}
          maw={320}
        />
        <Switch
          label={t('rules.overdueRed')}
          checked={delegation.overdueIsRed}
          onChange={(e) => patch('delegation', { overdueIsRed: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <Switch
          label={t('rules.freezeOnDone')}
          checked={delegation.freezeOnDone}
          onChange={(e) => patch('delegation', { freezeOnDone: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <Select
          label={t('rules.remarkOnDone')}
          data={[
            { value: 'off', label: t('rules.remarkOff') },
            { value: 'optional', label: t('rules.remarkOptional') },
            { value: 'required', label: t('rules.remarkRequired') },
          ]}
          value={delegation.remarkOnDone ?? 'optional'}
          onChange={(v) => v && patch('delegation', { remarkOnDone: v as 'off' | 'optional' | 'required' })}
          allowDeselect={false}
          disabled={!canEdit}
          maw={320}
        />
        <Switch
          label={t('rules.followUpOnDone')}
          checked={delegation.followUpOnDone ?? true}
          onChange={(e) => patch('delegation', { followUpOnDone: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <Switch
          label={t('rules.giverCheck')}
          description={t('rules.giverCheckHint')}
          checked={delegation.giverCheck ?? false}
          onChange={(e) => patch('delegation', { giverCheck: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <Switch
          label={t('rules.doerAsksTime')}
          checked={delegation.doerAsksTime ?? true}
          onChange={(e) => patch('delegation', { doerAsksTime: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <Switch
          label={t('rules.dueRequired')}
          checked={delegation.dueRequired ?? false}
          onChange={(e) => patch('delegation', { dueRequired: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <NumberInput
          label={t('rules.noDueRemindDays')}
          description={t('rules.noDueRemindHint')}
          min={0}
          max={30}
          value={delegation.noDueRemindDays ?? 3}
          onChange={(v) => patch('delegation', { noDueRemindDays: Number(v) || 0 })}
          disabled={!canEdit}
          maw={320}
        />
        <Switch
          label={t('rules.progressUpdates')}
          checked={delegation.progressUpdates ?? true}
          onChange={(e) => patch('delegation', { progressUpdates: e.currentTarget.checked })}
          disabled={!canEdit}
        />
      </Section>

      <Section title={t('rules.missedTitle')}>
        <Switch
          label={t('rules.expireDaily')}
          description={t('rules.expireDailyHint')}
          checked={draft.checklist.expireDaily}
          onChange={(e) => patch('checklist', { expireDaily: e.currentTarget.checked })}
          disabled={!canEdit}
        />
      </Section>

      <Section title={t('rules.commitmentTitle')}>
        <Switch
          label={t('rules.lockOnSign')}
          checked={commitment.lockOnSign}
          onChange={(e) => patch('commitment', { lockOnSign: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <MultiSelect
          label={t('rules.editors')}
          data={people}
          value={commitment.editorUserIds}
          onChange={(v) => patch('commitment', { editorUserIds: v })}
          placeholder={t('rules.emptyOwnerPc')}
          searchable
          disabled={!canEdit || !commitment.lockOnSign}
        />
        <Switch
          label={t('rules.reasonRequired')}
          checked={commitment.reasonRequired}
          onChange={(e) => patch('commitment', { reasonRequired: e.currentTarget.checked })}
          disabled={!canEdit}
        />
      </Section>

      <Section
        title={t('rules.slipTitle')}
        hint={t('rules.slipHint')}
      >
        <Stack gap="xs">
          {helpSlip.categories.map((c, i) => (
            <Card key={i} withBorder radius="sm" p="sm">
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                <TextInput
                  label={t('rules.category')}
                  placeholder={t('rules.categoryPlaceholder')}
                  value={c.label}
                  onChange={(e) =>
                    setCategories(helpSlip.categories.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)))
                  }
                  disabled={!canEdit}
                />
                <MultiSelect
                  label={t('rules.solver')}
                  data={people}
                  value={c.solverUserIds}
                  onChange={(v) =>
                    setCategories(helpSlip.categories.map((x, j) => (j === i ? { ...x, solverUserIds: v } : x)))
                  }
                  searchable
                  disabled={!canEdit}
                />
                <NumberInput
                  label={t('rules.answerHours')}
                  min={1}
                  max={336}
                  value={c.answerWithinHours}
                  onChange={(v) =>
                    setCategories(
                      helpSlip.categories.map((x, j) => (j === i ? { ...x, answerWithinHours: Number(v) || 4 } : x)),
                    )
                  }
                  disabled={!canEdit}
                />
                <Group align="flex-end" wrap="nowrap" gap="xs">
                  <MultiSelect
                    label={t('rules.fallback')}
                    data={people}
                    value={c.fallbackUserIds}
                    onChange={(v) =>
                      setCategories(helpSlip.categories.map((x, j) => (j === i ? { ...x, fallbackUserIds: v } : x)))
                    }
                    placeholder={t('rules.emptyPcOwner')}
                    searchable
                    disabled={!canEdit}
                    style={{ flex: 1 }}
                  />
                  {canEdit && (
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      size="lg"
                      aria-label={t('common.delete')}
                      onClick={() => setCategories(helpSlip.categories.filter((_, j) => j !== i))}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  )}
                </Group>
              </SimpleGrid>
            </Card>
          ))}
          {canEdit && (
            <Button
              variant="light"
              leftSection={<IconPlus size={14} />}
              w="fit-content"
              onClick={() =>
                setCategories([
                  ...helpSlip.categories,
                  { label: '', solverUserIds: [], answerWithinHours: 4, fallbackUserIds: [] },
                ])
              }
            >
              {t('rules.addCategory')}
            </Button>
          )}
        </Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TagsInput
            label={t('rules.digestTimes')}
            description={t('rules.digestTimesHint')}
            value={helpSlip.digestTimes}
            onChange={(v) => patch('helpSlip', { digestTimes: v })}
            error={badTimes.length ? t('rules.badTimes', { list: badTimes.join(', ') }) : undefined}
            disabled={!canEdit}
          />
          <Switch
            label={t('rules.allowNoIdea')}
            description={t('rules.allowNoIdeaHint')}
            checked={helpSlip.allowNoIdea}
            onChange={(e) => patch('helpSlip', { allowNoIdea: e.currentTarget.checked })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.requireSolutions')}
            min={0}
            max={5}
            value={helpSlip.requireSolutions}
            onChange={(v) => patch('helpSlip', { requireSolutions: Number(v) || 0 })}
            disabled={!canEdit}
          />
        </SimpleGrid>
      </Section>

      <Section
        title={t('rules.waTitle')}
        hint={t('rules.waHint')}
      >
        <Switch
          label={t('rules.waOn')}
          description={t('rules.waOnHint')}
          checked={draft.whatsappReplies.enabled}
          onChange={(e) => patch('whatsappReplies', { enabled: e.currentTarget.checked })}
          disabled={!canEdit}
        />
        <MultiSelect
          label={t('rules.waTest')}
          description={t('rules.waTestHint')}
          data={people}
          value={draft.whatsappReplies.testUserIds}
          onChange={(v) => patch('whatsappReplies', { testUserIds: v })}
          searchable
          disabled={!canEdit}
        />
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <NumberInput
            label={t('rules.waUndo')}
            min={1}
            max={120}
            value={draft.whatsappReplies.undoMinutes}
            onChange={(v) => patch('whatsappReplies', { undoMinutes: Number(v) || 10 })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.waPhotoWindow')}
            min={1}
            max={60}
            value={draft.whatsappReplies.photoWindowMinutes}
            onChange={(v) => patch('whatsappReplies', { photoWindowMinutes: Number(v) || 5 })}
            disabled={!canEdit}
          />
          <NumberInput
            label={t('rules.waCooldown')}
            min={1}
            max={240}
            value={draft.whatsappReplies.failReplyCooldownMinutes}
            onChange={(v) => patch('whatsappReplies', { failReplyCooldownMinutes: Number(v) || 10 })}
            disabled={!canEdit}
          />
        </SimpleGrid>
      </Section>

      <Section title={t('hold.settingsTitle')} hint={t('hold.settingsHint')}>
        <Stack gap="xs">
          {draft.hold.reasons.map((r, i) => {
            const setReason = (next: Partial<HoldReason>) =>
              setDraft({
                ...draft,
                hold: { reasons: draft.hold.reasons.map((x, j) => (j === i ? { ...x, ...next } : x)) },
              });
            return (
              <Card key={r.id || i} withBorder radius="sm" p="sm" opacity={r.active ? 1 : 0.6}>
                <Stack gap="xs">
                  <Group align="flex-end" wrap="nowrap">
                    <TextInput
                      label={t('hold.reason')}
                      value={r.label}
                      onChange={(e) => setReason({ label: e.currentTarget.value })}
                      disabled={!canEdit}
                      style={{ flex: 1 }}
                    />
                    <Select
                      label={t('hold.group')}
                      data={HOLD_GROUPS.map((g) => ({ value: g, label: t(`hold.group.${g}` as TeKey) }))}
                      value={r.group}
                      onChange={(v) => setReason({ group: (v as HoldGroup) ?? 'other' })}
                      allowDeselect={false}
                      disabled={!canEdit}
                      w={160}
                    />
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      aria-label={t('common.delete')}
                      disabled={!canEdit}
                      onClick={() =>
                        setDraft({ ...draft, hold: { reasons: draft.hold.reasons.filter((_, j) => j !== i) } })
                      }
                      mb={4}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Group>
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <WhoPicker
                      label={t('hold.whoHolds')}
                      value={r.holdBy}
                      onChange={(holdBy) => setReason({ holdBy })}
                      people={people}
                      disabled={!canEdit}
                    />
                    <WhoPicker
                      label={t('hold.whoReleases')}
                      value={r.releaseBy}
                      onChange={(releaseBy) => setReason({ releaseBy })}
                      people={people}
                      disabled={!canEdit}
                    />
                  </SimpleGrid>
                  <Group gap="lg" align="flex-end">
                    <Switch
                      label={t('hold.pausesClock')}
                      checked={r.pausesClock}
                      onChange={(e) => setReason({ pausesClock: e.currentTarget.checked })}
                      disabled={!canEdit}
                    />
                    <NumberInput
                      label={t('hold.remindAfter')}
                      min={0}
                      max={365}
                      value={r.remindAfterDays}
                      onChange={(v) => setReason({ remindAfterDays: Number(v) || 0 })}
                      disabled={!canEdit}
                      w={150}
                    />
                    <Switch
                      label={t('hold.noteRequiredLabel')}
                      checked={r.noteRequired}
                      onChange={(e) => setReason({ noteRequired: e.currentTarget.checked })}
                      disabled={!canEdit}
                    />
                    <Switch
                      label={t('hold.active')}
                      checked={r.active}
                      onChange={(e) => setReason({ active: e.currentTarget.checked })}
                      disabled={!canEdit}
                    />
                  </Group>
                </Stack>
              </Card>
            );
          })}
          <Button
            variant="light"
            leftSection={<IconPlus size={16} />}
            disabled={!canEdit}
            style={{ alignSelf: 'flex-start' }}
            onClick={() =>
              setDraft({
                ...draft,
                hold: {
                  reasons: [
                    ...draft.hold.reasons,
                    {
                      id: '',
                      label: '',
                      group: 'other',
                      pausesClock: true,
                      holdBy: { roles: ['owner', 'admin', 'pc'], userIds: [] },
                      releaseBy: { roles: ['owner', 'admin', 'pc'], userIds: [] },
                      remindAfterDays: 7,
                      noteRequired: false,
                      active: true,
                    },
                  ],
                },
              })
            }
          >
            {t('hold.addReason')}
          </Button>
        </Stack>
      </Section>

      <Section title={t('rules.moveTitle')} hint={t('rules.moveHint')}>
        <WhoPicker
          withScope
          label={t('rules.moveRoles')}
          value={draft.moveBlock.by}
          onChange={(by) => setDraft({ ...draft, moveBlock: { ...draft.moveBlock, by } })}
          people={people}
          disabled={!canEdit}
        />
        <TagsInput
          label={t('rules.moveReasons')}
          value={draft.moveBlock.reasons}
          onChange={(reasons) => setDraft({ ...draft, moveBlock: { ...draft.moveBlock, reasons } })}
          disabled={!canEdit}
        />
      </Section>

      <Section title={t('rules.stepDataTitle')} hint={t('rules.stepDataHint')}>
        <WhoPicker
          withScope
          label={t('rules.stepDataWho')}
          value={draft.stepData.by}
          onChange={(by) => setDraft({ ...draft, stepData: { ...draft.stepData, by } })}
          people={people}
          disabled={!canEdit}
        />
        <Switch
          label={t('rules.stepDataDoers')}
          checked={draft.stepData.stepDoers}
          onChange={(e) =>
            setDraft({ ...draft, stepData: { ...draft.stepData, stepDoers: e.currentTarget.checked } })
          }
          disabled={!canEdit}
        />
      </Section>

      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void save()}
        onReset={() => setDraft(settings)}
        canEdit={canEdit}
      />
    </Stack>
  );
}
