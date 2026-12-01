'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Card,
  Group,
  Stack,
  Text,
  ThemeIcon,
  Loader,
  Center,
  Paper,
  Box,
  Tooltip,
  SegmentedControl,
} from '@mantine/core';
import {
  IconTarget,
  IconPhone,
  IconPhoneCall,
  IconRefresh,
  IconTag,
  IconTags,
  IconNote,
  IconMessage,
  IconUsers,
  IconChartBar,
  IconChecklist,
} from '@tabler/icons-react';
import AgentReportsService, {
  ActivityHeatmapBucket,
  ActivityTargetSlice,
  AgentActivityAgent,
  AgentActivityResponse,
  HeatmapGranularity,
} from '@/services/agent-reports.service';
import { isAbortError } from '@/utils/api';
import dayjs from 'dayjs';
import { reportingTimeZone, timeZoneShortLabel } from '@/utils/reporting-timezone';
import { ReportDetailsModal, type ReportDrill } from './ReportDetailsModal';
import { durationFilterLabel } from '@/services/calls.service';
import { CallGapReports } from './CallGapReports';
import { usePermissions } from '@/hooks/usePermissions';
import { useT, type AppKey, type AppT } from '@/i18n/app';

const SYSTEM_AGENT_ID = '__system__';

type GranularityMode = 'auto' | HeatmapGranularity;

type HeatmapRowKey =
  | 'callsCount'
  | 'crmCallsCount'
  | 'crmIncomingCallsCount'
  | 'crmOutgoingCallsCount'
  | 'nonCrmCallsCount'
  | 'nonCrmIncomingCallsCount'
  | 'nonCrmOutgoingCallsCount'
  | 'uniqueCallLeadsCount'
  | 'tasksCompletedCount'
  | 'uniqueTaskLeadsCount'
  | 'stageChangesCount'
  | 'leadTypeChangesCount'
  | 'tagChangesCount'
  | 'uniqueTagLeadsCount'
  | 'notesAddedCount'
  | 'uniqueNoteLeadsCount'
  | 'messagesCount'
  | 'uniqueMessageLeadsCount'
  | 'callTarget'
  | 'taskTarget';

const HEATMAP_METRIC: Record<HeatmapRowKey, string> = {
  callTarget: 'call_target',
  callsCount: 'calls',
  crmCallsCount: 'crm_calls',
  crmIncomingCallsCount: 'crm_incoming_calls',
  crmOutgoingCallsCount: 'crm_outgoing_calls',
  nonCrmCallsCount: 'non_crm_calls',
  nonCrmIncomingCallsCount: 'non_crm_incoming_calls',
  nonCrmOutgoingCallsCount: 'non_crm_outgoing_calls',
  uniqueCallLeadsCount: 'unique_call_leads',
  taskTarget: 'task_target',
  tasksCompletedCount: 'tasks',
  uniqueTaskLeadsCount: 'unique_task_leads',
  stageChangesCount: 'stage_changes',
  leadTypeChangesCount: 'lead_type_changes',
  tagChangesCount: 'tag_changes',
  uniqueTagLeadsCount: 'unique_tag_leads',
  notesAddedCount: 'notes',
  uniqueNoteLeadsCount: 'unique_note_leads',
  messagesCount: 'messages',
  uniqueMessageLeadsCount: 'unique_message_leads',
};

