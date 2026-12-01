'use client';

import { OpsPageTitle } from '@/components/operations/opsNav';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Paper,
  Select,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Chip,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconSearch, IconSettings } from '@tabler/icons-react';
import { getSocket } from '@/utils/socket';
import { TaskEngineAdmin, type Board, type BoardCard } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import { ChainPicker } from '@/components/task-engine/settings/ChainEditor';
import { GroupFilter } from '@/components/task-engine/groups';

const COLUMN_LIMIT = 8;

type StuckFilter = 'late' | 'blocked';

function Tile({
  value,
  label,
  red,
  active,
  onClick,
  href,
}: {
  value: number;
  label: string;
  red?: boolean;
  active?: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const paper = (
    <Paper
      p="md"
      radius="md"
      withBorder={!red || active}
      bg={red ? 'var(--mantine-color-danger-light)' : undefined}
      h="100%"
      style={{
        cursor: onClick || href ? 'pointer' : undefined,
        borderColor: active ? 'var(--mantine-color-info-6)' : undefined,
        borderWidth: active ? 2 : undefined,
      }}
    >
      <Text fz={26} fw={800} c={red ? 'danger.6' : undefined}>
        {value}
      </Text>
      <Text size="sm">{label}</Text>
    </Paper>
  );
  if (href)
    return (
      <UnstyledButton component={Link} href={href}>
        {paper}
      </UnstyledButton>
    );
  if (onClick)
    return (
      <UnstyledButton onClick={onClick} aria-pressed={active}>
        {paper}
      </UnstyledButton>
    );
  return paper;
}

function BlockChip({ card }: { card: BoardCard }) {
  const { t } = useTe();
  return (
    <UnstyledButton
      component={Link}
      href={card.instanceId ? `/dashboard/operations/blocks/${card.instanceId}` : '#'}
      style={{ display: 'block' }}
    >
      <Paper
        withBorder
        p={8}
        radius="sm"
        style={card.isLate ? { borderColor: 'var(--mantine-color-danger-6)' } : undefined}
      >
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Text size="sm" fw={600} truncate>
            {card.blockNumber ?? card.title}
          </Text>
          {card.status === 'blocked' ? (
            <Badge size="xs" color="warning">
              {t('work.blocked')}
            </Badge>
          ) : card.isLate ? (
            <Badge size="xs" color="danger">
              {card.lateLabel}
            </Badge>
          ) : null}
        </Group>
        <Text size="xs" c="dimmed" truncate>
          {card.people.join(' / ') || t('board.unassigned')}
        </Text>
      </Paper>
    </UnstyledButton>
  );
}

/** Production board (Screen C): blocks per stage, red where a block is over time, who is behind. */
export default function ProductionBoardPage() {
  return (
    <Suspense
      fallback={
        <Center h={300}>
          <Loader />
        </Center>
      }
    >
      <ProductionBoard />
    </Suspense>
  );
}

/**
 * One chain at a time: ?chain= picks it (default the first) when the org runs several.
 * Interactive per §10: ?step= picks one stage (highlighted, all its items, Stuck
 * filtered to it); a column header picks it; Late / Blocked tiles filter Stuck;
 * a Stuck row opens the task drawer; a Team row opens that person's work.
 */
function ProductionBoard() {
  const queryClient = useQueryClient();
  const { t: tr } = useTe();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const step = params.get('step');
  const chain = params.get('chain');
  // ?group= (G3): the group board — every chain of the group, one lane each.
  const group = params.get('group');
  const go = (next: { chain?: string | null; step?: string | null; group?: string | null }) => {
    // Keep params that aren't the board's own (Plan's ?view= when the board is a Plan tab).
    const q = new URLSearchParams(params.toString());
    for (const k of ['group', 'chain', 'step']) q.delete(k);
    const c = next.chain !== undefined ? next.chain : chain;
    const s = next.step !== undefined ? next.step : step;
    const g = next.group !== undefined ? next.group : group;
    if (g) q.set('group', g);
    else if (c) q.set('chain', c);
    if (s && !g) q.set('step', s);
    const qs = q.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const pickStep = (key: string | null) => go({ step: key });
  const [stuckFilter, setStuckFilter] = useState<StuckFilter | null>(null);
  // The owner's grouping filter (e.g. Category = Granite); client-side over the loaded board.
  const [groupPick, setGroupPick] = useState<{ id: string; value: string } | null>(null);
  // One person's blocks only (their doer rules / assignment); client-side too.
  const [personPick, setPersonPick] = useState<string | null>(null);
  const columnRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const { openTask, openPerson, drawers } = useOpsDrawers(() =>
    void queryClient.invalidateQueries({ queryKey: ['task-engine-board'] }),
  );
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-board', chain],
    queryFn: () => TaskEngineAdmin.board(chain),
    refetchInterval: 60_000,
    enabled: !group,
  });
  const groupBoard = useQuery({
    queryKey: ['task-engine-board', 'group', group],
    queryFn: () => TaskEngineAdmin.groupBoard(group!),
    refetchInterval: 60_000,
    enabled: !!group,
  });
  useEffect(() => {
    if (step && data) columnRefs.current[step]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [step, data]);
  useEffect(() => {
    const socket = getSocket();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ['task-engine-board'] });
    socket.on('task:updated', refresh);
    return () => {
      socket.off('task:updated', refresh);
    };
  }, [queryClient]);

  const groupPicker = (
    <GroupFilter value={group} onChange={(g) => go({ group: g, chain: null, step: null })} />
  );
  if (group) {
    return (
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start">
          <Stack gap={2}>
            <OpsPageTitle>{tr('followUp.board')}</OpsPageTitle>
            {groupPicker}
          </Stack>
        </Group>
        {groupBoard.isLoading ? (
          <Center h={200}>
            <Loader />
          </Center>
        ) : groupBoard.error || !groupBoard.data ? (
          <Text c="dimmed">{(groupBoard.error as any)?.message || tr('common.loadFailed')}</Text>
        ) : (
          <GroupBoardLanes lanes={groupBoard.data.lanes} onOpenTask={openTask} onOpenChain={(id) => go({ group: null, chain: id, step: null })} />
        )}
        {drawers}
      </Stack>
    );
  }
  if (isLoading) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }
  if (error || !data) {
    return (
      <Center h={300}>
        <Text c="dimmed">{(error as any)?.message || tr('common.loadFailed')}</Text>
      </Center>
    );
  }

  const item = data.template?.subjectLabel?.trim() || tr('board.item');
  const header = (
    <Group justify="space-between" align="flex-start">
      <Stack gap={2}>
        <OpsPageTitle>{tr('followUp.board')}</OpsPageTitle>
        <Text c="dimmed" size="sm">
          {tr('board.subtitle', { item })}
        </Text>
        {groupPicker}
        {(data.chains?.length ?? 0) > 1 && (
          <ChainPicker
            chains={data.chains}
            value={data.template?.id ?? null}
            onChange={(id) => {
              setStuckFilter(null);
              go({ chain: id, step: null });
            }}
          />
        )}
      </Stack>
      <Group gap="xs">
        <Button component={Link} href="/dashboard/operations/blocks" variant="default" leftSection={<IconSearch size={16} />}>
          {tr('board.find', { item })}
        </Button>
        <Button component={Link} href="/dashboard/operations/task-engine" variant="default" leftSection={<IconSettings size={16} />}>
          {tr('board.settings')}
        </Button>
      </Group>
    </Group>
  );

  if (!data.template || !data.totals) {
    return (
      <Stack gap="lg">
        {header}
        <Alert color="info" title={tr('board.noChainTitle')}>
          {tr('board.noChainText')}
        </Alert>
      </Stack>
    );
  }

  const t = data.totals;
  const picked = step ? data.steps.find((c) => c.key === step) ?? null : null;
  const stuck = data.stuck.filter(
    (c) =>
      (!picked || c.stepName === picked.name) &&
      (stuckFilter === 'late' ? c.isLate : stuckFilter === 'blocked' ? c.status === 'blocked' : true),
  );
  const toggleStuck = (f: StuckFilter) => setStuckFilter((cur) => (cur === f ? null : f));
  return (
    <Stack gap="lg">
      {header}
      {picked && (
        <Group gap="sm">
          <Badge size="lg" variant="light">
            {tr('board.showing', { step: picked.name })}
          </Badge>
          <Button size="compact-sm" variant="subtle" onClick={() => pickStep(null)}>
            {tr('board.allSteps')}
          </Button>
        </Group>
      )}
      {!data.template.active && (
        <Alert color="caution" title={tr('board.chainOffTitle')}>
          {tr('board.chainOffText')}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="sm">
        <Tile value={t.runningBlocks} label={tr('board.running', { item })} />
        <Tile value={t.openTasks} label={tr('board.openTasks')} />
        <Tile value={t.late} label={tr('followUp.colLate')} red={t.late > 0} active={stuckFilter === 'late'} onClick={() => toggleStuck('late')} />
        <Tile value={t.blocked} label={tr('board.blocked')} red={t.blocked > 0} active={stuckFilter === 'blocked'} onClick={() => toggleStuck('blocked')} />
        <Tile value={t.helpSlips} label={tr('board.helpSlips')} red={t.helpSlips > 0} href="/dashboard/operations/follow-up" />
        <Tile value={t.doneThisWeek} label={tr('board.doneThisWeek')} />
      </SimpleGrid>

      {(data.groupings ?? []).map((g) => (
        <Group key={g.id} gap="xs" wrap="wrap">
          <Text size="sm" fw={600}>
            {g.name}:
          </Text>
          <Chip.Group
            value={groupPick?.id === g.id ? groupPick.value : ''}
            onChange={(v) => setGroupPick(typeof v === 'string' && v ? { id: g.id, value: v } : null)}
          >
            {g.groups.map((name) => {
              const n = data.steps.reduce((sum, c) => sum + c.blocks.filter((b) => b.groups?.[g.id] === name).length, 0);
              return (
                <Chip
                  key={name}
                  value={name}
                  size="xs"
                  onClick={() => groupPick?.id === g.id && groupPick.value === name && setGroupPick(null)}
                >
                  {name} · {n}
                </Chip>
              );
            })}
          </Chip.Group>
        </Group>
      ))}

      {data.people.length > 0 && (
        <Select
          size="xs"
          w={240}
          clearable
          searchable
          placeholder={tr('board.personFilter')}
          data={data.people.map((p) => ({ value: p.userId, label: `${p.name} · ${p.open}` }))}
          value={personPick}
          onChange={setPersonPick}
        />
      )}

      <ScrollArea type="auto" offsetScrollbars>
        <Group align="flex-start" wrap="nowrap" gap="sm" pb="xs">
          {data.steps.map((full) => {
            const col = groupPick || personPick
              ? (() => {
                  const blocks = full.blocks.filter(
                    (b) =>
                      (!groupPick || (b.groups?.[groupPick.id] ?? null) === groupPick.value) &&
                      (!personPick || (b.peopleIds ?? []).includes(personPick)),
                  );
                  return {
                    ...full,
                    blocks,
                    count: blocks.length,
                    late: blocks.filter((b) => b.isLate).length,
                    blocked: blocks.filter((b) => b.status === 'blocked').length,
                  };
                })()
              : full;
            const isPicked = picked?.key === col.key;
            const limit = isPicked ? col.blocks.length : COLUMN_LIMIT;
            return (
            <Card
              key={col.key}
              ref={(el) => {
                columnRefs.current[col.key] = el;
              }}
              withBorder
              radius="md"
              p="sm"
              w={190}
              style={{
                flexShrink: 0,
                borderColor: isPicked ? 'var(--mantine-color-info-6)' : col.late ? 'var(--mantine-color-danger-6)' : undefined,
                borderWidth: isPicked ? 2 : undefined,
                opacity: picked && !isPicked ? 0.55 : 1,
              }}
            >
              <UnstyledButton
                onClick={() => pickStep(isPicked ? null : col.key)}
                w="100%"
                mb="xs"
                aria-pressed={isPicked}
              >
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={700} truncate>
                    {col.name}
                  </Text>
                  <Badge color={col.late ? 'danger' : 'neutral'} variant={col.late ? 'filled' : 'light'}>
                    {col.count}
                  </Badge>
                </Group>
              </UnstyledButton>
              {col.late > 0 && (
                <Text size="xs" c="danger.6" mb={6}>
                  {tr('followUp.nLate', { n: col.late })}
                  {col.blocked ? ` · ${tr('board.nBlocked', { n: col.blocked })}` : ''}
                </Text>
              )}
              <Stack gap={6}>
                {col.blocks.slice(0, limit).map((card) => (
                  <BlockChip key={card.taskId} card={card} />
                ))}
                {col.blocks.length > limit && (
                  <Button size="compact-xs" variant="subtle" onClick={() => pickStep(col.key)}>
                    {tr('board.more', { n: col.blocks.length - limit })}
                  </Button>
                )}
                {col.count === 0 && (
                  <Text size="xs" c="dimmed">
                    {tr('board.empty')}
                  </Text>
                )}
              </Stack>
            </Card>
            );
          })}
        </Group>
      </ScrollArea>

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
        <Card withBorder radius="md" p="md">
          <Group justify="space-between" mb="sm">
            <Text fw={700}>{tr('board.stuckTitle')}</Text>
            {(stuckFilter || picked) && (
              <Button size="compact-xs" variant="subtle" onClick={() => { setStuckFilter(null); pickStep(null); }}>
                {tr('followUp.showAll')}
              </Button>
            )}
          </Group>
          {stuck.length === 0 ? (
            <Text size="sm" c="dimmed">
              {tr('board.noneStuck')}
            </Text>
          ) : (
            <Table.ScrollContainer minWidth={420}>
              <Table verticalSpacing={6} highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{item}</Table.Th>
                    <Table.Th>{tr('board.colStep')}</Table.Th>
                    <Table.Th>{tr('board.colHowLate')}</Table.Th>
                    <Table.Th>{tr('board.colWhose')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {stuck.map((c) => (
                    <Table.Tr key={c.taskId} onClick={() => openTask(c.taskId)} style={{ cursor: 'pointer' }}>
                      <Table.Td>
                        {c.instanceId ? (
                          <Anchor
                            component={Link}
                            href={`/dashboard/operations/blocks/${c.instanceId}`}
                            onClick={(e: React.MouseEvent) => e.stopPropagation()}
                          >
                            {c.blockNumber}
                          </Anchor>
                        ) : (
                          c.blockNumber
                        )}
                      </Table.Td>
                      <Table.Td>{c.stepName}</Table.Td>
                      <Table.Td>
                        {c.status === 'blocked' ? (
                          <Badge color="warning" size="sm">
                            {tr('work.blocked')}
                            {c.isLate ? ` · ${c.lateLabel}` : ''}
                          </Badge>
                        ) : (
                          <Badge color="danger" size="sm">
                            {c.lateLabel}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>{c.people.join(' / ') || '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Card>

        <Card withBorder radius="md" p="md">
          <Text fw={700} mb="sm">
            {tr('board.teamTitle')}
          </Text>
          {data.people.length === 0 ? (
            <Text size="sm" c="dimmed">
              {tr('board.noTeamWork')}
            </Text>
          ) : (
            <Table.ScrollContainer minWidth={460}>
              <Table verticalSpacing={6} highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{tr('glance.colPerson')}</Table.Th>
                    <Table.Th>{tr('board.colOpen')}</Table.Th>
                    <Table.Th>{tr('followUp.colLate')}</Table.Th>
                    <Table.Th>{tr('board.blocked')}</Table.Th>
                    <Table.Th>{tr('board.colWeekDone')}</Table.Th>
                    <Table.Th>{tr('board.colWeekLatePct')}</Table.Th>
                    <Table.Th>{tr('board.colSkipped')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.people.map((p) => (
                    <Table.Tr key={p.userId} onClick={() => openPerson(p.userId, p.name)} style={{ cursor: 'pointer' }}>
                      <Table.Td fw={600} c="info">
                        {p.name}
                      </Table.Td>
                      <Table.Td>{p.open}</Table.Td>
                      <Table.Td c={p.late ? 'danger.6' : undefined} fw={p.late ? 700 : undefined}>
                        {p.late}
                      </Table.Td>
                      <Table.Td>{p.blocked}</Table.Td>
                      <Table.Td>{p.doneThisWeek}</Table.Td>
                      <Table.Td>{p.lateDonePct == null ? '—' : `${p.lateDonePct}%`}</Table.Td>
                      <Table.Td>{p.skippedThisWeek}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Card>
      </SimpleGrid>
      {drawers}
    </Stack>
  );
}

/** Group board (G3): one lane per chain — its totals, its steps and what is late or stuck. */
function GroupBoardLanes({
  lanes,
  onOpenTask,
  onOpenChain,
}: {
  lanes: Board[];
  onOpenTask: (id: string) => void;
  onOpenChain: (id: string) => void;
}) {
  const { t: tr } = useTe();
  if (!lanes.length) return <Text c="dimmed">{tr('groupBoard.empty')}</Text>;
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {tr('groupBoard.title', { n: lanes.length })}
      </Text>
      {lanes.map((lane) => {
        if (!lane.template || !lane.totals) return null;
        const item = lane.template.subjectLabel?.trim() || tr('board.item');
        return (
          <Card key={lane.template.id} withBorder radius="md" p="md">
            <Stack gap="sm">
              <Group justify="space-between" wrap="wrap">
                <Group gap="xs">
                  <Title order={4}>{lane.template.name}</Title>
                  {!lane.template.active && (
                    <Badge color="neutral" size="sm">
                      {tr('checklist.off')}
                    </Badge>
                  )}
                </Group>
                <Button size="xs" variant="subtle" onClick={() => onOpenChain(lane.template!.id)}>
                  {tr('groupBoard.openChain')}
                </Button>
              </Group>
              <Group gap="lg">
                <Text size="sm">
                  {tr('board.running', { item })}: <b>{lane.totals.runningBlocks}</b>
                </Text>
                <Text size="sm">
                  {tr('board.openTasks')}: <b>{lane.totals.openTasks}</b>
                </Text>
                <Text size="sm" c={lane.totals.late ? 'danger.7' : undefined}>
                  {tr('followUp.colLate')}: <b>{lane.totals.late}</b>
                </Text>
                <Text size="sm">
                  {tr('board.blocked')}: <b>{lane.totals.blocked}</b>
                </Text>
              </Group>
              <ScrollArea type="auto" offsetScrollbars>
                <Group wrap="nowrap" gap="xs" pb={4}>
                  {lane.steps.map((col) => (
                    <Paper
                      key={col.key}
                      withBorder
                      p="xs"
                      radius="sm"
                      w={140}
                      style={{ flexShrink: 0, borderColor: col.late ? 'var(--mantine-color-danger-6)' : undefined }}
                    >
                      <Text size="sm" fw={600} truncate>
                        {col.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {col.count}
                        {col.late ? ` · ${tr('followUp.colLate')} ${col.late}` : ''}
                      </Text>
                    </Paper>
                  ))}
                </Group>
              </ScrollArea>
              {lane.stuck.length > 0 && (
                <Stack gap={4}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    {tr('groupBoard.stuck')}
                  </Text>
                  {lane.stuck.slice(0, 5).map((c: BoardCard & { stepName?: string | null }) => (
                    <UnstyledButton key={c.taskId} onClick={() => onOpenTask(c.taskId)}>
                      <Text size="sm">
                        {c.title}
                        {c.lateLabel ? ` — ${c.lateLabel}` : ''}
                        {c.people.length ? ` · ${c.people.join(' / ')}` : ''}
                      </Text>
                    </UnstyledButton>
                  ))}
                </Stack>
              )}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
