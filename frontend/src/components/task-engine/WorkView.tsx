'use client';

import React, { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

/** GET /tasks/facets → chains: one chain with its steps in chain order. */
export type WorkStep = { key: string; label: string; seq: number; total: number; late: number; nobody: number };
export type WorkChain = { id: string; name: string; groupBy?: WorkGroupBy | null; total: number; late: number; nobody: number; steps: WorkStep[] };
/** GET /tasks/facets?groupBy= → groups. */
export type WorkGroup = { key: string; label: string; sublabel?: string | null; total: number; late: number; nobody: number };

export const WORK_GROUP_BYS = ['step', 'person', 'late', 'chain', 'none'] as const;
export type WorkGroupBy = (typeof WORK_GROUP_BYS)[number];
export const WORK_SORTS = ['smart', 'late', 'newest', 'item'] as const;
export type WorkSort = (typeof WORK_SORTS)[number];

/** Group key the server uses for work with no step / person / chain. */
const NO_GROUP_KEY = '__none__';
/** Rows a group shows first, and how many more each "Show more" adds. */
const FIRST_ROWS = 5;
const MORE_ROWS = 25;

/** Picking rows for a bulk action: which are picked, and how a row or a whole group is toggled. */
export type WorkSelection = {
  ids: ReadonlySet<string>;
  toggle: (ids: string[], on: boolean) => void;
};

/** The fields of a task row this list reads (the Tasks page list row has them all). */
export type WorkRowTask = {
  id: string;
  title: string;
  status: string;
  dueAt?: string | null;
  assignedToId?: string | null;
  assigneeName?: string | null;
  sharedCount?: number;
  blockNumber?: string | null;
  stepName?: string | null;
  chainName?: string | null;
};

export const groupByLabel = (t: AppT, value: WorkGroupBy) =>
  ({
    step: t('webWork.tasks.filterStep'),
    person: t('webWork.tasks.groupPerson'),
    late: t('webWork.tasks.groupLate'),
    chain: t('webWork.tasks.groupChain'),
    none: t('webWork.tasks.groupNone'),
  })[value];

export const workSortLabel = (t: AppT, value: WorkSort) =>
  ({
    smart: t('webWork.tasks.sortSmart'),
    late: t('webWork.tasks.sortMostLate'),
    newest: t('webWork.tasks.sortNewest'),
    item: t('webWork.tasks.sortItem'),
  })[value];

/** The name of a group: the server's label, or ours for late buckets and "nothing" keys. */
function groupName(t: AppT, groupBy: WorkGroupBy, group: WorkGroup): string {
  if (groupBy === 'late') {
    const names: Record<string, string> = {
      old: t('webWork.tasks.lateOld'),
      d7: t('webWork.tasks.lateD7'),
      d3: t('webWork.tasks.lateD3'),
      d1: t('webWork.tasks.lateD1'),
      none: t('webWork.tasks.lateNone'),
    };
    return names[group.key] ?? group.key;
  }
  if (group.key === NO_GROUP_KEY || !group.label) {
    if (groupBy === 'person') return t('webWork.tasks.noPerson');
    if (groupBy === 'chain') return t('webWork.tasks.noChain');
    return t('webWork.tasks.noStep');
  }
  return group.label;
}

/** The list filter that picks one group's rows. */
function groupFilter(groupBy: WorkGroupBy, key: string): Record<string, string> {
  if (groupBy === 'step') return { stepId: key };
  if (groupBy === 'chain') return { chainId: key };
  if (groupBy === 'late') return { late: key };
  if (groupBy === 'person') return { assignedToId: key === NO_GROUP_KEY ? 'unassigned' : key };
  return {};
}

function Counts({ total, late, nobody, allLate, t }: { total: number; late: number; nobody: number; allLate?: boolean; t: AppT }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Badge size="sm" variant="light" color="neutral">
        {total}
      </Badge>
      {late > 0 && !allLate && (
        <Badge size="sm" variant="light" color="danger">
          {t('webWork.tasks.nLateShort', { n: late })}
        </Badge>
      )}
      {nobody > 0 && (
        <Badge size="sm" variant="light" color="warning">
          {t('webWork.tasks.nNoPerson', { n: nobody })}
        </Badge>
      )}
    </Group>
  );
}

