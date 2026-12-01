'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  SimpleGrid,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconChecklist,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconClipboardText,
  IconCube,
  IconPlus,
  IconRoute,
  IconSearch,
  IconSubtask,
} from '@tabler/icons-react';
import { useTe, type TeKey } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type PlanCalendarItem,
  type PlanEntry,
  type WorkTeam,
} from '@/services/task-engine.service';
import { OpsFormsService } from '@/services/operations.service';
import { memberOptions, useTeamMembers } from '../settings/useTaskEngineRefs';
import { planDayLabel } from '../PlanClaim';
import { EntryModal, type EntryDraftSeed } from './EntryModal';
import {
  PLANNING_CALENDAR_KEY,
  addDays,
  localToday,
  refreshPlanning,
  weekStart,
} from './shared';

type Lanes = 'team' | 'step' | 'person';
type Span = 'week' | 'day' | 'twoWeeks' | 'month';
const NONE = '__none';

/** What is being dragged: a backlog thing, a group of planned items, or a plan card. */
type Drag =
  | { type: 'open'; stepId: string; taskIds: string[]; label: string }
  | { type: 'form'; formId: string; label: string }
  | { type: 'checklist'; checklistId: string; label: string }
  | { type: 'new'; kind: 'task' | 'route' }
  | { type: 'items'; taskIds: string[]; from: string }
  | { type: 'entry'; entry: PlanEntry };

/** One cell's content: items planned there (grouped per step) and plan cards. */
interface Cell {
  items: Map<string, PlanCalendarItem[]>;
  entries: PlanEntry[];
}

/**
 * Plan playground: a calendar of the whole of Operations. Lanes are teams,
 * steps or people; days run across. Drag from the backlog (open work, forms,
 * checklists, a new job or route) onto a day, drag a card to another day,
 * click a card to change it, click an empty cell to add. Load against each
 * step's daily limit shows on the Step lanes.
 */
