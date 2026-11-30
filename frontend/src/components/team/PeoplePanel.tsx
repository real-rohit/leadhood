'use client';

/**
 * Team → People tab: one row per agent (work vs targets + phone setup), then the team-wide
 * reports that lived on the old Agent Reports page (lead assignments, activity heatmap, KPIs).
 * Agents see their own activity here ("My activity").
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Badge, Button, Card, Collapse, Group, Paper, SegmentedControl, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import {
  IconMessage,
  IconRefresh,
  IconNote,
  IconChecklist,
  IconUsers,
  IconClock,
  IconListCheck,
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconBell,
  IconArrowDownLeft,
  IconArrowUpRight,
} from '@tabler/icons-react';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import AgentReportsService, { type AgentActivityAgent } from '@/services/agent-reports.service';
import AgentHealthService from '@/services/agent-health.service';
import WorkTargetsService from '@/services/work-targets.service';
import { CALL_DURATION_FILTER_OPTIONS, durationFilterLabel } from '@/services/calls.service';
import { formatIstDateKey, reportingTimeZone, timeZoneShortLabel } from '@/utils/reporting-timezone';
import { useT } from '@/i18n/app';
import ActivityInsights from './ActivityInsights';
import { AssignmentReport } from './AssignmentReport';
import { ReportDetailsModal, type ReportDrill } from './ReportDetailsModal';
import { ChannelBars, KpiCard, PeakHoursHeatmap, formatMinutes, formatPct } from './reportParts';
import { PeopleTable, buildPeopleRows, hasIssue, type PeopleRow } from './PeopleTable';
import { dayKey, rangeIso, type TeamFilterState } from './teamRange';

export function PeoplePanel({
  filters,
  issuesOnly,
  onIssuesOnlyChange,
  onOpenAgent,
  refreshToken = 0,
}: {
  filters: TeamFilterState;
  issuesOnly: boolean;
  onIssuesOnlyChange: (v: boolean) => void;
  onOpenAgent: (row: PeopleRow) => void;
  refreshToken?: number;
}) {
  const { t } = useT();
  const { isAuthenticated, userProfile } = useAuthStore();
  const { isAgent } = usePermissions();
  const reportTz = useMemo(() => reportingTimeZone(), []);
  const tzLabel = timeZoneShortLabel(reportTz);
  const busyHoursTitle = t('webSales.agentReports.busyHours').replace('{tz}', tzLabel);
  const range = useMemo(() => rangeIso(filters.from, filters.to, reportTz), [filters.from, filters.to, reportTz]);
  const selectedAgentId = filters.agentId;
  const [durationBucket, setDurationBucket] = useState<string | null>('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [drill, setDrill] = useState<ReportDrill | null>(null);
  const [activityByAgent, setActivityByAgent] = useState<Record<string, AgentActivityAgent>>({});
  const owner = isAuthenticated && !isAgent;

  const summaryQ = useQuery({
    queryKey: ['agent-reports-summary', range.from, range.to, refreshToken],
    queryFn: () => AgentReportsService.getSummary(range.from, range.to),
    enabled: owner,
    placeholderData: (prev) => prev,
  });
  // A summary without totals (odd or partial answer) shows nothing instead of crashing the screen.
  const summary = summaryQ.data?.totals ? summaryQ.data : null;
  const healthQ = useQuery({
    queryKey: ['agent-health', refreshToken],
    queryFn: () => AgentHealthService.getHealth(),
    enabled: owner,
  });
  // Targets are set per day or per week: a one-day range compares with that day, a longer one
  // with the week that starts on its first day.
  const singleDay = dayKey(filters.from) === dayKey(filters.to);
  const targetsQ = useQuery({
    queryKey: ['work-targets-progress', singleDay ? 'day' : 'week', dayKey(filters.from), refreshToken],
    queryFn: () => WorkTargetsService.getProgress(singleDay ? 'day' : 'week', { from: range.from }),
    enabled: owner,
  });

  const handleActivityAgents = useCallback((agents: AgentActivityAgent[], orgWide: boolean) => {
    if (!orgWide) return;
    const byAgent: Record<string, AgentActivityAgent> = {};
    for (const agent of Array.isArray(agents) ? agents : []) byAgent[agent.agentId] = agent;
    setActivityByAgent(byAgent);
  }, []);

  const rows = useMemo(
    () =>
      buildPeopleRows({
        agents: summary?.agents,
        activity: activityByAgent,
        health: healthQ.data?.agents,
        targets: targetsQ.data?.agents,
      }).filter((r) => !selectedAgentId || r.agentId === selectedAgentId),
    [summary?.agents, activityByAgent, healthQ.data?.agents, targetsQ.data?.agents, selectedAgentId],
  );
  const healthCounts = useMemo(() => {
    const list = healthQ.data?.agents ?? [];
    return {
      ok: list.filter((a) => a.overall === 'ok').length,
      warn: list.filter((a) => a.overall === 'warn').length,
      critical: list.filter((a) => a.overall === 'critical').length,
      locked: list.filter((a) => a.gateReady === false).length,
      issues: rows.filter(hasIssue).length,
    };
  }, [healthQ.data?.agents, rows]);

  const openMetric = (metric: string, title: string, extra?: Partial<ReportDrill>) => {
    const dur = durationFilterLabel(durationBucket);
    setDrill({
      metric,
      title: dur ? `${title} · ${dur}` : title,
      fromIso: range.from,
      toIso: range.to,
      agentId: selectedAgentId,
      ...extra,
      durationBucket: durationBucket && durationBucket !== 'all' ? durationBucket : undefined,
    });
  };

  const durationSelect = (
    <Select
      label={t('webSales.agentReports.r_callDuration')}
      data={CALL_DURATION_FILTER_OPTIONS}
      value={durationBucket || 'all'}
      onChange={(v) => setDurationBucket(v || 'all')}
      w={180}
      allowDeselect={false}
    />
  );

  if (isAgent) {
    return (
      <Stack gap="xl" w="100%">
        <div>
          <Text fw={700} size="lg">
            {t('webSales.agentReports.myActivity')}
          </Text>
          <Text c="dimmed" size="sm">
            {t('webSales.agentReports.myActivityIntro')}
          </Text>
        </div>
        <Group align="flex-end">{durationSelect}</Group>
        <AssignmentReport fromIso={range.from} toIso={range.to} agentId={userProfile?.id} refreshToken={refreshToken} />
        <ActivityInsights
          fromIso={range.from}
          toIso={range.to}
          agentId={userProfile?.id}
          agentName={userProfile?.name}
          durationBucket={durationBucket}
          refreshToken={refreshToken}
        />
      </Stack>
    );
  }

  const health = healthQ.data;
  return (
    <Stack gap="xl" w="100%">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Group gap="xs">
            <Badge color="primary" variant="light">
              {t('webSales.agentHealth.healthy')}: {healthCounts.ok}
            </Badge>
            <Badge color="caution" variant="light">
              {t('webSales.agentHealth.warnings')}: {healthCounts.warn}
            </Badge>
            <Badge color="danger" variant="light">
              {t('webSales.agentHealth.critical')}: {healthCounts.critical}
            </Badge>
            <Badge color="warning" variant="light">
              {t('webSales.agentHealth.appLocked')}: {healthCounts.locked}
            </Badge>
          </Group>
          {health ? (
            <Text size="xs" c="dimmed" mt={4}>
              {t('webSales.agentHealth.intro')}{' '}
              {health.allowedVersionCodes?.length
                ? health.allowedVersionCodes.join(', ')
                : t('webSales.agentHealth.minBuild', { n: health.minMobileBuildNumber })}
              {health.generatedAt
                ? ` · ${t('webSales.agentHealth.updatedAt', { time: new Date(health.generatedAt).toLocaleString() })}`
                : ''}
            </Text>
          ) : null}
        </div>
        <Group align="flex-end" wrap="wrap">
          <SegmentedControl
            value={issuesOnly ? 'issues' : 'all'}
            onChange={(v) => onIssuesOnlyChange(v === 'issues')}
            data={[
              { label: `${t('webSales.agentHealth.issuesOnly')} (${healthCounts.issues})`, value: 'issues' },
              { label: t('webSales.agentHealth.allAgents'), value: 'all' },
            ]}
            data-testid="issues-toggle"
          />
          {durationSelect}
        </Group>
      </Group>

      {summaryQ.error ? (
        <Paper p="md" withBorder radius="md" bg="danger.0" style={{ borderColor: 'var(--mantine-color-danger-3)' }}>
          <Text c="danger" fw={500}>
            {(summaryQ.error as Error).message || t('webSales.agentReports.summaryLoadFailed')}
          </Text>
        </Paper>
      ) : null}
      {healthQ.error ? (
        <Text c="danger" size="sm">
          {(healthQ.error as Error).message || t('webSales.agentHealth.loadFailed')}
        </Text>
      ) : null}

      <PeopleTable rows={rows} loading={summaryQ.isLoading || healthQ.isLoading} issuesOnly={issuesOnly} onOpen={onOpenAgent} />

      <AssignmentReport fromIso={range.from} toIso={range.to} agentId={selectedAgentId} refreshToken={refreshToken} />

      <ActivityInsights
        fromIso={range.from}
        toIso={range.to}
        agentId={selectedAgentId}
        agentName={rows.find((r) => r.agentId === selectedAgentId)?.name ?? ''}
        refreshToken={refreshToken}
        durationBucket={durationBucket}
        onAgentsLoaded={handleActivityAgents}
      />

      {summary && (
        <>
          <Text size="sm" fw={700} c="dimmed" tt="uppercase">{t('webSales.agentReports.r_escalationTasks')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
            <KpiCard
              label={t('webSales.agentReports.r_assigned')}
              value={summary.totals.escalationsAssignedCount ?? 0}
              hint={t('webSales.agentReports.r_escalationTasksCreatedInRange')}
              color="primary"
              icon={<IconListCheck size={20} />}
              onClick={() => openMetric('escalations_assigned', t('webSales.agentReports.r_escalationsAssigned'))}
            />
            <KpiCard
              label={t('webSales.agentReports.r_completed')}
              value={summary.totals.escalationsCompletedCount ?? 0}
              hint={t('webSales.agentReports.r_agentRepliedPersonalAckGuideResume')}
              color="success"
              icon={<IconChecklist size={20} />}
              onClick={() => openMetric('escalations_completed', t('webSales.agentReports.r_escalationsCompleted'))}
            />
            <KpiCard
              label={t('webSales.agentReports.r_pending')}
              value={summary.totals.escalationsPendingCount ?? 0}
              hint={t('webSales.agentReports.r_stillOpenRightNow')}
              color="danger"
              icon={<IconAlertTriangle size={20} />}
              onClick={() => openMetric('escalations_pending', t('webSales.agentReports.r_escalationsPending'))}
            />
          </SimpleGrid>

          <Text size="sm" fw={700} c="dimmed" tt="uppercase" mt="md">{t('webSales.agentReports.r_reminders')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <KpiCard
              label={t('webSales.agentReports.r_remindersSent')}
              value={summary.totals.remindersCount ?? 0}
              hint={t('webSales.agentReports.r_urgentStaleAgentWhatsappNags')}
              color="warning"
              icon={<IconBell size={20} />}
              onClick={() => openMetric('reminders', t('webSales.agentReports.r_remindersSent2'))}
            />
            <KpiCard
              label={t('webSales.agentReports.r_uniqueLeadsReminders')}
              value={summary.totals.reminderLeadsCount ?? 0}
              hint={t('webSales.agentReports.r_distinctLeadsThatGotAReminder')}
              color="warning"
              icon={<IconUsers size={20} />}
              onClick={() => openMetric('reminder_leads', t('webSales.agentReports.r_reminderLeads'))}
            />
          </SimpleGrid>

          <Text size="sm" fw={700} c="dimmed" tt="uppercase" mt="md">{t('webSales.agentReports.r_messages')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
            <KpiCard
              label={t('webSales.agentReports.r_received')}
              value={summary.totals.messagesReceivedCount ?? 0}
              hint={t('webSales.agentReports.r_customerInboundMessages')}
              color="info"
              icon={<IconArrowDownLeft size={20} />}
              onClick={() => openMetric('messages_received', t('webSales.agentReports.r_messagesReceived'))}
            />
            <KpiCard
              label={t('webSales.agentReports.r_sent')}
              value={summary.totals.messagesSentCount ?? 0}
              hint={t('webSales.agentReports.r_outboundAgentOrAi')}
              color="info"
              icon={<IconArrowUpRight size={20} />}
              onClick={() => openMetric('messages_sent', t('webSales.agentReports.r_messagesSent'))}
            />
            <KpiCard
              label={t('webSales.agentReports.r_uniqueLeads')}
              value={summary.totals.messageLeadsCount ?? 0}
              hint={t('webSales.agentReports.r_leadsWithAnyInOutMessage')}
              color="primary"
              icon={<IconMessage size={20} />}
              onClick={() => openMetric('message_leads', t('webSales.agentReports.r_messageLeads'))}
            />
          </SimpleGrid>

          <Button
            variant="subtle"
            color="neutral"
            size="xs"
            mt="md"
            rightSection={showAdvanced ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            {showAdvanced ? t('webSales.agentReports.hideAdvanced') : t('webSales.agentReports.showAdvanced')}
          </Button>

          <Collapse expanded={showAdvanced}>
            <Stack gap="md" mt="sm">
              <Text size="sm" fw={700} c="dimmed" tt="uppercase">{t('webSales.agentReports.r_customerActivity')}</Text>
              <SimpleGrid cols={{ base: 1, sm: 2, md: 4, lg: 5 }} spacing="md">
                <KpiCard
                  label={t('webSales.agentReports.r_customerTouches')}
                  value={summary.totals.customerTouchesCount}
                  hint={t('webSales.agentReports.r_messagesInboxRepliesPersonalAcks')}
                  color="primary"
                  icon={<IconMessage size={20} />}
                  onClick={() => openMetric('customer_touches', t('webSales.agentReports.r_customerTouches2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_leadsInteracted')}
                  value={summary.totals.leadsInteractedCount}
                  hint={t('webSales.agentReports.r_uniqueLeadsTouchedInRange')}
                  color="info"
                  icon={<IconUsers size={20} />}
                  onClick={() => openMetric('leads_interacted', t('webSales.agentReports.r_leadsInteracted2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_inboxReplies')}
                  value={summary.totals.repliedInInboxCount}
                  color="info"
                  icon={<IconMessage size={20} />}
                  onClick={() => openMetric('inbox_replies', t('webSales.agentReports.r_inboxReplies2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_personalReplies')}
                  value={summary.totals.personalReplyLoggedCount}
                  color="primary"
                  icon={<IconChecklist size={20} />}
                  onClick={() => openMetric('personal_replies', t('webSales.agentReports.r_personalReplies2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_leadUpdates')}
                  value={summary.totals.updatesCount}
                  color="warning"
                  icon={<IconRefresh size={20} />}
                  onClick={() => openMetric('lead_updates', t('webSales.agentReports.r_leadUpdates2'))}
                />
              </SimpleGrid>

              <Text size="sm" fw={700} c="dimmed" tt="uppercase" mt="md">{t('webSales.agentReports.r_taskPerformance')}</Text>
              <SimpleGrid cols={{ base: 1, sm: 2, md: 4, lg: 6 }} spacing="md">
                <KpiCard
                  label={t('webSales.agentReports.r_tasksAssigned')}
                  value={summary.totals.tasksAssignedCount}
                  hint={t('webSales.agentReports.r_createdInDateRange')}
                  color="primary"
                  icon={<IconListCheck size={20} />}
                  onClick={() => openMetric('tasks_assigned', t('webSales.agentReports.r_tasksAssigned2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_humanActions')}
                  value={summary.totals.tasksHumanCompletedCount ?? summary.totals.tasksCompletedCount}
                  hint={t('webSales.agentReports.r_personalAckInboxReplyGuideResume')}
                  color="success"
                  icon={<IconChecklist size={20} />}
                  onClick={() => openMetric('tasks_human', t('webSales.agentReports.r_humanTaskActions'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_queueClosed')}
                  value={summary.totals.tasksQueueClosedCount ?? 0}
                  hint={t('webSales.agentReports.r_allTasksMarkedDoneWhileAssignedToAgent')}
                  color="primary"
                  icon={<IconListCheck size={20} />}
                  onClick={() => openMetric('tasks_queue_closed', t('webSales.agentReports.r_queueClosedTasks'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_autoSystemClosed')}
                  value={summary.totals.tasksAutoClosedCount ?? 0}
                  hint={t('webSales.agentReports.r_aiResumedStaleChurnLeadWonLostNotHumanWork')}
                  color="neutral"
                  icon={<IconRefresh size={20} />}
                  onClick={() => openMetric('tasks_auto_closed', t('webSales.agentReports.r_autoSystemClosedTasks'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_openTasks')}
                  value={summary.totals.tasksOpenCount}
                  hint={t('webSales.agentReports.r_currentlyOpen')}
                  color="neutral"
                  icon={<IconClock size={20} />}
                  onClick={() => openMetric('tasks_open', t('webSales.agentReports.r_openTasks2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_overdueOpen')}
                  value={summary.totals.tasksOverdueOpenCount}
                  hint={t('webSales.agentReports.r_pastDueTimerStillOpen')}
                  color="danger"
                  icon={<IconAlertTriangle size={20} />}
                  onClick={() => openMetric('tasks_overdue', t('webSales.agentReports.r_overdueOpenTasks'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_completedLate')}
                  value={summary.totals.tasksCompletedLateCount}
                  hint={t('webSales.agentReports.r_finishedAfterDueTimer')}
                  color="highlight"
                  icon={<IconAlertTriangle size={20} />}
                  onClick={() => openMetric('tasks_completed_late', t('webSales.agentReports.r_completedLate2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_avgResponse')}
                  value={formatMinutes(summary.totals.avgTaskResponseMinutes)}
                  hint={t('webSales.agentReports.r_createdCompleted')}
                  color="primary"
                  icon={<IconClock size={20} />}
                  onClick={() => openMetric('avg_response', t('webSales.agentReports.r_avgResponseHumanTasks'))}
                />
              </SimpleGrid>

              <Text size="sm" fw={700} c="dimmed" tt="uppercase" mt="md">{t('webSales.agentReports.r_performanceRates')}</Text>
              <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="md">
                <KpiCard
                  label={t('webSales.agentReports.r_taskCompletionRate')}
                  value={formatPct(summary.totals.taskCompletionRate)}
                  hint={t('webSales.agentReports.r_humanActionsAssignedInRange')}
                  color="success"
                  icon={<IconListCheck size={20} />}
                  onClick={() => openMetric('task_completion_rate', t('webSales.agentReports.r_taskCompletionHumanActions'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_slaBreachRate')}
                  value={formatPct(summary.totals.slaBreachRate)}
                  hint={t('webSales.agentReports.r_completedLateHumanActions')}
                  color="danger"
                  icon={<IconAlertTriangle size={20} />}
                  onClick={() => openMetric('sla_breach_rate', t('webSales.agentReports.r_slaBreachesCompletedLate'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_firstResponse')}
                  value={formatMinutes(summary.totals.avgFirstResponseMinutes)}
                  hint={t('webSales.agentReports.r_escalationPauseFirstAction')}
                  color="info"
                  icon={<IconClock size={20} />}
                  onClick={() => openMetric('first_response', t('webSales.agentReports.r_firstResponseEscalationsCompleted'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_aiResumeRate')}
                  value={formatPct(summary.totals.aiResumeRate)}
                  hint={t('webSales.agentReports.r_resumeActionsInboxReplies')}
                  color="info"
                  icon={<IconRefresh size={20} />}
                  onClick={() => openMetric('ai_resume_rate', t('webSales.agentReports.r_aiResumeInboxReplies'))}
                />
              </SimpleGrid>

              <Text size="sm" fw={700} c="dimmed" tt="uppercase" mt="md">{t('webSales.agentReports.r_qualitySignals')}</Text>
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
                <KpiCard
                  label={t('webSales.agentReports.r_personalAckNoInbox')}
                  value={summary.totals.personalAckWithoutFollowUpCount}
                  hint={t('webSales.agentReports.r_acknowledgedPersonalReplyButNoCrmInboxReply')}
                  color="warning"
                  icon={<IconNote size={20} />}
                  onClick={() => openMetric('personal_ack_no_inbox', t('webSales.agentReports.r_personalAckWithoutInboxReply'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_staleTasksOpen')}
                  value={summary.totals.staleTasksOpenCount}
                  hint={t('webSales.agentReports.r_48hCustomerSilentStillOpen')}
                  color="highlight"
                  icon={<IconAlertTriangle size={20} />}
                  onClick={() => openMetric('stale_tasks', t('webSales.agentReports.r_staleTasksOpen2'))}
                />
                <KpiCard
                  label={t('webSales.agentReports.r_reassignments')}
                  value={summary.totals.reassignmentCount}
                  hint={t('webSales.agentReports.r_leadAssignmentChangesInRange')}
                  color="primary"
                  icon={<IconUsers size={20} />}
                  onClick={() => openMetric('reassignments', t('webSales.agentReports.r_reassignments'))}
                />
              </SimpleGrid>

              <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md" mt="md">
                <Card withBorder radius="md" p="md">
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="sm">{t('webSales.agentReports.r_channelSplit')}</Text>
                  <ChannelBars
                    touches={summary.totals.channelTouches}
                    onChannelClick={(channel) =>
                      openMetric(`channel_${channel}`, t('webSales.agentReports.channelTouches', { channel }))
                    }
                  />
                </Card>
                <Card withBorder radius="md" p="md">
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="sm">{t('webSales.agentReports.r_taskTypes')}</Text>
                  <Stack gap="xs">
                    {[
                      { key: 'escalation_follow_up', label: t('webSales.agentReports.escalation') },
                      { key: 'human_owned_follow_up', label: t('webSales.agentReports.humanOwned') },
                      { key: 'other', label: t('webSales.agentReports.other') },
                    ].map(({ key, label }) => {
                      const row =
                        summary.totals.tasksByType?.[
                          key as keyof typeof summary.totals.tasksByType
                        ] ?? { assigned: 0, completed: 0, open: 0 };
                      return (
                        <Group key={key} justify="space-between">
                          <Text size="sm">{label}</Text>
                          <Text size="xs" c="dimmed">
                            <Text
                              span
                              fw={600}
                              c="primary.6"
                              style={{ cursor: 'pointer' }}
                              onClick={() =>
                                openMetric(
                                  `task_type_${key === 'escalation_follow_up' ? 'escalation' : key === 'human_owned_follow_up' ? 'human_owned' : 'other'}_completed`,
                                  `${label} · ${t('webSales.agentReports.r_completed')}`,
                                )
                              }
                            >
                              {row.completed}
                            </Text>{' '}
                            {t('webSales.agentReports.doneWord')} ·{' '}
                            <Text
                              span
                              fw={600}
                              c="primary.6"
                              style={{ cursor: 'pointer' }}
                              onClick={() =>
                                openMetric(
                                  `task_type_${key === 'escalation_follow_up' ? 'escalation' : key === 'human_owned_follow_up' ? 'human_owned' : 'other'}_open`,
                                  `${label} · ${t('webSales.agentReports.openWord')}`,
                                )
                              }
                            >
                              {row.open}
                            </Text>{' '}
                            {t('webSales.agentReports.openWord')} ·{' '}
                            <Text
                              span
                              fw={600}
                              c="primary.6"
                              style={{ cursor: 'pointer' }}
                              onClick={() =>
                                openMetric(
                                  `task_type_${key === 'escalation_follow_up' ? 'escalation' : key === 'human_owned_follow_up' ? 'human_owned' : 'other'}_assigned`,
                                  `${label} · ${t('webSales.agentReports.r_assigned')}`,
                                )
                              }
                            >
                              {row.assigned}
                            </Text>{' '}
                            {t('webSales.agentReports.assignedWord')}
                          </Text>
                        </Group>
                      );
                    })}
                  </Stack>
                </Card>
                <Card withBorder radius="md" p="md">
                  <PeakHoursHeatmap
                    hours={summary.totals.peakHours}
                    activityByDay={summary.totals.activityByDay}
                    title={busyHoursTitle}
                    onHourClick={(hour) =>
                      openMetric('busy_hour', t('webSales.agentReports.busyHour').replace('{time}', `${hour.toString().padStart(2, '0')}:00 ${tzLabel}`), {
                        hour,
                      })
                    }
                    onDayClick={(day) =>
                      openMetric('busy_day', t('webSales.agentReports.activityOn', { day: formatIstDateKey(day, 'DD MMM YYYY') }), {
                        day,
                      })
                    }
                  />
                </Card>
              </SimpleGrid>
            </Stack>
          </Collapse>
        </>
      )}
      <ReportDetailsModal drill={drill} onClose={() => setDrill(null)} />
    </Stack>
  );
}
