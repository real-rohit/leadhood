'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Card,
  Group,
  Stack,
  Text,
  Title,
  SegmentedControl,
  Select,
  Progress,
  NumberInput,
  Button,
  SimpleGrid,
  Loader,
  Badge,
  Paper,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconTarget, IconDeviceFloppy } from '@tabler/icons-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import { isAbortError } from '@/utils/api';
import { TeamService, User } from '@/services/team.service';
import WorkTargetsService, {
  WORK_TARGET_METRICS,
  WORK_TARGET_METRIC_LABELS,
  WorkTargetMetric,
  WorkTargetPeriodType,
  WorkTargetsProgressResponse,
} from '@/services/work-targets.service';
import { reportingTimeZone, timeZoneShortLabel } from '@/utils/reporting-timezone';
import { useT } from '@/i18n/app';

export const ALL_AGENTS = '__all__';

type WorkTargetsSectionProps = {
  agentFilter?: string;
  onAgentFilterChange?: (agentId: string) => void;
  hideAgentSelect?: boolean;
};

function emptyDraft(): Record<WorkTargetMetric, number> {
  return {
    calls: 0,
    tasks_completed: 0,
  };
}

export default function WorkTargetsSection({
  agentFilter: controlledFilter,
  onAgentFilterChange,
  hideAgentSelect = false,
}: WorkTargetsSectionProps = {}) {
  const { t } = useT();
  const { userProfile, isAuthenticated } = useAuthStore();
  const { isAgent } = usePermissions();
  const isManager = !isAgent;
  const metricLabel = (metric: WorkTargetMetric) =>
    metric === 'calls'
      ? t('webSales.agentReports.wtCalls')
      : metric === 'tasks_completed'
        ? t('webSales.agentReports.wtTasks')
        : WORK_TARGET_METRIC_LABELS[metric] || metric;

  const [periodType, setPeriodType] = useState<WorkTargetPeriodType>('day');
  const [internalFilter, setInternalFilter] = useState<string>(ALL_AGENTS);
  const [team, setTeam] = useState<User[]>([]);
  const [progress, setProgress] = useState<WorkTargetsProgressResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Record<WorkTargetMetric, number>>(emptyDraft);
  const loadAbortRef = useRef<AbortController | null>(null);

  const agentFilter = controlledFilter ?? internalFilter;

  const setAgentFilter = (next: string) => {
    const value = next || ALL_AGENTS;
    if (controlledFilter === undefined) {
      setInternalFilter(value);
    }
    onAgentFilterChange?.(value);
  };

  const myUserId = userProfile?.id;

  const editableUserId = useMemo(() => {
    if (isAgent) return myUserId ?? null;
    if (agentFilter === ALL_AGENTS) return null;
    return agentFilter;
  }, [isAgent, myUserId, agentFilter]);

  const loadProgress = useCallback(async () => {
    if (!isAuthenticated) return;
    const ac = new AbortController();
    loadAbortRef.current?.abort();
    loadAbortRef.current = ac;
    setLoading(true);
    try {
      const userId =
        isAgent
          ? myUserId
          : agentFilter === ALL_AGENTS
            ? undefined
            : agentFilter;
      const data = await WorkTargetsService.getProgress(periodType, {
        userId,
        signal: ac.signal,
      });
      if (ac.signal.aborted) return;
      setProgress(data);

      // Seed draft from first (or only) agent when editing is possible
      const focus =
        isAgent
          ? data.agents.find((a) => a.userId === myUserId) ?? data.agents[0]
          : agentFilter !== ALL_AGENTS
            ? data.agents.find((a) => a.userId === agentFilter) ?? data.agents[0]
            : null;

      if (focus) {
        const next = emptyDraft();
        for (const m of focus.metrics) {
          if (m.metric !== 'calls' && m.metric !== 'tasks_completed') continue;
          next[m.metric] = isAgent
            ? (m.committed ?? m.target ?? 0)
            : (m.assigned ?? m.target ?? 0);
        }
        setDraft(next);
      } else {
        setDraft(emptyDraft());
      }
    } catch (err: any) {
      if (isAbortError(err) || ac.signal.aborted) return;
      notifications.show({
        title: t('webSales.agentReports.wtTitle'),
        message: err?.message || t('webSales.agentReports.wtLoadFailed'),
        color: 'danger',
      });
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [isAuthenticated, isAgent, myUserId, agentFilter, periodType, t]);

  useEffect(() => {
    if (isAuthenticated && isManager && !hideAgentSelect) {
      TeamService.listUsers()
        .then(setTeam)
        .catch(() => setTeam([]));
    }
  }, [isAuthenticated, isManager, hideAgentSelect]);

  useEffect(() => {
    loadProgress();
    return () => loadAbortRef.current?.abort();
  }, [loadProgress]);

  const handleSave = async () => {
    if (!editableUserId) {
      notifications.show({
        title: t('webSales.agentReports.wtSelectAgent'),
        message: t('webSales.agentReports.wtPickOne'),
        color: 'caution',
      });
      return;
    }
    setSaving(true);
    try {
      const body = {
        periodType,
        targets: WORK_TARGET_METRICS.map((metric) => ({
          metric,
          targetValue: Math.max(0, Math.floor(Number(draft[metric]) || 0)),
        })),
      };
      if (isAgent || editableUserId === userProfile?.id) {
        await WorkTargetsService.upsertMine(body);
      } else {
        await WorkTargetsService.upsertForUser(editableUserId, body);
      }
      notifications.show({
        title: t('app.saved'),
        message: t('webSales.agentReports.wtSaved'),
        color: 'success',
      });
      await loadProgress();
    } catch (err: any) {
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('webSales.agentReports.wtSaveFailed'),
        color: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  const agentSelectData = useMemo(() => {
    const fromTeam = team.map((u) => ({
      value: u.id,
      label: `${u.name}${u.role ? ` (${u.role})` : ''}`,
    }));
    // Ensure progress agents not in team list still appear
    const ids = new Set(fromTeam.map((d) => d.value));
    for (const a of progress?.agents || []) {
      if (!ids.has(a.userId)) {
        fromTeam.push({ value: a.userId, label: a.userName });
      }
    }
    return [{ value: ALL_AGENTS, label: t('webSales.agentReports.allAgents') }, ...fromTeam];
  }, [team, progress?.agents, t]);

  const agentsToShow = progress?.agents ?? [];

  return (
    <Card shadow="xs" radius="md" withBorder p="md">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Group gap="sm">
            <IconTarget size={22} />
            <div>
              <Title order={4}>
                {t('webSales.agentReports.wtTitle')}
              </Title>
              <Text size="sm" c="dimmed">
                {periodType === 'day' ? t('app.today') : t('app.thisWeek')} — {t('webSales.agentReports.wtIntro1')}{' '}
                {periodType === 'week'
                  ? t('webSales.agentReports.wtIntroWeek')
                  : t('webSales.agentReports.wtIntroDay', { tz: timeZoneShortLabel(reportingTimeZone()) })}{' '}
                {t('webSales.agentReports.wtIntro2')}
                {progress?.periodStart ? ` · ${t('webSales.agentReports.wtPeriod', { start: progress.periodStart })}` : ''}
                {hideAgentSelect ? ` ${t('webSales.agentReports.wtUsesDropdown')}` : ''}
              </Text>
            </div>
          </Group>

          <Group gap="sm" align="flex-end" wrap="wrap">
            <SegmentedControl
              value={periodType}
              onChange={(v) => setPeriodType(v as WorkTargetPeriodType)}
              data={[
                { label: t('app.today'), value: 'day' },
                { label: t('app.thisWeek'), value: 'week' },
              ]}
            />
            {isManager && !hideAgentSelect && (
              <Select
                label={t('webSales.agentReports.colAgent')}
                placeholder={t('webSales.agentReports.allAgents')}
                data={agentSelectData}
                value={agentFilter}
                onChange={(v) => setAgentFilter(v || ALL_AGENTS)}
                searchable
                w={220}
                clearable={false}
              />
            )}
            <Button
              leftSection={<IconDeviceFloppy size={16} />}
              onClick={handleSave}
              loading={saving}
              disabled={!editableUserId}
            >
              {t('webSales.agentReports.wtSave')}
            </Button>
          </Group>
        </Group>

        {loading && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="xs" c="dimmed">
              {t('webSales.agentReports.wtUpdating')}
            </Text>
          </Group>
        )}

        {!loading && agentsToShow.length === 0 && (
          <Paper withBorder p="md" radius="md">
            <Text c="dimmed" size="sm">
              {t('webSales.agentReports.wtEmpty')}
            </Text>
          </Paper>
        )}

        {isManager && agentFilter === ALL_AGENTS && agentsToShow.length > 0 && (
          <Paper withBorder p="md" radius="md">
            <Text fw={700} mb={4}>
              {t('webSales.agentReports.wtTop')}
            </Text>
            <Text size="xs" c="dimmed" mb="sm">
              {t('webSales.agentReports.wtTopHint')}
            </Text>
            <ResponsiveContainer width="100%" height={Math.max(220, Math.min(agentsToShow.length, 8) * 48 + 70)}>
              <BarChart
                data={agentsToShow.slice(0, 8).map((agent, i) => {
                  const calls = agent.metrics.find((m) => m.metric === 'calls');
                  const tasks = agent.metrics.find((m) => m.metric === 'tasks_completed');
                  return {
                    name: `${i + 1}. ${agent.userName}`,
                    callsPct: calls?.percent ?? 0,
                    tasksPct: tasks?.percent ?? 0,
                    score: agent.score ?? 0,
                    callsDone: calls?.actual ?? 0,
                    callsCommit: calls?.committed ?? 0,
                    callsGiven: calls?.assigned ?? 0,
                    tasksDone: tasks?.actual ?? 0,
                    tasksCommit: tasks?.committed ?? 0,
                    tasksGiven: tasks?.assigned ?? 0,
                  };
                })}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" unit="%" allowDecimals={false} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12 }} />
                <RechartsTooltip
                  formatter={(value, name) => [
                    `${value ?? 0}%`,
                    name === 'callsPct' ? t('webSales.agentReports.wtCallsVsGoal') : t('webSales.agentReports.wtTasksVsGoal'),
                  ]}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload as
                      | {
                          score?: number;
                          callsDone?: number;
                          callsCommit?: number;
                          callsGiven?: number;
                          tasksDone?: number;
                          tasksCommit?: number;
                          tasksGiven?: number;
                        }
                      | undefined;
                    if (!row) return String(label);
                    return t('webSales.agentReports.wtTooltip', {
                      label: String(label),
                      score: row.score ?? 0,
                      calls: `${row.callsDone}/${row.callsGiven || row.callsCommit}`,
                      tasks: `${row.tasksDone}/${row.tasksGiven || row.tasksCommit}`,
                    });
                  }}
                />
                <Legend
                  formatter={(value) =>
                    value === 'callsPct' ? t('webSales.agentReports.wtCallsVsGoal') : t('webSales.agentReports.wtTasksVsGoal')
                  }
                />
                <Bar dataKey="callsPct" fill="var(--color-money-fg)" radius={3} />
                <Bar dataKey="tasksPct" fill="var(--color-action-primary)" radius={3} />
              </BarChart>
            </ResponsiveContainer>
          </Paper>
        )}

        {agentsToShow.map((agent) => (
            <Paper key={agent.userId} withBorder p="md" radius="md">
              <Group justify="space-between" mb="sm">
                <Group gap="xs">
                  {isManager && agentFilter === ALL_AGENTS && (
                    <Badge size="sm" variant="light" color="primary">
                      #{agentsToShow.indexOf(agent) + 1}
                    </Badge>
                  )}
                  <Text fw={700}>{agent.userName}</Text>
                </Group>
                {editableUserId === agent.userId && (
                  <Badge size="sm" variant="light" color="primary">
                    {t('webSales.agentReports.wtEditing')}
                  </Badge>
                )}
              </Group>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                {agent.metrics.map((m) => {
                  const pct =
                    m.target > 0
                      ? Math.min(100, Math.round((m.actual / m.target) * 100))
                      : 0;
                  const color =
                    m.percent == null
                      ? 'neutral'
                      : m.percent >= 100
                        ? 'success'
                        : m.percent >= 50
                          ? 'primary'
                          : 'warning';
                  return (
                    <Stack key={m.metric} gap={6}>
                      <Group justify="space-between">
                        <Text size="sm" fw={600}>
                          {metricLabel(m.metric)}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {t('webSales.agentReports.wtDoneCommitGiven', { done: m.actual, commit: m.committed ?? 0, given: m.assigned ?? 0 })}
                          {m.percent != null ? ` · ${m.percent}%` : ''}
                        </Text>
                      </Group>
                      <Progress value={pct} color={color} size="md" radius="xl" />
                      {editableUserId === agent.userId && (
                        <NumberInput
                          label={isAgent ? t('webSales.agentReports.wtYourCommit') : t('webSales.agentReports.wtWorkGiven')}
                          size="xs"
                          min={0}
                          allowDecimal={false}
                          value={draft[m.metric]}
                          onChange={(val) =>
                            setDraft((prev) => ({
                              ...prev,
                              [m.metric]: typeof val === 'number' ? val : 0,
                            }))
                          }
                        />
                      )}
                    </Stack>
                  );
                })}
              </SimpleGrid>
            </Paper>
          ))}

        {!loading && editableUserId && agentsToShow.every((a) => a.userId !== editableUserId) && (
          <Paper withBorder p="md" radius="md">
            <Text fw={700} mb="sm">
              {t('webSales.agentReports.wtSetTargets')}
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              {WORK_TARGET_METRICS.map((metric) => (
                <NumberInput
                  key={metric}
                  label={metricLabel(metric)}
                  min={0}
                  allowDecimal={false}
                  value={draft[metric]}
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      [metric]: typeof val === 'number' ? val : 0,
                    }))
                  }
                />
              ))}
            </SimpleGrid>
          </Paper>
        )}

        {isManager && agentFilter === ALL_AGENTS && (
          <Text size="xs" c="dimmed">
            {t('webSales.agentReports.wtSelectSingle')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
