'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Text,
  Card,
  Group,
  Stack,
  Badge,
  ActionIcon,
  SimpleGrid,
  Loader,
  Center,
  Select,
  TextInput,
  Paper,
  Box,
  Tooltip,
  Anchor,
  ThemeIcon,
  Table,
  Collapse,
  Button,
  Accordion,
} from '@mantine/core';
import {
  IconRefresh,
  IconPhone,
  IconMicrophone,
  IconUsers,
  IconExternalLink,
  IconChevronDown,
  IconChevronUp,
  IconPlayerPlay,
  IconClock,
  IconChartBar,
  IconUserCheck,
  IconTool,
  IconDownload,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import CallsService, {
  CallsSummary,
  CallLogItem,
  CallsAgentMetric,
  CALL_DURATION_FILTER_OPTIONS,
  durationFilterLabel,
  formatCallDuration,
  formatHourLabel12,
  formatHourTooltip12,
  formatCallLocalDateTime,
  resolveCallDisplayDate,
} from '@/services/calls.service';
import { CallRecordingPlayer } from '@/components/calls/CallRecordingPlayer';
import type { CallRecordingRow, CallRecordingsAgentRow } from '@/services/call-report.service';
import { LiveAgentSync } from '@/components/calls/LiveAgentSync';
import { ReportDetailsModal, type ReportDrill } from './ReportDetailsModal';
import {
  RecordingItem,
  RecordingTotals,
  SourceBadge,
  extraRecordingsByAgent,
  matchesSource,
  recordingSourceOfCall,
  rowSource,
  useCallRecordings,
  type SourceFilter,
} from './CallRecordingsMerge';
import { rangeIso, type TeamFilterState } from './teamRange';
import dayjs from 'dayjs';
import '@mantine/dates/styles.css';
import { notifications } from '@mantine/notifications';
import { downloadCallsReportPdf } from '@/utils/calls-report-pdf';
import { CreateLeadFromCallButton } from '@/components/calls/CreateLeadFromCallButton';
import { reportingTimeZone } from '@/utils/reporting-timezone';
import { useT, type AppKey } from '@/i18n/app';

const EMPTY_PEAK_HOURS = Array(24).fill(0);

function istDayFromKey(day: string) {
  const z = dayjs.tz(`${day}T12:00:00`, reportingTimeZone());
  return new Date(z.year(), z.month(), z.date(), 0, 0, 0, 0);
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

function ClickableCount({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Box
      component="span"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{ cursor: 'pointer', display: 'inline-block' }}
    >
      {children}
    </Box>
  );
}

function CallActivityHeatmap({
  hours,
  totalCalls,
  onHourClick,
}: {
  hours?: number[];
  totalCalls?: number;
  onHourClick?: (hour: number, count: number) => void;
}) {
  const { t } = useT();
  const safeHours = hours?.length === 24 ? hours : EMPTY_PEAK_HOURS;
  const max = Math.max(...safeHours, 1);
  const hasData = safeHours.some((c) => c > 0);

  return (
    <Stack gap="sm">
      <div>
        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
          {t('webSales.calls.heatmapTitle')}
        </Text>
        <Text size="10px" c="dimmed">
          {t('webSales.calls.heatmapHint')}
        </Text>
      </div>
      {!hasData ? (
        <Text size="sm" c="dimmed">
          {(totalCalls ?? 0) > 0
            ? t('webSales.calls.hourlyUnavailable')
            : t('webSales.calls.noCallsRange')}
        </Text>
      ) : (
        <Box style={{ overflowX: 'auto', paddingBottom: 4 }}>
          <Box
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(24, minmax(28px, 1fr))',
              columnGap: 4,
              alignItems: 'end',
              minWidth: 24 * 28 + 23 * 4,
            }}
          >
            {safeHours.map((count, hour) => (
              <Tooltip
                key={hour}
                label={`${formatHourTooltip12(hour)} — ${t('webSales.calls.nCalls', { n: count })}`}
              >
                <Box
                  onClick={
                    count > 0 && onHourClick
                      ? () => onHourClick(hour, count)
                      : undefined
                  }
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    gap: 4,
                    minHeight: 88,
                    cursor: count > 0 && onHourClick ? 'pointer' : undefined,
                  }}
                >
                  <Text
                    size="8px"
                    fw={700}
                    c={count > 0 ? 'primary.6' : 'dimmed'}
                    td={count > 0 && onHourClick ? 'underline' : undefined}
                    style={{ lineHeight: 1, height: 10, textUnderlineOffset: 2 }}
                  >
                    {count > 0 ? count : ''}
                  </Text>
                  <Box
                    style={{
                      width: '70%',
                      maxWidth: 18,
                      minWidth: 10,
                      height: Math.max(count > 0 ? 8 : 3, (count / max) * 52),
                      backgroundColor:
                        count > 0
                          ? `color-mix(in srgb, var(--color-action-primary) ${Math.round((0.3 + (count / max) * 0.7) * 100)}%, transparent)`
                          : 'var(--color-border-default)',
                      borderRadius: 3,
                    }}
                  />
                  <Text
                    size="9px"
                    fw={hour % 3 === 0 ? 700 : 500}
                    c={hour % 3 === 0 ? 'dimmed' : 'ink.3'}
                    style={{
                      lineHeight: 1,
                      height: 12,
                      textAlign: 'center',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {hour % 3 === 0 ? formatHourLabel12(hour) : ''}
                  </Text>
                </Box>
              </Tooltip>
            ))}
          </Box>
        </Box>
      )}
    </Stack>
  );
}

function directionKind(direction?: string | null) {
  const d = (direction || '').toLowerCase();
  if (d === 'incoming' || d === 'outgoing' || d === 'missed' || d === 'declined') return d;
  return direction ? direction.toUpperCase() : null;
}

const DIRECTION_LABEL: Record<string, AppKey> = {
  incoming: 'webSales.calls.dirIn',
  outgoing: 'webSales.calls.dirOut',
  missed: 'webSales.calls.dirMissed',
  declined: 'webSales.calls.dirDeclined',
};

