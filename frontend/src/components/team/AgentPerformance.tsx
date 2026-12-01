'use client';

/**
 * One agent's page in the Team app (/dashboard/team/<userId>?view=performance): phone setup checks
 * (old Agent Health row), work targets, the activity heatmap + details and the event log (old Agent
 * Reports detail column), for the same day range as the Team app.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import AgentHealthService from '@/services/agent-health.service';
import { TeamService } from '@/services/team.service';
import { useT } from '@/i18n/app';
import ActivityInsights from './ActivityInsights';
import { AssignmentReport } from './AssignmentReport';
import WorkTargetsSection from './WorkTargetsSection';
import { AgentLogsCard } from './AgentLogsCard';
import { TeamFilters } from './TeamFilters';
import { HealthChecksList, PhoneSetupCell, StatusDot, topIssue } from './phoneSetup';
import { dayKey, quickRange, rangeIso, type TeamFilterState } from './teamRange';

export function AgentPerformance({
  userId,
  initialFrom,
  initialTo,
  setupTab,
}: {
  userId: string;
  initialFrom?: Date | null;
  initialTo?: Date | null;
  /** The Setup view switch (only for members who may edit settings). */
  setupTab?: React.ReactNode;
}) {
  const { t } = useT();
  const [filters, setFilters] = useState<TeamFilterState>(() => {
    const today = quickRange('today');
    const from = initialFrom ?? today.from;
    return { agentId: userId, from, to: initialTo && initialTo >= from ? initialTo : from };
  });
  const range = useMemo(() => rangeIso(filters.from, filters.to), [filters.from, filters.to]);

  const { data: team = [] } = useQuery({ queryKey: ['team-users'], queryFn: () => TeamService.listUsers() });
  const healthQ = useQuery({ queryKey: ['agent-health', 0], queryFn: () => AgentHealthService.getHealth() });
  const health = healthQ.data?.agents.find((a) => a.userId === userId) ?? null;
  const user = team.find((u) => u.id === userId);
  const name = user?.name || health?.name || '';

  const backHref = `/dashboard/team?${new URLSearchParams({ tab: 'people', from: dayKey(filters.from), to: dayKey(filters.to) }).toString()}`;

  return (
    <Stack gap="xl" pb="xl" data-testid="agent-performance">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={4}>
          <Anchor component={Link} href={backHref} size="sm">
            <Group gap={4}>
              <IconArrowLeft size={14} /> {t('webTeamApp.title')}
            </Group>
          </Anchor>
          <Group gap="sm">
            <StatusDot health={health} />
            <Title order={2}>{name || '…'}</Title>
            {user?.role ? <Badge variant="light">{user.role}</Badge> : null}
          </Group>
          {health?.email || user?.email ? (
            <Text c="dimmed" size="sm">
              {health?.email || user?.email}
            </Text>
          ) : null}
        </Stack>
        {setupTab}
      </Group>

      <TeamFilters value={filters} onChange={(v) => setFilters({ ...v, agentId: userId })} agents={[]} hideAgent />

      <Card withBorder radius="md" padding="md" data-testid="agent-phone-setup">
        <Text fw={700} mb="xs">
          {t('webTeamApp.phoneSetup')}
        </Text>
        {healthQ.isLoading ? (
          <Loader size="sm" />
        ) : health ? (
          <Stack gap="sm">
            <PhoneSetupCell health={health} />
            <Text size="sm">
              <Text span fw={600}>
                {t('webSales.agentHealth.topIssue')}:{' '}
              </Text>
              {topIssue(health, t('webSales.agentHealth.allPassed'))}
            </Text>
            <HealthChecksList health={health} />
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            {t('webTeamApp.noPhoneReport')}
          </Text>
        )}
      </Card>

      <WorkTargetsSection agentFilter={userId} hideAgentSelect />

      <AssignmentReport fromIso={range.from} toIso={range.to} agentId={userId} />

      <ActivityInsights fromIso={range.from} toIso={range.to} agentId={userId} agentName={name} />

      <AgentLogsCard agentId={userId} agentName={name} fromIso={range.from} toIso={range.to} />
    </Stack>
  );
}
