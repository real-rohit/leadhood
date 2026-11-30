'use client';

import { GroupFilter, useGroupFilter } from '@/components/task-engine/groups';
import { TeamFilter, useTeamPeople } from '@/components/task-engine/teams/TeamFilter';
import React, { useRef, useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Grid,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBell, IconLayoutKanban, IconList, IconPhone } from '@tabler/icons-react';
import { TaskEngineAdmin, type FollowUp, type ScoreColour } from '@/services/task-engine.service';
import { kindLabel } from '@/components/task-engine/WorkCard';
import { NewDateForm } from '@/components/task-engine/TaskPeekDrawer';
import { RemindModal } from '@/components/task-engine/RemindModal';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { HoldList, HOLDS_KEY } from '@/components/task-engine/HoldList';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';
import { useDial } from '@/components/assistant/call/useDial';

const COLOUR: Record<ScoreColour, string> = { red: 'danger', yellow: 'caution', green: 'success' };

type Focus = 'overdue' | 'red' | 'slips' | 'nr';
type SheetFilter = 'all' | ScoreColour | 'done';

const dayLabel = (locale: string, iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';

const moves = (t: TeT, n: number) => (n ? t('work.dateChanged', { n }) : null);

/** A count that is also a button: it filters / jumps to its list. */
function Stat({
  value,
  label,
  red,
  active,
  onClick,
}: {
  value: number;
  label: string;
  red?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton onClick={onClick} aria-pressed={active}>
      <Paper
        withBorder
        radius="lg"
        p="md"
        h="100%"
        style={{
          cursor: 'pointer',
          borderColor: active ? 'var(--mantine-color-info-6)' : undefined,
          borderWidth: active ? 2 : undefined,
        }}
      >
        <Text fz={30} fw={800} lh={1.1} c={red && value ? 'danger.7' : undefined}>
          {value}
        </Text>
        <Text size="sm" c="dimmed">
          {label}
        </Text>
      </Paper>
    </UnstyledButton>
  );
}

/**
 * PC board — "Aaj ka follow-up" (Phase 2 screen 5, interactive per §10): the
 * counts filter the page, every row opens the task drawer, a name opens that
 * person's work, a stage opens the Production board on that step, and
 * "Remind everyone late" sends one WhatsApp each after a preview.
 */
export default function FollowUpPage() {
  // Every tel: goes through useDial (these are team members, so it only dials).
  const { telProps } = useDial();
  const queryClient = useQueryClient();
  const { t, locale } = useTe();
  const [groupId, setGroupId] = useGroupFilter('follow-up');
  const [teamId, setTeamId] = useState<string | null>(null);
  const teamPeople = useTeamPeople(teamId);
  const { data, isLoading, error, dataUpdatedAt } = useQuery({
    queryKey: ['task-engine-follow-up', groupId],
    queryFn: () => TaskEngineAdmin.followUp(groupId),
    refetchInterval: 60_000,
    retry: false,
  });
  // Stage strip (screen 5): how many items stand at each chain step — from the Production board.
  const { data: board } = useQuery({
    queryKey: ['task-engine-board'],
    queryFn: () => TaskEngineAdmin.board(),
    retry: false,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['task-engine-follow-up'] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-board'] });
    void queryClient.invalidateQueries({ queryKey: HOLDS_KEY });
  };
  const { openTask, openPerson, drawers } = useOpsDrawers(refresh);
  const [moving, setMoving] = useState<FollowUp['overdue'][number] | null>(null);
  const [reminding, setReminding] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [sheetFilter, setSheetFilter] = useState<SheetFilter>('all');
  const [sheetPerson, setSheetPerson] = useState<string | null>(null);
  const overdueRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const slipsRef = useRef<HTMLDivElement>(null);
  const nrRef = useRef<HTMLDivElement>(null);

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
        <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
      </Center>
    );
  }

  const jump = (next: Focus) => {
    const same = focus === next;
    setFocus(same ? null : next);
    if (next === 'red') setSheetFilter(same ? 'all' : 'red');
    const ref = { overdue: overdueRef, red: sheetRef, slips: slipsRef, nr: nrRef }[next];
    if (!same) setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const sheetPeople = [...new Map(data.delegations.filter((d) => d.doerUserId).map((d) => [d.doerUserId!, d.doer ?? '—'])).entries()].map(
    ([value, label]) => ({ value, label }),
  );
  const sheet = data.delegations.filter(
    (d) =>
      (!sheetPerson || d.doerUserId === sheetPerson) &&
      (!teamPeople || (!!d.doerUserId && teamPeople.has(d.doerUserId))) &&
      (sheetFilter === 'all'
        ? true
        : sheetFilter === 'done'
          ? d.status === 'done'
          : d.status !== 'done' && d.colour === sheetFilter),
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <Stack gap={2}>
          <Text size="sm" c="dimmed">
            {new Date().toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })}
          </Text>
          <Title order={2}>{t('followUp.title')}</Title>
          <Group gap="xs">
            <GroupFilter value={groupId} onChange={setGroupId} />
            <TeamFilter value={teamId} onChange={setTeamId} />
          </Group>
        </Stack>
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {t('followUp.lastUpdate', {
              time: new Date(dataUpdatedAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }),
            })}
          </Text>
          {data.counts.overdue > 0 && (
            <Button color="primary" variant="light" leftSection={<IconBell size={16} />} onClick={() => setReminding(true)}>
              {t('remind.button')}
            </Button>
          )}
          <Button component={Link} href="/dashboard/operations/board" variant="default" leftSection={<IconLayoutKanban size={16} />}>
            {t('followUp.board')}
          </Button>
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Stat value={data.counts.overdue} label={t('followUp.statOverdue')} red active={focus === 'overdue'} onClick={() => jump('overdue')} />
        <Stat value={data.counts.delegationRed} label={t('followUp.statRed')} active={focus === 'red'} onClick={() => jump('red')} />
        <Stat value={data.counts.helpSlipsOpen} label={t('followUp.statSlips')} active={focus === 'slips'} onClick={() => jump('slips')} />
        <Stat value={data.counts.notRequiredPending} label={t('followUp.statNr')} active={focus === 'nr'} onClick={() => jump('nr')} />
      </SimpleGrid>

      {board?.template && board.steps.length > 0 && (
        <Card withBorder radius="lg" p="md">
          <Group gap="sm" mb="sm" align="baseline">
            <Title order={4}>{board.template.name}</Title>
            <Text size="xs" c="dimmed">
              {t('followUp.perStep')}
            </Text>
          </Group>
          <ScrollArea>
            <Group gap="xs" wrap="nowrap">
              {board.steps.map((st) => (
                <UnstyledButton
                  key={st.key}
                  component={Link}
                  href={`/dashboard/operations/board?step=${encodeURIComponent(st.key)}`}
                  title={t('followUp.openStep', { step: st.name })}
                >
                  <Paper
                    withBorder
                    radius="md"
                    p="xs"
                    miw={96}
                    style={{
                      cursor: 'pointer',
                      ...(st.late ? { borderColor: 'var(--mantine-color-danger-6)', borderWidth: 2 } : {}),
                    }}
                  >
                    <Text size="xs" c={st.late ? 'danger.7' : 'dimmed'} fw={st.late ? 700 : 400} truncate>
                      {st.name}
                      {st.late ? ` · ${t('followUp.nLate', { n: st.late })}` : ''}
                    </Text>
                    <Text fw={700} ff="monospace">
                      {st.count}
                    </Text>
                  </Paper>
                </UnstyledButton>
              ))}
            </Group>
          </ScrollArea>
        </Card>
      )}

      <Grid gap="md" align="flex-start">
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Card
            ref={overdueRef}
            withBorder
            radius="lg"
            p="md"
            style={focus === 'overdue' ? { borderColor: 'var(--mantine-color-info-6)', borderWidth: 2 } : undefined}
          >
            <Title order={4} mb="sm">
              {t('followUp.overdueTitle')}
            </Title>
            {!data.overdue.length ? (
              <Text c="dimmed" py="md" ta="center">
                {t('followUp.noneOverdue')}
              </Text>
            ) : (
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('checklist.colDoer')}</Table.Th>
                    <Table.Th>{t('checklist.colTask')}</Table.Th>
                    <Table.Th>{t('followUp.colLate')}</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.overdue.filter((o) => !teamPeople || (!!o.doerUserId && teamPeople.has(o.doerUserId))).map((o) => (
                    <Table.Tr key={o.taskId} onClick={() => openTask(o.taskId)} style={{ cursor: 'pointer' }}>
                      <Table.Td>
                        {o.doerUserId ? (
                          <Anchor
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPerson(o.doerUserId!, o.doer);
                            }}
                          >
                            {o.doer ?? '—'}
                          </Anchor>
                        ) : (
                          <Text size="sm">{o.doer ?? '—'}</Text>
                        )}
                        {!o.phone && (
                          <Text size="xs" c="dimmed">
                            {t('followUp.noNumber')}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {o.title}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {[o.kind ? kindLabel(t, o.kind) : null, o.status === 'blocked' ? t('work.blocked') : null, moves(t, o.dueChangeCount)]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={700} c="danger.7" style={{ whiteSpace: 'nowrap' }}>
                          {o.lateLabel}
                        </Text>
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        <Group gap={6} justify="flex-end">
                          {o.phone && (
                            <Button
                              size="compact-sm"
                              variant="default"
                              {...telProps({ phone: `+${o.phone.replace(/[^\d]/g, '')}`, source: 'follow_up', surface: 'task' })}
                              leftSection={<IconPhone size={14} />}
                            >
                              {t('followUp.call')}
                            </Button>
                          )}
                          <Button size="compact-sm" variant="light" onClick={() => setMoving(o)}>
                            {t('followUp.newDate')}
                          </Button>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <Text size="xs" c="dimmed" mt="sm">
              {t('followUp.newDateHint')}
            </Text>
          </Card>
        </Grid.Col>

        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Card
            ref={sheetRef}
            withBorder
            radius="lg"
            p="md"
            style={focus === 'red' ? { borderColor: 'var(--mantine-color-info-6)', borderWidth: 2 } : undefined}
          >
            <Group justify="space-between" mb="xs">
              <Title order={4}>{t('followUp.sheet')}</Title>
              <Anchor component={Link} href="/dashboard/operations/delegations" size="sm">
                <Group gap={4} wrap="nowrap">
                  <IconList size={14} />
                  {t('followUp.register')}
                </Group>
              </Anchor>
            </Group>
            {data.delegations.length > 0 && (
              <Stack gap="xs" mb="sm">
                <SegmentedControl
                  size="xs"
                  fullWidth
                  value={sheetFilter}
                  onChange={(v) => {
                    setSheetFilter(v as SheetFilter);
                    if (focus === 'red' && v !== 'red') setFocus(null);
                  }}
                  data={[
                    { value: 'all', label: t('followUp.filterAll') },
                    { value: 'danger', label: t('colour.red') },
                    { value: 'caution', label: t('colour.yellow') },
                    { value: 'success', label: t('colour.green') },
                    { value: 'done', label: t('followUp.filterDone') },
                  ]}
                />
                {sheetPeople.length > 1 && (
                  <Select
                    size="xs"
                    data={sheetPeople}
                    value={sheetPerson}
                    onChange={setSheetPerson}
                    placeholder={t('followUp.everyone')}
                    clearable
                    searchable
                  />
                )}
              </Stack>
            )}
            {!data.delegations.length ? (
              <Text c="dimmed" py="md" ta="center">
                {t('followUp.noDelegations')}
              </Text>
            ) : !sheet.length ? (
              <Text c="dimmed" py="md" ta="center">
                {t('register.empty')}
              </Text>
            ) : (
              <Stack gap={4}>
                {sheet.map((d) => (
                  <UnstyledButton key={d.taskId} onClick={() => openTask(d.taskId)} p={6} style={{ borderRadius: 8 }} className="te-row">
                    <Group gap="sm" wrap="nowrap" align="flex-start">
                      <Badge
                        color={COLOUR[d.colour]}
                        variant={d.colour === 'green' ? 'light' : 'filled'}
                        miw={72}
                        style={{ flexShrink: 0, overflow: 'visible' }}
                      >
                        {t(`colour.${d.colour}` as TeKey)}
                      </Badge>
                      <Stack gap={0} style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600} td={d.status === 'done' ? 'line-through' : undefined}>
                          {d.title}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {[
                            d.doer,
                            moves(t, d.dueChangeCount),
                            d.status === 'done'
                              ? t('followUp.doneOn', { date: dayLabel(locale, d.doneAt) })
                              : d.dueAt
                                ? t('followUp.dueBy', { date: dayLabel(locale, d.dueAt) })
                                : null,
                            d.givenBy ? t('work.givenBy', { name: d.givenBy }) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </Stack>
                    </Group>
                  </UnstyledButton>
                ))}
              </Stack>
            )}
          </Card>
        </Grid.Col>
      </Grid>

      {(data.helpSlips.length > 0 || focus === 'slips') && (
        <Card
          ref={slipsRef}
          withBorder
          radius="lg"
          p="md"
          style={focus === 'slips' ? { borderColor: 'var(--mantine-color-info-6)', borderWidth: 2 } : undefined}
        >
          <Title order={4} mb="sm">
            {t('followUp.slipsTitle')}
          </Title>
          {!data.helpSlips.length ? (
            <Text c="dimmed" py="md" ta="center">
              {t('followUp.noSlips')}
            </Text>
          ) : (
            <Stack gap={4}>
              {data.helpSlips.map((s) => (
                <UnstyledButton
                  key={s.slipId}
                  onClick={() => s.taskId && openTask(s.taskId)}
                  disabled={!s.taskId}
                  p={6}
                  style={{ borderRadius: 8 }}
                  className="te-row"
                >
                  <Text size="sm" fw={600}>
                    {s.title}
                  </Text>
                  {s.problem && (
                    <Text size="sm" lineClamp={2}>
                      {s.problem}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed">
                    {t('followUp.slipLine', { by: s.raisedBy ?? '—', solvers: s.solvers.join(', ') || '—', waiting: s.waiting })}
                  </Text>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </Card>
      )}

      {(data.notRequired.length > 0 || focus === 'nr') && (
        <Card
          ref={nrRef}
          withBorder
          radius="lg"
          p="md"
          style={focus === 'nr' ? { borderColor: 'var(--mantine-color-info-6)', borderWidth: 2 } : undefined}
        >
          <Title order={4} mb="sm">
            {t('followUp.statNr')}
          </Title>
          {!data.notRequired.length ? (
            <Text c="dimmed" py="md" ta="center">
              {t('followUp.noNr')}
            </Text>
          ) : (
            <Stack gap={4}>
              {data.notRequired.map((r) => (
                <UnstyledButton key={r.taskId} onClick={() => openTask(r.taskId)} p={6} style={{ borderRadius: 8 }} className="te-row">
                  <Group justify="space-between" wrap="nowrap">
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600}>
                        {r.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[r.doer, r.reason + (r.note ? ` — ${r.note}` : ''), dayLabel(locale, r.askedAt)].filter(Boolean).join(' · ')}
                      </Text>
                    </Stack>
                    {r.status === 'escalated' && (
                      <Badge color="danger" style={{ flexShrink: 0 }}>
                        {t('nr.overdue')}
                      </Badge>
                    )}
                  </Group>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </Card>
      )}

      <Modal opened={!!moving} onClose={() => setMoving(null)} title={t('followUp.modalTitle')} centered>
        {moving && (
          <Stack gap="xs">
            <Text size="sm">{moving.title}</Text>
            <NewDateForm
              task={{ taskId: moving.taskId, title: moving.title, dueAt: moving.dueAt }}
              onDone={() => {
                setMoving(null);
                refresh();
              }}
            />
          </Stack>
        )}
      </Modal>
      <RemindModal opened={reminding} onClose={() => setReminding(false)} onSent={refresh} />
      <HoldList onOpenTask={openTask} />
      {drawers}
    </Stack>
  );
}
