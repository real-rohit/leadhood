'use client';

import React, { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  Stack,
  Text,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowBackUp,
  IconArrowDown,
  IconArrowUp,
  IconCalendar,
  IconChevronLeft,
  IconChevronRight,
  IconDotsVertical,
  IconUsers,
} from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import type { TeKey } from '@/i18n/task-engine/messages';
import {
  TaskEngineAdmin,
  type PlanCalendarItem,
  type PlanDaySummary,
  type PlanOverLimit,
  type PlanStepLoad,
} from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from '../settings/useTaskEngineRefs';
import { planDayLabel } from '../PlanClaim';
import {
  OverLimitModal,
  PLANNING_CALENDAR_KEY,
  addDays,
  localToday,
  refreshPlanning,
  weekStart,
} from './shared';

type Replan = { date?: string; assigneeUserIds?: string[]; order?: number };

/** Planned work by day: change the day, people or order, or send it back to its list. */
export function PlanCalendar() {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(() => weekStart(localToday()));
  const to = addDays(from, 6);
  const { data, isLoading, error } = useQuery({
    queryKey: [...PLANNING_CALENDAR_KEY, from],
    queryFn: () => TaskEngineAdmin.planningCalendar({ from, to }),
    refetchInterval: 60_000,
  });
  const today = data?.today ?? localToday();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);

  // Each day: its items grouped per chain step, in the day's order.
  const byDay = useMemo(() => {
    const out = new Map<string, Map<string, PlanCalendarItem[]>>();
    for (const it of data?.items ?? []) {
      const day = out.get(it.date) ?? new Map<string, PlanCalendarItem[]>();
      const k = `${it.chainName} · ${it.stepName}`;
      day.set(k, [...(day.get(k) ?? []), it]);
      out.set(it.date, day);
    }
    for (const day of out.values()) for (const rows of day.values()) rows.sort((a, b) => a.order - b.order);
    return out;
  }, [data]);

  const [saving, setSaving] = useState(false);
  const [ask, setAsk] = useState<{ item: PlanCalendarItem; body: Replan; limit: PlanOverLimit } | null>(null);
  const [dayFor, setDayFor] = useState<PlanCalendarItem | null>(null);
  const [newDay, setNewDay] = useState<string | null>(null);
  const [peopleFor, setPeopleFor] = useState<PlanCalendarItem | null>(null);
  const [newPeople, setNewPeople] = useState<string[]>([]);
  const [unplanFor, setUnplanFor] = useState<PlanCalendarItem | null>(null);
  const { data: members } = useTeamMembers();

  const replan = async (item: PlanCalendarItem, body: Replan, force = false) => {
    setSaving(true);
    try {
      const res = await TaskEngineAdmin.replan(item.taskId, force ? { ...body, force: true } : body);
      if (!res.ok) {
        setAsk({ item, body, limit: res });
        return;
      }
      setAsk(null);
      setDayFor(null);
      setPeopleFor(null);
      notifications.show({ color: 'success', message: t('plan.saved') });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  // Order is stored per task: swap with the neighbour so the two change places.
  const swap = async (a: PlanCalendarItem, b: PlanCalendarItem, up: boolean) => {
    setSaving(true);
    try {
      const aTo = a.order === b.order ? Math.max(1, b.order + (up ? -1 : 1)) : b.order;
      await TaskEngineAdmin.replan(a.taskId, { order: aTo, force: true });
      if (a.order !== b.order) await TaskEngineAdmin.replan(b.taskId, { order: a.order, force: true });
      notifications.show({ color: 'success', message: t('plan.saved') });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  const unplan = async (item: PlanCalendarItem) => {
    setSaving(true);
    try {
      await TaskEngineAdmin.unplan(item.taskId);
      setUnplanFor(null);
      notifications.show({ color: 'success', message: t('plan.saved') });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const itemName = (it: PlanCalendarItem) => it.number ?? it.stepName;
  const missed = data?.missed ?? [];
  // Plan vs actual for the days that are over: done on the day out of planned.
  const week = useMemo(() => {
    let planned = 0;
    let done = 0;
    for (const [day, row] of Object.entries(data?.summary ?? {})) {
      if (day >= today) continue;
      planned += row.planned - row.skipped;
      done += row.done;
    }
    return { planned, done, pct: planned ? Math.round((done / planned) * 100) : null };
  }, [data, today]);

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap">
        <Group gap={4} wrap="nowrap">
          <ActionIcon variant="default" size="lg" onClick={() => setFrom(addDays(from, -7))} aria-label={t('plan.prevWeek')}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <ActionIcon variant="default" size="lg" onClick={() => setFrom(addDays(from, 7))} aria-label={t('plan.nextWeek')}>
            <IconChevronRight size={18} />
          </ActionIcon>
          <Text fw={600} ml="xs">
            {planDayLabel(locale, from, false)} – {planDayLabel(locale, to, false)}
          </Text>
        </Group>
        {weekStart(today) !== from && (
          <Button variant="subtle" size="xs" onClick={() => setFrom(weekStart(today))}>
            {t('plan.thisWeek')}
          </Button>
        )}
      </Group>

      {isLoading ? (
        <Center h={160}>
          <Loader />
        </Center>
      ) : error ? (
        <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
      ) : (
        <Stack gap="sm">
          {week.pct != null && (
            <Text size="sm" fw={600} c={week.pct >= 80 ? 'success' : week.pct >= 50 ? 'warning' : 'danger'}>
              {t('plan.weekAdherence', { done: week.done, planned: week.planned, pct: week.pct })}
            </Text>
          )}
          {(data?.load?.length ?? 0) > 0 && <LoadTable load={data!.load!} from={from} to={to} />}
          {missed.length > 0 && (
            <Paper withBorder radius="md" p="sm" style={{ borderColor: 'var(--mantine-color-danger-6)', borderWidth: 2 }}>
              <Text fw={700} c="danger">
                {t('plan.missedTitle')} · {missed.length}
              </Text>
              <Text size="xs" c="dimmed" mb="xs">
                {t('plan.missedHelp')}
              </Text>
              <Stack gap={4}>
                {missed.map((it) => (
                  <Group
                    key={it.taskId}
                    justify="space-between"
                    wrap="nowrap"
                    gap="xs"
                    px="xs"
                    py={6}
                    style={{ borderRadius: 8, background: 'var(--color-bg-subtle)' }}
                  >
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text fw={600} size="sm" truncate>
                        {it.number ?? '—'} · {it.stepName}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {[
                          t('plan.wasFor', { date: planDayLabel(locale, it.date, false) }),
                          it.people.map((p) => p.name).join(', ') || null,
                          it.started ? t('plan.started') : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Stack>
                    {it.canChange && (
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconCalendar size={14} />}
                        onClick={() => {
                          setNewDay(today);
                          setDayFor(it);
                        }}
                      >
                        {t('plan.planAgain')}
                      </Button>
                    )}
                  </Group>
                ))}
              </Stack>
            </Paper>
          )}
          {(data?.items.length ?? 0) === 0 && missed.length === 0 && (
            <Card withBorder radius="md" p="lg">
              <Text c="dimmed" ta="center">
                {t('plan.calendarEmpty')}
              </Text>
            </Card>
          )}
          {days.map((day) => {
            const groups = byDay.get(day);
            if (!groups && (data?.items.length ?? 0) === 0) return null;
            const isToday = day === today;
            return (
              <Paper
                key={day}
                withBorder
                radius="md"
                p="sm"
                style={isToday ? { borderColor: 'var(--mantine-color-primary-6)', borderWidth: 2 } : undefined}
                opacity={day < today && !groups ? 0.6 : 1}
              >
                <Group justify="space-between" mb={groups ? 'xs' : 0}>
                  <Text fw={700}>
                    {planDayLabel(locale, day)}
                    {isToday ? ` · ${t('plan.today')}` : ''}
                  </Text>
                  {groups && <DaySummary day={day} today={today} sum={data?.summary?.[day]} groups={groups} />}
                </Group>
                {groups && (
                  <Stack gap="sm">
                    {[...groups.entries()].map(([label, rows]) => (
                      <Stack key={label} gap={4}>
                        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                          {label}
                        </Text>
                        {rows.map((it, i) => (
                          <Group
                            key={it.taskId}
                            justify="space-between"
                            wrap="nowrap"
                            gap="xs"
                            px="xs"
                            py={6}
                            style={{ borderRadius: 8, background: 'var(--color-bg-subtle)' }}
                          >
                            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                              <Badge size="sm" variant="filled" color="primary" style={{ flexShrink: 0 }}>
                                {t('plan.order', { n: it.order })}
                              </Badge>
                              {it.urgent && (
                                <Badge size="sm" variant="filled" color="danger" style={{ flexShrink: 0 }}>
                                  {t('plan.urgent')}
                                </Badge>
                              )}
                              <Stack gap={0} style={{ minWidth: 0 }}>
                                <Text fw={600} size="sm" truncate>
                                  {it.number ?? '—'}
                                </Text>
                                <Text size="xs" c="dimmed" truncate>
                                  {[
                                    it.people.map((p) => p.name).join(', ') || null,
                                    it.batch ? t('plan.lot', { name: it.batch }) : null,
                                    it.shift,
                                    it.note,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </Text>
                              </Stack>
                            </Group>
                            <Group gap={4} wrap="nowrap">
                              {it.missed ? (
                                <Badge size="sm" color="danger" variant="filled">
                                  {t('plan.missedBadge')}
                                </Badge>
                              ) : it.doneBy ? (
                                <Badge size="sm" color="success" variant="light">
                                  {t('plan.doneBy', { name: it.doneBy })}
                                </Badge>
                              ) : it.started ? (
                                <Badge size="sm" color="info" variant="light">
                                  {t('plan.started')}
                                </Badge>
                              ) : null}
                              {it.canChange && (
                                <Menu position="bottom-end" withinPortal>
                                  <Menu.Target>
                                    <ActionIcon variant="subtle" aria-label={t('common.edit')}>
                                      <IconDotsVertical size={16} />
                                    </ActionIcon>
                                  </Menu.Target>
                                  <Menu.Dropdown>
                                    <Menu.Item
                                      leftSection={<IconCalendar size={14} />}
                                      onClick={() => {
                                        setNewDay(it.date);
                                        setDayFor(it);
                                      }}
                                    >
                                      {t('plan.changeDay')}
                                    </Menu.Item>
                                    <Menu.Item
                                      leftSection={<IconUsers size={14} />}
                                      onClick={() => {
                                        setNewPeople(it.people.map((p) => p.id));
                                        setPeopleFor(it);
                                      }}
                                    >
                                      {t('plan.changePeople')}
                                    </Menu.Item>
                                    <Menu.Item
                                      leftSection={<IconArrowUp size={14} />}
                                      disabled={i === 0}
                                      onClick={() => void swap(it, rows[i - 1], true)}
                                    >
                                      {t('plan.moveUp')}
                                    </Menu.Item>
                                    <Menu.Item
                                      leftSection={<IconArrowDown size={14} />}
                                      disabled={i === rows.length - 1}
                                      onClick={() => void swap(it, rows[i + 1], false)}
                                    >
                                      {t('plan.moveDown')}
                                    </Menu.Item>
                                    {!it.started && (
                                      <Menu.Item
                                        color="danger"
                                        leftSection={<IconArrowBackUp size={14} />}
                                        onClick={() => setUnplanFor(it)}
                                      >
                                        {t('plan.unplan')}
                                      </Menu.Item>
                                    )}
                                  </Menu.Dropdown>
                                </Menu>
                              )}
                            </Group>
                          </Group>
                        ))}
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Paper>
            );
          })}
        </Stack>
      )}

      <Modal opened={!!dayFor} onClose={() => setDayFor(null)} title={t('plan.changeDay')} centered>
        {dayFor && (
          <Stack>
            <Text size="sm" fw={600}>
              {itemName(dayFor)}
            </Text>
            <DatePickerInput
              leftSection={<IconCalendar size={16} />}
              value={newDay}
              onChange={(v) => setNewDay(v ? String(v).slice(0, 10) : null)}
              minDate={today}
              popoverProps={{ withinPortal: true }}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDayFor(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                loading={saving && !ask}
                disabled={!newDay || newDay === dayFor.date}
                onClick={() => newDay && void replan(dayFor, { date: newDay })}
              >
                {t('common.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!peopleFor} onClose={() => setPeopleFor(null)} title={t('plan.changePeople')} centered>
        {peopleFor && (
          <Stack>
            <Text size="sm" fw={600}>
              {itemName(peopleFor)}
            </Text>
            <MultiSelect
              label={t('plan.who')}
              placeholder={newPeople.length ? undefined : t('plan.whoDefault')}
              data={memberOptions(members)}
              value={newPeople}
              onChange={setNewPeople}
              searchable
              clearable
              comboboxProps={{ withinPortal: true }}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPeopleFor(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={saving && !ask} onClick={() => void replan(peopleFor, { assigneeUserIds: newPeople })}>
                {t('common.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!unplanFor} onClose={() => setUnplanFor(null)} title={t('plan.unplan')} centered>
        {unplanFor && (
          <Stack>
            <Text size="sm">{t('plan.unplanConfirm', { item: itemName(unplanFor) })}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setUnplanFor(null)}>
                {t('common.cancel')}
              </Button>
              <Button color="danger" loading={saving} onClick={() => void unplan(unplanFor)}>
                {t('plan.unplan')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <OverLimitModal
        ask={ask?.limit ?? null}
        loading={saving}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && void replan(ask.item, ask.body, true)}
      />
    </Stack>
  );
}

/** A day's plan vs actual: planned, done on the day, later, missed, open. */
function DaySummary({
  day,
  today,
  sum,
  groups,
}: {
  day: string;
  today: string;
  sum?: PlanDaySummary;
  groups: Map<string, PlanCalendarItem[]>;
}) {
  const { t } = useTe();
  const total = [...groups.values()].reduce((n, r) => n + r.length, 0);
  if (!sum || (day > today && sum.done + sum.doneLater === 0)) {
    return (
      <Badge variant="light" color="neutral">
        {t('plan.loadCount', { n: total })}
      </Badge>
    );
  }
  const chips: [number, string, TeKey][] = [
    [sum.done, 'success', 'plan.sumDone'],
    [sum.doneLater, 'warning', 'plan.sumLater'],
    [sum.missed, 'danger', 'plan.sumMissed'],
    [sum.open, 'info', 'plan.sumOpen'],
    [sum.skipped, 'neutral', 'plan.sumSkipped'],
  ];
  return (
    <Group gap={4}>
      <Badge variant="light" color="neutral">
        {t('plan.loadCount', { n: total })}
      </Badge>
      {chips
        .filter(([n]) => n > 0)
        .map(([n, color, key]) => (
          <Badge key={key} variant="light" color={color}>
            {t(key, { n })}
          </Badge>
        ))}
    </Group>
  );
}

/** Planned per step per day against its daily limit: over = red, full = orange. */
function LoadTable({ load, from, to }: { load: PlanStepLoad[]; from: string; to: string }) {
  const { t, locale } = useTe();
  const days: string[] = [];
  for (let d = from; d <= to && days.length < 42; d = addDays(d, 1)) days.push(d);
  return (
    <Paper withBorder radius="md" p="sm">
      <Text size="sm" fw={700} mb={6}>
        {t('plan.loadTitle')}
      </Text>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 13, width: '100%' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: 4 }} />
              {days.map((d) => (
                <th key={d} style={{ padding: 4, fontWeight: 500, whiteSpace: 'nowrap' }}>
                  {planDayLabel(locale, d, false)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {load.map((l) => (
              <tr key={l.stepId}>
                <td style={{ padding: 4, whiteSpace: 'nowrap' }}>
                  {l.stepName}
                  {l.dailyLimit != null ? ` · ${l.dailyLimit}` : ''}
                </td>
                {days.map((d) => {
                  const n = l.days[d] ?? 0;
                  const color =
                    l.dailyLimit == null || !n
                      ? undefined
                      : n > l.dailyLimit
                        ? 'var(--mantine-color-danger-7)'
                        : n === l.dailyLimit
                          ? 'var(--mantine-color-warning-7)'
                          : undefined;
                  return (
                    <td key={d} style={{ padding: 4, textAlign: 'center', color, fontWeight: color ? 700 : 400 }}>
                      {n || '·'}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Paper>
  );
}
