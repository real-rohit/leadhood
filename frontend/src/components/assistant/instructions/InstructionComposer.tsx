'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, MultiSelect, SegmentedControl, Stack, Switch, Text, Textarea } from '@mantine/core';
import { IconSend, IconUsers } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type DirectiveAdmin,
  type DirectiveAudience,
  type DirectiveInput,
  type DirectivePriorityLevel,
  type DirectiveSchedule,
} from '@/services/assistant.service';
import { DirectiveLeadPicker } from '../DirectiveLeadPicker';
import { SchedulePicker, WEEKDAYS } from './SchedulePicker';
import { ScopePicker } from './ScopePicker';
import { knownLead, rememberLeads, type LeadPick } from '../leadPicks';
import { blobToBase64, VoiceRecorder, type RecordedVoice } from '../VoiceNote';

type AudienceMode = 'all' | 'members' | 'teams' | 'roles';
type Expiry = 'today' | '3d' | '7d' | 'none' | 'keep';

const ROLE_LABEL: Record<string, AppKey> = {
  owner: 'webAgent.role.owner',
  admin: 'webAgent.role.admin',
  manager: 'webAgent.role.manager',
  agent: 'webAgent.role.agent',
};

function expiryDate(expiry: Expiry): string | null {
  const d = new Date();
  if (expiry === 'today') {
    d.setHours(23, 59, 0, 0);
    return d.toISOString();
  }
  if (expiry === '3d' || expiry === '7d') {
    d.setDate(d.getDate() + (expiry === '3d' ? 3 : 7));
    d.setHours(23, 59, 0, 0);
    return d.toISOString();
  }
  return null;
}

function modeOf(a: DirectiveAudience | undefined): AudienceMode {
  if (!a || a.all) return 'all';
  if (a.userIds?.length) return 'members';
  if (a.teamIds?.length) return 'teams';
  if (a.roles?.length) return 'roles';
  return 'all';
}

/**
 * Owner / admin / manager: write an instruction for the AI Agent to pass on
 * ("Work on the UAE leads today") — What → Who (incl. a saved-filter segment) → When → Priority → Send.
 * The server restates it ("I understood it as…"); the card shows That's right / Fix it.
 */
