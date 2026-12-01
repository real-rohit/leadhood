'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Title,
  Text,
  Group,
  Stack,
  Card,
  Badge,
  Button,
  Tabs,
  Loader,
  Center,
  ActionIcon,
  Tooltip,
  Alert,
  Flex,
  Box,
  Divider,
  Modal,
  TextInput,
  Textarea,
  Select,
  SegmentedControl,
  SimpleGrid,
  Drawer,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  IconClockHour4,
  IconCalendarEvent,
  IconCheck,
  IconX,
  IconEdit,
  IconSend,
  IconZzz,
  IconAlertCircle,
  IconHistory,
  IconCalendarTime,
  IconMessagePlus,
  IconRobot,
  IconArrowRight,
  IconSearch,
  IconInbox,
  IconUser,
  IconTimeline,
  IconAlertTriangle,
  IconFilter,
  IconSettings,
} from '@tabler/icons-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { nativeDateProps } from '@/utils/native-date-input';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import isSameOrBefore from 'dayjs/plugin/isSameOrBefore';
import { ScheduleFollowupModal } from '@/components/followups/ScheduleFollowupModal';
import { FollowupCampaignsPanel } from '@/components/followups/FollowupCampaignsPanel';
import type { ColdLeadRow, FollowupsMonitorSummary, ColdLeadTimelineResponse } from '@/types/followup-monitor';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

dayjs.extend(relativeTime);
dayjs.extend(isSameOrBefore);

const sortOptions = (t: AppT) => [
  { value: 'silent_longest', label: t('webWork.fu.sortSilentLongest') },
  { value: 'followup_count_desc', label: t('webWork.fu.sortMostSent') },
  { value: 'value_desc', label: t('webWork.fu.sortHighestValue') },
  { value: 'newest_silent', label: t('webWork.fu.sortRecentlyCold') },
  { value: 'no_type_first', label: t('webWork.fu.sortNoTypeFirst') },
];

const bucketLabels = (t: AppT): Record<string, string> => ({
  never_scheduled: t('webWork.fu.bucketNever'),
  chain_broke: t('webWork.fu.bucketStopped'),
  outbound_only: t('webWork.fu.bucketNoReply'),
});

const CHAIN_BROKEN_REASON_KEYS = ['number_followups_off', 'window_blocked', 'unexplained'] as const;
const CHAIN_STOPPED_REASON_KEYS = [
  'closed_stage',
  'stop_label',
  'ladder_finished',
  'cold_bucket',
  'handed_to_agent',
  'not_a_customer',
  'bot_only',
  'campaign_only',
  'channel_off',
  'template_limit',
  'personal_number',
  'blocked',
] as const;
const isBrokenChainReason = (r?: string | null) =>
  !!r && (CHAIN_BROKEN_REASON_KEYS as readonly string[]).includes(r);
/** {n} = the org's cold-after days (only the cold_bucket text uses it). */
const chainReasonLabel = (t: AppT, reason: string, coldDays: number) =>
  t(`webWork.fu.reason.${reason}` as Parameters<AppT>[0], { n: coldDays });

const BUCKET_COLORS: Record<string, string> = {
  never_scheduled: 'info',
  chain_broke: 'warning',
  outbound_only: 'info',
};