function CallMetaChips({
  call,
  compact,
}: {
  call: CallLogItem;
  compact?: boolean;
}) {
  const { t } = useT();
  const dir = directionKind(call.callDirection);
  return (
    <Group gap={6} wrap="wrap">
      <Badge
        size="xs"
        color={call.isCrm === false ? 'neutral' : 'primary'}
        variant="light"
      >
        {call.isCrm === false ? t('webSales.calls.nonCrm') : t('webSales.calls.k_crm')}
      </Badge>
      {call.isUnique ? (
        <Badge size="xs" color="primary" variant="light">
          {t('webSales.calls.unique')}
        </Badge>
      ) : null}
      <Badge
        size="xs"
        color={call.isConnected === false ? 'danger' : 'success'}
        variant="light"
      >
        {call.disposition === 'missed'
          ? t('webSales.calls.missed')
          : call.disposition === 'declined'
            ? t('webSales.calls.declined')
            : call.isConnected === false
              ? t('webSales.calls.notConnected')
              : t('webSales.calls.connected')}
      </Badge>
      {dir ? (
        <Badge
          size="xs"
          color={
            dir === 'missed' || dir === 'declined' ? 'warning' : 'info'
          }
          variant="light"
        >
          {DIRECTION_LABEL[dir] ? t(DIRECTION_LABEL[dir]) : dir}
        </Badge>
      ) : null}
      {call.hasRecording ? (
        <Badge size="xs" color="primary" variant="light">
          {t('webSales.calls.recAttached')}
        </Badge>
      ) : (
        <Badge size="xs" color="warning" variant="outline">
          {t('webSales.calls.noRecording')}
        </Badge>
      )}
      {(call.phone || call.leadPhone) && (
        <Badge size="xs" color="neutral" variant="outline">
          {call.phone || call.leadPhone}
        </Badge>
      )}
      <Badge size="xs" color="warning" variant="light">
        {formatCallDuration(call.durationSeconds)}
      </Badge>
      {!compact && call.reasonCode ? (
        <Badge size="xs" color="neutral" variant="dot">
          {call.reasonCode}
        </Badge>
      ) : null}
    </Group>
  );
}

/**
 * Team → Calls tab (the old Calls page): call totals, per-agent table, day-wise chart and ONE call list
 * per agent, merged with the Call Report recordings (phone app + WhatsApp group).
 */
