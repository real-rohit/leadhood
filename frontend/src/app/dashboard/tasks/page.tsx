'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Collapse,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClipboardList,
  IconDots,
  IconExternalLink,
  IconEye,
  IconFileInvoice,
  IconFilter,
  IconMessage,
  IconPencil,
  IconPhone,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { TeamFilter, useTeamPeople } from '@/components/task-engine/teams/TeamFilter';
import { formatNotifyChipTime } from '@/utils/activity-labels';
import { useAuthStore } from '@/store/auth.store';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useLeadSources } from '@/hooks/useLeadSources';
import { phoneCountryOptions } from '@/utils/phone-country';
import { getSocket, onSocketReconnect } from '@/utils/socket';
import { usePermissions } from '@/hooks/usePermissions';
import { TaskLoadStrip } from '@/components/team/TaskLoadCard';
import { Permission } from '@/utils/permissions';
import {
  TaskEngineAdmin,
  TaskEngineService,
  type MyWork,
  type MyWorkHelpSlip,
} from '@/services/task-engine.service';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { HoldList } from '@/components/task-engine/HoldList';
import { PickUpCard } from '@/components/task-engine/PickUpCard';
import {
  HelpSlipCard,
  NotRequiredCard,
  ScoreStrip,
  WorkCard,
} from '@/components/task-engine/WorkCard';
import { TaskDrawer } from '@/components/task-engine/TaskDrawer';
import { ProformaEditor } from '@/components/proformas/ProformaEditor';
import { HelpSlipForm } from '@/components/task-engine/HelpSlipForm';
import { ResolveHelpSlipModal } from '@/components/task-engine/ResolveHelpSlipModal';
import { ScoreView } from '@/components/task-engine/ScoreView';
import {
  ChainPipeline,
  WorkGroupList,
  WORK_GROUP_BYS,
  WORK_SORTS,
  groupByLabel,
  workSortLabel,
  type WorkChain,
  type WorkGroup,
  type WorkGroupBy,
  type WorkSort,
} from '@/components/task-engine/WorkView';
import { MissingInfoMine, useMissingInfoMine } from '@/components/task-engine/MissingInfoMine';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import { LanguageSwitch } from '@/components/task-engine/LanguageSwitch';
import { QuestionsButton } from '@/components/task-engine/Questions';
import { useT, type AppT } from '@/i18n/app';
import { TodayLine } from '@/components/assistant/cards/TodayLine';
import { PendingSummaryCard, pendingFrom } from '@/components/assistant/cards/PendingSummaryCard';
import { DraftCard } from '@/components/assistant/cards/DraftCard';
import { PENDING_SUMMARIES_KEY } from '@/components/assistant/panel/AgentPanel';
import { openAgentPanel, useAgentFlags } from '@/components/assistant/panel/useAgentPanel';
import { useDial } from '@/components/assistant/call/useDial';
import { AssistantService, type LeadCard } from '@/services/assistant.service';

type LeadSummaryItem = {
  label: string;
  value: string;
  fullWidth?: boolean;
};

type TaskAgentBrief = {
  customerSaid: string;
  agentShould: string;
  suggestedReply?: string | null;
  source?: 'ai' | 'fallback';
};

/**
 * Board tabs / segments (org business day) — see backend task-board.util.
 * `all` is every kind of work in one list; the other tabs only narrow it.
 */
type BoardTab = 'all' | 'agent' | 'delegation' | 'fms' | 'checklist' | 'help_slip';
type BoardKind = 'all' | 'ai_escalation' | 'human_escalation' | 'mcp';
type BoardSegment = 'today' | 'overdue' | 'upcoming' | 'done_today';

type SourcingEnquiryBrief = {
  enquiryId: string;
  leadId: string;
  requestedName: string;
  quantity: string | null;
  unit: string | null;
  timeline: string | null;
  status: string;
  referencePhotos?: Array<{ url?: string; storageKey?: string }> | null;
  marketQuote?: {
    price?: number | string | null;
    currency?: string | null;
    vendorName?: string | null;
    leadTime?: string | null;
    notes?: string | null;
  } | null;
};

type EscalationTask = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueAt: string | null;
  completedAt?: string | null;
  createdAt: string;
  isOverdue: boolean;
  /** Who did this step for its member (from their Tasks view), when someone did. */
  doneForByName?: string | null;
  /** Task Engine rows: the item, its chain and step, and how many people share an unassigned one. */
  blockNumber?: string | null;
  chainName?: string | null;
  stepName?: string | null;
  sharedCount?: number;
  boardSegment?: BoardSegment | null;
  delayHours?: number | null;
  typeLabel?: string;
  taskType?: string | null;
  source?: string | null;
  category?: string | null;
  opsRecordId?: string | null;
  /** PI approval task: the proforma to open (Approve / Send back are on it). */
  proformaId?: string | null;
  opsExternalId?: string | null;
  leadId: string | null;
  conversationId: string | null;
  assignedToId?: string | null;
  assigneeName: string | null;
  leadName: string | null;
  customerPhone: string | null;
  aiPauseReason: string | null;
  lastAgentNotifyAt: string | null;
  leadSummary?: LeadSummaryItem[];
  lastCustomerMessage?: string | null;
  lastCustomerMessageAt?: string | null;
  agentBrief?: TaskAgentBrief | null;
  /** Reply the AI drafted but Validate blocked (flagged-reply tasks). */
  blockedDraft?: string | null;
  sourcingEnquiry?: SourcingEnquiryBrief | null;
  leadSource?: string | null;
  leadSourceLabel?: string | null;
  /** The number the customer last wrote on (lead tasks). */
  channel?: string | null;
  channelName?: string | null;
  remarks?: string | null;
  isMcp?: boolean;
  completionRemark?: string | null;
  completionLabel?: string | null;
  /** Lead details for the card (lead tasks only). */
  leadType?: string | null;
  leadTags?: string[];
  quantity?: string | null;
  timeline?: string | null;
  callsTotal?: number;
  callsConnected?: number;
  /** No-reply / silent task: the brief's first part is a situation summary. */
  isSilentTask?: boolean;
};

/** GET /tasks/facets — each group ignores its own selection (like Leads facets). */
type TaskFacetCounts = Record<string, number>;
type TaskFacets = {
  tab: BoardTab;
  segment: BoardSegment;
  facets: {
    priority: TaskFacetCounts;
    assignee: TaskFacetCounts;
    escalationCategory: TaskFacetCounts;
    phoneCountry: TaskFacetCounts;
    leadType: TaskFacetCounts;
    stage: TaskFacetCounts;
    engagement: TaskFacetCounts;
    tag: TaskFacetCounts;
    leadSource: TaskFacetCounts;
    /** FMS tab: open tasks per step name. */
    step?: TaskFacetCounts;
  };
  /** FMS / Checklist tabs: the org's work groups ("Factory › Cutting"). */
  workGroups?: { id: string; name: string }[];
  /** Sales tab: active vendor outreach campaigns with their open task counts. */
  campaigns?: { id: string; name: string; goal: string; count: number }[];
  /** FMS tab: every step of the active chains, in chain order. */
  steps?: string[];
  /** FMS tab: chains with their steps and counts (the pipeline). */
  chains?: WorkChain[];
  /** The list's groups for the asked group-by. */
  groups?: WorkGroup[] | null;
  /** The org's default cut of the team list (null = built-in). */
  listGroupBy?: WorkGroupBy | null;
  /** Task Engine tabs: tasks in view whoever has them. */
  totals?: { total: number; late: number; nobody: number } | null;
};

/** GET /tasks/view-as/:userId — a member's Tasks page as resolved for them. */
type ViewedMember = {
  user: { id: string; name: string | null; role: string };
  tasks: NonNullable<NonNullable<ReturnType<typeof useAuthStore.getState>['userProfile']>['appConfig']>['tasks'];
  tasksCard: Record<string, string[]>;
  /** I may also do their work (a form filled from here is done for them). */
  canAct: boolean;
};

/** AI Smart Filter spec from POST /leads/ai-filter (same shape the Leads page uses). */
type AiFilterSpec = {
  filters: unknown[];
  logic: 'AND' | 'OR';
  explanation?: string;
};

type TaskSort = 'smart' | 'due_asc' | 'due_desc' | 'priority' | 'assignee';

type TaskBoard = {
  tab: BoardTab;
  kind: BoardKind;
  segment: BoardSegment;
  dayStart: string;
  segments: {
    today: number;
    overdue: number;
    upcoming: number;
    doneToday: number;
    doneTodayLate: number;
  };
  tabs: Partial<Record<BoardTab | 'office', number>>;
  byPriority: { urgent: number; high: number; medium: number; low: number };
};

const LIST_LIMIT = 200;

const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const;

const PRIORITY_COLORS: Record<string, string> = {
  urgent: 'danger',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
};

const CHANNEL_OPTIONS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'messenger', label: 'Messenger' },
];

const escalationCategoryOptions = (t: AppT) => [
  { value: 'stall', label: t('webWork.tasks.esc.stall') },
  { value: 'max_retries', label: t('webWork.tasks.esc.maxRetries') },
  { value: 'llm', label: t('webWork.tasks.esc.llm') },
  { value: 'angry', label: t('webWork.tasks.esc.angry') },
  { value: 'api_failure', label: t('webWork.tasks.esc.apiFailure') },
  { value: 'handoff', label: t('webWork.tasks.esc.handoff') },
  { value: 'manual', label: t('webWork.tasks.esc.manual') },
  { value: 'window_closed', label: t('webWork.tasks.esc.windowClosed') },
  { value: 'approval', label: t('webWork.tasks.esc.approval') },
];

const deliveryStateOptions = (t: AppT) => [
  { value: 'ok', label: t('webWork.tasks.delivery.ok') },
  { value: 'window_blocked', label: t('webWork.tasks.delivery.windowBlocked') },
  { value: 'human_required', label: t('webWork.tasks.delivery.humanRequired') },
];

const silentDaysOptions = (t: AppT) => [
  { value: '7', label: t('webWork.tasks.silent7') },
  { value: '30', label: t('webWork.tasks.silent30') },
  { value: '90', label: t('webWork.tasks.silent90') },
];

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

const SORT_STORAGE_KEY = 'tasks-sort';
const SORT_VALUES: TaskSort[] = ['smart', 'due_asc', 'due_desc', 'priority', 'assignee'];

const KIND_OPTIONS: Record<BoardTab, BoardKind[]> = {
  all: ['all'],
  agent: ['all', 'ai_escalation', 'human_escalation', 'mcp'],
  delegation: ['all', 'mcp'],
  fms: ['all'],
  checklist: ['all'],
  help_slip: ['all'],
};

const kindLabel = (t: AppT, kind: BoardKind): string =>
  kind === 'all'
    ? t('app.all')
    : kind === 'ai_escalation'
      ? t('webWork.tasks.kindAiEscalation')
      : kind === 'human_escalation'
        ? t('webWork.tasks.kindHumanEscalation')
        : 'MCP';

const tabLabels = (t: AppT): Record<Exclude<BoardTab, 'all'>, string> => ({
  agent: t('webWork.tasks.tabSales'),
  delegation: t('webWork.tasks.tabDelegation'),
  fms: 'FMS',
  checklist: t('webWork.tasks.tabChecklist'),
  help_slip: t('webWork.tasks.tabHelpSlip'),
});
/** Task Engine tabs: only in orgs that run a chain or checklist. */
const ENGINE_TABS: BoardTab[] = ['fms', 'checklist', 'help_slip'];
/** Sales filters (member Tasks settings ids); the AI filter shows with any of them. */
const LEAD_FILTER_IDS = [
  'leadSource', 'leadType', 'stage', 'engagement', 'intent', 'delivery', 'tag', 'silent',
  'budget', 'channel', 'whatsappNumber', 'phoneCountry', 'escalationReason',
];

const VIEW_VALUES: BoardTab[] = ['all', 'agent', 'delegation', 'fms', 'checklist', 'help_slip'];
/** Task Engine work: opens the task drawer; the engine (form / proof) closes it, not Mark done. */
const ENGINE_TASK_TYPES = ['fms', 'checklist', 'delegation', 'help_slip', 'material'];

const TAB_STORAGE_KEY = 'tasks-tab';
/** Whether the filter panel is open (closed by default so the list starts high on the page). */
const FILTERS_OPEN_STORAGE_KEY = 'tasks-filters-open';
/** "Not required" requests shown before "Show all". */
const NOT_REQUIRED_PREVIEW = 3;
/** Work view picks per browser: { groupBy: { <tab>: value }, sort }. */
const WORK_VIEW_STORAGE_KEY = 'tasks-work-view';
/** Task Engine tabs that show as the dense grouped list (team / owner view). */
const WORK_VIEW_TABS: BoardTab[] = ['fms', 'checklist', 'delegation', 'help_slip'];
/** Group-bys that need a chain; the other tabs offer the rest. */
const CHAIN_GROUP_BYS: WorkGroupBy[] = ['step', 'chain'];
/** Pre-redesign key (Sab / Sales / Operations / Office). */
const LEGACY_AREA_STORAGE_KEY = 'tasks-area';

const csv = (values: string[]) => (values.length ? values.join(',') : undefined);

/**
 * Options with "(n)" from /tasks/facets. Once counts are loaded, a missing key is 0 and
 * options with counts sort first (stable, so 0-count options keep their order).
 */
