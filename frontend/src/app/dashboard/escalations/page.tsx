'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Divider,
  Drawer,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
  Box,
  Modal,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import {
  IconMessage,
  IconUser,
  IconTimeline,
  IconAlertTriangle,
  IconX,
  IconBellRinging,
  IconChecklist,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { usePermissions } from '@/hooks/usePermissions';
import {
  ESCALATION_CATEGORY_COLORS,
  ESCALATION_CATEGORY_LABELS,
  type EscalationCategory,
} from '@/types/escalation';
import { useT, type AppKey, type AppT } from '@/i18n/app';

type SlaIssue = {
  type: string;
  label: string;
  overdueMinutes: number;
  detail: string;
};

type EscalationRow = {
  leadId: string;
  conversationId: string;
  leadName: string;
  customerPhone?: string;
  aiStatus: string;
  status: string;
  why: string;
  category: string | null;
  categoryLabel: string;
  assignedTo: string;
  assignedUserId?: string | null;
  pausedSince: string | null;
  customerWaiting: string | null;
  customerWaitingAt: string | null;
  lastAgentReply: string | null;
  lastAgentReplyAt: string | null;
  agentAction: string;
  customerMsgsSincePause: number;
  agentMsgsSincePause: number;
  stageName: string | null;
  leadSummary: { label: string; value: string; fullWidth?: boolean }[];
  slaBreached?: boolean;
  slaCritical?: boolean;
  slaResumeReminder?: boolean;
  primarySlaLabel?: string | null;
  slaIssues?: SlaIssue[];
  openTask?: {
    id: string;
    status: string;
    dueAt: string | null;
    isOverdue: boolean;
    priority: string;
  } | null;
};

type EscalationCounts = {
  needs_agent: number;
  agent_engaged: number;
  all_paused: number;
};

type FilterMeta = {
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  slaBreachInTab: number;
};

type Summary = {
  openNow: number;
  needsAgent: number;
  todayNew: number;
  todayFixed: number;
  avgFirstReplyMinutes: number | null;
  counts?: EscalationCounts;
};

type EscalationsListResponse = {
  items: EscalationRow[];
  counts: EscalationCounts;
  filterMeta?: FilterMeta;
};

type StatusFilter = 'needs_agent' | 'agent_engaged' | 'all';

type SortOption =
  | 'worst_first'
  | 'paused_longest'
  | 'customer_msgs'
  | 'sla_overdue'
  | 'paused_newest';

type EscalationTimelineEvent = {
  at: string;
  title: string;
  detail?: string;
};

type EscalationTimelineResponse = {
  leadId: string;
  leadName: string;
  conversationId: string;
  aiStatus?: string;
  timeline: EscalationTimelineEvent[];
};

type OrgMember = { id: string; name: string };

const SORT_OPTIONS: { value: SortOption; label: AppKey }[] = [
  { value: 'worst_first', label: 'webSales.escalations.sortWorst' },
  { value: 'sla_overdue', label: 'webSales.escalations.sortSla' },
  { value: 'paused_longest', label: 'webSales.escalations.sortLongest' },
  { value: 'customer_msgs', label: 'webSales.escalations.sortCustomerMsgs' },
  { value: 'paused_newest', label: 'webSales.escalations.sortNewest' },
];

const CATEGORY_OPTIONS = Object.entries(ESCALATION_CATEGORY_LABELS).map(
  ([value, label]) => ({ value, label }),
);

function buildListParams(input: {
  statusFilter: StatusFilter;
  assigneeId: string | null;
  category: string | null;
  slaOnly: boolean;
  dateFrom: Date | null;
  dateTo: Date | null;
  sort: SortOption;
  page: number;
}) {
  const params: Record<string, string | number | boolean> = {
    status: input.statusFilter,
    sort: input.sort,
    page: input.page,
    limit: 20,
  };
  if (input.assigneeId) params.assignee = input.assigneeId;
  if (input.category) params.category = input.category;
  if (input.slaOnly) params.slaBreached = true;
  if (input.dateFrom) params.from = input.dateFrom.toISOString();
  if (input.dateTo) {
    const end = new Date(input.dateTo);
    end.setHours(23, 59, 59, 999);
    params.to = end.toISOString();
  }
  return params;
}

function tabCount(
  counts: EscalationCounts | undefined,
  key: keyof EscalationCounts,
  loading: boolean,
) {
  if (loading) return '…';
  return counts?.[key] ?? 0;
}

const STATUS_COLORS: Record<string, string> = {
  needs_agent: 'danger',
  agent_engaged: 'caution',
  ai_resumed: 'success',
  lead_closed: 'neutral',
};

const STATUS_LABELS: Record<string, AppKey> = {
  needs_agent: 'webSales.escalations.stNeedsAgent',
  agent_engaged: 'webSales.escalations.stAgentEngaged',
  ai_resumed: 'webSales.escalations.stAiResumed',
  lead_closed: 'webSales.escalations.stClosed',
};

const AGENT_ACTION_LABELS: Record<string, AppKey> = {
  none: 'webSales.escalations.actNone',
  replied: 'webSales.escalations.actReplied',
  hint: 'webSales.escalations.actHint',
  note: 'webSales.escalations.actNote',
};

function relativeTime(t: AppT, iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return t('webSales.escalations.mAgo', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 48) return t('webSales.escalations.hAgo', { n: hours });
  return t('webSales.escalations.dAgo', { n: Math.floor(hours / 24) });
}

function InfoBlock({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Box style={{ flex: 1, minWidth: 0 }}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={4}>
        {label}
      </Text>
      {children}
    </Box>
  );
}

function LeadSummarySection({
  items,
}: {
  items: { label: string; value: string; fullWidth?: boolean }[];
}) {
  const { t } = useT();
  const shortItems = items.filter((item) => !item.fullWidth);
  const longItems = items.filter((item) => item.fullWidth);

  return (
    <Box mb="sm">
      <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={6}>
        {t('webSales.escalations.leadSummary')}
      </Text>
      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webSales.escalations.noQualification')}
        </Text>
      ) : (
        <Stack gap="sm">
          {shortItems.length > 0 && (
            <Group gap="xs" wrap="wrap" align="flex-start">
              {shortItems.map((item) => (
                <Box
                  key={`${item.label}-${item.value}`}
                  px="sm"
                  py={6}
                  style={{
                    borderRadius: 8,
                    border: '1px solid var(--color-border-default)',
                    background: 'var(--color-bg-subtle)',
                    maxWidth: '100%',
                  }}
                >
                  <Text size="xs" c="dimmed" fw={600} mb={2}>
                    {item.label}
                  </Text>
                  <Text
                    size="sm"
                    style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                  >
                    {item.value}
                  </Text>
                </Box>
              ))}
            </Group>
          )}
          {longItems.map((item) => (
            <Box
              key={`${item.label}-${item.value}`}
              p="sm"
              style={{
                borderRadius: 8,
                border: '1px solid var(--color-border-default)',
                background: 'var(--color-bg-subtle)',
              }}
            >
              <Text size="xs" c="dimmed" fw={700} mb={4}>
                {item.label}
              </Text>
              <Text
                size="sm"
                style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.55 }}
              >
                {item.value}
              </Text>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

export default function EscalationsPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  // Cached numbers belong to one org: switching org must refetch, not show the old org's data.
  const orgKey = userProfile?.organizationId ?? null;
  const { canReassign, isDefaultEscalationAgent } = usePermissions();
  // Agents only see escalations assigned to them; assignee controls are hidden.
  const isAgent = userProfile?.role === 'agent';
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [lostTarget, setLostTarget] = useState<EscalationRow | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('needs_agent');
  const [slaOnly, setSlaOnly] = useState(false);
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState<Date | null>(null);
  const [dateTo, setDateTo] = useState<Date | null>(null);
  const [sort, setSort] = useState<SortOption>('worst_first');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<EscalationRow[]>([]);

  const listParams = useMemo(
    () =>
      buildListParams({
        statusFilter,
        assigneeId,
        category,
        slaOnly,
        dateFrom,
        dateTo,
        sort,
        page,
      }),
    [statusFilter, assigneeId, category, slaOnly, dateFrom, dateTo, sort, page],
  );

  const resetPagination = () => setPage(1);

  useEffect(() => {
    resetPagination();
  }, [statusFilter, assigneeId, category, slaOnly, dateFrom, dateTo, sort]);

  const { data: members = [] } = useQuery<OrgMember[]>({
    queryKey: ['organization-members-escalations', orgKey],
    queryFn: () => api.get<OrgMember[]>('/organizations/members'),
    enabled: !isAgent,
  });

  // The default escalation agent distributes to colleagues, but cannot read the
  // full members list, so it fetches the agent-only roster instead.
  const { data: assignableAgents = [] } = useQuery<
    { id: string; name: string }[]
  >({
    queryKey: ['assignable-agents-escalations', orgKey],
    queryFn: () =>
      api.get<{ id: string; name: string }[]>(
        '/organizations/assignable-agents',
      ),
    enabled: isDefaultEscalationAgent,
  });

  const assignOptions = isAgent
    ? assignableAgents.map((a) => ({ value: a.id, label: a.name }))
    : members.map((m) => ({ value: m.id, label: m.name }));

  const { data: summary, isLoading: summaryLoading } = useQuery<Summary>({
    queryKey: ['escalationsSummary', orgKey],
    queryFn: () => api.get('/admin/escalations/summary'),
  });

  const markLostMutation = useMutation({
    mutationFn: (leadId: string) =>
      api.post(`/admin/escalations/${leadId}/mark-lost`),
    onSuccess: () => {
      notifications.show({
        title: t('webSales.escalations.markedLost'),
        message: t('webSales.escalations.markedLostMsg'),
        color: 'neutral',
      });
      setLostTarget(null);
      queryClient.invalidateQueries({ queryKey: ['escalationsSummary'] });
      queryClient.invalidateQueries({ queryKey: ['escalationsList'] });
    },
    onError: () => {
      notifications.show({
        title: t('webSales.escalations.markLostFailed'),
        message: t('webSales.escalations.markLostFailedMsg'),
        color: 'danger',
      });
    },
  });

  const assignAgentMutation = useMutation({
    mutationFn: ({
      leadId,
      assignedUserId,
    }: {
      leadId: string;
      assignedUserId: string;
    }) =>
      api.patch<{ assignedTo: string; message: string }>(
        `/admin/escalations/${leadId}/assign`,
        { assignedUserId },
      ),
    onSuccess: (res) => {
      notifications.show({
        title: t('webSales.escalations.agentAssigned'),
        message: res.message || t('webSales.escalations.assignedTo', { name: res.assignedTo }),
        color: 'primary',
      });
      queryClient.invalidateQueries({ queryKey: ['escalationsList'] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('webSales.escalations.assignFailed'),
        message: err.message || t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  const renotifyMutation = useMutation({
    mutationFn: (leadId: string) =>
      api.post<{ message: string; agentName?: string | null }>(
        `/admin/escalations/${leadId}/re-notify-agent`,
      ),
    onSuccess: (res) => {
      notifications.show({
        title: t('webSales.escalations.agentNotified'),
        message: res.message || t('webSales.escalations.agentNotifiedMsg'),
        color: 'primary',
      });
      queryClient.invalidateQueries({ queryKey: ['escalationTimeline'] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('webSales.escalations.notifyFailed'),
        message: err.message || t('webSales.escalations.notifyFailedMsg'),
        color: 'danger',
      });
    },
  });

  const { data: listData, isLoading: listLoading, isFetching } = useQuery<EscalationsListResponse>({
    queryKey: ['escalationsList', orgKey, listParams],
    queryFn: async () => {
      const qs = new URLSearchParams();
      Object.entries(listParams).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          qs.set(k, String(v));
        }
      });
      return api.get<EscalationsListResponse>(
        `/admin/escalations?${qs.toString()}`,
      );
    },
  });

  useEffect(() => {
    if (!listData?.items) return;
    if (page === 1) {
      setRows(listData.items);
    } else {
      setRows((prev) => {
        const ids = new Set(prev.map((r) => r.leadId));
        const merged = [...prev];
        for (const item of listData.items) {
          if (!ids.has(item.leadId)) merged.push(item);
        }
        return merged;
      });
    }
  }, [listData, page]);

  const counts = listData?.counts;
  const filterMeta = listData?.filterMeta;

  const { data: timeline, isLoading: timelineLoading } = useQuery({
    queryKey: ['escalationTimeline', selectedLeadId],
    queryFn: () =>
      api.get<EscalationTimelineResponse>(
        `/admin/escalations/${selectedLeadId}/timeline`,
      ),
    enabled: Boolean(selectedLeadId),
  });

  return (
    <Stack gap="lg" p="md">
      <Title order={2}>{t('webSales.escalations.title')}</Title>
      <Text c="dimmed" size="sm">
        {t('webSales.escalations.intro')}
      </Text>

      {summaryLoading ? (
        <Loader size="sm" />
      ) : (
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
          <Card withBorder padding="md" radius="md">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>{t('webSales.escalations.openNow')}</Text>
            <Text size="xl" fw={800} c="danger">{summary?.openNow ?? 0}</Text>
            <Text size="xs" c="dimmed">{t('webSales.escalations.aiStillPaused')}</Text>
          </Card>
          <Card withBorder padding="md" radius="md">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>{t('webSales.escalations.todayNew')}</Text>
            <Text size="xl" fw={800}>{summary?.todayNew ?? 0}</Text>
          </Card>
          <Card withBorder padding="md" radius="md">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>{t('webSales.escalations.todayActed')}</Text>
            <Text size="xl" fw={800} c="primary">{summary?.todayFixed ?? 0}</Text>
            <Text size="xs" c="dimmed">{t('webSales.escalations.todayActedHint')}</Text>
          </Card>
          <Card withBorder padding="md" radius="md">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>{t('webSales.escalations.avgFirstReply')}</Text>
            <Text size="xl" fw={800}>
              {summary?.avgFirstReplyMinutes != null
                ? (() => {
                    // 763 → "12h 43m": big minute counts are hard to read.
                    const total = Math.round(summary.avgFirstReplyMinutes);
                    if (total < 60) return t('webSales.escalations.nMin', { n: total });
                    if (total < 24 * 60) return t('webSales.escalations.hMin', { h: Math.floor(total / 60), m: total % 60 });
                    return t('webSales.escalations.dHour', { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60) });
                  })()
                : '—'}
            </Text>
            <Text size="xs" c="dimmed">{t('webSales.escalations.avgFirstReplyHint')}</Text>
          </Card>
        </SimpleGrid>
      )}

      <Group justify="space-between" align="flex-end" wrap="wrap">
        <SegmentedControl
          value={statusFilter}
          onChange={(v) => setStatusFilter(v as StatusFilter)}
          data={[
            {
              label: `${t('webSales.escalations.stNeedsAgent')} (${tabCount(counts, 'needs_agent', listLoading)})`,
              value: 'needs_agent',
            },
            {
              label: `${t('webSales.escalations.stAgentEngaged')} (${tabCount(counts, 'agent_engaged', listLoading)})`,
              value: 'agent_engaged',
            },
            {
              label: `${t('webSales.escalations.allPaused')} (${tabCount(counts, 'all_paused', listLoading)})`,
              value: 'all',
            },
          ]}
        />
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2, md: isAgent ? 4 : 5 }} spacing="sm">
        {!isAgent && (
          <Select
            label={t('webSales.escalations.assignedAgent')}
            placeholder={t('webSales.escalations.allAgents')}
            clearable
            searchable
            data={members.map((m) => ({ value: m.id, label: m.name }))}
            value={assigneeId}
            onChange={setAssigneeId}
          />
        )}
        <Select
          label={t('webSales.escalations.category')}
          placeholder={t('webSales.escalations.allCategories')}
          clearable
          data={CATEGORY_OPTIONS}
          value={category}
          onChange={setCategory}
        />
        <DateInput
          label={t('webSales.escalations.pausedFrom')}
          placeholder={t('webSales.escalations.startDate')}
          clearable
          value={dateFrom}
          onChange={(value) => setDateFrom(value ? new Date(value) : null)}
          popoverProps={{ withinPortal: true }}
        />
        <DateInput
          label={t('webSales.escalations.pausedUntil')}
          placeholder={t('webSales.escalations.endDate')}
          clearable
          value={dateTo}
          onChange={(value) => setDateTo(value ? new Date(value) : null)}
          popoverProps={{ withinPortal: true }}
        />
        <Select
          label={t('webSales.escalations.sortBy')}
          data={SORT_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
          value={sort}
          onChange={(v) => v && setSort(v as SortOption)}
        />
      </SimpleGrid>

      <Group justify="space-between" align="center" wrap="wrap">
        <Group gap="xs">
          <Button
            size="xs"
            variant={slaOnly ? 'filled' : 'light'}
            color="danger"
            leftSection={<IconAlertTriangle size={14} />}
            onClick={() => setSlaOnly((v) => !v)}
          >
            {slaOnly ? t('webSales.escalations.slaOnlyOn') : t('webSales.escalations.slaOnly')}
          </Button>
          {(assigneeId || category || dateFrom || dateTo || slaOnly) && (
            <Button
              size="xs"
              variant="subtle"
              onClick={() => {
                setAssigneeId(null);
                setCategory(null);
                setDateFrom(null);
                setDateTo(null);
                setSlaOnly(false);
              }}
            >
              {t('webSales.escalations.clearFilters')}
            </Button>
          )}
        </Group>
        <Text size="sm" c="dimmed">
          {listLoading && page === 1
            ? t('app.loading')
            : filterMeta
              ? `${t('webSales.escalations.showingOf', { shown: rows.length, total: filterMeta.total })}${
                  filterMeta.slaBreachInTab > 0
                    ? ` · ${t('webSales.escalations.nSlaInTab', { n: filterMeta.slaBreachInTab })}`
                    : ''
                }`
              : ''}
        </Text>
      </Group>

      {listLoading ? (
        <Loader size="sm" />
      ) : rows.length === 0 ? (
        <Card withBorder padding="xl" radius="md">
          <Text size="sm" c="dimmed" ta="center">
            {t('webSales.escalations.empty')}
          </Text>
        </Card>
      ) : (
        <Stack gap="md">
          {rows.map((row) => {
            const cat = row.category as EscalationCategory | null;
            const catColor = cat ? ESCALATION_CATEGORY_COLORS[cat] : 'neutral';

            return (
              <Card key={row.leadId} withBorder padding="md" radius="md">
                <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
                  <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={700} size="lg" truncate>
                        {row.leadName || row.customerPhone || t('webSales.leads.unknownLead')}
                      </Text>
                      <Badge color={STATUS_COLORS[row.status] || 'neutral'} variant="filled">
                        {STATUS_LABELS[row.status] ? t(STATUS_LABELS[row.status]) : row.status}
                      </Badge>
                      {row.categoryLabel && (
                        <Badge color={catColor} variant="light">
                          {row.categoryLabel}
                        </Badge>
                      )}
                      {row.slaCritical && (
                        <Badge color="danger" variant="filled">
                          {t('webSales.escalations.critical')}
                        </Badge>
                      )}
                      {row.slaBreached && !row.slaCritical && (
                        <Badge color="danger" variant="light">
                          {t('webSales.escalations.slaBreach')}
                        </Badge>
                      )}
                      {row.slaResumeReminder && (
                        <Badge color="caution" variant="light">
                          {t('webSales.escalations.resumeAi')}
                        </Badge>
                      )}
                      {row.openTask && (
                        <Badge
                          color={row.openTask.isOverdue ? 'danger' : 'primary'}
                          variant={row.openTask.isOverdue ? 'filled' : 'light'}
                        >
                          {row.openTask.isOverdue ? t('webSales.escalations.taskOverdue') : t('webSales.escalations.taskOpen')}
                        </Badge>
                      )}
                    </Group>
                    <Group gap="sm" align="center" wrap="wrap">
                      <Group gap={6} align="center">
                        <Text size="sm" c="dimmed">
                          {t('webSales.escalations.assigned')}
                        </Text>
                        {!canReassign ? (
                          <Text size="sm" fw={600}>
                            {row.assignedTo || t('webSales.escalations.you')}
                          </Text>
                        ) : (
                          <Select
                            size="xs"
                            searchable
                            placeholder={t('webSales.escalations.pickAgent')}
                            data={assignOptions}
                            value={row.assignedUserId || null}
                            onChange={(v) => {
                              if (v) {
                                assignAgentMutation.mutate({
                                  leadId: row.leadId,
                                  assignedUserId: v,
                                });
                              }
                            }}
                            disabled={
                              assignAgentMutation.isPending &&
                              assignAgentMutation.variables?.leadId === row.leadId
                            }
                            styles={{ root: { minWidth: 180 } }}
                          />
                        )}
                      </Group>
                      <Text size="sm" c="dimmed">
                        {row.stageName ? t('webSales.escalations.stageIs', { name: row.stageName }) : ''}
                        {row.pausedSince
                          ? `${row.stageName ? ' · ' : ''}${t('webSales.escalations.pausedAgo', { ago: relativeTime(t, row.pausedSince) })}`
                          : ''}
                      </Text>
                    </Group>
                  </Stack>
                </Group>

                <Box
                  p="sm"
                  mb="sm"
                  style={{
                    borderRadius: 8,
                    background: 'var(--color-bg-subtle)',
                    border: '1px solid var(--color-border-default)',
                  }}
                >
                  <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={4}>
                    {t('webSales.escalations.whyPaused')}
                  </Text>
                  <Text size="sm" style={{ lineHeight: 1.5 }}>
                    {row.why}
                  </Text>
                </Box>

                <LeadSummarySection items={row.leadSummary || []} />

                {(row.primarySlaLabel || (row.slaIssues?.length ?? 0) > 0) && (
                  <Box
                    p="sm"
                    mb="sm"
                    style={{
                      borderRadius: 8,
                      background: 'color-mix(in srgb, var(--mantine-color-danger-6) 8%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--mantine-color-danger-6) 25%, transparent)',
                    }}
                  >
                    <Text size="xs" c="danger.7" tt="uppercase" fw={700} mb={4}>
                      SLA
                    </Text>
                    {row.primarySlaLabel && (
                      <Text size="sm" fw={700} c="danger.7" mb={4}>
                        {row.primarySlaLabel}
                      </Text>
                    )}
                    <Stack gap={4}>
                      {(row.slaIssues || []).map((issue) => (
                        <Text key={`${issue.type}-${issue.label}`} size="xs" c="dimmed">
                          {issue.detail}
                        </Text>
                      ))}
                    </Stack>
                  </Box>
                )}

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mb="md">
                  <InfoBlock label={t('webSales.escalations.customerSincePause')}>
                    <Text size="sm" fw={600}>
                      {t('webSales.escalations.nMessages', { n: row.customerMsgsSincePause })}
                    </Text>
                    {row.customerWaiting ? (
                      <>
                        <Text
                          size="sm"
                          fs="italic"
                          mt={4}
                          style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                        >
                          &ldquo;{row.customerWaiting}&rdquo;
                        </Text>
                        <Text size="xs" c="dimmed" mt={4}>
                          {t('webSales.escalations.lastMessageAgo', { ago: relativeTime(t, row.customerWaitingAt) })}
                        </Text>
                      </>
                    ) : (
                      <Text size="sm" c="dimmed" mt={4}>
                        {t('webSales.escalations.noCustomerMsg')}
                      </Text>
                    )}
                  </InfoBlock>

                  <InfoBlock label={t('webSales.escalations.agentAction')}>
                    <Text size="sm" fw={600}>
                      {AGENT_ACTION_LABELS[row.agentAction] ? t(AGENT_ACTION_LABELS[row.agentAction]) : row.agentAction}
                    </Text>
                    {row.lastAgentReply ? (
                      <>
                        <Text
                          size="sm"
                          mt={4}
                          style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                        >
                          &ldquo;{row.lastAgentReply}&rdquo;
                        </Text>
                        <Text size="xs" c="dimmed" mt={4}>
                          {t('webSales.escalations.repliedAgo', { ago: relativeTime(t, row.lastAgentReplyAt) })}
                        </Text>
                      </>
                    ) : row.agentAction === 'none' ? (
                      <Text size="sm" c="danger.7" mt={4}>
                        {t('webSales.escalations.noCompanyReply')}
                      </Text>
                    ) : null}
                  </InfoBlock>
                </SimpleGrid>

                <Divider mb="sm" />

                <Group gap="xs" wrap="wrap">
                  <Button
                    size="xs"
                    variant="light"
                    color="primary"
                    leftSection={<IconChecklist size={14} />}
                    onClick={() => router.push('/dashboard/tasks')}
                  >
                    {row.openTask ? t('webSales.escalations.openTask') : t('webSales.escalations.tasks')}
                  </Button>
                  <Button
                    size="xs"
                    variant="light"
                    color="warning"
                    leftSection={<IconBellRinging size={14} />}
                    loading={
                      renotifyMutation.isPending &&
                      renotifyMutation.variables === row.leadId
                    }
                    onClick={() => renotifyMutation.mutate(row.leadId)}
                  >
                    {t('webSales.escalations.notifyAgent')}
                  </Button>
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconTimeline size={14} />}
                    onClick={() => setSelectedLeadId(row.leadId)}
                  >
                    {t('webSales.escalations.timeline')}
                  </Button>
                  <Button
                    size="xs"
                    variant="light"
                    color="primary"
                    leftSection={<IconMessage size={14} />}
                    onClick={() =>
                      router.push(`/dashboard/inbox?conversationId=${row.conversationId}`)
                    }
                  >
                    {t('webSales.escalations.inbox')}
                  </Button>
                  <Button
                    size="xs"
                    variant="light"
                    color="primary"
                    leftSection={<IconUser size={14} />}
                    onClick={() => router.push(`/dashboard/leads/${row.leadId}`)}
                  >
                    {t('webSales.escalations.lead')}
                  </Button>
                  {row.status !== 'lead_closed' && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="neutral"
                      leftSection={<IconX size={14} />}
                      onClick={() => setLostTarget(row)}
                    >
                      {t('webSales.escalations.markLost')}
                    </Button>
                  )}
                </Group>
              </Card>
            );
          })}
          {filterMeta?.hasMore && (
            <Group justify="center" mt="md">
              <Button
                variant="light"
                loading={isFetching && page > 1}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('webSales.escalations.loadMore', { n: Math.max(0, filterMeta.total - rows.length) })}
              </Button>
            </Group>
          )}
        </Stack>
      )}

      <Drawer
        opened={Boolean(selectedLeadId)}
        onClose={() => setSelectedLeadId(null)}
        title={timeline?.leadName ? t('webSales.escalations.caseFileFor', { name: timeline.leadName }) : t('webSales.escalations.caseFile')}
        size="md"
        position="right"
      >
        {timelineLoading ? (
          <Loader size="sm" />
        ) : (
          <Stack gap="sm">
            {(timeline?.timeline || []).map((event, idx) => (
              <Card key={idx} withBorder padding="sm" radius="md">
                <Text size="xs" c="dimmed">{new Date(event.at).toLocaleString()}</Text>
                <Text size="sm" fw={600} tt="capitalize">{event.title}</Text>
                {event.detail && <Text size="xs" mt={4}>{event.detail}</Text>}
              </Card>
            ))}
            {selectedLeadId && (
              <Group grow>
                <Button
                  variant="light"
                  onClick={() =>
                    timeline?.conversationId &&
                    router.push(`/dashboard/inbox?conversationId=${timeline.conversationId}`)
                  }
                >
                  {t('webSales.escalations.inbox')}
                </Button>
                <Button
                  variant="light"
                  color="primary"
                  onClick={() => router.push(`/dashboard/leads/${selectedLeadId}`)}
                >
                  {t('webSales.escalations.lead')}
                </Button>
              </Group>
            )}
          </Stack>
        )}
      </Drawer>

      <Modal
        opened={Boolean(lostTarget)}
        onClose={() => setLostTarget(null)}
        title={t('webSales.escalations.markLostQ')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            <Text span fw={600}>
              {lostTarget?.leadName || lostTarget?.customerPhone || t('webSales.escalations.thisLead')}
            </Text>{' '}
            {t('webSales.escalations.markLostBody')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setLostTarget(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="neutral"
              loading={markLostMutation.isPending}
              onClick={() =>
                lostTarget && markLostMutation.mutate(lostTarget.leadId)
              }
            >
              {t('webSales.escalations.confirmLost')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