export function CallsPanel({
  filters,
  setFilters,
  refreshToken = 0,
}: {
  filters: TeamFilterState;
  setFilters: React.Dispatch<React.SetStateAction<TeamFilterState>>;
  refreshToken?: number;
}) {
  const { t } = useT();
  const router = useRouter();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { isAgent } = usePermissions();

  const rangeFrom: Date | null = filters.from;
  const rangeTo: Date | null = filters.to;
  const setRangeFrom = (d: Date | null) => d && setFilters((p) => ({ ...p, from: d }));
  const setRangeTo = (d: Date | null) => d && setFilters((p) => ({ ...p, to: d }));
  const [summary, setSummary] = useState<CallsSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [errorSummary, setErrorSummary] = useState<string | null>(null);

  const selectedAgentId = filters.agentId;
  const setSelectedAgentId = (v: string | null) => setFilters((p) => ({ ...p, agentId: v }));
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [hasRecordingFilter, setHasRecordingFilter] = useState<string | null>(null);
  const [crmFilter, setCrmFilter] = useState<string | null>(null);
  const [connectedFilter, setConnectedFilter] = useState<string | null>(null);
  const [directionFilter, setDirectionFilter] = useState<string | null>(null);
  const [uniqueFilter, setUniqueFilter] = useState<string | null>(null);
  const [durationBucket, setDurationBucket] = useState<string | null>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [allLogs, setAllLogs] = useState<CallLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [openLogAgents, setOpenLogAgents] = useState<string[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [errorCalls, setErrorCalls] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [drill, setDrill] = useState<ReportDrill | null>(null);

  const PAGE_SIZE = 100;

  const getRangeIso = useCallback(() => rangeIso(filters.from, filters.to), [filters.from, filters.to]);

  const multiDay = useMemo(() => {
    if (!rangeFrom || !rangeTo) return false;
    return dayjs(rangeTo).startOf('day').diff(dayjs(rangeFrom).startOf('day'), 'day') >= 1;
  }, [rangeFrom, rangeTo]);

  const fetchSummary = useCallback(async () => {
    setLoadingSummary(true);
    setErrorSummary(null);
    try {
      const { from, to } = getRangeIso();
      const data = await CallsService.getSummary(
        from,
        to,
        undefined,
        durationBucket,
      );
      setSummary(data);
    } catch (err: any) {
      setErrorSummary(
        err?.response?.data?.message ||
          err?.message ||
          t('webSales.calls.summaryLoadFailed'),
      );
      setSummary(null);
    } finally {
      setLoadingSummary(false);
    }
  }, [getRangeIso, durationBucket, t]);

  const refreshFeeds = useCallback(async () => {
    setErrorCalls(null);
    setLoadingCalls(true);
    try {
      const { from, to } = getRangeIso();
      const collected: CallLogItem[] = [];
      let page = 1;
      let total = 1;
      while (collected.length < total && page <= 40) {
        const data = await CallsService.getCalls({
          from,
          to,
          page,
          limit: PAGE_SIZE,
          ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
          ...(hasRecordingFilter === 'true'
            ? { hasRecording: true }
            : hasRecordingFilter === 'false'
              ? { hasRecording: false }
              : {}),
          ...(durationBucket && durationBucket !== 'all'
            ? { durationBucket }
            : {}),
          ...(directionFilter ? { direction: directionFilter } : {}),
          ...(crmFilter === 'true'
            ? { isCrm: true }
            : crmFilter === 'false'
              ? { isCrm: false }
              : {}),
          ...(connectedFilter === 'true'
            ? { connected: true }
            : connectedFilter === 'false'
              ? { connected: false }
              : {}),
          ...(uniqueFilter === 'true' ? { unique: true } : {}),
        });
        total = data.pagination?.total ?? collected.length + data.items.length;
        if (!data.items.length) break;
        collected.push(...data.items);
        page += 1;
      }
      setAllLogs(collected);
      setLogsTotal(total);
    } catch (err: any) {
      setErrorCalls(
        err?.response?.data?.message ||
          err?.message ||
          t('webSales.calls.logsLoadFailed'),
      );
      setAllLogs([]);
      setLogsTotal(0);
    } finally {
      setLoadingCalls(false);
    }
  }, [
    getRangeIso,
    searchQuery,
    hasRecordingFilter,
    durationBucket,
    directionFilter,
    crmFilter,
    connectedFilter,
    uniqueFilter,
    t,
  ]);

  // Call Report recordings for the same days / agent / search: audio source per call, and
  // recordings with no call row (WhatsApp group, or a phone recording outside the call log).
  const recordingsQ = useCallRecordings(filters, searchQuery.trim(), refreshToken, isAuthenticated && !isAgent);
  const recordings = recordingsQ.data;
  const callFiltersActive = Boolean(
    hasRecordingFilter || crmFilter || connectedFilter || directionFilter || uniqueFilter || (durationBucket && durationBucket !== 'all'),
  );
  const extrasByAgent = useMemo(() => {
    if (callFiltersActive || !recordings) return new Map<string, CallRecordingRow[]>();
    const byAgent = extraRecordingsByAgent(recordings.items, allLogs);
    for (const [k, list] of byAgent) {
      const kept = list.filter((r) => matchesSource(rowSource(r), sourceFilter));
      if (kept.length) byAgent.set(k, kept);
      else byAgent.delete(k);
    }
    return byAgent;
  }, [recordings, allLogs, callFiltersActive, sourceFilter]);
  const recByAgent = useMemo(() => {
    const map = new Map<string, CallRecordingsAgentRow>();
    for (const a of recordings?.report?.byAgent ?? []) {
      map.set(a.agentKey.startsWith('user:') ? a.agentKey.slice(5) : a.agentKey, a);
    }
    return map;
  }, [recordings]);

  useEffect(() => {
    if (!refreshToken) return;
    void fetchSummary();
    void refreshFeeds();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const groupedCalls = useMemo(() => {
    const byId = new Map<
      string,
      { agentId: string; agentName: string; items: CallLogItem[] }
    >();
    for (const call of allLogs) {
      if (!matchesSource(recordingSourceOfCall(call, recordings?.byNote), sourceFilter)) continue;
      const agentId = call.agentId || 'unknown';
      const group = byId.get(agentId) || {
        agentId,
        agentName: call.agentName || t('webSales.calls.unknownAgent'),
        items: [],
      };
      group.items.push(call);
      byId.set(agentId, group);
    }
    for (const group of byId.values()) {
      group.items.sort((a, b) => {
        const ta = new Date(a.calledAt || a.createdAt || 0).getTime();
        const tb = new Date(b.calledAt || b.createdAt || 0).getTime();
        return ta - tb;
      });
    }
    for (const [agentId, list] of extrasByAgent) {
      if (byId.has(agentId)) continue;
      byId.set(agentId, { agentId, agentName: list[0]?.agentName || t('webSales.calls.unknownAgent'), items: [] });
    }
    for (const agent of summary?.agents || []) {
      const journal = agent.journalCallsCount ?? 0;
      if (journal <= 0 || byId.has(agent.agentId)) continue;
      if (selectedAgentId && selectedAgentId !== agent.agentId) continue;
      byId.set(agent.agentId, {
        agentId: agent.agentId,
        agentName: agent.agentName,
        items: [],
      });
    }
    const groups = [...byId.values()].filter(
      (g) => !selectedAgentId || g.agentId === selectedAgentId,
    );
    groups.sort((a, b) => b.items.length + (extrasByAgent.get(b.agentId)?.length ?? 0) - a.items.length - (extrasByAgent.get(a.agentId)?.length ?? 0));
    return groups;
  }, [allLogs, summary, selectedAgentId, t, recordings, sourceFilter, extrasByAgent]);

  const listFiltersActive = Boolean(
    sourceFilter !== 'all' ||
    searchQuery.trim() ||
      hasRecordingFilter ||
      crmFilter ||
      connectedFilter ||
      directionFilter ||
      uniqueFilter ||
      (durationBucket && durationBucket !== 'all'),
  );

  const listedCountByAgent = useMemo(() => {
    const byId = new Map<string, number>();
    for (const group of groupedCalls) {
      byId.set(group.agentId, group.items.length);
    }
    return byId;
  }, [groupedCalls]);

  const handleDeleteRecording = async (call: CallLogItem) => {
    if (
      !(await askConfirm(t('webSales.calls.removeRecQ'), { danger: true }))
    ) {
      return;
    }
    setDeletingCallId(call.id);
    try {
      if (call.activityId) {
        await CallsService.deleteByActivity(call.activityId);
      } else if (call.noteId) {
        await CallsService.deleteNote(call.noteId);
      } else {
        throw new Error(t('webSales.calls.noRecOnLog'));
      }
      notifications.show({ color: 'primary', message: t('webSales.calls.recDeleted') });
      await Promise.all([refreshFeeds(), fetchSummary()]);
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('webSales.calls.recDeleteFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    } finally {
      setDeletingCallId(null);
    }
  };

  const handleRepairMismatches = async () => {
    const phoneHint = searchQuery.trim() || undefined;
    setRepairing(true);
    try {
      const preview = await CallsService.repairMismatches({
        dryRun: true,
        limit: 200,
        phone: phoneHint,
      });
      const would = preview.fixed ?? preview.items?.length ?? 0;
      if (would <= 0) {
        notifications.show({
          color: 'neutral',
          message: phoneHint
            ? t('webSales.calls.noMismatchFor', { phone: phoneHint, n: preview.scanned })
            : t('webSales.calls.noMismatch', { n: preview.scanned }),
        });
        return;
      }
      if (
        !(await askConfirm(`${t('webSales.calls.foundWrong', { n: would })}${
            phoneHint ? ` (${phoneHint})` : ''
          }. ${t('webSales.calls.moveNowQ')}`))
      ) {
        return;
      }
      const applied = await CallsService.repairMismatches({
        dryRun: false,
        limit: 200,
        phone: phoneHint,
      });
      notifications.show({
        color: 'primary',
        message: t('webSales.calls.repairedN', { n: applied.fixed ?? 0 }),
      });
      await Promise.all([refreshFeeds(), fetchSummary()]);
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('webSales.calls.repairFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    } finally {
      setRepairing(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 400);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!isAuthenticated || isAgent) return;
    fetchSummary();
  }, [isAuthenticated, isAgent, fetchSummary]);

  useEffect(() => {
    if (!isAuthenticated || isAgent) return;
    void refreshFeeds();
  }, [isAuthenticated, isAgent, refreshFeeds]);

  const logAgentKey = groupedCalls.map((g) => g.agentId).join('|');
  useEffect(() => {
    setOpenLogAgents(logAgentKey ? logAgentKey.split('|') : []);
  }, [logAgentKey]);

  const openMetric = (
    metric: string,
    title: string,
    extra?: Partial<ReportDrill>,
  ) => {
    const { from, to } = getRangeIso();
    const dur = durationFilterLabel(durationBucket);
    setDrill({
      metric,
      title: dur ? `${title} · ${dur}` : title,
      fromIso: from,
      toIso: to,
      ...extra,
      durationBucket:
        durationBucket && durationBucket !== 'all' ? durationBucket : undefined,
    });
  };

  const handleDownloadPdf = async () => {
    if (!summary || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const { from, to } = getRangeIso();
      const logs: CallLogItem[] = [];
      let page = 1;
      let total = 1;
      while (logs.length < total && page <= 40) {
        const data = await CallsService.getCalls({
          from,
          to,
          page,
          limit: 100,
          ...(selectedAgentId ? { agentId: selectedAgentId } : {}),
          ...(durationBucket && durationBucket !== 'all'
            ? { durationBucket }
            : {}),
        });
        total = data.pagination?.total ?? logs.length + data.items.length;
        if (!data.items.length) break;
        logs.push(...data.items);
        page += 1;
      }
      const agent = selectedAgentId
        ? summary.agents.find((a) => a.agentId === selectedAgentId)
        : null;
      const src = agent ?? summary.totals;
      const journal = src.journalCallsCount ?? 0;
      const totalCalls =
        journal > 0 ? journal : src.callsCount + (src.nonCrmCallsCount ?? 0);
      const rangeLabel =
        rangeFrom && rangeTo && dayjs(rangeFrom).isSame(rangeTo, 'day')
          ? dayjs(rangeFrom).format('D MMM YYYY')
          : `${dayjs(rangeFrom).format('D MMM YYYY')} – ${dayjs(rangeTo).format('D MMM YYYY')}`;
      downloadCallsReportPdf({
        title: agent ? `Call Report · ${agent.agentName}` : 'Call Report',
        rangeLabel,
        logs,
        rows: [
          { label: 'Total calls', value: totalCalls },
          { label: 'Unique calls', value: src.uniquePhonesCount ?? src.leadsContactedCount ?? 0 },
          { label: 'Incoming', value: src.incomingCallsCount ?? 0 },
          { label: 'Outgoing', value: src.outgoingCallsCount ?? 0 },
          { label: 'Connected (≥5s)', value: src.connectedCallsCount ?? 0 },
          { label: 'Not-connected', value: src.notConnectedCallsCount ?? 0 },
          { label: 'Lead calls', value: src.callsCount },
          { label: 'Non-lead calls', value: src.nonCrmCallsCount ?? 0 },
          { label: 'Lead calls with recording', value: src.recordingsCount },
          { label: 'Lead calls without recording', value: src.crmWithoutRecordingCount ?? 0 },
        ],
      });
      notifications.show({
        color: 'primary',
        message: t('webSales.calls.pdfDownloaded', { n: logs.length }),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('webSales.calls.pdfFailed');
      notifications.show({ color: 'danger', message });
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (!isAuthenticated || isAgent) {
    return (
      <Center h={280}>
        <Loader />
      </Center>
    );
  }

  const dayRows = summary?.byDay || [];
  const maxDayCalls = Math.max(...dayRows.map((d) => d.callsCount), 1);

  return (
    <Stack gap="xl" w="100%">
      <Group justify="flex-end" align="flex-start" wrap="wrap">
        <Group align="flex-end" wrap="wrap">
          <Select
            label={t('webSales.callReport.duration')}
            data={CALL_DURATION_FILTER_OPTIONS}
            value={durationBucket || 'all'}
            onChange={(v) => {
              setDurationBucket(v || 'all');
              setExpandedId(null);
            }}
            w={180}
            allowDeselect={false}
          />
          <Button
            variant="light"
            color="primary"
            leftSection={<IconDownload size={16} />}
            mb={2}
            disabled={!summary}
            loading={downloadingPdf}
            onClick={() => void handleDownloadPdf()}
          >
            PDF
          </Button>
          <Tooltip label={t('webSales.calls.repairTip')}>
            <Button
              variant="light"
              leftSection={<IconTool size={16} />}
              mb={2}
              loading={repairing}
              onClick={handleRepairMismatches}
            >
              {t('webSales.calls.repairBtn')}
            </Button>
          </Tooltip>
          <Tooltip label={t('app.refresh')}>
            <ActionIcon
              variant="light"
              size="lg"
              radius="md"
              mb={2}
              onClick={() => {
                fetchSummary();
                void refreshFeeds();
              }}
              loading={loadingSummary || loadingCalls}
            >
              <IconRefresh size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <LiveAgentSync />

      {errorSummary && (
        <Paper
          p="md"
          withBorder
          radius="md"
          bg="danger.0"
          style={{ borderColor: 'var(--mantine-color-danger-3)' }}
        >
          <Text c="danger" fw={500}>
            {errorSummary}
          </Text>
        </Paper>
      )}

      {loadingSummary && !summary ? (
        <Center h={120}>
          <Loader />
        </Center>
      ) : summary ? (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
            <KpiCard
              label={t('webSales.calls.k_totalCalls')}
              value={
                (summary.totals.journalCallsCount ?? 0) > 0
                  ? (summary.totals.journalCallsCount ?? 0)
                  : summary.totals.callsCount +
                    (summary.totals.nonCrmCallsCount ?? 0)
              }
              hint={t('webSales.calls.k_clickToOpenEveryAgentSCallLogBelow')}
              color="primary"
              icon={<IconPhone size={20} />}
              onClick={() =>
                document
                  .getElementById('agent-call-logs')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            />
            <KpiCard
              label={t('webSales.calls.k_uniqueCalls')}
              value={
                summary.totals.uniquePhonesCount ??
                summary.totals.leadsContactedCount ??
                0
              }
              hint={t('webSales.calls.k_distinctPhoneNumbersFromCalllog')}
              color="info"
              icon={<IconUserCheck size={20} />}
              onClick={() => openMetric('unique_phones', t('webSales.calls.k_uniqueCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_incoming')}
              value={summary.totals.incomingCallsCount ?? 0}
              hint={t('webSales.calls.k_fromDeviceCalllogClickForDetails')}
              color="info"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('incoming_calls', t('webSales.calls.k_incomingCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_outgoing')}
              value={summary.totals.outgoingCallsCount ?? 0}
              hint={t('webSales.calls.k_fromDeviceCalllogClickForDetails')}
              color="primary"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('outgoing_calls', t('webSales.calls.k_outgoingCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_connected')}
              value={summary.totals.connectedCallsCount ?? 0}
              hint={t('webSales.calls.k_inOutAndTalkTime5s')}
              color="success"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('connected_calls', t('webSales.calls.k_connectedCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_notConnected')}
              value={summary.totals.notConnectedCallsCount ?? 0}
              hint={t('webSales.calls.k_missedRejectedOrUnder5s')}
              color="danger"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('not_connected_calls', t('webSales.calls.k_notConnectedCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_crm')}
              value={summary.totals.callsCount}
              hint={t('webSales.calls.k_crmRowsOnTodaySCalllog')}
              color="primary"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('crm_calls', t('webSales.calls.k_crmCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_nonCrm')}
              value={summary.totals.nonCrmCallsCount ?? 0}
              hint={t('webSales.calls.k_nonCrmRowsOnTodaySCalllog')}
              color="neutral"
              icon={<IconPhone size={20} />}
              onClick={() => openMetric('non_crm_calls', t('webSales.calls.k_nonCrmCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_crmWithRecording')}
              value={summary.totals.recordingsCount}
              hint={t('webSales.calls.k_playableCrmAudio')}
              color="primary"
              icon={<IconMicrophone size={20} />}
              onClick={() => openMetric('call_recordings', t('webSales.calls.k_callRecordings'))}
            />
            <KpiCard
              label={t('webSales.calls.k_crmNoRecording')}
              value={summary.totals.crmWithoutRecordingCount ?? 0}
              hint={t('webSales.calls.k_agentIssueCrmCallWithoutAudio')}
              color="warning"
              icon={<IconMicrophone size={20} />}
              onClick={() => openMetric('calls', t('webSales.calls.k_crmWithoutRecording'))}
            />
            <KpiCard
              label={t('webSales.calls.k_talkTime')}
              value={formatCallDuration(summary.totals.totalDurationSeconds)}
              hint={
                (summary.totals.timedCallsCount ?? 0) > 0
                  ? t('webSales.calls.talkHint', { avg: formatCallDuration(summary.totals.avgDurationSeconds), n: summary.totals.timedCallsCount ?? 0 })
                  : t('webSales.calls.noDuration')
              }
              color="warning"
              icon={<IconClock size={20} />}
              onClick={() => openMetric('calls', t('webSales.calls.k_talkTimeTimedCalls'))}
            />
            <KpiCard
              label={t('webSales.calls.k_agentsWithCalls')}
              value={summary.totals.agentsWithCalls}
              hint={t('webSales.calls.k_agentsWhoLoggedAtLeastOneCall')}
              color="primary"
              icon={<IconUsers size={20} />}
            />
          </SimpleGrid>

          <RecordingTotals report={recordings?.report} loading={recordingsQ.isLoading} />
          {recordingsQ.error ? (
            <Text c="danger" size="sm">
              {t('webSales.callReport.loadFailed', { reason: (recordingsQ.error as Error).message })}
            </Text>
          ) : null}

          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
            <Card shadow="xs" radius="md" withBorder padding="md">
              <CallActivityHeatmap
                hours={summary.peakHours}
                totalCalls={summary.totals.callsCount}
                onHourClick={(hour, count) =>
                  openMetric(
                    'calls',
                    `${formatHourTooltip12(hour)} · ${t('webSales.calls.nCalls', { n: count })}`,
                    { hour },
                  )
                }
              />
            </Card>

            <Card shadow="xs" radius="md" withBorder padding="md">
              <Group justify="space-between" mb="sm">
                <Text size="sm" fw={700} c="dimmed" tt="uppercase">
                  {t('webSales.calls.perAgent')}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webSales.calls.perAgentHint')}
                </Text>
              </Group>
              {summary.agents.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {t('webSales.calls.noActivity')}
                </Text>
              ) : (
                <Table.ScrollContainer minWidth={720}>
                  <Table highlightOnHover verticalSpacing="sm">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webSales.calls.colAgent')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.callLogs')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.nonCrm')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.dirIn')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.dirOut')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.leads')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.recordings')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.fromGroupShort')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.groupPendingShort')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.talkTime')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.avg')}</Table.Th>
                        <Table.Th w={80} />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {summary.agents.map((agent) => {
                        const active = selectedAgentId === agent.agentId;
                        const journal = agent.journalCallsCount ?? 0;
                        const tableCount = journal > 0 ? journal : agent.callsCount;
                        const listedCount = listedCountByAgent.get(agent.agentId);
                        const listMismatch =
                          !listFiltersActive &&
                          !loadingCalls &&
                          listedCount != null &&
                          listedCount !== tableCount;
                        return (
                          <Table.Tr
                            key={agent.agentId}
                            style={{
                              cursor: 'pointer',
                              background: active
                                ? 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)'
                                : undefined,
                            }}
                            onClick={() => {
                              setSelectedAgentId(
                                active ? null : agent.agentId,
                              );
                              setExpandedId(null);
                            }}
                          >
                            <Table.Td>
                              <Text size="sm" fw={600}>
                                {agent.agentName}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() => {
                                  setSelectedAgentId(agent.agentId);
                                  document
                                    .getElementById('agent-call-logs')
                                    ?.scrollIntoView({
                                      behavior: 'smooth',
                                      block: 'start',
                                    });
                                }}
                              >
                                <Badge
                                  color={listMismatch ? 'warning' : 'primary'}
                                  variant="light"
                                  style={{
                                    textDecoration: 'underline',
                                    textUnderlineOffset: 2,
                                  }}
                                >
                                  {tableCount}
                                </Badge>
                                {listMismatch ? (
                                  <Text size="10px" c="warning">
                                    {t('webSales.calls.nInList', { n: listedCount })}
                                  </Text>
                                ) : null}
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'non_crm_calls',
                                    `${agent.agentName} · ${t('webSales.calls.nonCrm')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Badge
                                  color="neutral"
                                  variant="light"
                                  style={{
                                    textDecoration: 'underline',
                                    textUnderlineOffset: 2,
                                  }}
                                >
                                  {agent.nonCrmCallsCount ?? 0}
                                </Badge>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'incoming_calls',
                                    `${agent.agentName} · ${t('webSales.calls.k_incoming')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Text
                                  size="sm"
                                  c="primary.6"
                                  td="underline"
                                  style={{ textUnderlineOffset: 2 }}
                                >
                                  {agent.incomingCallsCount ?? 0}
                                </Text>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'outgoing_calls',
                                    `${agent.agentName} · ${t('webSales.calls.k_outgoing')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Text
                                  size="sm"
                                  c="primary.6"
                                  td="underline"
                                  style={{ textUnderlineOffset: 2 }}
                                >
                                  {agent.outgoingCallsCount ?? 0}
                                </Text>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'unique_call_leads',
                                    `${agent.agentName} · ${t('webSales.calls.leads')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Badge
                                  color="info"
                                  variant="light"
                                  style={{
                                    textDecoration: 'underline',
                                    textUnderlineOffset: 2,
                                  }}
                                >
                                  {agent.leadsContactedCount ?? 0}
                                </Badge>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'call_recordings',
                                    `${agent.agentName} · ${t('webSales.callReport.recordings')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Badge
                                  color="primary"
                                  variant="light"
                                  style={{
                                    textDecoration: 'underline',
                                    textUnderlineOffset: 2,
                                  }}
                                >
                                  {agent.recordingsCount}
                                </Badge>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="sm" c={(recByAgent.get(agent.agentId)?.fromGroup ?? 0) > 0 ? 'caution' : undefined}>
                                {recByAgent.get(agent.agentId)?.fromGroup ?? 0}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="sm">{recByAgent.get(agent.agentId)?.groupPending ?? 0}</Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <ClickableCount
                                onClick={() =>
                                  openMetric(
                                    'calls',
                                    `${agent.agentName} · ${t('webSales.calls.k_talkTime')}`,
                                    { agentId: agent.agentId },
                                  )
                                }
                              >
                                <Text
                                  size="sm"
                                  fw={600}
                                  c="primary.6"
                                  td="underline"
                                  style={{ textUnderlineOffset: 2 }}
                                >
                                  {formatCallDuration(agent.totalDurationSeconds)}
                                </Text>
                              </ClickableCount>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" c="dimmed">
                                {formatCallDuration(agent.avgDurationSeconds)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              {active ? (
                                <Badge size="xs" color="primary">
                                  {t('webSales.calls.viewing')}
                                </Badge>
                              ) : null}
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              )}
            </Card>
          </SimpleGrid>

          {multiDay && dayRows.length > 1 && (
            <Card shadow="xs" radius="md" withBorder padding="md">
              <Group justify="space-between" mb="sm" wrap="wrap">
                <div>
                  <Group gap={6}>
                    <IconChartBar size={16} />
                    <Text size="sm" fw={700} c="dimmed" tt="uppercase">
                      {t('webSales.calls.dayWise')}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t('webSales.calls.dayWiseHint')}
                  </Text>
                </div>
              </Group>

              <Stack gap="md">
                <Group gap={6} wrap="nowrap" align="flex-end" style={{ overflowX: 'auto' }}>
                  {dayRows.map((day) => (
                    <Tooltip
                      key={day.day}
                      label={`${dayjs(day.day).format('DD MMM YYYY')} — ${t('webSales.calls.nCalls', { n: day.callsCount })} · ${formatCallDuration(day.totalDurationSeconds)} · ${t('webSales.calls.clickDetails')}`}
                    >
                      <Stack
                        gap={2}
                        align="center"
                        style={{
                          minWidth: 36,
                          cursor: day.callsCount > 0 ? 'pointer' : undefined,
                        }}
                        onClick={() => {
                          if (day.callsCount <= 0) return;
                          const d = istDayFromKey(day.day);
                          setRangeFrom(d);
                          setRangeTo(d);
                          setExpandedId(null);
                          document
                            .getElementById('agent-call-logs')
                            ?.scrollIntoView({ behavior: 'smooth' });
                        }}
                      >
                        <Text
                          size="8px"
                          fw={700}
                          c={day.callsCount > 0 ? 'primary.6' : undefined}
                          td={day.callsCount > 0 ? 'underline' : undefined}
                          style={{ textUnderlineOffset: 2 }}
                        >
                          {day.callsCount}
                        </Text>
                        <Box
                          style={{
                            width: 22,
                            height: Math.max(6, (day.callsCount / maxDayCalls) * 64),
                            backgroundColor: 'var(--mantine-color-primary-5)',
                            borderRadius: 3,
                          }}
                        />
                        <Text size="8px" c="dimmed">
                          {dayjs(day.day).format('DD')}
                        </Text>
                        <Text size="8px" c="dimmed">
                          {dayjs(day.day).format('ddd')}
                        </Text>
                      </Stack>
                    </Tooltip>
                  ))}
                </Group>

                <Table.ScrollContainer minWidth={640}>
                  <Table highlightOnHover verticalSpacing="sm">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webSales.calls.day')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.command.fCalls')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.recordings')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.callReport.talkTime')}</Table.Th>
                        <Table.Th ta="right">{t('webSales.calls.avgDuration')}</Table.Th>
                        <Table.Th>{t('webSales.calls.topAgent')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {dayRows.map((day) => (
                        <Table.Tr key={day.day}>
                          <Table.Td>
                            <Text size="sm" fw={600}>
                              {dayjs(day.day).format('ddd, DD MMM YYYY')}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <ClickableCount
                              onClick={() => {
                                const d = istDayFromKey(day.day);
                                setRangeFrom(d);
                                setRangeTo(d);
                                setExpandedId(null);
                                document
                                  .getElementById('agent-call-logs')
                                  ?.scrollIntoView({ behavior: 'smooth' });
                              }}
                            >
                              <Badge
                                color="primary"
                                variant="light"
                                style={{
                                  textDecoration: 'underline',
                                  textUnderlineOffset: 2,
                                }}
                              >
                                {day.callsCount}
                              </Badge>
                            </ClickableCount>
                          </Table.Td>
                          <Table.Td ta="right">
                            <ClickableCount
                              onClick={() =>
                                openMetric(
                                  'call_recordings',
                                  `${dayjs(day.day).format('DD MMM YYYY')} · ${t('webSales.callReport.recordings')}`,
                                  { day: day.day },
                                )
                              }
                            >
                              <Badge
                                color="primary"
                                variant="light"
                                style={{
                                  textDecoration: 'underline',
                                  textUnderlineOffset: 2,
                                }}
                              >
                                {day.recordingsCount}
                              </Badge>
                            </ClickableCount>
                          </Table.Td>
                          <Table.Td ta="right">
                            <ClickableCount
                              onClick={() =>
                                openMetric(
                                  'calls',
                                  `${dayjs(day.day).format('DD MMM YYYY')} · ${t('webSales.calls.k_talkTime')}`,
                                  { day: day.day },
                                )
                              }
                            >
                              <Text
                                size="sm"
                                fw={600}
                                c="primary.6"
                                td="underline"
                                style={{ textUnderlineOffset: 2 }}
                              >
                                {formatCallDuration(day.totalDurationSeconds)}
                              </Text>
                            </ClickableCount>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" c="dimmed">
                              {formatCallDuration(day.avgDurationSeconds)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            {day.topAgentName ? (
                              <Text size="sm">
                                {day.topAgentName}{' '}
                                <Text span size="xs" c="dimmed">
                                  ({day.topAgentCalls})
                                </Text>
                              </Text>
                            ) : (
                              <Text size="xs" c="dimmed">
                                —
                              </Text>
                            )}
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Stack>
            </Card>
          )}
        </>
      ) : null}

      <Card id="agent-call-logs" shadow="xs" radius="md" withBorder padding="md">
        <Group justify="space-between" align="flex-end" mb="md" wrap="wrap">
          <div>
            <Text size="sm" fw={700} c="dimmed" tt="uppercase">
              {t('webSales.calls.agentWiseLogs')}
            </Text>
            <Text size="xs" c="dimmed">
              {logsTotal > 0
                ? t('webSales.calls.logsFor', {
                    n: groupedCalls.reduce((n, g) => n + g.items.length, 0),
                    range:
                      rangeFrom && rangeTo && dayjs(rangeFrom).isSame(rangeTo, 'day')
                        ? dayjs(rangeFrom).format('D MMM YYYY')
                        : `${dayjs(rangeFrom).format('D MMM')} – ${dayjs(rangeTo).format('D MMM YYYY')}`,
                  })
                : t('webSales.calls.everyDial')}
            </Text>
          </div>
          <Group align="flex-end" wrap="wrap">
            <TextInput
              label={t('webSales.calls.leadOrPhone')}
              placeholder="7357265770"
              value={searchInput}
              onChange={(e) => setSearchInput(e.currentTarget.value)}
              w={220}
            />
            <Select
              label={t('webSales.calls.colAgent')}
              data={(summary?.agents || []).map((a: CallsAgentMetric) => ({
                value: a.agentId,
                label: `${a.agentName} (${(a.journalCallsCount ?? 0) > 0 ? a.journalCallsCount : a.callsCount})`,
              }))}
              value={selectedAgentId}
              onChange={(v) => {
                setSelectedAgentId(v);
                setExpandedId(null);
              }}
              w={220}
              clearable
              searchable
              placeholder={t('webSales.callReport.allAgents')}
            />
            <Select
              label={t('webSales.calls.k_crm')}
              data={[
                { value: 'all', label: `${t('webSales.calls.k_crm')} + ${t('webSales.calls.nonCrm')}` },
                { value: 'true', label: t('webSales.calls.k_crm') },
                { value: 'false', label: t('webSales.calls.nonCrm') },
              ]}
              value={crmFilter || 'all'}
              onChange={(v) => {
                setCrmFilter(v === 'all' || !v ? null : v);
                setExpandedId(null);
              }}
              w={160}
            />
            <Select
              label={t('webSales.calls.k_connected')}
              data={[
                { value: 'all', label: t('app.all') },
                { value: 'true', label: t('webSales.calls.connected') },
                { value: 'false', label: t('webSales.calls.notConnected') },
              ]}
              value={connectedFilter || 'all'}
              onChange={(v) => {
                setConnectedFilter(v === 'all' || !v ? null : v);
                setExpandedId(null);
              }}
              w={170}
            />
            <Select
              label={t('webSales.calls.direction')}
              data={[
                { value: 'all', label: t('webSales.calls.allDirections') },
                { value: 'incoming', label: t('webSales.calls.k_incoming') },
                { value: 'outgoing', label: t('webSales.calls.k_outgoing') },
                { value: 'missed', label: t('webSales.calls.missed') },
                { value: 'declined', label: t('webSales.calls.declined') },
              ]}
              value={directionFilter || 'all'}
              onChange={(v) => {
                setDirectionFilter(v === 'all' || !v ? null : v);
                setExpandedId(null);
              }}
              w={170}
            />
            <Select
              label={t('webSales.calls.unique')}
              data={[
                { value: 'all', label: t('webSales.calls.allNumbers') },
                { value: 'true', label: t('webSales.calls.uniqueOnly') },
              ]}
              value={uniqueFilter || 'all'}
              onChange={(v) => {
                setUniqueFilter(v === 'all' || !v ? null : v);
                setExpandedId(null);
              }}
              w={150}
            />
            <Select
              label={t('webSales.callReport.source')}
              data={[
                { value: 'all', label: t('app.all') },
                { value: 'phone', label: t('webTeamApp.fromPhone') },
                { value: 'whatsapp_group', label: t('webTeamApp.fromGroup') },
                { value: 'both', label: t('webSales.callReport.both') },
              ]}
              value={sourceFilter}
              onChange={(v) => {
                setSourceFilter((v as SourceFilter) || 'all');
                setExpandedId(null);
              }}
              w={170}
              allowDeselect={false}
              data-testid="source-filter"
            />
            <Select
              label={t('webSales.calls.audio')}
              data={[
                { value: 'all', label: t('webSales.calls.allCalls') },
                { value: 'true', label: t('webSales.calls.recAttached') },
                { value: 'false', label: t('webSales.calls.noRecording') },
              ]}
              value={hasRecordingFilter || 'all'}
              onChange={(v) => {
                setHasRecordingFilter(v === 'all' || !v ? null : v);
                setExpandedId(null);
              }}
              w={180}
            />
            <Select
              label={t('webSales.callReport.duration')}
              data={CALL_DURATION_FILTER_OPTIONS}
              value={durationBucket || 'all'}
              onChange={(v) => {
                setDurationBucket(v || 'all');
                setExpandedId(null);
              }}
              w={180}
              allowDeselect={false}
            />
          </Group>
        </Group>

        {errorCalls && (
          <Paper
            p="sm"
            mb="md"
            withBorder
            radius="md"
            bg="danger.0"
            style={{ borderColor: 'var(--mantine-color-danger-3)' }}
          >
            <Text c="danger" size="sm">
              {errorCalls}
            </Text>
          </Paper>
        )}

        {loadingCalls && groupedCalls.every((g) => g.items.length === 0) ? (
          <Center h={160}>
            <Loader />
          </Center>
        ) : groupedCalls.length === 0 ? (
          <Text size="sm" c="dimmed" py="xl" ta="center">
            {t('webSales.calls.noCallsFilter')}
          </Text>
        ) : (
          <Accordion
            multiple
            variant="separated"
            value={openLogAgents}
            onChange={setOpenLogAgents}
          >
            {groupedCalls.map((group) => {
              const tableCount =
                summary?.agents.find((a) => a.agentId === group.agentId)
                  ?.journalCallsCount ?? group.items.length;
              return (
              <Accordion.Item key={group.agentId} value={group.agentId}>
                <Accordion.Control>
                  <Group justify="space-between" wrap="nowrap" pr="sm">
                    <Text size="sm" fw={700}>
                      {group.agentName}
                    </Text>
                    <Badge size="sm" variant="light" color="primary">
                      {t('webSales.calls.nLogs', { n: group.items.length })}
                      {extrasByAgent.get(group.agentId)?.length
                        ? ` · ${t('webTeamApp.nMoreRecordings', { n: extrasByAgent.get(group.agentId)?.length ?? 0 })}`
                        : ''}
                      {!listFiltersActive && tableCount !== group.items.length
                        ? ` · ${t('webSales.calls.tableN', { n: tableCount })}`
                        : ''}
                    </Badge>
                  </Group>
                </Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="sm">
                    {group.items.map((call) => {
                      const open = expandedId === call.id;
                      return (
                        <Paper key={call.id} withBorder radius="md" p="sm">
                          <Group justify="space-between" align="flex-start" wrap="nowrap">
                            <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
                              <Group gap="xs" wrap="wrap">
                                <Text size="sm" fw={700} lineClamp={1}>
                                  {call.leadName}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  {formatCallLocalDateTime(resolveCallDisplayDate(call))}
                                </Text>
                                <SourceBadge
                                  source={recordingSourceOfCall(call, recordings?.byNote)}
                                  row={call.noteId ? recordings?.byNote.get(call.noteId) : undefined}
                                />
                              </Group>
                              <CallMetaChips call={call} compact />
                            </Stack>
                            <Group gap={6} wrap="nowrap">
                              {call.isCrm === false && (call.phone || call.leadPhone) ? (
                                <CreateLeadFromCallButton
                                  call={call}
                                  onCreated={(res) => {
                                    void Promise.all([refreshFeeds(), fetchSummary()]);
                                    router.push(`/dashboard/leads/${res.leadId}`);
                                  }}
                                />
                              ) : null}
                              {call.leadId ? (
                                <Tooltip label={t('webSales.callReport.openLead')}>
                                  <ActionIcon
                                    variant="subtle"
                                    color="neutral"
                                    component="a"
                                    href={`/dashboard/leads/${call.leadId}`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      router.push(`/dashboard/leads/${call.leadId}`);
                                    }}
                                  >
                                    <IconExternalLink size={16} />
                                  </ActionIcon>
                                </Tooltip>
                              ) : null}
                              <Button
                                size="xs"
                                variant={open ? 'filled' : 'light'}
                                color="primary"
                                leftSection={
                                  open ? (
                                    <IconChevronUp size={14} />
                                  ) : call.hasRecording ? (
                                    <IconPlayerPlay size={14} />
                                  ) : (
                                    <IconChevronDown size={14} />
                                  )
                                }
                                onClick={() => setExpandedId(open ? null : call.id)}
                              >
                                {open ? t('webSales.calls.hide') : call.hasRecording ? t('webSales.calls.play') : t('webSales.calls.details')}
                              </Button>
                            </Group>
                          </Group>

                          <Collapse expanded={open}>
                            <Box mt="md" pt="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
                              <Text size="xs" fw={700} c="dimmed" mb={6}>
                                {t('webSales.calls.metadata')}
                              </Text>
                              <CallMetaChips call={call} />
                              <Text size="xs" c="dimmed" mt="sm" mb="sm">
                                {call.phone || call.leadPhone || t('webSales.calls.noNumber')}
                                {' · '}
                                {formatCallLocalDateTime(resolveCallDisplayDate(call))}
                              </Text>
                              {call.hasRecording ? (
                                <Box maw={480} mb="sm">
                                  <CallRecordingPlayer
                                    mediaUrl={call.mediaUrl}
                                    storageKey={call.storageKey}
                                    fileName={call.fileName}
                                    durationSeconds={call.durationSeconds}
                                    deleting={deletingCallId === call.id}
                                    onDelete={() => handleDeleteRecording(call)}
                                  />
                                </Box>
                              ) : (
                                <Text size="xs" c="dimmed" mb="sm">
                                  {t('webSales.calls.noRecOnLogDot')}
                                </Text>
                              )}
                              {call.summary ? (
                                <Text size="sm" mb={4}>
                                  <Text span fw={600}>{t('webSales.calls.summaryLabel')} </Text>
                                  {call.summary}
                                </Text>
                              ) : null}
                              {call.transcript ? (
                                <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                                  <Text span fw={600} c="dimmed">{t('webSales.agentReports.transcriptLabel')} </Text>
                                  {call.transcript}
                                </Text>
                              ) : null}
                              {call.conversationId && call.isCrm !== false ? (
                                <Anchor
                                  size="xs"
                                  mt="xs"
                                  href={`/dashboard/inbox?conversationId=${call.conversationId}`}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    router.push(
                                      `/dashboard/inbox?conversationId=${call.conversationId}`,
                                    );
                                  }}
                                >
                                  {t('webSales.calls.openInInbox')}
                                </Anchor>
                              ) : null}
                            </Box>
                          </Collapse>
                        </Paper>
                      );
                    })}
                    {(extrasByAgent.get(group.agentId) ?? []).map((row) => (
                      <RecordingItem key={row.id} row={row} />
                    ))}
                    {group.items.length === 0 && !extrasByAgent.get(group.agentId)?.length ? (
                      <Text size="sm" c="dimmed" py="sm" ta="center">
                        {t('webSales.calls.noLogsAgent')}
                      </Text>
                    ) : null}
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
              );
            })}
          </Accordion>
        )}
      </Card>
      <ReportDetailsModal drill={drill} onClose={() => setDrill(null)} />
    </Stack>
  );
}