const HEATMAP_ROWS: { key: HeatmapRowKey; label: AppKey }[] = [
  { key: 'callTarget', label: 'webSales.agentReports.hm_callTarget' },
  { key: 'callsCount', label: 'webSales.agentReports.hm_callsCount' },
  { key: 'crmCallsCount', label: 'webSales.agentReports.hm_crmCallsCount' },
  { key: 'crmIncomingCallsCount', label: 'webSales.agentReports.hm_crmIncomingCallsCount' },
  { key: 'crmOutgoingCallsCount', label: 'webSales.agentReports.hm_crmOutgoingCallsCount' },
  { key: 'nonCrmCallsCount', label: 'webSales.agentReports.hm_nonCrmCallsCount' },
  { key: 'nonCrmIncomingCallsCount', label: 'webSales.agentReports.hm_nonCrmIncomingCallsCount' },
  { key: 'nonCrmOutgoingCallsCount', label: 'webSales.agentReports.hm_nonCrmOutgoingCallsCount' },
  { key: 'uniqueCallLeadsCount', label: 'webSales.agentReports.hm_uniqueCallLeadsCount' },
  { key: 'taskTarget', label: 'webSales.agentReports.hm_taskTarget' },
  { key: 'tasksCompletedCount', label: 'webSales.agentReports.hm_tasksCompletedCount' },
  { key: 'uniqueTaskLeadsCount', label: 'webSales.agentReports.hm_uniqueTaskLeadsCount' },
  { key: 'stageChangesCount', label: 'webSales.agentReports.hm_stageChangesCount' },
  { key: 'leadTypeChangesCount', label: 'webSales.agentReports.hm_leadTypeChangesCount' },
  { key: 'tagChangesCount', label: 'webSales.agentReports.hm_tagChangesCount' },
  { key: 'uniqueTagLeadsCount', label: 'webSales.agentReports.hm_uniqueTagLeadsCount' },
  { key: 'notesAddedCount', label: 'webSales.agentReports.hm_notesAddedCount' },
  { key: 'uniqueNoteLeadsCount', label: 'webSales.agentReports.hm_uniqueNoteLeadsCount' },
  { key: 'messagesCount', label: 'webSales.agentReports.hm_messagesCount' },
  { key: 'uniqueMessageLeadsCount', label: 'webSales.agentReports.hm_uniqueMessageLeadsCount' },
];

const CALL_GAP_LABELS: Record<string, AppKey> = {
  attached: 'webSales.agentReports.gap_attached',
  number_not_detected: 'webSales.agentReports.gap_number_not_detected',
  number_not_in_crm: 'webSales.agentReports.gap_number_not_in_crm',
  lead_closed: 'webSales.agentReports.gap_lead_closed',
  phone_mismatch: 'webSales.agentReports.gap_phone_mismatch',
  duplicate_file: 'webSales.agentReports.gap_duplicate_file',
  no_file_in_folder: 'webSales.agentReports.gap_no_file_in_folder',
  outside_watched_folder: 'webSales.agentReports.gap_outside_watched_folder',
};

/** Whether agents' phones actually produced a recording for their calls. */
function RecordingOnPhone({
  found,
  notFound,
  fromGroup,
  agents,
}: {
  found: number;
  notFound: number;
  fromGroup: number;
  agents: AgentActivityAgent[];
}) {
  const { t } = useT();
  if (found + notFound === 0) return null;
  const missing = agents
    .filter((a) => (a.recordingNotFoundCount ?? 0) > 0)
    .sort(
      (a, b) => (b.recordingNotFoundCount ?? 0) - (a.recordingNotFoundCount ?? 0),
    );
  return (
    <Box mb="sm">
      <Group gap="lg">
        <Text size="sm">
          {t('webSales.agentReports.recOnPhone')} <b>{found}</b>
        </Text>
        <Text size="sm" c={notFound > 0 ? 'danger' : undefined}>
          {t('webSales.agentReports.noRecOnPhone')} <b>{notFound}</b>
        </Text>
        {fromGroup > 0 ? (
          <Text size="sm">
            {t('webSales.agentReports.filledFromGroup')} <b>{fromGroup}</b>
          </Text>
        ) : null}
      </Group>
      {notFound > 0 ? (
        <Text size="xs" c="dimmed" mt={2}>
          {t('webSales.agentReports.neverSent')}
          {fromGroup > 0 ? ` ${t('webSales.agentReports.postedInGroup', { n: fromGroup })}` : ''}
        </Text>
      ) : null}
      {missing.length > 0 ? (
        <Stack gap={2} mt={6}>
          {missing.map((a) => (
            <Group key={a.agentId} justify="space-between">
              <Text size="sm">{a.agentName}</Text>
              <Text size="sm" fw={600} c="danger">
                {t('webSales.agentReports.nOfMissing', {
                  n: a.recordingNotFoundCount ?? 0,
                  total: (a.recordingNotFoundCount ?? 0) + (a.recordingFoundCount ?? 0),
                })}
                {(a.recordingFromGroupCount ?? 0) > 0
                  ? ` (${t('webSales.agentReports.nFromGroup', { n: a.recordingFromGroupCount ?? 0 })})`
                  : ''}
              </Text>
            </Group>
          ))}
        </Stack>
      ) : null}
    </Box>
  );
}

