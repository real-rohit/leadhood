'use client';

import React, { useEffect, useState, useCallback } from 'react';
import {
  Title,
  Text,
  Card,
  Group,
  Stack,
  Badge,
  Table,
  ActionIcon,
  Collapse,
  Code,
  ScrollArea,
  ThemeIcon,
  SimpleGrid,
  Grid,
  Pagination,
  Loader,
  Center,
} from '@mantine/core';

import { DatePickerInput } from '@mantine/dates';
import {
  IconRobot,
  IconCoins,
  IconBolt,
  IconChevronDown,
  IconChevronUp,
  IconCalendar,
  IconCalculator,
  IconDatabase,
  IconMessage,
  IconShieldCheck,
} from '@tabler/icons-react';
import getSocket from '@/utils/socket';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';
import dayjs from 'dayjs';
import '@mantine/dates/styles.css';
import { useT } from '@/i18n/app';
import { toolLabel } from '@/utils/tool-label';
import { useCreditText } from '@/utils/ai-credits-rate';

interface AIUsageLog {
  id: string;
  operationType: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costEstimate: string;
  latencyMs: number;
  createdAt: string;
  cacheCreatedTokens?: number;
  service?: string | null;
  finishReason?: string | null;
  language?: string | null;
  effort?: string | null;
  leadId?: string | null;
  metadata?: {
    prompt: any;
    response: any;
    effort?: string;
  };
}

interface OperationRow {
  operation: string;
  service: string | null;
  count: number;
  percentage: number;
  totalTokens: number;
  promptTokens: number;
  cachedTokens: number;
  cacheCreatedTokens: number;
  cacheHitPct: number | null;
  cacheWritePct: number | null;
  cost: number;
  costPerCall: number;
  costSharePct: number | null;
  avgLatency: number;
}

interface ModelRow {
  provider: string;
  model: string;
  count: number;
  totalTokens: number;
  promptTokens: number;
  cachedTokens: number;
  cacheCreatedTokens: number;
  cacheHitPct: number | null;
  cacheWritePct: number | null;
  cost: number;
  costSharePct: number | null;
  avgLatency: number;
}

interface MonitoringStats {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheCreatedTokens?: number;
  cacheHitPct?: number | null;
  cacheWritePct?: number | null;
  avgLatency: number;
  totalCost: number;
  totalRequests: number;
  totalCalls?: number;
  sentAiReplies?: number;
  replyCost?: number;
  costPerSentReply?: number | null;
  breakdown?: OperationRow[];
  byModel?: ModelRow[];
  /** R6 sales guard hits in the range, per guard (price-floor, binding-phrase, human-claim, ...). */
  guardTotal?: number;
  guards?: Record<string, { shadow: number; enforce: number }>;
}

const CUT_OFF_REASONS = new Set(['length', 'max_tokens', 'MAX_TOKENS']);

const fmtPct = (v: number | null | undefined, dash: string) =>
  v == null ? dash : `${v.toFixed(1)}%`;