/**
 * Chains as pills, and the picked chain's steps as a pipeline in chain order: where the items
 * sit, how many are late, and which step holds the most late work.
 */
export function ChainPipeline({
  chains,
  chainId,
  stepId,
  onChain,
  onStep,
  allLate,
}: {
  /** Every task in view is late (the Overdue list): the "n late" counts would only repeat the totals. */
  allLate?: boolean;
  chains: WorkChain[];
  chainId: string | null;
  stepId: string | null;
  onChain: (id: string | null) => void;
  onStep: (id: string | null) => void;
}) {
  const { t } = useT();
  // Chains with work in this view; the picked one stays even when it empties.
  const shown = chains.filter((c) => c.total > 0 || c.id === chainId);
  if (!shown.length) return null;
  const all = shown.reduce((n, c) => n + c.total, 0);
  const picked = shown.find((c) => c.id === chainId) ?? null;
  const mostLate = picked ? Math.max(0, ...picked.steps.map((s) => s.late)) : 0;

  return (
    <Stack gap={8}>
      <Group gap={6} wrap="wrap">
        <Button
          size="compact-sm"
          variant={chainId ? 'default' : 'filled'}
          onClick={() => onChain(null)}
        >
          {t('webWork.tasks.allChains')} · {all}
        </Button>
        {shown.map((c) => (
          <Button
            key={c.id}
            size="compact-sm"
            variant={c.id === chainId ? 'filled' : 'default'}
            onClick={() => onChain(c.id === chainId ? null : c.id)}
            rightSection={
              c.late > 0 && !allLate ? (
                <Badge size="xs" color="danger" variant={c.id === chainId ? 'white' : 'light'}>
                  {t('webWork.tasks.nLateShort', { n: c.late })}
                </Badge>
              ) : undefined
            }
          >
            {c.name} · {c.total}
          </Button>
        ))}
      </Group>

      {picked && (
        <ScrollArea type="auto" offsetScrollbars scrollbarSize={6}>
          <Group gap={4} wrap="nowrap" align="stretch" pb={4}>
            {picked.steps.map((s, i) => {
              const on = s.key === stepId;
              const stuck = mostLate > 0 && s.late === mostLate;
              const empty = s.total === 0;
              return (
                <React.Fragment key={s.key}>
                  {i > 0 && (
                    <Box c="dimmed" style={{ display: 'flex', alignItems: 'center' }}>
                      <IconChevronRight size={14} />
                    </Box>
                  )}
                  <Tooltip label={s.label} openDelay={300} withArrow>
                    <UnstyledButton
                      aria-pressed={on}
                      onClick={() => onStep(on ? null : s.key)}
                      px={8}
                      py={empty ? 4 : 6}
                      style={{
                        flex: '0 0 auto',
                        width: empty ? 96 : 132,
                        borderRadius: 8,
                        border: `1px solid var(--mantine-color-${on ? 'primary-6' : stuck ? 'danger-4' : 'default-border'})`,
                        outline: on ? '1px solid var(--mantine-color-primary-6)' : undefined,
                        background: 'var(--mantine-color-body)',
                        opacity: empty && !on ? 0.6 : 1,
                      }}
                    >
                      <Text size="xs" fw={600} lineClamp={empty ? 1 : 2} lh={1.25}>
                        {s.label}
                      </Text>
                      {!empty && (
                        <Group gap={6} wrap="nowrap" align="baseline" mt={2}>
                          <Text fw={800} size="md" lh={1}>
                            {s.total}
                          </Text>
                          {s.late > 0 && !allLate && (
                            <Text size="xs" c="danger" fw={600} truncate>
                              {t('webWork.tasks.nLateShort', { n: s.late })}
                            </Text>
                          )}
                        </Group>
                      )}
                      {stuck && (
                        <Text size="xs" c="danger" fw={700} tt="uppercase" mt={2}>
                          {t('webWork.tasks.mostStuck')}
                        </Text>
                      )}
                    </UnstyledButton>
                  </Tooltip>
                </React.Fragment>
              );
            })}
          </Group>
        </ScrollArea>
      )}
    </Stack>
  );
}

