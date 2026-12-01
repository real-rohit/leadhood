'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { TagPicker } from '@/components/tags/TagPicker';
import { BuyingSignalBadge } from '@/components/leads/LeadAiPanel';
import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Select,
  MultiSelect,
  SegmentedControl,
  Skeleton,
  Table,
  Badge,
  Modal,
  NumberInput,
  Card,
  SimpleGrid,
  Box,
  Loader,
  BadgeProps,
  Alert,
  ActionIcon,
  Tooltip,
  Progress,
  Checkbox,
  Input,
  Collapse,
} from '@mantine/core';
import { IconSparkles, IconX, IconBookmark, IconUpload, IconFilter, IconSpeakerphone, IconChevronDown, IconChevronUp, IconSearch } from '@tabler/icons-react';
import { useDebouncedValue, useDisclosure, useLocalStorage } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '@/utils/api';
import { useLeadSources } from '@/hooks/useLeadSources';
import { nativeDateProps } from '@/utils/native-date-input';
import { StageBadge } from '@/components/leads/StageBadge';
import { LeadFieldRoleChips, leadRoleText } from '@/components/leads/LeadFieldRoleChips';
import type { LeadFieldRoleValues } from '@/services/lead-fields.service';
import { ImportLeadsModal } from '@/components/leads/ImportLeadsModal';
import {
  LeadIntelligenceFilters,
  canonicalFilterSpec,
  useFilterChipLabel,
} from '@/components/leads/LeadIntelligenceFilters';
import { useLeadFilterCatalog } from '@/services/lead-filter.service';
import { BroadcastWizardModal } from '@/components/broadcasts/BroadcastWizardModal';
import { FollowupCampaignModal, type CampaignLeadQuery } from '@/components/followups/FollowupCampaignModal';
import { getSocket } from '@/utils/socket';
import { useAuthStore } from '@/store/auth.store';
import { phoneCountryOptions } from '@/utils/phone-country';
import { useT, type AppKey, type AppT } from '@/i18n/app';

function csvParam(values: string[]): string | undefined {
  return values.length ? values.join(',') : undefined;
}

const TABLE_PAGE_SIZE = 50;

const FILTER_COMBO_PROPS = {
  clickOutsideEvents: ['mouseup', 'touchend'],
} as any;

type LeadListFilterInput = {
  search?: string;
  stageFilter?: string[];
  assigneeFilter?: string[];
  priorityFilter?: string[];
  tagFilter?: string[];
  instanceFilter?: string[];
  hasBudgetFilter?: boolean;
  aiFiltersJson?: string;
  nurtureSegmentFilter?: string[];
  nurtureStatusFilter?: string[];
  nurtureDeliveryFilter?: string[];
  nurtureIntentFilter?: string[];
  phoneCountryFilter?: string[];
  filledFormFilter?: string[];
  metaAdId?: string | null;
  metaCampaignId?: string | null;
  metaMatched?: boolean;
  startDate?: string;
  endDate?: string;
  recentlyAssigned?: boolean;
  silentMinDays?: string | null;
};

function leadListQueryParams(f: LeadListFilterInput): Record<string, string> {
  const params: Record<string, string> = {};
  if (f.search) params.search = f.search;
  const stage = csvParam(f.stageFilter || []);
  if (stage) params.stageId = stage;
  const assigned = csvParam(f.assigneeFilter || []);
  if (assigned) params.assignedUserId = assigned;
  const priority = csvParam(f.priorityFilter || []);
  if (priority) params.priority = priority;
  const tag = csvParam(f.tagFilter || []);
  if (tag) params.tag = tag;
  const instance = csvParam(f.instanceFilter || []);
  if (instance) params.instanceId = instance;
  if (f.hasBudgetFilter) params.hasBudget = 'true';
  if (f.aiFiltersJson) params.filters = f.aiFiltersJson;
  const segment = csvParam(f.nurtureSegmentFilter || []);
  if (segment) params.segmentId = segment;
  const status = csvParam(f.nurtureStatusFilter || []);
  if (status) params.engagementStatusId = status;
  const delivery = csvParam(f.nurtureDeliveryFilter || []);
  if (delivery) params.nurtureDeliveryState = delivery;
  const intent = csvParam(f.nurtureIntentFilter || []);
  if (intent) params.intentId = intent;
  const phoneCountry = csvParam(f.phoneCountryFilter || []);
  if (phoneCountry) params.phoneCountryCode = phoneCountry;
  const filledForm = csvParam(f.filledFormFilter || []);
  if (filledForm) params.filledFormId = filledForm;
  if (f.metaAdId) params.metaAdId = f.metaAdId;
  if (f.metaCampaignId) params.metaCampaignId = f.metaCampaignId;
  if (f.metaMatched) params.metaMatched = '1';
  if (f.startDate && !isNaN(Date.parse(f.startDate))) {
    params.startDate = new Date(f.startDate).toISOString();
  }
  if (f.endDate && !isNaN(Date.parse(f.endDate))) {
    params.endDate = new Date(f.endDate).toISOString();
  }
  if (f.recentlyAssigned) params.recentlyAssigned = 'true';
  if (f.silentMinDays) params.customerSilentMinDays = f.silentMinDays;
  return params;
}

interface LeadItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  value: string;
  tags: string[];
  stage?: string;
  stageId?: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assignedUserId: string | null;
  assignedUserName: string | null;
  createdAt: string;
  updatedAt: string;
  aiMemory?: any;
  aiPauseReason?: string | null;
  aiStatus?: string;
  escalationCategory?: string | null;
  channel?: string;
  channelName?: string;
  extractedData?: any;
  /** Role fields (city, budget, material, quantity, timeline, …) through the org's Lead Fields. */
  fieldRoles?: LeadFieldRoleValues;
  segment?: { id: string; label: string; slug?: string } | null;
  engagementStatus?: { id: string; label: string; slug?: string } | null;
  intentIds?: string[];
  salesMode?: string;
  parkedForLater?: boolean;
  parkedUntilHint?: string | null;
  nurtureParkReason?: string | null;
  nfdDueAt?: string | null;
}

/** Compact next-follow-up label for pipeline cards / list rows. */
function isAiProviderWaiting(lead: Pick<LeadItem, 'aiStatus' | 'escalationCategory' | 'aiPauseReason'>): boolean {
  if (lead.aiStatus !== 'paused_by_system') return false;
  if (lead.escalationCategory === 'api_failure') return true;
  return (lead.aiPauseReason || '').toLowerCase().includes('provider unavailable');
}

function AgentLeadAssignHint({
  lead,
  search,
}: {
  lead: LeadItem;
  search: string;
}) {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const queryClient = useQueryClient();
  const isAgent = userProfile?.role === 'agent';
  const myId = userProfile?.id || '';
  const searching = Boolean(search.trim());
  const unassigned = !lead.assignedUserId;
  const assignedToOther =
    Boolean(lead.assignedUserId) && lead.assignedUserId !== myId;

  const claim = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!myId) return;
    try {
      await api.put(`/leads/${lead.id}/assign`, { userId: myId });
      notifications.show({ color: 'primary', message: t('webSales.leads.assignedToYou', { name: lead.name }) });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        message: err?.message || t('webSales.leads.assignFailed'),
      });
    }
  };

  if (isAgent && searching && assignedToOther) {
    return (
      <Text size="xs" c="warning" fw={600}>
        {t('webSales.leads.assignedOther', { name: lead.assignedUserName || t('webSales.leadDetail.anotherAgent') })}
      </Text>
    );
  }
  if (isAgent && searching && unassigned) {
    return (
      <Group gap={6} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
        <Text size="xs" c="primary">{t('webSales.leads.unassigned')}</Text>
        <Button size="compact-xs" variant="light" onClick={claim}>
          {t('webSales.leads.assignToMe')}
        </Button>
      </Group>
    );
  }
  return (
    <Text size="xs" c="var(--color-text-secondary)" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      👤 {lead.assignedUserName || t('webSales.leads.unassigned')}
    </Text>
  );
}

function formatNextFollowup(t: AppT, iso: string | null | undefined): {
  label: string;
  color: string;
} {
  if (!iso) return { label: t('webSales.leads.noFollowup'), color: 'neutral' };
  const due = new Date(iso);
  if (Number.isNaN(due.getTime())) return { label: t('webSales.leads.noFollowup'), color: 'neutral' };
  const diffMs = due.getTime() - Date.now();
  const absMin = Math.round(Math.abs(diffMs) / 60000);
  const timeStr = due.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  if (diffMs < -60_000) {
    const overdue =
      absMin < 60
        ? t('webSales.leads.mOverdue', { n: absMin })
        : absMin < 1440
          ? t('webSales.leads.hOverdue', { n: Math.round(absMin / 60) })
          : t('webSales.leads.dOverdue', { n: Math.round(absMin / 1440) });
    return { label: `${overdue} · ${timeStr}`, color: 'danger' };
  }
  if (diffMs < 60 * 60_000) {
    return { label: `${t('webSales.leads.inMin', { n: Math.max(1, absMin) })} · ${timeStr}`, color: 'warning' };
  }
  if (diffMs < 24 * 60 * 60_000) {
    return { label: `${t('webSales.leads.inHours', { n: Math.round(absMin / 60) })} · ${timeStr}`, color: 'info' };
  }
  return { label: timeStr, color: 'primary' };
}

function NurtureTaxonomyBadges({
  lead,
  intentLabelById,
}: {
  lead: Pick<LeadItem, 'segment' | 'engagementStatus' | 'intentIds'>;
  intentLabelById: Record<string, string>;
}) {
  const intentLabels = (lead.intentIds || [])
    .map((id) => ({ id, label: intentLabelById[id] }))
    .filter((x) => !!x.label)
    .slice(0, 3) as Array<{ id: string; label: string }>;
  if (!lead.segment && !lead.engagementStatus && intentLabels.length === 0) {
    return null;
  }
  return (
    <Stack gap={4} mt={2}>
      <Group gap={4} wrap="wrap">
        {lead.segment?.label && (
          <Badge size="xs" variant="light" color="primary" style={{ textTransform: 'none' }}>
            {lead.segment.label}
          </Badge>
        )}
        {lead.engagementStatus?.label && (
          <Badge size="xs" variant="light" color="primary" style={{ textTransform: 'none' }}>
            {lead.engagementStatus.label}
          </Badge>
        )}
      </Group>
      {intentLabels.length > 0 && (
        <Group gap={4} wrap="wrap">
          {intentLabels.map((item) => (
            <Badge
              key={item.id}
              size="xs"
              variant="outline"
              color="primary"
              style={{ textTransform: 'none' }}
            >
              {item.label}
            </Badge>
          ))}
          {(lead.intentIds?.length || 0) > intentLabels.length && (
            <Badge size="xs" variant="outline" color="neutral">
              +{(lead.intentIds!.length - intentLabels.length)}
            </Badge>
          )}
        </Group>
      )}
    </Stack>
  );
}

interface LeadFilterCondition {
  field: string;
  source: string;
  op: string;
  value?: string | number | boolean | string[];
  /** Must match Lead Intelligence COALESCE keys for correct counts. */
  aliases?: string[];
}

interface AiFilterSpec {
  filters: LeadFilterCondition[];
  logic: 'AND' | 'OR';
  explanation?: string;
  unmappedTerms?: string[];
}

function serializeAiFilters(spec: AiFilterSpec | null): string | undefined {
  if (!spec?.filters?.length) return undefined;
  return JSON.stringify({ filters: spec.filters, logic: spec.logic });
}

interface FilterPreset {
  id: string;
  name: string;
  filterSpec: AiFilterSpec;
  isShared: boolean;
  createdAt: string;
}