function KpiCard({
  label,
  value,
  hint,
  color,
  icon,
  onClick,
}: {
  label: string;
  value: string | number;
  hint?: string;
  color: string;
  icon: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <Card
      shadow="xs"
      radius="md"
      withBorder
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : undefined }}
    >
      <Group wrap="nowrap" justify="space-between" align="flex-start">
        <div>
          <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
            {label}
          </Text>
          <Text
            size="xl"
            fw={800}
            mt={3}
            c={onClick ? 'primary.6' : undefined}
            td={onClick ? 'underline' : undefined}
            style={{ textUnderlineOffset: 3 }}
          >
            {typeof value === 'number' ? value.toLocaleString() : value}
          </Text>
          {hint && (
            <Text size="10px" c="dimmed" mt={2}>
              {hint}
            </Text>
          )}
        </div>
        <ThemeIcon size="lg" radius="md" variant="light" color={color}>
          {icon}
        </ThemeIcon>
      </Group>
    </Card>
  );
}

function vsTargetHint(t: AppT, slice?: ActivityTargetSlice): string {
  if (!slice) return t('webSales.agentReports.noTarget');
  if (slice.committed > 0) return t('webSales.agentReports.commitN', { n: slice.committed.toLocaleString() });
  return t('webSales.agentReports.noTarget');
}

function vsTargetValue(slice?: ActivityTargetSlice, fallback = 0): string {
  const actual = slice?.actual ?? fallback;
  const target = slice?.target ?? 0;
  if (target > 0) {
    return `${actual.toLocaleString()} / ${target.toLocaleString()}`;
  }
  return actual.toLocaleString();
}

function formatBucketLabel(key: string, granularity: HeatmapGranularity): string {
  if (granularity === 'hourly') {
    const [day, time] = key.split('T');
    const hour = parseInt(time || '0', 10);
    const h12 = hour % 12 || 12;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    return `${dayjs.tz(`${day}T12:00:00`, reportingTimeZone()).format('DD MMM')} ${h12} ${ampm}`;
  }
  if (granularity === 'daily') {
    return dayjs.tz(`${key}T12:00:00`, reportingTimeZone()).format('DD MMM');
  }
  if (granularity === 'weekly') {
    const start = dayjs.tz(`${key}T12:00:00`, reportingTimeZone());
    return `${start.format('DD MMM')} – ${start.add(6, 'day').format('DD MMM')}`;
  }
  return dayjs.tz(`${key}-01T12:00:00`, reportingTimeZone()).format('MMM YYYY');
}

function cellStyle(count: number, max: number, isTarget = false): {
  background: string;
  color: string;
} {
  if (count <= 0) {
    return {
      background: 'var(--color-bg-subtle)',
      color: 'var(--mantine-color-neutral-5)',
    };
  }
  const ratio = max > 0 ? count / max : 0;
  const strong = isTarget
    ? ['var(--mantine-color-primary-8)', 'var(--mantine-color-primary-7)', 'var(--mantine-color-primary-6)', 'var(--mantine-color-primary-5)']
    : ['var(--mantine-color-primary-6)', 'var(--mantine-color-primary-5)', 'var(--mantine-color-primary-4)', 'var(--mantine-color-primary-3)'];
  const background =
    ratio > 0.75 ? strong[0] : ratio > 0.45 ? strong[1] : ratio > 0.2 ? strong[2] : strong[3];
  return { background, color: 'var(--mantine-color-white)' };
}