function WorkRow<T extends WorkRowTask>({
  task,
  groupBy,
  status,
  selection,
  onOpen,
}: {
  task: T;
  groupBy: WorkGroupBy;
  status: { label: string; color: string };
  selection?: WorkSelection;
  onOpen: (task: T) => void;
}) {
  const { t } = useT();
  const shared = !task.assignedToId && (task.sharedCount ?? 0) > 0;
  const who = task.assigneeName
    ? task.assigneeName
    : shared
      ? t('webWork.tasks.sharedN', { n: task.sharedCount ?? 0 })
      : t('webWork.tasks.noPerson');
  // "Step · item" titles: the item first, the step in its own column.
  const item = task.blockNumber || task.title;
  return (
    <Group
      gap={0}
      wrap="nowrap"
      align="center"
      style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
    >
      {selection && (
        <Checkbox
          size="xs"
          ml="sm"
          aria-label={t('webWork.tasks.selectTask')}
          checked={selection.ids.has(task.id)}
          onChange={(e) => selection.toggle([task.id], e.currentTarget.checked)}
        />
      )}
    <UnstyledButton
      onClick={() => onOpen(task)}
      px="sm"
      py={6}
      style={{ display: 'block', flex: 1, minWidth: 0 }}
    >
      <Group gap="sm" wrap="nowrap" align="center">
        <Tooltip label={task.chainName ? `${task.title} · ${task.chainName}` : task.title} openDelay={400} withArrow>
          <Text size="sm" fw={600} truncate style={{ flex: '1 1 140px', minWidth: 0 }}>
            {item}
          </Text>
        </Tooltip>
        {groupBy !== 'step' && task.stepName && (
          <Text size="xs" c="dimmed" truncate visibleFrom="sm" style={{ flex: '0 1 200px', minWidth: 0 }}>
            {task.stepName}
          </Text>
        )}
        {groupBy !== 'person' && (
          <Text
            size="xs"
            c={task.assigneeName ? undefined : shared ? 'dimmed' : 'warning'}
            truncate
            style={{ flex: '0 1 130px', minWidth: 0 }}
          >
            {who}
          </Text>
        )}
        <Badge size="sm" variant="light" color={status.color} style={{ flex: '0 0 auto' }}>
          {status.label}
        </Badge>
        <Box c="dimmed" style={{ display: 'flex', flex: '0 0 auto' }}>
          <IconChevronRight size={16} />
        </Box>
      </Group>
    </UnstyledButton>
    </Group>
  );
}