interface KanbanColumnProps {
  /** Every column on the board (CSV): page 1 of all of them comes from one /leads/board call. */
  boardStageIds: string;
  col: { value: string; label: string; color: string };
  search: string;
  assigneeFilter: string[];
  priorityFilter: string[];
  tagFilter: string[];
  instanceFilter: string[];
  hasBudgetFilter: boolean;
  aiFiltersJson?: string;
  metaAdId: string | null;
  metaCampaignId: string | null;
  metaMatched: boolean;
  setHasBudgetFilter: (val: boolean) => void;
  sort: string;
  startDate: string;
  endDate: string;
  updateStageMutation: any;
  draggedOverStage: string | null;
  setDraggedOverStage: (val: string | null) => void;
  draggedLeadId: string | null;
  setDraggedLeadId: (val: string | null) => void;
  router: any;
  formatIntent: (val: string) => string;
  formatTag: (val: string) => string;
  getPriorityColor: (val: string) => any;
  nurtureSegmentFilter: string[];
  nurtureStatusFilter: string[];
  nurtureDeliveryFilter: string[];
  nurtureIntentFilter: string[];
  phoneCountryFilter: string[];
  filledFormFilter: string[];
  recentlyAssigned: boolean;
  silentMinDays: string | null;
  intentLabelById: Record<string, string>;
  selectionEnabled?: boolean;
  selectedIds: string[];
  onToggleSelect: (leadId: string) => void;
}

interface KanbanCardProps {
  lead: LeadItem;
  selected: boolean;
  selectionEnabled?: boolean;
  search: string;
  intentLabelById: Record<string, string>;
  onToggleSelect: (leadId: string) => void;
  setDraggedLeadId: (val: string | null) => void;
  setDraggedOverStage: (val: string | null) => void;
  router: any;
  formatIntent: (val: string) => string;
  formatTag: (val: string) => string;
  getPriorityColor: (val: string) => any;
}

/**
 * One kanban card. Memoised on its data only: the callbacks it gets are pure helpers or functional
 * state setters, so a re-render of the board (drag-over, selection elsewhere) skips unchanged cards.
 */
const KANBAN_FIRST_CARDS = 6;
const KANBAN_MORE_CARDS = 20;