export function PlanBoard() {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const [span, setSpan] = useState<Span>('week');
  const [lanes, setLanes] = useState<Lanes>('step');
  /** Opened from a team (?team=…): only that team's lane. */
  const [onlyTeam, setOnlyTeam] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('team');
    if (id) {
      setOnlyTeam(id);
      setLanes('team');
    }
  }, []);
  /** The day the view is around; the range follows from the span. */
  const [anchor, setAnchor] = useState(() => localToday());
  const { from, to } = useMemo(() => rangeOf(span, anchor), [span, anchor]);
  const len = daysBetween(from, to) + 1;
  const days = useMemo(
    () => Array.from({ length: len }, (_, i) => addDays(from, i)),
    [from, len],
  );
  const move = (dir: 1 | -1) =>
    setAnchor((a) =>
      span === 'day'
        ? addDays(a, dir)
        : span === 'week'
          ? addDays(a, 7 * dir)
          : span === 'twoWeeks'
            ? addDays(a, 14 * dir)
            : addMonths(a, dir),
    );

  const { data: cal, isLoading } = useQuery({
    queryKey: [...PLANNING_CALENDAR_KEY, from, to],
    queryFn: () => TaskEngineAdmin.planningCalendar({ from, to }),
    refetchInterval: 60_000,
  });
  const { data: entries } = useQuery({
    queryKey: [...PLANNING_CALENDAR_KEY, 'entries', from, to],
    queryFn: () => TaskEngineAdmin.planEntries(from, to),
  });
  const { data: teams = [] } = useQuery({
    queryKey: ['task-engine-teams'],
    queryFn: () => TaskEngineAdmin.teams(),
  });
  const { data: open } = useQuery({
    queryKey: ['task-engine-planning-open'],
    queryFn: () => TaskEngineAdmin.planningOpen(),
  });
  const { data: forms } = useQuery({
    queryKey: ['ops-forms-list'],
    queryFn: () => OpsFormsService.listForms(),
  });
  const { data: checklists } = useQuery({
    queryKey: ['task-engine-checklists'],
    queryFn: () => TaskEngineAdmin.checklists(),
  });
  const { data: lists } = useQuery({
    queryKey: ['task-engine-planning-lists'],
    queryFn: () => TaskEngineAdmin.planningLists(),
  });
  const { data: members } = useTeamMembers();
  const today = cal?.today ?? localToday();

  const [drag, setDrag] = useState<Drag | null>(null);
  const [overCell, setOverCell] = useState<string | null>(null);
  const [seed, setSeed] = useState<EntryDraftSeed | null>(null);
  const [editEntry, setEditEntry] = useState<PlanEntry | null>(null);
  const [openGroup, setOpenGroup] = useState<{
    items: PlanCalendarItem[];
    day: string;
    label: string;
  } | null>(null);
  const [dropOpen, setDropOpen] = useState<{
    drag: Extract<Drag, { type: 'open' }>;
    day: string;
    people: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [folded, setFolded] = useState<Record<string, boolean>>({
    forms: true,
    checklists: true,
  });
  const { data: chains } = useQuery({
    queryKey: ['task-engine-templates'],
    queryFn: () => TaskEngineAdmin.templates(),
  });
  const refresh = () => {
    refreshPlanning(queryClient);
    void queryClient.invalidateQueries({
      queryKey: ['task-engine-planning-open'],
    });
  };

  // Lanes: which row a planned item / card sits on.
  const teamOfPerson = useMemo(() => {
    const m = new Map<string, WorkTeam>();
    for (const tm of teams)
      for (const p of tm.members) if (!m.has(p.id)) m.set(p.id, tm);
    return m;
  }, [teams]);
  const laneOfItem = (it: PlanCalendarItem) =>
    lanes === 'step'
      ? it.stepId
      : lanes === 'person'
        ? (it.people[0]?.id ?? NONE)
        : (it.people.map((p) => teamOfPerson.get(p.id)?.id).find(Boolean) ??
          NONE);
  const laneOfEntry = (e: PlanEntry) =>
    lanes === 'step'
      ? NONE
      : lanes === 'person'
        ? (e.userIds[0] ?? NONE)
        : (e.teamId ??
          e.userIds.map((u) => teamOfPerson.get(u)?.id).find(Boolean) ??
          NONE);

  const laneRows = useMemo(() => {
    const rows: {
      id: string;
      label: string;
      limit?: number | null;
      days?: Record<string, number>;
      /** First step of a chain: the chain's name shows above it. */
      chainHead?: string;
    }[] = [];
    if (lanes === 'team')
      rows.push(
        ...teams
          .filter((tm) => !onlyTeam || tm.id === onlyTeam)
          .map((tm) => ({ id: tm.id, label: tm.name })),
      );
    if (lanes === 'step') {
      const load = new Map((cal?.load ?? []).map((l) => [l.stepId, l]));
      const steps = (chains ?? [])
        .filter((c) => c.kind === 'fms' && c.active)
        .flatMap((c) =>
          [...c.steps]
            .filter((x) => x.active)
            .sort((a, b) => a.seq - b.seq)
            .map((x) => ({ x, chain: c.name })),
        );
      let lastChain = '';
      for (const { x, chain } of steps)
        rows.push({
          id: x.id,
          label: x.name,
          chainHead: chain !== lastChain ? (lastChain = chain) : undefined,
          limit: x.dailyLimit ?? load.get(x.id)?.dailyLimit ?? null,
          days: load.get(x.id)?.days,
        });
      // A step from a chain not listed (inactive now) still shows its planned work.
      for (const l of cal?.load ?? [])
        if (!rows.some((r) => r.id === l.stepId))
          rows.push({
            id: l.stepId,
            label: l.stepName,
            limit: l.dailyLimit,
            days: l.days,
          });
    }
    if (lanes === 'person') {
      const seen = new Map<string, string>();
      for (const it of cal?.items ?? [])
        for (const p of it.people) seen.set(p.id, p.name);
      for (const e of entries ?? [])
        for (const p of e.people) seen.set(p.id, p.name);
      rows.push(
        ...[...seen.entries()]
          .map(([id, label]) => ({ id, label }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      );
    }
    if (!(lanes === 'team' && onlyTeam))
      rows.push({
        id: NONE,
        label:
          lanes === 'step' ? t('plan.board.otherWork') : t('plan.board.noLane'),
      });
    return rows;
  }, [lanes, teams, cal, entries, chains, onlyTeam, t]);

  const cells = useMemo(() => {
    const m = new Map<string, Cell>();
    const at = (lane: string, day: string) => {
      const k = `${lane}|${day}`;
      const c: Cell = m.get(k) ?? { items: new Map(), entries: [] };
      m.set(k, c);
      return c;
    };
    for (const it of cal?.items ?? []) {
      const c = at(laneOfItem(it), it.date);
      const g = `${it.chainName} · ${it.stepName}`;
      c.items.set(g, [...(c.items.get(g) ?? []), it]);
    }
    for (const e of entries ?? []) at(laneOfEntry(e), e.day).entries.push(e);
    return m;
  }, [cal, entries, lanes, teamOfPerson]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Drop on a cell -------------------------------------------------------
  const laneSeed = (
    lane: string,
  ): Pick<EntryDraftSeed, 'teamId' | 'userIds'> =>
    lane === NONE
      ? {}
      : lanes === 'team'
        ? { teamId: lane }
        : lanes === 'person'
          ? { userIds: [lane] }
          : {};
  const lanePeople = (lane: string) =>
    lane === NONE
      ? []
      : lanes === 'team'
        ? (teams.find((x) => x.id === lane)?.members.map((m) => m.id) ?? [])
        : lanes === 'person'
          ? [lane]
          : [];

  const onDrop = async (lane: string, day: string) => {
    const d = drag;
    setDrag(null);
    setOverCell(null);
    if (!d) return;
    if (day < today) {
      notifications.show({
        color: 'warning',
        message: t('planning.pastDate' as TeKey),
      });
      return;
    }
    if (d.type === 'open')
      return setDropOpen({ drag: d, day, people: lanePeople(lane) });
    if (d.type === 'form')
      return setSeed({
        kind: 'form',
        date: day,
        formId: d.formId,
        ...laneSeed(lane),
      });
    if (d.type === 'checklist')
      return setSeed({
        kind: 'checklist',
        date: day,
        checklistId: d.checklistId,
        ...laneSeed(lane),
      });
    if (d.type === 'new')
      return setSeed({ kind: d.kind, date: day, ...laneSeed(lane) });
    setBusy(true);
    try {
      if (d.type === 'items') {
        for (const id of d.taskIds)
          await TaskEngineAdmin.replan(id, { date: day, force: true });
      } else if (d.type === 'entry') {
        if (d.entry.repeat) throw new Error(t('plan.board.repeatMove'));
        await TaskEngineAdmin.updatePlanEntry(d.entry.id, { date: day });
      }
      notifications.show({ color: 'success', message: t('plan.saved') });
      refresh();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setBusy(false);
    }
  };

  const planDropped = async () => {
    if (!dropOpen) return;
    setBusy(true);
    try {
      const res = await TaskEngineAdmin.planOpen({
        taskIds: dropOpen.drag.taskIds,
        date: dropOpen.day,
        ...(dropOpen.people.length ? { assigneeUserIds: dropOpen.people } : {}),
      });
      notifications.show({
        color: 'success',
        message: t('plan.plannedToast', { n: res.planned }),
      });
      setDropOpen(null);
      refresh();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setBusy(false);
    }
  };

  const unplanGroup = async (items: PlanCalendarItem[]) => {
    setBusy(true);
    try {
      for (const it of items.filter((x) => x.canChange))
        await TaskEngineAdmin.unplan(it.taskId);
      setOpenGroup(null);
      refresh();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setBusy(false);
    }
  };

  // ---- Backlog ----------------------------------------------------------------
  const openGroups = useMemo(() => {
    const by = new Map<string, { label: string; taskIds: string[] }>();
    for (const it of open?.items ?? []) {
      const g = by.get(it.stepId) ?? {
        label: `${it.chainName} · ${it.stepName}`,
        taskIds: [],
      };
      g.taskIds.push(it.taskId);
      by.set(it.stepId, g);
    }
    return [...by.entries()];
  }, [open]);
  const chip = (
    key: string,
    label: string,
    n: number | null,
    d: Drag,
    icon: React.ReactNode,
    color: string,
  ) => (
    <Paper
      key={key}
      withBorder
      radius="sm"
      p={6}
      draggable
      onDragStart={() => setDrag(d)}
      onDragEnd={() => setDrag(null)}
      style={{
        cursor: 'grab',
        width: '100%',
        borderLeft: `3px solid var(--mantine-color-${color}-6)`,
      }}
    >
      <Group gap={6} wrap="nowrap">
        {icon}
        <Text size="xs" style={{ flex: 1, minWidth: 0 }} truncate>
          {label}
        </Text>
        {n != null && (
          <Badge size="xs" variant="light" color={color}>
            {n}
          </Badge>
        )}
      </Group>
    </Paper>
  );

  const needle = q.trim().toLowerCase();
  const hit = (label: string) =>
    !needle || label.toLowerCase().includes(needle);
  const section = (
    id: string,
    title: string,
    n: number,
    body: React.ReactNode,
  ) =>
    n === 0 ? null : (
      <Stack gap={4} key={id}>
        <UnstyledButton
          onClick={() => setFolded((f) => ({ ...f, [id]: !f[id] }))}
        >
          <Group gap={4} justify="space-between" mt={6}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {title}
            </Text>
            <Group gap={4}>
              <Badge size="xs" variant="default">
                {n}
              </Badge>
              {folded[id] ? (
                <IconChevronRight size={12} />
              ) : (
                <IconChevronDown size={12} />
              )}
            </Group>
          </Group>
        </UnstyledButton>
        {!folded[id] && body}
      </Stack>
    );
  const hasAnything =
    (cal?.items.length ?? 0) > 0 || (entries?.length ?? 0) > 0;

  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Group gap={4} wrap="nowrap">
          <ActionIcon
            variant="default"
            size="lg"
            onClick={() => move(-1)}
            aria-label={t('plan.prevWeek')}
          >
            <IconChevronLeft size={18} />
          </ActionIcon>
          <ActionIcon
            variant="default"
            size="lg"
            onClick={() => move(1)}
            aria-label={t('plan.nextWeek')}
          >
            <IconChevronRight size={18} />
          </ActionIcon>
          <Button variant="default" size="xs" onClick={() => setAnchor(today)}>
            {t('plan.board.today')}
          </Button>
          <Text fw={700} size="lg" ml="xs">
            {span === 'month'
              ? new Date(`${anchor}T00:00:00`).toLocaleDateString(locale, {
                  month: 'long',
                  year: 'numeric',
                })
              : span === 'day'
                ? planDayLabel(locale, from)
                : `${planDayLabel(locale, from, false)} – ${planDayLabel(locale, to, false)}`}
          </Text>
        </Group>
        <Group gap="xs">
          <SegmentedControl
            size="xs"
            value={span}
            onChange={(v) => setSpan(v as Span)}
            data={[
              { value: 'day', label: t('plan.board.day') },
              { value: 'week', label: t('plan.board.week') },
              { value: 'twoWeeks', label: t('plan.board.twoWeeks') },
              { value: 'month', label: t('plan.board.month') },
            ]}
          />
          {span !== 'month' && (
            <SegmentedControl
              size="xs"
              value={lanes}
              onChange={(v) => setLanes(v as Lanes)}
              data={[
                { value: 'team', label: t('plan.board.byTeam') },
                { value: 'step', label: t('plan.board.byStep') },
                { value: 'person', label: t('plan.board.byPerson') },
              ]}
            />
          )}
          <Button
            size="xs"
            leftSection={<IconPlus size={14} />}
            onClick={() => setSeed({ kind: 'task', date: today })}
          >
            {t('plan.entry.new')}
          </Button>
        </Group>
      </Group>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '220px minmax(0, 1fr)',
          gap: 12,
          alignItems: 'start',
        }}
      >
        {/* Backlog */}
        <Card
          withBorder
          radius="md"
          p="sm"
          style={{ position: 'sticky', top: 8 }}
        >
          <div
            style={{
              maxHeight: '78vh',
              overflowY: 'auto',
              overflowX: 'hidden',
              paddingRight: 2,
            }}
          >
            <Stack gap={6}>
              <Text fw={700} size="sm">
                {t('plan.board.backlog')}
              </Text>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'normal' }}>
                {t('plan.board.dragHint')}
              </Text>
              <TextInput
                size="xs"
                placeholder={t('plan.search')}
                leftSection={<IconSearch size={14} />}
                value={q}
                onChange={(e) => setQ(e.currentTarget.value)}
              />
              <SimpleGrid cols={2} spacing={6}>
                {chip(
                  'new-task',
                  t('plan.entry.kind.task'),
                  null,
                  { type: 'new', kind: 'task' },
                  <IconSubtask size={14} />,
                  'grape',
                )}
                {chip(
                  'new-route',
                  t('plan.entry.kind.route'),
                  null,
                  { type: 'new', kind: 'route' },
                  <IconRoute size={14} />,
                  'indigo',
                )}
              </SimpleGrid>
              {section(
                'lists',
                t('plan.listsTitle'),
                (lists?.lists ?? []).filter((l) => hit(l.stepName)).length,
                (lists?.lists ?? [])
                  .filter((l) => hit(l.stepName))
                  .map((l) => (
                    <UnstyledButton
                      key={l.stepId}
                      component={Link}
                      href={`/dashboard/operations/planning/${l.stepId}`}
                      style={{ display: 'block' }}
                    >
                      <Paper
                        withBorder
                        radius="sm"
                        p={6}
                        style={{
                          width: '100%',
                          borderLeft: '3px solid var(--mantine-color-blue-6)',
                        }}
                      >
                        <Group gap={6} wrap="nowrap">
                          <IconCube size={14} />
                          <Text size="xs" style={{ flex: 1 }} truncate>
                            {l.stepName}
                          </Text>
                          <Badge size="xs" variant="light">
                            {l.count}
                          </Badge>
                        </Group>
                      </Paper>
                    </UnstyledButton>
                  )),
              )}
              {section(
                'open',
                t('plan.openTab'),
                openGroups.filter(([, g]) => hit(g.label)).length,
                openGroups
                  .filter(([, g]) => hit(g.label))
                  .map(([stepId, g]) =>
                    chip(
                      stepId,
                      g.label.split(' · ').pop() ?? g.label,
                      g.taskIds.length,
                      {
                        type: 'open',
                        stepId,
                        taskIds: g.taskIds,
                        label: g.label,
                      },
                      <IconCube size={14} />,
                      'blue',
                    ),
                  ),
              )}
              {section(
                'forms',
                t('plan.board.forms'),
                (forms ?? []).filter(
                  (f) => f.status === 'published' && hit(f.name),
                ).length,
                (forms ?? [])
                  .filter((f) => f.status === 'published' && hit(f.name))
                  .map((f) =>
                    chip(
                      f.id,
                      f.name,
                      null,
                      { type: 'form', formId: f.id, label: f.name },
                      <IconClipboardText size={14} />,
                      'teal',
                    ),
                  ),
              )}
              {section(
                'checklists',
                t('plan.board.checklists'),
                (checklists ?? []).filter((c) => hit(c.title)).length,
                (checklists ?? [])
                  .filter((c) => hit(c.title))
                  .map((c) =>
                    chip(
                      c.id,
                      c.title,
                      null,
                      { type: 'checklist', checklistId: c.id, label: c.title },
                      <IconChecklist size={14} />,
                      'orange',
                    ),
                  ),
              )}
            </Stack>
          </div>
        </Card>

        {/* Calendar */}
        {isLoading ? (
          <Center h={200}>
            <Loader />
          </Center>
        ) : span === 'month' ? (
          <Stack gap="sm">
            {!hasAnything && <EmptyGuide />}
            <MonthGrid
              days={days}
              anchor={anchor}
              today={today}
              cells={cells}
              overCell={overCell}
              setOverCell={setOverCell}
              onDrop={(d) => void onDrop(NONE, d)}
              onAdd={(d) => setSeed({ kind: 'task', date: d })}
              onOpenDay={(d) => {
                setAnchor(d);
                setSpan('day');
              }}
              onOpenGroup={(items, d, label) =>
                setOpenGroup({ items, day: d, label })
              }
              onOpenEntry={setEditEntry}
              onDragItems={(ids, d) =>
                setDrag({ type: 'items', taskIds: ids, from: d })
              }
              onDragEntry={(e) => setDrag({ type: 'entry', entry: e })}
              onDragEnd={() => setDrag(null)}
            />
          </Stack>
        ) : (
          <Stack gap="sm">
            {!hasAnything && <EmptyGuide />}
            {lanes === 'team' && teams.length === 0 && (
              <Text size="sm" c="dimmed">
                {t('plan.board.noTeams')}{' '}
                <Link href="/dashboard/operations/teams">{t('teams.add')}</Link>
              </Text>
            )}
            <Card withBorder radius="md" p={0} style={{ overflowX: 'auto' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `170px repeat(${len}, minmax(0, 1fr))`,
                  minWidth: len > 7 ? 170 + len * 88 : undefined,
                }}
              >
                <div
                  style={{
                    padding: 8,
                    borderBottom:
                      '1px solid var(--mantine-color-default-border)',
                  }}
                />
                {days.map((d) => (
                  <div
                    key={d}
                    style={{
                      padding: 8,
                      borderBottom:
                        '1px solid var(--mantine-color-default-border)',
                      borderLeft:
                        '1px solid var(--mantine-color-default-border)',
                      background:
                        d === today
                          ? 'var(--mantine-color-primary-light)'
                          : isOff(d)
                            ? 'var(--mantine-color-default-hover)'
                            : undefined,
                    }}
                  >
                    <Text size="xs" c="dimmed">
                      {new Date(`${d}T00:00:00`).toLocaleDateString(locale, {
                        weekday: 'short',
                      })}
                    </Text>
                    <Text size="sm" fw={700}>
                      {planDayLabel(locale, d, false)}
                    </Text>
                    {cal?.summary?.[d] && (
                      <Text size="xs" c="dimmed">
                        {t('plan.board.dayDone', {
                          done: cal.summary[d].done,
                          n: cal.summary[d].planned,
                        })}
                      </Text>
                    )}
                  </div>
                ))}
                {laneRows.map((lane) => (
                  <React.Fragment key={lane.id}>
                    <div
                      style={{
                        padding: 8,
                        borderBottom:
                          '1px solid var(--mantine-color-default-border)',
                      }}
                    >
                      {lane.chainHead && (
                        <Text size="xs" fw={800} c="primary" tt="uppercase">
                          {lane.chainHead}
                        </Text>
                      )}
                      <Text size="sm" fw={600}>
                        {lane.label}
                      </Text>
                      {lane.limit != null && (
                        <Text size="xs" c="dimmed">
                          {t('plan.setupLimit')}: {lane.limit}
                        </Text>
                      )}
                    </div>
                    {days.map((d) => {
                      const key = `${lane.id}|${d}`;
                      const cell = cells.get(key);
                      const n = lane.days?.[d] ?? 0;
                      const over = lane.limit != null && n > lane.limit;
                      const full = lane.limit != null && n === lane.limit;
                      return (
                        <div
                          key={key}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (overCell !== key) setOverCell(key);
                          }}
                          onDragLeave={() =>
                            setOverCell((c) => (c === key ? null : c))
                          }
                          onDrop={(e) => {
                            e.preventDefault();
                            void onDrop(lane.id, d);
                          }}
                          onClick={(e) => {
                            if (e.target === e.currentTarget && d >= today)
                              setSeed({
                                kind: 'task',
                                date: d,
                                ...laneSeed(lane.id),
                              });
                          }}
                          style={{
                            minHeight: 64,
                            padding: 4,
                            borderBottom:
                              '1px solid var(--mantine-color-default-border)',
                            borderLeft:
                              '1px solid var(--mantine-color-default-border)',
                            background:
                              overCell === key
                                ? 'var(--mantine-color-primary-light-hover)'
                                : d < today || isOff(d)
                                  ? 'var(--mantine-color-default-hover)'
                                  : undefined,
                            cursor: d >= today ? 'copy' : 'default',
                            opacity: busy ? 0.6 : 1,
                          }}
                        >
                          {lane.limit != null && n > 0 && (
                            <Text
                              size="xs"
                              fw={700}
                              c={
                                over ? 'danger' : full ? 'warning.7' : 'dimmed'
                              }
                            >
                              {n}/{lane.limit}
                            </Text>
                          )}
                          <Stack gap={4}>
                            {[...(cell?.items.entries() ?? [])].map(
                              ([label, items]) => {
                                const missed = items.some((x) => x.missed);
                                const done = items.filter(
                                  (x) => x.status === 'done',
                                ).length;
                                return (
                                  <Paper
                                    key={label}
                                    radius="sm"
                                    p={4}
                                    draggable={items.some((x) => x.canChange)}
                                    onDragStart={() =>
                                      setDrag({
                                        type: 'items',
                                        taskIds: items
                                          .filter((x) => x.canChange)
                                          .map((x) => x.taskId),
                                        from: d,
                                      })
                                    }
                                    onDragEnd={() => setDrag(null)}
                                    onClick={() =>
                                      setOpenGroup({ items, day: d, label })
                                    }
                                    style={{
                                      cursor: 'pointer',
                                      background: missed
                                        ? 'var(--mantine-color-red-light)'
                                        : 'var(--mantine-color-blue-light)',
                                    }}
                                  >
                                    <Text size="xs" fw={700} lineClamp={2}>
                                      {items.length} · {label}
                                    </Text>
                                    <Text size="xs" c="dimmed">
                                      {done}/{items.length}{' '}
                                      {t('plan.board.done')}
                                    </Text>
                                  </Paper>
                                );
                              },
                            )}
                            {(cell?.entries ?? []).map((e) => (
                              <Paper
                                key={`${e.id}|${e.day}`}
                                radius="sm"
                                p={4}
                                draggable={!e.repeat && e.status === 'planned'}
                                onDragStart={() =>
                                  setDrag({ type: 'entry', entry: e })
                                }
                                onDragEnd={() => setDrag(null)}
                                onClick={() => setEditEntry(e)}
                                style={{
                                  cursor: 'pointer',
                                  background: `var(--mantine-color-${KIND_COLOR[e.kind]}-light)`,
                                  opacity: e.status === 'done' ? 0.7 : 1,
                                }}
                              >
                                <Text size="xs" fw={700} lineClamp={2}>
                                  {e.title}
                                </Text>
                                <Text size="xs" c="dimmed" truncate>
                                  {[e.teamName, ...e.people.map((p) => p.name)]
                                    .filter(Boolean)
                                    .join(', ') ||
                                    t(`plan.entry.kind.${e.kind}` as TeKey)}
                                  {e.repeat ? ' · ↻' : ''}
                                  {e.status === 'done'
                                    ? ` · ${t('plan.board.made')}`
                                    : ''}
                                </Text>
                              </Paper>
                            ))}
                          </Stack>
                        </div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </Card>
          </Stack>
        )}
      </div>

      <EntryModal
        opened={!!seed || !!editEntry}
        seed={seed}
        entry={editEntry}
        teams={teams}
        onClose={() => {
          setSeed(null);
          setEditEntry(null);
        }}
        onSaved={refresh}
      />

      <Modal
        opened={!!dropOpen}
        onClose={() => setDropOpen(null)}
        title={<Text fw={700}>{dropOpen?.drag.label}</Text>}
        centered
      >
        {dropOpen && (
          <Stack>
            <Text size="sm">
              {t('plan.board.dropOpenText', {
                n: dropOpen.drag.taskIds.length,
                day: planDayLabel(locale, dropOpen.day),
              })}
            </Text>
            <MultiSelect
              label={t('plan.who')}
              placeholder={
                dropOpen.people.length ? undefined : t('plan.whoDefault')
              }
              data={memberOptions(members)}
              value={dropOpen.people}
              onChange={(v) =>
                setDropOpen((cur) => (cur ? { ...cur, people: v } : cur))
              }
              searchable
              clearable
            />
            <Group justify="space-between">
              <Button variant="subtle" onClick={() => setDropOpen(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={busy} onClick={() => void planDropped()}>
                {t('plan.planButton', { n: dropOpen.drag.taskIds.length })}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={!!openGroup}
        onClose={() => setOpenGroup(null)}
        title={<Text fw={700}>{openGroup?.label}</Text>}
        size="lg"
      >
        {openGroup && (
          <GroupDetail
            group={openGroup}
            busy={busy}
            onMove={async (ids, day) => {
              setBusy(true);
              try {
                for (const id of ids)
                  await TaskEngineAdmin.replan(id, { date: day, force: true });
                setOpenGroup(null);
                refresh();
              } finally {
                setBusy(false);
              }
            }}
            onUnplan={(items) => void unplanGroup(items)}
          />
        )}
      </Modal>
    </Stack>
  );
}

const KIND_COLOR: Record<PlanEntry['kind'], string> = {
  form: 'teal',
  task: 'grape',
  checklist: 'orange',
  route: 'indigo',
};

/** A planned group in a cell: its items, move them to a day, or send them back. */
function GroupDetail({
  group,
  busy,
  onMove,
  onUnplan,
}: {
  group: { items: PlanCalendarItem[]; day: string };
  busy: boolean;
  onMove: (ids: string[], day: string) => void;
  onUnplan: (items: PlanCalendarItem[]) => void;
}) {
  const { t } = useTe();
  const [day, setDay] = useState(group.day);
  const changeable = group.items.filter((x) => x.canChange);
  return (
    <Stack gap="sm">
      <Stack gap={4}>
        {group.items.map((it) => (
          <Group key={it.taskId} justify="space-between" wrap="nowrap">
            <Text size="sm" fw={600}>
              {it.number ?? it.stepName}
            </Text>
            <Group gap={4}>
              {it.people.map((p) => (
                <Badge key={p.id} size="xs" variant="light" tt="none">
                  {p.name}
                </Badge>
              ))}
              <Badge
                size="xs"
                color={
                  it.status === 'done'
                    ? 'success'
                    : it.missed
                      ? 'danger'
                      : 'neutral'
                }
                variant="light"
              >
                {it.status === 'done'
                  ? t('plan.board.done')
                  : it.missed
                    ? t('checklist.outcome.missed')
                    : t('checklist.outcome.upcoming')}
              </Badge>
            </Group>
          </Group>
        ))}
      </Stack>
      {changeable.length > 0 && (
        <Group align="flex-end" justify="space-between">
          <TextInput
            type="date"
            label={t('plan.board.moveTo')}
            value={day}
            onChange={(e) => setDay(e.currentTarget.value)}
          />
          <Group gap="xs">
            <Button
              variant="light"
              color="danger"
              loading={busy}
              onClick={() => onUnplan(changeable)}
            >
              {t('plan.board.unplanAll')}
            </Button>
            <Button
              loading={busy}
              disabled={day === group.day}
              onClick={() =>
                onMove(
                  changeable.map((x) => x.taskId),
                  day,
                )
              }
            >
              {t('plan.board.moveN', { n: changeable.length })}
            </Button>
          </Group>
        </Group>
      )}
    </Stack>
  );
}

/** Sunday shows shaded (the org's own off days come from settings later). */
function isOff(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
}

function daysBetween(a: string, b: string) {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}

/** Same day `n` months on (clamped to the month's last day). */
function addMonths(day: string, n: number) {
  const [y, m] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  return first.toISOString().slice(0, 10);
}

/** The days a span shows around `anchor`: a day, a week, two weeks, or the month's full weeks. */
function rangeOf(span: Span, anchor: string): { from: string; to: string } {
  if (span === 'day') return { from: anchor, to: anchor };
  if (span === 'week')
    return { from: weekStart(anchor), to: addDays(weekStart(anchor), 6) };
  if (span === 'twoWeeks')
    return { from: weekStart(anchor), to: addDays(weekStart(anchor), 13) };
  const first = `${anchor.slice(0, 7)}-01`;
  const last = addDays(addMonths(first, 1), -1);
  return { from: weekStart(first), to: addDays(weekStart(last), 6) };
}

/** Nothing planned in view: how to start, in three steps. */
function EmptyGuide() {
  const { t } = useTe();
  return (
    <Card withBorder radius="md" p="md" style={{ borderStyle: 'dashed' }}>
      <Text fw={700} mb={6}>
        {t('plan.board.guideTitle')}
      </Text>
      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
        {(['guide1', 'guide2', 'guide3'] as const).map((k, i) => (
          <Group key={k} gap="xs" wrap="nowrap" align="flex-start">
            <Badge circle variant="filled">
              {i + 1}
            </Badge>
            <Text size="sm">{t(`plan.board.${k}` as TeKey)}</Text>
          </Group>
        ))}
      </SimpleGrid>
    </Card>
  );
}

/** Month: Mon–Sun weeks; each day lists its planned groups and cards (first 3, then "+N more"). */
function MonthGrid({
  days,
  anchor,
  today,
  cells,
  overCell,
  setOverCell,
  onDrop,
  onAdd,
  onOpenDay,
  onOpenGroup,
  onOpenEntry,
  onDragItems,
  onDragEntry,
  onDragEnd,
}: {
  days: string[];
  anchor: string;
  today: string;
  cells: Map<string, Cell>;
  overCell: string | null;
  setOverCell: React.Dispatch<React.SetStateAction<string | null>>;
  onDrop: (day: string) => void;
  onAdd: (day: string) => void;
  onOpenDay: (day: string) => void;
  onOpenGroup: (items: PlanCalendarItem[], day: string, label: string) => void;
  onOpenEntry: (e: PlanEntry) => void;
  onDragItems: (ids: string[], day: string) => void;
  onDragEntry: (e: PlanEntry) => void;
  onDragEnd: () => void;
}) {
  const { t, locale } = useTe();
  const month = anchor.slice(0, 7);
  // All lanes of a day together.
  const perDay = useMemo(() => {
    const m = new Map<
      string,
      { groups: [string, PlanCalendarItem[]][]; entries: PlanEntry[] }
    >();
    for (const [key, cell] of cells) {
      const day = key.split('|')[1];
      const d = m.get(day) ?? { groups: [], entries: [] };
      for (const [label, items] of cell.items) {
        const same = d.groups.find((g) => g[0] === label);
        if (same) same[1].push(...items);
        else d.groups.push([label, [...items]]);
      }
      d.entries.push(...cell.entries);
      m.set(day, d);
    }
    return m;
  }, [cells]);
  const border = '1px solid var(--mantine-color-default-border)';
  return (
    <Card withBorder radius="md" p={0}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
        }}
      >
        {days.slice(0, 7).map((d) => (
          <div key={d} style={{ padding: '6px 8px', borderBottom: border }}>
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {new Date(`${d}T00:00:00`).toLocaleDateString(locale, {
                weekday: 'short',
              })}
            </Text>
          </div>
        ))}
        {days.map((d, i) => {
          const data = perDay.get(d);
          const all = [
            ...(data?.groups ?? []).map((g) => ({ type: 'g' as const, g })),
            ...(data?.entries ?? []).map((e) => ({ type: 'e' as const, e })),
          ];
          const shown = all.slice(0, 3);
          const inMonth = d.slice(0, 7) === month;
          const key = `month|${d}`;
          return (
            <div
              key={d}
              onDragOver={(e) => {
                e.preventDefault();
                if (overCell !== key) setOverCell(key);
              }}
              onDragLeave={() => setOverCell((c) => (c === key ? null : c))}
              onDrop={(e) => {
                e.preventDefault();
                onDrop(d);
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget && d >= today) onAdd(d);
              }}
              style={{
                minHeight: 118,
                padding: 6,
                borderBottom: border,
                borderLeft: i % 7 ? border : undefined,
                background:
                  overCell === key
                    ? 'var(--mantine-color-primary-light-hover)'
                    : !inMonth || isOff(d)
                      ? 'var(--mantine-color-default-hover)'
                      : undefined,
                cursor: d >= today ? 'copy' : 'default',
              }}
            >
              <Group
                justify="space-between"
                mb={4}
                onClick={() => onOpenDay(d)}
                style={{ cursor: 'pointer' }}
              >
                <Text
                  size="sm"
                  fw={700}
                  c={d === today ? 'white' : inMonth ? undefined : 'dimmed'}
                  style={
                    d === today
                      ? {
                          background: 'var(--mantine-color-primary-6)',
                          borderRadius: 999,
                          padding: '0 8px',
                        }
                      : undefined
                  }
                >
                  {Number(d.slice(8))}
                </Text>
                {all.length > 0 && (
                  <Badge size="xs" variant="light">
                    {all.reduce(
                      (n, x) => n + (x.type === 'g' ? x.g[1].length : 1),
                      0,
                    )}
                  </Badge>
                )}
              </Group>
              <Stack gap={3}>
                {shown.map((x) =>
                  x.type === 'g' ? (
                    <Paper
                      key={x.g[0]}
                      radius="sm"
                      px={4}
                      py={2}
                      draggable
                      onDragStart={() =>
                        onDragItems(
                          x.g[1]
                            .filter((it) => it.canChange)
                            .map((it) => it.taskId),
                          d,
                        )
                      }
                      onDragEnd={onDragEnd}
                      onClick={() => onOpenGroup(x.g[1], d, x.g[0])}
                      style={{
                        cursor: 'pointer',
                        background: x.g[1].some((it) => it.missed)
                          ? 'var(--mantine-color-red-light)'
                          : 'var(--mantine-color-blue-light)',
                      }}
                    >
                      <Text size="xs" fw={600} truncate>
                        {x.g[1].length} · {x.g[0].split(' · ').pop()}
                      </Text>
                    </Paper>
                  ) : (
                    <Paper
                      key={`${x.e.id}|${d}`}
                      radius="sm"
                      px={4}
                      py={2}
                      draggable={!x.e.repeat && x.e.status === 'planned'}
                      onDragStart={() => onDragEntry(x.e)}
                      onDragEnd={onDragEnd}
                      onClick={() => onOpenEntry(x.e)}
                      style={{
                        cursor: 'pointer',
                        background: `var(--mantine-color-${KIND_COLOR[x.e.kind]}-light)`,
                      }}
                    >
                      <Text size="xs" fw={600} truncate>
                        {x.e.title}
                      </Text>
                    </Paper>
                  ),
                )}
                {all.length > 3 && (
                  <UnstyledButton onClick={() => onOpenDay(d)}>
                    <Text size="xs" c="dimmed">
                      {t('plan.board.more', { n: all.length - 3 })}
                    </Text>
                  </UnstyledButton>
                )}
              </Stack>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
