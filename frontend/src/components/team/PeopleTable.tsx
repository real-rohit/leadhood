'use client';

/**
 * Team → People: one row per agent. Work numbers come from Agent Reports (summary + activity),
 * targets from work targets, and the status dot + Phone setup column from Agent Health.
 * A row opens that agent's page.
 */
import { useMemo } from 'react';
import { Badge, Card, Center, Group, Loader, Progress, Stack, Table, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import type { AgentActivityAgent, AgentMetrics } from '@/services/agent-reports.service';
import type { AgentHealthRow } from '@/services/agent-health.service';
import type { WorkTargetAgentProgress, WorkTargetMetric } from '@/services/work-targets.service';
import { useT } from '@/i18n/app';
import { PhoneSetupCell, StatusDot } from './phoneSetup';
import { formatMinutes, formatPct } from './reportParts';

export const SYSTEM_AGENT_ID = '__system__';

export type PeopleRow = {
  agentId: string;
  name: string;
  role: string | null;
  metrics?: AgentMetrics;
  activity?: AgentActivityAgent;
  health?: AgentHealthRow;
  targets?: WorkTargetAgentProgress;
};

/** An agent row needs attention: phone health is not OK, or the app is locked at the login gate. */
export function hasIssue(row: PeopleRow): boolean {
  if (!row.health) return false;
  return row.health.overall !== 'ok' || row.health.gateReady === false;
}

/** Joins the report, activity, health and target lists into one row per agent. */
export function buildPeopleRows(input: {
  agents?: AgentMetrics[];
  activity?: Record<string, AgentActivityAgent>;
  health?: AgentHealthRow[];
  targets?: WorkTargetAgentProgress[];
}): PeopleRow[] {
  const rows = new Map<string, PeopleRow>();
  const get = (id: string, name: string, role: string | null) => {
    let r = rows.get(id);
    if (!r) {
      r = { agentId: id, name, role };
      rows.set(id, r);
    }
    return r;
  };
  for (const a of input.agents ?? []) get(a.agentId, a.agentName, a.role).metrics = a;
  for (const a of Object.values(input.activity ?? {})) get(a.agentId, a.agentName, a.role).activity = a;
  for (const h of input.health ?? []) get(h.userId, h.name, null).health = h;
  for (const p of input.targets ?? []) {
    const r = rows.get(p.userId);
    if (r) r.targets = p;
  }
  return [...rows.values()].sort((a, b) => {
    // System last; issues first; then busiest.
    if (a.agentId === SYSTEM_AGENT_ID) return 1;
    if (b.agentId === SYSTEM_AGENT_ID) return -1;
    const ia = hasIssue(a) ? 1 : 0;
    const ib = hasIssue(b) ? 1 : 0;
    if (ia !== ib) return ib - ia;
    return (b.activity?.callsCount ?? 0) - (a.activity?.callsCount ?? 0) || a.name.localeCompare(b.name);
  });
}

function TargetBar({ actual, target, testId }: { actual: number; target?: number | null; testId: string }) {
  const { t } = useT();
  if (!target) {
    return (
      <Text size="sm" fw={600} data-testid={testId}>
        {actual}
      </Text>
    );
  }
  const pct = Math.min(100, Math.round((actual / target) * 100));
  return (
    <Tooltip label={t('webTeamApp.ofTarget', { actual, target })} withArrow>
      <Stack gap={2} miw={72} data-testid={testId}>
        <Text size="sm" fw={600}>
          {actual}
          <Text span size="xs" c="dimmed">
            {' '}/ {target}
          </Text>
        </Text>
        <Progress value={pct} size="sm" color={pct >= 100 ? 'success' : pct >= 50 ? 'primary' : 'warning'} aria-label={t('webTeamApp.ofTarget', { actual, target })} />
      </Stack>
    </Tooltip>
  );
}

function targetOf(row: PeopleRow, metric: WorkTargetMetric) {
  return row.targets?.metrics.find((m) => m.metric === metric);
}

export function PeopleTable({
  rows,
  loading,
  issuesOnly,
  onOpen,
}: {
  rows: PeopleRow[];
  loading: boolean;
  issuesOnly: boolean;
  onOpen: (row: PeopleRow) => void;
}) {
  const { t } = useT();
  const visible = useMemo(() => (issuesOnly ? rows.filter(hasIssue) : rows), [rows, issuesOnly]);

  if (loading && rows.length === 0) {
    return (
      <Center h={160}>
        <Loader />
      </Center>
    );
  }
  if (visible.length === 0) {
    return (
      <Card withBorder radius="md">
        <Text c="dimmed" size="sm" ta="center">
          {issuesOnly ? t('webSales.agentHealth.noIssues') : t('webSales.agentReports.noAgentActivity')}
        </Text>
      </Card>
    );
  }

  return (
    <Card withBorder radius="md" padding={0}>
      <Table.ScrollContainer minWidth={1040}>
        <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md" data-testid="people-table">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webSales.agentHealth.agent')}</Table.Th>
              <Table.Th>{t('webSales.agentReports.r_calls')}</Table.Th>
              <Table.Th>{t('webTeamApp.tasksDone')}</Table.Th>
              <Table.Th>{t('webSales.agentReports.msgsInOut')}</Table.Th>
              <Table.Th>{t('webTeamApp.leadsContacted')}</Table.Th>
              <Table.Th>{t('webSales.agentReports.r_firstResponse')}</Table.Th>
              <Table.Th>{t('webTeamApp.sla')}</Table.Th>
              <Table.Th>{t('webTeamApp.overdue')}</Table.Th>
              <Table.Th>{t('webTeamApp.phoneSetup')}</Table.Th>
              <Table.Th w={32} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {visible.map((row) => {
              const m = row.metrics;
              const a = row.activity;
              const calls = targetOf(row, 'calls');
              const tasks = targetOf(row, 'tasks_completed');
              const isSystem = row.agentId === SYSTEM_AGENT_ID || row.role === 'system';
              const overdue = m?.tasksOverdueOpenCount ?? 0;
              return (
                <Table.Tr
                  key={row.agentId}
                  data-testid={`people-row-${row.agentId}`}
                  style={{ cursor: isSystem ? undefined : 'pointer' }}
                  onClick={() => !isSystem && onOpen(row)}
                >
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap">
                      <StatusDot health={row.health} />
                      <div>
                        <UnstyledButton
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isSystem) onOpen(row);
                          }}
                        >
                          <Text fw={600} size="sm">
                            {row.name}
                          </Text>
                        </UnstyledButton>
                        <Text size="xs" c="dimmed" tt="capitalize">
                          {row.role || row.health?.email || ''}
                        </Text>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <TargetBar actual={calls?.actual ?? a?.callsCount ?? 0} target={calls?.target} testId={`calls-${row.agentId}`} />
                  </Table.Td>
                  <Table.Td>
                    <TargetBar
                      actual={tasks?.actual ?? m?.tasksHumanCompletedCount ?? m?.tasksCompletedCount ?? 0}
                      target={tasks?.target}
                      testId={`tasks-${row.agentId}`}
                    />
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">
                      {m?.messagesReceivedCount ?? 0} / {m?.messagesSentCount ?? 0}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{a?.uniqueCallLeadsCount ?? m?.leadsInteractedCount ?? 0}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{formatMinutes(m?.avgFirstResponseMinutes)}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" c={(m?.slaBreachRate ?? 0) > 20 ? 'danger' : undefined}>
                      {formatPct(m?.slaBreachRate)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {overdue > 0 ? (
                      <Badge color="danger" variant="light">
                        {overdue}
                      </Badge>
                    ) : (
                      <Text size="sm" c="dimmed">
                        0
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{isSystem ? null : <PhoneSetupCell health={row.health} />}</Table.Td>
                  <Table.Td>{isSystem ? null : <IconChevronRight size={16} style={{ opacity: 0.6 }} />}</Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Card>
  );
}