const KanbanCard = React.memo(
  function KanbanCard({
    lead,
    selected,
    selectionEnabled,
    search,
    intentLabelById,
    onToggleSelect,
    setDraggedLeadId,
    setDraggedOverStage,
    router,
    formatIntent,
    formatTag,
    getPriorityColor,
  }: KanbanCardProps) {
    const { t } = useT();
    return (
      <Card
        draggable
        onDragStart={(e) => {
          setDraggedLeadId(lead.id);
          e.dataTransfer.setData('text/plain', lead.id);
          e.currentTarget.style.opacity = '0.5';
        }}
        onDragEnd={(e) => {
          e.currentTarget.style.opacity = '1';
          setDraggedLeadId(null);
          setDraggedOverStage(null);
        }}
        className="kanban-card"
        padding="md"
        radius="md"
        style={{
          background: selected
            ? 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)'
            : 'var(--color-bg-card)',
          border: selected
            ? '1px solid var(--color-action-primary)'
            : '1px solid var(--color-border-default)',
          flexShrink: 0,
          cursor: 'pointer',
        }}
        onClick={() => router.push(`/dashboard/leads/${lead.id}`)}
      >
        <Stack gap="xs">
          {/* Header Row */}
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Group gap="xs" align="flex-start" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
              {selectionEnabled && (
                <Checkbox
                  checked={selected}
                  onChange={() => onToggleSelect(lead.id)}
                  onClick={(e) => e.stopPropagation()}
                  mt={2}
                  aria-label={t('webSales.leads.selectName', { name: lead.name })}
                />
              )}
              <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={700} c="var(--color-text-primary)" lineClamp={2} title={lead.name} style={{ wordBreak: 'break-word' }}>
                  {lead.name}
                </Text>
                <Group gap={4}>
                  {lead.channelName && (
                    <Badge color={lead.channel === 'instagram' ? 'highlight' : lead.channel === 'messenger' ? 'primary' : 'primary'} variant="light" size="xs">
                      {lead.channel === 'instagram' ? 'IG' : lead.channel === 'messenger' ? 'FB' : 'WA'}: {lead.channelName}
                    </Badge>
                  )}
                {lead.aiStatus && lead.aiStatus !== 'active' && (
                  isAiProviderWaiting(lead) ? (
                    <Badge color="warning" variant="light" size="xs" title={lead.aiPauseReason || undefined}>
                      {t('webSales.leads.waitingProvider')}
                    </Badge>
                  ) : (
                    <Badge color={lead.aiStatus === 'paused_by_system' ? 'danger' : 'caution'} variant="light" size="xs">
                      ⚠️ {t('webSales.leadDetail.aiPaused')}
                    </Badge>
                  )
                )}
                {lead.parkedForLater && (
                  <Badge color="primary" variant="light" size="xs" title={lead.nurtureParkReason || lead.parkedUntilHint || t('webSales.leads.parkedForLater')}>
                    {t('webSales.leads.parked')}{lead.parkedUntilHint ? `: ${lead.parkedUntilHint}` : ''}
                  </Badge>
                )}
                </Group>
              </Stack>
            </Group>
            <Badge color={getPriorityColor(lead.priority)} variant="light" size="xs">
              {t(`webSales.leadDetail.prio_${lead.priority}` as AppKey)}
            </Badge>
          </Group>

          {/* Company Row */}
          {lead.company && (
            <Text size="xs" c="var(--color-text-secondary)" style={{ marginTop: '-4px' }} truncate>
              🏢 {lead.company}
            </Text>
          )}

          {/* Phone & Location Info */}
          {(lead.phone || lead.fieldRoles?.city) && (
            <Group gap="xs" wrap="nowrap" style={{ marginTop: lead.company ? '2px' : '-4px' }}>
              {lead.phone && (
                <Text size="xs" c="var(--color-text-primary)" fw={600} style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                  📞 {lead.phone}
                </Text>
              )}
              {lead.fieldRoles?.city && (
                <Text
                  size="xs"
                  c="var(--color-text-secondary)"
                  title={leadRoleText(lead.fieldRoles, 'city') || undefined}
                  style={{ display: 'flex', alignItems: 'center', gap: '2px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}
                >
                  📍 {lead.fieldRoles.city.value}
                </Text>
              )}
            </Group>
          )}

          {/* What the lead is after (Lead Fields roles) */}
          <LeadFieldRoleChips roles={lead.fieldRoles} show={['material', 'quantity', 'timeline']} />

          {/* Deal Value & Buying Signals */}
          <Group justify="space-between" align="center" mt="xs">
            <Text size="sm" fw={700} c="var(--color-action-primary)">
              {parseFloat(lead.value) > 0 ? (
                `₹ ${parseFloat(lead.value).toLocaleString()}`
              ) : leadRoleText(lead.fieldRoles, 'budget') ? (
                leadRoleText(lead.fieldRoles, 'budget')
              ) : (
                <Text span size="xs" fw={500} c="dimmed">{t('webSales.leads.noValueYet')}</Text>
              )}
            </Text>
            {Number(lead.aiMemory?.buying_signals) > 0 && (
              <BuyingSignalBadge score={Number(lead.aiMemory.buying_signals)} />
            )}
          </Group>

          {/* Dialogue Intent Row (legacy AI memory) */}
          {(() => {
            const rawIntent = lead.extractedData?.intent || lead.aiMemory?.intent;
            if (!rawIntent) return null;
            const formatted = formatIntent(rawIntent);
            return (
              <Box mt={2}>
                <Badge
                  size="xs"
                  variant="filled"
                  style={{ textTransform: 'none', maxWidth: '100%', height: 'auto', whiteSpace: 'normal', padding: '4px 8px' }}
                  color={
                    ['high', 'trust'].includes(rawIntent.toLowerCase()) ? 'success' :
                    ['medium', 'qualified'].includes(rawIntent.toLowerCase()) ? 'info' :
                    ['faq'].includes(rawIntent.toLowerCase()) ? 'caution' : 'neutral'
                  }
                >
                  🎯 {formatted}
                </Badge>
              </Box>
            );
          })()}

          <NurtureTaxonomyBadges lead={lead} intentLabelById={intentLabelById} />

          {/* Tags Row */}
          {lead.tags && lead.tags.length > 0 && (
            <Group gap={4} mt="2px">
              {lead.tags.slice(0, 3).map((tag, idx) => (
                <Badge key={idx} variant="light" color="neutral" size="xs" radius="xl" style={{ textTransform: 'none', fontWeight: 500 }}>
                  {formatTag(tag)}
                </Badge>
              ))}
            </Group>
          )}

          {/* Footer Row */}
          <Group justify="space-between" align="center" mt="xs" style={{ borderTop: '1px solid var(--color-border-default)', paddingTop: '8px' }}>
            <Box style={{ maxWidth: 160 }}>
              <AgentLeadAssignHint lead={lead} search={search} />
            </Box>
            <Text size="10px" c="var(--color-text-secondary)">
              {new Date(lead.createdAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
            </Text>
          </Group>

          {/* Next follow-up */}
          {(() => {
            const nfd = formatNextFollowup(t, lead.nfdDueAt);
            return (
              <Group gap={6} mt={4} wrap="nowrap" title={lead.nfdDueAt ? new Date(lead.nfdDueAt).toLocaleString() : undefined}>
                <Badge
                  size="xs"
                  variant="light"
                  color={nfd.color}
                  style={{ textTransform: 'none', maxWidth: '100%', height: 'auto', whiteSpace: 'normal', lineHeight: 1.3 }}
                >
                  ⏱ {nfd.label}
                </Badge>
              </Group>
            );
          })()}
        </Stack>
      </Card>
    );
  },
  (a, b) =>
    a.lead === b.lead &&
    a.selected === b.selected &&
    a.selectionEnabled === b.selectionEnabled &&
    a.search === b.search &&
    a.intentLabelById === b.intentLabelById,
);

function KanbanColumn({
  boardStageIds,
  col,
  search,
  assigneeFilter,
  priorityFilter,
  tagFilter,
  instanceFilter,
  hasBudgetFilter,
  aiFiltersJson,
  metaAdId,
  metaCampaignId,
  metaMatched,
  setHasBudgetFilter,
  sort,
  startDate,
  endDate,
  updateStageMutation,
  draggedOverStage,
  setDraggedOverStage,
  draggedLeadId,
  setDraggedLeadId,
  router,
  formatIntent,
  formatTag,
  getPriorityColor,
  nurtureSegmentFilter,
  nurtureStatusFilter,
  nurtureDeliveryFilter,
  nurtureIntentFilter,
  phoneCountryFilter,
  filledFormFilter,
  recentlyAssigned,
  silentMinDays,
  intentLabelById,
  selectionEnabled,
  selectedIds,
  onToggleSelect,
}: KanbanColumnProps) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const columnFilters = { search, assigneeFilter, priorityFilter, tagFilter, instanceFilter, hasBudgetFilter, aiFiltersJson, sort, startDate, endDate, nurtureSegmentFilter, nurtureStatusFilter, nurtureDeliveryFilter, nurtureIntentFilter, phoneCountryFilter, filledFormFilter, metaAdId, metaCampaignId, metaMatched, recentlyAssigned, silentMinDays };
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = useInfiniteQuery({
    queryKey: ['leads-column', col.value, columnFilters],
    queryFn: async ({ pageParam = 1 }) => {
      const [sortByField, orderField] = sort.split('_');
      const params: Record<string, any> = {
        page: pageParam,
        limit: 20,
        sortBy: sortByField,
        sortOrder: orderField,
        ...leadListQueryParams({
          search,
          assigneeFilter,
          priorityFilter,
          tagFilter,
          instanceFilter,
          hasBudgetFilter,
          aiFiltersJson,
          nurtureSegmentFilter,
          nurtureStatusFilter,
          nurtureDeliveryFilter,
          nurtureIntentFilter,
          phoneCountryFilter,
          filledFormFilter,
          metaAdId,
          metaCampaignId,
          metaMatched,
          startDate,
          endDate,
          recentlyAssigned,
          silentMinDays,
        }),
        stageId: col.value,
      };
      if (pageParam === 1) {
        // All columns ask at once; React Query runs the shared board request only once.
        const board = await queryClient.fetchQuery({
          queryKey: ['leads-column', '__board', boardStageIds, columnFilters],
          queryFn: () =>
            api.get<{ columns: Record<string, { items: LeadItem[]; total: number; totalValue: number }> }>(
              '/leads/board',
              { ...params, page: 1, stageId: boardStageIds },
            ),
        });
        const column = board.columns[col.value];
        if (column) return column;
      }
      return api.get<{ items: LeadItem[]; total: number; totalValue: number }>('/leads', params);
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      const loadedCount = allPages.reduce((sum, p) => sum + p.items.length, 0);
      if (loadedCount < lastPage.total) {
        return allPages.length + 1;
      }
      return undefined;
    },
  });

  const leads = useMemo(() => data?.pages.flatMap((p) => p.items) || [], [data]);
  const totalCount = data?.pages[0]?.total || 0;
  const totalValue = data?.pages[0]?.totalValue || 0;

  // 19 columns x 20 cards drew ~17k DOM nodes in one long task. Each column now draws a few cards and
  // grows as you scroll it (or press "Show more"); fetched-but-hidden cards cost nothing.
  const [visibleCount, setVisibleCount] = useState(KANBAN_FIRST_CARDS);
  const visibleLeads = useMemo(() => leads.slice(0, visibleCount), [leads, visibleCount]);
  const showMore = () => {
    if (visibleCount < leads.length) setVisibleCount((n) => n + KANBAN_MORE_CARDS);
    else if (hasNextPage && !isFetchingNextPage) {
      setVisibleCount((n) => n + KANBAN_MORE_CARDS);
      fetchNextPage();
    }
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - scrollTop - clientHeight <= 40) showMore();
  };

  return (
    <Stack
      key={col.value}
      gap="sm"
      onDragOver={(e) => {
        e.preventDefault();
        if (draggedOverStage !== col.value) {
          setDraggedOverStage(col.value);
        }
      }}
      onDragLeave={(e) => {
        // Moving over a card inside the column fires dragleave too; only clear when the pointer really leaves.
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setDraggedOverStage(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const leadId = e.dataTransfer.getData('text/plain') || draggedLeadId;
        if (leadId) {
          updateStageMutation.mutate({ id: draggedLeadId || leadId, stageId: col.value });
        }
        setDraggedOverStage(null);
        setDraggedLeadId(null);
      }}
      className={`kanban-column ${draggedOverStage === col.value ? 'drag-over' : ''}`}
      style={{
        width: '310px',
        minWidth: '310px',
        maxWidth: '310px',
        background: 'var(--color-bg-subtle)',
        border: '1px solid var(--color-border-default)',
        borderRadius: '12px',
        padding: '12px',
        minHeight: '360px',
      }}
    >
      <Box px="xs" pb="xs" style={{ borderBottom: '1px solid var(--color-border-default)' }}>
        <Group justify="space-between" align="center">
          <StageBadge stageColor={col.color} stageName={col.label} variant="filled" size="sm" style={{ maxWidth: '70%' }}>
            {col.label}
          </StageBadge>
          <Text
            size="sm"
            c="var(--color-text-secondary)"
            fw={700}
            style={{ fontVariantNumeric: 'tabular-nums' }}
            title={totalCount > visibleLeads.length ? t('webSales.leads.colLoaded', { n: visibleLeads.length, total: totalCount.toLocaleString() }) : undefined}
          >
            {(totalCount || leads.length).toLocaleString()}
          </Text>
        </Group>
        <Group justify="flex-end" mt="xs">
          <Tooltip label={hasBudgetFilter ? t('webSales.leads.valueChipOn') : t('webSales.leads.valueChipOff')} withinPortal multiline w={220}>
          <Text
            size="xs"
            fw={700}
            role="button"
            aria-pressed={hasBudgetFilter}
            c={hasBudgetFilter ? 'var(--color-action-primary)' : 'var(--color-text-primary)'}
            style={{
              cursor: 'pointer',
              padding: '4px 8px',
              borderRadius: '6px',
              background: hasBudgetFilter ? 'color-mix(in srgb, var(--mantine-color-primary-6) 15%, transparent)' : 'var(--color-bg-hover)',
              border: hasBudgetFilter ? '1px solid var(--color-action-primary)' : '1px solid var(--color-border-default)',
              transition: 'all 0.2s',
            }}
            onClick={() => {
              setHasBudgetFilter(!hasBudgetFilter);
            }}
          >
            ₹{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </Text>
          </Tooltip>
        </Group>
      </Box>

      <Stack
        gap="xs"
        onScroll={handleScroll}
        style={{ flexGrow: 1, overflowY: 'auto', maxHeight: 'clamp(320px, calc(100dvh - 300px), 640px)', padding: '6px 4px' }}
      >
        {isLoading ? (
          <Box p="xl" style={{ textAlign: 'center' }}><Loader color="primary" size="sm" /></Box>
        ) : leads.length === 0 ? (
          <Box
            p="md"
            style={{
              border: '1px dashed var(--color-border-default)',
              borderRadius: '8px',
              textAlign: 'center',
              marginTop: '8px',
            }}
          >
            <Text size="xs" c="var(--color-text-secondary)">{t('webSales.leads.dragHint')}</Text>
          </Box>
        ) : (
          <>
            {visibleLeads.map((lead) => (
              <KanbanCard
                key={lead.id}
                lead={lead}
                selected={selectedIds.includes(lead.id)}
                selectionEnabled={selectionEnabled}
                search={search}
                intentLabelById={intentLabelById}
                onToggleSelect={onToggleSelect}
                setDraggedLeadId={setDraggedLeadId}
                setDraggedOverStage={setDraggedOverStage}
                router={router}
                formatIntent={formatIntent}
                formatTag={formatTag}
                getPriorityColor={getPriorityColor}
              />
            ))}
            {isFetchingNextPage ? (
              <Box p="xs" style={{ textAlign: 'center' }}><Loader color="primary" size="xs" /></Box>
            ) : (visibleCount < leads.length || hasNextPage) ? (
              <Button variant="subtle" size="compact-sm" color="primary" onClick={showMore} style={{ flexShrink: 0 }}>
                {t('webSales.leads.showMoreN', { n: Math.min(KANBAN_MORE_CARDS, Math.max(totalCount, leads.length) - visibleCount).toLocaleString() })}
              </Button>
            ) : null}
          </>
        )}
      </Stack>
    </Stack>
  );
}



export default function LeadsPage() {
  const { t } = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [createModalOpened, { open: openCreateModal, close: closeCreateModal }] = useDisclosure(false);
  const [importModalOpened, { open: openImportModal, close: closeImportModal }] = useDisclosure(false);
  const [campaignModalOpened, { open: openCampaignModal, close: closeCampaignModal }] = useDisclosure(false);
  const [broadcastModalOpened, { open: openBroadcastModal, close: closeBroadcastModal }] = useDisclosure(false);
  const [viewMode, setViewMode] = useState<string>('kanban');

  // Drag and Drop States
  const [draggedLeadId, setDraggedLeadId] = useState<string | null>(null);
  const [draggedOverStage, setDraggedOverStage] = useState<string | null>(null);

  // Filter States
  // The box updates on every key; lists (one query per board column) only search
  // once typing pauses, so a word doesn't fire a burst of heavy queries.
  const [searchInput, setSearch] = useState('');
  const [search] = useDebouncedValue(searchInput, 400);
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [assigneeFilter, setAssigneeFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [instanceFilter, setInstanceFilter] = useState<string[]>([]);
  const [hasBudgetFilter, setHasBudgetFilter] = useState(false);
  const [sort, setSort] = useState('createdAt_desc');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [, setPage] = useState(1);
  const [metaAdId, setMetaAdId] = useState<string | null>(null);
  const [metaCampaignId, setMetaCampaignId] = useState<string | null>(null);
  const [metaLabel, setMetaLabel] = useState<string | null>(null);
  const [metaMatched, setMetaMatched] = useState(false);

  useEffect(() => {
    const adId = searchParams.get('metaAdId');
    const campaignId = searchParams.get('metaCampaignId');
    const label = searchParams.get('metaLabel');
    const from = searchParams.get('from');
    const to = searchParams.get('to');
    const stageIdParam = searchParams.get('stageId');
    const matched = searchParams.get('metaMatched');

    // Custom dashboard links (window.ventaiq.open('leads', …)) — see custom-dashboards/links.ts.
    const assigneeParam = searchParams.get('assignedUserId');
    const priorityParam = searchParams.get('priority');
    const tagParam = searchParams.get('tag');
    const searchParam = searchParams.get('search');

    if (adId) setMetaAdId(adId);
    if (campaignId) setMetaCampaignId(campaignId);
    if (label) setMetaLabel(label);
    if (stageIdParam) setStageFilter([stageIdParam]);
    if (matched === '1' || matched === 'true') setMetaMatched(true);
    if (assigneeParam) setAssigneeFilter([assigneeParam]);
    if (priorityParam) setPriorityFilter([priorityParam]);
    if (tagParam) setTagFilter([tagParam]);
    if (searchParam) setSearch(searchParam);

    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      setStartDate(new Date(`${from}T00:00:00`).toISOString());
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      setEndDate(new Date(`${to}T23:59:59.999`).toISOString());
    }
  }, [searchParams]);

  const clearMetaFilter = () => {
    setMetaAdId(null);
    setMetaCampaignId(null);
    setMetaLabel(null);
    setMetaMatched(false);
    setStageFilter([]);
    setStartDate('');
    setEndDate('');
    router.replace('/dashboard/leads');
  };

  const [nurtureSegmentFilter, setNurtureSegmentFilter] = useState<string[]>([]);
  const [nurtureStatusFilter, setNurtureStatusFilter] = useState<string[]>([]);
  const [nurtureDeliveryFilter, setNurtureDeliveryFilter] = useState<string[]>([]);
  const [nurtureIntentFilter, setNurtureIntentFilter] = useState<string[]>([]);
  const [phoneCountryFilter, setPhoneCountryFilter] = useState<string[]>([]);
  const [filledFormFilter, setFilledFormFilter] = useState<string[]>([]);
  const { data: linkedForms = [] } = useQuery<
    { formId: string; name: string; isVisitForm: boolean; leadCount: number }[]
  >({
    queryKey: ['leads-linked-forms'],
    queryFn: () => api.get('/leads/linked-forms'),
    staleTime: 60_000,
  });
  const [recentlyAssigned, setRecentlyAssigned] = useState(false);
  const [silentMinDays, setSilentMinDays] = useState<string | null>(null);
  // Rarely used filters fold away so the leads sit near the top of a desktop window.
  const [moreFiltersOpen, setMoreFiltersOpen] = useLocalStorage<boolean>({
    key: 'vq-leads-more-filters',
    defaultValue: false,
    getInitialValueInEffect: true,
  });
  const toggleMoreFilters = () => setMoreFiltersOpen((v) => !v);
  // On short screens (the owner's laptop window is ~460 px tall) the whole filter grid folds to one line
  // with the search box, so the board is on the first screen. Remembered once the user picks.
  const [filtersOpen, setFiltersOpenState] = useState(true);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('vq-leads-filters-open');
      if (saved != null) setFiltersOpenState(saved === '1');
      else if (window.innerHeight < 720 || window.innerWidth < 768) setFiltersOpenState(false);
    } catch {
      if (window.innerHeight < 720 || window.innerWidth < 768) setFiltersOpenState(false);
    }
  }, []);
  const toggleFiltersOpen = () =>
    setFiltersOpenState((v) => {
      try {
        window.localStorage.setItem('vq-leads-filters-open', v ? '0' : '1');
      } catch {
        /* private mode: just don't remember */
      }
      return !v;
    });

  const { data: vocabSegments = [] } = useQuery<any[]>({
    queryKey: ['vocabSegments'],
    queryFn: () => api.get('/v1/nurture/vocab/segments'),
  });

  const { data: vocabStatuses = [] } = useQuery<any[]>({
    queryKey: ['vocabStatuses'],
    queryFn: () => api.get('/v1/nurture/vocab/engagement-statuses'),
  });

  const { data: vocabIntents = [] } = useQuery<any[]>({
    queryKey: ['vocabIntents'],
    queryFn: () => api.get('/v1/nurture/vocab/intents'),
  });

  const { data: leadTagsData } = useQuery<{ tags: string[] }>({
    queryKey: ['lead-tags'],
    queryFn: () => api.get('/leads/tags'),
  });

  type LeadFilterFacets = {
    total: number;
    byStage: Record<string, number>;
    byAssignee: Record<string, number>;
    byPriority: Record<string, number>;
    byTag: Record<string, number>;
    bySegment: Record<string, number>;
    byEngagementStatus: Record<string, number>;
    byIntent: Record<string, number>;
    byDeliveryState: Record<string, number>;
    bySource: Record<string, number>;
    byPhoneCountry: Record<string, number>;
  };

  const withCount = (label: string, count?: number) =>
    typeof count === 'number' ? `${label} (${count})` : label;

  const intentLabelById = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const intent of vocabIntents) {
      if (intent?.id) map[intent.id] = intent.label || intent.slug || intent.id;
    }
    return map;
  }, [vocabIntents]);

  // AI Filter States
  const [aiFilterQuery, setAiFilterQuery] = useState('');
  const [aiFilterSpec, setAiFilterSpec] = useState<AiFilterSpec | null>(null);
  const [aiFilterError, setAiFilterError] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetShared, setPresetShared] = useState(false);
  const [savePresetOpened, { open: openSavePreset, close: closeSavePreset }] = useDisclosure(false);
  const [presetToDelete, setPresetToDelete] = useState<FilterPreset | null>(null);
  const aiFiltersJson = serializeAiFilters(aiFilterSpec);

  const facetListParams = useMemo(
    () =>
      leadListQueryParams({
        search,
        stageFilter,
        assigneeFilter,
        priorityFilter,
        tagFilter,
        instanceFilter,
        hasBudgetFilter,
        aiFiltersJson,
        nurtureSegmentFilter,
        nurtureStatusFilter,
        nurtureDeliveryFilter,
        nurtureIntentFilter,
        phoneCountryFilter,
        filledFormFilter,
        metaAdId,
        metaCampaignId,
        metaMatched,
        startDate,
        endDate,
        recentlyAssigned,
        silentMinDays,
      }),
    [
      search,
      stageFilter,
      assigneeFilter,
      priorityFilter,
      tagFilter,
      instanceFilter,
      hasBudgetFilter,
      aiFiltersJson,
      nurtureSegmentFilter,
      nurtureStatusFilter,
      nurtureDeliveryFilter,
      nurtureIntentFilter,
      phoneCountryFilter,
      filledFormFilter,
      metaAdId,
      metaCampaignId,
      metaMatched,
      startDate,
      endDate,
      recentlyAssigned,
      silentMinDays,
    ],
  );

  const { data: leadFacets } = useQuery<LeadFilterFacets>({
    queryKey: ['lead-facets', facetListParams],
    queryFn: () => api.get('/leads/facets', facetListParams),
    staleTime: 15_000,
  });

  const leadTagOptions = React.useMemo(
    () =>
      (leadTagsData?.tags || []).map((tag) => ({
        value: tag,
        label: withCount(tag, leadFacets?.byTag?.[tag]),
      })),
    [leadTagsData?.tags, leadFacets?.byTag],
  );

  // Form States
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formValue, setFormValue] = useState<number>(0);
  const [formPriority, setFormPriority] = useState<string>('medium');
  const [formStage, setFormStage] = useState<string>('new');
  const [formTags, setFormTags] = useState<string[]>([]);
  const [formAssignee, setFormAssignee] = useState<string | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState<string | null>(null);
  const [bulkReassigning, setBulkReassigning] = useState(false);

  // Fetch Users
  const { data: usersList = [] } = useQuery<any[]>({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
  });

  // Fetch Lead Stages
  const { data: leadStagesRaw = [] } = useQuery<{ id: string; name: string; color: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages').then((r: any) => r),
  });
  const dynamicStages = leadStagesRaw.map(s => ({ value: s.id, label: s.name, color: s.color || 'info', kind: (s as { kind?: string }).kind }));
  const boardStages = stageFilter.length
    ? dynamicStages.filter((col) => stageFilter.includes(col.value))
    : dynamicStages;
  const boardStageIds = boardStages.map((col) => col.value).join(',');

  const { userProfile } = useAuthStore();
  const isManager = userProfile?.role && ['owner', 'admin', 'manager'].includes(userProfile.role);
  // Agents see their own leads by default; search also surfaces others (read-only / claimable).
  const isAgent = userProfile?.role === 'agent';

  const toggleLeadSelect = (leadId: string) => {
    setSelectedLeadIds((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId],
    );
  };

  const clearLeadSelection = () => setSelectedLeadIds([]);

  const runBulkReassign = async (payload: {
    leadIds?: string[];
    fromAssignedUserId?: string;
    assignedUserId: string;
  }) => {
    if (!payload.assignedUserId) return;
    setBulkReassigning(true);
    try {
      const res = await api.post<{
        reassigned: number;
        failed: Array<{ leadId: string; error: string }>;
        totalRequested: number;
      }>('/leads/bulk-reassign', payload);
      const failed = res.failed?.length || 0;
      notifications.show({
        color: failed ? 'caution' : 'primary',
        message: failed
          ? t('webSales.leads.reassignedOf', { n: res.reassigned, total: res.totalRequested, failed })
          : t('webSales.leads.reassignedN', { n: res.reassigned }),
      });
      clearLeadSelection();
      setBulkAssignee(null);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
      queryClient.invalidateQueries({ queryKey: ['leads-assignee-count'] });
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        message: err?.message || t('webSales.leads.bulkFailed'),
      });
    } finally {
      setBulkReassigning(false);
    }
  };

  // Lead Source options — built server-side from data (Manual / Import /
  // IndiaMART that exist + each WA number, IG account, FB page separately).
  const { items: leadSourceItems } = useLeadSources();

  const instanceOptions = React.useMemo(
    () =>
      leadSourceItems.map((item) => ({
        value: item.id,
        label: withCount(
          item.label,
          leadFacets?.bySource?.[item.id] ?? item.count ?? undefined,
        ),
      })),
    [leadSourceItems, leadFacets?.bySource],
  );

  // Fetch Leads (table: infinite scroll, 50 per page)
  const {
    data: leadsPages,
    isLoading,
    fetchNextPage: fetchNextLeadsPage,
    hasNextPage: hasMoreLeads,
    isFetchingNextPage: isFetchingMoreLeads,
  } = useInfiniteQuery({
    queryKey: ['leads', { search, stageFilter, assigneeFilter, priorityFilter, tagFilter, instanceFilter, hasBudgetFilter, aiFiltersJson, sort, startDate, endDate, viewMode, nurtureSegmentFilter, nurtureStatusFilter, nurtureDeliveryFilter, nurtureIntentFilter, phoneCountryFilter, filledFormFilter, metaAdId, metaCampaignId, metaMatched, recentlyAssigned, silentMinDays }],
    queryFn: ({ pageParam = 1 }) => {
      const [sortByField, orderField] = sort.split('_');
      return api.get<{ items: LeadItem[]; total: number }>('/leads', {
        page: pageParam,
        limit: TABLE_PAGE_SIZE,
        sortBy: sortByField,
        sortOrder: orderField,
        ...facetListParams,
      });
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0);
      return lastPage.items.length > 0 && loaded < lastPage.total ? allPages.length + 1 : undefined;
    },
    enabled: viewMode === 'table',
  });
  const leadsData = useMemo(
    () =>
      leadsPages
        ? { items: leadsPages.pages.flatMap((p) => p.items), total: leadsPages.pages[0]?.total ?? 0 }
        : undefined,
    [leadsPages],
  );
  const loadMoreLeadsRef = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = loadMoreLeadsRef.current;
    if (!el || viewMode !== 'table') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMoreLeads && !isFetchingMoreLeads) fetchNextLeadsPage();
      },
      { rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode, hasMoreLeads, isFetchingMoreLeads, fetchNextLeadsPage, leadsData?.items.length]);

  const { data: providerWaiting, refetch: refetchProviderWaiting } = useQuery<{
    count: number;
    message: string;
    items: Array<{ id: string; name: string; conversationId: string | null }>;
    resumeJob?: {
      jobId: string;
      status: 'running' | 'completed' | 'failed';
      total: number;
      processed: number;
      resumedCount: number;
      skippedCount: number;
      failedCount: number;
      currentLeadName: string | null;
      startedAt: string;
      updatedAt: string;
      finishedAt: string | null;
      error: string | null;
    } | null;
  }>({
    queryKey: ['leads-ai-provider-waiting'],
    queryFn: () => api.get('/leads/ai-provider-waiting'),
    refetchInterval: (query) =>
      query.state.data?.resumeJob?.status === 'running' ? 2000 : 60_000,
  });

  const resumeJob = providerWaiting?.resumeJob ?? null;
  const isResumeRunning = resumeJob?.status === 'running';
  const resumeProgressPct =
    resumeJob && resumeJob.total > 0
      ? Math.min(100, Math.round((resumeJob.processed / resumeJob.total) * 100))
      : 0;

  const resumeProviderWaitingMutation = useMutation({
    mutationFn: () => api.post('/leads/ai-provider-waiting/resume', {}),
    onSuccess: () => {
      refetchProviderWaiting();
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('webSales.leads.resumeFailed'),
        message: err?.message || t('webSales.leads.resumeStartFailed'),
        color: 'danger',
      });
    },
  });

  const resumeJobStatus = resumeJob?.status;
  // Refresh the lists once a resume job ends (keyed on the job and its status, not every poll).
  useEffect(() => {
    if (resumeJobStatus === 'completed' || resumeJobStatus === 'failed') {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    }
  }, [resumeJob?.jobId, resumeJobStatus, queryClient]);

  useEffect(() => {
    if (!isResumeRunning) return;
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['leads-column'] });
  }, [resumeJob?.processed, isResumeRunning, queryClient]);

  const singleAssigneeFilter =
    assigneeFilter.length === 1 ? assigneeFilter[0] : null;

  // Total leads for the filtered assignee (matches "Reassign all from filtered agent").
  const { data: filteredAssigneeCount, isFetching: filteredAssigneeCountLoading } = useQuery<number>({
    queryKey: ['leads-assignee-count', singleAssigneeFilter],
    queryFn: async () => {
      const res = await api.get<{ total: number }>('/leads', {
        page: 1,
        limit: 1,
        assignedUserId: singleAssigneeFilter,
      });
      return res.total || 0;
    },
    enabled: !!isManager && !!singleAssigneeFilter,
  });

  // AI Filter Mutation
  const aiFilterMutation = useMutation({
    mutationFn: (query: string) =>
      api.post<{ filterSpec: AiFilterSpec; valid: boolean; validationErrors?: string[] }>(
        '/leads/ai-filter',
        { query },
      ),
    onSuccess: (data) => {
      setAiFilterError(null);
      if (!data.valid || !data.filterSpec?.filters?.length) {
        setAiFilterSpec(null);
        setAiFilterError(
          data.filterSpec?.explanation ||
            data.validationErrors?.join(', ') ||
            t('webSales.leadFilters.notUnderstood'),
        );
        queryClient.invalidateQueries({ queryKey: ['leads'] });
        queryClient.invalidateQueries({ queryKey: ['leads-column'] });
        return;
      }
      setAiFilterSpec(data.filterSpec);
      setPage(1);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    },
    onError: (err: any) => {
      setAiFilterError(err.message || t('webSales.leadFilters.parseFailed'));
    },
  });

  const handleAiFilterSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = aiFilterQuery.trim();
    if (!trimmed || aiFilterMutation.isPending) return;
    aiFilterMutation.mutate(trimmed);
  };

  const clearAiFilter = () => {
    setAiFilterSpec(null);
    setAiFilterQuery('');
    setAiFilterError(null);
    setPage(1);
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['leads-column'] });
  };

  const { data: filterCatalog } = useLeadFilterCatalog();
  const filterChipLabel = useFilterChipLabel();
  const removeFilterChip = (index: number) => {
    if (!aiFilterSpec) return;
    const nextFilters = aiFilterSpec.filters.filter((_, i) => i !== index);
    if (nextFilters.length === 0) {
      clearAiFilter();
      return;
    }
    setAiFilterSpec({ ...aiFilterSpec, filters: nextFilters });
    setPage(1);
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['leads-column'] });
  };

  const applyFilterSpec = (spec: AiFilterSpec | null) => {
    setAiFilterSpec(spec);
    setAiFilterError(null);
    setPage(1);
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['leads-column'] });
  };

  const { data: filterPresets = [] } = useQuery<FilterPreset[]>({
    queryKey: ['lead-filter-presets'],
    queryFn: () => api.get('/leads/filter-presets'),
  });

  const savePresetMutation = useMutation({
    mutationFn: (payload: { name: string; filterSpec: AiFilterSpec; isShared?: boolean }) =>
      api.post('/leads/filter-presets', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead-filter-presets'] });
      setPresetName('');
      setPresetShared(false);
      closeSavePreset();
    },
    onError: (err: any) => alert(err.message || t('webSales.leads.presetFailed')),
  });

  const deletePresetMutation = useMutation({
    mutationFn: (presetId: string) => api.delete(`/leads/filter-presets/${presetId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead-filter-presets'] });
      setPresetToDelete(null);
    },
  });

  const handleSavePreset = () => {
    if (!aiFilterSpec?.filters?.length || !presetName.trim()) return;
    savePresetMutation.mutate({
      name: presetName.trim(),
      filterSpec: aiFilterSpec,
      isShared: isManager ? presetShared : false,
    });
  };

  // Create Lead Mutation
  const createMutation = useMutation({
    mutationFn: (newLead: any) => api.post('/leads', newLead),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
      resetForm();
      closeCreateModal();
    },
    onError: (err: any) => {
      alert(t('webSales.leads.createErr', { reason: err.message }));
    },
  });

  // Update Lead Stage Mutation
  const updateStageMutation = useMutation({
    mutationFn: ({ id, stageId }: { id: string; stageId: string }) => api.put(`/leads/${id}`, { stageId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    },
  });

  // §10bs: dropping a lead on a Won column asks for the sale amount (used for cost-per-sale reports).
  const [pendingWinLeadId, setPendingWinLeadId] = useState<string | null>(null);
  const [winAmount, setWinAmount] = useState<number | ''>('');
  const markWonMutation = useMutation({
    // value null = the person chose to skip the amount (S3).
    mutationFn: ({ id, value }: { id: string; value: number | null }) =>
      api.post(`/leads/${id}/mark-customer`, value === null ? { valueSkipped: true } : { value }),
    onSuccess: () => {
      setPendingWinLeadId(null);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
      notifications.show({ title: t('webSales.leads.markedCustomer'), message: t('webSales.leads.saleSaved'), color: 'primary' });
    },
    onError: (err: any) => {
      notifications.show({ title: t('webSales.leadDetail.markCustomerFailed'), message: err?.message || t('app.tryAgain'), color: 'danger' });
    },
  });
  const boardStageChanger = {
    isPending: updateStageMutation.isPending,
    mutate: (vars: { id: string; stageId: string }) => {
      if (dynamicStages.find((s) => s.value === vars.stageId)?.kind === 'won') {
        setWinAmount('');
        setPendingWinLeadId(vars.id);
        return;
      }
      updateStageMutation.mutate(vars);
    },
  };

  // Socket Realtime sync
  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leads-column'] });
    };

    socket.on('lead:lead:created', handleUpdate);
    socket.on('lead:lead:updated', handleUpdate);
    socket.on('lead:stage:updated', handleUpdate);
    socket.on('lead:lead:assigned', handleUpdate);

    return () => {
      socket.off('lead:lead:created', handleUpdate);
      socket.off('lead:lead:updated', handleUpdate);
      socket.off('lead:stage:updated', handleUpdate);
      socket.off('lead:lead:assigned', handleUpdate);
    };
  }, [queryClient]);

  const resetForm = () => {
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormCompany('');
    setFormValue(0);
    setFormPriority('medium');
    setFormStage('new');
    setFormTags([]);
    setFormAssignee(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName) return;

    const parsedTags = formTags
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const payload = {
      name: formName,
      email: formEmail || undefined,
      phone: formPhone || undefined,
      company: formCompany || undefined,
      value: formValue,
      priority: formPriority,
      stageId: formStage === 'new' ? undefined : formStage,
      tags: parsedTags,
      assignedUserId: formAssignee || undefined,
    };

    createMutation.mutate(payload);
  };

  const formatIntent = (intent: string) => {
    if (!intent) return '';
    return intent
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const formatTag = (tag: string) => {
    if (!tag) return '';
    return tag
      .replace(/-/g, ' ')
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const getPriorityColor = (priority: string): BadgeProps['color'] => {
    switch (priority) {
      case 'urgent':
        return 'danger';
      case 'high':
        return 'warning';
      case 'medium':
        return 'caution';
      default:
        return 'neutral';
    }
  };

  const leadItems = leadsData?.items || [];

  const leadCountParams = useMemo(
    () => ({ page: 1, limit: 1, ...facetListParams }),
    [facetListParams],
  );

  const primaryFiltersActive = [
    stageFilter.length,
    assigneeFilter.length,
    priorityFilter.length,
    recentlyAssigned ? 1 : 0,
  ].filter(Boolean).length;
  const moreFiltersActive = [
    nurtureSegmentFilter.length,
    nurtureStatusFilter.length,
    nurtureIntentFilter.length,
    phoneCountryFilter.length,
    filledFormFilter.length,
    nurtureDeliveryFilter.length,
    silentMinDays ? 1 : 0,
    instanceFilter.length,
    tagFilter.length,
    sort !== 'createdAt_desc' ? 1 : 0,
    startDate ? 1 : 0,
    endDate ? 1 : 0,
  ].filter(Boolean).length;

  const hasLeadFilters = Object.keys(leadCountParams).some(
    (key) => key !== 'page' && key !== 'limit',
  );

  const { data: filteredCountData, isFetching: filteredCountLoading } = useQuery<{
    total: number;
  }>({
    queryKey: ['leads-header-count', leadCountParams],
    queryFn: () => api.get('/leads', leadCountParams),
    // Table view already gets the total from the list request; only kanban needs this.
    enabled: viewMode !== 'table',
  });

  const filteredLeadTotal =
    viewMode === 'table' && typeof leadsData?.total === 'number'
      ? leadsData.total
      : filteredCountData?.total;
  const orgLeadTotal = leadFacets?.total;

  const campaignLeadQuery: CampaignLeadQuery = {
    ...facetListParams,
  };

  return (
    <Stack gap="md">
      <Modal opened={!!pendingWinLeadId} onClose={() => setPendingWinLeadId(null)} title={t('webSales.leadDetail.markCustomerTitle')} centered>
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('webSales.leadDetail.saleAmountHint')}</Text>
          <NumberInput
            label={t('webSales.leadDetail.saleAmount')}
            placeholder={t('webSales.leadDetail.eg250000')}
            min={1}
            thousandSeparator=","
            value={winAmount}
            onChange={(v) => setWinAmount(typeof v === 'number' ? v : '')}
            required
            data-autofocus
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPendingWinLeadId(null)}>{t('app.cancel')}</Button>
            <Button
              variant="subtle"
              color="gray"
              disabled={markWonMutation.isPending}
              onClick={() => pendingWinLeadId && markWonMutation.mutate({ id: pendingWinLeadId, value: null })}
            >
              {t('webSalesValue.markCustomer.skip')}
            </Button>
            <Button
              color="primary"
              loading={markWonMutation.isPending}
              disabled={!(typeof winAmount === 'number' && winAmount > 0)}
              onClick={() => pendingWinLeadId && typeof winAmount === 'number' && markWonMutation.mutate({ id: pendingWinLeadId, value: winAmount })}
            >
              {t('webSales.leadDetail.markCustomer')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Group justify="space-between" align="center" className="vq-leads-head">
        <Stack gap={0}>
          <Title order={2}>
            {t('webSales.leads.title')}
          </Title>
          <Text size="sm" c="dimmed" className="vq-leads-intro">
            {t('webSales.leads.intro')}
          </Text>
          <Group gap={6} align="baseline" wrap="wrap" className="vq-leads-total">
            {typeof orgLeadTotal === 'number' ? (
              <Text fw={700} size="md" style={{ fontFamily: 'inherit', lineHeight: 1.3, fontVariantNumeric: 'tabular-nums' }}>
                {orgLeadTotal.toLocaleString()}
              </Text>
            ) : (
              <Skeleton height={18} width={56} radius="sm" data-testid="leads-total-skeleton" aria-hidden />
            )}
            <Text size="sm" c="dimmed">
              {t('webSales.leads.totalLeads')}
            </Text>
            {hasLeadFilters && (
              <Text size="sm" c="primary" fw={600}>
                {'· '}
                {(filteredCountLoading || (viewMode === 'table' && isLoading)) &&
                filteredLeadTotal === undefined
                  ? t('webSales.leads.filtering')
                  : t('webSales.leads.matchingFilters', { n: (filteredLeadTotal ?? 0).toLocaleString() })}
              </Text>
            )}
          </Group>
        </Stack>
        <Group className="vq-leads-toolbar">
          <SegmentedControl
            value={viewMode}
            onChange={(val) => {
              setViewMode(val);
              setPage(1);
            }}
            data={[
              { label: t('webSales.leads.kanban'), value: 'kanban' },
              { label: t('webSales.leads.listTable'), value: 'table' },
            ]}
          />
          <Button
            variant="light"
            color="primary"
            leftSection={<IconUpload size={16} />}
            onClick={openImportModal}
            style={{ fontFamily: 'inherit' }}
          >
            {t('webSales.leads.importBtn')}
          </Button>
          {isManager && (
            <Button
              variant="light"
              color="primary"
              leftSection={<IconFilter size={16} />}
              onClick={openCampaignModal}
              style={{ fontFamily: 'inherit' }}
            >
              {t('webSales.leads.followupCampaign')}
            </Button>
          )}
          {isManager && (
            <Button
              variant="light"
              color="primary"
              leftSection={<IconSpeakerphone size={16} />}
              onClick={openBroadcastModal}
              style={{ fontFamily: 'inherit' }}
            >
              {t('webSales.leads.createBroadcast')}
            </Button>
          )}
          <Button color="primary" onClick={openCreateModal} style={{ fontFamily: 'inherit' }} className="vq-leads-add">
            {t('webSales.leads.addLead')}
          </Button>
        </Group>
      </Group>

      {(metaAdId || metaCampaignId || metaMatched) && (
        <Alert
          color="primary"
          variant="light"
          title={t('webSales.leads.metaFiltered')}
          withCloseButton
          onClose={clearMetaFilter}
        >
          <Group gap="xs" wrap="wrap">
            <Text size="sm">
              {metaAdId || metaCampaignId ? (
                <>
                  {t('webSales.leads.showingMatched')}{' '}
                  {metaAdId ? t('webSales.metaAds.levelAd') : t('webSales.metaAds.levelCampaign')}{' '}
                  <Text span fw={600}>
                    {metaLabel || metaAdId || metaCampaignId}
                  </Text>
                </>
              ) : (
                <>
                  {t('webSales.leads.showingMeta')}
                  {metaLabel ? (
                    <>
                      {' '}
                      (<Text span fw={600}>{metaLabel}</Text>)
                    </>
                  ) : null}
                </>
              )}
              {stageFilter.length
                ? ` · ${t('webSales.leads.stageFilterActive')}`
                : ''}
              {startDate && endDate
                ? ` (${new Date(startDate).toLocaleDateString()} – ${new Date(endDate).toLocaleDateString()})`
                : ''}
              . {t('webSales.leads.unmatchedNote')}
            </Text>
            <Button size="xs" variant="subtle" onClick={clearMetaFilter}>
              {t('webSales.leads.clearFilter')}
            </Button>
          </Group>
        </Alert>
      )}

      {((providerWaiting?.count ?? 0) > 0 ||
        resumeJob?.status === 'running' ||
        resumeJob?.status === 'completed' ||
        resumeJob?.status === 'failed') && (
        <Alert
          color={
            resumeJob?.status === 'completed'
              ? 'primary'
              : resumeJob?.status === 'failed'
                ? 'danger'
                : 'warning'
          }
          variant="light"
          radius="md"
          title={
            isResumeRunning
              ? t('webSales.leads.resuming')
              : resumeJob?.status === 'completed'
                ? t('webSales.leads.resumeComplete')
                : resumeJob?.status === 'failed'
                  ? t('webSales.leads.resumeFailed')
                  : t('webSales.leads.providerDown')
          }
        >
          <Stack gap="sm">
            {isResumeRunning && resumeJob ? (
              <>
                <Text size="sm">
                  {t('webSales.leads.resumingN', { n: resumeJob.processed, total: resumeJob.total })}
                  {resumeJob.currentLeadName
                    ? ` — ${resumeJob.currentLeadName}`
                    : ''}
                </Text>
                <Progress
                  value={resumeProgressPct}
                  color="warning"
                  size="lg"
                  radius="sm"
                  animated
                />
                <Text size="xs" c="dimmed">
                  {t('webSales.leads.resumedN', { n: resumeJob.resumedCount })}
                  {resumeJob.failedCount ? ` · ${t('webSales.leads.failedN', { n: resumeJob.failedCount })}` : ''}
                  {resumeJob.skippedCount ? ` · ${t('webSales.leads.skippedN', { n: resumeJob.skippedCount })}` : ''}
                  . {t('webSales.leads.canRefresh')}
                </Text>
              </>
            ) : resumeJob?.status === 'completed' ? (
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Stack gap={4} style={{ flex: 1, minWidth: 220 }}>
                  <Text size="sm">
                    {t('webSales.leads.resumedOf', { n: resumeJob.resumedCount, total: resumeJob.total })}
                    {resumeJob.failedCount
                      ? ` ${t('webSales.leads.failedN', { n: resumeJob.failedCount })}.`
                      : ''}
                  </Text>
                  {resumeJob.failedCount > 0 && resumeJob.error && (
                    <Text size="xs" c="dimmed">
                      {resumeJob.error}
                    </Text>
                  )}
                  {(providerWaiting?.count ?? 0) > 0 && (
                    <Text size="xs" c="dimmed">
                      {t('webSales.leads.stillWaiting', { n: providerWaiting!.count })}
                    </Text>
                  )}
                </Stack>
                {(providerWaiting?.count ?? 0) > 0 && (
                  <Button
                    color="warning"
                    loading={resumeProviderWaitingMutation.isPending}
                    onClick={() => resumeProviderWaitingMutation.mutate()}
                  >
                    {t('webSales.leads.resumeRemaining')}
                  </Button>
                )}
              </Group>
            ) : resumeJob?.status === 'failed' ? (
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Text size="sm">
                  {resumeJob.error || t('webSales.leads.resumeJobFailed')}
                </Text>
                <Button
                  color="danger"
                  variant="light"
                  loading={resumeProviderWaitingMutation.isPending}
                  onClick={() => resumeProviderWaitingMutation.mutate()}
                >
                  {t('webSales.leads.retryResume')}
                </Button>
              </Group>
            ) : (
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Stack gap={4} style={{ flex: 1, minWidth: 220 }}>
                  <Text size="sm">
                    {providerWaiting?.message ||
                      t('webSales.leads.waitingQuota', { n: providerWaiting?.count ?? 0 })}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('webSales.leads.afterRecharge')}
                  </Text>
                  {(providerWaiting?.items?.length ?? 0) > 0 && (
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {t('webSales.leads.waitingLabel')} {providerWaiting!.items.slice(0, 8).map((l) => l.name || t('webSales.enquiries.lead')).join(', ')}
                      {providerWaiting!.count > 8 ? ` ${t('webSales.leadDetail.plusMore', { n: providerWaiting!.count - 8 })}` : ''}
                    </Text>
                  )}
                </Stack>
                <Button
                  color="warning"
                  loading={resumeProviderWaitingMutation.isPending}
                  onClick={() => resumeProviderWaitingMutation.mutate()}
                >
                  {t('webSales.leads.resumeWaiting')}
                </Button>
              </Group>
            )}
          </Stack>
        </Alert>
      )}

      {/* AI SMART FILTER */}
      <Card padding="sm" radius="md" className="vq-leads-ai" style={{ background: 'var(--color-bg-card)', border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 35%, transparent)' }}>
        <Stack gap="xs">
          <form onSubmit={handleAiFilterSubmit}>
            <Group align="center" gap="sm" wrap="wrap">
              <TextInput
                style={{ flex: '1 1 260px' }}
                aria-label={t('webSales.leadFilters.aiSmartFilter')}
                leftSection={<IconSparkles size={16} color="var(--color-action-primary)" />}
                placeholder={`${t('webSales.leadFilters.aiSmartFilter')} · ${t('webSales.leadFilters.aiPlaceholder')}`}
                value={aiFilterQuery}
                onChange={(e) => setAiFilterQuery(e.currentTarget.value)}
                disabled={aiFilterMutation.isPending}
              />
              <Button
                type="submit"
                color="primary"
                loading={aiFilterMutation.isPending}
                leftSection={<IconSparkles size={16} />}
              >
                {t('webSales.leadFilters.applyAi')}
              </Button>
              {aiFilterSpec && (
                <>
                  <Button
                    variant="light"
                    color="primary"
                    leftSection={<IconBookmark size={16} />}
                    onClick={openSavePreset}
                  >
                    {t('webSales.leadFilters.savePreset')}
                  </Button>
                  <Button variant="subtle" color="neutral" onClick={clearAiFilter}>
                    {t('webSales.leadFilters.clearAll')}
                  </Button>
                </>
              )}
            </Group>
          </form>
          {aiFilterError && (
            <Alert color="warning" variant="light" radius="md">
              {aiFilterError}
            </Alert>
          )}
          {filterPresets.length > 0 && (
            <Group gap="xs">
              <Text size="xs" c="dimmed" fw={600}>{t('webSales.leadFilters.savedPresets')}</Text>
              {filterPresets.map((preset) => (
                <Badge
                  key={preset.id}
                  variant="outline"
                  color="neutral"
                  size="lg"
                  style={{ cursor: 'pointer', paddingRight: 4 }}
                  onClick={() => applyFilterSpec(canonicalFilterSpec(preset.filterSpec, filterCatalog))}
                  rightSection={
                    <Tooltip label={t('webSales.leadFilters.deletePreset')}>
                      <ActionIcon
                        size="xs"
                        variant="transparent"
                        color="neutral"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPresetToDelete(preset);
                        }}
                      >
                        <IconX size={12} />
                      </ActionIcon>
                    </Tooltip>
                  }
                >
                  {preset.name}{preset.isShared ? ` · ${t('webSales.leadFilters.shared')}` : ''}
                </Badge>
              ))}
            </Group>
          )}
          {aiFilterSpec && (
            <Stack gap={4}>
              {aiFilterSpec.explanation && (
                <Text size="sm" c="dimmed">
                  {aiFilterSpec.explanation}
                </Text>
              )}
              <Group gap="xs">
                {aiFilterSpec.filters.map((f, idx) => (
                  <Badge
                    key={`${f.field}-${idx}`}
                    variant="light"
                    color="primary"
                    size="lg"
                    rightSection={
                      <Tooltip label={t('webSales.leadFilters.removeFilter')}>
                        <ActionIcon
                          size="xs"
                          variant="transparent"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFilterChip(idx);
                          }}
                        >
                          <IconX size={12} />
                        </ActionIcon>
                      </Tooltip>
                    }
                  >
                    {filterChipLabel(f)}
                  </Badge>
                ))}
              </Group>
            </Stack>
          )}
          {/* SEARCH + FILTERS share the AI card so the board starts higher */}
          <Box className="vq-leads-filters" pt={4} style={{ borderTop: '1px solid var(--color-border-default)' }}>
          <Stack gap="xs">
              <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                {filtersOpen ? (
                  <Text size="xs" fw={700} c="var(--color-text-secondary)" className="vq-leads-eyebrow" style={{ letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                    {t('webSales.leads.searchFilters')}
                  </Text>
                ) : (
                  <TextInput
                    className="vq-leads-search"
                    aria-label={t('webSales.leads.searchLeads')}
                    placeholder={t('webSales.leads.searchPh')}
                    leftSection={<IconSearch size={14} />}
                    value={searchInput}
                    onChange={(e) => {
                      setSearch(e.currentTarget.value);
                      setPage(1);
                    }}
                    style={{ flex: '1 1 220px', maxWidth: 360 }}
                  />
                )}
                <Group gap={4} wrap="nowrap">
                  {filtersOpen && (
                    <Button
                      variant="subtle"
                      size="compact-sm"
                      color="primary"
                      aria-expanded={moreFiltersOpen}
                      rightSection={moreFiltersOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                      onClick={toggleMoreFilters}
                    >
                      {moreFiltersOpen
                        ? t('webSales.leads.fewerFilters')
                        : moreFiltersActive > 0
                          ? t('webSales.leads.moreFiltersN', { n: moreFiltersActive })
                          : t('webSales.leads.moreFilters')}
                    </Button>
                  )}
                  <Button
                    variant={filtersOpen ? 'subtle' : 'light'}
                    size="compact-sm"
                    color={filtersOpen ? 'neutral' : 'primary'}
                    aria-expanded={filtersOpen}
                    leftSection={<IconFilter size={14} />}
                    onClick={toggleFiltersOpen}
                  >
                    {filtersOpen
                      ? t('webSales.leads.hideFilters')
                      : primaryFiltersActive + moreFiltersActive > 0
                        ? t('webSales.leads.showFiltersN', { n: primaryFiltersActive + moreFiltersActive })
                        : t('webSales.leads.showFilters')}
                  </Button>
                </Group>
              </Group>
              <Collapse expanded={filtersOpen}>
              <Stack gap="xs">
              <SimpleGrid cols={{ base: 1, sm: 2, md: 5 }} spacing="sm">
                <TextInput
                  className="vq-leads-search"
                  label={t('webSales.leads.searchLeads')}
                  placeholder={t('webSales.leads.searchPh')}
                  value={searchInput}
                  onChange={(e) => {
                    setSearch(e.currentTarget.value);
                    setPage(1);
                  }}
                />
                {/* A real input label so its baseline lines up with the fields beside it. */}
                <Input.Wrapper label={t('webSales.leads.newlyAssigned')} className="vq-leads-newly">
                  <Badge
                    display="flex"
                    mt={6}
                    size="lg"
                    variant={recentlyAssigned ? 'filled' : 'light'}
                    color="warning"
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setRecentlyAssigned((v) => !v);
                      setPage(1);
                    }}
                  >
                    {recentlyAssigned ? `${t('webSales.leads.last7')} · ${t('webSales.leads.on')}` : t('webSales.leads.last7')}
                  </Badge>
                </Input.Wrapper>

                <MultiSelect
                  label={t('webSales.leads.pipelineStage')}
                  placeholder={t('webSales.leads.allStages')}
                  data={dynamicStages.map((s) => ({
                    value: s.value,
                    label: withCount(s.label, leadFacets?.byStage?.[s.value]),
                  }))}
                  value={stageFilter}
                  onChange={(val) => {
                    setStageFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                {!isAgent && (
                  <MultiSelect
                    label={t('webSales.leadDetail.assignedAgent')}
                    placeholder={t('webSales.callReport.allAgents')}
                    data={[
                      {
                        value: 'unassigned',
                        label: withCount(
                          t('webSales.leads.unassigned'),
                          leadFacets?.byAssignee?.unassigned,
                        ),
                      },
                      ...usersList.map((u) => ({
                        value: u.id,
                        label: withCount(u.name, leadFacets?.byAssignee?.[u.id]),
                      })),
                    ]}
                    value={assigneeFilter}
                    onChange={(val) => {
                      setAssigneeFilter(val);
                      setPage(1);
                    }}
                    clearable
                    searchable
                    hidePickedOptions={false}
                    comboboxProps={FILTER_COMBO_PROPS}
                  />
                )}

                <MultiSelect
                  label={t('webSales.leads.leadPriority')}
                  placeholder={t('webSales.leads.allPriorities')}
                  data={[
                    {
                      value: 'low',
                      label: withCount(t('webSales.routing.prioLow'), leadFacets?.byPriority?.low),
                    },
                    {
                      value: 'medium',
                      label: withCount(t('webSales.routing.prioMedium'), leadFacets?.byPriority?.medium),
                    },
                    {
                      value: 'high',
                      label: withCount(t('webSales.routing.prioHigh'), leadFacets?.byPriority?.high),
                    },
                    {
                      value: 'urgent',
                      label: withCount(t('webSales.routing.prioUrgent'), leadFacets?.byPriority?.urgent),
                    },
                  ]}
                  value={priorityFilter}
                  onChange={(val) => {
                    setPriorityFilter(val);
                    setPage(1);
                  }}
                  clearable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />
              </SimpleGrid>
              <Collapse expanded={moreFiltersOpen}>
              <SimpleGrid cols={{ base: 1, sm: 2, md: 5 }} spacing="sm">
                <MultiSelect
                  label={t('webSales.leadImport.leadType')}
                  placeholder={t('webSales.leads.allLeadTypes')}
                  data={vocabSegments.map((s: any) => ({
                    value: s.id,
                    label: withCount(
                      s.label,
                      leadFacets?.bySegment?.[s.id],
                    ),
                  }))}
                  value={nurtureSegmentFilter}
                  onChange={(val) => {
                    setNurtureSegmentFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.leads.nurtureStatus')}
                  placeholder={t('webSales.leads.allStatuses')}
                  data={vocabStatuses.map((s: any) => ({
                    value: s.id,
                    label: withCount(
                      s.label,
                      leadFacets?.byEngagementStatus?.[s.id],
                    ),
                  }))}
                  value={nurtureStatusFilter}
                  onChange={(val) => {
                    setNurtureStatusFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.leads.nurtureIntent')}
                  placeholder={t('webSales.leads.allIntents')}
                  data={vocabIntents.map((s: any) => ({
                    value: s.id,
                    label: withCount(s.label, leadFacets?.byIntent?.[s.id]),
                  }))}
                  value={nurtureIntentFilter}
                  onChange={(val) => {
                    setNurtureIntentFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.routing.phoneCountry')}
                  placeholder={t('webSales.leads.allCountries')}
                  data={phoneCountryOptions(leadFacets?.byPhoneCountry, phoneCountryFilter)}
                  value={phoneCountryFilter}
                  onChange={(val) => {
                    setPhoneCountryFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.leads.filledForm')}
                  placeholder={linkedForms.length ? t('webSales.leads.anyForm') : t('webSales.metaAds.noLinkedForm')}
                  data={linkedForms.map((f) => ({
                    value: f.formId,
                    label: `${f.name}${f.isVisitForm ? ` · ${t('webSales.leads.visit')}` : ''} (${f.leadCount})`,
                  }))}
                  value={filledFormFilter}
                  onChange={(val) => {
                    setFilledFormFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.leadDetail.deliveryState')}
                  placeholder={t('webSales.leads.allStates')}
                  data={[
                    {
                      value: 'ok',
                      label: withCount(
                        t('webSales.leadDetail.activeAutomation'),
                        leadFacets?.byDeliveryState?.ok,
                      ),
                    },
                    {
                      value: 'window_blocked',
                      label: withCount(
                        t('webSales.leadDetail.window24'),
                        leadFacets?.byDeliveryState?.window_blocked,
                      ),
                    },
                    {
                      value: 'human_required',
                      label: withCount(
                        t('webSales.leadDetail.needsHuman'),
                        leadFacets?.byDeliveryState?.human_required,
                      ),
                    },
                  ]}
                  value={nurtureDeliveryFilter}
                  onChange={(val) => {
                    setNurtureDeliveryFilter(val);
                    setPage(1);
                  }}
                  clearable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <Select
                  label={t('webSales.leads.silentFor')}
                  placeholder={t('webSales.leads.any')}
                  description={t('webSales.leads.silentHint')}
                  inputWrapperOrder={['label', 'input', 'description']}
                  data={[
                    { value: '7', label: t('webSales.leads.d7') },
                    { value: '30', label: t('webSales.leads.d30') },
                    { value: '90', label: t('webSales.leads.d90') },
                  ]}
                  value={silentMinDays}
                  onChange={(val) => {
                    setSilentMinDays(val);
                    setPage(1);
                  }}
                  clearable
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.routing.leadSource')}
                  placeholder={t('webSales.leads.allSources')}
                  data={instanceOptions}
                  value={instanceFilter}
                  onChange={(val) => {
                    setInstanceFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <MultiSelect
                  label={t('webSales.leads.filterTag')}
                  placeholder={t('webSales.leads.allTags')}
                  data={leadTagOptions}
                  value={tagFilter}
                  onChange={(val) => {
                    setTagFilter(val);
                    setPage(1);
                  }}
                  clearable
                  searchable
                  hidePickedOptions={false}
                  comboboxProps={FILTER_COMBO_PROPS}
                />

                <Select
                  label={t('webSales.leads.sortLeads')}
                  placeholder={t('webSales.leads.sortPh')}
                  data={[
                    { value: 'createdAt_desc', label: t('webSales.leads.sNewest') },
                    { value: 'createdAt_asc', label: t('webSales.leads.sOldest') },
                    { value: 'value_desc', label: t('webSales.leads.sValueHigh') },
                    { value: 'value_asc', label: t('webSales.leads.sValueLow') },
                    { value: 'priority_desc', label: t('webSales.leads.sPriority') },
                    { value: 'buyingSignals_desc', label: t('webSales.leads.sSignals') },
                  ]}
                  value={sort}
                  onChange={(val) => {
                    setSort(val || 'createdAt_desc');
                    setPage(1);
                  }}
                  comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
                />

                <TextInput
                  {...nativeDateProps('datetime-local')}
                  label={t('webSales.leads.startDt')}
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.currentTarget.value);
                    setPage(1);
                  }}
                />

                <TextInput
                  {...nativeDateProps('datetime-local')}
                  label={t('webSales.leads.endDt')}
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.currentTarget.value);
                    setPage(1);
                  }}
                />
              </SimpleGrid>
              </Collapse>
              </Stack>
              </Collapse>
          </Stack>
          </Box>
        </Stack>
      </Card>

      <LeadIntelligenceFilters
        showAiCard={false}
        aiFilterSpec={aiFilterSpec}
        onChange={applyFilterSpec}
        canSharePresets={!!isManager}
        subjectLabel="leads"
        countMode="leads"
        matchedResultTotal={filteredLeadTotal}
        listQuery={facetListParams}
        collapsibleKey="vq-lead-intel-open"
      />

      <Modal
        opened={savePresetOpened}
        onClose={closeSavePreset}
        title={t('webSales.leadFilters.saveFilterPreset')}
        centered
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <TextInput
            label={t('webSales.leadFilters.presetName')}
            placeholder={t('webSales.leadFilters.presetNamePh')}
            value={presetName}
            onChange={(e) => setPresetName(e.currentTarget.value)}
          />
          {isManager && (
            <Checkbox
              label={t('webSales.leadFilters.shareTeam')}
              checked={presetShared}
              onChange={(e) => setPresetShared(e.currentTarget.checked)}
            />
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={closeSavePreset}>{t('app.cancel')}</Button>
            <Button
              color="primary"
              loading={savePresetMutation.isPending}
              disabled={!presetName.trim() || !aiFilterSpec?.filters?.length}
              onClick={handleSavePreset}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!presetToDelete}
        onClose={() => setPresetToDelete(null)}
        title={t('webSales.leadFilters.deletePresetQ')}
        centered
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <Text size="sm">
            {t('webSales.leadFilters.deletePresetBody', { name: presetToDelete?.name || '' })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPresetToDelete(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="danger"
              loading={deletePresetMutation.isPending}
              onClick={() => {
                if (presetToDelete) deletePresetMutation.mutate(presetToDelete.id);
              }}
            >
              {t('webSales.leadFilters.deletePreset')}
            </Button>
          </Group>
        </Stack>
      </Modal>


      {/* Bulk reassign appears once there is something to move: picked cards/rows or one agent filtered. */}
      {isManager && (selectedLeadIds.length > 0 || !!singleAssigneeFilter) && (
        <Card
          padding="sm"
          radius="md"
          style={{ background: 'var(--color-bg-card)', border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 35%, transparent)' }}
        >
          <Group gap="md" align="flex-end" wrap="wrap">
            <Select
              label={t('webSales.leads.bulkTo')}
              placeholder={t('webSales.routing.pickAgents')}
              data={usersList.map((u) => ({ value: u.id, label: u.name }))}
              value={bulkAssignee}
              onChange={setBulkAssignee}
              searchable
              clearable
              w={240}
              comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
            />
            <Button
              color="primary"
              loading={bulkReassigning}
              disabled={!bulkAssignee || selectedLeadIds.length === 0}
              onClick={() => {
                if (!bulkAssignee) return;
                void runBulkReassign({
                  leadIds: selectedLeadIds,
                  assignedUserId: bulkAssignee,
                });
              }}
            >
              {t('webSales.leads.reassignSelected', { n: selectedLeadIds.length })}
            </Button>
            {singleAssigneeFilter && (
              <Button
                variant="light"
                color="primary"
                loading={bulkReassigning || filteredAssigneeCountLoading}
                disabled={!bulkAssignee || (filteredAssigneeCount ?? 0) === 0}
                onClick={async () => {
                  if (!bulkAssignee) return;
                  const count = filteredAssigneeCount ?? 0;
                  const fromLabel =
                    singleAssigneeFilter === 'unassigned'
                      ? t('webSales.leads.unassigned')
                      : usersList.find((u) => u.id === singleAssigneeFilter)?.name || t('webSales.leads.filteredAgent');
                  const toLabel =
                    usersList.find((u) => u.id === bulkAssignee)?.name || t('webSales.leads.selectedAgent');
                  if (
                    !(await askConfirm(t('webSales.leads.reassignAllQ', { n: count.toLocaleString(), from: fromLabel, to: toLabel })))
                  ) {
                    return;
                  }
                  void runBulkReassign({
                    fromAssignedUserId: singleAssigneeFilter,
                    assignedUserId: bulkAssignee,
                  });
                }}
              >
                {t('webSales.leads.reassignAllBtn', { n: filteredAssigneeCountLoading ? '…' : (filteredAssigneeCount ?? 0).toLocaleString() })}
              </Button>
            )}
            {selectedLeadIds.length > 0 && (
              <Button variant="subtle" color="neutral" onClick={clearLeadSelection}>
                {t('webSales.leads.clearSelection')}
              </Button>
            )}
            <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 200 }}>
              {t('webSales.leads.bulkHint')}
            </Text>
          </Group>
        </Card>
      )}

      {/* RENDER VIEW MODE */}
      {isLoading ? (
        <Box p="xl" style={{ textAlign: 'center' }}><Loader color="primary" /></Box>
      ) : viewMode === 'kanban' ? (
        /* KANBAN BOARD */
        <Box style={{ overflowX: 'auto', paddingBottom: '16px' }}>
          <Group align="flex-start" gap="md" style={{ minWidth: '1200px', flexWrap: 'nowrap' }}>
            {boardStages.map((col) => (
              <KanbanColumn
                key={col.value}
                col={col}
                boardStageIds={boardStageIds}
                search={search}
                assigneeFilter={assigneeFilter}
                priorityFilter={priorityFilter}
                tagFilter={tagFilter}
                instanceFilter={instanceFilter}
                hasBudgetFilter={hasBudgetFilter}
                aiFiltersJson={aiFiltersJson}
                metaAdId={metaAdId}
                metaCampaignId={metaCampaignId}
                metaMatched={metaMatched}
                setHasBudgetFilter={setHasBudgetFilter}
                sort={sort}
                startDate={startDate}
                endDate={endDate}
                updateStageMutation={boardStageChanger}
                draggedOverStage={draggedOverStage}
                setDraggedOverStage={setDraggedOverStage}
                draggedLeadId={draggedLeadId}
                setDraggedLeadId={setDraggedLeadId}
                router={router}
                formatIntent={formatIntent}
                formatTag={formatTag}
                getPriorityColor={getPriorityColor}
                nurtureSegmentFilter={nurtureSegmentFilter}
                nurtureStatusFilter={nurtureStatusFilter}
                nurtureDeliveryFilter={nurtureDeliveryFilter}
                nurtureIntentFilter={nurtureIntentFilter}
                phoneCountryFilter={phoneCountryFilter}
                filledFormFilter={filledFormFilter}
                recentlyAssigned={recentlyAssigned}
                silentMinDays={silentMinDays}
                intentLabelById={intentLabelById}
                selectionEnabled={!!isManager}
                selectedIds={selectedLeadIds}
                onToggleSelect={toggleLeadSelect}
              />
            ))}
          </Group>
        </Box>
      ) : (
        /* LIST TABLE */
        <Stack gap="md">
          <Card padding={0} radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)', overflow: 'hidden' }}>
            {leadItems.length === 0 ? (
              <Box p="xl" style={{ textAlign: 'center' }}>
                <Text size="sm" c="dimmed">{t('webSales.leads.noLeads')}</Text>
              </Box>
            ) : (
              <Table.ScrollContainer minWidth={1180}>
              <Table verticalSpacing="md" horizontalSpacing="md">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                    {isManager && (
                      <th style={{ width: 36, paddingLeft: '14px' }} />
                    )}
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', paddingLeft: isManager ? undefined : '14px' }}>{t('webSales.leadDetail.contactName')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.customers.company')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webSales.leads.leadValue')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webSales.routing.priority')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.leads.signalsNurture')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left' }}>{t('webSales.leads.pipelineStage')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webSales.leadDetail.assignedAgent')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', whiteSpace: 'nowrap' }}>{t('webSales.leads.nextFollowup')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', textAlign: 'left', paddingRight: '14px' }}>{t('webSales.customers.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {leadItems.map((item) => (
                    <tr key={item.id} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                      {isManager && (
                        <td style={{ paddingLeft: '14px' }}>
                          <Checkbox
                            checked={selectedLeadIds.includes(item.id)}
                            onChange={() => toggleLeadSelect(item.id)}
                            aria-label={t('webSales.leads.selectName', { name: item.name })}
                          />
                        </td>
                      )}
                      <td style={{ paddingLeft: isManager ? undefined : '14px' }}>
                        <Stack gap={2}>
                          <Text size="sm" fw={600} c="var(--color-text-primary)">
                            {item.name}
                          </Text>
                          <Group gap={4}>
                            {item.channelName && (
                              <Badge color={item.channel === 'instagram' ? 'highlight' : item.channel === 'messenger' ? 'primary' : 'primary'} variant="light" size="xs">
                                {item.channel === 'instagram' ? 'IG' : item.channel === 'messenger' ? 'FB' : 'WA'}: {item.channelName}
                              </Badge>
                            )}
                            <Text size="xs" c="var(--color-text-secondary)">
                              {item.phone || item.email || t('webSales.leads.noContact')}
                            </Text>
                          </Group>
                          <LeadFieldRoleChips roles={item.fieldRoles} />
                        </Stack>
                      </td>
                      <td>
                        <Text size="sm" c="var(--color-text-primary)">{item.company || '—'}</Text>
                      </td>
                      <td>
                        <Text size="sm" fw={700} c="var(--color-text-primary)" style={{ whiteSpace: 'nowrap' }}>
                          {parseFloat(item.value) > 0 ? (
                            `₹${parseFloat(item.value).toLocaleString('en-IN')}`
                          ) : leadRoleText(item.fieldRoles, 'budget') ? (
                            leadRoleText(item.fieldRoles, 'budget')
                          ) : (
                            <Text span size="sm" fw={400} c="dimmed">—</Text>
                          )}
                        </Text>
                      </td>
                      <td>
                        <Badge color={getPriorityColor(item.priority)} variant="light" style={{ overflow: 'visible' }} styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}>
                          {t(`webSales.leadDetail.prio_${item.priority}` as AppKey)}
                        </Badge>
                      </td>
                      <td>
                        <Stack gap={4} align="flex-start">
                          {Number(item.aiMemory?.buying_signals) > 0 && (
                            <BuyingSignalBadge score={Number(item.aiMemory.buying_signals)} />
                          )}
                          {(() => {
                            const rawIntent = item.extractedData?.intent || item.aiMemory?.intent;
                            if (!rawIntent) return null;
                            const formatted = formatIntent(rawIntent);
                            return (
                              <Badge
                                size="xs"
                                variant="filled"
                                style={{ textTransform: 'none', whiteSpace: 'normal', height: 'auto', padding: '4px 8px' }}
                                color={
                                  ['high', 'trust'].includes(rawIntent.toLowerCase()) ? 'success' :
                                  ['medium', 'qualified'].includes(rawIntent.toLowerCase()) ? 'info' :
                                  ['faq'].includes(rawIntent.toLowerCase()) ? 'caution' : 'neutral'
                                }
                              >
                                🎯 {formatted}
                              </Badge>
                            );
                          })()}
                          <NurtureTaxonomyBadges lead={item} intentLabelById={intentLabelById} />
                          {item.aiMemory?.buying_signals === undefined &&
                            !item.extractedData?.intent &&
                            !item.aiMemory?.intent &&
                            !item.segment &&
                            !item.engagementStatus &&
                            !(item.intentIds && item.intentIds.length > 0) && (
                              <Text size="xs" c="dimmed">—</Text>
                            )}
                        </Stack>
                      </td>
                      <td>
                        <Stack gap={4}>
                          <StageBadge
                            stageColor={dynamicStages.find((s) => s.value === item.stageId)?.color}
                            stageName={dynamicStages.find((s) => s.value === item.stageId)?.label}
                            variant="filled"
                          >
                            {dynamicStages.find((s) => s.value === item.stageId)?.label}
                          </StageBadge>
                          {item.aiStatus && item.aiStatus !== 'active' && (
                            isAiProviderWaiting(item) ? (
                              <Badge color="warning" variant="light" size="xs" title={item.aiPauseReason || undefined}>
                                {t('webSales.leads.waitingProvider')}
                              </Badge>
                            ) : (
                              <Badge color={item.aiStatus === 'paused_by_system' ? 'danger' : 'caution'} variant="light" size="xs">
                                ⚠️ {t('webSales.leadDetail.aiPaused')}
                              </Badge>
                            )
                          )}
                          {item.parkedForLater && (
                            <Badge color="primary" variant="light" size="xs" title={item.nurtureParkReason || undefined}>
                              {t('webSales.leads.parked')}{item.parkedUntilHint ? `: ${item.parkedUntilHint}` : ''}
                            </Badge>
                          )}
                        </Stack>
                      </td>
                      <td>
                        <AgentLeadAssignHint lead={item} search={search} />
                      </td>
                      <td>
                        {(() => {
                          const nfd = formatNextFollowup(t, item.nfdDueAt);
                          return (
                            <Badge
                              size="sm"
                              variant="light"
                              color={nfd.color}
                              style={{ textTransform: 'none', height: 'auto', whiteSpace: 'normal', lineHeight: 1.3 }}
                              title={item.nfdDueAt ? new Date(item.nfdDueAt).toLocaleString() : undefined}
                            >
                              {nfd.label}
                            </Badge>
                          );
                        })()}
                      </td>
                      <td style={{ paddingRight: '14px' }}>
                        <Button size="xs" variant="light" color="primary" onClick={() => router.push(`/dashboard/leads/${item.id}`)}>
                          {t('webSales.leads.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              </Table.ScrollContainer>
            )}
          </Card>

          <div ref={loadMoreLeadsRef} />
          {leadsData?.total && leadsData.total > 0 ? (
            <Group justify="space-between" align="center" style={{ width: '100%', padding: '0 8px' }}>
              <Text size="sm" c="dimmed">
                {t('webSales.leads.showingRange', { from: 1, to: leadsData.items.length, total: leadsData.total })}
              </Text>
              {isFetchingMoreLeads && <Loader size="sm" color="primary" />}
            </Group>
          ) : null}
        </Stack>
      )}

      {/* CREATE LEAD MODAL */}
      <Modal
        opened={createModalOpened}
        onClose={closeCreateModal}
        title={t('webSales.leads.addNewLead')}
        size="lg"
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' }
        }}
      >
        <form onSubmit={handleSubmit}>
          <Stack gap="md">
            <TextInput
              label={t('webSales.leadDetail.contactName')}
              placeholder="e.g. Ramesh Patel"
              value={formName}
              onChange={(e) => setFormName(e.currentTarget.value)}
              required
            />

            <Group grow>
              <TextInput
                label={t('webSales.customers.email')}
                placeholder="ramesh@gmail.com"
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.currentTarget.value)}
              />

              <TextInput
                label={t('app.phone')}
                placeholder="+91 9876543210"
                value={formPhone}
                onChange={(e) => setFormPhone(e.currentTarget.value)}
              />
            </Group>

            <Group grow>
              <TextInput
                label={t('webSales.leads.companyName')}
                placeholder="e.g. Patel Exports"
                value={formCompany}
                onChange={(e) => setFormCompany(e.currentTarget.value)}
              />

              <NumberInput
                label={t('webSales.leads.estValue')}
                placeholder="0"
                value={formValue}
                onChange={(val) => setFormValue(Number(val))}
                min={0}
              />
            </Group>

            <Group grow>
              <Select
                label={t('webSales.leads.initialStage')}
                data={dynamicStages.map((s) => ({ value: s.value, label: s.label }))}
                value={formStage}
                onChange={(val) => setFormStage(val || 'new')}
                comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
              />

              <Select
                label={t('webSales.leads.leadPriority')}
                data={[
                  { value: 'low', label: t('webSales.routing.prioLow') },
                  { value: 'medium', label: t('webSales.routing.prioMedium') },
                  { value: 'high', label: t('webSales.routing.prioHigh') },
                  { value: 'urgent', label: t('webSales.routing.prioUrgent') },
                ]}
                value={formPriority}
                onChange={(val) => setFormPriority(val || 'medium')}
                comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
              />
            </Group>

            <Group grow>
              {!isAgent && (
                <Select
                  label={t('webSales.leads.assignAgent')}
                  placeholder={t('webSales.leadImport.chooseAgent')}
                  data={usersList.map((u) => ({ value: u.id, label: u.name }))}
                  value={formAssignee}
                  onChange={setFormAssignee}
                  clearable
                  comboboxProps={{ clickOutsideEvents: ['mouseup', 'touchend'] } as any}
                />
              )}

              <TagPicker value={formTags} onChange={setFormTags} />
            </Group>

            <Group justify="flex-end" mt="lg">
              <Button variant="outline" color="neutral" onClick={closeCreateModal}>
                {t('app.cancel')}
              </Button>
              <Button type="submit" color="primary" loading={createMutation.isPending}>
                {t('webSales.leads.createLead')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <ImportLeadsModal
        opened={importModalOpened}
        onClose={closeImportModal}
        segments={vocabSegments}
        stages={dynamicStages.map((s) => ({ value: s.value, label: s.label }))}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['leads'] });
        }}
      />
      {isManager && (
        <FollowupCampaignModal
          opened={campaignModalOpened}
          onClose={closeCampaignModal}
          initialLeadQuery={campaignLeadQuery}
          initialFilterSpec={aiFilterSpec}
        />
      )}
      {isManager && (
        <BroadcastWizardModal
          opened={broadcastModalOpened}
          onClose={closeBroadcastModal}
          initialLeadQuery={campaignLeadQuery}
          initialFilterSpec={aiFilterSpec}
          matchedLeadCount={filteredLeadTotal ?? orgLeadTotal ?? 0}
        />
      )}
    </Stack>
  );
}