export function InstructionComposer({
  opened,
  onClose,
  editing,
  prefill,
  onSaved,
}: {
  opened: boolean;
  onClose: () => void;
  editing?: DirectiveAdmin | null;
  /** New directive started from elsewhere (e.g. "Nudge" on a member who is behind). */
  prefill?: { text?: string; userIds?: string[] } | null;
  onSaved?: (d: DirectiveAdmin) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<AudienceMode>('all');
  const [priorityLevel, setPriorityLevel] = useState<DirectivePriorityLevel>('normal');
  const [schedule, setSchedule] = useState<DirectiveSchedule>('once');
  const [scheduleTime, setScheduleTime] = useState('10:00');
  const [scheduleDays, setScheduleDays] = useState<number[]>(WEEKDAYS);
  const [segmentId, setSegmentId] = useState<string | null>(null);
  const [userIds, setUserIds] = useState<string[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<Expiry>('today');
  const [priority, setPriority] = useState('0');
  const [saving, setSaving] = useState(false);
  const [leads, setLeads] = useState<LeadPick[]>([]);
  /** Leads already on the directive whose names we don't know (shown as a count). */
  const [unknownLeadIds, setUnknownLeadIds] = useState<string[]>([]);
  const [assignLeads, setAssignLeads] = useState(true);
  /** New recording (uploaded on send). */
  const [voice, setVoice] = useState<RecordedVoice | null>(null);
  /** Editing: the saved note was deleted (sends voiceKey: null). */
  const [voiceRemoved, setVoiceRemoved] = useState(false);

  const { data: audience } = useQuery({
    queryKey: ASSISTANT_KEYS.audience,
    queryFn: () => AssistantService.audience(),
    enabled: opened,
    staleTime: 60_000,
  });
  useEffect(() => {
    if (!opened) return;
    const pre = editing ? null : prefill;
    setText(editing?.text ?? pre?.text ?? '');
    setMode(pre?.userIds?.length ? 'members' : editing ? modeOf(editing.audience) : audience?.managerScope ? 'members' : 'all');
    setUserIds(editing?.audience.userIds ?? pre?.userIds ?? []);
    setTeamIds(editing?.audience.teamIds ?? []);
    setRoles(editing?.audience.roles ?? []);
    setExpiry(editing ? 'keep' : 'today');
    setPriority(String(editing?.priority ?? 0));
    setPriorityLevel(editing?.priorityLevel ?? 'normal');
    setSchedule(editing?.schedule ?? 'once');
    setScheduleTime(editing?.scheduleTime ?? '10:00');
    setScheduleDays(editing?.scheduleDays?.length ? editing.scheduleDays : WEEKDAYS);
    setSegmentId(editing?.scope?.kind === 'segment' ? editing.scope.segmentPresetId ?? null : null);
    setSaving(false);
    setAssignLeads(true);
    setVoice(null);
    setVoiceRemoved(false);
    rememberLeads(editing?.leads ?? []);
    const known: LeadPick[] = [];
    const unknown: string[] = [];
    for (const id of editing?.leadIds ?? []) {
      const hit = knownLead(id);
      if (hit) known.push(hit);
      else unknown.push(id);
    }
    setLeads(known);
    setUnknownLeadIds(unknown);
  }, [opened, editing, prefill, audience?.managerScope]);

  const memberOptions = useMemo(
    () =>
      (audience?.members ?? []).map((m) => ({
        value: m.id,
        label: m.aiAgent ? m.name : `${m.name} (${t('webAgent.composer.agentOff')})`,
      })),
    [audience, t],
  );
  const teamOptions = useMemo(
    () => (audience?.teams ?? []).map((tm) => ({ value: tm.id, label: tm.name })),
    [audience],
  );
  const roleOptions = useMemo(
    () =>
      (audience?.roles ?? ['owner', 'admin', 'manager', 'agent']).map((r) => ({
        value: r,
        label: ROLE_LABEL[r] ? t(ROLE_LABEL[r]) : r,
      })),
    [audience, t],
  );

  const reach = useMemo(() => {
    const members = audience?.members ?? [];
    let ids: string[] = [];
    if (mode === 'all') ids = members.map((m) => m.id);
    if (mode === 'members') ids = userIds;
    if (mode === 'teams')
      ids = (audience?.teams ?? []).filter((tm) => teamIds.includes(tm.id)).flatMap((tm) => tm.memberIds);
    if (mode === 'roles') ids = members.filter((m) => roles.includes(m.role)).map((m) => m.id);
    const set = new Set(ids);
    const withAgent = members.filter((m) => set.has(m.id) && m.aiAgent).length;
    return { total: set.size, withAgent };
  }, [audience, mode, userIds, teamIds, roles]);

  const leadIds = useMemo(
    () => [...new Set([...unknownLeadIds, ...leads.map((l) => l.id)])],
    [unknownLeadIds, leads],
  );
  /** Exactly one member picked (no teams / roles / everyone): leads can be handed to them. */
  const soleMember =
    mode === 'members' && userIds.length === 1
      ? (audience?.members.find((m) => m.id === userIds[0]) ?? null)
      : null;
  const canAssign = !editing && Boolean(soleMember) && (leadIds.length > 0 || Boolean(segmentId));

  const valid =
    text.trim().length > 0 &&
    (mode === 'all' ||
      (mode === 'members' && userIds.length > 0) ||
      (mode === 'teams' && teamIds.length > 0) ||
      (mode === 'roles' && roles.length > 0));

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    const aud: DirectiveAudience =
      mode === 'all'
        ? { all: true }
        : mode === 'members'
          ? { userIds }
          : mode === 'teams'
            ? { teamIds }
            : { roles };
    const body: DirectiveInput = {
      text: text.trim(),
      audience: aud,
      priority: Number(priority) || 0,
      priorityLevel,
      schedule,
      ...(schedule === 'daily' ? { scheduleTime, scheduleDays: scheduleDays.length === 7 ? null : scheduleDays } : {}),
      scope: segmentId
        ? { kind: 'segment', segmentPresetId: segmentId }
        : mode === 'members' && userIds.length === 1
          ? { kind: 'member' }
          : mode === 'teams'
            ? { kind: 'team' }
            : leadIds.length
              ? { kind: 'leads' }
              : { kind: 'members' },
      leadIds,
      ...(canAssign && assignLeads ? { assignLeads: true } : {}),
      ...(expiry === 'keep' ? {} : { expiresAt: expiryDate(expiry) }),
    };
    try {
      if (voice) {
        try {
          const fileData = await blobToBase64(voice.blob);
          const { voiceKey } = await AssistantService.uploadDirectiveVoice(fileData, voice.mimeType);
          body.voiceKey = voiceKey;
          body.voiceSeconds = voice.seconds;
        } catch (err) {
          notifications.show({
            color: 'danger',
            title: t('webAgent.voiceNote.uploadFailed'),
            message: err instanceof Error ? err.message : String(err),
          });
          return;
        }
      } else if (editing && voiceRemoved) {
        body.voiceKey = null;
        body.voiceSeconds = null;
      }
      const saved = editing
        ? await AssistantService.updateDirective(editing.id, body)
        : await AssistantService.createDirective(body);
      notifications.show({
        color: 'success',
        message: editing ? t('webAgent.composer.updated') : t('webAgent.composer.sent', { n: saved?.reach ?? reach.total }),
      });
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.directives });
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webAgent.composer.failed'),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      radius="lg"
      size="lg"
      title={editing ? t('webAgent.composer.editTitle') : t('webAgent.instructions.new')}
    >
      <Stack gap="md">
        {audience?.managerScope ? (
          <Text size="xs" c="dimmed">
            {t('webAgent.instructions.managerScope')}
          </Text>
        ) : null}
        <Textarea
          label={t('webAgent.composer.textLabel')}
          description={t('webAgent.composer.textHelp')}
          placeholder={t('webAgent.composer.textPlaceholder')}
          autosize
          minRows={3}
          maxRows={8}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          data-autofocus
        />

        <VoiceRecorder
          value={voice}
          onChange={setVoice}
          existing={
            editing?.voiceUrl && !voiceRemoved
              ? { url: editing.voiceUrl, seconds: editing.voiceSeconds }
              : null
          }
          onRemoveExisting={() => setVoiceRemoved(true)}
          disabled={saving}
        />

        <Stack gap={6}>
          <Text size="sm" fw={600}>
            {t('webAgent.composer.who')}
          </Text>
          <SegmentedControl
            fullWidth
            value={mode}
            onChange={(v) => setMode(v as AudienceMode)}
            data={
              audience?.managerScope
                ? [
                    { value: 'members', label: t('webAgent.composer.members') },
                    { value: 'teams', label: t('webAgent.composer.teams') },
                  ]
                : [
                    { value: 'all', label: t('webAgent.composer.everyone') },
                    { value: 'members', label: t('webAgent.composer.members') },
                    { value: 'teams', label: t('webAgent.composer.teams') },
                    { value: 'roles', label: t('webAgent.composer.roles') },
                  ]
            }
          />
          {mode === 'members' ? (
            <MultiSelect
              data={memberOptions}
              value={userIds}
              onChange={setUserIds}
              searchable
              placeholder={t('webAgent.composer.pickMembers')}
              nothingFoundMessage={t('webAgent.common.nothingFound')}
            />
          ) : null}
          {mode === 'teams' ? (
            <MultiSelect
              data={teamOptions}
              value={teamIds}
              onChange={setTeamIds}
              searchable
              placeholder={t('webAgent.composer.pickTeams')}
              nothingFoundMessage={t('webAgent.common.nothingFound')}
            />
          ) : null}
          {mode === 'roles' ? (
            <MultiSelect
              data={roleOptions}
              value={roles}
              onChange={setRoles}
              placeholder={t('webAgent.composer.pickRoles')}
            />
          ) : null}
          {audience ? (
            <Group gap={6}>
              <IconUsers size={14} />
              <Text size="xs" c="dimmed">
                {t('webAgent.composer.reach', { n: reach.total, agent: reach.withAgent })}
              </Text>
            </Group>
          ) : null}
        </Stack>

        <Group grow align="flex-start">
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webAgent.composer.until')}
            </Text>
            <SegmentedControl
              size="xs"
              value={expiry}
              onChange={(v) => setExpiry(v as Expiry)}
              data={[
                ...(editing ? [{ value: 'keep', label: t('webAgent.composer.keep') }] : []),
                { value: 'today', label: t('webAgent.composer.today') },
                { value: '3d', label: t('webAgent.composer.days3') },
                { value: '7d', label: t('webAgent.composer.days7') },
                { value: 'none', label: t('webAgent.composer.noEnd') },
              ]}
            />
          </Stack>
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webAgent.instructions.priority.label')}
            </Text>
            <SegmentedControl
              size="xs"
              value={priorityLevel}
              onChange={(v) => {
                const lvl = v as DirectivePriorityLevel;
                setPriorityLevel(lvl);
                setPriority(lvl === 'urgent' ? '100' : lvl === 'high' ? '50' : '0');
              }}
              data={[
                { value: 'normal', label: t('webAgent.instructions.priority.normal') },
                { value: 'high', label: t('webAgent.instructions.priority.high') },
                { value: 'urgent', label: t('webAgent.instructions.priority.urgent') },
              ]}
            />
          </Stack>
        </Group>

        <SchedulePicker
          value={{ schedule, scheduleTime, scheduleDays }}
          onChange={(v) => {
            setSchedule(v.schedule);
            setScheduleTime(v.scheduleTime);
            setScheduleDays(v.scheduleDays);
          }}
        />

        <ScopePicker opened={opened} value={segmentId} onChange={setSegmentId} />

        <DirectiveLeadPicker
          value={leads}
          onChange={setLeads}
          unknownCount={unknownLeadIds.length}
          onClearUnknown={() => setUnknownLeadIds([])}
        />
        {canAssign && soleMember ? (
          <Switch
            checked={assignLeads}
            onChange={(e) => setAssignLeads(e.currentTarget.checked)}
            label={t('webAgent.composer.assignLeads', { name: soleMember.name })}
            description={t('webAgent.composer.assignLeadsHelp', { name: soleMember.name })}
          />
        ) : null}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>
            {t('app.cancel')}
          </Button>
          <Button leftSection={<IconSend size={16} />} disabled={!valid} loading={saving} onClick={() => void save()}>
            {editing ? t('webAgent.composer.save') : t('webAgent.composer.send')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