function GroupSection<T extends WorkRowTask>({
  group,
  groupBy,
  params,
  sort,
  startOpen,
  allLate,
  selection,
  renderStatus,
  onOpen,
}: {
  allLate?: boolean;
  selection?: WorkSelection;
  /** null = the flat list (no header, always open). */
  group: WorkGroup | null;
  groupBy: WorkGroupBy;
  params: Record<string, string | undefined>;
  sort: WorkSort;
  startOpen: boolean;
  renderStatus: (task: T) => { label: string; color: string };
  onOpen: (task: T) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(startOpen);
  const [limit, setLimit] = useState(group ? FIRST_ROWS : MORE_ROWS);
  const filter = group ? groupFilter(groupBy, group.key) : {};
  const query = { ...params, ...filter, sort: sort === 'smart' ? undefined : sort, limit: String(limit) };
  // Under the 'escalationTasks' key, so every task refresh on the page reloads the open groups too.
  const { data: rows, isLoading } = useQuery<T[]>({
    queryKey: ['escalationTasks', 'work-group', JSON.stringify(query)],
    queryFn: () => api.get('/tasks', query),
    enabled: open,
    placeholderData: (prev) => prev,
  });
  const [picking, setPicking] = useState(false);
  // Every task of the group (not only the rows on screen), for "Select all".
  const pickAll = async () => {
    setPicking(true);
    try {
      const all = await api.get<T[]>('/tasks', { ...params, ...filter, limit: '200' });
      const ids = all.map((row) => row.id);
      const allPicked = ids.length > 0 && ids.every((id) => selection?.ids.has(id));
      selection?.toggle(ids, !allPicked);
    } finally {
      setPicking(false);
    }
  };
  const total = group?.total ?? null;
  const more = total != null ? total - (rows?.length ?? 0) : (rows?.length ?? 0) >= limit ? MORE_ROWS : 0;

  return (
    <Card withBorder radius="md" p={0}>
      {group && (
        <Group gap={0} wrap="nowrap" align="center">
        <UnstyledButton
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          px="sm"
          py={8}
          style={{ display: 'block', flex: 1, minWidth: 0 }}
        >
          <Group gap="sm" wrap="nowrap" justify="space-between">
            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
              <Box c="dimmed" style={{ display: 'flex' }}>
                {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              </Box>
              <Text fw={700} size="sm" truncate>
                {groupName(t, groupBy, group)}
              </Text>
              {group.sublabel && (
                <Text size="xs" c="dimmed" truncate visibleFrom="sm">
                  {group.sublabel}
                </Text>
              )}
            </Group>
            <Counts total={group.total} late={group.late} nobody={group.nobody} allLate={allLate} t={t} />
          </Group>
        </UnstyledButton>
          {selection && (
            <Button variant="subtle" size="compact-xs" mr="xs" loading={picking} onClick={() => void pickAll()}>
              {t('webWork.tasks.selectAll')}
            </Button>
          )}
        </Group>
      )}
      {open && (
        <Box>
          {isLoading && !rows ? (
            <Group p="sm">
              <Loader size="xs" />
            </Group>
          ) : !rows?.length ? (
            <Text size="sm" c="dimmed" p="sm">
              {t('webWork.tasks.nothingHere')}
            </Text>
          ) : (
            rows.map((task) => (
              <WorkRow
                key={task.id}
                task={task}
                groupBy={groupBy}
                status={renderStatus(task)}
                selection={selection}
                onOpen={onOpen}
              />
            ))
          )}
          {more > 0 && (
            <Box px="sm" py={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
              <Button variant="subtle" size="compact-xs" onClick={() => setLimit((n) => n + MORE_ROWS)}>
                {t('webWork.tasks.showMoreN', { n: Math.min(more, MORE_ROWS) })}
              </Button>
            </Box>
          )}
        </Box>
      )}
    </Card>
  );
}

/**
 * The Task Engine tabs as a dense list: one line per task, cut into groups that open and close
 * and load their own rows a few at a time (so a step with 24 items is one line until opened).
 */
export function WorkGroupList<T extends WorkRowTask>({
  groups,
  groupBy,
  params,
  sort,
  allLate,
  selection,
  renderStatus,
  onOpen,
}: {
  allLate?: boolean;
  /** Set to let rows and whole groups be picked for a bulk action. */
  selection?: WorkSelection;
  /** undefined while the counts load; unused when groupBy is 'none'. */
  groups: WorkGroup[] | null | undefined;
  groupBy: WorkGroupBy;
  /** The page's filters (tab, segment, people, chain…) — every group adds its own key. */
  params: Record<string, string | undefined>;
  sort: WorkSort;
  renderStatus: (task: T) => { label: string; color: string };
  onOpen: (task: T) => void;
}) {
  const { t } = useT();
  if (groupBy === 'none') {
    return (
      <GroupSection<T>
        group={null}
        groupBy={groupBy}
        params={params}
        sort={sort}
        startOpen
        allLate={allLate}
        selection={selection}
        renderStatus={renderStatus}
        onOpen={onOpen}
      />
    );
  }
  if (!groups) return <Loader size="sm" />;
  if (!groups.length) {
    return (
      <Card withBorder padding="lg" radius="md">
        <Text c="dimmed" size="sm">
          {t('webWork.tasks.nothingHere')}
        </Text>
      </Card>
    );
  }
  return (
    <Stack gap={6}>
      {groups.map((g, i) => (
        <GroupSection<T>
          // A new cut or filter starts the group fresh (closed, first rows).
          key={`${groupBy}:${g.key}`}
          group={g}
          groupBy={groupBy}
          params={params}
          sort={sort}
          startOpen={i === 0}
          allLate={allLate}
          selection={selection}
          renderStatus={renderStatus}
          onOpen={onOpen}
        />
      ))}
    </Stack>
  );
}