function ActivityHeatmap({
  buckets,
  granularity,
  onCellClick,
}: {
  buckets: ActivityHeatmapBucket[];
  granularity: HeatmapGranularity;
  onCellClick?: (rowKey: HeatmapRowKey, bucketKey: string, label: string) => void;
}) {
  const { t } = useT();
  const rowMax = useMemo(() => {
    const max: Record<string, number> = {};
    for (const row of HEATMAP_ROWS) {
      max[row.key] = Math.max(1, ...buckets.map((b) => b[row.key] || 0));
    }
    return max;
  }, [buckets]);

  if (buckets.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t('webSales.agentReports.noActivityPlot')}
      </Text>
    );
  }

  return (
    <Box style={{ overflowX: 'auto', paddingBottom: 8 }}>
      <Box
        style={{
          display: 'grid',
          gridTemplateColumns: `168px repeat(${buckets.length}, minmax(36px, 1fr))`,
          columnGap: 4,
          rowGap: 6,
          minWidth: 168 + buckets.length * 40,
        }}
      >
        <Box />
        {buckets.map((b) => (
          <Text
            key={`h-${b.key}`}
            size="8px"
            c="dimmed"
            ta="center"
            style={{ lineHeight: 1.2 }}
          >
            {formatBucketLabel(b.key, granularity)}
          </Text>
        ))}

        {HEATMAP_ROWS.map((row) => (
          <React.Fragment key={row.key}>
            <Text size="xs" fw={600} style={{ alignSelf: 'center' }}>
              {t(row.label)}
            </Text>
            {buckets.map((b) => {
              const count = Number(b[row.key] || 0);
              const isTarget =
                row.key === 'callTarget' || row.key === 'taskTarget';
              const style = cellStyle(count, rowMax[row.key], isTarget);
              return (
                <Tooltip
                  key={`${row.key}-${b.key}`}
                  label={`${t(row.label)} · ${formatBucketLabel(b.key, granularity)} · ${count}`}
                >
                  <Box
                    onClick={() =>
                      onCellClick?.(row.key, b.key, t(row.label))
                    }
                    style={{
                      height: 28,
                      borderRadius: 4,
                      background: style.background,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: style.color,
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: onCellClick ? 'pointer' : undefined,
                    }}
                  >
                    {count}
                  </Box>
                </Tooltip>
              );
            })}
          </React.Fragment>
        ))}
      </Box>
    </Box>
  );
}

