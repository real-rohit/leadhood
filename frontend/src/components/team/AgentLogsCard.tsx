'use client';

/**
 * One agent's busy hours and event log (moved from the old Agent Reports page's right column).
 * Shown on the agent's page: /dashboard/team/<userId>.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Anchor, Badge, Box, Card, Center, Divider, Group, Loader, Paper, ScrollArea, Select, Stack, Text, Title, Tooltip } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconExternalLink } from '@tabler/icons-react';
import { isAbortError } from '@/utils/api';
import AgentReportsService, { type AgentLogEventCounts, type AgentLogItem } from '@/services/agent-reports.service';
import { formatInTimeZone, formatIstDateKey, reportingTimeZone, timeZoneShortLabel } from '@/utils/reporting-timezone';
import { useT } from '@/i18n/app';
import { ReportDetailsModal, type ReportDrill } from './ReportDetailsModal';
import { EVENT_DEFINITIONS, LOG_FILTER_OPTIONS, PeakHoursHeatmap, buildFilterOptions } from './reportParts';

export function AgentLogsCard({
  agentId,
  agentName,
  fromIso,
  toIso,
}: {
  agentId: string;
  agentName: string;
  fromIso: string;
  toIso: string;
}) {
  const { t } = useT();
  const reportTz = useMemo(() => reportingTimeZone(), []);
  const tzLabel = timeZoneShortLabel(reportTz);
  const selectedAgentId = agentId;
  const selectedAgentName = agentName;
  const [logItems, setLogItems] = useState<AgentLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [logsPage, setLogsPage] = useState(1);
  const logsLimit = 15;
  const [logsEventType, setLogsEventType] = useState<string>('all');
  const [logEventCounts, setLogEventCounts] = useState<AgentLogEventCounts | null>(null);
  const [drill, setDrill] = useState<ReportDrill | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const logsAbortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);

  const { data: summary } = useQuery({
    queryKey: ['agent-reports-summary', fromIso, toIso, agentId],
    queryFn: () => AgentReportsService.getSummary(fromIso, toIso, agentId),
  });

  const fetchLogs = useCallback(
    async (page: number, append: boolean) => {
      if (!append) logsAbortRef.current?.abort();
      const ac = new AbortController();
      logsAbortRef.current = ac;
      if (append) setLoadingMoreLogs(true);
      else setLoadingLogs(true);
      try {
        const typeParam = logsEventType === 'all' ? undefined : logsEventType;
        const data = await AgentReportsService.getAgentLogs(agentId, fromIso, toIso, page, logsLimit, typeParam, ac.signal);
        if (ac.signal.aborted) return;
        setLogsTotal(data.pagination.total);
        if (page === 1 && data.eventCounts) setLogEventCounts(data.eventCounts);
        setLogItems((prev) => (append ? [...prev, ...data.items] : data.items));
      } catch (err) {
        if (isAbortError(err)) return;
        console.error('Failed to fetch agent logs', err);
      } finally {
        if (!ac.signal.aborted) {
          setLoadingLogs(false);
          setLoadingMoreLogs(false);
        }
      }
    },
    [agentId, fromIso, toIso, logsEventType],
  );

  useEffect(() => {
    setLogsPage(1);
    void fetchLogs(1, false);
    return () => logsAbortRef.current?.abort();
  }, [fetchLogs]);

  useEffect(() => {
    if (logsPage > 1) void fetchLogs(logsPage, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logsPage]);

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node) return;
    const hasMore = logItems.length < logsTotal;
    if (!hasMore || loadingLogs || loadingMoreLogs) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingMoreRef.current) {
          loadingMoreRef.current = true;
          setLogsPage((prev) => prev + 1);
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [logItems.length, logsTotal, loadingLogs, loadingMoreLogs]);

  useEffect(() => {
    if (!loadingMoreLogs) loadingMoreRef.current = false;
  }, [loadingMoreLogs]);

  const openLeadInNewTab = (leadId: string | null) => {
    if (!leadId) return;
    window.open(`/dashboard/leads/${leadId}`, '_blank', 'noopener,noreferrer');
  };

  const openMetric = (metric: string, title: string, extra?: Partial<ReportDrill>) => {
    setDrill({ metric, title, fromIso, toIso, agentId, ...extra });
  };

  const getEventBadge = (type: string) => {
    const labelKey = LOG_FILTER_OPTIONS.find((o) => o.value === type)?.labelKey;
    const label = labelKey ? t(labelKey) : type;
    const definition = EVENT_DEFINITIONS[type] ? t(EVENT_DEFINITIONS[type]) : t('webSales.agentReports.activityEvent');

    const color =
      type === 'personal_ack'
        ? 'primary'
        : type === 'agent_replied'
          ? 'info'
          : type === 'guide_and_resume'
            ? 'primary'
            : type === 'ai_resumed'
              ? 'info'
              : type === 'system_task_churn'
                ? 'neutral'
                : type === 'auto_closed'
                  ? 'ink'
                  : type === 'task_completed'
                    ? 'success'
              : type === 'message_sent'
                ? 'primary'
                : type === 'update'
                  ? 'warning'
                  : 'neutral';

    return (
      <Tooltip label={definition} multiline w={260} withArrow position="top-start">
        <Badge color={color} variant={type === 'message_sent' || type === 'update' ? 'light' : 'filled'}>
          {label}
        </Badge>
      </Tooltip>
    );
  };

  const renderLogDetails = (item: AgentLogItem) => {
    if (item.eventType === 'personal_ack') {
      return (
        <Box>
          <Text size="xs" fw={700} c="primary.8">
            {t('webSales.agentReports.personalWaConfirm')}
          </Text>
          <Paper
            p="xs"
            mt={4}
            radius="xs"
            withBorder
            style={{
              borderLeft: '3px solid var(--mantine-color-primary-5)',
              backgroundColor: 'var(--mantine-color-primary-0)',
            }}
          >
            <Text size="sm" style={{ fontStyle: 'italic' }}>
              {item.personalReplyNote || t('webSales.agentReports.noNote')}
            </Text>
          </Paper>
        </Box>
      );
    }

    if (item.eventType === 'message_sent') {
      const sentBy = item.metadata?.sentBy;
      const isSystemSend = sentBy === 'system' || sentBy === 'system_agent';
      const senderLabel = item.metadata?.senderType === 'ai'
        ? t('webSales.agentReports.aiAgent')
        : isSystemSend
          ? t('webSales.agentReports.system')
          : t('webSales.agentReports.humanAgent');

      return (
        <Box>
          <Text size="xs" fw={700} c="primary.8">
            {t('webSales.agentReports.outgoing', { who: senderLabel })}
          </Text>
          <Text size="sm" mt={4} style={{ lineBreak: 'anywhere' }}>
            {item.metadata?.content}
          </Text>
        </Box>
      );
    }

    if (item.eventType === 'update') {
      return (
        <Box>
          <Text size="xs" fw={700} c="warning.8">
            {t('webSales.agentReports.typeLabel')}: {item.metadata?.activityType || t('webSales.agentReports.leadUpdated')}
          </Text>
          <Text size="sm" mt={4} c="dimmed">
            {item.metadata?.description}
          </Text>
        </Box>
      );
    }

    if (item.eventType === 'task_completed' || item.eventType === 'auto_closed' || item.eventType === 'system_task_churn') {
      const reasonLabel =
        item.eventType === 'system_task_churn'
          ? t('webSales.agentReports.staleChurn')
          : item.completedReason?.replace(/_/g, ' ') || t('webSales.agentReports.completedWord');
      return (
        <Text size="sm">
          {t('webSales.agentReports.taskType')}{' '}
          <Text span fw={600}>
            {item.taskType?.replace(/_/g, ' ') || t('webSales.agentReports.followUp')}
          </Text>
          {' '}
          — <Text span c="dimmed">{reasonLabel}</Text>
        </Text>
      );
    }

    return (
      <Text size="sm">
        {t('webSales.agentReports.taskType')}{' '}
        <Text span fw={600}>
          {item.taskType?.replace(/_/g, ' ') || t('webSales.agentReports.escalation')}
        </Text>
        . {t('webSales.agentReports.completedDot')}
      </Text>
    );
  };

  const selectedFilterCount =
    logsEventType === 'all'
      ? logEventCounts?.all ?? logsTotal
      : logEventCounts?.[logsEventType as keyof AgentLogEventCounts] ?? logsTotal;

  const selectedFilterKey = LOG_FILTER_OPTIONS.find((o) => o.value === logsEventType)?.labelKey;
  const selectedFilterLabel = selectedFilterKey ? t(selectedFilterKey) : t('webSales.agentReports.events');

  const hasMoreLogs = logItems.length < logsTotal;
  const filterOptions = buildFilterOptions(t, logEventCounts);

  return (
    <>
              <Card shadow="xs" radius="md" withBorder p="md">
                <Stack gap="md">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <div>
                      <Text size="xs" c="dimmed" tt="uppercase" fw={800}>{t('webSales.agentReports.viewingLogsFor')}</Text>
                      <Title order={3}>{selectedAgentName}</Title>
                      {summary && selectedAgentId && (() => {
                        const agent = summary.agents.find((a) => a.agentId === selectedAgentId);
                        if (!agent?.peakHours) return null;
                        return (
                          <Box mt="sm">
                            <PeakHoursHeatmap
                              hours={agent.peakHours}
                              activityByDay={agent.activityByDay}
                              title={t('webSales.agentReports.agentBusyHours', { name: agent.agentName })}
                              onHourClick={(hour) =>
                                openMetric('busy_hour', `${agent.agentName} · ${hour.toString().padStart(2, '0')}:00 ${tzLabel}`, {
                                  agentId: selectedAgentId,
                                  hour,
                                })
                              }
                              onDayClick={(day) =>
                                openMetric('busy_day', `${agent.agentName} · ${formatIstDateKey(day, 'DD MMM YYYY')}`, {
                                  agentId: selectedAgentId,
                                  day,
                                })
                              }
                            />
                          </Box>
                        );
                      })()}
                    </div>

                    <Group gap="xs" align="flex-end">
                      <Select
                        placeholder={t('webSales.agentReports.filterEventType')}
                        data={filterOptions}
                        value={logsEventType}
                        onChange={(val) => {
                          setLogsEventType(val || 'all');
                          setLogsPage(1);
                          setLogItems([]);
                        }}
                        w={{ base: '100%', xs: 220 }}
                        size="xs"
                      />
                      {logEventCounts && (
                        <Badge size="lg" variant="light" color="primary">
                          {selectedFilterCount} {selectedFilterLabel}
                        </Badge>
                      )}
                    </Group>
                  </Group>

                  {loadingLogs ? (
                    <Center py={100}>
                      <Loader size="md" />
                    </Center>
                  ) : logItems.length === 0 ? (
                    <Center py={100}>
                      <Stack gap="xs" align="center">
                        <Text c="dimmed">
                          {t('webSales.agentReports.noLogs', { type: selectedFilterLabel.toLowerCase() })}
                        </Text>
                        {logEventCounts && selectedFilterCount === 0 && logEventCounts.all > 0 && (
                          <Text size="xs" c="dimmed">
                            {t('webSales.agentReports.tryAllEvents', { n: logEventCounts.all })}
                          </Text>
                        )}
                      </Stack>
                    </Center>
                  ) : (
                    <Stack gap="md">
                      <ScrollArea h={550} offsetScrollbars type="auto">
                        <Stack gap="sm" pr="xs">
                          {logItems.map((item) => (
                            <Paper key={item.eventId} withBorder radius="md" p="md">
                              <Stack gap="xs">
                                <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                                  <Text size="sm" fw={600}>
                                    {formatInTimeZone(
                                      item.timestamp,
                                      'DD MMM YYYY, hh:mm A',
                                      reportTz,
                                    )}
                                  </Text>
                                  {getEventBadge(item.eventType)}
                                </Group>

                                <Group gap="xs" align="flex-start" wrap="nowrap">
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    {item.leadId ? (
                                      <Anchor
                                        component="button"
                                        type="button"
                                        size="sm"
                                        fw={700}
                                        onClick={() => openLeadInNewTab(item.leadId)}
                                        style={{ textAlign: 'left' }}
                                      >
                                        <Group gap={4} wrap="nowrap">
                                          <span>{item.leadName}</span>
                                          <IconExternalLink size={14} />
                                        </Group>
                                      </Anchor>
                                    ) : (
                                      <Text fw={700} size="sm">{item.leadName}</Text>
                                    )}
                                    {item.customerPhone && (
                                      <Text size="xs" c="dimmed">{item.customerPhone}</Text>
                                    )}
                                  </div>
                                </Group>

                                {renderLogDetails(item)}
                              </Stack>
                            </Paper>
                          ))}

                          <div ref={loadMoreRef} style={{ height: 8 }} />

                          {loadingMoreLogs && (
                            <Center py="md">
                              <Loader size="sm" />
                            </Center>
                          )}
                        </Stack>
                      </ScrollArea>

                      <Divider />
                      <Group justify="space-between" align="center">
                        <Text size="xs" c="dimmed">
                          {t('webSales.agentReports.showingLogs', { shown: logItems.length, total: logsTotal, type: selectedFilterLabel.toLowerCase() })}
                          {hasMoreLogs ? ` — ${t('webSales.agentReports.scrollMore')}` : ''}
                        </Text>
                      </Group>
                    </Stack>
                  )}
                </Stack>
              </Card>
      <ReportDetailsModal drill={drill} onClose={() => setDrill(null)} />
    </>
  );
}
