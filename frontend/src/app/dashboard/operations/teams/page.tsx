'use client';

import { OpsPageTitle } from '@/components/operations/opsNav';

import React, { useState } from 'react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconPlus, IconSearch, IconUserCog } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type TeamOverview,
  type TeamRole,
} from '@/services/task-engine.service';
import { RolesModal } from '@/components/task-engine/teams/RolesModal';
import {
  TeamDrawer,
  TEAMS_OVERVIEW_KEY,
} from '@/components/task-engine/teams/TeamDrawer';

/**
 * Teams across Operations: today's numbers up top, every team's live work and
 * what it looks after, the people in no team (drag them onto a team), and a
 * drawer per team for its people, work, week plan, score and links.
 */
export default function TeamsPage() {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: TEAMS_OVERVIEW_KEY,
    queryFn: () => TaskEngineAdmin.teamsOverview(),
    refetchInterval: 60_000,
  });
  const [rolesOpen, setRolesOpen] = useState(false);
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const [dragUser, setDragUser] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [search, setSearch] = useState('');
  const [overTeam, setOverTeam] = useState<string | null>(null);
  const opened =
    openId && openId !== 'new'
      ? (data?.teams.find((x) => x.id === openId) ?? null)
      : null;

  const addTo = async (team: TeamOverview) => {
    const u = dragUser;
    setDragUser(null);
    setOverTeam(null);
    if (!u || team.members.some((m) => m.id === u.id)) return;
    try {
      await TaskEngineAdmin.saveTeam(team.id, {
        memberUserIds: [...team.members.map((m) => m.id), u.id],
      });
      notifications.show({
        color: 'success',
        message: t('teams.addedTo', { name: u.name, team: team.name }),
      });
      void queryClient.invalidateQueries({ queryKey: TEAMS_OVERVIEW_KEY });
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    }
  };

  // Search matches a team's name or anyone in it; the no-team list by name.
  const q = search.trim().toLowerCase();
  const shownTeams = (data?.teams ?? []).filter(
    (team) =>
      !q ||
      team.name.toLowerCase().includes(q) ||
      team.members.some((m) => (m.name ?? '').toLowerCase().includes(q)),
  );
  const shownNoTeam = (data?.noTeam ?? []).filter(
    (p) => !q || p.name.toLowerCase().includes(q),
  );

  const stat = (label: string, value: number, color?: string) => (
    <Paper
      radius="md"
      p="md"
      style={{ background: 'var(--mantine-color-default-hover)' }}
    >
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={700} c={color}>
        {value}
      </Text>
    </Paper>
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <Stack gap={2}>
          <Text size="sm" c="dimmed">
            {t('teams.subtitle')}
          </Text>
          <OpsPageTitle>{t('teams.title')}</OpsPageTitle>
        </Stack>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconUserCog size={16} />}
            onClick={() => setRolesOpen(true)}
          >
            {t('teams.manageRoles')}
          </Button>
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => setOpenId('new')}
          >
            {t('teams.add')}
          </Button>
        </Group>
      </Group>

      {isLoading || !data ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
            {stat(t('teams.sumTeams'), data.summary.teams)}
            {stat(t('teams.sumOpen'), data.summary.open)}
            {stat(
              t('teams.sumLate'),
              data.summary.late,
              data.summary.late ? 'danger' : undefined,
            )}
            {stat(
              t('teams.sumNoTeam'),
              data.summary.noTeam,
              data.summary.noTeam ? 'warning.7' : undefined,
            )}
          </SimpleGrid>

          <TextInput
            leftSection={<IconSearch size={16} />}
            placeholder={t('teams.search')}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) 220px',
              gap: 16,
              alignItems: 'start',
            }}
          >
            {data.teams.length === 0 ? (
              <Card withBorder radius="md" p="xl">
                <Stack align="center" gap="sm">
                  <Text c="dimmed" ta="center">
                    {t('teams.empty')}
                  </Text>
                  <Button
                    variant="light"
                    leftSection={<IconPlus size={16} />}
                    onClick={() => setOpenId('new')}
                  >
                    {t('teams.add')}
                  </Button>
                </Stack>
              </Card>
            ) : q && !shownTeams.length ? (
              <Card withBorder radius="md" p="xl">
                <Text c="dimmed" ta="center">
                  {t('common.noSearchMatch')}
                </Text>
              </Card>
            ) : (
              <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="md">
                {shownTeams.map((team) => (
                  <TeamCard
                    key={team.id}
                    team={team}
                    roles={data.roles}
                    over={overTeam === team.id}
                    onOpen={() => setOpenId(team.id)}
                    onDragOver={() => dragUser && setOverTeam(team.id)}
                    onDragLeave={() =>
                      setOverTeam((c) => (c === team.id ? null : c))
                    }
                    onDrop={() => void addTo(team)}
                  />
                ))}
              </SimpleGrid>
            )}

            <Card
              withBorder
              radius="md"
              p="sm"
              style={{ position: 'sticky', top: 8 }}
            >
              <Group justify="space-between" mb={4}>
                <Text fw={700} size="sm">
                  {t('teams.noTeamTitle')}
                </Text>
                <Badge
                  variant="light"
                  color={data.noTeam.length ? 'warning' : 'neutral'}
                >
                  {data.noTeam.length}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed" mb="xs">
                {t('teams.noTeamHint')}
              </Text>
              <Stack gap={4} style={{ maxHeight: '65vh', overflowY: 'auto' }}>
                {shownNoTeam.map((p) => (
                  <Paper
                    key={p.id}
                    withBorder
                    radius="sm"
                    px="xs"
                    py={4}
                    draggable
                    onDragStart={() => setDragUser({ id: p.id, name: p.name })}
                    onDragEnd={() => setDragUser(null)}
                    style={{ cursor: 'grab' }}
                  >
                    <Group gap={6} wrap="nowrap">
                      <Avatar size="sm" radius="xl">
                        {initials(p.name)}
                      </Avatar>
                      <Stack gap={0} style={{ minWidth: 0 }}>
                        <Text size="sm" truncate>
                          {p.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {p.role}
                        </Text>
                      </Stack>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            </Card>
          </div>
        </>
      )}

      <RolesModal
        opened={rolesOpen}
        roles={data?.roles ?? []}
        onClose={() => setRolesOpen(false)}
        onSaved={() =>
          void queryClient.invalidateQueries({ queryKey: TEAMS_OVERVIEW_KEY })
        }
      />
      <TeamDrawer
        opened={!!openId}
        team={opened}
        isNew={openId === 'new'}
        roles={data?.roles ?? []}
        onClose={() => setOpenId(null)}
        onSaved={() =>
          void queryClient.invalidateQueries({ queryKey: TEAMS_OVERVIEW_KEY })
        }
      />
    </Stack>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function TeamCard({
  team,
  roles,
  over,
  onOpen,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  team: TeamOverview;
  roles: TeamRole[];
  over: boolean;
  onOpen: () => void;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: () => void;
}) {
  const { t } = useTe();
  const color = team.color ?? 'blue';
  const load = team.dailyCapacity
    ? Math.min(
        100,
        Math.round(((team.open + team.doneToday) / team.dailyCapacity) * 100),
      )
    : null;
  const handled = [
    ...team.handled.steps.map((x) => x.name.split(' · ').pop() ?? x.name),
    ...(team.handled.checklists.length
      ? [
          `${team.handled.checklists.length} ${t('plan.board.checklists').toLowerCase()}`,
        ]
      : []),
    ...(team.handled.forms.length
      ? [`${team.handled.forms.length} ${t('plan.board.forms').toLowerCase()}`]
      : []),
  ];
  return (
    <Card
      withBorder
      radius="md"
      p="md"
      onClick={onOpen}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOver();
      }}
      onDragLeave={onDragLeave}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      style={{
        cursor: 'pointer',
        borderTop: `4px solid var(--mantine-color-${color}-6)`,
        outline: over
          ? `2px dashed var(--mantine-color-${color}-6)`
          : undefined,
      }}
    >
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={700} size="lg" truncate>
            {team.name}
          </Text>
          {team.leadName && (
            <Text size="xs" c="dimmed" truncate>
              {t('teams.lead')}: {team.leadName}
            </Text>
          )}
        </Group>
        <Group gap={4}>
          {roles
            .map((r) => ({
              r,
              n: team.members.filter((m) => m.role === r.key).length,
            }))
            .filter((x) => x.n > 0)
            .map(({ r, n }) => (
              <Badge
                key={r.key}
                size="sm"
                variant="outline"
                color={r.getsWork ? 'gray' : 'grape'}
                tt="none"
              >
                {n} {r.name}
              </Badge>
            ))}
        </Group>
        <Text size="xs" c="dimmed" lineClamp={2}>
          {t('teams.count', { n: team.members.length })}
          {team.shift ? ` · ${team.shift}` : ''}
          {' · '}
          {handled.length ? handled.join(', ') : t('teams.handlesNone')}
        </Text>
        <Group gap={6}>
          <Badge variant="light">{t('teams.open', { n: team.open })}</Badge>
          <Badge
            variant="light"
            color={team.late ? 'danger' : 'neutral'}
            leftSection={
              team.late ? <IconAlertTriangle size={10} /> : undefined
            }
          >
            {t('teams.late', { n: team.late })}
          </Badge>
          {team.onTimePct != null && (
            <Badge
              variant="light"
              color={
                team.onTimePct >= 80
                  ? 'success'
                  : team.onTimePct >= 50
                    ? 'warning'
                    : 'danger'
              }
            >
              {t('teams.onTime', { n: team.onTimePct })}
            </Badge>
          )}
        </Group>
        {load != null && (
          <Stack gap={2}>
            <Text size="xs" c="dimmed">
              {team.open + team.doneToday}/{team.dailyCapacity} ·{' '}
              {t('teams.capacity')}
            </Text>
            <Progress
              value={load}
              color={load >= 100 ? 'danger' : load >= 80 ? 'warning' : color}
              size="sm"
            />
          </Stack>
        )}
        <Group gap={4} wrap="wrap">
          {team.members.slice(0, 10).map((m) => (
            <Avatar
              key={m.id}
              size="sm"
              radius="xl"
              color={m.onLeave ? 'gray' : m.late ? 'red' : color}
              title={`${m.name}${m.late ? ` · ${m.late} late` : ''}${m.onLeave ? ' · leave' : ''}`}
            >
              {initials(m.name)}
            </Avatar>
          ))}
          {team.members.length > 10 && (
            <Avatar size="sm" radius="xl">
              +{team.members.length - 10}
            </Avatar>
          )}
        </Group>
      </Stack>
    </Card>
  );
}