export default function ActivityInsights({
  fromIso,
  toIso,
  agentId,
  agentName,
  refreshToken = 0,
  durationBucket = 'all',
  onAgentsLoaded,
}: {
  fromIso: string | null;
  toIso: string | null;
  agentId?: string | null;
  agentName?: string;
  refreshToken?: number;
  durationBucket?: string | null;
  onAgentsLoaded?: (agents: AgentActivityAgent[], orgWide: boolean) => void;
}) {
  const { t } = useT();
  const { isAgent } = usePermissions();
  const [granularityMode, setGranularityMode] = useState<GranularityMode>('auto');
  const [data, setData] = useState<AgentActivityResponse | null>(null);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drill, setDrill] = useState<ReportDrill | null>(null);

  const scopedAgentId =
    agentId && agentId !== SYSTEM_AGENT_ID ? agentId : undefined;
  const durationKey =
    durationBucket && durationBucket !== 'all' ? durationBucket : '';
  const scopeKey = `${fromIso ?? ''}|${toIso ?? ''}|${scopedAgentId ?? ''}|${durationKey}`;
  const onAgentsLoadedRef = useRef(onAgentsLoaded);
  useEffect(() => {
    onAgentsLoadedRef.current = onAgentsLoaded;
  }, [onAgentsLoaded]);

  const rangeDays =
    fromIso && toIso
      ? Math.max(0, (new Date(toIso).getTime() - new Date(fromIso).getTime()) / (24 * 60 * 60 * 1000))
      : 0;
  const hourlyAllowed = rangeDays <= 2;
  const effectiveGranularity: GranularityMode =
    granularityMode === 'hourly' && !hourlyAllowed ? 'auto' : granularityMode;

  useEffect(() => {
    if (!fromIso || !toIso) return;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    AgentReportsService.getActivity(fromIso, toIso, {
      agentId: scopedAgentId,
      granularity: effectiveGranularity,
      durationBucket,
      signal: ac.signal,
    })
      .then((result) => {
        if (ac.signal.aborted) return;
        setData(result);
        setLoadedScope(scopeKey);
        onAgentsLoadedRef.current?.(result.agents, !scopedAgentId);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted || isAbortError(err)) return;
        console.error('Failed to fetch agent activity', err);
        setError((err as Error)?.message || t('webSales.agentReports.activityLoadFailed'));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [fromIso, toIso, scopedAgentId, scopeKey, effectiveGranularity, refreshToken, durationBucket, t]);

  const totals = loadedScope === scopeKey ? data?.totals : undefined;
  const targets = totals?.targets;
  const rangeLabel =
    targets?.periodStart && targets?.periodEnd && targets.periodStart !== targets.periodEnd
      ? `${dayjs.tz(`${targets.periodStart.slice(0, 10)}T12:00:00`, reportingTimeZone()).format('DD MMM')} – ${dayjs.tz(`${targets.periodEnd.slice(0, 10)}T12:00:00`, reportingTimeZone()).format('DD MMM')}`
      : targets?.periodStart
        ? dayjs.tz(`${targets.periodStart.slice(0, 10)}T12:00:00`, reportingTimeZone()).format('DD MMM YYYY')
        : '';

  const openMetric = (metric: string, title: string, extra?: Partial<ReportDrill>) => {
    if (!fromIso || !toIso) return;
    const dur = durationFilterLabel(durationBucket);
    setDrill({
      metric,
      title: dur ? `${title} · ${dur}` : title,
      fromIso,
      toIso,
      agentId: scopedAgentId,
      ...extra,
      durationBucket: durationKey || undefined,
    });
  };

  return (
    <Stack gap="md">
      <div>
        <Text size="sm" fw={700} c="dimmed" tt="uppercase">
          {t('webSales.agentReports.agentActivity')}
        </Text>
        <Text size="xs" c="dimmed">
          {scopedAgentId && agentName
            ? t('webSales.agentReports.showingAgent', { name: agentName })
            : t('webSales.agentReports.activityIntro', { tz: timeZoneShortLabel(reportingTimeZone()) })}
          {durationFilterLabel(durationBucket)
            ? ` ${t('webSales.agentReports.callNumbersUse', { filter: durationFilterLabel(durationBucket) })}`
            : ''}
        </Text>
      </div>

      {error && (
        <Paper p="md" withBorder radius="md" bg="danger.0">
          <Text c="danger" fw={500}>
            {error}
          </Text>
        </Paper>
      )}

      {loading && !totals && (
        <Center py="md">
          <Loader size="sm" />
        </Center>
      )}

      {totals && (
        <>
          <Box
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
              gap: 16,
            }}
          >
            <KpiCard
              label={t('webSales.agentReports.kCallsVsTarget')}
              value={vsTargetValue(targets?.calls, totals.callsCount)}
              hint={
                rangeLabel
                  ? `${rangeLabel} · ${vsTargetHint(t, targets?.calls)} · ${t('webSales.agentReports.clickCalls')}`
                  : `${vsTargetHint(t, targets?.calls)} · ${t('webSales.agentReports.clickCalls')}`
              }
              color="primary"
              icon={<IconTarget size={20} />}
              onClick={() => openMetric('calls', t('webSales.agentReports.kCallsVsTarget'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kTasksVsTarget')}
              value={vsTargetValue(targets?.tasksCompleted)}
              hint={
                rangeLabel
                  ? `${rangeLabel} · ${vsTargetHint(t, targets?.tasksCompleted)} · ${t('webSales.agentReports.clickTasks')}`
                  : `${vsTargetHint(t, targets?.tasksCompleted)} · ${t('webSales.agentReports.clickTasks')}`
              }
              color="primary"
              icon={<IconTarget size={20} />}
              onClick={() => openMetric('tasks', t('webSales.agentReports.kTasksVsTarget'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kLeadsVsTarget')}
              value={vsTargetValue(targets?.leadsContacted, totals.uniqueCallLeadsCount)}
              hint={`${vsTargetHint(t, targets?.leadsContacted)} · ${t('webSales.agentReports.clickLeads')}`}
              color="primary"
              icon={<IconPhoneCall size={20} />}
              onClick={() => openMetric('unique_call_leads', t('webSales.agentReports.kLeadsContacted'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kMsgsVsTarget')}
              value={vsTargetValue(targets?.messagesSent)}
              hint={`${vsTargetHint(t, targets?.messagesSent)} · ${t('webSales.agentReports.clickMessages')}`}
              color="primary"
              icon={<IconMessage size={20} />}
              onClick={() => openMetric('messages', t('webSales.agentReports.kMsgsVsTarget'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_callsCount')}
              value={totals.callsCount}
              hint={t('webSales.agentReports.kCallsHint')}
              color="info"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('calls', t('webSales.agentReports.hm_callsCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kDialed')}
              value={totals.callsDialedCount ?? 0}
              hint={
                (totals.callsDialedCount ?? 0) > 0
                  ? t('webSales.agentReports.kDialedHint')
                  : t('webSales.agentReports.kDialedNone')
              }
              color="primary"
              icon={<IconPhone size={20} />}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_crmCallsCount')}
              value={totals.crmCallsCount ?? 0}
              hint={t('webSales.agentReports.inOut', { in: totals.crmIncomingCallsCount ?? 0, out: totals.crmOutgoingCallsCount ?? 0 })}
              color="info"
              icon={<IconPhoneCall size={20} />}
              onClick={() => openMetric('crm_calls', t('webSales.agentReports.hm_crmCallsCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_nonCrmCallsCount')}
              value={totals.nonCrmCallsCount ?? 0}
              hint={t('webSales.agentReports.inOut', { in: totals.nonCrmIncomingCallsCount ?? 0, out: totals.nonCrmOutgoingCallsCount ?? 0 })}
              color="neutral"
              icon={<IconPhoneCall size={20} />}
              onClick={() => openMetric('non_crm_calls', t('webSales.agentReports.hm_nonCrmCallsCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kUniqueLeadCalls')}
              value={totals.uniqueCallLeadsCount}
              hint={t('webSales.agentReports.kUniqueLeadCallsHint')}
              color="info"
              icon={<IconPhoneCall size={20} />}
              onClick={() => openMetric('unique_call_leads', t('webSales.agentReports.kUniqueLeadCalls'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_tasksCompletedCount')}
              value={totals.tasksCompletedCount}
              hint={t('webSales.agentReports.kTasksDoneHint')}
              color="primary"
              icon={<IconChecklist size={20} />}
              onClick={() => openMetric('tasks', t('webSales.agentReports.hm_tasksCompletedCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_uniqueTaskLeadsCount')}
              value={totals.uniqueTaskLeadsCount}
              hint={t('webSales.agentReports.kUniqueTaskHint')}
              color="primary"
              icon={<IconUsers size={20} />}
              onClick={() => openMetric('unique_task_leads', t('webSales.agentReports.hm_uniqueTaskLeadsCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kStageChanges')}
              value={totals.stageChangesCount}
              hint={t('webSales.agentReports.nUniqueLeads', { n: totals.uniqueStageChangeLeadsCount })}
              color="warning"
              icon={<IconRefresh size={20} />}
              onClick={() => openMetric('stage_changes', t('webSales.agentReports.kStageChanges'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_leadTypeChangesCount')}
              value={totals.leadTypeChangesCount}
              hint={`${t('webSales.agentReports.nUniqueLeads', { n: totals.uniqueLeadTypeChangeLeadsCount })} · ${t('webSales.agentReports.kSegmentHint')}`}
              color="caution"
              icon={<IconTag size={20} />}
              onClick={() => openMetric('lead_type_changes', t('webSales.agentReports.hm_leadTypeChangesCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_tagChangesCount')}
              value={totals.tagChangesCount}
              hint={`${t('webSales.agentReports.nUniqueLeads', { n: totals.uniqueTagLeadsCount })} · ${t('webSales.agentReports.kTagHint')}`}
              color="highlight"
              icon={<IconTags size={20} />}
              onClick={() => openMetric('tag_changes', t('webSales.agentReports.hm_tagChangesCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.kNotesAdded')}
              value={totals.notesAddedCount}
              hint={t('webSales.agentReports.kNotesHint')}
              color="primary"
              icon={<IconNote size={20} />}
              onClick={() => openMetric('notes', t('webSales.agentReports.kNotesAdded'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_uniqueNoteLeadsCount')}
              value={totals.uniqueNoteLeadsCount}
              hint={t('webSales.agentReports.kUniqueNoteHint')}
              color="primary"
              icon={<IconUsers size={20} />}
              onClick={() => openMetric('unique_note_leads', t('webSales.agentReports.hm_uniqueNoteLeadsCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_messagesCount')}
              value={totals.messagesCount}
              hint={t('webSales.agentReports.kMessagesHint')}
              color="primary"
              icon={<IconMessage size={20} />}
              onClick={() => openMetric('messages', t('webSales.agentReports.hm_messagesCount'))}
            />
            <KpiCard
              label={t('webSales.agentReports.hm_uniqueMessageLeadsCount')}
              value={totals.uniqueMessageLeadsCount}
              hint={t('webSales.agentReports.kUniqueMsgHint')}
              color="primary"
              icon={<IconUsers size={20} />}
              onClick={() => openMetric('unique_message_leads', t('webSales.agentReports.hm_uniqueMessageLeadsCount'))}
            />
          </Box>

          <Card withBorder radius="md" p="md">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
              {t('webSales.agentReports.callLogGap')}
            </Text>
            <Text size="sm" c="dimmed" mb="sm">
              {t('webSales.agentReports.callLogGapHint')}
              {(totals?.agentConfirmedCount ?? 0) > 0
                ? ` ${t('webSales.agentReports.nConfirmedByAgent', { n: totals?.agentConfirmedCount ?? 0 })}`
                : ''}
            </Text>
            <Group gap="lg" mb="sm">
              <Text size="sm">
                {t('webSales.agentReports.dialed')} <b>{totals?.callsDialedCount ?? 0}</b>
              </Text>
              <Text size="sm">
                {t('webSales.agentReports.crmAttached')} <b>{totals?.crmCallsCount ?? 0}</b>
              </Text>
              <Text size="sm">
                {t('webSales.agentReports.gap')}{' '}
                <b>
                  {Math.max(
                    0,
                    (totals?.callsDialedCount ?? 0) - (totals?.crmCallsCount ?? 0),
                  )}
                </b>
              </Text>
            </Group>
            <RecordingOnPhone
              found={totals?.recordingFoundCount ?? 0}
              notFound={totals?.recordingNotFoundCount ?? 0}
              fromGroup={totals?.recordingFromGroupCount ?? 0}
              agents={
                scopedAgentId || loadedScope !== scopeKey ? [] : data?.agents ?? []
              }
            />
            {Object.keys(totals?.callGap ?? {}).length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webSales.agentReports.noCallLogRows')}
              </Text>
            ) : (
              <Stack gap={4}>
                {Object.entries(totals?.callGap ?? {})
                  .sort((a, b) => b[1] - a[1])
                  .map(([code, n]) => (
                    <Group key={code} justify="space-between">
                      <Text size="sm">{CALL_GAP_LABELS[code] ? t(CALL_GAP_LABELS[code]) : code}</Text>
                      <Text size="sm" fw={600}>
                        {n}
                      </Text>
                    </Group>
                  ))}
              </Stack>
            )}
          </Card>

          <CallGapReports canResolve={!isAgent} />

          <Card withBorder radius="md" p="md">
            <Group justify="space-between" mb="sm" wrap="wrap" align="flex-start">
              <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 220 }}>
                <ThemeIcon size="md" radius="md" variant="light" color="primary">
                  <IconChartBar size={16} />
                </ThemeIcon>
                <div>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                    {t('webSales.agentReports.activityHeatmap')}
                    {data?.granularity ? ` · ${t(`webSales.agentReports.gr_${data.granularity}` as AppKey)}` : ''}
                  </Text>
                  <Text size="10px" c="dimmed">
                    {t('webSales.agentReports.heatmapHint')}
                  </Text>
                </div>
              </Group>
              <Group gap="xs" wrap="nowrap">
                {loading && <Loader size="xs" />}
                <SegmentedControl
                  size="xs"
                  value={effectiveGranularity}
                  onChange={(v) => setGranularityMode((v as GranularityMode) || 'auto')}
                  data={[
                    { label: t('webSales.agentReports.gr_auto'), value: 'auto' },
                    {
                      label: t('webSales.agentReports.gr_hourly'),
                      value: 'hourly',
                      disabled: !hourlyAllowed,
                    },
                    { label: t('webSales.agentReports.gr_daily'), value: 'daily' },
                    { label: t('webSales.agentReports.gr_weekly'), value: 'weekly' },
                    { label: t('webSales.agentReports.gr_monthly'), value: 'monthly' },
                  ]}
                />
              </Group>
            </Group>
            <ActivityHeatmap
              buckets={data?.heatmap ?? []}
              granularity={data?.granularity ?? 'daily'}
              onCellClick={(rowKey, bucketKey, label) =>
                openMetric(HEATMAP_METRIC[rowKey], `${label} · ${formatBucketLabel(bucketKey, data?.granularity ?? 'daily')}`, {
                  bucket: bucketKey,
                  granularity: data?.granularity,
                })
              }
            />
          </Card>
        </>
      )}

      <ReportDetailsModal drill={drill} onClose={() => setDrill(null)} />
    </Stack>
  );
}