export default function LiveAIUsagePage() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  // Date Range State
  const [dateRange, setDateRange] = useState<[Date | null, Date | null]>([
    dayjs().subtract(7, 'days').toDate(),
    dayjs().toDate(),
  ]);

  // Aggregate Stats State
  const [stats, setStats] = useState<MonitoringStats>({
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    avgLatency: 0,
    totalCost: 0,
    totalRequests: 0,
  });

  // Logs and Pagination State
  const [logs, setLogs] = useState<AIUsageLog[]>([]);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const limit = 50;

  const { isAuthenticated } = useAuthStore();

  const toggleRow = (id: string) => {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const fetchStatsAndLogs = useCallback(async () => {
    if (!dateRange[0] || !dateRange[1]) return;
    
    setLoading(true);
    try {
      const startDateStr = new Date(dateRange[0]).toISOString();
      const endDateStr = new Date(dateRange[1]).toISOString();

      // Fetch Stats
      const statsRaw = await api.get<MonitoringStats>(`/ai/monitoring`, {
        startDate: startDateStr,
        endDate: endDateStr
      });
      // Zero for any number the answer leaves out: a missing total crashed the whole page.
      const statsData: MonitoringStats = {
        totalTokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        avgLatency: 0,
        totalCost: 0,
        totalRequests: 0,
        ...(statsRaw && typeof statsRaw === 'object' && !Array.isArray(statsRaw) ? statsRaw : {}),
      };
      setStats(statsData);

      // Fetch Logs
      const offset = (page - 1) * limit;
      const logsData = await api.get<{ logs: AIUsageLog[]; total: number }>(`/ai/logs`, { 
        startDate: startDateStr, 
        endDate: endDateStr, 
        limit, 
        offset 
      });
      setLogs(Array.isArray(logsData?.logs) ? logsData.logs : []);
      setTotalPages(Math.ceil((logsData?.total || 0) / limit));
      
      setStats(() => ({
        ...statsData,
        totalRequests: logsData?.total || 0,
      }));
    } catch (err) {
      console.error('Failed to fetch AI usage data', err);
    } finally {
      setLoading(false);
    }
  }, [dateRange, page]);

  useEffect(() => {
    if (isAuthenticated) {
      fetchStatsAndLogs();
    }
  }, [isAuthenticated, fetchStatsAndLogs]);

  useEffect(() => {
    if (isAuthenticated) {
      const socket = getSocket();

      const handleUpdate = (payload: { organizationId: string; log: AIUsageLog }) => {
        // If we are on the first page and viewing today's data, prepend it to the list
        if (page === 1 && (!dateRange[1] || dayjs().isSame(dateRange[1], 'day'))) {
          setLogs((prev) => [payload.log, ...prev].slice(0, limit));
        }
        
        // Always increment the total stats live!
        setStats((prev) => ({
          ...prev,
          totalTokens: prev.totalTokens + payload.log.totalTokens,
          promptTokens: prev.promptTokens + payload.log.promptTokens,
          completionTokens: prev.completionTokens + payload.log.completionTokens,
          cachedTokens: (prev.cachedTokens || 0) + (payload.log.cachedTokens || 0),
          totalCost: prev.totalCost + parseFloat(payload.log.costEstimate),
          totalRequests: prev.totalRequests + 1,
        }));
      };

      socket.on('ai_usage_update', handleUpdate);

      return () => {
        socket.off('ai_usage_update', handleUpdate);
      };
    }
  }, [isAuthenticated, page, dateRange]);

  return (
    <Stack gap="lg" w="100%">
      <Group justify="space-between">
        <div>
          <Title order={2}>{t('webSales.aiMetrics.title')}</Title>
          <Text c="dimmed">{t('webSales.aiMetrics.intro')}</Text>
        </div>
        <DatePickerInput
          type="range"
          leftSection={<IconCalendar size={16} />}
          placeholder={t('webSales.aiMetrics.selectRange')}
          value={dateRange}
          onChange={(val) => setDateRange(val as [Date | null, Date | null])}
          clearable={false}
          maxDate={new Date()}
          allowSingleDateInRange={true}
          w={300}
        />
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="info">
              <IconRobot size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webSales.aiMetrics.totalTokens')}</Text>
              <Text size="xl" fw={700} truncate>{stats.totalTokens?.toLocaleString() || 0}</Text>
              <Text size="xs" c="dimmed">
                {t('webSales.aiMetrics.inOutCached', { in: stats.promptTokens?.toLocaleString() || 0, out: stats.completionTokens?.toLocaleString() || 0, cached: (stats.cachedTokens || 0).toLocaleString() })}
              </Text>
            </div>
          </Group>
        </Card>
        
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="primary">
              <IconCalculator size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webSales.aiMetrics.avgTokens')}</Text>
              <Text size="xl" fw={700} truncate>
                {stats.totalRequests > 0 ? Math.round(stats.totalTokens / stats.totalRequests).toLocaleString() : 0}
              </Text>
            </div>
          </Group>
        </Card>
        
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="primary">
              <IconBolt size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webSales.aiMetrics.avgLatency')}</Text>
              <Text size="xl" fw={700} truncate>{stats.avgLatency}ms</Text>
            </div>
          </Group>
        </Card>
        
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="success">
              <IconCoins size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webSales.aiMetrics.totalSpending')}</Text>
              <Text size="xl" fw={700} c="danger" truncate>{creditSpent(stats.totalCost)}</Text>
            </div>
          </Group>
        </Card>

        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="caution">
              <IconShieldCheck size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webSales.aiMetrics.guardHits')}</Text>
              <Text size="xl" fw={700} truncate>{stats.guardTotal ?? 0}</Text>
              <Text size="xs" c="dimmed" lineClamp={3}>
                {Object.entries(stats.guards || {})
                  .map(([k, v]) => `${k} ${v.enforce}/${v.shadow}`)
                  .join(' · ') || t('webSales.aiMetrics.guardHitsNone')}
              </Text>
            </div>
          </Group>
        </Card>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="success">
              <IconDatabase size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webAi.metrics.cacheHit')}</Text>
              <Text size="xl" fw={700} truncate>{fmtPct(stats.cacheHitPct, t('webAi.metrics.noData'))}</Text>
              <Text size="xs" c="dimmed">{t('webAi.metrics.cacheHitHelp')}</Text>
            </div>
          </Group>
        </Card>
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="warning">
              <IconDatabase size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webAi.metrics.cacheWrite')}</Text>
              <Text size="xl" fw={700} truncate>{fmtPct(stats.cacheWritePct, t('webAi.metrics.noData'))}</Text>
              <Text size="xs" c="dimmed">{t('webAi.metrics.cacheWriteHelp')}</Text>
            </div>
          </Group>
        </Card>
        <Card shadow="sm" radius="md" withBorder>
          <Group wrap="nowrap">
            <ThemeIcon size="xl" radius="md" variant="light" color="info">
              <IconMessage size={24} />
            </ThemeIcon>
            <div style={{ overflow: 'hidden' }}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} lineClamp={2}>{t('webAi.metrics.costPerReply')}</Text>
              <Text size="xl" fw={700} truncate>
                {stats.costPerSentReply == null ? t('webAi.metrics.noData') : creditSpent(stats.costPerSentReply)}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webAi.metrics.costPerReplyHelp', { replies: (stats.sentAiReplies || 0).toLocaleString(), cost: creditSpent(stats.replyCost || 0) })}
              </Text>
            </div>
          </Group>
        </Card>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Card shadow="sm" radius="md" withBorder p={0}>
          <Text fw={600} p="md" pb="xs">{t('webAi.metrics.byOperation')}</Text>
          <ScrollArea h={320}>
            <Table stickyHeader verticalSpacing="xs" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSales.aiMetrics.operation')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.calls')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.cacheHit')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.cacheWrite')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.cost')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.costPerCall')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.share')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(stats.breakdown || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={7}>
                      <Text ta="center" c="dimmed" py="md">{t('webSales.aiMetrics.empty')}</Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  (stats.breakdown || []).map((row) => (
                    <Table.Tr key={row.operation}>
                      <Table.Td>
                        <Group gap={6} wrap="wrap">
                          <Text size="sm" title={row.operation}>{toolLabel(row.operation)}</Text>
                          {row.service && <Badge size="xs" variant="light" color="neutral" tt="none" title={row.service} style={{ maxWidth: 'none', flexShrink: 0 }}>{toolLabel(row.service)}</Badge>}
                        </Group>
                      </Table.Td>
                      <Table.Td><Text size="sm">{row.count.toLocaleString()}</Text></Table.Td>
                      <Table.Td><Text size="sm">{fmtPct(row.cacheHitPct, '—')}</Text></Table.Td>
                      <Table.Td><Text size="sm">{fmtPct(row.cacheWritePct, '—')}</Text></Table.Td>
                      <Table.Td><Text size="sm" fw={600}>{creditSpent(row.cost)}</Text></Table.Td>
                      <Table.Td><Text size="sm">{creditSpent(row.costPerCall)}</Text></Table.Td>
                      <Table.Td><Text size="sm" c="dimmed">{fmtPct(row.costSharePct, '—')}</Text></Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Card>
        <Card shadow="sm" radius="md" withBorder p={0}>
          <Text fw={600} p="md" pb="xs">{t('webAi.metrics.byModel')}</Text>
          <ScrollArea h={320}>
            <Table stickyHeader verticalSpacing="xs" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSales.aiMetrics.model')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.calls')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.cacheHit')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.cacheWrite')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.avgLatency')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.cost')}</Table.Th>
                  <Table.Th>{t('webAi.metrics.share')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(stats.byModel || []).length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={7}>
                      <Text ta="center" c="dimmed" py="md">{t('webSales.aiMetrics.empty')}</Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  (stats.byModel || []).map((row) => (
                    <Table.Tr key={`${row.provider}:${row.model}`}>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Badge variant="dot" color="primary" size="sm">{row.provider}</Badge>
                          <Text size="sm">{row.model}</Text>
                        </Group>
                      </Table.Td>
                      <Table.Td><Text size="sm">{row.count.toLocaleString()}</Text></Table.Td>
                      <Table.Td><Text size="sm">{fmtPct(row.cacheHitPct, '—')}</Text></Table.Td>
                      <Table.Td><Text size="sm">{fmtPct(row.cacheWritePct, '—')}</Text></Table.Td>
                      <Table.Td><Text size="sm">{row.avgLatency}ms</Text></Table.Td>
                      <Table.Td><Text size="sm" fw={600}>{creditSpent(row.cost)}</Text></Table.Td>
                      <Table.Td><Text size="sm" c="dimmed">{fmtPct(row.costSharePct, '—')}</Text></Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Card>
      </SimpleGrid>

      <Card shadow="sm" radius="md" withBorder p={0}>
        <ScrollArea h={600}>
          {loading ? (
            <Center h={400}>
              <Loader />
            </Center>
          ) : (
            <Table stickyHeader verticalSpacing="sm" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th />
                  <Table.Th>{t('app.time')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.operation')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.provider')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.model')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.tokens')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.latency')}</Table.Th>
                  <Table.Th>{t('webSales.aiMetrics.cost')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {logs.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={8}>
                      <Text ta="center" c="dimmed" py="xl">
                        {t('webSales.aiMetrics.empty')}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  logs.map((log) => (
                    <React.Fragment key={log.id}>
                      <Table.Tr>
                        <Table.Td>
                          <ActionIcon variant="subtle" onClick={() => toggleRow(log.id)}>
                            {expandedRows[log.id] ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                          </ActionIcon>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{dayjs(log.createdAt).format('MMM D, HH:mm:ss')}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge variant="light" color="primary">{log.operationType}</Badge>
                        </Table.Td>
                        <Table.Td>
                          <Badge variant="dot" color="primary">{log.provider}</Badge>
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4} wrap="nowrap">
                            <Badge variant="outline" color="info">{log.model}</Badge>
                            {(log.effort || log.metadata?.effort) && (
                              <Badge variant="light" color="neutral" size="xs">{t('webAi.metrics.effort', { effort: log.effort || log.metadata?.effort || '' })}</Badge>
                            )}
                            {log.language && <Badge variant="light" color="neutral" size="xs">{log.language}</Badge>}
                            {log.finishReason && CUT_OFF_REASONS.has(log.finishReason) && (
                              <Badge variant="filled" color="warning" size="xs">{t('webAi.metrics.cutOff')}</Badge>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group gap="xs">
                            <Text size="sm" fw={500}>{log.totalTokens}</Text>
                             <Text size="xs" c="dimmed">
                               ({t('webSales.aiMetrics.inOutCached', { in: log.promptTokens, out: log.completionTokens, cached: log.cachedTokens || 0 })}
                               {(log.cacheCreatedTokens || 0) > 0 ? ` / ${t('webAi.metrics.cacheWrote', { n: log.cacheCreatedTokens || 0 })}` : ''})
                             </Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{log.latencyMs}ms</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm" fw={600} c="danger.5">{creditSpent(log.costEstimate)}</Text>
                        </Table.Td>
                      </Table.Tr>
                      <Table.Tr>
                        <Table.Td colSpan={8} p={0}>
                          <Collapse expanded={expandedRows[log.id]}>
                            <Grid m="md">
                              <Grid.Col span={6}>
                                <Text size="sm" fw={600} mb="xs">{t('webSales.aiMetrics.inputPrompt')}</Text>
                                <ScrollArea h={300} type="auto" offsetScrollbars>
                                  {log.metadata?.prompt?.trimmed && (
                                    <Text size="xs" c="dimmed" mb="xs">{t('webAi.metrics.promptTrimmed', { bytes: log.metadata.prompt.length?.toLocaleString?.() ?? '' })}</Text>
                                  )}
                                  <Code block w="100%" color="ink.6" style={{ whiteSpace: 'pre-wrap', color: 'var(--mantine-color-neutral-3)' }}>
                                    {log.metadata?.prompt ? (log.metadata.prompt.trimmed ? log.metadata.prompt.head : JSON.stringify(log.metadata.prompt, null, 2)) : t('webSales.aiMetrics.noPrompt')}
                                  </Code>
                                </ScrollArea>
                              </Grid.Col>
                              <Grid.Col span={6}>
                                <Text size="sm" fw={600} mb="xs">{t('webSales.aiMetrics.outputResponse')}</Text>
                                <ScrollArea h={300} type="auto" offsetScrollbars>
                                  <Code block w="100%" color="ink.6" style={{ whiteSpace: 'pre-wrap', color: 'var(--mantine-color-primary-3)' }}>
                                    {log.metadata?.response ? JSON.stringify(log.metadata.response, null, 2) : t('webSales.aiMetrics.noResponse')}
                                  </Code>
                                </ScrollArea>
                              </Grid.Col>
                            </Grid>
                          </Collapse>
                        </Table.Td>
                      </Table.Tr>
                    </React.Fragment>
                  ))
                )}
              </Table.Tbody>
            </Table>
          )}
        </ScrollArea>
        {!loading && totalPages > 1 && (
          <Group justify="center" p="md" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
            <Pagination total={totalPages} value={page} onChange={setPage} />
          </Group>
        )}
      </Card>
    </Stack>
  );
}
