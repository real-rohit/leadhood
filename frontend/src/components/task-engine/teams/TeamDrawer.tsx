'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Center,
  Drawer,
  Group,
  Loader,
  Menu,
  MultiSelect,
  NumberInput,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { IconCalendarEvent, IconDots, IconTrash } from '@tabler/icons-react';
import { useTe, type TeKey } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type TeamOverview,
  type TeamRole,
} from '@/services/task-engine.service';
import { OpsFormsService } from '@/services/operations.service';
import { memberOptions, useTeamMembers } from '../settings/useTaskEngineRefs';
import { GROUP_COLORS } from '../groups';

export const TEAMS_OVERVIEW_KEY = ['task-engine-teams-overview'];

/** One team: its people (with today's numbers), open work, week plan, score, and what it looks after. */
export function TeamDrawer({
  opened,
  team,
  isNew,
  roles,
  onClose,
  onSaved,
}: {
  opened: boolean;
  team: TeamOverview | null;
  isNew: boolean;
  roles: TeamRole[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const [tab, setTab] = useState<string | null>('people');
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [lead, setLead] = useState<string | null>(null);
  const [memberRoles, setMemberRoles] = useState<Record<string, string>>({});
  // What a role lets the person do, in a few words, under their role picker.
  const powersText = (r?: TeamRole) => {
    if (!r) return '';
    const on = [
      r.seesTeamWork && t('teams.powerSees'),
      r.canReassign && t('teams.powerReassign'),
      r.canDecide && t('teams.powerDecide'),
      r.canFillForTeam && t('teams.powerFill'),
    ].filter(Boolean);
    return on.length ? on.join(' · ') : t('teams.powersNone');
  };
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [shift, setShift] = useState('');
  const [capacity, setCapacity] = useState<number | ''>('');
  const [note, setNote] = useState('');
  const [stepIds, setStepIds] = useState<string[]>([]);
  const [checklistIds, setChecklistIds] = useState<string[]>([]);
  const [formIds, setFormIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setTab('people');
    setName(team?.name ?? '');
    setColor(team?.color ?? null);
    setLead(team?.leadUserId ?? null);
    setMemberIds(team?.members.map((m) => m.id) ?? []);
    setMemberRoles(
      Object.fromEntries(
        (team?.members ?? [])
          .filter((m) => m.role !== 'worker')
          .map((m) => [m.id, m.role]),
      ),
    );
    setShift(team?.shift ?? '');
    setCapacity(team?.dailyCapacity ?? '');
    setNote(team?.note ?? '');
    setStepIds(team?.handles.stepIds ?? []);
    setChecklistIds(team?.handles.checklistIds ?? []);
    setFormIds(team?.handles.formIds ?? []);
  }, [opened, team]);

  const { data: work, isLoading: workLoading } = useQuery({
    queryKey: ['task-engine-team-work', team?.id],
    queryFn: () => TaskEngineAdmin.teamWork(team!.id),
    enabled: opened && !!team && tab === 'work',
  });
  const { data: score } = useQuery({
    queryKey: ['task-engine-team-score', team?.id],
    queryFn: () => TaskEngineAdmin.teamScore(team!.id),
    enabled: opened && !!team && tab === 'score',
  });
  const { data: chains } = useQuery({
    queryKey: ['task-engine-templates'],
    queryFn: () => TaskEngineAdmin.templates(),
    enabled: opened,
  });
  const { data: checklists } = useQuery({
    queryKey: ['task-engine-checklists'],
    queryFn: () => TaskEngineAdmin.checklists(),
    enabled: opened,
  });
  const { data: forms } = useQuery({
    queryKey: ['ops-forms-list'],
    queryFn: () => OpsFormsService.listForms(),
    enabled: opened,
  });
  const stepOptions = useMemo(
    () =>
      (chains ?? [])
        .filter((c) => c.kind === 'fms')
        .flatMap((c) =>
          c.steps
            .filter((s) => s.active)
            .map((s) => ({ value: s.id, label: `${c.name} · ${s.name}` })),
        ),
    [chains],
  );
  const stats = new Map((team?.members ?? []).map((m) => [m.id, m]));

  const save = async (patch?: {
    memberUserIds?: string[];
    leadUserId?: string | null;
    memberRoles?: Record<string, string>;
  }) => {
    setSaving(true);
    try {
      await TaskEngineAdmin.saveTeam(isNew ? null : team!.id, {
        name,
        color,
        leadUserId: patch?.leadUserId !== undefined ? patch.leadUserId : lead,
        memberUserIds: patch?.memberUserIds ?? memberIds,
        memberRoles: patch?.memberRoles ?? memberRoles,
        shift: shift.trim() || null,
        dailyCapacity: capacity === '' ? null : Number(capacity),
        note: note.trim() || null,
        handles: { stepIds, checklistIds, formIds },
      });
      notifications.show({ color: 'success', message: t('plan.saved') });
      onSaved();
      if (isNew) onClose();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!team || !(await askConfirm(t('teams.deleteConfirm'), { danger: true }))) return;
    await TaskEngineAdmin.deleteTeam(team.id);
    onSaved();
    onClose();
  };

  const settingsFields = (
    <Stack gap="sm">
      <SimpleGrid cols={2} spacing="sm">
        <TextInput
          label={t('teams.name')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          data-autofocus
        />
        <Select
          label="Color"
          data={GROUP_COLORS.map((c) => ({ value: c, label: c }))}
          value={color}
          onChange={setColor}
          clearable
        />
        <TextInput
          label={t('teams.shift')}
          placeholder="9–6"
          value={shift}
          onChange={(e) => setShift(e.currentTarget.value)}
        />
        <NumberInput
          label={t('teams.capacity')}
          min={1}
          value={capacity}
          onChange={(v) => setCapacity(v === '' ? '' : Number(v))}
        />
      </SimpleGrid>
      <TextInput
        label={t('teams.note')}
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
    </Stack>
  );

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="xl"
      title={
        <Group gap="xs">
          <Text fw={700}>{isNew ? t('teams.add') : team?.name}</Text>
          {team && (
            <Badge variant="light">
              {t('teams.count', { n: team.members.length })}
            </Badge>
          )}
        </Group>
      }
    >
      {isNew ? (
        <Stack gap="sm">
          {settingsFields}
          <MultiSelect
            label={t('teams.members')}
            data={people}
            value={memberIds}
            onChange={setMemberIds}
            searchable
            clearable
          />
          <Select
            label={t('teams.lead')}
            data={people.filter((p) => memberIds.includes(p.value))}
            value={lead}
            onChange={setLead}
            clearable
          />
          <Button
            loading={saving}
            disabled={!name.trim()}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
        </Stack>
      ) : team ? (
        <Tabs value={tab} onChange={setTab}>
          <Tabs.List mb="sm">
            <Tabs.Tab value="people">{t('teams.tabPeople')}</Tabs.Tab>
            <Tabs.Tab value="work">
              {t('teams.tabWork')} {team.open ? `· ${team.open}` : ''}
            </Tabs.Tab>
            <Tabs.Tab value="week">{t('teams.tabWeek')}</Tabs.Tab>
            <Tabs.Tab value="score">{t('teams.tabScore')}</Tabs.Tab>
            <Tabs.Tab value="handles">{t('teams.tabHandles')}</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="people">
            <Stack gap="sm">
              <Table verticalSpacing={6}>
                <Table.Tbody>
                  {memberIds.map((id) => {
                    const m = stats.get(id);
                    const label =
                      people.find((p) => p.value === id)?.label ??
                      m?.name ??
                      id;
                    return (
                      <Table.Tr key={id}>
                        <Table.Td>
                          <Group gap={6}>
                            <Text size="sm" fw={600}>
                              {label}
                            </Text>
                            {lead === id && (
                              <Badge size="xs" color="info" variant="light">
                                {t('teams.lead')}
                              </Badge>
                            )}
                            {m?.onLeave && (
                              <Badge size="xs" color="warning" variant="light">
                                {t('teams.onLeave')}
                                {m.backupName
                                  ? ` · ${t('teams.backup', { name: m.backupName })}`
                                  : ''}
                              </Badge>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td w={150}>
                          <Select
                            size="xs"
                            aria-label={t('teams.role')}
                            data={roles.map((r) => ({
                              value: r.key,
                              label: r.name,
                            }))}
                            value={memberRoles[id] ?? 'worker'}
                            allowDeselect={false}
                            onChange={(v) => {
                              const next = { ...memberRoles };
                              if (!v || v === 'worker') delete next[id];
                              else next[id] = v;
                              setMemberRoles(next);
                              void save({ memberRoles: next });
                            }}
                            comboboxProps={{ withinPortal: true }}
                          />
                          <Text size="xs" c="dimmed" mt={2}>
                            {powersText(roles.find((r) => r.key === (memberRoles[id] ?? 'worker')))}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4}>
                            <Badge size="xs" variant="light">
                              {t('teams.open', { n: m?.open ?? 0 })}
                            </Badge>
                            {(m?.late ?? 0) > 0 && (
                              <Badge size="xs" variant="light" color="danger">
                                {t('teams.late', { n: m!.late })}
                              </Badge>
                            )}
                            <Badge size="xs" variant="light" color="success">
                              {t('teams.doneToday', { n: m?.doneToday ?? 0 })}
                            </Badge>
                          </Group>
                        </Table.Td>
                        <Table.Td w={40}>
                          <Menu position="bottom-end" withinPortal>
                            <Menu.Target>
                              <ActionIcon variant="subtle" aria-label="actions">
                                <IconDots size={16} />
                              </ActionIcon>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                onClick={() => {
                                  setLead(id);
                                  void save({ leadUserId: id });
                                }}
                              >
                                {t('teams.makeLead')}
                              </Menu.Item>
                              <Menu.Item
                                color="danger"
                                onClick={() => {
                                  const next = memberIds.filter(
                                    (x) => x !== id,
                                  );
                                  setMemberIds(next);
                                  void save({
                                    memberUserIds: next,
                                    leadUserId: lead === id ? null : lead,
                                  });
                                }}
                              >
                                {t('teams.remove')}
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
              <MultiSelect
                label={t('teams.addPeople')}
                data={people.filter((p) => !memberIds.includes(p.value))}
                value={[]}
                onChange={(v) => {
                  const next = [...memberIds, ...v];
                  setMemberIds(next);
                  void save({ memberUserIds: next });
                }}
                searchable
              />
              {settingsFields}
              <Group justify="space-between">
                <Button
                  variant="subtle"
                  color="danger"
                  leftSection={<IconTrash size={14} />}
                  onClick={() => void remove()}
                >
                  {t('checklist.menu.delete')}
                </Button>
                <Button
                  loading={saving}
                  disabled={!name.trim()}
                  onClick={() => void save()}
                >
                  {t('common.save')}
                </Button>
              </Group>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="work">
            {workLoading ? (
              <Center h={120}>
                <Loader />
              </Center>
            ) : !work?.length ? (
              <Text c="dimmed" size="sm">
                {t('teams.noWork')}
              </Text>
            ) : (
              <Table verticalSpacing={4} highlightOnHover>
                <Table.Tbody>
                  {work.map((w) => (
                    <Table.Tr key={w.taskId}>
                      <Table.Td>
                        <Text size="sm" fw={600} lineClamp={2}>
                          {w.title}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge size="xs" variant="light">
                          {t(`teams.kind.${w.kind}` as TeKey)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{w.who ?? '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text
                          size="xs"
                          c={w.late ? 'danger' : 'dimmed'}
                          fw={w.late ? 700 : 400}
                        >
                          {w.dueAt
                            ? new Date(w.dueAt).toLocaleString(locale, {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : (w.plannedFor ?? '')}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="week">
            <Stack gap="sm">
              <Text size="sm" c="dimmed">
                {t('teams.weekHint')}
              </Text>
              <Button
                component={Link}
                href={`/dashboard/operations/planning?team=${team.id}`}
                leftSection={<IconCalendarEvent size={16} />}
              >
                {t('teams.planWeek')}
              </Button>
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="score">
            {!score ? (
              <Center h={120}>
                <Loader />
              </Center>
            ) : (
              <Stack gap="md">
                <Stack gap={6}>
                  <Text fw={700} size="sm">
                    {t('teams.byWeek')}
                  </Text>
                  {score.weeks.length === 0 && (
                    <Text size="sm" c="dimmed">
                      {t('checklist.noHistory')}
                    </Text>
                  )}
                  {score.weeks.map((w) => (
                    <Group key={w.week} gap="sm" wrap="nowrap">
                      <Text size="sm" w={90}>
                        {new Date(`${w.week}T00:00:00`).toLocaleDateString(
                          locale,
                          { day: 'numeric', month: 'short' },
                        )}
                      </Text>
                      <Progress
                        value={w.pct ?? 0}
                        color={
                          (w.pct ?? 0) >= 80
                            ? 'success'
                            : (w.pct ?? 0) >= 50
                              ? 'warning'
                              : 'danger'
                        }
                        style={{ flex: 1 }}
                      />
                      <Text size="sm" w={90} ta="right">
                        {w.pct ?? '—'}% · {w.done}
                      </Text>
                    </Group>
                  ))}
                </Stack>
                <Stack gap={6}>
                  <Text fw={700} size="sm">
                    {t('teams.byPerson')}
                  </Text>
                  {score.people.map((p) => (
                    <Group key={p.id} justify="space-between">
                      <Text size="sm">{p.name}</Text>
                      <Text
                        size="sm"
                        c={
                          p.pct == null
                            ? 'dimmed'
                            : p.pct >= 80
                              ? 'success'
                              : p.pct >= 50
                                ? 'warning.7'
                                : 'danger'
                        }
                      >
                        {p.pct ?? '—'}% · {p.done}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              </Stack>
            )}
          </Tabs.Panel>

          <Tabs.Panel value="handles">
            <Stack gap="sm">
              <MultiSelect
                label={t('teams.steps')}
                data={stepOptions}
                value={stepIds}
                onChange={setStepIds}
                searchable
                clearable
              />
              <MultiSelect
                label={t('teams.checklists')}
                data={(checklists ?? []).map((c) => ({
                  value: c.id,
                  label: c.title,
                }))}
                value={checklistIds}
                onChange={setChecklistIds}
                searchable
                clearable
              />
              <MultiSelect
                label={t('teams.forms')}
                data={(forms ?? [])
                  .filter((f) => f.status !== 'archived')
                  .map((f) => ({ value: f.id, label: f.name }))}
                value={formIds}
                onChange={setFormIds}
                searchable
                clearable
              />
              <Alert variant="light" color="info" p="xs">
                {t('teams.syncNote')}
              </Alert>
              <Group justify="flex-end">
                <Button loading={saving} onClick={() => void save()}>
                  {t('common.save')}
                </Button>
              </Group>
            </Stack>
          </Tabs.Panel>
        </Tabs>
      ) : null}
    </Drawer>
  );
}
