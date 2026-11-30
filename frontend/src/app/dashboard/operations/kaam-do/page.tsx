'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Chip,
  Grid,
  Group,
  Loader,
  MultiSelect,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { TaskEngineAdmin, type DelegationAttachment, type ProofType, type ScoreColour, type TaskPriority } from '@/services/task-engine.service';
import { AttachPicker } from '@/components/task-engine/DelegationFlow';
import { TaskFormPicker } from '@/components/task-engine/TaskFormPicker';
import { memberOptions, useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { groupOptions, useWorkGroups } from '@/components/task-engine/groups';
import { useTe, type TeKey } from '@/i18n/task-engine';

interface Row {
  key: number;
  title: string;
  assigneeUserId: string | null;
  /** "YYYY-MM-DDTHH:mm" in the browser's time (input value). */
  due: string;
  photo: boolean;
  priority: TaskPriority;
  attachments: DelegationAttachment[];
  /** Owner groups (G3). */
  groupIds: string[];
  /** Done = fill this form. */
  formId: string | null;
}

let nextKey = 1;
const emptyRow = (): Row => ({
  key: nextKey++,
  title: '',
  assigneeUserId: null,
  due: '',
  photo: false,
  priority: 'medium',
  attachments: [],
  groupIds: [],
  formId: null,
});

const COLOUR: Record<ScoreColour, string> = { red: 'danger', yellow: 'caution', green: 'success' };

/** A datetime-local value for `days` from today at 6 PM. */
const dueIn = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(18, 0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const DUE_CHIPS: { days: number; label: TeKey }[] = [
  { days: 0, label: 'assign.dueToday' },
  { days: 1, label: 'assign.dueTomorrow' },
  { days: 3, label: 'assign.due3Days' },
  { days: 7, label: 'assign.dueWeek' },
];

const dayLabel = (locale: string, iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : null;

function Stat({ value, label, tone }: { value: number | string; label: string; tone?: 'danger' | 'success' | 'warning' }) {
  return (
    <Paper withBorder radius="md" p="sm">
      <Text fz={26} fw={800} lh={1.1} c={tone && value ? `${tone}.7` : undefined}>
        {value}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Paper>
  );
}

/**
 * Assign work (Kaam do, Phase 2 screen 8): the owner writes each task, picks who
 * and by when, and sends — and sees, next to it, how the work already given is
 * going (open, overdue, on time, per person). No Leadhood AI reads the text
 * (splitting a long message is done by the owner's own Claude over MCP).
 */
export default function KaamDoPage() {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow()]);
  const { data: groups } = useWorkGroups();
  const [whatsapp, setWhatsapp] = useState(true);
  const [sending, setSending] = useState(false);

  const from = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  }, []);
  const { data: given, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ['task-engine-delegations', { live: true, from }],
    queryFn: () => TaskEngineAdmin.delegations({ status: 'all', dateField: 'given', from, limit: 200 }),
    retry: false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['task-engine-delegations'] });
  const { openTask, openPerson, drawers } = useOpsDrawers(refresh);

  const update = (key: number, patch: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const filled = rows.filter((r) => r.title.trim() || r.assigneeUserId);
  const ready = filled.length > 0 && filled.every((r) => r.title.trim() && r.assigneeUserId);
  const send = async () => {
    setSending(true);
    try {
      const res = await TaskEngineAdmin.createDelegations({
        tasks: filled.map((r) => ({
          title: r.title.trim(),
          assigneeUserId: r.assigneeUserId!,
          dueAt: r.due ? new Date(r.due).toISOString() : null,
          proofType: (r.photo ? 'photo' : 'none') as ProofType,
          priority: r.priority,
          attachments: r.attachments,
          groupIds: r.groupIds,
          formId: r.formId,
        })),
        whatsapp,
      });
      notifications.show({
        color: 'success',
        title: t('assign.sent'),
        message: t('assign.sentCount', { n: res.created.length }),
      });
      setRows([emptyRow()]);
      refresh();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('assign.notSent'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(false);
    }
  };

  // Live picture of the last 30 days: overdue = open and past its date (as of the last load).
  const isOverdue = (r: { status: string; dueAt: string | null }) =>
    r.status !== 'done' && !!r.dueAt && new Date(r.dueAt).getTime() < dataUpdatedAt;
  const overdue = (given?.rows ?? []).filter(isOverdue).length;
  const byPerson = useMemo(() => {
    const map = new Map<string, { userId: string; name: string; open: number; overdue: number; done: number; onTime: number }>();
    for (const r of given?.rows ?? []) {
      if (!r.doerUserId) continue;
      const p = map.get(r.doerUserId) ?? { userId: r.doerUserId, name: r.doer ?? '—', open: 0, overdue: 0, done: 0, onTime: 0 };
      if (r.status === 'done') {
        p.done += 1;
        if (!r.doneLate) p.onTime += 1;
      } else {
        p.open += 1;
        if (isOverdue(r)) p.overdue += 1;
      }
      map.set(r.doerUserId, p);
    }
    return [...map.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name));
  }, [given]); // eslint-disable-line react-hooks/exhaustive-deps -- isOverdue reads dataUpdatedAt, which changes with given
  const recent = useMemo(
    () =>
      [...(given?.rows ?? [])]
        .sort((a, b) => new Date(b.givenAt).getTime() - new Date(a.givenAt).getTime())
        .slice(0, 8),
    [given],
  );

  return (
    <Stack gap="lg" maw={1200} mx="auto">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <Stack gap={2}>
          <Title order={2}>{t('nav.kaamDo')}</Title>
          <Text size="sm" c="dimmed">
            {t('assign.subtitle')}
          </Text>
        </Stack>
        <Group gap="sm">
          <Button component={Link} href="/dashboard/tasks?view=delegation" variant="default">
            {t('nav.tasks')}
          </Button>
          <Button component={Link} href="/dashboard/operations/delegations" variant="default">
            {t('followUp.register')}
          </Button>
        </Group>
      </Group>

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Card withBorder radius="lg" p="md">
            <Stack gap="md">
              <Text fw={700}>{t('assign.newWork')}</Text>
              {rows.map((r, i) => (
                <Stack key={r.key} gap="sm" pt={i ? 'md' : 0} style={i ? { borderTop: '1px solid var(--mantine-color-default-border)' } : undefined}>
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Textarea
                      value={r.title}
                      onChange={(e) => update(r.key, { title: e.currentTarget.value })}
                      autosize
                      minRows={2}
                      style={{ flex: 1 }}
                      styles={{ input: { fontWeight: 600 } }}
                      placeholder={t('assign.whatToDo')}
                    />
                    {rows.length > 1 && (
                      <ActionIcon
                        variant="subtle"
                        color="danger"
                        aria-label={t('common.delete')}
                        onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    )}
                  </Group>
                  <Select
                    label={t('assign.who')}
                    placeholder={t('assign.pickPerson')}
                    data={people}
                    value={r.assigneeUserId}
                    onChange={(v) => update(r.key, { assigneeUserId: v })}
                    searchable
                  />
                  {(groups?.length ?? 0) > 0 && (
                    <MultiSelect
                      label={t('delegation.groups')}
                      data={groupOptions(groups)}
                      value={r.groupIds}
                      onChange={(v) => update(r.key, { groupIds: v })}
                      searchable
                      clearable
                    />
                  )}
                  <Stack gap={6}>
                    <TextInput
                      label={t('assign.byWhen')}
                      type="datetime-local"
                      value={r.due}
                      onChange={(e) => update(r.key, { due: e.currentTarget.value })}
                    />
                    <Group gap={6}>
                      {DUE_CHIPS.map((c) => {
                        const v = dueIn(c.days);
                        return (
                          <Chip
                            key={c.days}
                            size="xs"
                            checked={r.due === v}
                            onChange={() => update(r.key, { due: r.due === v ? '' : v })}
                          >
                            {t(c.label)}
                          </Chip>
                        );
                      })}
                    </Group>
                  </Stack>
                  <Stack gap={4}>
                    <Text size="sm" fw={500}>
                      {t('dflow.priority')}
                    </Text>
                    <SegmentedControl
                      size="xs"
                      value={r.priority}
                      onChange={(v) => update(r.key, { priority: v as TaskPriority })}
                      data={(['low', 'medium', 'high', 'urgent'] as const).map((p) => ({ value: p, label: t(`dflow.${p}` as TeKey) }))}
                    />
                  </Stack>
                  <AttachPicker value={r.attachments} onChange={(v) => update(r.key, { attachments: v })} />
                  <TaskFormPicker value={r.formId} onChange={(v) => update(r.key, { formId: v })} />
                  {!r.formId && (
                    <Checkbox
                      label={t('assign.needsPhoto')}
                      checked={r.photo}
                      onChange={(e) => update(r.key, { photo: e.currentTarget.checked })}
                    />
                  )}
                </Stack>
              ))}
              <Button
                variant="subtle"
                leftSection={<IconPlus size={16} />}
                onClick={() => setRows((list) => [...list, emptyRow()])}
                style={{ alignSelf: 'flex-start' }}
              >
                {t('assign.addAnother')}
              </Button>
              <Checkbox
                label={t('assign.alsoWhatsapp')}
                checked={whatsapp}
                onChange={(e) => setWhatsapp(e.currentTarget.checked)}
              />
              <Button size="md" color="primary" onClick={() => void send()} loading={sending} disabled={!ready}>
                {t('assign.sendN', { n: filled.length || 1 })}
              </Button>
              <Text size="xs" c="dimmed">
                {t('assign.repeatHint')}{' '}
                <Anchor component={Link} href="/dashboard/operations/checklists" size="xs">
                  {t('nav.checklists')}
                </Anchor>
              </Text>
            </Stack>
          </Card>
        </Grid.Col>

        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack gap="md">
            <Text fw={700}>{t('assign.live')}</Text>
            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
              <Stat value={given?.tally.open ?? '—'} label={t('register.open')} />
              <Stat value={given ? overdue : '—'} label={t('assign.overdue')} tone="danger" />
              <Stat value={given?.tally.doneOnTime ?? '—'} label={t('register.onTime')} tone="success" />
              <Stat value={given?.tally.doneLate ?? '—'} label={t('register.late')} tone="warning" />
            </SimpleGrid>

            {isLoading ? (
              <Center h={120}>
                <Loader size="sm" />
              </Center>
            ) : !given?.rows.length ? (
              <Paper withBorder radius="lg" p="lg">
                <Text c="dimmed" ta="center" size="sm">
                  {t('assign.nothingYet')}
                </Text>
              </Paper>
            ) : (
              <>
                <Card withBorder radius="lg" p={0}>
                  <Text fw={600} size="sm" p="sm" pb={0}>
                    {t('assign.byPerson')}
                  </Text>
                  <Table.ScrollContainer minWidth={420}>
                    <Table verticalSpacing="xs" highlightOnHover>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>{t('assign.colPerson')}</Table.Th>
                          <Table.Th ta="right">{t('assign.colOpen')}</Table.Th>
                          <Table.Th ta="right">{t('assign.colOverdue')}</Table.Th>
                          <Table.Th ta="right">{t('assign.colDone')}</Table.Th>
                          <Table.Th ta="right">{t('assign.colOnTime')}</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {byPerson.map((p) => (
                          <Table.Tr key={p.userId} onClick={() => openPerson(p.userId, p.name)} style={{ cursor: 'pointer' }}>
                            <Table.Td>
                              <Text size="sm" fw={600}>
                                {p.name}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">{p.open}</Table.Td>
                            <Table.Td ta="right">
                              <Text size="sm" fw={p.overdue ? 700 : undefined} c={p.overdue ? 'danger.7' : undefined}>
                                {p.overdue}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">{p.done}</Table.Td>
                            <Table.Td ta="right">{p.done ? `${Math.round((p.onTime / p.done) * 100)}%` : '—'}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                </Card>

                <Card withBorder radius="lg" p="sm">
                  <Group justify="space-between" mb="xs">
                    <Text fw={600} size="sm">
                      {t('assign.recent')}
                    </Text>
                    <Anchor component={Link} href="/dashboard/operations/delegations" size="xs">
                      {t('followUp.register')}
                    </Anchor>
                  </Group>
                  <Stack gap={4}>
                    {recent.map((r) => (
                      <UnstyledButton
                        key={r.taskId}
                        onClick={() => openTask(r.taskId)}
                        p={6}
                        style={{ borderRadius: 8 }}
                      >
                        <Group justify="space-between" wrap="nowrap" gap="sm">
                          <Stack gap={0} style={{ minWidth: 0 }}>
                            <Text size="sm" fw={600} truncate td={r.status === 'done' ? 'line-through' : undefined}>
                              {r.title}
                            </Text>
                            <Text size="xs" c="dimmed">
                              {[r.doer, r.dueAt ? dayLabel(locale, r.dueAt) : t('work.noDeadline')].filter(Boolean).join(' · ')}
                            </Text>
                          </Stack>
                          <Badge color={COLOUR[r.colour]} variant={r.colour === 'green' ? 'light' : 'filled'} style={{ flexShrink: 0 }}>
                            {isOverdue(r) ? t('assign.overdue') : t(`colour.${r.colour}` as TeKey)}
                          </Badge>
                        </Group>
                      </UnstyledButton>
                    ))}
                  </Stack>
                </Card>
              </>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
      {drawers}
    </Stack>
  );
}