export default function FollowupsDashboard() {
  const router = useRouter();
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const isAgent = userProfile?.role === 'agent';

  const [activeTab, setActiveTab] = useState<string | null>('campaigns');
  useMcpHintsTab(activeTab);
  const [scheduledSubView, setScheduledSubView] = useState<'today' | 'upcoming'>('today');

  // Filters State
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch] = useDebouncedValue(searchQuery, 300);
  const [stageFilter, setStageFilter] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string | null>(null); // 'has_type' | 'no_type'
  const [silentFilter, setSilentFilter] = useState<string | null>(null); // '24' | '48' | '168' | '720'
  // 'broken' | 'stopped' | one chain reason (chain_broke bucket only)
  const [reasonFilter, setReasonFilter] = useState<string | null>(null);

  const [sortOption, setSortOption] = useState<string>('silent_longest');
  const [page, setPage] = useState(1);
  const [accumulatedItems, setAccumulatedItems] = useState<ColdLeadRow[]>([]);

  // Detail Drawer State
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);

  // Modals & reschedule states
  const [selectedInsight, setSelectedInsight] = useState<any | null>(null);
  const [scheduleModalOpened, setScheduleModalOpened] = useState(false);
  const [rescheduleFollowup, setRescheduleFollowup] = useState<any | null>(null);
  const [rescheduleModalOpened, setRescheduleModalOpened] = useState(false);
  const [rescheduleSubject, setRescheduleSubject] = useState('');
  const [rescheduleMessage, setRescheduleMessage] = useState('');
  const [newDueDate, setNewDueDate] = useState('');
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [outcomeFollowup, setOutcomeFollowup] = useState<any | null>(null);
  const [outcomeModalOpened, setOutcomeModalOpened] = useState(false);
  const [outcomeText, setOutcomeText] = useState('');
  const [isSavingOutcome, setIsSavingOutcome] = useState(false);
  const [lostTarget, setLostTarget] = useState<ColdLeadRow | null>(null);

  useEffect(() => {
    if (isAgent) {
      setActiveTab((tab) => (tab === 'campaigns' ? 'cold' : tab));
    }
  }, [isAgent]);

  // Queries
  const { data: summary } = useQuery<FollowupsMonitorSummary>({
    queryKey: ['followups-summary'],
    queryFn: () => api.get('/v1/followups/monitor/summary'),
  });
  const coldDays = summary?.coldAfterDays ?? 30;

  const { data: stages = [] } = useQuery<any[]>({
    queryKey: ['lead-stages'],
    queryFn: () => api.get('/lead-stages'),
  });

  const { data: aiInsights = [] } = useQuery<any[]>({
    queryKey: ['followups-ai-insights'],
    queryFn: () => api.get('/v1/followups/ai-insights'),
  });

  // Build query params based on active tab and filters
  const buildQueryParams = () => {
    const params: Record<string, any> = {
      page,
      limit: 20,
      sort: sortOption,
    };
    if (stageFilter) params.stage = stageFilter;
    if (channelFilter) params.channel = channelFilter;
    if (typeFilter === 'has_type') params.hasCustomerType = 'true';
    if (typeFilter === 'no_type') params.hasCustomerType = 'false';
    if (silentFilter) params.silentMinHours = Number(silentFilter);
    if (reasonFilter) params.chainReason = reasonFilter;
    if (debouncedSearch.trim()) params.search = debouncedSearch.trim();

    if (activeTab === 'at_risk') {
      params.followupCountMin = 4;
    } else if (activeTab === 'waiting_ai') {
      params.waitingOnAi = 'true';
    }

    return params;
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- buildQueryParams reads exactly the values listed below.
  const currentParams = useMemo(() => buildQueryParams(), [
    activeTab,
    page,
    sortOption,
    stageFilter,
    channelFilter,
    typeFilter,
    silentFilter,
    reasonFilter,
    debouncedSearch,
  ]);

  useEffect(() => {
    setPage(1);
    setAccumulatedItems([]);
  }, [activeTab, sortOption, stageFilter, channelFilter, typeFilter, silentFilter, reasonFilter, debouncedSearch]);

  const { data: listData, isLoading: listLoading } = useQuery<{
    items: ColdLeadRow[];
    filterMeta: { total: number; hasMore: boolean };
  }>({
    queryKey: ['followups-monitor-list', activeTab, currentParams],
    queryFn: () => {
      const qs = new URLSearchParams();
      Object.entries(currentParams).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          qs.set(k, String(v));
        }
      });
      return api.get(`/v1/followups/monitor/cold-leads?${qs.toString()}`);
    },
    enabled: ['cold', 'at_risk', 'waiting_ai'].includes(activeTab || ''),
  });

  useEffect(() => {
    if (!listData?.items) return;
    setAccumulatedItems((prev) =>
      page === 1 ? listData.items : [...prev, ...listData.items],
    );
  }, [listData, page]);

  // Scheduled / Past lists
  const { data: scheduledList = [], isLoading: scheduledLoading } = useQuery<any[]>({
    queryKey: ['scheduled-followups', scheduledSubView, debouncedSearch],
    queryFn: () => {
      const qs = new URLSearchParams({ view: scheduledSubView });
      if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim());
      return api.get(`/v1/followups?${qs.toString()}`);
    },
    enabled: activeTab === 'scheduled',
  });

  const { data: pastList = [], isLoading: pastLoading } = useQuery<any[]>({
    queryKey: ['past-followups', debouncedSearch],
    queryFn: () => {
      const qs = new URLSearchParams({ view: 'past' });
      if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim());
      return api.get(`/v1/followups?${qs.toString()}`);
    },
    enabled: activeTab === 'past',
  });

  // Timeline Drawer query
  const { data: timelineData, isLoading: timelineLoading } = useQuery<ColdLeadTimelineResponse>({
    queryKey: ['cold-lead-timeline', selectedLeadId],
    queryFn: () => api.get(`/v1/followups/monitor/cold-leads/${selectedLeadId}/timeline`),
    enabled: Boolean(selectedLeadId),
  });

  // Mutations
  const forceFollowupMutation = useMutation({
    mutationFn: (leadId: string) => api.post(`/v1/followups/monitor/${leadId}/force`, {}),
    onSuccess: () => {
      notifications.show({
        title: t('webWork.fu.success'),
        message: t('webWork.fu.forceQueued'),
        color: 'success',
      });
      queryClient.invalidateQueries({ queryKey: ['followups-summary'] });
      queryClient.invalidateQueries({ queryKey: ['followups-monitor-list'] });
      queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err.response?.data?.message || t('webWork.fu.forceFailed'),
        color: 'danger',
      });
    },
  });

  const markLostMutation = useMutation({
    mutationFn: (leadId: string) => api.post(`/admin/escalations/${leadId}/mark-lost`),
    onSuccess: () => {
      notifications.show({
        title: t('webWork.fu.success'),
        message: t('webWork.fu.markedLost'),
        color: 'neutral',
      });
      setLostTarget(null);
      queryClient.invalidateQueries({ queryKey: ['followups-summary'] });
      queryClient.invalidateQueries({ queryKey: ['followups-monitor-list'] });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err.response?.data?.message || t('webWork.fu.markLostFailed'),
        color: 'danger',
      });
    },
  });

  // Scheduled action handlers
  const handleScheduledAction = async (itemOrId: any, action: string, payload?: any) => {
    const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
    try {
      if (action === 'complete') {
        await api.post(`/v1/followups/${id}/complete`, { outcome: payload || 'Manual completion' });
        notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.completed'), color: 'success' });
        queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
        queryClient.invalidateQueries({ queryKey: ['followups-summary'] });
      } else if (action === 'snooze') {
        await api.post(`/v1/followups/${id}/snooze`, { hours: payload || 24 });
        notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.snoozed'), color: 'info' });
        queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
      } else if (action === 'cancel') {
        await api.delete(`/v1/followups/${id}`);
        notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.cancelled'), color: 'neutral' });
        queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
      } else if (action === 'open-reschedule') {
        setRescheduleFollowup(itemOrId);
        setRescheduleSubject(itemOrId.subject || '');
        setRescheduleMessage(itemOrId.plannedMessage || '');
        setNewDueDate(dayjs(itemOrId.dueAt).format('YYYY-MM-DDTHH:mm'));
        setRescheduleModalOpened(true);
      } else if (action === 'open-outcome') {
        setOutcomeFollowup(itemOrId);
        setOutcomeText(itemOrId.outcome || '');
        setOutcomeModalOpened(true);
      }
    } catch {
      notifications.show({ title: t('app.failed'), message: t('app.tryAgain'), color: 'danger' });
    }
  };

  const handleSaveReschedule = async () => {
    if (!rescheduleFollowup) return;
    setIsRescheduling(true);
    try {
      await api.put(`/v1/followups/${rescheduleFollowup.id}`, {
        subject: rescheduleSubject,
        plannedMessage: rescheduleMessage.trim() || null,
        dueAt: new Date(newDueDate).toISOString(),
      });
      notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.rescheduled'), color: 'success' });
      setRescheduleModalOpened(false);
      setRescheduleFollowup(null);
      queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webWork.fu.rescheduleFailed'), color: 'danger' });
    } finally {
      setIsRescheduling(false);
    }
  };

  const handleSaveOutcome = async () => {
    if (!outcomeFollowup) return;
    setIsSavingOutcome(true);
    try {
      await api.post(`/v1/followups/${outcomeFollowup.id}/complete`, {
        outcome: outcomeText.trim(),
      });
      notifications.show({ title: t('webWork.fu.success'), message: t('webWork.fu.outcomeSaved'), color: 'success' });
      setOutcomeModalOpened(false);
      setOutcomeFollowup(null);
      queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
      queryClient.invalidateQueries({ queryKey: ['past-followups'] });
    } catch {
      notifications.show({ title: t('app.failed'), message: t('webWork.fu.outcomeFailed'), color: 'danger' });
    } finally {
      setIsSavingOutcome(false);
    }
  };

  // Cold / at-risk / waiting lists come pre-filtered by API search param.
  const filteredColdItems = accumulatedItems;

  return (
    <Flex gap="xl" direction={{ base: 'column', lg: 'row' }} align="flex-start" p="md">
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Stack gap="xl">
          <Group justify="space-between">
            <div>
              <Title order={2}>{t('webWork.fu.title')}</Title>
              <Text c="dimmed" size="sm">
                {t('webWork.fu.subtitle')}
              </Text>
            </div>
            {!isAgent && (
              <Button
                variant="light"
                leftSection={<IconSettings size={16} />}
                component="a"
                href="/dashboard/ai-orchestration?tab=followups"
              >
                {t('webWork.fu.settingsLink')}
              </Button>
            )}
          </Group>

          {/* Needs action: six tiles that fit a laptop window; the long explanation is a tooltip. */}
          <div className="fu-stat-grid">
            <FuStatTile label={t('webWork.fu.cardCold')} hint={t('webWork.fu.cardColdHint')} value={summary?.coldLeads} color="info" locale={locale} onClick={() => setActiveTab('cold')} />
            <FuStatTile label={t('webWork.fu.cardSilent')} hint={t('webWork.fu.cardSilentHint')} value={summary?.eligibleSilentNoPipeline} color="danger" locale={locale} />
            <FuStatTile label={t('webWork.fu.cardToday')} hint={t('webWork.fu.cardTodayHint')} value={summary?.scheduledToday} color="primary" locale={locale} />
            <FuStatTile label={t('webWork.fu.cardOverdue')} hint={t('webWork.fu.cardOverdueHint')} value={summary?.overdue} color="danger" locale={locale} />
            <FuStatTile label={t('webWork.fu.cardAtRisk')} hint={t('webWork.fu.cardAtRiskHint')} value={summary?.atRiskAutoLost} color="warning" locale={locale} />
            <FuStatTile label={t('webWork.fu.cardWaitingAi')} hint={t('webWork.fu.cardWaitingAiHint')} value={summary?.waitingOnAi} color="primary" locale={locale} />
          </div>

          {/* Pipeline health: one quiet strip of numbers, details on hover. */}
          <Card withBorder radius="md" padding="sm">
            <div className="fu-health-strip">
              <FuHealthStat
                label={t('webWork.fu.cardChainBroke')}
                value={summary?.chainBroke}
                color={(summary?.chainBroke ?? 0) > 0 ? 'warning' : undefined}
                locale={locale}
                onClick={() => {
                  setActiveTab('cold');
                  setReasonFilter('broken');
                }}
                hint={
                  <Stack gap={2}>
                    <Text size="xs">{t('webWork.fu.cardChainBrokeHint')}</Text>
                    {CHAIN_BROKEN_REASON_KEYS.filter((r) => (summary?.chainBrokeReasons?.[r] ?? 0) > 0).map((r) => (
                      <Text key={r} size="xs">
                        {chainReasonLabel(t, r, coldDays)}: {summary?.chainBrokeReasons?.[r]}
                      </Text>
                    ))}
                    {(summary?.chainStopped ?? 0) > 0 && (
                      <Text size="xs">{t('webWork.fu.chainStoppedHint', { n: summary?.chainStopped ?? 0 })}</Text>
                    )}
                  </Stack>
                }
              />
              <FuHealthStat label={t('webWork.fu.cardEligible')} value={summary?.eligibleOpen} locale={locale} />
              <FuHealthStat label={t('webWork.fu.cardQualified')} value={summary?.leadsQualified} locale={locale} />
              <FuHealthStat label={t('webWork.fu.cardWindowBlocked')} value={summary?.windowBlocked} color="info" locale={locale} />
              <FuHealthStat
                label={t('webWork.fu.cardPending')}
                value={summary?.fusPending}
                locale={locale}
                hint={t('webWork.fu.cardDone7d', { n: summary?.fusDone7d ?? 0 })}
              />
              <FuHealthStat
                label={t('webWork.fu.cardAutoHeal')}
                value={summary?.safetyNetCancelledAutoHeal}
                color={(summary?.safetyNetCancelledAutoHeal ?? 0) > 0 ? 'danger' : undefined}
                locale={locale}
                hint={t('webWork.fu.cardAutoHealHint')}
              />
            </div>
          </Card>

          {/* Tabs Control */}
          <Tabs value={activeTab} onChange={(val) => { setActiveTab(val); setPage(1); }} variant="pills" radius="xl">
            <Tabs.List>
              {!isAgent && (
                <Tabs.Tab value="campaigns" leftSection={<IconFilter size={16} />}>
                  {t('webWork.fu.tabCampaigns')}
                </Tabs.Tab>
              )}
              <Tabs.Tab value="cold" leftSection={<IconClockHour4 size={16} />}>
                {t('webWork.fu.tabCold', { n: summary?.coldLeads ?? 0 })}
              </Tabs.Tab>
              <Tabs.Tab value="scheduled" leftSection={<IconCalendarEvent size={16} />}>
                {t('webWork.fu.tabScheduled', { n: summary?.chainHealthy ?? 0 })}
              </Tabs.Tab>
              <Tabs.Tab value="at_risk" leftSection={<IconAlertTriangle size={16} />}>
                {t('webWork.fu.tabAtRisk', { n: summary?.atRiskAutoLost ?? 0 })}
              </Tabs.Tab>
              <Tabs.Tab value="waiting_ai" leftSection={<IconRobot size={16} />}>
                {t('webWork.fu.tabWaitingAi', { n: summary?.waitingOnAi ?? 0 })}
              </Tabs.Tab>
              <Tabs.Tab value="past" leftSection={<IconHistory size={16} />}>
                {t('webWork.fu.tabHistory')}
              </Tabs.Tab>
            </Tabs.List>

            {/* Filter Bar (Only shown for Cold, At Risk, Waiting AI) */}
            {['cold', 'at_risk', 'waiting_ai'].includes(activeTab || '') && (
              <Card mt="md" p="md" withBorder radius="md" style={{ background: 'var(--color-bg-card)' }}>
                <SimpleGrid cols={{ base: 1, sm: 3, md: 6 }} spacing="sm">
                  <TextInput
                    label={t('webWork.fu.searchLead')}
                    placeholder={t('webWork.fu.searchHint')}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    leftSection={<IconSearch size={16} />}
                  />
                  <Select
                    label={t('webWork.fu.stage')}
                    placeholder={t('webWork.fu.allStages')}
                    clearable
                    data={stages.map((s) => ({ value: s.id, label: s.name }))}
                    value={stageFilter}
                    onChange={setStageFilter}
                  />
                  <Select
                    label={t('webWork.fu.channel')}
                    placeholder={t('webWork.fu.allChannels')}
                    clearable
                    data={[
                      { value: 'whatsapp', label: 'WhatsApp' },
                      { value: 'instagram', label: 'Instagram' },
                      { value: 'messenger', label: 'Messenger' },
                    ]}
                    value={channelFilter}
                    onChange={setChannelFilter}
                  />
                  <Select
                    label={t('webWork.fu.customerType')}
                    placeholder={t('webWork.fu.allLeads')}
                    clearable
                    data={[
                      { value: 'has_type', label: t('webWork.fu.typeDecided') },
                      { value: 'no_type', label: t('webWork.fu.typeNotDecided') },
                    ]}
                    value={typeFilter}
                    onChange={setTypeFilter}
                  />
                  <Select
                    label={t('webWork.fu.silentFor')}
                    placeholder={t('webWork.fu.anyTime')}
                    clearable
                    data={[
                      { value: '24', label: '24h+' },
                      { value: '48', label: '48h+' },
                      { value: '168', label: '7d+' },
                      { value: '720', label: '30d+' },
                    ]}
                    value={silentFilter}
                    onChange={setSilentFilter}
                  />
                  <Select
                    label={t('webWork.fu.chainReasonFilter')}
                    placeholder={t('webWork.fu.anyReason')}
                    clearable
                    data={[
                      { value: 'broken', label: t('webWork.fu.reasonGroupBroken') },
                      { value: 'stopped', label: t('webWork.fu.reasonGroupStopped') },
                      ...[...CHAIN_BROKEN_REASON_KEYS, ...CHAIN_STOPPED_REASON_KEYS].map((r) => ({
                        value: r,
                        label: chainReasonLabel(t, r, coldDays),
                      })),
                    ]}
                    value={reasonFilter}
                    onChange={setReasonFilter}
                  />
                </SimpleGrid>
                <Group justify="space-between" mt="md">
                  <Select
                    size="xs"
                    label={t('webWork.fu.sortBy')}
                    data={sortOptions(t)}
                    value={sortOption}
                    onChange={(v) => v && setSortOption(v)}
                    styles={{ root: { width: 220 } }}
                  />
                  {(stageFilter || channelFilter || typeFilter || silentFilter || reasonFilter || searchQuery) && (
                    <Button
                      size="xs"
                      variant="subtle"
                      onClick={() => {
                        setStageFilter(null);
                        setChannelFilter(null);
                        setTypeFilter(null);
                        setSilentFilter(null);
                        setReasonFilter(null);
                        setSearchQuery('');
                      }}
                    >
                      {t('webWork.fu.clearFilters')}
                    </Button>
                  )}
                </Group>
              </Card>
            )}

            {/* Cold / Dead Tab Panel */}
            <Tabs.Panel value="cold" pt="md">
              {listLoading ? (
                <Center py="xl"><Loader /></Center>
              ) : filteredColdItems.length === 0 ? (
                <Alert title={t('webWork.fu.noColdTitle')} color="info" variant="light" mt="md">
                  {t('webWork.fu.noColdBody')}
                </Alert>
              ) : (
                <Stack gap="md" mt="md">
                  {filteredColdItems.map((item) => (
                    <ColdLeadCard
                      key={item.leadId}
                      item={item}
                      onForce={() => forceFollowupMutation.mutate(item.leadId)}
                      onTimeline={() => setSelectedLeadId(item.leadId)}
                      onLost={() => setLostTarget(item)}
                      isForceLoading={forceFollowupMutation.isPending && forceFollowupMutation.variables === item.leadId}
                    />
                  ))}
                  {listData?.filterMeta.hasMore && (
                    <Group justify="center" mt="md">
                      <Button variant="light" onClick={() => setPage((p) => p + 1)}>
                        {t('webWork.fu.loadMore')}
                      </Button>
                    </Group>
                  )}
                </Stack>
              )}
            </Tabs.Panel>

            {/* Scheduled Tab Panel */}
            <Tabs.Panel value="scheduled" pt="md">
              <Group justify="space-between" align="center" mb="xs" mt="md">
                <SegmentedControl
                  value={scheduledSubView}
                  onChange={(val) => setScheduledSubView(val as 'today' | 'upcoming')}
                  data={[
                    { label: t('app.today'), value: 'today' },
                    { label: t('webWork.fu.upcoming'), value: 'upcoming' },
                  ]}
                  radius="xl"
                />
              </Group>
              <Text size="xs" c="dimmed" mb="md">
                {t('webWork.fu.humanNote')}
              </Text>

              {scheduledLoading ? (
                <Center py="xl"><Loader /></Center>
              ) : scheduledList.length === 0 ? (
                <Alert icon={<IconCheck size={16} />} title={t('webWork.fu.allCaughtUp')} color="success" variant="light">
                  {t('webWork.fu.noScheduled')}
                </Alert>
              ) : (
                <Stack gap="md">
                  {scheduledList.map((f) => (
                    <ScheduledFollowupCard
                      key={f.id}
                      data={f}
                      onAction={handleScheduledAction}
                      isToday={scheduledSubView === 'today'}
                    />
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            {/* At Risk Panel */}
            <Tabs.Panel value="at_risk" pt="md">
              {listLoading ? (
                <Center py="xl"><Loader /></Center>
              ) : filteredColdItems.length === 0 ? (
                <Alert icon={<IconCheck size={16} />} title={t('webWork.fu.excellent')} color="success" variant="light" mt="md">
                  {t('webWork.fu.noAtRisk')}
                </Alert>
              ) : (
                <Stack gap="md" mt="md">
                  {filteredColdItems.map((item) => (
                    <ColdLeadCard
                      key={item.leadId}
                      item={item}
                      onForce={() => forceFollowupMutation.mutate(item.leadId)}
                      onTimeline={() => setSelectedLeadId(item.leadId)}
                      onLost={() => setLostTarget(item)}
                      isForceLoading={forceFollowupMutation.isPending && forceFollowupMutation.variables === item.leadId}
                    />
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            {/* Waiting on AI Panel */}
            <Tabs.Panel value="waiting_ai" pt="md">
              {listLoading ? (
                <Center py="xl"><Loader /></Center>
              ) : filteredColdItems.length === 0 ? (
                <Alert icon={<IconCheck size={16} />} title={t('webWork.fu.noAiPending')} color="success" variant="light" mt="md">
                  {t('webWork.fu.noAiPendingBody')}
                </Alert>
              ) : (
                <Stack gap="md" mt="md">
                  {filteredColdItems.map((item) => (
                    <ColdLeadCard
                      key={item.leadId}
                      item={item}
                      onForce={() => forceFollowupMutation.mutate(item.leadId)}
                      onTimeline={() => setSelectedLeadId(item.leadId)}
                      onLost={() => setLostTarget(item)}
                      isForceLoading={forceFollowupMutation.isPending && forceFollowupMutation.variables === item.leadId}
                      isWaitingView
                    />
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            {/* History Tab Panel */}
            <Tabs.Panel value="past" pt="md">
              {pastLoading ? (
                <Center py="xl"><Loader /></Center>
              ) : pastList.length === 0 ? (
                <Text c="dimmed" ta="center" py="xl">{t('webWork.fu.noPast')}</Text>
              ) : (
                <Stack gap="md" mt="md">
                  {pastList.map((f) => (
                    <ScheduledFollowupCard
                      key={f.id}
                      data={f}
                      onAction={handleScheduledAction}
                      isPast
                    />
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            {!isAgent && (
              <Tabs.Panel value="campaigns" pt="md">
                <FollowupCampaignsPanel />
              </Tabs.Panel>
            )}
          </Tabs>
        </Stack>
      </Box>

      {/* AI Insights Sidebar */}
      <Box w={{ base: '100%', lg: 320 }} style={{ position: 'sticky', top: 20 }}>
        <Card withBorder radius="md" p="md" style={{ background: 'var(--color-bg-card)' }}>
          <Group gap="xs" mb="sm">
            <IconRobot size={20} color="var(--mantine-color-primary-6)" />
            <Title order={4}>{t('webWork.fu.aiInsights')}</Title>
          </Group>
          <Text size="sm" c="dimmed" mb="md">{t('webWork.fu.aiInsightsHint')}</Text>
          <Stack gap="sm">
            {aiInsights.length === 0 ? (
              <Text size="sm" c="dimmed" fs="italic">{t('webWork.fu.noSuggestions')}</Text>
            ) : aiInsights.map((insight) => (
              <Card key={insight.id} withBorder radius="md" p="sm" style={{ background: 'var(--color-bg-subtle)', borderColor: 'var(--mantine-color-primary-outline)' }}>
                <Group justify="space-between" mb={4}>
                  <Text fw={600} size="sm">{insight.name}</Text>
                  <Badge size="xs" variant="dot" color="success">₹{Number(insight.value).toLocaleString()}</Badge>
                </Group>
                <Text size="xs" c="dimmed" mb="xs">
                  <strong>{t('webWork.fu.suggestedMessage')}</strong> {insight.next_action}
                </Text>
                <Button 
                  fullWidth 
                  size="xs" 
                  variant="light" 
                  color="primary" 
                  rightSection={<IconArrowRight size={14} />} 
                  onClick={() => {
                    setSelectedInsight(insight);
                    setScheduleModalOpened(true);
                  }}
                >
                  {t('webWork.fu.scheduleFollowup')}
                </Button>
              </Card>
            ))}
          </Stack>
        </Card>
      </Box>

      {/* Schedule Followup Modal */}
      <ScheduleFollowupModal
        opened={scheduleModalOpened}
        onClose={() => {
          setScheduleModalOpened(false);
          setSelectedInsight(null);
        }}
        insight={selectedInsight}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['followups-summary'] });
          queryClient.invalidateQueries({ queryKey: ['scheduled-followups'] });
        }}
      />

      {/* Reschedule Modal */}
      <Modal
        opened={rescheduleModalOpened}
        onClose={() => {
          setRescheduleModalOpened(false);
          setRescheduleFollowup(null);
        }}
        title={<Text fw={600}>{t('webWork.fu.rescheduleTitle')}</Text>}
        centered
        radius="md"
        padding="xl"
      >
        <Stack gap="md">
          <TextInput
            label={t('webWork.fu.subject')}
            value={rescheduleSubject}
            onChange={(e) => setRescheduleSubject(e.target.value)}
            required
            variant="filled"
          />
          <Textarea
            label={t('webWork.fu.plannedMessage')}
            value={rescheduleMessage}
            onChange={(e) => setRescheduleMessage(e.target.value)}
            rows={3}
            variant="filled"
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            label={t('webWork.fu.newDue')}
            value={newDueDate}
            onChange={(e) => setNewDueDate(e.target.value)}
            required
            variant="filled"
          />
          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => {
              setRescheduleModalOpened(false);
              setRescheduleFollowup(null);
            }} size="sm">
              {t('app.cancel')}
            </Button>
            <Button
              onClick={handleSaveReschedule}
              loading={isRescheduling}
              disabled={!rescheduleSubject.trim() || !newDueDate}
              color="primary"
              size="sm"
            >
              {t('webWork.fu.saveChanges')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Outcome Recording Modal */}
      <Modal
        opened={outcomeModalOpened}
        onClose={() => {
          setOutcomeModalOpened(false);
          setOutcomeFollowup(null);
        }}
        title={<Text fw={600}>{t('webWork.fu.outcomeTitle')}</Text>}
        centered
        radius="md"
        padding="xl"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webWork.fu.outcomeHint')}
          </Text>
          <TextInput
            label={t('webWork.fu.outcomeNotes')}
            placeholder={t('webWork.fu.outcomePlaceholder')}
            value={outcomeText}
            onChange={(e) => setOutcomeText(e.target.value)}
            required
            variant="filled"
          />
          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => {
              setOutcomeModalOpened(false);
              setOutcomeFollowup(null);
            }} size="sm">
              {t('app.cancel')}
            </Button>
            <Button
              onClick={handleSaveOutcome}
              loading={isSavingOutcome}
              disabled={!outcomeText.trim()}
              color="primary"
              size="sm"
            >
              {t('webWork.fu.recordOutcome')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Mark Lost Confirmation Modal */}
      <Modal
        opened={Boolean(lostTarget)}
        onClose={() => setLostTarget(null)}
        title={t('webWork.fu.markLostTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            <Text span fw={600}>
              {lostTarget?.leadName || lostTarget?.customerPhone || t('webWork.fu.thisLead')}
            </Text>{' '}
            {t('webWork.fu.markLostBody')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setLostTarget(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="danger"
              loading={markLostMutation.isPending}
              onClick={() => lostTarget && markLostMutation.mutate(lostTarget.leadId)}
            >
              {t('webWork.fu.confirmLost')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Case File Timeline Drawer */}
      <Drawer
        opened={Boolean(selectedLeadId)}
        onClose={() => setSelectedLeadId(null)}
        title={timelineData?.leadName ? t('webWork.fu.caseFileFor', { name: timelineData.leadName }) : t('webWork.fu.caseFile')}
        size="md"
        position="right"
      >
        {timelineLoading ? (
          <Center py="xl"><Loader /></Center>
        ) : (
          <Stack gap="sm">
            {(timelineData?.timeline || []).map((event, idx) => (
              <Card key={idx} withBorder padding="sm" radius="md" style={{ background: 'var(--color-bg-subtle)' }}>
                <Text size="xs" c="dimmed">{new Date(event.at).toLocaleString()}</Text>
                <Text size="sm" fw={600}>{event.title}</Text>
                {event.detail && (
                  <Text size="xs" mt={4} style={{ whiteSpace: 'pre-wrap', fontStyle: event.type.includes('reply') || event.type.includes('message') ? 'italic' : 'normal' }}>
                    {event.detail}
                  </Text>
                )}
              </Card>
            ))}
            {selectedLeadId && (
              <Group grow mt="lg">
                <Button
                  variant="light"
                  leftSection={<IconInbox size={16} />}
                  onClick={() =>
                    timelineData?.conversationId &&
                    router.push(`/dashboard/inbox?conversationId=${timelineData.conversationId}`)
                  }
                >
                  {t('webWork.fu.inbox')}
                </Button>
                <Button
                  variant="light"
                  color="primary"
                  leftSection={<IconUser size={16} />}
                  onClick={() => router.push(`/dashboard/leads/${selectedLeadId}`)}
                >
                  {t('webWork.fu.leadDetails')}
                </Button>
              </Group>
            )}
          </Stack>
        )}
      </Drawer>
    </Flex>
  );
}

// Cold Lead row card component
const fmtCount = (n: number | undefined | null, locale: string) => (n ?? 0).toLocaleString(locale);

// Some sent messages are stored as JSON ({"message": "...", "images": [...]}): show only the text.
function readablePreview(raw: string): string {
  const s = raw.trim();
  if (!s.startsWith('{')) return raw;
  try {
    const j = JSON.parse(s);
    const text = j?.message ?? j?.text ?? j?.caption;
    if (typeof text === 'string' && text.trim()) return text;
  } catch {
    // Cut-off JSON (the preview is limited in length): pull the "message" value out by hand.
    const m = /"(?:message|text)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(s);
    if (m?.[1]) return m[1].replace(/\\n/g, ' ').replace(/\\"/g, '"');
  }
  return raw;
}

/** A "needs action" number: short label, big number, the explanation on hover. */
function FuStatTile({
  label,
  hint,
  value,
  color,
  locale,
  onClick,
}: {
  label: string;
  hint: string;
  value: number | undefined | null;
  color: string;
  locale: string;
  onClick?: () => void;
}) {
  return (
    <Tooltip label={hint} withArrow multiline maw={240} openDelay={250}>
      <Card
        withBorder
        radius="md"
        padding="sm"
        className="fu-stat-tile"
        onClick={onClick}
        style={{ cursor: onClick ? 'pointer' : 'default', ['--fu-accent' as string]: `var(--mantine-color-${color}-filled)` }}
      >
        <Text size="xs" c="dimmed" fw={600} lineClamp={2} style={{ minHeight: 32 }}>
          {label}
        </Text>
        <Text fw={800} fz={22} lh={1.2} style={{ color: `var(--mantine-color-${color}-text)` }}>
          {fmtCount(value, locale)}
        </Text>
      </Card>
    </Tooltip>
  );
}

/** A quiet health number in the strip under the tiles. */
function FuHealthStat({
  label,
  value,
  color,
  locale,
  hint,
  onClick,
}: {
  label: string;
  value: number | undefined | null;
  color?: string;
  locale: string;
  hint?: React.ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <div
      className="fu-health-stat"
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (e) => e.key === 'Enter' && onClick() : undefined}
      style={{ cursor: onClick ? 'pointer' : hint ? 'help' : 'default' }}
    >
      <Text fw={700} fz="md" lh={1.2} style={color ? { color: `var(--mantine-color-${color}-text)` } : undefined}>
        {fmtCount(value, locale)}
      </Text>
      <Text size="xs" c="dimmed" lineClamp={1}>
        {label}
      </Text>
    </div>
  );
  if (!hint) return body;
  return (
    <Tooltip label={hint} withArrow multiline maw={260} openDelay={250}>
      {body}
    </Tooltip>
  );
}

function ColdLeadCard({
  item,
  onForce,
  onTimeline,
  onLost,
  isForceLoading,
  isWaitingView = false,
}: {
  item: ColdLeadRow;
  onForce: () => void;
  onTimeline: () => void;
  onLost: () => void;
  isForceLoading: boolean;
  isWaitingView?: boolean;
}) {
  const router = useRouter();
  const { t } = useT();
  // Follow-up attempts come from the org's follow-up policy (AI Orchestration → Follow-ups).
  const { data: aiSettings } = useQuery<any>({
    queryKey: ['ai-settings'],
    queryFn: () => api.get('ai/settings'),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const maxAttempts = aiSettings?.followupPolicy?.maxAttempts ?? 5;

  const formattedSilentTime = useMemo(() => {
    const hours = item.silentHours;
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
  }, [item.silentHours]);

  return (
    <Card withBorder padding="md" radius="md" style={{ background: 'var(--color-bg-card)' }}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap="xs" wrap="wrap">
            <Text fw={700} size="lg" truncate>
              {item.leadName || item.customerPhone || t('webWork.fu.unknownLead')}
            </Text>
            {item.stageName && (
              <Badge color="neutral" variant="light">
                {item.stageName}
              </Badge>
            )}
            <Badge color={BUCKET_COLORS[item.bucket] || 'info'} variant="filled">
              {bucketLabels(t)[item.bucket] || item.bucket}
            </Badge>
            {item.chainReason && (
              <Badge color={isBrokenChainReason(item.chainReason) ? 'warning' : 'neutral'} variant="light">
                {chainReasonLabel(t, item.chainReason, aiSettings?.followupPolicy?.coldAfterDays ?? 30)}
              </Badge>
            )}
            <Badge color={item.channel === 'whatsapp' ? 'success' : item.channel === 'instagram' ? 'highlight' : 'info'} variant="outline">
              {item.channel.toUpperCase()}
            </Badge>
            <Badge color="caution" variant="dot">
              ₹{item.leadValue.toLocaleString()}
            </Badge>
            <Badge color="info" variant="light">
              {t('webWork.fu.silentFor2', { time: formattedSilentTime })}
            </Badge>
            <Badge color="primary" variant="light">
              FU {item.followupCount}/{maxAttempts}
            </Badge>
            {item.customerType ? (
              <Badge color="primary" variant="light">
                {item.customerType}
              </Badge>
            ) : (
              <Badge color="neutral" variant="outline">
                {t('webWork.fu.typeNotDecided')}
              </Badge>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {t('webWork.fu.phoneIs', { phone: item.customerPhone })}
          </Text>
        </Stack>
      </Group>

      {/* Last message details block */}
      {item.lastMessagePreview && (
        <Box
          p="sm"
          my="sm"
          style={{
            borderRadius: 8,
            background: 'var(--color-bg-subtle)',
            border: '1px solid var(--color-border-default)',
          }}
        >
          <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={4}>
            {t('webWork.fu.lastMessage', { when: item.lastMessageAt ? dayjs(item.lastMessageAt).fromNow() : '' })}
          </Text>
          <Text size="sm" style={{ lineHeight: 1.5, fontStyle: 'italic' }}>
            &ldquo;{readablePreview(item.lastMessagePreview)}&rdquo;
          </Text>
        </Box>
      )}

      {/* Lead Qualification Summary Chips */}
      {item.leadSummary && item.leadSummary.length > 0 && (
        <Group gap="xs" wrap="wrap" mb="sm" mt="xs">
          {item.leadSummary.slice(0, 5).map((summaryItem, idx) => (
            <Box
              key={idx}
              px="xs"
              py={4}
              style={{
                borderRadius: 6,
                border: '1px solid var(--color-border-default)',
                background: 'var(--color-bg-subtle)',
              }}
            >
              <Text size="xxs" c="dimmed" fw={700}>
                {summaryItem.label}
              </Text>
              <Text size="xs" fw={500}>
                {summaryItem.value}
              </Text>
            </Box>
          ))}
        </Group>
      )}

      <Divider my="sm" />

      {/* Row CTAs */}
      <Group gap="xs" wrap="wrap">
        <Button
          size="xs"
          variant="light"
          color="primary"
          leftSection={<IconInbox size={14} />}
          onClick={() => router.push(`/dashboard/inbox?conversationId=${item.conversationId}`)}
        >
          {t('webWork.fu.inbox')}
        </Button>
        <Button
          size="xs"
          variant="light"
          color="warning"
          leftSection={<IconSend size={14} />}
          onClick={onForce}
          loading={isForceLoading}
        >
          {t('webWork.fu.forceFu')}
        </Button>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconTimeline size={14} />}
          onClick={onTimeline}
        >
          {t('webWork.fu.timeline')}
        </Button>
        <Button
          size="xs"
          variant="light"
          color="primary"
          leftSection={<IconUser size={14} />}
          onClick={() => router.push(`/dashboard/leads/${item.leadId}`)}
        >
          {t('webWork.fu.leadDetails')}
        </Button>
        {!isWaitingView && item.stageName?.toLowerCase() !== 'lost' && item.stageName?.toLowerCase() !== 'won' && (
          <Button
            size="xs"
            variant="subtle"
            color="danger"
            leftSection={<IconX size={14} />}
            onClick={onLost}
          >
            {t('webWork.fu.markLost')}
          </Button>
        )}
      </Group>
    </Card>
  );
}

// Scheduled Followup Card component
function ScheduledFollowupCard({
  data,
  onAction,
  isToday = false,
  isPast = false,
}: {
  data: any;
  onAction: (data: any, action: string, payload?: any) => void;
  isToday?: boolean;
  isPast?: boolean;
}) {
  const isOverdue = isToday && dayjs(data.dueAt).isBefore(dayjs());
  const lead = data.lead;
  const router = useRouter();
  const { t } = useT();

  return (
    <Card withBorder radius="md" p="md" style={{
      borderColor: isOverdue ? 'var(--mantine-color-danger-6)' : undefined,
      borderWidth: isOverdue ? 2 : 1,
      background: 'var(--color-bg-card)',
    }}>
      <Stack gap="xs">
        {/* Lead Header Info */}
        {lead && (
          <Stack gap={4} mb="xs">
            <Group justify="space-between" align="center" wrap="wrap">
              <Group gap="xs" wrap="wrap">
                <Text fw={700} size="md">
                  {lead.name || lead.phone || t('webWork.fu.unknownLead')}
                </Text>
                {lead.stageName && (
                  <Badge color="neutral" variant="light" size="xs">
                    {lead.stageName}
                  </Badge>
                )}
                {lead.channel && (
                  <Badge color={lead.channel === 'whatsapp' ? 'success' : lead.channel === 'instagram' ? 'highlight' : 'info'} variant="outline" size="xs">
                    {lead.channel.toUpperCase()}
                  </Badge>
                )}
                {lead.value !== undefined && Number(lead.value) > 0 && (
                  <Badge color="caution" variant="dot" size="xs">
                    ₹{Number(lead.value).toLocaleString()}
                  </Badge>
                )}
                {lead.customerType && (
                  <Badge color="primary" variant="light" size="xs">
                    {lead.customerType}
                  </Badge>
                )}
              </Group>
              {lead.phone && (
                <Text size="xs" c="dimmed">
                  {t('webWork.fu.phoneIs', { phone: lead.phone })}
                </Text>
              )}
            </Group>
            <Divider style={{ opacity: 0.5 }} mt="xs" />
          </Stack>
        )}

        <Group justify="space-between" align="flex-start">
          <Stack gap="xs" style={{ flex: 1 }}>
            <Group gap="sm">
              <Badge color={data.type === 'ai_initiated' ? 'primary' : 'info'} variant="light">
                {data.type === 'ai_initiated' ? t('webWork.fu.typeAi') : data.type === 'human_initiated' ? t('webWork.fu.typeHuman') : data.type.replace('_', ' ').toUpperCase()}
              </Badge>
              {isOverdue && <Badge color="danger" leftSection={<IconAlertCircle size={12} />}>🔥 {t('webWork.fu.overdueBadge')}</Badge>}
              {isPast && <Badge color={data.status === 'completed' ? 'success' : 'neutral'}>{data.status.toUpperCase()}</Badge>}
              <Text size="xs" c="dimmed" fw={600}>
                {t('webWork.fu.dueAt', { date: dayjs(data.dueAt).format('MMM D, YYYY h:mm A'), when: dayjs(data.dueAt).fromNow() })}
              </Text>
            </Group>

            <Title order={5}>{data.subject}</Title>

            {data.plannedMessage && (
              <Text size="sm" c="dimmed" lineClamp={2} style={{ fontStyle: 'italic' }}>
                &ldquo;{data.plannedMessage}&rdquo;
              </Text>
            )}
            {data.aiRationale && (
              <Text size="xs" c="primary.6" mt={4}>
                💡 {t('webWork.fu.aiRationale', { text: data.aiRationale })}
              </Text>
            )}
          </Stack>

          {/* Render Action Buttons on the side ONLY if lead details are missing */}
          {!lead && !isPast && (
            <Group gap="xs">
              <Tooltip label={t('webWork.fu.sendNow')}>
                <ActionIcon variant="light" color="primary" size="lg" onClick={() => onAction(data.id, 'complete', 'Sent')}>
                  <IconSend size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('webWork.fu.editReschedule')}>
                <ActionIcon variant="light" color="primary" size="lg" onClick={() => onAction(data, 'open-reschedule')}>
                  <IconEdit size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('webWork.fu.snooze24')}>
                <ActionIcon variant="light" color="info" size="lg" onClick={() => onAction(data.id, 'snooze', 24)}>
                  <IconZzz size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('app.cancel')}>
                <ActionIcon variant="subtle" color="danger" size="lg" onClick={() => onAction(data.id, 'cancel')}>
                  <IconX size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('webWork.fu.reschedule')}>
                <ActionIcon variant="light" color="warning" size="lg" onClick={() => onAction(data, 'open-reschedule')}>
                  <IconCalendarTime size={18} />
                </ActionIcon>
              </Tooltip>
              <Button size="xs" variant="default" onClick={() => onAction(data.id, 'complete', 'Manual Mark Done')}>
                {t('webWork.fu.markDone')}
              </Button>
            </Group>
          )}

          {!lead && isPast && (
            <Group gap="xs" align="center">
              {data.outcome ? (
                <Badge variant="dot" color="success">{data.outcome}</Badge>
              ) : (
                <Button size="compact-xs" variant="light" leftSection={<IconMessagePlus size={14} />} onClick={() => onAction(data, 'open-outcome')}>
                  {t('webWork.fu.addOutcome')}
                </Button>
              )}
            </Group>
          )}
        </Group>

        {/* Lead CTAs and Followup Action buttons footer (if lead exists) */}
        {lead && (
          <>
            <Divider style={{ opacity: 0.5 }} my="xs" />
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="light"
                  color="primary"
                  leftSection={<IconInbox size={14} />}
                  onClick={() => router.push(`/dashboard/inbox?conversationId=${lead.conversationId}`)}
                  disabled={!lead.conversationId}
                >
                  {t('webWork.fu.inbox')}
                </Button>
                <Button
                  size="xs"
                  variant="light"
                  color="primary"
                  leftSection={<IconUser size={14} />}
                  onClick={() => router.push(`/dashboard/leads/${lead.id}`)}
                >
                  {t('webWork.fu.leadDetails')}
                </Button>
              </Group>

              {!isPast && (
                <Group gap="xs">
                  <Tooltip label={t('webWork.fu.sendNow')}>
                    <ActionIcon variant="light" color="primary" size="lg" onClick={() => onAction(data.id, 'complete', 'Sent')}>
                      <IconSend size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('webWork.fu.editReschedule')}>
                    <ActionIcon variant="light" color="primary" size="lg" onClick={() => onAction(data, 'open-reschedule')}>
                      <IconEdit size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('webWork.fu.snooze24')}>
                    <ActionIcon variant="light" color="info" size="lg" onClick={() => onAction(data.id, 'snooze', 24)}>
                      <IconZzz size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('app.cancel')}>
                    <ActionIcon variant="subtle" color="danger" size="lg" onClick={() => onAction(data.id, 'cancel')}>
                      <IconX size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('webWork.fu.reschedule')}>
                    <ActionIcon variant="light" color="warning" size="lg" onClick={() => onAction(data, 'open-reschedule')}>
                      <IconCalendarTime size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Button size="xs" variant="default" onClick={() => onAction(data.id, 'complete', 'Manual Mark Done')}>
                    {t('webWork.fu.markDone')}
                  </Button>
                </Group>
              )}

              {isPast && (
                <Group gap="xs" align="center">
                  {data.outcome ? (
                    <Badge variant="dot" color="success">{data.outcome}</Badge>
                  ) : (
                    <Button size="compact-xs" variant="light" leftSection={<IconMessagePlus size={14} />} onClick={() => onAction(data, 'open-outcome')}>
                      {t('webWork.fu.addOutcome')}
                    </Button>
                  )}
                </Group>
              )}
            </Group>
          </>
        )}
      </Stack>
    </Card>
  );
}