function withFacetCounts(
  options: Array<{ value: string; label: string }>,
  counts: TaskFacetCounts | undefined,
): Array<{ value: string; label: string }> {
  if (!counts) return options;
  return options
    .map((o, i) => ({ o, i, n: counts[o.value] ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map(({ o, n }) => ({ value: o.value, label: `${o.label} (${n})` }));
}

/** 35m · 4h 28m · 2d 3h */
/** The Tasks kind a card belongs to, for the owner's card settings (same as the app). */
function cardKind(task: { taskType?: string | null; leadId?: string | null }): string {
  const t = (task.taskType || '').toLowerCase();
  if (t === 'material') return 'fms';
  if (t === 'lead') return 'agent';
  if (['fms', 'checklist', 'help_slip', 'delegation'].includes(t)) return t;
  return task.leadId ? 'agent' : 'delegation';
}

function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  if (totalMin < 1) return '<1m';
  if (totalMin < 60) return `${totalMin}m`;
  const totalHours = Math.floor(totalMin / 60);
  if (totalHours < 24) return `${totalHours}h ${totalMin % 60}m`;
  return `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`;
}

/** "2:40 PM" today, "13 Oct, 2:40 PM" on other days. */
function formatStamp(iso: string, locale: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${time}`;
}

function sortTasks(list: EscalationTask[], sort: TaskSort): EscalationTask[] {
  if (sort === 'smart') return list;
  const due = (t: EscalationTask) => (t.dueAt ? new Date(t.dueAt).getTime() : null);
  // Array.prototype.sort is stable, so ties keep the API's (smart) order.
  return [...list].sort((a, b) => {
    if (sort === 'priority') {
      return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
    }
    if (sort === 'assignee') {
      if (!a.assigneeName || !b.assigneeName) {
        return (a.assigneeName ? 0 : 1) - (b.assigneeName ? 0 : 1);
      }
      return a.assigneeName.localeCompare(b.assigneeName);
    }
    const da = due(a);
    const db = due(b);
    if (da == null || db == null) return (da == null ? 1 : 0) - (db == null ? 1 : 0);
    return sort === 'due_asc' ? da - db : db - da;
  });
}

function lateLabel(t: AppT, hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return t('webWork.tasks.late');
  if (hours >= 24) return t('webWork.tasks.daysLate', { n: Math.floor(hours / 24) });
  return t('webWork.tasks.hoursLate', { n: Math.max(1, Math.round(hours)) });
}

function taskStatusChip(
  t: AppT,
  locale: string,
  task: EscalationTask,
): { label: string; color: string } {
  const done = task.status === 'done' || task.boardSegment === 'done_today';
  if (done) {
    const late =
      Boolean(task.dueAt && task.completedAt) &&
      new Date(task.completedAt as string).getTime() > new Date(task.dueAt as string).getTime();
    if (task.completedAt) {
      // Time taken (created → completed); orange when finished after the due time.
      const taken = formatDuration(
        new Date(task.completedAt).getTime() - new Date(task.createdAt).getTime(),
      );
      return { label: taken, color: late ? 'warning' : 'success' };
    }
    return late
      ? { label: t('webWork.tasks.doneLate'), color: 'warning' }
      : { label: t('app.done'), color: 'primary' };
  }
  if (task.boardSegment === 'overdue' || task.isOverdue) {
    const hours =
      task.delayHours ??
      (task.dueAt ? (Date.now() - new Date(task.dueAt).getTime()) / 3_600_000 : null);
    return { label: lateLabel(t, hours), color: 'danger' };
  }
  if (task.dueAt) {
    const time = new Date(task.dueAt).toLocaleTimeString(locale, {
      hour: 'numeric',
      minute: '2-digit',
    });
    return { label: t('webWork.tasks.dueAt', { time }), color: 'info' };
  }
  return { label: t('app.today'), color: 'neutral' };
}

function SourcingPhotoThumb({
  photo,
}: {
  photo: { url?: string; storageKey?: string };
}) {
  const { t } = useT();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.url || null,
    photo.storageKey || null,
  );
  if (loading) return <Loader size="xs" />;
  if (failed || !url) return null;
  return (
    <img
      src={url}
      alt={t('webWork.tasks.referencePhoto')}
      width={56}
      height={56}
      style={{
        width: 56,
        height: 56,
        objectFit: 'cover',
        borderRadius: 8,
        border: '1px solid var(--color-border-default)',
      }}
    />
  );
}

function SourcingEnquiryDetails({
  enquiry,
  leadName,
}: {
  enquiry: SourcingEnquiryBrief;
  leadName?: string | null;
}) {
  const { t } = useT();
  const qty =
    enquiry.quantity != null
      ? `${enquiry.quantity}${enquiry.unit ? ` ${enquiry.unit}` : ''}`
      : null;
  return (
    <Box mt={6}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={6}>
        {t('webWork.tasks.sourcingRequest')}
      </Text>
      <Stack gap={6}>
        <Text size="sm" fw={700}>
          {enquiry.requestedName}
        </Text>
        <Group gap="xs" wrap="wrap">
          {qty && (
            <Badge size="sm" variant="light">
              {t('webWork.tasks.qty')} · {qty}
            </Badge>
          )}
          {enquiry.timeline && (
            <Badge size="sm" variant="light" color="info">
              {t('webWork.tasks.timeline')} · {enquiry.timeline}
            </Badge>
          )}
          <Badge size="sm" variant="light" color="warning">
            {String(enquiry.status).replace(/_/g, ' ')}
          </Badge>
        </Group>
        {(leadName || enquiry.leadId) && (
          <Text size="xs" c="dimmed">
            {t('webWork.shell.lead')} · {leadName || enquiry.leadId}
          </Text>
        )}
        {(enquiry.referencePhotos || []).length > 0 && (
          <Group gap={6} mt={2}>
            {(enquiry.referencePhotos || []).slice(0, 4).map((p, i) => (
              <SourcingPhotoThumb key={i} photo={p} />
            ))}
          </Group>
        )}
        {enquiry.marketQuote?.price != null && (
          <Text size="sm" c="primary" fw={600}>
            {t('webWork.tasks.quote')}: {enquiry.marketQuote.currency || 'INR'}{' '}
            {String(enquiry.marketQuote.price)}
            {enquiry.marketQuote.vendorName
              ? ` · ${enquiry.marketQuote.vendorName}`
              : ''}
          </Text>
        )}
      </Stack>
    </Box>
  );
}

/** Lead type / qty / timeline / calls / tags — compact chips under the lead line. */
function TaskLeadChips({ task, on }: { task: EscalationTask; on: (part: string) => boolean }) {
  const { t } = useT();
  const tags = on('tags') ? (task.leadTags || []).filter(Boolean) : [];
  const hasCalls = on('calls') && typeof task.callsTotal === 'number';
  const leadType = on('leadType') ? task.leadType : null;
  const quantity = on('quantity') ? task.quantity : null;
  const timeline = on('timeline') ? task.timeline : null;
  if (!leadType && !quantity && !timeline && !hasCalls && tags.length === 0) {
    return null;
  }
  const callsTotal = task.callsTotal ?? 0;
  const callsConnected = task.callsConnected ?? 0;
  return (
    <Group gap={6} wrap="wrap">
      {leadType && (
        <Badge size="sm" variant="light" color="primary" tt="none">
          {t('webWork.tasks.leadType')}: {leadType}
        </Badge>
      )}
      {quantity && (
        <Badge size="sm" variant="light" color="info" tt="none">
          {t('webWork.tasks.qty')}: {quantity}
        </Badge>
      )}
      {timeline && (
        <Badge size="sm" variant="light" color="info" tt="none">
          {t('webWork.tasks.timeline')}: {timeline}
        </Badge>
      )}
      {hasCalls && (
        <Badge
          size="sm"
          variant="light"
          color={callsTotal === 0 ? 'neutral' : callsConnected > 0 ? 'primary' : 'warning'}
          tt="none"
          leftSection={<IconPhone size={11} />}
        >
          {callsTotal === 0
            ? t('webWork.tasks.noCallsYet')
            : t(callsTotal === 1 ? 'webWork.tasks.callsOne' : 'webWork.tasks.callsMany', {
                n: callsTotal,
                connected: callsConnected,
              })}
        </Badge>
      )}
      {tags.slice(0, 4).map((tag) => (
        <Badge key={tag} size="xs" variant="outline" color="neutral" tt="none">
          {tag}
        </Badge>
      ))}
      {tags.length > 4 && (
        <Tooltip label={tags.slice(4).join(', ')}>
          <Badge size="xs" variant="outline" color="neutral">
            +{tags.length - 4}
          </Badge>
        </Tooltip>
      )}
    </Group>
  );
}

/** "Customer said" + "Do this" — the most actionable part of a lead task. Lead details fold away. */
function TaskLeadDetails({
  items,
  lastCustomerMessage,
  lastCustomerMessageAt,
  agentBrief,
  isSilentTask,
  draftLead,
}: {
  items: LeadSummaryItem[];
  lastCustomerMessage?: string | null;
  lastCustomerMessageAt?: string | null;
  agentBrief?: TaskAgentBrief | null;
  /** Silent / no-reply task — the AI writes a situation summary instead of a customer quote. */
  isSilentTask?: boolean;
  /** AI Agent on + a chat: the suggested reply can be edited and sent from here. */
  draftLead?: LeadCard | null;
}) {
  const { t, locale } = useT();
  const [showDetails, setShowDetails] = useState(false);
  const [editingReply, setEditingReply] = useState(false);
  // Silent tasks: the AI's situation summary beats a stale customer quote.
  const showSituation = Boolean(isSilentTask && agentBrief?.customerSaid);
  const saidText = showSituation
    ? agentBrief?.customerSaid || null
    : lastCustomerMessage || agentBrief?.customerSaid || null;
  const saidIsQuote = !showSituation && Boolean(lastCustomerMessage);

  return (
    <Stack gap={6} mt={4}>
      {saidText && (
        <Box
          px="sm"
          py={6}
          style={{
            borderRadius: 8,
            border: '1px solid color-mix(in srgb, var(--mantine-color-info-6) 35%, transparent)',
            background: 'color-mix(in srgb, var(--mantine-color-info-6) 8%, transparent)',
          }}
        >
          <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={2}>
            {isSilentTask ? t('webWork.tasks.situation') : t('webWork.tasks.customerSaid')}
          </Text>
          <Text size="sm" lineClamp={4} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {saidIsQuote ? `“${saidText}”` : saidText}
          </Text>
          {lastCustomerMessageAt && saidIsQuote && (
            <Text size="xs" c="dimmed" mt={4}>
              {new Date(lastCustomerMessageAt).toLocaleString(locale)}
            </Text>
          )}
        </Box>
      )}

      {agentBrief?.agentShould && (
        <Box
          px="sm"
          py={6}
          style={{
            borderRadius: 8,
            border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 40%, transparent)',
            background: 'color-mix(in srgb, var(--mantine-color-primary-6) 10%, transparent)',
          }}
        >
          <Group gap="xs" mb={2}>
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              {t('webWork.tasks.doThis')}
            </Text>
            {agentBrief.source === 'ai' && (
              <Badge size="xs" variant="light" color="primary">
                AI
              </Badge>
            )}
          </Group>
          <Text size="sm" fw={600} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {agentBrief.agentShould}
          </Text>
          {agentBrief.suggestedReply && (
            <Box mt={6}>
              <Text size="xs" c="dimmed" fw={700} mb={2}>
                {t('webWork.tasks.suggestedReply')}
              </Text>
              {editingReply && draftLead ? (
                <DraftCard
                  block={{
                    type: 'draft',
                    lead: draftLead,
                    variants: [{ id: 'brief', label: 'suggested', text: agentBrief.suggestedReply, language: 'other' }],
                    why: agentBrief.agentShould || '',
                    hasNumber: false,
                    cacheKey: `task-brief:${draftLead.id}`,
                    sources: [],
                  }}
                  ctx={{ surface: 'task' }}
                />
              ) : (
                <>
                  <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {agentBrief.suggestedReply}
                  </Text>
                  {draftLead?.conversationId ? (
                    <Button size="compact-xs" variant="light" mt={4} onClick={() => setEditingReply(true)}>
                      {t('webCompanion.task.editReply')}
                    </Button>
                  ) : null}
                </>
              )}
            </Box>
          )}
        </Box>
      )}

      {items.length > 0 && (
        <Box>
          <Button
            variant="subtle"
            size="compact-xs"
            px={0}
            onClick={() => setShowDetails((v) => !v)}
          >
            {showDetails
              ? t('webWork.tasks.hideLeadDetails')
              : t('webWork.tasks.leadDetails', { n: items.length })}
          </Button>
          <Collapse expanded={showDetails}>
            <Group gap="xs" wrap="wrap" align="flex-start" mt={4}>
              {items.slice(0, 8).map((item) => (
                <Box
                  key={`${item.label}-${item.value}`}
                  px="sm"
                  py={4}
                  style={{
                    borderRadius: 8,
                    border: '1px solid var(--color-border-default)',
                    background: 'var(--color-bg-subtle)',
                    maxWidth: '100%',
                    flexBasis: item.fullWidth ? '100%' : undefined,
                  }}
                >
                  <Text size="xs" c="dimmed" fw={600}>
                    {item.label}
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {item.value}
                  </Text>
                </Box>
              ))}
            </Group>
          </Collapse>
        </Box>
      )}
    </Stack>
  );
}

export default function TasksPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const agentFlags = useAgentFlags();
  const { telProps } = useDial();
  const pendingSummaries = useQuery({
    queryKey: PENDING_SUMMARIES_KEY,
    queryFn: () => AssistantService.pendingSummaries(),
    enabled: agentFlags.on,
    staleTime: 60_000,
    retry: false,
  });
  const pendingRows = pendingFrom(pendingSummaries.data?.blocks);
  // "Viewing as": the page as one member gets it — their tabs, filters, cards and tasks.
  const viewerIsOwner = ['owner', 'admin', 'manager'].includes(userProfile?.role || '');
  const [viewAsId, setViewAsId] = useState<string | null>(null);
  const { data: viewed } = useQuery<ViewedMember>({
    queryKey: ['tasks-view-as', viewAsId],
    queryFn: () => api.get(`/tasks/view-as/${viewAsId}`),
    enabled: !!viewAsId,
    retry: false,
  });
  // Set only once the member's settings are in, so the page never mixes the two people.
  const asUserId = viewAsId && viewed?.user.id === viewAsId ? viewAsId : null;
  const pageRole = asUserId ? viewed!.user.role : userProfile?.role || '';
  const isOwner = ['owner', 'admin', 'manager'].includes(pageRole);
  const isAgentOnly = pageRole === 'agent';
  const cardParts = asUserId ? viewed!.tasksCard : userProfile?.appConfig?.tasksCard;
  const organizationId = userProfile?.organizationId;
  const { hasPermission, canNav } = usePermissions();

  const { t, locale } = useT();
  const te = t;
  // Task Engine (FMS, checklists, help slips) only once the org runs a chain or checklist.
  const opsAllowed =
    hasPermission(Permission.VIEW_OPERATIONS) || hasPermission(Permission.MANAGE_OPERATIONS);
  const engineStatusEnabled = Boolean(userProfile && opsAllowed);
  const { data: engineStatus } = useQuery({
    queryKey: ['task-engine-status'],
    queryFn: () => TaskEngineService.status(),
    enabled: engineStatusEnabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const engineOn = Boolean(engineStatus?.active);
  const engineKnown = !engineStatusEnabled || engineStatus !== undefined;
  // Task Engine work without the Tasks section ("Tasks — own work only (factory)",
  // or Operations alone): one list of only this person's own work.
  const workerOnly = !asUserId && !canNav('tasks') && (canNav('my-work') || canNav('operations'));
  const hasSales = !workerOnly && (canNav('leads') || canNav('inbox'));
  // The owner's Tasks page settings for this member (kinds, whose, filters, extras).
  const tasksPage = asUserId ? viewed!.tasks : userProfile?.appConfig?.tasks;
  const ownScope = tasksPage?.scope === 'own';
  const show = (id: string) => !tasksPage || tasksPage.filters.includes(id);
  const tool = (id: string) => !tasksPage || tasksPage.tools.includes(id);
  // The kinds this member has; "All" is every one of them in one list.
  const sourceTabs: BoardTab[] = tasksPage
    ? (tasksPage.kinds as BoardTab[]).filter(
        (k) => k === 'agent' || k === 'delegation' || engineOn,
      )
    : [
        ...(hasSales ? (['agent'] as BoardTab[]) : []),
        'delegation',
        ...(engineOn ? ENGINE_TABS : []),
      ];

  const [view, setViewState] = useState<BoardTab>('all');
  // A stored / linked kind this org or person doesn't have falls back to All.
  const tab: BoardTab =
    view === 'all' || !engineKnown || sourceTabs.includes(view) ? view : 'all';
  const [kind, setKind] = useState<BoardKind>('all');
  const [segment, setSegment] = useState<BoardSegment>('today');
  const [onlyMine, setOnlyMine] = useState(false);
  // Team roles (supervisor, PC…) that see their teams' Operations work.
  const { data: teamPowers } = useQuery<{ see: number; reassign: number; decide: number; fill: number }>({
    queryKey: ['task-team-powers'],
    queryFn: () => api.get('/tasks/team-powers'),
    staleTime: 5 * 60_000,
  });
  const [teamView, setTeamView] = useState(false);
  /** Ids from GET /leads/sources (WA number / IG / FB / IndiaMART / Import / Manual). */
  const [leadSourceFilter, setLeadSourceFilter] = useState<string[]>([]);
  const { items: leadSourceItems } = useLeadSources();
  const leadSourceOptions = useMemo(
    () => leadSourceItems.map((item) => ({ value: item.id, label: item.label })),
    [leadSourceItems],
  );
  const [leadSegmentFilter, setLeadSegmentFilter] = useState<string[]>([]);
  const [channelFilter, setChannelFilter] = useState<string[]>([]);
  const [waInstanceFilter, setWaInstanceFilter] = useState<string[]>([]);
  const [phoneCountryFilter, setPhoneCountryFilter] = useState<string[]>([]);
  const [escalationCategoryFilter, setEscalationCategoryFilter] = useState<string[]>([]);
  // Vendor outreach campaign (Sales tab); the Vendors page links here with ?view=agent&campaignId=.
  const [campaignFilter, setCampaignFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [assigneeFilter, setAssigneeFilter] = useState<string[]>([]);
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const teamPeople = useTeamPeople(teamFilter);
  const [officeCategory, setOfficeCategory] = useState<string | null>(null);
  // Leads-page filters on the task's lead (sent as one JSON `leadFilter` param).
  const [stageFilter, setStageFilter] = useState<string[]>([]);
  const [intentFilter, setIntentFilter] = useState<string[]>([]);
  const [engagementFilter, setEngagementFilter] = useState<string[]>([]);
  const [deliveryFilter, setDeliveryFilter] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [silentMinDays, setSilentMinDays] = useState<string | null>(null);
  const [aiFilterQuery, setAiFilterQuery] = useState('');
  const [aiFilterSpec, setAiFilterSpec] = useState<AiFilterSpec | null>(null);
  const [aiFilterError, setAiFilterError] = useState<string | null>(null);
  const [sort, setSortState] = useState<TaskSort>('smart');
  const [filtersOpen, setFiltersOpenState] = useState(false);
  // Work view (dense grouped list): chain and step picked in the pipeline, the cut, the order, item search.
  const [chainId, setChainId] = useState<string | null>(null);
  const [pipelineStepId, setPipelineStepId] = useState<string | null>(null);
  // Keyed "<tab>:<chain id | all>": a pick made inside one chain stays with that chain.
  const [groupByPick, setGroupByPick] = useState<Record<string, WorkGroupBy>>({});
  const [workSort, setWorkSortState] = useState<WorkSort>('smart');
  // Bulk actions on the dense list: picked task ids, the person to give them to, and the
  // "are you sure" step every bulk change goes through.
  const [workPicked, setWorkPicked] = useState<string[]>([]);
  const [giveTo, setGiveTo] = useState<string | null>(null);
  const [bulkAsk, setBulkAsk] = useState<{ title: string; body: string; run: () => Promise<void> } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setItemQuery(itemSearch.trim()), 350);
    return () => clearTimeout(timer);
  }, [itemSearch]);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(WORK_VIEW_STORAGE_KEY) || '{}');
      const picks: Record<string, WorkGroupBy> = {};
      for (const [k, v] of Object.entries(saved?.groupBy ?? {})) {
        if (k.includes(':') && WORK_GROUP_BYS.includes(v as WorkGroupBy)) picks[k] = v as WorkGroupBy;
      }
      setGroupByPick(picks);
      if (WORK_SORTS.includes(saved?.sort)) setWorkSortState(saved.sort);
    } catch {
      // storage blocked or old shape — default cut and order
    }
  }, []);
  const saveWorkView = (groupBy: Record<string, WorkGroupBy>, sortValue: WorkSort) => {
    try {
      window.localStorage.setItem(WORK_VIEW_STORAGE_KEY, JSON.stringify({ groupBy, sort: sortValue }));
    } catch {
      // not remembered, still applies
    }
  };
  const [notRequiredAll, setNotRequiredAll] = useState(false);
  // FMS sub-filters: the owner's work group (null = all) and the step name.
  const [workGroup, setWorkGroup] = useState<string | null>(null);
  const [stepFilter, setStepFilter] = useState<string>('all');
  // My own Task Engine work: step form / Not required, Help Slip, answering a slip, score.
  const [workDrawer, setWorkDrawer] = useState<{ id: string; action: 'skip' | 'help' | null } | null>(
    null,
  );
  const [helpFor, setHelpFor] = useState<{ id: string; title: string; fromWhatsapp?: boolean } | null>(
    null,
  );
  const [resolving, setResolving] = useState<MyWorkHelpSlip | null>(null);
  const [scoreOpen, setScoreOpen] = useState(false);
  // Missing info: only while the owner has it on for me.
  const [missingOpen, setMissingOpen] = useState(false);
  const missingMine = useMissingInfoMine();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createAssignee, setCreateAssignee] = useState<string | null>(null);
  const [createPriority, setCreatePriority] = useState<string | null>('medium');
  const [createCategory, setCreateCategory] = useState<string | null>(null);
  const [createRecurrence, setCreateRecurrence] = useState<string | null>('once');
  const [createDueAt, setCreateDueAt] = useState<Date | null>(
    () => new Date(Date.now() + 4 * 60 * 60 * 1000),
  );
  const [creating, setCreating] = useState(false);
  const [quoteTask, setQuoteTask] = useState<EscalationTask | null>(null);
  const [quotePrice, setQuotePrice] = useState<number | string>('');
  const [quoteVendor, setQuoteVendor] = useState('');
  const [quoteLeadTime, setQuoteLeadTime] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [completeTask, setCompleteTask] = useState<EscalationTask | null>(null);
  const [completeRemark, setCompleteRemark] = useState('');
  const [completeForce, setCompleteForce] = useState(false);
  const [editTask, setEditTask] = useState<EscalationTask | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editDueAt, setEditDueAt] = useState<Date | null>(null);
  const [editPriority, setEditPriority] = useState<string | null>('medium');
  const [editAssignee, setEditAssignee] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<string | null>(null);

  // Kind filter — ?view= (WhatsApp / old My work links) first, else remembered per browser.
  useEffect(() => {
    // Read after mount so the server render and the first client render match.
    const q = new URLSearchParams(window.location.search);
    const linked = q.get('view');
    // Custom dashboard links (window.ventaiq.open('tasks', …)) — see custom-dashboards/links.ts.
    const linkedSegment = q.get('segment');
    if (linkedSegment && ['today', 'overdue', 'upcoming', 'done_today'].includes(linkedSegment)) {
      setSegment(linkedSegment as BoardSegment);
    }
    const linkedAssignee = q.get('assignedToId');
    if (linkedAssignee) setAssigneeFilter([linkedAssignee]);
    const linkedPriority = q.get('priority');
    if (linkedPriority) setPriorityFilter([linkedPriority]);
    const linkedCampaign = q.get('campaignId');
    if (linkedCampaign) setCampaignFilter(linkedCampaign);
    // Old My work links (?view=my, /dashboard/my-work, ?task= / ?help=) land on All.
    if (linked === 'my' || q.get('task') || q.get('help')) {
      setViewState('all');
      return;
    }
    if (linked && VIEW_VALUES.includes(linked as BoardTab)) {
      setViewState(linked as BoardTab);
      return;
    }
    try {
      const saved = window.localStorage.getItem(TAB_STORAGE_KEY);
      // "office" was the old name of Delegation; "my" (My work) is now All.
      const known =
        saved === 'office' ? 'delegation' : saved === 'my' ? 'all' : (saved as BoardTab | null);
      if (known && VIEW_VALUES.includes(known)) {
        setViewState(known);
        return;
      }
      const legacy = window.localStorage.getItem(LEGACY_AREA_STORAGE_KEY);
      if (legacy) {
        const migrated: BoardTab = legacy === 'office' ? 'delegation' : 'agent';
        setViewState(migrated);
        window.localStorage.setItem(TAB_STORAGE_KEY, migrated);
        window.localStorage.removeItem(LEGACY_AREA_STORAGE_KEY);
      }
    } catch {
      // storage blocked — stays on Sales
    }
  }, []);
  // The owner's "Tasks opens on" wins over the remembered tab (not over a link).
  const startTab = tasksPage?.startTab ?? null;
  const startSegment = tasksPage?.startSegment ?? null;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (startTab && !q.get('view') && !q.get('task') && !q.get('help')) {
      setViewState(startTab as BoardTab);
    }
    if (startSegment && !q.get('segment')) setSegment(startSegment as BoardSegment);
  }, [startTab, startSegment]);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SORT_STORAGE_KEY) as TaskSort | null;
      if (saved && SORT_VALUES.includes(saved)) setSortState(saved);
    } catch {
      // storage blocked — smart order
    }
  }, []);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(FILTERS_OPEN_STORAGE_KEY) === '1') setFiltersOpenState(true);
    } catch {
      // storage blocked — filters start closed
    }
  }, []);
  const setFiltersOpen = (next: boolean) => {
    setFiltersOpenState(next);
    try {
      window.localStorage.setItem(FILTERS_OPEN_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // not remembered, still toggles
    }
  };
  const setSort = (next: TaskSort) => {
    setSortState(next);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      // not remembered, still sorts
    }
  };
  const setTab = (next: BoardTab) => {
    setViewState(next);
    setSelectedIds([]);
    setWorkGroup(null);
    setStepFilter('all');
    setChainId(null);
    setPipelineStepId(null);
    setWorkPicked([]);
    if (!KIND_OPTIONS[next].includes(kind)) setKind('all');
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      // not remembered, still switches
    }
  };

  const isAgentTab = tab === 'agent';
  const canTeamView = !isOwner && (teamPowers?.see ?? 0) > 0;
  const teamOn = canTeamView && teamView && !isAgentTab;
  const mine = teamOn ? false : isAgentOnly || workerOnly || ownScope || (isOwner && onlyMine);
  // "Assignee A–Z" is a manager option; fall back to smart order for everyone else.
  const effectiveSort: TaskSort = sort === 'assignee' && !isOwner ? 'smart' : sort;

  // Assignee filter, narrowed to the chosen team's people (the server still applies the scope).
  const teamFilterOn = !mine && (isOwner || teamOn);
  const assigneeParam = (() => {
    const picked = show('assignee') && isOwner && !mine ? assigneeFilter : [];
    if (!teamFilterOn || !teamPeople) return csv(picked);
    const ids = picked.length ? picked.filter((id) => teamPeople.has(id)) : [...teamPeople];
    // A team with nobody (or no pick inside it) shows nothing.
    return ids.length ? csv(ids) : '00000000-0000-0000-0000-000000000000';
  })();

  const leadFilter = useMemo(() => {
    if (tab !== 'agent') return undefined;
    const spec: Record<string, string | undefined> = {
      stageId: csv(stageFilter),
      intentId: csv(intentFilter),
      engagementStatusId: csv(engagementFilter),
      nurtureDeliveryState: csv(deliveryFilter),
      tag: csv(tagFilter),
      customerSilentMinDays: silentMinDays || undefined,
      filters: aiFilterSpec?.filters?.length
        ? JSON.stringify({ filters: aiFilterSpec.filters, logic: aiFilterSpec.logic })
        : undefined,
    };
    return Object.values(spec).some(Boolean) ? JSON.stringify(spec) : undefined;
  }, [
    tab,
    stageFilter,
    intentFilter,
    engagementFilter,
    deliveryFilter,
    tagFilter,
    silentMinDays,
    aiFilterSpec,
  ]);

  // Same filters for the list and the board, so every count follows the filters.
  // Lead-only filters apply to the Agent tab (Office tasks have no lead).
  // Dense grouped list: Task Engine tabs in the team / owner view. A member's own work keeps
  // its work cards (big Done / Not required buttons).
  const dense = WORK_VIEW_TABS.includes(tab) && !mine;
  const groupByOptions = WORK_GROUP_BYS.filter((g) => tab === 'fms' || !CHAIN_GROUP_BYS.includes(g));
  const groupByKey = `${tab}:${tab === 'fms' && chainId ? chainId : 'all'}`;
  // The cut of the list: this person's own pick, else the picked chain's, the member's (owner's
  // choice for them), the org's, and last the built-in one. Set by the list itself, below.
  const [groupByDefaults, setGroupByDefaults] = useState<{ chain: string | null; org: string | null }>({
    chain: null,
    org: null,
  });
  const groupBy: WorkGroupBy =
    ([groupByPick[groupByKey], groupByDefaults.chain, tasksPage?.groupBy, groupByDefaults.org].find(
      (g): g is WorkGroupBy => !!g && groupByOptions.includes(g as WorkGroupBy),
    ) as WorkGroupBy | undefined) ?? (tab === 'fms' ? 'step' : 'person');
  const filterParams = {
    asUserId: asUserId ?? undefined,
    tab,
    kind,
    mine: mine ? 'true' : undefined,
    team: teamOn ? 'true' : undefined,
    assignedToId: assigneeParam,
    priority: csv(priorityFilter),
    originInstanceId: isAgentTab ? csv(leadSourceFilter) : undefined,
    leadSegmentId: isAgentTab ? csv(leadSegmentFilter) : undefined,
    channel: isAgentTab ? csv(channelFilter) : undefined,
    whatsappInstanceId: isAgentTab ? csv(waInstanceFilter) : undefined,
    phoneCountryCode: isAgentTab ? csv(phoneCountryFilter) : undefined,
    escalationCategory: isAgentTab ? csv(escalationCategoryFilter) : undefined,
    campaignId: isAgentTab && campaignFilter ? campaignFilter : undefined,
    leadFilter,
    workGroupId: (tab === 'fms' || tab === 'checklist') && workGroup ? workGroup : undefined,
    step: tab === 'fms' && !dense && stepFilter !== 'all' ? stepFilter : undefined,
    chainId: dense && tab === 'fms' && chainId ? chainId : undefined,
    stepId: dense && tab === 'fms' && pipelineStepId ? pipelineStepId : undefined,
    itemQuery: dense && itemQuery ? itemQuery : undefined,
  };
  const filterKey = JSON.stringify(filterParams);
  const listCategory = tab === 'delegation' && officeCategory ? officeCategory : undefined;

  const { data: board } = useQuery<TaskBoard>({
    queryKey: ['tasksBoard', filterKey, segment, listCategory],
    // Lead filters only ever narrow Agent work server-side; category only Delegation.
    queryFn: () =>
      api.get('/tasks/board', { ...filterParams, segment, category: listCategory }),
  });

  const { data: tasks, isLoading, refetch } = useQuery<EscalationTask[]>({
    queryKey: ['escalationTasks', filterKey, segment, listCategory],
    queryFn: () =>
      api.get('/tasks', { ...filterParams, segment, category: listCategory }),
    // The dense list loads its own rows, group by group.
    enabled: !dense,
  });
  const sortedTasks = useMemo(() => sortTasks(tasks || [], effectiveSort), [tasks, effectiveSort]);

  // Counts next to every filter option — same params as the board, refreshed with it.
  const facetsGroupBy = dense && groupBy !== 'none' ? groupBy : undefined;
  const { data: facetsData } = useQuery<TaskFacets>({
    queryKey: ['tasksFacets', filterKey, segment, listCategory, facetsGroupBy],
    queryFn: () =>
      api.get('/tasks/facets', { ...filterParams, segment, category: listCategory, groupBy: facetsGroupBy }),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
  const facets = facetsData?.facets;
  // The org's and the picked chain's default cut come with the counts.
  const orgGroupBy = facetsData?.listGroupBy ?? null;
  const chainGroupBy = (chainId && facetsData?.chains?.find((c) => c.id === chainId)?.groupBy) || null;
  useEffect(() => {
    setGroupByDefaults((prev) =>
      prev.chain === chainGroupBy && prev.org === orgGroupBy ? prev : { chain: chainGroupBy, org: orgGroupBy },
    );
  }, [chainGroupBy, orgGroupBy]);

  // My own Task Engine work: rows that are mine show as work cards (with their
  // help slip's status), slips for me to answer show inline, plus this week's
  // score and "Not required" waiting for my OK.
  const { data: myWork } = useQuery<MyWork>({
    queryKey: ['task-engine-my-work', asUserId],
    queryFn: () => (asUserId ? TaskEngineAdmin.workOf(asUserId) : TaskEngineService.myWork()),
    enabled: engineOn,
    refetchInterval: 60_000,
  });
  const workCardById = useMemo(
    () => new Map((myWork?.tasks ?? []).filter((c) => c.kind !== 'lead').map((c) => [c.id, c])),
    [myWork],
  );
  const slipById = useMemo(
    () => new Map((myWork?.helpSlips ?? []).map((sl) => [sl.id, sl])),
    [myWork],
  );
  const groupNameById = useMemo(
    () => new Map((myWork?.groups ?? []).map((g) => [g.id, g.name])),
    [myWork],
  );
  const manyChains =
    new Set((myWork?.tasks ?? []).map((c) => c.chainName).filter(Boolean)).size > 1;

  // FMS / Checklist tabs: work group (with its sub-groups) and step, filtered
  // on the server so a manager's team list keeps everyone's matching rows.
  const workGroups = useMemo(
    () => facetsData?.workGroups ?? myWork?.groups ?? [],
    [facetsData, myWork],
  );
  const fmsSteps = useMemo(
    () =>
      tab === 'fms'
        ? (() => {
            // Every chain step (in chain order), with this view's count — 0 included.
            const counts = facetsData?.facets?.step ?? {};
            const names = [...(facetsData?.steps ?? [])];
            for (const name of Object.keys(counts)) {
              if (name !== '__none__' && !names.includes(name)) names.push(name);
            }
            return names.map((name) => [name, counts[name] ?? 0] as [string, number]);
          })()
        : [],
    [tab, facetsData],
  );
  const visibleTasks = sortedTasks;

  // Links from the WhatsApp bot / old My work URLs: ?task=<id> opens the step's
  // form, ?help=<id> the Help Slip for that work.
  const [linkHandled, setLinkHandled] = useState(false);
  useEffect(() => {
    if (linkHandled || !engineKnown) return;
    const q = new URLSearchParams(window.location.search);
    const taskId = q.get('task');
    const helpId = q.get('help');
    if (helpId && engineOn && !myWork) return; // wait for the card's title
    setLinkHandled(true);
    if (taskId) setWorkDrawer({ id: taskId, action: null });
    if (helpId) {
      const card = myWork?.tasks.find((c) => c.id === helpId);
      setHelpFor({ id: helpId, title: card?.title ?? te('myWork.task'), fromWhatsapp: true });
    }
  }, [linkHandled, engineKnown, engineOn, myWork, te]);


  // Realtime: task:updated (create / complete / edit) → refetch list + counts, debounced.
  useEffect(() => {
    const socket = getSocket();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refreshNow = () => {
      void queryClient.invalidateQueries({ queryKey: ['escalationTasks'] });
      void queryClient.invalidateQueries({ queryKey: ['tasksBoard'] });
      void queryClient.invalidateQueries({ queryKey: ['tasksFacets'] });
      void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
    };
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        refreshNow();
      }, 600);
    };
    socket.on('task:updated', refresh);
    const offReconnect = onSocketReconnect(refreshNow);
    return () => {
      socket.off('task:updated', refresh);
      offReconnect();
      if (timer) clearTimeout(timer);
    };
  }, [queryClient]);

  const invalidateTasks = () => {
    void queryClient.invalidateQueries({ queryKey: ['escalationTasks'] });
    void queryClient.invalidateQueries({ queryKey: ['tasksBoard'] });
    void queryClient.invalidateQueries({ queryKey: ['tasksFacets'] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
  };
  // FMS / checklist / delegation / help slip rows open the Task Engine drawer.
  const { openTask, drawers: engineDrawers } = useOpsDrawers(invalidateTasks);
  const [openProformaId, setOpenProformaId] = useState<string | null>(null);

  const { data: agents } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['orgAgentsForBulk'],
    queryFn: async () => {
      const res = await api.get<any>('/organizations/members');
      const rows = Array.isArray(res) ? res : res?.members || res?.data || [];
      return rows
        .map((m: any) => ({
          id: m.userId || m.id || m.user?.id,
          name: m.name || m.user?.name || m.email || t('webWork.tasks.agent'),
        }))
        .filter((a: any) => a.id);
    },
    enabled: viewerIsOwner,
  });

  const { data: vocabSegments = [] } = useQuery<any[]>({
    queryKey: ['vocabSegments'],
    queryFn: () => api.get('/v1/nurture/vocab/segments'),
  });

  const { data: whatsappInstances = [] } = useQuery<any[]>({
    queryKey: ['whatsapp-instances', organizationId],
    queryFn: () => api.get(`/organizations/${organizationId}/whatsapp-instances`),
    // Status-only numbers have no chats or tasks (select keeps the shared cache complete).
    select: (rows: any[]) => (rows || []).filter((i: any) => i.purpose !== 'status_only'),
    enabled: !!organizationId,
  });

  const { data: taskCategories = [] } = useQuery<string[]>({
    queryKey: ['taskCategories'],
    queryFn: () => api.get('/tasks/categories'),
  });

  // Same option sources / query keys as the Leads page filters.
  const { data: leadStagesRaw = [] } = useQuery<{ id: string; name: string; color: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages').then((r: any) => r),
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

  const aiFilterMutation = useMutation({
    mutationFn: (query: string) =>
      api.post<{ filterSpec: AiFilterSpec; valid: boolean; validationErrors?: string[] }>(
        '/leads/ai-filter',
        { query, execute: false },
      ),
    onSuccess: (data) => {
      if (!data.valid || !data.filterSpec?.filters?.length) {
        setAiFilterSpec(null);
        setAiFilterError(
          data.filterSpec?.explanation ||
            data.validationErrors?.join(', ') ||
            t('webWork.tasks.aiFilterNotUnderstood'),
        );
        return;
      }
      setAiFilterError(null);
      setAiFilterSpec(data.filterSpec);
    },
    onError: (err: Error) => setAiFilterError(err.message || t('webWork.tasks.aiFilterFailed')),
  });
  const submitAiFilter = () => {
    const q = aiFilterQuery.trim();
    if (!q || aiFilterMutation.isPending) return;
    aiFilterMutation.mutate(q);
  };
  const clearAiFilter = () => {
    setAiFilterSpec(null);
    setAiFilterQuery('');
    setAiFilterError(null);
  };

  const waInstanceOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ value: string; label: string }> = [];
    for (const i of Array.isArray(whatsappInstances) ? whatsappInstances : []) {
      const value = String(i?.providerInstanceId || i?.id || '');
      if (!value || seen.has(value)) continue;
      if (value.startsWith('playground_instance_') || i?.name === 'Playground Dummy Instance') {
        continue;
      }
      seen.add(value);
      out.push({ value, label: String(i?.name || i?.displayName || i?.phoneNumber || value) });
    }
    return out;
  }, [whatsappInstances]);

  const agentOptions = useMemo(
    () => (agents || []).map((a) => ({ value: a.id, label: a.name })),
    [agents],
  );

  // Filter options with "(n)" counts from /tasks/facets.
  const leadSourceFilterOptions = useMemo(
    () => withFacetCounts(leadSourceOptions, facets?.leadSource),
    [leadSourceOptions, facets?.leadSource],
  );
  const leadTypeOptions = useMemo(
    () =>
      withFacetCounts(
        vocabSegments
          .filter((s: any) => s?.id)
          .map((s: any) => ({ value: String(s.id), label: String(s.label || s.name || s.id) })),
        facets?.leadType,
      ),
    [vocabSegments, facets?.leadType],
  );
  const stageOptions = useMemo(
    () =>
      withFacetCounts(
        leadStagesRaw.map((s) => ({ value: s.id, label: s.name })),
        facets?.stage,
      ),
    [leadStagesRaw, facets?.stage],
  );
  const engagementOptions = useMemo(
    () =>
      withFacetCounts(
        vocabStatuses
          .filter((s: any) => s?.id)
          .map((s: any) => ({ value: String(s.id), label: String(s.label || s.slug || s.id) })),
        facets?.engagement,
      ),
    [vocabStatuses, facets?.engagement],
  );
  const intentOptions = useMemo(
    () =>
      vocabIntents
        .filter((s: any) => s?.id)
        .map((s: any) => ({ value: String(s.id), label: String(s.label || s.slug || s.id) })),
    [vocabIntents],
  );
  const tagOptions = useMemo(() => {
    const names = [
      ...new Set([
        ...(leadTagsData?.tags || []),
        ...Object.keys(facets?.tag || {}),
        ...tagFilter,
      ]),
    ].filter(Boolean);
    return withFacetCounts(
      names.map((t) => ({ value: t, label: t })),
      facets?.tag,
    );
  }, [leadTagsData?.tags, facets?.tag, tagFilter]);
  const phoneOptions = useMemo(
    () => phoneCountryOptions(facets?.phoneCountry, phoneCountryFilter),
    [facets?.phoneCountry, phoneCountryFilter],
  );
  const escalationOptions = useMemo(
    () => withFacetCounts(escalationCategoryOptions(t), facets?.escalationCategory),
    [facets?.escalationCategory, t],
  );
  const assigneeOptions = useMemo(
    () =>
      withFacetCounts(
        [
          { value: 'unassigned', label: t('webWork.tasks.unassigned') },
          // Picked from the "no one" strip of the dense list: no person and shared with no one.
          ...(assigneeFilter.includes('nobody') ? [{ value: 'nobody', label: t('webWork.tasks.noPerson') }] : []),
          ...agentOptions,
        ],
        facets?.assignee,
      ),
    [agentOptions, facets?.assignee, assigneeFilter, t],
  );
  const sortOptions = useMemo(
    () => [
      { value: 'smart', label: t('webWork.tasks.sortSmart') },
      { value: 'due_asc', label: t('webWork.tasks.sortDueAsc') },
      { value: 'due_desc', label: t('webWork.tasks.sortDueDesc') },
      { value: 'priority', label: t('webWork.tasks.sortPriority') },
      ...(isOwner ? [{ value: 'assignee', label: t('webWork.tasks.sortAssignee') }] : []),
    ],
    [isOwner, t],
  );

  const completeMutation = useMutation({
    mutationFn: () => {
      if (!completeTask) throw new Error('Missing task');
      return api.post(`/tasks/${completeTask.id}/complete`, {
        remark: completeRemark.trim() || undefined,
        force: completeForce || undefined,
      });
    },
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webWork.tasks.taskCompleted') });
      setCompleteTask(null);
      setCompleteRemark('');
      setCompleteForce(false);
      invalidateTasks();
    },
    onError: (err: Error) => {
      notifications.show({
        color: 'danger',
        title: t('webWork.tasks.completeFailed'),
        message: err.message || t('webWork.tasks.completeFailedHint'),
      });
    },
  });

  const editMutation = useMutation({
    mutationFn: () => {
      if (!editTask) throw new Error('Missing task');
      const body: Record<string, unknown> = {
        title: editTitle.trim(),
        description: editDesc.trim() || null,
        priority: editPriority || undefined,
      };
      if (editDueAt) body.dueAt = editDueAt.toISOString();
      if (editAssignee && editAssignee !== editTask.assignedToId) body.assignedToId = editAssignee;
      if (!editTask.leadId && !editTask.isMcp) body.category = editCategory || null;
      return api.patch(`/tasks/${editTask.id}`, body);
    },
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webWork.tasks.taskUpdated') });
      setEditTask(null);
      invalidateTasks();
    },
    onError: (err: Error) => {
      notifications.show({
        color: 'danger',
        title: t('webWork.tasks.editFailed'),
        message: err.message || t('webWork.tasks.editFailedHint'),
      });
    },
  });

  const openEdit = (task: EscalationTask) => {
    setEditTask(task);
    setEditTitle(task.title || '');
    setEditDesc(task.description || '');
    setEditDueAt(task.dueAt ? new Date(task.dueAt) : null);
    setEditPriority(task.priority || 'medium');
    setEditAssignee(task.assignedToId || null);
    setEditCategory(task.category && task.category.toLowerCase() !== 'mcp' ? task.category : null);
  };

  const openComplete = (task: EscalationTask, force: boolean) => {
    setCompleteTask(task);
    setCompleteRemark('');
    setCompleteForce(force);
  };

  const quoteMutation = useMutation({
    mutationFn: () => {
      const enq = quoteTask?.sourcingEnquiry;
      if (!enq) throw new Error('Missing enquiry');
      return api.post(
        `/leads/${enq.leadId}/enquiries/${enq.enquiryId}/market-quote`,
        {
          price:
            typeof quotePrice === 'number'
              ? quotePrice
              : Number(quotePrice) || null,
          currency: 'INR',
          vendorName: quoteVendor.trim() || null,
          leadTime: quoteLeadTime.trim() || null,
          notes: quoteNotes.trim() || null,
        },
      );
    },
    onSuccess: () => {
      notifications.show({
        color: 'primary',
        title: t('webWork.tasks.quoteSubmitted'),
        message: t('webWork.tasks.quoteSubmittedHint'),
      });
      setQuoteTask(null);
      invalidateTasks();
      queryClient.invalidateQueries({ queryKey: ['enquiries-board'] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: 'danger',
        title: t('webWork.tasks.quoteFailed'),
        message: err.message || t('webWork.tasks.quoteFailedHint'),
      });
    },
  });

  const openQuote = (task: EscalationTask) => {
    const q = task.sourcingEnquiry?.marketQuote;
    setQuoteTask(task);
    setQuotePrice(q?.price ?? '');
    setQuoteVendor(q?.vendorName || '');
    setQuoteLeadTime(q?.leadTime || '');
    setQuoteNotes(q?.notes || '');
  };

  const segmentCards: Array<{
    key: BoardSegment;
    label: string;
    value: number;
    hint: string;
    color?: string;
  }> = [
    {
      key: 'today',
      label: t('app.today'),
      value: board?.segments.today ?? 0,
      hint: t('webWork.tasks.todayHint'),
    },
    {
      key: 'overdue',
      label: t('webWork.tasks.overdue'),
      value: board?.segments.overdue ?? 0,
      hint: t('webWork.tasks.overdueHint'),
      color: 'danger',
    },
    {
      key: 'upcoming',
      label: te('myWork.upcoming'),
      value: board?.segments.upcoming ?? 0,
      hint: te('tasks.afterToday'),
      color: 'info',
    },
    {
      key: 'done_today',
      label: t('webWork.tasks.doneToday'),
      value: board?.segments.doneToday ?? 0,
      hint: board?.segments.doneTodayLate
        ? t('webWork.tasks.nLate', { n: board.segments.doneTodayLate })
        : t('webWork.tasks.allOnTime'),
      color: 'primary',
    },
  ];
  const segmentTotal =
    segment === 'today'
      ? board?.segments.today
      : segment === 'overdue'
        ? board?.segments.overdue
        : segment === 'upcoming'
          ? board?.segments.upcoming
          : board?.segments.doneToday;
  const truncated =
    (tasks?.length ?? 0) >= LIST_LIMIT && (segmentTotal ?? 0) > (tasks?.length ?? 0);

  const activeFilterCount =
    (isAgentTab
      ? leadSourceFilter.length +
        leadSegmentFilter.length +
        channelFilter.length +
        waInstanceFilter.length +
        phoneCountryFilter.length +
        escalationCategoryFilter.length +
        (campaignFilter ? 1 : 0) +
        stageFilter.length +
        intentFilter.length +
        engagementFilter.length +
        deliveryFilter.length +
        tagFilter.length +
        (silentMinDays ? 1 : 0) +
        (aiFilterSpec ? 1 : 0)
      : tab === 'delegation' && officeCategory
        ? 1
        : 0) +
    priorityFilter.length +
    (show('assignee') && isOwner && !mine ? assigneeFilter.length : 0) +
    (teamFilterOn && teamFilter ? 1 : 0) +
    (kind !== 'all' ? 1 : 0);

  // Filters set inside the panel (priority has its own chips beside the button).
  const panelFilterCount = activeFilterCount - priorityFilter.length;
  const hasFilterPanel =
    (show('salesKind') && KIND_OPTIONS[tab].length > 1) ||
    (isAgentTab &&
      (LEAD_FILTER_IDS.some(show) || Boolean(campaignFilter) || (facetsData?.campaigns?.length ?? 0) > 0)) ||
    (show('category') && tab === 'delegation' && taskCategories.length > 0) ||
    teamFilterOn ||
    (show('assignee') && isOwner && !mine);

  const clearFilters = () => {
    setTeamFilter(null);
    setLeadSourceFilter([]);
    setLeadSegmentFilter([]);
    setChannelFilter([]);
    setWaInstanceFilter([]);
    setPhoneCountryFilter([]);
    setEscalationCategoryFilter([]);
    setCampaignFilter(null);
    setPriorityFilter([]);
    setAssigneeFilter([]);
    setOfficeCategory(null);
    setStageFilter([]);
    setIntentFilter([]);
    setEngagementFilter([]);
    setDeliveryFilter([]);
    setTagFilter([]);
    setSilentMinDays(null);
    clearAiFilter();
    setKind('all');
  };

  const selectedLeadIds = () =>
    (tasks || [])
      .filter((t) => selectedIds.includes(t.id))
      .map((t) => t.leadId)
      .filter((id): id is string => Boolean(id));

  const tabCount = (b: BoardTab) => board?.tabs?.[b];
  // All · Sales · Delegation · FMS · Checklist · Help slip — only the kinds this member has.
  const tabLabelMap = tabLabels(t);
  const viewOptions = (['all', ...sourceTabs] as BoardTab[]).map((b) => {
    const label = b === 'all' ? te('myWork.all') : tabLabelMap[b];
    const n = tabCount(b);
    return { value: b, label: n != null ? `${label} (${n})` : label };
  });
  // One kind only: nothing to narrow, so no switch.
  const typeSwitch =
    sourceTabs.length > 1 ? (
      <Box style={{ overflowX: 'auto' }}>
        <SegmentedControl value={tab} onChange={(v) => setTab(v as BoardTab)} data={viewOptions} />
      </Box>
    ) : null;
  const refreshWork = () => invalidateTasks();
  // Entering or leaving a member's view starts from a clean page: no filters or picks carried over.
  const resetForViewAs = () => {
    clearFilters();
    setOnlyMine(false);
    setTeamView(false);
    setSelectedIds([]);
    setWorkPicked([]);
    setChainId(null);
    setPipelineStepId(null);
    setViewState('all');
    setSegment('today');
  };
  const enterViewAs = (id: string) => {
    resetForViewAs();
    setViewAsId(id);
  };
  const leaveViewAs = () => {
    resetForViewAs();
    setViewAsId(null);
  };
  // Giving tasks away in bulk: factory steps and help slips, for whoever may reassign.
  const canBulkGive =
    dense &&
    tool('bulk') &&
    (tab === 'fms' || tab === 'help_slip') &&
    (isOwner || (teamPowers?.reassign ?? 0) > 0);
  const nobodyCount = dense ? (facetsData?.totals?.nobody ?? 0) : 0;
  const runBulk = async () => {
    if (!bulkAsk) return;
    setBulkBusy(true);
    try {
      await bulkAsk.run();
      setBulkAsk(null);
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('webWork.tasks.bulkFailed') });
    } finally {
      setBulkBusy(false);
      invalidateTasks();
    }
  };
  const askGive = () => {
    const person = agentOptions.find((a) => a.value === giveTo);
    if (!person || !workPicked.length) return;
    const ids = [...workPicked];
    setBulkAsk({
      title: t('webWork.tasks.giveTitle'),
      body: t('webWork.tasks.giveBody', { n: ids.length, name: person.label }),
      run: async () => {
        const res = await api.post<{ moved: number; failed: { taskId: string }[] }>(
          '/task-engine/tasks/bulk-reassign',
          { taskIds: ids, toUserId: person.value },
        );
        notifications.show({
          color: res.failed.length ? 'warning' : 'primary',
          message:
            t('webWork.tasks.givenN', { n: res.moved, name: person.label }) +
            (res.failed.length ? ` ${t('webWork.tasks.notGivenN', { n: res.failed.length })}` : ''),
        });
        setWorkPicked([]);
      },
    });
  };
  const askOkAll = () => {
    const rows = myWork?.notRequiredPending ?? [];
    if (!rows.length) return;
    setBulkAsk({
      title: t('webWork.tasks.okAllTitle', { n: rows.length }),
      body: t('webWork.tasks.okAllBody'),
      run: async () => {
        let done = 0;
        for (const row of rows) {
          try {
            await TaskEngineService.decideNotRequired(row.taskId, { approve: true });
            done += 1;
          } catch {
            // One that was answered meanwhile (or is not mine to answer) stays in the list.
          }
        }
        notifications.show({
          color: done === rows.length ? 'primary' : 'warning',
          message: t('webWork.tasks.okAllDone', { n: done, total: rows.length }),
        });
      },
    });
  };
  // The step chips of the card list; the dense list has the chain pipeline instead.
  const showStepChips = !dense && show('step') && fmsSteps.length > 1;
  const showScore = Boolean(tool('score') && myWork && myWork.week.notDonePct != null);
  const showNotRequired =
    (tab === 'all' || tab === 'fms') && (myWork?.notRequiredPending.length ?? 0) > 0;

  return (
    // Bottom padding so the last card is never hidden behind a sticky footer / FAB.
    <Stack gap="sm" p="md" pb={120}>
      {/* Audit R8: today's overflow / daily limits, for people who set them. */}
      {hasPermission(Permission.MANAGE_SETTINGS) && !asUserId && <TaskLoadStrip />}
      {asUserId && viewed && (
        <Card withBorder radius="md" px="sm" py={6} style={{ borderColor: 'var(--mantine-color-info-5)' }}>
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Box>
              <Text size="sm" fw={700}>
                {t('webWork.tasks.viewingAs', { name: viewed.user.name || '' })}
              </Text>
              <Text size="xs" c="dimmed">
                {viewed.canAct ? t('webWork.tasks.viewingAsAct') : t('webWork.tasks.viewingAsLook')}
              </Text>
            </Box>
            <Button size="compact-sm" variant="default" onClick={() => leaveViewAs()}>
              {t('webWork.tasks.viewingAsExit')}
            </Button>
          </Group>
        </Card>
      )}
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Group gap="sm" align="baseline" wrap="wrap">
          <Title order={3}>{t('webWork.shell.nav.tasks')}</Title>
          <Text c="dimmed" size="xs">
            {isAgentOnly || workerOnly || ownScope
              ? t('webWork.tasks.subtitleMine')
              : t('webWork.tasks.subtitleTeam')}
          </Text>
        </Group>
        <Group gap="xs" wrap="wrap">
          {viewerIsOwner && (
            <Select
              aria-label={t('webWork.tasks.viewAs')}
              placeholder={t('webWork.tasks.viewAs')}
              size="xs"
              w={180}
              searchable
              clearable
              leftSection={<IconEye size={14} />}
              data={agentOptions.filter((a) => a.value !== userProfile?.id)}
              value={viewAsId}
              onChange={(v) => (v ? enterViewAs(v) : leaveViewAs())}
            />
          )}
          {myWork && !asUserId && <LanguageSwitch />}
          {canTeamView && !isAgentTab && (
            <SegmentedControl
              size="xs"
              value={teamView ? 'team' : 'mine'}
              onChange={(v) => {
                setTeamView(v === 'team');
                setSelectedIds([]);
              }}
              data={[
                { value: 'mine', label: t('webWork.tasks.viewMine') },
                { value: 'team', label: t('webWork.tasks.viewTeam', { n: teamPowers?.see ?? 0 }) },
              ]}
            />
          )}
          {engineOn && <QuestionsButton />}
          {tool('missingInfo') && missingMine.data?.enabled && (
            <Button variant="default" size="xs" onClick={() => setMissingOpen(true)}>
              {te('mi.tab')}
              {missingMine.data.items.length ? ` · ${missingMine.data.items.length}` : ''}
            </Button>
          )}
          {show('sort') && !dense && (
          <Select
            aria-label={t('webWork.tasks.sortTasks')}
            size="xs"
            w={200}
            allowDeselect={false}
            value={effectiveSort}
            onChange={(v) => setSort((v as TaskSort) || 'smart')}
            data={sortOptions}
          />
          )}
          {showScore && myWork && (
            <ScoreStrip week={myWork.week} onOpen={() => setScoreOpen(true)} />
          )}
          {isOwner && (
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setCreateOpen(true)}>
              {t('webWork.tasks.assignTask')}
            </Button>
          )}
        </Group>
      </Group>

      {agentFlags.on ? (
        <Stack gap={6}>
          <TodayLine />
          {pendingRows.map((b) => (
            <PendingSummaryCard
              key={b.noteId || b.autoApplied.noteId}
              block={b}
              showOpen
              onApplied={() => void queryClient.invalidateQueries({ queryKey: PENDING_SUMMARIES_KEY })}
            />
          ))}
        </Stack>
      ) : null}

      {typeSwitch}

      <ActionButtonsBar place="tasks" />

      {/* Day counts: one slim row of four, the picked one outlined. */}
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
        {segmentCards.map((card) => (
          <Card
            key={card.key}
            withBorder
            px="sm"
            py={8}
            radius="md"
            role="button"
            tabIndex={0}
            aria-pressed={segment === card.key}
            style={{
              cursor: 'pointer',
              outline: segment === card.key ? '2px solid var(--mantine-color-primary-6)' : undefined,
            }}
            onClick={() => {
              setSegment(card.key);
              setSelectedIds([]);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSegment(card.key);
                setSelectedIds([]);
              }
            }}
          >
            <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
              <Box style={{ minWidth: 0 }}>
                <Text size="xs" c="dimmed" tt="uppercase" fw={700} truncate>
                  {card.label}
                </Text>
                <Text
                  size="xs"
                  truncate
                  c={card.key === 'done_today' && board?.segments.doneTodayLate ? 'warning' : 'dimmed'}
                >
                  {card.hint}
                </Text>
              </Box>
              <Text size="xl" fw={800} lh={1} c={card.value > 0 ? card.color : undefined}>
                {board ? card.value : '—'}
              </Text>
            </Group>
          </Card>
        ))}
      </SimpleGrid>

      {/* Quick row: priority, only mine, and the button that opens the full filters. */}
      <Group gap="sm" align="center" wrap="wrap">
      {show('priority') && (
      <Chip.Group multiple value={priorityFilter} onChange={setPriorityFilter}>
        <Group gap="xs">
          {PRIORITIES.map((p) => (
            <Chip key={p} value={p} size="sm" color={PRIORITY_COLORS[p]} variant="light">
              {t(`webWork.tasks.priority.${p}`)}
              {facets ? ` · ${facets.priority?.[p] ?? 0}` : board ? ` · ${board.byPriority[p]}` : ''}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
      )}
        {isOwner && !ownScope && !workerOnly && (
          <Switch
            size="sm"
            label={t('webWork.tasks.onlyMine')}
            checked={onlyMine}
            onChange={(e) => setOnlyMine(e.currentTarget.checked)}
          />
        )}
        {hasFilterPanel && (
          <Button
            size="xs"
            variant={filtersOpen || panelFilterCount > 0 ? 'light' : 'default'}
            leftSection={<IconFilter size={14} />}
            rightSection={filtersOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            {t('app.filters')}
            {panelFilterCount > 0 ? ` · ${panelFilterCount}` : ''}
          </Button>
        )}
        {activeFilterCount > 0 && (
          <Button variant="subtle" size="xs" onClick={clearFilters}>
            {t('webWork.tasks.clearFilters', { n: activeFilterCount })}
          </Button>
        )}
      </Group>

      <Collapse expanded={hasFilterPanel && filtersOpen}>
      <Card withBorder radius="md" padding="sm">
      <Stack gap="sm">
      <Group gap="sm" align="flex-end" wrap="wrap">
        {show('salesKind') && KIND_OPTIONS[tab].length > 1 && (
          <Select
            label={t('webWork.tasks.taskKind')}
            w={{ base: '100%', sm: 190 }}
            allowDeselect={false}
            value={kind}
            onChange={(v) => setKind((v as BoardKind) || 'all')}
            data={KIND_OPTIONS[tab].map((value) => ({ value, label: kindLabel(t, value) }))}
          />
        )}
        {isAgentTab && (
          <>
            {show('leadSource') && (
            <MultiSelect
              label={t('webWork.tasks.leadSource')}
              placeholder={leadSourceFilter.length ? undefined : t('webWork.tasks.allSources')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={leadSourceFilter}
              onChange={setLeadSourceFilter}
              data={leadSourceFilterOptions}
            />
            )}
            {show('leadType') && (
            <MultiSelect
              label={t('webWork.tasks.leadType')}
              placeholder={leadSegmentFilter.length ? undefined : t('webWork.tasks.allLeadTypes')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={leadSegmentFilter}
              onChange={setLeadSegmentFilter}
              data={leadTypeOptions}
            />
            )}
            {show('stage') && (
            <MultiSelect
              label={t('webWork.tasks.pipelineStage')}
              placeholder={stageFilter.length ? undefined : t('webWork.tasks.allStages')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={stageFilter}
              onChange={setStageFilter}
              data={stageOptions}
            />
            )}
            {show('engagement') && (
            <MultiSelect
              label={t('webWork.tasks.engagement')}
              placeholder={engagementFilter.length ? undefined : t('webWork.tasks.allStatuses')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={engagementFilter}
              onChange={setEngagementFilter}
              data={engagementOptions}
            />
            )}
            {show('intent') && (
            <MultiSelect
              label={t('webWork.tasks.nurtureIntent')}
              placeholder={intentFilter.length ? undefined : t('webWork.tasks.allIntents')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={intentFilter}
              onChange={setIntentFilter}
              data={intentOptions}
            />
            )}
            {show('delivery') && (
            <MultiSelect
              label={t('webWork.tasks.deliveryState')}
              placeholder={deliveryFilter.length ? undefined : t('webWork.tasks.allStates')}
              clearable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={deliveryFilter}
              onChange={setDeliveryFilter}
              data={deliveryStateOptions(t)}
            />
            )}
            {show('tag') && (
            <MultiSelect
              label={t('webWork.tasks.tag')}
              placeholder={tagFilter.length ? undefined : t('webWork.tasks.allTags')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={tagFilter}
              onChange={setTagFilter}
              data={tagOptions}
            />
            )}
            {show('silent') && (
            <Select
              label={t('webWork.tasks.customerSilentFor')}
              placeholder={t('webWork.tasks.any')}
              clearable
              w={{ base: '100%', sm: 180 }}
              value={silentMinDays}
              onChange={setSilentMinDays}
              data={silentDaysOptions(t)}
            />
            )}
            {show('channel') && (
            <MultiSelect
              label={t('webWork.tasks.channel')}
              placeholder={channelFilter.length ? undefined : t('webWork.tasks.allChannels')}
              clearable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 200 }}
              value={channelFilter}
              onChange={setChannelFilter}
              data={CHANNEL_OPTIONS}
            />
            )}
            {show('whatsappNumber') && waInstanceOptions.length > 0 && (
              <MultiSelect
                label={t('webWork.tasks.waInstance')}
                placeholder={waInstanceFilter.length ? undefined : t('webWork.tasks.allInstances')}
                clearable
                searchable
                hidePickedOptions={false}
                w={{ base: '100%', sm: 220 }}
                value={waInstanceFilter}
                onChange={setWaInstanceFilter}
                data={waInstanceOptions}
              />
            )}
            {show('phoneCountry') && (
            <MultiSelect
              label={t('webWork.tasks.phoneCountry')}
              placeholder={phoneCountryFilter.length ? undefined : t('webWork.tasks.allCountries')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 220 }}
              value={phoneCountryFilter}
              onChange={setPhoneCountryFilter}
              data={phoneOptions}
            />
            )}
            {show('escalationReason') && (
            <MultiSelect
              label={t('webWork.tasks.escalationReason')}
              placeholder={escalationCategoryFilter.length ? undefined : t('webWork.tasks.allCategories')}
              clearable
              searchable
              hidePickedOptions={false}
              w={{ base: '100%', sm: 230 }}
              value={escalationCategoryFilter}
              onChange={setEscalationCategoryFilter}
              data={escalationOptions}
            />
            )}
            {(campaignFilter || (facetsData?.campaigns?.length ?? 0) > 0) && (
            <Select
              label={t('webWork.tasks.vendorCampaign')}
              placeholder={t('webWork.tasks.allCampaigns')}
              clearable
              searchable
              w={{ base: '100%', sm: 220 }}
              value={campaignFilter}
              onChange={setCampaignFilter}
              data={[
                ...(facetsData?.campaigns ?? []).map((c) => ({ value: c.id, label: `${c.name} (${c.count})` })),
                ...(campaignFilter && !(facetsData?.campaigns ?? []).some((c) => c.id === campaignFilter)
                  ? [{ value: campaignFilter, label: t('webWork.tasks.thisCampaign') }]
                  : []),
              ]}
            />
            )}
          </>
        )}
        {show('category') && tab === 'delegation' && taskCategories.length > 0 && (
          <Select
            label={t('webWork.tasks.category')}
            placeholder={t('webWork.tasks.allCategories')}
            clearable
            w={{ base: '100%', sm: 200 }}
            value={officeCategory}
            onChange={setOfficeCategory}
            data={taskCategories}
          />
        )}
        {teamFilterOn && <TeamFilter value={teamFilter} onChange={setTeamFilter} w={200} />}
        {show('assignee') && isOwner && !mine && (
          <MultiSelect
            label={t('webWork.tasks.assignee')}
            placeholder={assigneeFilter.length ? undefined : t('webWork.tasks.allAgents')}
            clearable
            searchable
            hidePickedOptions={false}
            w={{ base: '100%', sm: 240 }}
            value={assigneeFilter}
            onChange={setAssigneeFilter}
            data={assigneeOptions}
          />
        )}
      </Group>

      {isAgentTab && LEAD_FILTER_IDS.some(show) && (
        <Stack gap={4}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitAiFilter();
            }}
          >
            <Group gap="sm" align="flex-end" wrap="wrap">
              <TextInput
                label={t('webWork.tasks.aiFilterLabel')}
                placeholder={t('webWork.tasks.aiFilterPlaceholder')}
                leftSection={<IconSparkles size={14} />}
                w={{ base: '100%', sm: 420 }}
                value={aiFilterQuery}
                onChange={(e) => setAiFilterQuery(e.currentTarget.value)}
              />
              <Button
                type="submit"
                variant="light"
                loading={aiFilterMutation.isPending}
                disabled={!aiFilterQuery.trim()}
              >
                {t('webWork.tasks.apply')}
              </Button>
              {aiFilterSpec && (
                <Button
                  variant="subtle"
                  color="neutral"
                  leftSection={<IconX size={14} />}
                  onClick={clearAiFilter}
                >
                  {t('webWork.tasks.clearAiFilter')}
                </Button>
              )}
            </Group>
          </form>
          {aiFilterSpec?.explanation && (
            <Text size="xs" c="primary">
              {t('webWork.tasks.aiFilter')}: {aiFilterSpec.explanation}
            </Text>
          )}
          {aiFilterError && (
            <Text size="xs" c="danger">
              {aiFilterError}
            </Text>
          )}
        </Stack>
      )}
      </Stack>
      </Card>
      </Collapse>

      {isOwner && selectedIds.length > 0 && (
        <Group gap="sm" align="flex-end">
          <Select
            label={t('webWork.tasks.bulkReassign')}
            placeholder={t('webWork.tasks.pickAgent')}
            data={agentOptions}
            value={bulkAssignee}
            onChange={setBulkAssignee}
            searchable
            w={220}
          />
          <Button
            disabled={!bulkAssignee}
            onClick={async () => {
              try {
                const res = await api.post<{ reassigned?: number }>('/leads/bulk-reassign', {
                  leadIds: selectedLeadIds(),
                  assignedUserId: bulkAssignee,
                });
                notifications.show({
                  color: 'primary',
                  message: t('webWork.tasks.reassignedLeads', { n: res.reassigned || 0 }),
                });
                setSelectedIds([]);
                refetch();
              } catch (err: any) {
                notifications.show({
                  color: 'danger',
                  message: err?.message || t('webWork.tasks.bulkReassignFailed'),
                });
              }
            }}
          >
            {t('webWork.tasks.reassignN', { n: selectedIds.length })}
          </Button>
          <Button
            variant="light"
            onClick={async () => {
              try {
                const res = await api.post<{ nudged?: number }>('/v1/followups/monitor/bulk-nudge', {
                  leadIds: selectedLeadIds(),
                });
                notifications.show({
                  color: 'primary',
                  message: t('webWork.tasks.nudgedLeads', { n: res.nudged || 0 }),
                });
                setSelectedIds([]);
              } catch (err: any) {
                notifications.show({
                  color: 'danger',
                  message: err?.message || t('webWork.tasks.bulkNudgeFailed'),
                });
              }
            }}
          >
            {t('webWork.tasks.nudgeSelected')}
          </Button>
          <Button variant="subtle" onClick={() => setSelectedIds([])}>
            {t('webWork.tasks.clearSelection')}
          </Button>
        </Group>
      )}

      {tab === 'fms' && <PickUpCard onOpenTask={openTask} />}
      {tab === 'fms' && <HoldList onOpenTask={openTask} />}

      {(tab === 'fms' || tab === 'checklist') &&
        ((show('workGroup') && workGroups.length > 0) || showStepChips) && (
        <Card withBorder radius="md" padding="sm">
        <Stack gap="sm">
          {show('workGroup') && workGroups.length > 0 && (
            <Group gap="sm" align="center" wrap="nowrap">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" w={60}>
              {t('webWork.tasks.filterGroup')}
            </Text>
            <Chip.Group
              value={workGroup ?? 'all'}
              onChange={(v) => {
                setWorkGroup(v === 'all' ? null : (v as string));
                setStepFilter('all');
              }}
            >
              <Group gap="xs">
                <Chip value="all" size="sm">
                  {te('groups.filterAll')}
                </Chip>
                {workGroups.map((g) => (
                  <Chip key={g.id} value={g.id} size="sm">
                    {g.name}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
            </Group>
          )}
          {showStepChips && (
            <Group gap="sm" align="center" wrap="nowrap">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" w={60}>
              {t('webWork.tasks.filterStep')}
            </Text>
            <Chip.Group value={stepFilter} onChange={(v) => setStepFilter(v as string)}>
              <Group gap="xs">
                <Chip value="all" size="sm">
                  {te('tasks.allSteps')}
                </Chip>
                {fmsSteps.map(([name, n]) => (
                  <Chip key={name} value={name} size="sm">
                    {name} · {n}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
            </Group>
          )}
        </Stack>
        </Card>
      )}

      {showNotRequired && myWork && (
        <Stack gap={6}>
          <Group justify="space-between" align="baseline" wrap="wrap" gap="xs">
            <Box>
              <Text fw={800} size="xs" tt="uppercase" c="info.7">
                {te('myWork.nrForYou')} · {myWork.notRequiredPending.length}
              </Text>
              <Text size="xs" c="dimmed">
                {te('myWork.nrHint')}
              </Text>
            </Box>
            <Group gap={4} wrap="nowrap">
              {myWork.notRequiredPending.length > 1 && (
                <Button variant="light" size="compact-xs" onClick={askOkAll}>
                  {t('webWork.tasks.okAll')}
                </Button>
              )}
              {myWork.notRequiredPending.length > NOT_REQUIRED_PREVIEW && (
                <Button variant="subtle" size="compact-xs" onClick={() => setNotRequiredAll((v) => !v)}>
                  {notRequiredAll
                    ? t('webAgent.common.showLess')
                    : t('webAgent.common.showAll', { n: myWork.notRequiredPending.length })}
                </Button>
              )}
            </Group>
          </Group>
          {(notRequiredAll
            ? myWork.notRequiredPending
            : myWork.notRequiredPending.slice(0, NOT_REQUIRED_PREVIEW)
          ).map((row) => (
            <NotRequiredCard key={row.taskId} row={row} onDone={refreshWork} />
          ))}
        </Stack>
      )}

      {truncated && (
        <Text size="sm" c="warning">
          {t('webWork.tasks.showingOf', { n: tasks?.length ?? 0, total: segmentTotal ?? 0 })}
        </Text>
      )}

      {dense ? (
        <Stack gap="sm">
          {tab === 'fms' && show('step') && (
            <ChainPipeline
              chains={facetsData?.chains ?? []}
              chainId={chainId}
              stepId={pipelineStepId}
              allLate={segment === 'overdue'}
              onChain={(id) => {
                setChainId(id);
                setPipelineStepId(null);
              }}
              onStep={setPipelineStepId}
            />
          )}
          <Group gap="xs" align="center" wrap="wrap">
            <TextInput
              aria-label={t('webWork.tasks.searchItem')}
              placeholder={t('webWork.tasks.searchItem')}
              size="xs"
              w={{ base: '100%', sm: 220 }}
              leftSection={<IconSearch size={14} />}
              value={itemSearch}
              onChange={(e) => setItemSearch(e.currentTarget.value)}
            />
            <Select
              aria-label={t('webWork.tasks.groupBy')}
              size="xs"
              w={190}
              allowDeselect={false}
              value={groupBy}
              onChange={(v) => {
                const next = { ...groupByPick, [groupByKey]: (v as WorkGroupBy) || 'step' };
                setGroupByPick(next);
                saveWorkView(next, workSort);
              }}
              data={groupByOptions.map((g) => ({
                value: g,
                label: `${t('webWork.tasks.groupBy')}: ${groupByLabel(t, g)}`,
              }))}
            />
            {show('sort') && (
              <Select
                aria-label={t('webWork.tasks.sortTasks')}
                size="xs"
                w={210}
                allowDeselect={false}
                value={workSort}
                onChange={(v) => {
                  const next = (v as WorkSort) || 'smart';
                  setWorkSortState(next);
                  saveWorkView(groupByPick, next);
                }}
                data={WORK_SORTS.map((value) => ({ value, label: workSortLabel(t, value) }))}
              />
            )}
          </Group>
          {nobodyCount > 0 && !assigneeFilter.includes('nobody') && (
            <Card withBorder radius="md" px="sm" py={6} style={{ borderColor: 'var(--mantine-color-warning-5)' }}>
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Text size="sm" fw={600}>
                  {t('webWork.tasks.nobodyBanner', { n: nobodyCount })}
                </Text>
                <Button
                  size="compact-xs"
                  variant="light"
                  color="warning"
                  onClick={() => {
                    setAssigneeFilter(['nobody']);
                    setOnlyMine(false);
                  }}
                >
                  {t('webWork.tasks.showThem')}
                </Button>
              </Group>
            </Card>
          )}
          {canBulkGive && workPicked.length > 0 && (
            <Card withBorder radius="md" px="sm" py={6} style={{ position: 'sticky', top: 8, zIndex: 5 }}>
              <Group gap="xs" wrap="wrap" align="center">
                <Text size="sm" fw={700}>
                  {t('webWork.tasks.nSelected', { n: workPicked.length })}
                </Text>
                <Select
                  aria-label={t('webWork.tasks.giveTo')}
                  placeholder={t('webWork.tasks.giveTo')}
                  size="xs"
                  w={200}
                  searchable
                  data={agentOptions}
                  value={giveTo}
                  onChange={setGiveTo}
                />
                <Button size="xs" disabled={!giveTo} onClick={askGive}>
                  {t('webWork.tasks.giveN', { n: workPicked.length })}
                </Button>
                <Button size="xs" variant="subtle" onClick={() => setWorkPicked([])}>
                  {t('webWork.tasks.clearSelection')}
                </Button>
              </Group>
            </Card>
          )}
          <WorkGroupList<EscalationTask>
            selection={
              canBulkGive
                ? {
                    ids: new Set(workPicked),
                    toggle: (ids, on) =>
                      setWorkPicked((prev) => {
                        const next = new Set(prev);
                        for (const id of ids) {
                          if (on) next.add(id);
                          else next.delete(id);
                        }
                        return [...next];
                      }),
                  }
                : undefined
            }
            groups={facetsData ? (facetsData.groups ?? []) : undefined}
            groupBy={groupBy}
            params={{ ...filterParams, segment, category: listCategory }}
            sort={workSort}
            allLate={segment === 'overdue'}
            renderStatus={(task) => taskStatusChip(t, locale, task)}
            onOpen={(task) =>
              // As a member: their work drawer, so a form filled there is done for them.
              workCardById.has(task.id) || asUserId
                ? setWorkDrawer({ id: task.id, action: null })
                : openTask(task.id)
            }
          />
        </Stack>
      ) : isLoading ? (
        <Loader size="sm" />
      ) : !visibleTasks.length ? (
        <Card withBorder padding="lg" radius="md">
          <Text c="dimmed" size="sm">
            {segment === 'today'
              ? t('webWork.tasks.nothingToday')
              : segment === 'overdue'
                ? t('webWork.tasks.nothingOverdue')
                : segment === 'upcoming'
                  ? te('tasks.nothingUpcoming')
                  : t('webWork.tasks.nothingDoneToday')}
          </Text>
        </Card>
      ) : (
        <Stack gap="sm">
          {visibleTasks.map((task) => {
            // My own Task Engine work: its work card (Done — fill the form, Not
            // required, Help Slip, the slip's answer).
            const workCard = myWork ? workCardById.get(task.id) : undefined;
            if (workCard && myWork) {
              return (
                <WorkCard
                  key={task.id}
                  card={workCard}
                  endOfDay={myWork.endOfDay}
                  cameraOnly={myWork.cameraOnly}
                  onOpen={() => setWorkDrawer({ id: workCard.id, action: null })}
                  onSkip={() => setWorkDrawer({ id: workCard.id, action: 'skip' })}
                  onHelp={() => setHelpFor({ id: workCard.id, title: workCard.title })}
                  onChanged={refreshWork}
                  showChain={manyChains}
                  show={(part) => cardParts?.[cardKind({ taskType: workCard.kind })]?.includes(part) ?? true}
                  groupLabel={(workCard.groupIds ?? [])
                    .map((id) => groupNameById.get(id))
                    .filter(Boolean)
                    .join(', ')}
                />
              );
            }
            // A help slip someone raised for me: answer it right here.
            const slip = slipById.get(task.id);
            if (slip) {
              return (
                <HelpSlipCard
                  key={task.id}
                  slip={slip}
                  onResolve={() => setResolving(slip)}
                  onAnswered={refreshWork}
                />
              );
            }
            const isSourcing = task.taskType === 'sourcing_request';
            const isEngine = ENGINE_TASK_TYPES.includes(task.taskType || '');
            // Old Operations Flow tasks (retired); Task Engine work is not "ops" here.
            const isOps =
              !isEngine &&
              (task.category === 'operations' ||
                task.source === 'operations' ||
                Boolean(task.opsRecordId));
            const isMcp =
              task.isMcp ?? ((task.category || '').toLowerCase() === 'mcp' || task.typeLabel === 'MCP');
            const isOpenTask = task.status !== 'done' && task.boardSegment !== 'done_today';
            const isLeadTask = Boolean(task.leadId) && !isSourcing && !isOps && !isEngine;
            const chip = taskStatusChip(t, locale, task);
            const leadName = (task.leadName || '').trim();
            const titleHasName =
              Boolean(leadName) && task.title.toLowerCase().includes(leadName.toLowerCase());
            const leadLine = [titleHasName ? null : leadName || null, task.customerPhone || null]
              .filter(Boolean)
              .join(' · ');
            const heading = isOps
              ? task.opsExternalId || task.title
              : isSourcing
                ? task.sourcingEnquiry?.requestedName || task.title
                : task.title || leadName || task.customerPhone || te('myWork.task');
            // Card parts the owner lets this member see (Team → member → Tasks card).
            const kind = cardKind(task);
            const on = (part: string) => cardParts?.[kind]?.includes(part) ?? true;
            const canManage = isOwner && isOpenTask && !isEngine;
            const hasMenu = (canManage && !isSourcing) || (isLeadTask && Boolean(userProfile?.id));

            return (
              <Card key={task.id} withBorder padding="md" radius="md">
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                  <Group align="flex-start" gap="sm" style={{ flex: 1, minWidth: 0 }} wrap="nowrap">
                    {tool('bulk') && isOwner && isLeadTask && (
                      <Checkbox
                        mt={4}
                        aria-label={t('webWork.tasks.selectTask')}
                        checked={selectedIds.includes(task.id)}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setSelectedIds((prev) =>
                            on ? [...prev, task.id] : prev.filter((id) => id !== task.id),
                          );
                        }}
                      />
                    )}
                    <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                      <Group gap="xs" wrap="wrap">
                        <Text fw={700} style={{ wordBreak: 'break-word' }}>
                          {heading}
                        </Text>
                        {isMcp && (
                          <Badge size="xs" variant="filled" color="primary">
                            MCP
                          </Badge>
                        )}
                        {on('priority') && (
                          <Badge size="xs" variant="light" color={PRIORITY_COLORS[task.priority] || 'neutral'}>
                            {PRIORITIES.includes(task.priority as (typeof PRIORITIES)[number])
                              ? t(`webWork.tasks.priority.${task.priority as (typeof PRIORITIES)[number]}`)
                              : task.priority}
                          </Badge>
                        )}
                        {task.typeLabel && !isMcp && (
                          <Badge
                            size="xs"
                            variant="light"
                            color={isSourcing ? 'warning' : isOps ? 'info' : 'neutral'}
                          >
                            {task.typeLabel}
                          </Badge>
                        )}
                        {task.leadSourceLabel && on('source') && (
                          <Badge size="xs" variant="outline" color="info">
                            {task.leadSourceLabel}
                          </Badge>
                        )}
                        {isLeadTask && task.channelName && on('channel') && (
                          <Badge size="xs" variant="light" color="neutral" tt="none">
                            {t('webWork.tasks.onChannelNo', { name: task.channelName })}
                          </Badge>
                        )}
                        {!isLeadTask &&
                          task.category &&
                          task.category.toLowerCase() !== 'mcp' &&
                          !isOps &&
                          (kind !== 'delegation' || on('category')) && (
                          <Badge size="xs" variant="outline" color="neutral">
                            {task.category}
                          </Badge>
                        )}
                      </Group>

                      {isLeadTask && leadLine && on('phone') && (
                        <Text size="sm" c="dimmed">
                          {leadLine}
                        </Text>
                      )}
                      {isLeadTask && <TaskLeadChips task={task} on={on} />}
                      {!isAgentOnly && on('assignee') && (
                        <Text size="xs" c={task.assigneeName ? 'dimmed' : 'warning'}>
                          {task.assigneeName
                            ? t('webWork.tasks.assignedTo', { name: task.assigneeName })
                            : t('webWork.tasks.unassigned')}
                        </Text>
                      )}

                      {isOps ? (
                        <>
                          <Text size="sm">{task.title}</Text>
                          {task.description && (
                            <Text size="xs" c="dimmed">
                              {task.description}
                            </Text>
                          )}
                        </>
                      ) : isSourcing ? (
                        task.sourcingEnquiry ? (
                          <SourcingEnquiryDetails
                            enquiry={task.sourcingEnquiry}
                            leadName={task.leadName}
                          />
                        ) : (
                          <Text size="sm" c="dimmed">
                            {task.description || task.title}
                          </Text>
                        )
                      ) : (
                        <>
                          {on('details') && (task.aiPauseReason || task.description) && (
                            <Text size="xs" c="dimmed" lineClamp={3}>
                              {task.aiPauseReason || task.description}
                            </Text>
                          )}
                          {task.blockedDraft && (
                            <Box mt={4} p="xs" style={{ border: '1px dashed var(--mantine-color-danger-4)', borderRadius: 6 }}>
                              <Text size="xs" c="danger" tt="uppercase" fw={700} mb={2}>
                                {t('webWork.tasks.blockedReply')}
                              </Text>
                              <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                                {(() => {
                                  try {
                                    return JSON.parse(task.blockedDraft)?.message ?? task.blockedDraft;
                                  } catch {
                                    return task.blockedDraft;
                                  }
                                })()}
                              </Text>
                            </Box>
                          )}
                          {isLeadTask && on('brief') && (
                            <TaskLeadDetails
                              items={task.leadSummary || []}
                              lastCustomerMessage={task.lastCustomerMessage}
                              lastCustomerMessageAt={task.lastCustomerMessageAt}
                              agentBrief={task.agentBrief}
                              isSilentTask={task.isSilentTask}
                              draftLead={
                                agentFlags.on && task.leadId
                                  ? {
                                      id: task.leadId,
                                      name: task.leadName || '',
                                      displayName: task.leadName || task.customerPhone || '',
                                      phone: task.customerPhone,
                                      conversationId: task.conversationId,
                                    }
                                  : null
                              }
                            />
                          )}
                        </>
                      )}

                      {task.remarks && on('remarks') && (
                        <Text size="xs" c="dimmed">
                          {t('webWork.tasks.remarksLine', { text: task.remarks })}
                        </Text>
                      )}
                      {task.completionLabel && on('doneNote') && (
                        <Text size="xs" c="success" fw={600}>
                          ✓ {task.completionLabel}
                        </Text>
                      )}
                      {task.doneForByName && on('doneNote') && (
                        <Text size="xs" c="dimmed">
                          {t('webWork.tasks.doneForBy', { name: task.doneForByName })}
                        </Text>
                      )}
                      {task.completionRemark && on('doneNote') && (
                        <Text size="xs" c="dimmed">
                          {t('webWork.tasks.remark')} · {task.completionRemark}
                        </Text>
                      )}

                      <Group gap="xs" mt={4}>
                        {!isSourcing && task.lastAgentNotifyAt && (
                          <Tooltip label={t('webWork.tasks.lastNotifyTooltip')}>
                            <Badge size="xs" variant="light" color="primary">
                              {t('webWork.tasks.agentNotified')} · {formatNotifyChipTime(task.lastAgentNotifyAt)}
                            </Badge>
                          </Tooltip>
                        )}
                        {task.dueAt && task.boardSegment !== 'today' && (
                          <Text size="xs" c="dimmed">
                            {t('webWork.tasks.dueAt', { time: new Date(task.dueAt).toLocaleString(locale) })}
                          </Text>
                        )}
                        {task.completedAt && (
                          <Text size="xs" c="dimmed">
                            {t('webWork.tasks.startedDone', {
                              start: formatStamp(task.createdAt, locale),
                              end: formatStamp(task.completedAt, locale),
                            })}
                          </Text>
                        )}
                      </Group>

                      {isLeadTask && isOpenTask && on('closesHint') && (
                        <Text size="xs" c="dimmed" fs="italic">
                          {task.source === 'owner_created'
                            ? t('webWork.tasks.closesOnReplyOrCall')
                            : t('webWork.tasks.closesOnReply')}
                        </Text>
                      )}
                      {isOps && (
                        <Text size="xs" c="dimmed" mt={4}>
                          {t('webWork.tasks.oldOpsFlow')}
                        </Text>
                      )}

                      <Group gap="xs" mt={6}>
                        {isSourcing && task.sourcingEnquiry && (
                          <Button
                            size="xs"
                            color="primary"
                            leftSection={<IconClipboardList size={14} />}
                            onClick={() => openQuote(task)}
                          >
                            {task.sourcingEnquiry.status === 'sourced'
                              ? t('webWork.tasks.updateQuote')
                              : t('webWork.tasks.submitQuote')}
                          </Button>
                        )}
                        {isLeadTask && (
                          <Button
                            size="xs"
                            color="primary"
                            leftSection={<IconMessage size={14} />}
                            onClick={() =>
                              router.push(
                                task.conversationId
                                  ? `/dashboard/inbox?conversationId=${task.conversationId}`
                                  : `/dashboard/leads/${task.leadId}`,
                              )
                            }
                          >
                            {t('webWork.tasks.openChat')}
                          </Button>
                        )}
                        {isLeadTask && task.customerPhone && (
                          <Button
                            size="xs"
                            variant="light"
                            {...telProps({
                              phone: task.customerPhone,
                              leadId: task.leadId,
                              name: task.leadName,
                              conversationId: task.conversationId,
                              source: 'task_card',
                              surface: 'task',
                            })}
                            leftSection={<IconPhone size={14} />}
                          >
                            {t('app.call')}
                          </Button>
                        )}
                        {agentFlags.on && isLeadTask && task.leadId && (
                          <Tooltip label={t('webCompanion.task.askAi')} withArrow>
                            <ActionIcon
                              variant="subtle"
                              color="primary"
                              size="md"
                              aria-label={t('webCompanion.task.askAi')}
                              onClick={() =>
                                openAgentPanel({
                                  leadId: task.leadId as string,
                                  taskId: task.id,
                                  conversationId: task.conversationId,
                                  surface: 'task',
                                  intent: 'next_step',
                                  leadName: task.leadName,
                                })
                              }
                            >
                              <IconSparkles size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        {isEngine && (
                          <Button
                            size="xs"
                            color="primary"
                            leftSection={<IconExternalLink size={14} />}
                            onClick={() => openTask(task.id)}
                          >
                            {t('app.open')}
                          </Button>
                        )}
                        {task.proformaId && isOpenTask && (
                          <Button
                            size="xs"
                            color="primary"
                            leftSection={<IconFileInvoice size={14} />}
                            onClick={() => setOpenProformaId(task.proformaId!)}
                          >
                            {t('webDocs.taskOpenPi')}
                          </Button>
                        )}
                        {!isSourcing && !isEngine && isOpenTask && !task.proformaId && (
                          <Button
                            size="xs"
                            variant={isLeadTask ? 'subtle' : 'filled'}
                            color="success"
                            leftSection={<IconCheck size={14} />}
                            onClick={() => openComplete(task, false)}
                          >
                            {t('webWork.tasks.markDone')}
                          </Button>
                        )}
                      </Group>
                    </Stack>
                  </Group>

                  <Stack gap={6} align="flex-end">
                    <Tooltip label={t('webWork.tasks.timeTaken')} disabled={!task.completedAt}>
                      <Badge size="md" variant="light" color={chip.color}>
                        {chip.label}
                      </Badge>
                    </Tooltip>
                    {hasMenu && (
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="neutral" aria-label={t('webWork.tasks.moreActions')}>
                            <IconDots size={16} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {isLeadTask && userProfile?.id && (
                            <Menu.Item
                              leftSection={<IconExternalLink size={14} />}
                              onClick={() =>
                                window.open(
                                  `/f/${task.leadId}?agentId=${userProfile.id}`,
                                  '_blank',
                                  'noopener,noreferrer',
                                )
                              }
                            >
                              {t('webWork.shell.actionCard')}
                            </Menu.Item>
                          )}
                          {canManage && !isSourcing && (
                            <Menu.Item
                              leftSection={<IconPencil size={14} />}
                              onClick={() => openEdit(task)}
                            >
                              {t('app.edit')}
                            </Menu.Item>
                          )}
                          {canManage && !isSourcing && (
                            <Menu.Item
                              color="warning"
                              leftSection={<IconBolt size={14} />}
                              onClick={() => openComplete(task, true)}
                            >
                              {t('webWork.tasks.forceComplete')}
                            </Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Stack>
                </Group>
              </Card>
            );
          })}
        </Stack>
      )}

      <Modal
        opened={!!completeTask}
        onClose={() => {
          setCompleteTask(null);
          setCompleteRemark('');
          setCompleteForce(false);
        }}
        title={`${completeForce ? t('webWork.tasks.forceComplete') : t('webWork.tasks.complete')} — ${completeTask?.leadName || completeTask?.title || te('myWork.task')}`}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {completeForce
              ? t('webWork.tasks.forceCompleteHint')
              : t('webWork.tasks.completeHint')}
          </Text>
          <Textarea
            label={t('webWork.tasks.remarkOptional')}
            placeholder={t('webWork.tasks.whatDidYouDo')}
            value={completeRemark}
            onChange={(e) => setCompleteRemark(e.currentTarget.value)}
            minRows={2}
          />
          <Group justify="flex-end">
            <Button
              variant="light"
              onClick={() => {
                setCompleteTask(null);
                setCompleteRemark('');
                setCompleteForce(false);
              }}
            >
              {t('app.cancel')}
            </Button>
            <Button
              color={completeForce ? 'warning' : 'success'}
              loading={completeMutation.isPending}
              onClick={() => completeMutation.mutate()}
            >
              {completeForce ? t('webWork.tasks.forceComplete') : t('webWork.tasks.complete')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={!!editTask} onClose={() => setEditTask(null)} title={t('webWork.tasks.editTask')} centered>
        <Stack gap="sm">
          <TextInput
            label={t('webWork.tasks.title')}
            value={editTitle}
            onChange={(e) => setEditTitle(e.currentTarget.value)}
            required
          />
          <Textarea
            label={t('app.notes')}
            value={editDesc}
            onChange={(e) => setEditDesc(e.currentTarget.value)}
            minRows={2}
          />
          <DateTimePicker
            label={t('webWork.tasks.deadline')}
            value={editDueAt}
            onChange={(v) => setEditDueAt(v ? new Date(v) : null)}
          />
          <Select
            label={t('webWork.tasks.priorityLabel')}
            allowDeselect={false}
            data={[
              { value: 'low', label: t('webWork.tasks.priority.low') },
              { value: 'medium', label: t('webWork.tasks.priority.medium') },
              { value: 'high', label: t('webWork.tasks.priority.high') },
              { value: 'urgent', label: t('webWork.tasks.priority.urgent') },
            ]}
            value={editPriority}
            onChange={setEditPriority}
          />
          <Select
            label={t('webWork.tasks.assignee')}
            data={agentOptions}
            value={editAssignee}
            onChange={setEditAssignee}
            searchable
          />
          {editTask && !editTask.leadId && !editTask.isMcp && taskCategories.length > 0 && (
            <Select
              label={t('webWork.tasks.category')}
              clearable
              data={taskCategories}
              value={editCategory}
              onChange={setEditCategory}
            />
          )}
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setEditTask(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={editMutation.isPending}
              disabled={!editTitle.trim()}
              onClick={() => editMutation.mutate()}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!quoteTask}
        onClose={() => setQuoteTask(null)}
        title={`${t('webWork.tasks.marketQuote')} — ${quoteTask?.sourcingEnquiry?.requestedName || quoteTask?.title || ''}`}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('webWork.shell.lead')}: {quoteTask?.leadName || '—'}
            {quoteTask?.sourcingEnquiry?.quantity
              ? ` · ${quoteTask.sourcingEnquiry.quantity}${
                  quoteTask.sourcingEnquiry.unit
                    ? ` ${quoteTask.sourcingEnquiry.unit}`
                    : ''
                }`
              : ''}
            {quoteTask?.sourcingEnquiry?.timeline
              ? ` · ${t('webWork.tasks.timeline')} ${quoteTask.sourcingEnquiry.timeline}`
              : ''}
          </Text>
          <NumberInput label={t('webWork.tasks.price')} value={quotePrice} onChange={setQuotePrice} min={0} />
          <TextInput
            label={t('webWork.tasks.vendor')}
            value={quoteVendor}
            onChange={(e) => setQuoteVendor(e.currentTarget.value)}
          />
          <TextInput
            label={t('webWork.tasks.leadTime')}
            placeholder={t('webWork.tasks.leadTimePlaceholder')}
            value={quoteLeadTime}
            onChange={(e) => setQuoteLeadTime(e.currentTarget.value)}
          />
          <Textarea
            label={t('app.notes')}
            value={quoteNotes}
            onChange={(e) => setQuoteNotes(e.currentTarget.value)}
            minRows={2}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setQuoteTask(null)}>
              {t('app.cancel')}
            </Button>
            <Button loading={quoteMutation.isPending} onClick={() => quoteMutation.mutate()}>
              {t('webWork.tasks.submitToTeleAgent')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('webWork.tasks.assignTask')}
        centered
      >
        <Stack gap="sm">
          <TextInput
            label={t('webWork.tasks.title')}
            value={createTitle}
            onChange={(e) => setCreateTitle(e.currentTarget.value)}
            required
          />
          <Textarea
            label={t('app.notes')}
            value={createDesc}
            onChange={(e) => setCreateDesc(e.currentTarget.value)}
            minRows={2}
          />
          <Select
            label={t('webWork.tasks.assignee')}
            data={agentOptions}
            value={createAssignee}
            onChange={setCreateAssignee}
            searchable
            required
          />
          <Select
            label={t('webWork.tasks.priorityLabel')}
            data={[
              { value: 'low', label: t('webWork.tasks.priority.low') },
              { value: 'medium', label: t('webWork.tasks.priority.medium') },
              { value: 'high', label: t('webWork.tasks.priority.high') },
              { value: 'urgent', label: t('webWork.tasks.priority.urgent') },
            ]}
            value={createPriority}
            onChange={setCreatePriority}
          />
          {taskCategories.length > 0 && (
            <Select
              label={t('webWork.tasks.category')}
              placeholder={t('webWork.tasks.noCategory')}
              clearable
              data={taskCategories}
              value={createCategory}
              onChange={setCreateCategory}
            />
          )}
          <Select
            label={t('webWork.tasks.recurrence')}
            data={[
              { value: 'once', label: t('webWork.tasks.once') },
              { value: 'weekly', label: t('webWork.tasks.weekly') },
              { value: 'monthly', label: t('webWork.tasks.monthly') },
            ]}
            value={createRecurrence}
            onChange={setCreateRecurrence}
          />
          <DateTimePicker
            label={t('webWork.tasks.deadline')}
            value={createDueAt}
            onChange={(v) => setCreateDueAt(v ? new Date(v) : null)}
          />
          <Button
            loading={creating}
            disabled={!createTitle.trim() || !createAssignee || !createDueAt}
            onClick={async () => {
              if (!createAssignee || !createDueAt) return;
              setCreating(true);
              try {
                const recurrenceRule =
                  createRecurrence && createRecurrence !== 'once'
                    ? { frequency: createRecurrence, interval: 1 }
                    : undefined;
                await api.post('/tasks', {
                  title: createTitle.trim(),
                  description: createDesc.trim() || undefined,
                  assignedToId: createAssignee,
                  dueAt: createDueAt.toISOString(),
                  priority: createPriority || 'medium',
                  category: createCategory || undefined,
                  recurrenceRule,
                });
                notifications.show({ color: 'primary', message: t('webWork.tasks.taskAssigned') });
                setCreateOpen(false);
                setCreateTitle('');
                setCreateDesc('');
                setCreateAssignee(null);
                setCreateCategory(null);
                invalidateTasks();
              } catch (err: any) {
                notifications.show({
                  color: 'danger',
                  message: err?.message || t('webWork.tasks.createFailed'),
                });
              } finally {
                setCreating(false);
              }
            }}
          >
            {t('webWork.tasks.create')}
          </Button>
        </Stack>
      </Modal>
      <Modal opened={!!bulkAsk} onClose={() => (bulkBusy ? undefined : setBulkAsk(null))} title={bulkAsk?.title} centered>
        <Stack>
          <Text size="sm">{bulkAsk?.body}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={bulkBusy} onClick={() => setBulkAsk(null)}>
              {t('app.cancel')}
            </Button>
            <Button loading={bulkBusy} onClick={() => void runBulk()}>
              {t('app.ok')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {engineDrawers}
      {openProformaId && (
        <ProformaEditor
          opened
          proformaId={openProformaId}
          onClose={() => {
            setOpenProformaId(null);
            invalidateTasks();
          }}
        />
      )}
      <TaskDrawer
        taskId={workDrawer?.id ?? null}
        opened={!!workDrawer}
        initialAction={workDrawer?.action ?? null}
        card={workDrawer ? workCardById.get(workDrawer.id) ?? null : null}
        onBehalfOf={asUserId && viewed?.canAct ? asUserId : null}
        onChanged={refreshWork}
        onClose={() => {
          setWorkDrawer(null);
          refreshWork();
        }}
      />
      <HelpSlipForm
        task={helpFor}
        fromWhatsapp={helpFor?.fromWhatsapp}
        opened={!!helpFor}
        onClose={() => setHelpFor(null)}
        onDone={() => {
          setHelpFor(null);
          refreshWork();
        }}
      />
      <ResolveHelpSlipModal
        slip={resolving}
        onClose={() => setResolving(null)}
        onDone={() => {
          setResolving(null);
          refreshWork();
        }}
      />
      {/* ScoreView has its own heading. */}
      <Modal
        opened={scoreOpen}
        onClose={() => setScoreOpen(false)}
        size="lg"
        closeButtonProps={{ 'aria-label': te('common.close') }}
      >
        <ScoreView />
      </Modal>
      <Modal
        opened={missingOpen}
        onClose={() => setMissingOpen(false)}
        size="lg"
        closeButtonProps={{ 'aria-label': te('common.close') }}
      >
        <MissingInfoMine />
      </Modal>
    </Stack>
  );
}
