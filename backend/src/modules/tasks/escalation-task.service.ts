import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { LEAD_CONTEXT_CHANGED } from '../ai/constants/lead-context-events.js';
import { taskCompletionLabel } from './utils/task-completion-label.util.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
  asc,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskLoadService } from '../organizations/task-load.service.js';
import { EscalationRoutingService } from '../organizations/escalation-routing.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import {
  ASSISTANT_CUSTOMER_WROTE_EVENT,
  customerMessageKind,
  customerMessageText,
  type AssistantCustomerWroteEvent,
} from '../assistant/assistant-events.js';
import {
  PROMISE_TASK_SOURCE,
  TEAM_OUTBOUND_MESSAGE_EVENT,
  isPromiseDelivery,
  promiseTaskDescription,
  type TeamOutboundMessageEvent,
} from '../inbox/utils/promise-task.util.js';
import {
  checklistTemplates,
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
  workGroups,
} from '../../core/database/schema/task_engine.js';
import { groupPaths } from '../task-engine/utils/groups.util.js';
import { scopeFor } from '../task-engine/utils/group-scope.util.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import {
  leadActivities,
  leadEnquiries,
  leadFollowups,
  leads,
  leadStages,
  leadStates,
  leadConversationStates,
} from '../../core/database/schema/leads.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { users } from '../../core/database/schema/users.js';
import { readOnBehalf } from '../task-engine/utils/on-behalf.util.js';
import {
  NO_GROUP_KEY,
  lateBucketHours,
  parseGroupId,
  parseItemQuery,
  parseLateBucket,
  parsePage,
  parseWorkGroupBy,
  parseWorkSort,
  type WorkGroupBy,
} from './work-view.util.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import {
  resolveEscalationSla,
  type EscalationSlaSettings,
} from '../escalations/escalation-sla.util.js';
import { AGENT_NOTIFY_ACTIVITY_TYPES } from '../../shared/activity-labels.util.js';
import {
  assignedUserCondition,
  canAccessAssignedUser,
  isAgent,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import {
  buildLeadSummary,
  type LeadSummaryItem,
} from '../../shared/lead-summary.util.js';
import { shouldCreateHumanCollabTask } from '../ai/utils/phase3-collab-task.util.js';
import {
  isCustomerOptOutMessage,
  isOptOutPause,
} from '../ai/utils/customer-opt-out.util.js';
import {
  isAutoReplyMessage,
  notAutoReplySql,
} from '../ai/utils/auto-reply.util.js';
import { loadTeamPowers } from '../task-engine/utils/team-powers.util.js';
import { isAgentReplySoftPauseReason } from '../inbox/utils/soft-agent-reply-pause.util.js';
import { cleanStopLabels } from '../inbox/ai-stop-labels/ai-stop-labels.service.js';
import {
  ACK_WITHOUT_QUESTION,
  applyImageVerdict,
  decidePausedReplyTask,
  AWAITING_MEDIA,
  GREETING_IMAGE_META_KEY,
  greetingBurstItem,
  IMAGE_CHECK_META_KEY,
  IMAGE_NOTE_META_KEY,
  INBOUND_MEDIA_SETTLED_EVENT,
  MEDIA_DEFER_INDEX_KEY,
  MEDIA_DEFER_KEY,
  MEDIA_DEFER_MAX_WAIT_MS,
  MEDIA_DEFER_TTL_SECONDS,
  buildInboundImagePrompt,
  isPlainAcknowledgement,
  hasQuickReplyButton,
  type LastOutboundForAck,
  mediaInfoFromMetadata,
  resolveAckTaskOnlyAfterQuestion,
  resolveIgnoreWords,
  type InboundImageKind,
  type InboundMediaInfo,
  type PausedReplyDecision,
} from './utils/paused-reply-gate.util.js';
import { whatsappTemplates } from '../../core/database/schema/whatsapp_templates.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { customerTypeReplyTaskForLead } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import { isStopLabelPauseReason, isVendorGuardBypassSource, isVendorOrStopLabelled } from '../vendors/vendor-guard.js';
import { vendorOutreachCampaigns } from '../../core/database/schema/vendors.js';
import { VENDOR_OUTREACH_TASK_TYPE } from '../vendors/vendor-suite.types.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { readFile } from 'node:fs/promises';
import { TaskAgentBriefService } from './task-agent-brief.service.js';
import { writeSyncedAssignees } from '../../shared/utils/assignee-sync.util.js';
import {
  pickAgentWithCapacity,
  type PoolAgentLoad,
} from './utils/silent-pool-routing.util.js';
import {
  classifySegment,
  delayHours,
  isAgentTaskBucket,
  isAiEscalationBucket,
  isHumanEscalationBucket,
  isMcpTaskBucket,
  isMcpTaskCategory,
  isOfficeTaskBucket,
  MCP_TASK_CATEGORY,
  nextDueAt,
  parseRecurrenceRule,
  taskTypeLabel,
  type TaskRecurrenceRule,
  type TaskSegment,
} from './task-recurrence.util.js';
import { sanitizeMcpTaskText } from '../mcp/mcp-task-text.util.js';
import {
  isPlatformSenderId,
  resolveDisplayPhone,
} from '../leads/utils/phone.util.js';
import { leadOriginMessagesSubquery } from '../leads/utils/lead-origin-filter.util.js';
import { resolveQualification } from '../leads/utils/lead-qualification.util.js';
import { LEAD_SOURCE_LABELS, isLeadSource } from '../leads/utils/lead-source.util.js';
import { usableCustomerName } from '../evolution/utils/whatsapp-template.util.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import {
  collectRelatedConversationIds,
  sqlDigitsLast10Equals,
  taskMatchLast10,
} from './utils/related-open-task-scope.util.js';
import {
  MISSING_FILTER_VALUE,
  phoneCallingCodeSql,
} from '../leads/utils/phone-country.util.js';
import { parseCsvQueryParam } from '../leads/utils/csv-query.util.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { resolveInstanceOwner } from '../../shared/utils/instance-ai-mode.util.js';
import { completionProof } from './utils/task-proof.util.js';
import { TeError } from '../task-engine/i18n/translate.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import {
  effectiveLeadSourceSql,
  isNonChannelLeadSource,
} from '../leads/utils/lead-source.util.js';
import {
  BOARD_TABS,
  type BoardKind,
  type BoardSegment,
  type BoardTab,
  classifyBoardSegment,
  isCategoryTab,
  isBoardSegment,
  leadSourceLabel,
  orgDayBounds,
  parseBoardKind,
  parseBoardTab,
} from './utils/task-board.util.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';
import { textOf } from '../../shared/utils/text-of.util.js';

const OPEN_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
/** Summary is refetched by every open dashboard on each task:updated; short SWR collapses the burst. */
const SUMMARY_SWR = { freshSeconds: 10, maxAgeSeconds: 5 * 60 };
const SUMMARY_CACHE_PREFIX = 'task_summary:v1:';
const ESCALATION_TASK_TYPE = 'escalation_follow_up';
const WORKPLACE_TASK_TYPE = 'human_owned_follow_up';
const OWNER_CREATED_SOURCE = 'owner_created';
/**
 * Serializes "open task for this chat?" + insert per conversation. A photo burst or
 * DoubleTick webhook fan-out runs several handlers at once; without the lock each saw
 * "no open task" and inserted its own (5-8 urgent tasks on one chat in 30 min).
 */
export const OPEN_TASK_CREATE_LOCK_NS = 814229; // arbitrary namespace int4 (814227/814228 are lead/conversation locks)
const OPERATIONS_SOURCE = 'operations';
/** Placeholder until the brief is written; then the brief's next step replaces it (R1). */
const SCHEDULED_NFD_GENERIC_DESCRIPTION =
  'Next follow-up date reached — complete from Tasks, Inbox reply, or an internal note.';
const OFFICE_WORK_TASK_TYPES = ['checklist', 'delegation', 'material'] as const;
const DELEGATION_TASK_TYPE = 'delegation';
const AI_SCHEDULED_TASK_TYPE = 'ai_scheduled';
const AI_SCHEDULED_SOURCE = 'ai_scheduled_task';

export type TaskCompletedReason =
  | 'agent_replied'
  | 'agent_called'
  | 'agent_updated'
  | 'agent_note'
  | 'personal_ack'
  | 'ai_resumed'
  | 'guide_and_resume'
  | 'lead_lost'
  | 'lead_won'
  | 'lead_reassigned'
  | 'stale_follow_up_created'
  | 'superseded_by_new_deal'
  | 'manual'
  | 'force_complete'
  | 'agent_completed'
  | 'auto_followup_exhausted'
  | 'lead_qualified_for_handoff'
  | 'high_value_deal_detected'
  | 'reply_flagged_by_validate'
  | 'customer_replied';

/** Task sources of silent-lead tasks (§10bf) — keep in sync with followups/utils/silent-lead.util.ts. */
const SILENT_TASK_SOURCES = ['silent_lead', 'silent_first_contact'] as const;

type TaskSummaryFilters = {
  assignedToId?: string;
  priority?: string;
  escalationCategory?: string;
  leadSegmentId?: string;
  originInstanceId?: string;
  whatsappInstanceId?: string;
  channel?: string;
  phoneCountryCode?: string;
  /** leads.source values, CSV. */
  leadSource?: string;
  /** Any Leads-page filter as JSON (see LEAD_FILTER_KEYS). */
  leadFilter?: string;
  /** Tasks page area: sales | operations | office. */
  area?: string;
  /** Kinds this member's Tasks page has (member settings); unset = all. */
  kinds?: string[];
  /** FMS work group (with its sub-groups) / step name — FMS and Checklist tabs. */
  workGroupId?: string;
  step?: string;
  /** Work view (Task Engine tabs): one chain, one exact step, item search text, how late. */
  chainId?: string;
  stepId?: string;
  itemQuery?: string;
  late?: string;
  /** Vendor outreach campaign id: only that campaign's vendor_outreach tasks (Sales tab). */
  campaignId?: string;
};

/** One group (or chain / step) of the work view with its counts. */
export type WorkGroupCount = {
  key: string;
  label: string;
  /** Second line: the chain of a step group. */
  sublabel?: string | null;
  total: number;
  /** Open and past its due time. */
  late: number;
  /** No person and nobody it is shared with. */
  nobody: number;
};

type TaskSummary = {
  open: number;
  pending: number;
  overdue: number;
  doneOnTime: number;
  doneDelayed: number;
  mine: number;
  total: number;
  openPct: number;
  pendingPct: number;
  doneOnTimePct: number;
  doneDelayedPct: number;
  avgCompleteMinutes: number | null;
  byPriority: Record<string, number>;
  byBucket: {
    agent: { open: number; pending: number; mine: number };
    office: { open: number; pending: number; mine: number };
    mcp: { open: number; pending: number; mine: number };
  };
  byArea: Record<
    'sales' | 'operations' | 'office',
    { open: number; pending: number; mine: number }
  >;
};

/** Redis key whose value versions every cached task summary of an org. */
export function taskSummaryVersionKey(organizationId: string): string {
  return `${SUMMARY_CACHE_PREFIX}ver:${organizationId}`;
}

/** Extra lead facts shown on a task card. */
type TaskLeadCard = {
  leadType: string | null;
  tags: string[];
  quantity: string | null;
  timeline: string | null;
};

/** Lead type saved as a fact (lead_type / leadType) when no lead type segment is set. */
function resolveLeadTypeFact(stores: Array<Record<string, unknown> | null | undefined>) {
  for (const store of stores) {
    for (const key of ['lead_type', 'leadType', 'customer_type']) {
      const v = store?.[key];
      if (typeof v === 'string' && v.trim() && !/^(unknown|na|n\/a|none|__)/i.test(v.trim())) {
        return v.trim();
      }
    }
  }
  return null;
}

/** Leads-page filter keys a task list may filter its lead on (leadFilter JSON). */
const LEAD_FILTER_KEYS = [
  'stageId',
  'segmentId',
  'excludeSegmentId',
  'leadType',
  'tag',
  'intentId',
  'engagementStatusId',
  'nurtureDeliveryState',
  'productId',
  'customerSilentMinDays',
  'segmentClassificationStatus',
  'hasBudget',
  'metaAdId',
  'metaCampaignId',
  'metaMatched',
  'adIntent',
  'instanceId',
  'phoneCountryCode',
  'filters',
] as const;


/** List scope: role / reports-to scope plus team-role visibility of Operations work. */
type ListScope = Awaited<ReturnType<typeof resolveTeamDataScope>> & { opsUserIds?: string[] };

/** Vendor leads: a person's follow-up opens a task only when it fell due within this window. */
const VENDOR_NFD_RECENT_MS = 2 * 24 * 60 * 60 * 1000;

@Injectable()
export class EscalationTaskService
  implements OnApplicationBootstrap, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EscalationTaskService.name);
  /** org → leads on social (PSID) chats; refreshed at most once a minute. */
  private readonly socialLeadIds = new Map<
    string,
    { at: number; ids: string[] }
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly notificationsService: NotificationsService,
    private readonly escalationRouting: EscalationRoutingService,
    private readonly taskAgentBrief: TaskAgentBriefService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly moduleRef?: ModuleRef,
    /** Lead-context events (summary refresh); emitTaskUpdated is the realtime gateway, not this. */
    @Optional() private readonly events?: EventEmitter2,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
    /** Audit R8: daily task cap, overflow, fallback assignee. */
    @Optional() private readonly taskLoad?: TaskLoadService,
  ) {}

  /**
   * Any Leads-page filter (stage, lead type, tag, intent, engagement, delivery state, product,
   * customer silent, AI / lead-field filters…) as a JSON object → "task's lead matches" SQL.
   * Runs the Leads filter engine itself, so Tasks and Leads always agree.
   */
  private async leadFilterCondition(organizationId: string, raw?: string) {
    if (!raw || !raw.trim()) return undefined;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('leadFilter must be a JSON object of Leads filters');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const query: Record<string, string> = {};
    for (const key of LEAD_FILTER_KEYS) {
      const v = parsed[key];
      if (v == null || v === '' || v === 'all') continue;
      query[key] =
        key === 'filters' && typeof v === 'object'
          ? JSON.stringify(v)
          : Array.isArray(v)
            ? v.map(String).join(',')
            : textOf(v);
    }
    if (!Object.keys(query).length) return undefined;
    // Lazy: leads.service imports this file, so a top-level import would be circular.
    const { LeadsService } = await import('../leads/leads.service.js');
    const leadsService = this.moduleRef?.get(LeadsService, { strict: false });
    if (!leadsService) return undefined;
    const { conditions } = await leadsService.collectLeadListConditions(
      organizationId,
      query,
    );
    const matching = this.db
      .select({ id: leads.id })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(and(...conditions));
    return sql`${tasks.leadId} IN (${matching})`;
  }

  private get db() {
    return this.dbService.db;
  }

  /**
   * Owner rule: a vendor / supplier chat (vendor label, vendor tag or vendor customer type) and a
   * chat with an AI stop label never get a lead task. Every lead-task creator below calls this.
   * Logs the skip on the lead so the timeline says why no task was opened.
   */
  private async skipForVendorOrStopLabel(
    organizationId: string,
    leadId: string | null | undefined,
    conversationId: string | null | undefined,
    source: string,
    /** Human-set work (agent NFD, manual reassign): only vendors are skipped, not every stop label. */
    opts: { vendorOnly?: boolean } = {},
  ): Promise<boolean> {
    // Vendor outreach tasks are work ON vendors: the vendor guard never blocks them.
    if (isVendorGuardBypassSource(source)) return false;
    const guard = await isVendorOrStopLabelled(this.db, organizationId, { leadId, conversationId });
    if (!(opts.vendorOnly ? guard.vendor : guard.blocked)) return false;
    this.logger.log(
      `Task skipped (${source}) for lead ${leadId ?? '-'} / chat ${conversationId ?? '-'}: ${guard.reason}`,
    );
    // One timeline line per lead per day: a chatty vendor would otherwise add one on every message.
    if (leadId && !(await this.loggedRecently(organizationId, leadId, 'vendor_task_skipped', 24))) {
      await this.logTaskActivity(organizationId, leadId, {
        type: 'vendor_task_skipped',
        description: guard.vendor
          ? 'Vendor / supplier chat — no sales task opened'
          : 'Chat has an AI stop label — no task opened',
        metadata: { source, reason: guard.reason, conversationId: conversationId ?? null },
      }).catch(() => undefined);
    }
    return true;
  }

  /** The lead already has an open task the owner created (owner_created source). */
  private async hasOpenOwnerTaskForLead(organizationId: string, leadId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.source, OWNER_CREATED_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    return !!row;
  }

  /** A lead_followups row a person created (human_initiated) that fell due recently. */
  private async isRecentHumanFollowup(organizationId: string, followupId: string | null | undefined): Promise<boolean> {
    if (!followupId) return false;
    const [f] = await this.db
      .select({ type: leadFollowups.type, dueAt: leadFollowups.dueAt })
      .from(leadFollowups)
      .where(and(eq(leadFollowups.organizationId, organizationId), eq(leadFollowups.id, followupId)))
      .limit(1);
    if (!f || f.type !== 'human_initiated') return false;
    const due = f.dueAt ? new Date(f.dueAt).getTime() : NaN;
    return Number.isFinite(due) && due >= Date.now() - VENDOR_NFD_RECENT_MS;
  }

  /** SQL condition for task type buckets. Empty / all → no filter (show everything). */
  private taskBucketCondition(type?: string) {
    const t = (type || '').trim();
    if (!t || t.toLowerCase() === 'all') return undefined;

    if (isMcpTaskBucket(t)) {
      return and(
        eq(tasks.taskType, WORKPLACE_TASK_TYPE),
        eq(tasks.source, OWNER_CREATED_SOURCE),
        this.mcpCategorySql(),
      );
    }
    if (isOfficeTaskBucket(t)) {
      return or(
        and(
          eq(tasks.taskType, WORKPLACE_TASK_TYPE),
          or(
            eq(tasks.source, OWNER_CREATED_SOURCE),
            eq(tasks.source, OPERATIONS_SOURCE),
          ),
          this.notMcpCategorySql(),
        ),
        this.officeWorkTypeSql(),
      );
    }
    if (t === 'operations') {
      return eq(tasks.source, OPERATIONS_SOURCE);
    }
    if (isAgentTaskBucket(t)) {
      return or(
        eq(tasks.taskType, ESCALATION_TASK_TYPE),
        // PI approvals for owner / admin / manager (opened and closed from the PI).
        eq(tasks.taskType, 'proforma_approval'),
        and(
          eq(tasks.taskType, WORKPLACE_TASK_TYPE),
          or(
            isNull(tasks.source),
            and(
              sql`${tasks.source} <> ${OWNER_CREATED_SOURCE}`,
              sql`${tasks.source} <> ${OPERATIONS_SOURCE}`,
            ),
          ),
        ),
      );
    }
    if (isAiEscalationBucket(t)) {
      return eq(tasks.taskType, ESCALATION_TASK_TYPE);
    }
    if (isHumanEscalationBucket(t)) {
      return and(
        eq(tasks.taskType, WORKPLACE_TASK_TYPE),
        or(
          isNull(tasks.source),
          sql`${tasks.source} <> ${OWNER_CREATED_SOURCE}`,
        ),
      );
    }
    if (t === 'workplace' || t === WORKPLACE_TASK_TYPE) {
      return eq(tasks.taskType, WORKPLACE_TASK_TYPE);
    }
    if (t === 'sourcing' || t === 'sourcing_request') {
      return eq(tasks.taskType, 'sourcing_request');
    }
    return eq(tasks.taskType, t);
  }

  /** Task Engine "sabko dikhe": any of these users is among the task's candidates. */
  private candidateSql(userIds: string[]) {
    if (!userIds.length) return sql`false`;
    return sql`${tasks.candidateUserIds} ?| ARRAY[${sql.join(
      userIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::text[]`;
  }

  private mineCondition(userId: string) {
    return or(eq(tasks.assignedToId, userId), this.candidateSql([userId]));
  }

  /**
   * Who a list shows: the role / reports-to scope, plus the members whose
   * Operations work this person's team roles let them see (R2).
   */
  private async listScope(
    organizationId: string,
    scope: { userId: string; role: string },
  ): Promise<ListScope> {
    const teamScope = await resolveTeamDataScope(this.db, organizationId, scope);
    if (teamScope.unrestricted) return teamScope;
    const powers = await loadTeamPowers(this.db, organizationId, scope.userId);
    return { ...teamScope, opsUserIds: powers.seeIds };
  }

  /** How many other members each team-role switch reaches (Tasks page "Team" view). */
  async teamPowersSummary(organizationId: string, userId: string) {
    const p = await loadTeamPowers(this.db, organizationId, userId);
    const others = (ids: string[]) => ids.filter((id) => id !== userId).length;
    return {
      see: others(p.seeIds),
      reassign: others(p.reassignIds),
      decide: others(p.decideIds),
      fill: others(p.fillIds),
    };
  }

  /** Task Engine / owner-given work (never sales lead tasks), for team-role visibility. */
  private opsWorkSql() {
    return or(
      ...(['fms', 'checklist', 'delegation', 'help_slip'] as const).map((t) =>
        this.boardScopeCondition(t, 'all'),
      ),
      eq(tasks.taskType, 'material'),
    )!;
  }

  /** Team scope that also sees shared factory tasks whose candidates are in the team. */
  private teamCondition(teamScope: ListScope) {
    const base = assignedUserCondition(tasks.assignedToId, teamScope);
    if (!base) return undefined;
    const own = or(base, this.candidateSql(teamScope.assignedUserIds))!;
    const ops = teamScope.opsUserIds ?? [];
    if (!ops.length) return own;
    return or(
      own,
      and(
        this.opsWorkSql(),
        or(inArray(tasks.assignedToId, ops), this.candidateSql(ops)),
      ),
    );
  }

  private assigneeFilter(assignedToId: string) {
    return or(
      eq(tasks.assignedToId, assignedToId),
      this.candidateSql([assignedToId]),
    );
  }

  /**
   * Tasks page areas (mutually exclusive): factory (Task Engine + old ops),
   * office (owner-given work), sales (everything about leads).
   */
  private areaCondition(area?: string) {
    const a = (area || '').trim().toLowerCase();
    if (!a || a === 'all') return undefined;
    const office = or(
      and(
        eq(tasks.taskType, WORKPLACE_TASK_TYPE),
        eq(tasks.source, OWNER_CREATED_SOURCE),
        this.notMcpCategorySql(),
      ),
      this.officeWorkTypeSql(),
    )!;
    if (a === 'operations') return eq(tasks.source, OPERATIONS_SOURCE);
    if (a === 'office') return office;
    if (a === 'sales') {
      return and(
        or(isNull(tasks.source), sql`${tasks.source} <> ${OPERATIONS_SOURCE}`),
        sql`NOT (${office})`,
      );
    }
    return undefined;
  }

  private mcpTaskSql() {
    return and(
      eq(tasks.taskType, WORKPLACE_TASK_TYPE),
      eq(tasks.source, OWNER_CREATED_SOURCE),
      this.mcpCategorySql(),
    )!;
  }

  /**
   * Mobile board tabs: MCP tasks join the tab of their work — with a lead → Agent, without → Office.
   * `kind` narrows the tab (Agent: AI / human escalation / MCP; Office: MCP).
   */
  private boardScopeCondition(tab: BoardTab, kind: BoardKind, kinds?: string[]): SQL {
    const mcpWithLead = and(this.mcpTaskSql(), isNotNull(tasks.leadId))!;
    const mcpNoLead = and(this.mcpTaskSql(), isNull(tasks.leadId))!;
    // Every tab together (office is inside delegation); material has no tab of its own.
    // `kinds`: only the kinds on this member's Tasks page (material goes with FMS).
    if (tab === 'all') {
      const all = ['agent', 'delegation', 'fms', 'checklist', 'help_slip'] as const;
      const on = kinds ? all.filter((t) => kinds.includes(t)) : all;
      const parts = on.map((t) => this.boardScopeCondition(t, 'all'));
      if (!kinds || kinds.includes('fms')) parts.push(eq(tasks.taskType, 'material'));
      return parts.length ? or(...parts)! : sql`false`;
    }
    // A kind not on the member's page shows nothing.
    if (kinds && !kinds.includes(tab === 'office' ? 'delegation' : tab)) return sql`false`;
    // Task Engine work: one tab per kind (the engine closes these, not Mark done).
    if (tab === 'fms' || tab === 'checklist') {
      return eq(tasks.taskType, tab);
    }
    // Help slips to answer, plus my own work held on a help slip (its card says
    // whether the answer came).
    if (tab === 'help_slip') {
      return or(
        eq(tasks.taskType, 'help_slip'),
        and(eq(tasks.status, 'blocked'), sql`${tasks.metadata} ? 'block'`),
      )!;
    }
    if (tab === 'office' || tab === 'delegation') {
      // Owner-given work. `delegation` adds Kaam-do work; `office` stays as old apps know it.
      const office = and(
        eq(tasks.taskType, WORKPLACE_TASK_TYPE),
        eq(tasks.source, OWNER_CREATED_SOURCE),
        this.notMcpCategorySql(),
      )!;
      const given =
        tab === 'delegation' ? or(office, eq(tasks.taskType, DELEGATION_TASK_TYPE))! : office;
      if (kind === 'mcp') return mcpNoLead;
      if (kind === 'all') return or(given, mcpNoLead)!;
      return given;
    }
    if (kind === 'mcp') return mcpWithLead;
    if (kind === 'ai_escalation') return this.taskBucketCondition('ai_escalation')!;
    if (kind === 'human_escalation') {
      // Agent-tab human follow-ups only (no owner/operations work).
      return and(
        this.taskBucketCondition('agent'),
        eq(tasks.taskType, WORKPLACE_TASK_TYPE),
      )!;
    }
    return or(this.taskBucketCondition('agent'), mcpWithLead)!;
  }

  private boardSegmentCondition(
    segment: BoardSegment,
    bounds: { dayStart: Date; dayEnd: Date },
  ) {
    const open = inArray(tasks.status, [...OPEN_STATUSES]);
    if (segment === 'overdue') {
      return and(open, isNotNull(tasks.dueAt), lt(tasks.dueAt, bounds.dayStart))!;
    }
    if (segment === 'done_today') {
      return and(eq(tasks.status, 'done'), gte(tasks.completedAt, bounds.dayStart))!;
    }
    if (segment === 'upcoming') {
      return and(open, gte(tasks.dueAt, bounds.dayEnd))!;
    }
    return and(
      open,
      or(
        isNull(tasks.dueAt),
        and(gte(tasks.dueAt, bounds.dayStart), lt(tasks.dueAt, bounds.dayEnd)),
      ),
    )!;
  }

  /**
   * FMS work group (the group and its sub-groups: the chain's, checklist's or
   * delegation's groups) and step name. Server-side, so a manager's team list
   * keeps everyone's matching rows.
   */
  private async fmsWorkCondition(
    organizationId: string,
    workGroupId?: string,
    step?: string,
  ): Promise<SQL | undefined> {
    const conds: SQL[] = [];
    const groupId = (workGroupId || '').trim();
    if (groupId && groupId !== 'all') {
      const rows = await this.db
        .select({ id: workGroups.id, parentId: workGroups.parentId })
        .from(workGroups)
        .where(and(eq(workGroups.organizationId, organizationId), isNull(workGroups.deletedAt)));
      const ids = scopeFor(rows, groupId)?.ids ?? [];
      if (!ids.length) return sql`false`;
      const arr = sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::text[]`;
      conds.push(sql`(
        ${tasks.processInstanceId} IN (
          SELECT pi.id FROM ${processInstances} pi
          JOIN ${processTemplates} pt ON pt.id = pi.template_id
          WHERE pt.group_ids ?| ${arr})
        OR ${tasks.checklistId} IN (
          SELECT ct.id FROM ${checklistTemplates} ct WHERE ct.group_ids ?| ${arr})
        OR COALESCE(${tasks.metadata}->'groupIds', '[]'::jsonb) ?| ${arr}
      )`);
    }
    const stepName = (step || '').trim();
    if (stepName && stepName !== 'all') {
      conds.push(sql`${tasks.processStepId} IN (
        SELECT ps.id FROM ${processSteps} ps WHERE ps.name = ${stepName})`);
    }
    return conds.length ? and(...conds) : undefined;
  }

  /**
   * Work-view filters for the Task Engine tabs: one chain, one exact step, item search text and
   * how late the task is. Ids are parsed first, so nothing unparsed reaches SQL.
   */
  private workViewCondition(
    tab: BoardTab | null | undefined,
    view: { chainId?: string; stepId?: string; itemQuery?: string; late?: string },
  ): SQL | undefined {
    if (!tab || tab === 'agent') return undefined;
    const conds: SQL[] = [];
    const chainId = parseGroupId(view.chainId);
    if (chainId === NO_GROUP_KEY) conds.push(isNull(tasks.processInstanceId));
    else if (chainId) {
      conds.push(sql`${tasks.processInstanceId} IN (
        SELECT pi.id FROM ${processInstances} pi WHERE pi.template_id = ${chainId})`);
    }
    const stepId = parseGroupId(view.stepId);
    if (stepId === NO_GROUP_KEY) conds.push(isNull(tasks.processStepId));
    else if (stepId) conds.push(eq(tasks.processStepId, stepId));
    const text = parseItemQuery(view.itemQuery);
    if (text) {
      const like = `%${text}%`;
      conds.push(
        sql`(${tasks.title} ILIKE ${like} OR ${tasks.metadata}->>'blockNumber' ILIKE ${like})`,
      );
    }
    const late = parseLateBucket(view.late);
    if (late === 'none') {
      conds.push(sql`(${tasks.dueAt} IS NULL OR ${tasks.dueAt} >= now())`);
    } else if (late) {
      const range = lateBucketHours(late);
      if (range) {
        conds.push(sql`${tasks.dueAt} < now() - make_interval(hours => ${range.minHours ?? 0}::int)`);
        if (range.maxHours != null) {
          conds.push(sql`${tasks.dueAt} >= now() - make_interval(hours => ${range.maxHours}::int)`);
        }
      }
    }
    return conds.length ? and(...conds) : undefined;
  }

  /** The org's work groups as filter options ("Factory › Cutting"). */
  private async workGroupOptions(organizationId: string) {
    const rows = await this.db
      .select({ id: workGroups.id, name: workGroups.name, parentId: workGroups.parentId })
      .from(workGroups)
      .where(and(eq(workGroups.organizationId, organizationId), isNull(workGroups.deletedAt)))
      .orderBy(asc(workGroups.sortOrder), asc(workGroups.name));
    const paths = groupPaths(rows);
    return rows.map((g) => ({ id: g.id, name: paths.get(g.id) ?? g.name }));
  }

  /** Assignee + priority filters (CSV lists). Returns the priority condition separately. */
  private assigneeAndPriorityConditions(
    assignedToIdRaw?: string,
    priorityRaw?: string,
  ): { assignee?: any; priority?: any } {
    const ids = parseCsvQueryParam(assignedToIdRaw).filter(
      (v) => v.toLowerCase() !== 'all',
    );
    let assignee: any;
    if (ids.length) {
      const parts = ids.map((id) =>
        id.toLowerCase() === 'unassigned'
          ? isNull(tasks.assignedToId)
          : id.toLowerCase() === 'nobody'
            ? // No person and shared with no one: work nobody will pick up.
              sql`(${tasks.assignedToId} IS NULL AND (CASE WHEN jsonb_typeof(${tasks.candidateUserIds}) = 'array'
                THEN jsonb_array_length(${tasks.candidateUserIds}) ELSE 0 END) = 0)`
            : this.assigneeFilter(id),
      );
      assignee = parts.length === 1 ? parts[0] : or(...parts);
    }
    const prios = parseCsvQueryParam(priorityRaw)
      .map((p) => p.toLowerCase())
      .filter((p): p is 'low' | 'medium' | 'high' | 'urgent' =>
        ['low', 'medium', 'high', 'urgent'].includes(p),
      );
    const priority = prios.length ? inArray(tasks.priority, prios) : undefined;
    return { assignee, priority };
  }

  /**
   * Counts for the mobile board, all under the same filters as the list:
   * the 3 segments of the open tab, today+overdue of each tab, and priority chips
   * (the priority chips ignore the priority filter itself so other chips keep their numbers).
   */
  /**
   * Option counts for every Tasks filter, under all the OTHER active filters (each group ignores
   * its own selection, like the Leads page). Scope = tab + kind + segment + mine + filters.
   * Lead groups (source, phone country, lead type, stage, tag, engagement) are Agent-tab only.
   */
  async getTaskFacets(
    organizationId: string,
    userId: string,
    role: string,
    query: TaskSummaryFilters & {
      tab?: string;
      kind?: string;
      segment?: string;
      mine?: boolean;
      category?: string;
      /** Work view: also return the list's groups cut this way (Task Engine tabs). */
      groupBy?: string;
    },
  ) {
    const tab = parseBoardTab(query.tab) ?? 'agent';
    const kind = parseBoardKind(query.kind);
    const segment: BoardSegment = isBoardSegment(query.segment) ? query.segment : 'today';
    const [teamScope, timeZone] = await Promise.all([
      this.listScope(organizationId, { userId, role }),
      loadOrgTimezone(this.db, organizationId),
    ]);
    const bounds = orgDayBounds(new Date(), timeZone);

    const leadFilterObj = (() => {
      try {
        const v = query.leadFilter ? JSON.parse(query.leadFilter) : {};
        return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
      } catch {
        return {} as Record<string, unknown>;
      }
    })();

    /** WHERE for the task scope without the given filter params (task params or leadFilter.<key>). */
    const scopeWhere = async (omit: string[]) => {
      const q: Record<string, any> = { ...query };
      const lf: Record<string, unknown> = { ...leadFilterObj };
      for (const key of omit) {
        if (key.startsWith('leadFilter.')) delete lf[key.slice('leadFilter.'.length)];
        else delete q[key];
      }
      const conds: any[] = [
        eq(tasks.organizationId, organizationId),
        isNull(tasks.deletedAt),
        or(isNull(leads.deletedAt), isNull(leads.id)),
        or(isNull(conversations.deletedAt), isNull(conversations.id)),
        this.boardScopeCondition(tab, kind, query.kinds),
        this.boardSegmentCondition(segment, bounds),
      ];
      if (tab === 'fms' || tab === 'checklist') {
        const fms = await this.fmsWorkCondition(organizationId, q.workGroupId, q.step);
        if (fms) conds.push(fms);
      }
      const view = this.workViewCondition(tab, q);
      if (view) conds.push(view);
      const picked = this.assigneeAndPriorityConditions(
        q.mine ? undefined : q.assignedToId,
        q.priority,
      );
      if (q.mine) conds.push(this.mineCondition(userId));
      else {
        const teamCond = this.teamCondition(teamScope);
        if (teamCond) conds.push(teamCond);
        if (picked.assignee) conds.push(picked.assignee);
      }
      if (picked.priority) conds.push(picked.priority);
      if (tab === 'agent') {
        this.appendLeadConversationFilters(organizationId, conds, q);
        const lfc = await this.leadFilterCondition(
          organizationId,
          Object.keys(lf).length ? JSON.stringify(lf) : undefined,
        );
        if (lfc) conds.push(lfc);
      } else if (
        isCategoryTab(tab) &&
        q.category &&
        String(q.category).toLowerCase() !== 'all'
      ) {
        conds.push(
          sql`lower(COALESCE(${tasks.metadata}->>'category', '')) = ${String(q.category).toLowerCase()}`,
        );
      }
      return and(...conds);
    };

    const grouped = async (keyExpr: any, omit: string[], limit = 100) => {
      const where = await scopeWhere(omit);
      const rows = await this.db
        .select({ key: sql<string | null>`${keyExpr}`, n: sql<number>`count(*)::int` })
        .from(tasks)
        .leftJoin(leads, eq(tasks.leadId, leads.id))
        .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
        .where(where)
        .groupBy(sql`1`)
        .orderBy(sql`2 DESC`)
        .limit(limit);
      const out: Record<string, number> = {};
      for (const r of rows) out[r.key ?? '__none__'] = Number(r.n || 0);
      return out;
    };

    const empty = Promise.resolve({} as Record<string, number>);
    const isAgentTab = tab === 'agent';
    const isFmsTab = tab === 'fms' || tab === 'checklist';
    const [step, workGroupList, stepNames] = await Promise.all([
      tab === 'fms'
        ? grouped(
            sql`(SELECT ps.name FROM ${processSteps} ps WHERE ps.id = ${tasks.processStepId})`,
            ['step'],
          )
        : empty,
      isFmsTab ? this.workGroupOptions(organizationId) : Promise.resolve([]),
      tab === 'fms' ? this.fmsStepNames(organizationId) : Promise.resolve([] as string[]),
    ]);
    const [priority, assignee, escalationCategory, phoneCountry, leadType, stage, engagement, tag, leadSource] =
      await Promise.all([
        grouped(sql`lower(COALESCE(${tasks.priority}::text, 'medium'))`, ['priority']),
        grouped(tasks.assignedToId, ['assignedToId']),
        isAgentTab ? grouped(tasks.escalationCategory, ['escalationCategory']) : empty,
        isAgentTab
          ? grouped(
              sql`COALESCE(${phoneCallingCodeSql(sql`COALESCE(${leads.phone}, ${conversations.customerPhone})`)}, '__na__')`,
              ['phoneCountryCode', 'leadFilter.phoneCountryCode'],
            )
          : empty,
        isAgentTab ? grouped(leads.segmentId, ['leadSegmentId', 'leadFilter.segmentId']) : empty,
        isAgentTab ? grouped(leads.stageId, ['leadFilter.stageId']) : empty,
        isAgentTab ? grouped(leads.engagementStatusId, ['leadFilter.engagementStatusId']) : empty,
        isAgentTab ? this.tagFacet(organizationId, await scopeWhere(['leadFilter.tag'])) : empty,
        isAgentTab
          ? this.leadSourceFacet(
              organizationId,
              await scopeWhere(['originInstanceId', 'leadSource', 'leadFilter.instanceId']),
            )
          : empty,
      ]);
    // Vendor outreach campaigns (Sales tab): active ones by name, with their task counts.
    const campaignCounts: Record<string, number> = isAgentTab
      ? await grouped(
          sql`CASE WHEN ${tasks.taskType} = ${VENDOR_OUTREACH_TASK_TYPE} THEN ${tasks.metadata}->>'campaignId' END`,
          ['campaignId'],
        )
      : {};
    const campaignRows: Array<{ id: string; name: string; goal: string }> = isAgentTab
      ? await this.db
          .select({ id: vendorOutreachCampaigns.id, name: vendorOutreachCampaigns.name, goal: vendorOutreachCampaigns.goal })
          .from(vendorOutreachCampaigns)
          .where(
            and(
              eq(vendorOutreachCampaigns.organizationId, organizationId),
              eq(vendorOutreachCampaigns.status, 'active'),
            ),
          )
          .orderBy(desc(vendorOutreachCampaigns.createdAt))
          .limit(50)
      : [];
    delete campaignCounts.__none__;
    const groupBy = parseWorkGroupBy(query.groupBy);
    const [chains, groups, orgGroupBy, totals] = await Promise.all([
      tab === 'fms'
        ? this.workChains(organizationId, await scopeWhere(['chainId', 'stepId', 'step']))
        : Promise.resolve([]),
      groupBy && groupBy !== 'none' && tab !== 'agent'
        ? this.workGroups(organizationId, groupBy, await scopeWhere([]))
        : Promise.resolve(null),
      tab === 'agent' ? Promise.resolve(null) : this.orgListGroupBy(organizationId),
      tab === 'agent'
        ? Promise.resolve(null)
        : this.db
            .select(this.workCountColumns())
            .from(tasks)
            .leftJoin(leads, eq(tasks.leadId, leads.id))
            .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
            .where(await scopeWhere(['assignedToId']))
            .then((rows) => ({
              total: Number(rows[0]?.total ?? 0),
              late: Number(rows[0]?.late ?? 0),
              nobody: Number(rows[0]?.nobody ?? 0),
            })),
    ]);
    return {
      /** FMS tab: every chain with open work or active steps, its steps in chain order, with counts. */
      chains,
      /** The list's groups for `groupBy` (null when not asked). */
      groups,
      /** The org's default cut of the team list (Task Engine settings); null = built-in. */
      listGroupBy: orgGroupBy,
      /** Task Engine tabs: tasks in view whoever has them — total, late, and with no one at all. */
      totals,
      tab,
      segment,
      facets: { priority, assignee, escalationCategory, phoneCountry, leadType, stage, engagement, tag, leadSource, step, campaign: campaignCounts },
      /** Active vendor outreach campaigns (Sales tab filter "Campaign"). */
      campaigns: campaignRows.map((c) => ({ ...c, count: campaignCounts[c.id] ?? 0 })),
      workGroups: workGroupList,
      /** FMS tab: every step of the org's active chains, in chain order (even with no tasks). */
      steps: stepNames,
    };
  }

  /** The org's default cut of the team's task list (taskEngine.workerButtons.listGroupBy). */
  private async orgListGroupBy(organizationId: string): Promise<WorkGroupBy | null> {
    const [row] = await this.db
      .select({
        value: sql<string | null>`${organizations.settings}->'taskEngine'->'workerButtons'->>'listGroupBy'`,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return parseWorkGroupBy(row?.value);
  }

  /** total / late / nobody of the tasks in a group. */
  private workCountColumns() {
    const candidates = sql`CASE WHEN jsonb_typeof(${tasks.candidateUserIds}) = 'array'
      THEN jsonb_array_length(${tasks.candidateUserIds}) ELSE 0 END`;
    return {
      total: sql<number>`count(*)::int`,
      late: sql<number>`(count(*) FILTER (WHERE ${tasks.dueAt} < now() AND ${inArray(tasks.status, [...OPEN_STATUSES])}))::int`,
      nobody: sql<number>`(count(*) FILTER (WHERE ${tasks.assignedToId} IS NULL AND ${candidates} = 0))::int`,
    };
  }

  /**
   * FMS chains for the work view: each chain's steps in chain order with the tasks in scope.
   * A chain or step that is switched off shows only while it still has tasks.
   */
  private async workChains(organizationId: string, where: SQL | undefined) {
    const [counts, steps] = await Promise.all([
      this.db
        .select({
          chainId: processInstances.templateId,
          stepId: tasks.processStepId,
          ...this.workCountColumns(),
        })
        .from(tasks)
        .leftJoin(leads, eq(tasks.leadId, leads.id))
        .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
        .innerJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
        .where(where)
        .groupBy(processInstances.templateId, tasks.processStepId),
      this.db
        .select({
          stepId: processSteps.id,
          stepName: processSteps.name,
          seq: processSteps.seq,
          stepActive: processSteps.active,
          chainId: processTemplates.id,
          chainName: processTemplates.name,
          chainActive: processTemplates.active,
          chainSettings: processTemplates.settings,
        })
        .from(processSteps)
        .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
        .where(
          and(
            eq(processSteps.organizationId, organizationId),
            isNull(processTemplates.deletedAt),
            eq(processTemplates.kind, 'fms'),
          ),
        )
        .orderBy(asc(processTemplates.name), asc(processSteps.seq)),
    ]);
    const byStep = new Map(counts.map((c) => [`${c.chainId}:${c.stepId ?? ''}`, c]));
    const chains = new Map<
      string,
      {
        id: string;
        name: string;
        /** The chain's own default cut of the list (settings.workerButtons.listGroupBy), if it has one. */
        groupBy: WorkGroupBy | null;
        total: number;
        late: number;
        nobody: number;
        steps: (WorkGroupCount & { seq: number })[];
      }
    >();
    for (const row of steps) {
      const hit = byStep.get(`${row.chainId}:${row.stepId}`);
      if (!hit && !(row.stepActive && row.chainActive)) continue;
      let chain = chains.get(row.chainId);
      if (!chain) {
        const buttons = (row.chainSettings as { workerButtons?: { listGroupBy?: unknown } } | null)
          ?.workerButtons;
        chain = {
          id: row.chainId,
          name: row.chainName,
          groupBy: parseWorkGroupBy(buttons?.listGroupBy),
          total: 0,
          late: 0,
          nobody: 0,
          steps: [],
        };
        chains.set(row.chainId, chain);
      }
      const total = Number(hit?.total ?? 0);
      const late = Number(hit?.late ?? 0);
      const nobody = Number(hit?.nobody ?? 0);
      chain.total += total;
      chain.late += late;
      chain.nobody += nobody;
      chain.steps.push({ key: row.stepId, label: row.stepName, seq: row.seq, total, late, nobody });
    }
    return [...chains.values()];
  }

  /** The list's groups for one group-by, with names, under the given scope. */
  private async workGroups(
    organizationId: string,
    groupBy: WorkGroupBy,
    where: SQL | undefined,
  ): Promise<WorkGroupCount[]> {
    const keyExpr =
      groupBy === 'step'
        ? sql<string | null>`${tasks.processStepId}::text`
        : groupBy === 'person'
          ? sql<string | null>`${tasks.assignedToId}::text`
          : groupBy === 'chain'
            ? sql<string | null>`(SELECT pi.template_id::text FROM ${processInstances} pi WHERE pi.id = ${tasks.processInstanceId})`
            : sql<string | null>`CASE
                WHEN ${tasks.dueAt} IS NULL OR ${tasks.dueAt} >= now() THEN 'none'
                WHEN ${tasks.dueAt} >= now() - interval '24 hours' THEN 'd1'
                WHEN ${tasks.dueAt} >= now() - interval '72 hours' THEN 'd3'
                WHEN ${tasks.dueAt} >= now() - interval '168 hours' THEN 'd7'
                ELSE 'old' END`;
    const rows = await this.db
      .select({ key: keyExpr, ...this.workCountColumns() })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
      .where(where)
      .groupBy(sql`1`)
      .limit(300);
    const ids = rows.map((r) => r.key).filter((k): k is string => !!k);
    const names = new Map<string, { label: string; sublabel?: string | null; order: string }>();
    if (ids.length && groupBy === 'step') {
      const found = await this.db
        .select({ id: processSteps.id, name: processSteps.name, seq: processSteps.seq, chain: processTemplates.name })
        .from(processSteps)
        .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
        .where(and(eq(processSteps.organizationId, organizationId), inArray(processSteps.id, ids)));
      for (const f of found) {
        names.set(f.id, { label: f.name, sublabel: f.chain, order: `${f.chain}\u0000${String(f.seq).padStart(6, '0')}` });
      }
    } else if (ids.length && groupBy === 'chain') {
      const found = await this.db
        .select({ id: processTemplates.id, name: processTemplates.name })
        .from(processTemplates)
        .where(and(eq(processTemplates.organizationId, organizationId), inArray(processTemplates.id, ids)));
      for (const f of found) names.set(f.id, { label: f.name, order: f.name });
    } else if (ids.length && groupBy === 'person') {
      const found = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, ids));
      for (const f of found) names.set(f.id, { label: f.name ?? '', order: f.name ?? '' });
    }
    const LATE_ORDER = ['old', 'd7', 'd3', 'd1', 'none'];
    const out = rows.map((r) => {
      const key = r.key ?? NO_GROUP_KEY;
      const named = names.get(key);
      return {
        key,
        // Late buckets and the no-group key are named on the client (in the reader's language).
        label: named?.label ?? '',
        sublabel: named?.sublabel ?? null,
        total: Number(r.total || 0),
        late: Number(r.late || 0),
        nobody: Number(r.nobody || 0),
        order: groupBy === 'late' ? String(LATE_ORDER.indexOf(key)).padStart(2, '0') : named?.order ?? '\uffff',
      };
    });
    // Person: the fullest group first. The rest: chain order / name / most late first.
    out.sort((a, b) =>
      groupBy === 'person' ? b.total - a.total || a.order.localeCompare(b.order) : a.order.localeCompare(b.order),
    );
    return out.map(({ order: _order, ...g }) => g);
  }

  private async fmsStepNames(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ name: processSteps.name })
      .from(processSteps)
      .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
      .where(
        and(
          eq(processSteps.organizationId, organizationId),
          eq(processSteps.active, true),
          eq(processTemplates.active, true),
          isNull(processTemplates.deletedAt),
          eq(processTemplates.kind, 'fms'),
        ),
      )
      .orderBy(asc(processTemplates.name), asc(processSteps.seq));
    return [...new Set(rows.map((r) => r.name))];
  }

  private async tagFacet(organizationId: string, where: any) {
    const rows = (await this.db.execute(sql`
      SELECT t.tag AS key, count(*)::int AS n
      FROM ${tasks}
      LEFT JOIN ${leads} ON ${leads.id} = ${tasks.leadId}
      LEFT JOIN ${conversations} ON ${conversations.id} = ${tasks.conversationId}
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(${leads.tags}, '[]'::jsonb)) AS t(tag)
      WHERE ${where}
      GROUP BY 1 ORDER BY 2 DESC LIMIT 100
    `)) as any[];
    const out: Record<string, number> = {};
    for (const r of rows) out[r.key] = Number(r.n || 0);
    return out;
  }

  /** Counts per Lead Source option id (same ids as GET /leads/sources): sources + each number/page. */
  private async leadSourceFacet(organizationId: string, where: any) {
    const eff = effectiveLeadSourceSql(leads.source);
    const rows = (await this.db.execute(sql`
      SELECT ${eff} AS eff,
        (${leads.tags}::jsonb ? 'indiamart') AS im,
        o.instance_id AS origin,
        o.channel AS channel,
        count(*)::int AS n
      FROM ${tasks}
      LEFT JOIN ${leads} ON ${leads.id} = ${tasks.leadId}
      LEFT JOIN ${conversations} ON ${conversations.id} = ${tasks.conversationId}
      -- Stored first-message origin (migration 0230).
      LEFT JOIN LATERAL (
        SELECT oc.origin_instance AS instance_id, oc.origin_channel AS channel
        FROM conversations oc
        WHERE oc.id = COALESCE(${tasks.conversationId}, ${leads.conversationId})
          AND oc.origin_message_id IS NOT NULL
      ) o ON true
      WHERE ${where} AND ${leads.id} IS NOT NULL
      GROUP BY 1, 2, 3, 4
    `)) as any[];
    const out: Record<string, number> = {};
    const add = (k: string | null | undefined, n: number) => {
      if (k) out[k] = (out[k] ?? 0) + n;
    };
    for (const r of rows) {
      const n = Number(r.n || 0);
      // Mirrors the filter: a task counts under every option it would match.
      if (r.eff && r.eff !== 'indiamart' && isNonChannelLeadSource(r.eff)) add(r.eff, n);
      if (r.im || r.eff === 'indiamart') add('indiamart', n);
      add(r.origin, n);
      if (!r.origin && (r.channel === 'instagram' || r.channel === 'messenger')) add(r.channel, n);
    }
    return out;
  }

  async getBoard(
    organizationId: string,
    userId: string,
    role: string,
    query: TaskSummaryFilters & {
      tab?: string;
      kind?: string;
      segment?: string;
      mine?: boolean;
      /** Office category (Office tab only). */
      category?: string;
    },
  ) {
    const tab = parseBoardTab(query.tab) ?? 'agent';
    const kind = parseBoardKind(query.kind);
    const segment: BoardSegment = isBoardSegment(query.segment)
      ? query.segment
      : 'today';
    const [teamScope, timeZone] = await Promise.all([
      this.listScope(organizationId, { userId, role }),
      loadOrgTimezone(this.db, organizationId),
    ]);
    const bounds = orgDayBounds(new Date(), timeZone);

    const conditions: any[] = [
      eq(tasks.organizationId, organizationId),
      isNull(tasks.deletedAt),
      or(isNull(leads.deletedAt), isNull(leads.id)),
      or(isNull(conversations.deletedAt), isNull(conversations.id)),
    ];
    const filters = this.assigneeAndPriorityConditions(
      query.mine ? undefined : query.assignedToId,
      query.priority,
    );
    if (query.mine) {
      conditions.push(this.mineCondition(userId));
    } else {
      const teamCond = this.teamCondition(teamScope);
      if (teamCond) conditions.push(teamCond);
      if (filters.assignee) conditions.push(filters.assignee);
    }
    // Lead/chat filters narrow lead work only; Office work has no lead, so they never
    // touch Office counts. The Office category narrows Office only.
    const leadConds: any[] = [];
    this.appendLeadConversationFilters(organizationId, leadConds, query);
    const leadFilterCond = await this.leadFilterCondition(organizationId, query.leadFilter);
    if (leadFilterCond) leadConds.push(leadFilterCond);
    const leadFilter = leadConds.length ? and(...leadConds)! : sql`true`;
    const category = (query.category || '').trim().toLowerCase();
    const categoryFilter =
      category && category !== 'all'
        ? sql`lower(COALESCE(${tasks.metadata}->>'category', '')) = ${category}`
        : sql`true`;

    const prio = filters.priority ?? sql`true`;
    // Lead filters narrow the Agent tab, the category the owner-given tabs; Task Engine tabs neither.
    const tabFilter = (t: BoardTab) =>
      t === 'agent' ? leadFilter : isCategoryTab(t) ? categoryFilter : sql`true`;
    const fms = (await this.fmsWorkCondition(organizationId, query.workGroupId, query.step)) ?? sql`true`;
    const tabFilterWithFms = (t: BoardTab) =>
      t === 'fms' || t === 'checklist' ? and(tabFilter(t), fms)! : tabFilter(t);
    const view = this.workViewCondition(tab, query) ?? sql`true`;
    const scope = and(this.boardScopeCondition(tab, kind, query.kinds), tabFilterWithFms(tab), view)!;
    const tabScope = (t: BoardTab) =>
      and(this.boardScopeCondition(t, 'all', query.kinds), tabFilter(t))!;
    const today = this.boardSegmentCondition('today', bounds);
    const overdue = this.boardSegmentCondition('overdue', bounds);
    const doneToday = this.boardSegmentCondition('done_today', bounds);
    const upcoming = this.boardSegmentCondition('upcoming', bounds);
    const current = this.boardSegmentCondition(segment, bounds);
    const late = sql`${tasks.dueAt} IS NOT NULL AND ${tasks.completedAt} > ${tasks.dueAt}`;
    const prioIs = (p: string) =>
      sql`lower(COALESCE(${tasks.priority}::text, 'medium')) = ${p}`;
    const count = (cond: any) => sql<number>`count(*) FILTER (WHERE ${cond})::int`;

    const [row] = await this.db
      .select({
        today: count(and(scope, prio, today)),
        overdue: count(and(scope, prio, overdue)),
        doneToday: count(and(scope, prio, doneToday)),
        doneTodayLate: count(and(scope, prio, doneToday, late)),
        upcoming: count(and(scope, prio, upcoming)),
        ...Object.fromEntries(
          BOARD_TABS.map((t) => [t, count(and(tabScope(t), prio, or(today, overdue)))]),
        ),
        all: count(and(tabScope('all'), prio, or(today, overdue))),
        urgent: count(and(scope, current, prioIs('urgent'))),
        high: count(and(scope, current, prioIs('high'))),
        medium: count(and(scope, current, prioIs('medium'))),
        low: count(and(scope, current, prioIs('low'))),
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
      .where(
        and(
          ...conditions,
          tabScope('all'),
          // Every count above is open work or done today. Without this the org's
          // whole done history is read and joined to every lead and chat.
          or(inArray(tasks.status, [...OPEN_STATUSES]), doneToday),
        ),
      );

    const n = (v: unknown) => Number(v || 0);
    return {
      tab,
      kind,
      segment,
      dayStart: bounds.dayStart.toISOString(),
      segments: {
        today: n(row?.today),
        overdue: n(row?.overdue),
        doneToday: n(row?.doneToday),
        doneTodayLate: n(row?.doneTodayLate),
        upcoming: n(row?.upcoming),
      },
      tabs: Object.fromEntries(
        [...BOARD_TABS, 'all' as const].map((t) => [
          t,
          n((row as Record<string, unknown> | undefined)?.[t]),
        ]),
      ) as Record<BoardTab, number>,
      byPriority: {
        urgent: n(row?.urgent),
        high: n(row?.high),
        medium: n(row?.medium),
        low: n(row?.low),
      },
    };
  }

  private mcpCategorySql() {
    return sql`lower(COALESCE(${tasks.metadata}->>'category', '')) = ${MCP_TASK_CATEGORY.toLowerCase()}`;
  }

  /** Task Engine Phase 2 office work: checklists (later delegations / material). */
  private officeWorkTypeSql() {
    return inArray(tasks.taskType, [...OFFICE_WORK_TASK_TYPES]);
  }

  private notMcpCategorySql() {
    return sql`lower(COALESCE(${tasks.metadata}->>'category', '')) <> ${MCP_TASK_CATEGORY.toLowerCase()}`;
  }

  private displayTypeLabel(row: {
    taskType: string | null;
    source?: string | null;
    metadata?: Record<string, unknown> | null;
  }): string {
    const category =
      typeof row.metadata?.category === 'string' ? row.metadata.category : '';
    if (isMcpTaskCategory(category)) return 'MCP';
    if (row.taskType === 'sourcing_request') return 'Sourcing';
    if (row.source === OPERATIONS_SOURCE) return 'Operations';
    if (
      row.taskType === WORKPLACE_TASK_TYPE &&
      row.source === OWNER_CREATED_SOURCE
    ) {
      return 'Workplace';
    }
    if (row.source === 'scheduled_nfd') return 'Scheduled follow-up';
    if (row.source === 'passive_activity') return 'Passive follow-up';
    if (row.source === 'lead_reassign') return 'Reassigned follow-up';
    if (row.taskType === ESCALATION_TASK_TYPE) return 'AI Escalation';
    if (row.taskType === WORKPLACE_TASK_TYPE) return 'Human Escalation';
    return taskTypeLabel(row.taskType);
  }

  /**
   * Returns true if a user is an owner of the organization.
   * Owners do not handle customer calling/escalation leads.
   */
  async isOrgOwner(organizationId: string, userId?: string | null): Promise<boolean> {
    if (!userId) return false;
    const [row] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.role, 'owner'),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /**
   * Never open an unassigned chase task — agents filter mine=true and
   * would never see it. Never assign to an org owner (owners don't call leads).
   * conversation → lead → instance owner → escalation pool → active calling agent.
   */
  /**
   * Who an automatic sales task goes to: the usual person (below), then the daily task cap and
   * overflow, and a fallback person when there is nobody (audit R8, task-load.util.ts). The lead
   * keeps its owner; an overflow is noted on the lead's timeline ("handled by X").
   */
  private async resolveFollowupTaskAssignee(params: {
    organizationId: string;
    leadId: string;
    conversationId?: string | null;
    preferredUserId?: string | null;
  }): Promise<string | null> {
    const base = await this.baseFollowupTaskAssignee(params);
    return this.applyTaskLoad(params.organizationId, params.leadId, base);
  }

  /**
   * R8: every path that creates an automatic sales task (CAPPED_TASK_TYPES) must pass its assignee
   * through here — the cap counts all of them, so a path that skips it lets an agent go over the
   * limit (prod 2026-11-11: silent-lead, status-reply and startup-backfill tasks skipped it and
   * agents reached 81 / 69 / 41 of 40). `base` null = the fallback chain picks someone.
   */
  private async applyTaskLoad(organizationId: string, leadId: string, base: string | null): Promise<string | null> {
    if (!this.taskLoad) return base;
    const decision = await this.taskLoad.decide(organizationId, base, { leadId });
    if (decision.userId && decision.overflowFrom) {
      void this.taskLoad.noteOverflow({
        organizationId,
        leadId,
        fromUserId: decision.overflowFrom,
        toUserId: decision.userId,
      });
    } else if (decision.userId && decision.fallbackVia) {
      void this.taskLoad.noteFallback({
        organizationId,
        leadId,
        toUserId: decision.userId,
        via: decision.fallbackVia,
      });
    }
    return decision.userId ?? base;
  }

  /** R8: a person for a task that has none (routing rule's agent → overflow → notifier → owner). */
  private async fallbackTaskAssignee(organizationId: string, leadId: string | null): Promise<string | null> {
    if (!this.taskLoad) return null;
    const d = await this.taskLoad.decide(organizationId, null, { leadId });
    if (d.userId && d.fallbackVia && leadId) {
      void this.taskLoad.noteFallback({ organizationId, leadId, toUserId: d.userId, via: d.fallbackVia });
    }
    return d.userId;
  }

  private async baseFollowupTaskAssignee(params: {
    organizationId: string;
    leadId: string;
    conversationId?: string | null;
    preferredUserId?: string | null;
  }): Promise<string | null> {
    if (params.preferredUserId && !(await this.isOrgOwner(params.organizationId, params.preferredUserId))) {
      return params.preferredUserId;
    }

    if (params.conversationId) {
      const [conv] = await this.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(eq(conversations.id, params.conversationId))
        .limit(1);
      if (conv?.assignedUserId && !(await this.isOrgOwner(params.organizationId, conv.assignedUserId))) {
        return conv.assignedUserId;
      }
    }

    const [lead] = await this.db
      .select({ assignedUserId: leads.assignedUserId })
      .from(leads)
      .where(eq(leads.id, params.leadId))
      .limit(1);
    if (lead?.assignedUserId && !(await this.isOrgOwner(params.organizationId, lead.assignedUserId))) {
      return lead.assignedUserId;
    }

    if (params.conversationId) {
      const [last] = await this.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, params.conversationId),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const pid = last?.metadata?.providerInstanceId;
      if (typeof pid === 'string' && pid) {
        const owner = await resolveInstanceOwner(
          this.dbService,
          params.organizationId,
          pid,
        );
        if (owner && !(await this.isOrgOwner(params.organizationId, owner))) {
          return owner;
        }
      }
    }

    // Try escalation pool (today's active calling agents)
    const poolAgent = await this.escalationRouting.pickNextEscalationAgent(params.organizationId);
    if (poolAgent && !(await this.isOrgOwner(params.organizationId, poolAgent))) {
      return poolAgent;
    }

    // R8: with the task-load service, nobody here = its fallback chain (routing rule's agent →
    // overflow agent → default notifier → owner). Without it: any active agent (never the owner).
    if (this.taskLoad) return null;
    const [agentRow] = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, params.organizationId),
          eq(organizationMemberships.role, 'agent'),
          isNull(organizationMemberships.blockedAt),
          isNull(users.deletedAt),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);
    return agentRow?.userId || null;
  }

  private mediaDeferSweepTimer?: ReturnType<typeof setInterval>;

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.mediaDeferSweepTimer = setInterval(() => void this.sweepStaleMediaDefers(), 5 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.mediaDeferSweepTimer) clearInterval(this.mediaDeferSweepTimer);
  }

  async onApplicationBootstrap() {
    this.logger.log(
      'Running task cleanup for deleted/blocked leads and conversations...',
    );
    try {
      // 1. Soft-delete tasks for deleted/blocked leads
      await this.db.execute(sql`
        UPDATE tasks 
        SET deleted_at = NOW(), updated_at = NOW() 
        WHERE deleted_at IS NULL 
          AND (
            lead_id IN (SELECT id FROM leads WHERE deleted_at IS NOT NULL)
            OR conversation_id IN (SELECT id FROM conversations WHERE deleted_at IS NOT NULL)
          )
      `);

      // 2. Mark tasks as done for already won leads
      await this.db.execute(sql`
        UPDATE tasks 
        SET status = 'done', completed_at = NOW(), completed_reason = 'lead_won', updated_at = NOW() 
        WHERE deleted_at IS NULL 
          AND status IN ('todo', 'in_progress', 'blocked')
          -- A PI waiting for approval still needs its approver on a won lead.
          AND COALESCE(task_type, '') <> 'proforma_approval'
          AND lead_id IN (
            SELECT l.id 
            FROM leads l
            JOIN lead_stages ls ON l.stage_id = ls.id
            WHERE LOWER(ls.name) LIKE '%won%'
          )
      `);

      // 3. Mark tasks as done for already lost leads
      await this.db.execute(sql`
        UPDATE tasks 
        SET status = 'done', completed_at = NOW(), completed_reason = 'lead_lost', updated_at = NOW() 
        WHERE deleted_at IS NULL 
          AND status IN ('todo', 'in_progress', 'blocked')
          AND lead_id IN (
            SELECT l.id 
            FROM leads l
            JOIN lead_stages ls ON l.stage_id = ls.id
            WHERE LOWER(ls.name) LIKE '%lost%'
          )
      `);

      // 3b. Previous closed deals must not keep Human Escalation tasks once
      //     a newer open deal exists on the same conversation (AI follow-up
      //     used to spawn Deal #N and leave both in Pending).
      const superseded = await this.db.execute(sql`
        UPDATE tasks t
        SET status = 'done',
            completed_at = NOW(),
            completed_reason = 'superseded_by_new_deal',
            updated_at = NOW()
        WHERE t.deleted_at IS NULL
          AND t.status IN ('todo', 'in_progress', 'blocked')
          AND t.task_type IN ('escalation_follow_up', 'human_owned_follow_up')
          AND (t.source IS NULL OR t.source <> 'owner_created')
          AND t.lead_id IN (
            SELECT prev.id
            FROM leads prev
            JOIN leads cur
              ON cur.conversation_id = prev.conversation_id
             AND cur.organization_id = prev.organization_id
             AND cur.is_open = true
             AND cur.deleted_at IS NULL
             AND cur.id <> prev.id
             AND (
               cur.previous_lead_id = prev.id
               OR cur.deal_sequence > prev.deal_sequence
             )
            WHERE prev.deleted_at IS NULL
              AND prev.is_open = false
          )
        RETURNING t.id
      `);
      const supersededCount = Array.isArray(superseded) ? superseded.length : 0;
      if (supersededCount > 0) {
        this.logger.log(
          `Closed ${supersededCount} leftover task(s) on previous deals superseded by a newer open deal.`,
        );
      }

      // 4. Future next-follow-up dates must not sit in today's task list.
      //    The delayed follow-up job opens the task on the due day.
      const retracted = await this.retractPrematureScheduledNfdTasks();
      if (retracted > 0) {
        this.logger.log(
          `Retracted ${retracted} next-follow-up task(s) that were opened before their due date.`,
        );
      }

      this.logger.log('Task cleanup completed successfully.');

      const healed = await this.healOpenThreadTaskAssigneeDrift();
      if (healed > 0) {
        this.logger.log(
          `Healed ${healed} open thread task(s) whose assignee drifted from lead/conversation.`,
        );
      }
    } catch (err) {
      this.logger.error(`Task cleanup failed: ${err}`);
    }
  }

  /**
   * Lead, conversation, and open thread tasks must share one assignee.
   * Conversation wins when both sides are set (inbox source of truth).
   */
  private async healOpenThreadTaskAssigneeDrift(): Promise<number> {
    await this.db.execute(sql`
      UPDATE leads l
      SET assigned_user_id = c.assigned_user_id,
          updated_at = NOW()
      FROM conversations c
      WHERE c.id = l.conversation_id
        AND l.deleted_at IS NULL
        AND c.deleted_at IS NULL
        AND c.assigned_user_id IS NOT NULL
        AND l.assigned_user_id IS DISTINCT FROM c.assigned_user_id
    `);

    await this.db.execute(sql`
      UPDATE conversations c
      SET assigned_user_id = l.assigned_user_id,
          updated_at = NOW()
      FROM leads l
      WHERE l.id = c.active_lead_id
        AND l.deleted_at IS NULL
        AND c.deleted_at IS NULL
        AND c.assigned_user_id IS NULL
        AND l.assigned_user_id IS NOT NULL
    `);

    const healed = await this.db.execute(sql`
      UPDATE tasks t
      SET assigned_to_id = aligned.assignee,
          updated_at = NOW()
      FROM (
        SELECT
          t2.id AS task_id,
          COALESCE(c.assigned_user_id, l.assigned_user_id) AS assignee
        FROM tasks t2
        LEFT JOIN leads l ON l.id = t2.lead_id
        LEFT JOIN conversations c
          ON c.id = COALESCE(t2.conversation_id, l.conversation_id)
        WHERE t2.deleted_at IS NULL
          AND t2.status IN ('todo', 'in_progress', 'blocked')
          AND t2.task_type IN ('escalation_follow_up', 'human_owned_follow_up')
          AND (t2.source IS NULL OR t2.source <> 'owner_created')
          AND COALESCE(c.assigned_user_id, l.assigned_user_id) IS NOT NULL
          AND t2.assigned_to_id IS DISTINCT FROM COALESCE(
            c.assigned_user_id,
            l.assigned_user_id
          )
          -- Daily task cap overflow (audit R8) gives the task, not the lead, to another
          -- member on purpose; moving it back would undo the cap (prod 2026-11-18).
          AND NOT EXISTS (
            SELECT 1 FROM lead_activities a
            WHERE a.lead_id = t2.lead_id
              AND a.type = 'task_overflow'
              AND a.metadata->>'toUserId' = t2.assigned_to_id::text
              AND a.created_at >= t2.created_at - INTERVAL '10 minutes'
          )
      ) aligned
      WHERE t.id = aligned.task_id
      RETURNING t.id
    `);

    return Array.isArray(healed) ? healed.length : 0;
  }

  private async consumeDueScheduledFollowups(
    organizationId: string,
    leadId: string,
  ) {
    await this.db
      .update(leadFollowups)
      .set({
        status: 'completed',
        completedAt: new Date(),
        outcome: 'Opened as agent task (NFD due)',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
          lte(leadFollowups.dueAt, new Date()),
        ),
      );
  }

  /**
   * Hide open NFD tasks whose due date is still in the future.
   * Used on boot (legacy rows) and when an agent saves/reschedules a future NFD.
   */
  private async retractPrematureScheduledNfdTasks(params?: {
    organizationId?: string;
    leadId?: string;
  }): Promise<number> {
    const conditions = [
      eq(tasks.source, 'scheduled_nfd'),
      inArray(tasks.status, [...OPEN_STATUSES]),
      isNull(tasks.deletedAt),
      gt(tasks.dueAt, new Date()),
    ];
    if (params?.organizationId) {
      conditions.push(eq(tasks.organizationId, params.organizationId));
    }
    if (params?.leadId) {
      conditions.push(eq(tasks.leadId, params.leadId));
    }

    const retracted = await this.db
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(...conditions))
      .returning({
        id: tasks.id,
        organizationId: tasks.organizationId,
      });

    const orgs = new Set(retracted.map((row) => row.organizationId));
    for (const orgId of orgs) {
      this.emitTaskUpdated(orgId);
    }
    return retracted.length;
  }

  /**
   * Sync the workplace task for an agent-set next follow-up.
   * Future dates stay off the task list until due; the Bull job then calls
   * `onScheduledFollowupDue`. Due/overdue dates open the task immediately.
   */
  async ensureScheduledFollowupTask(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId?: string | null;
    leadName: string;
    followupId?: string;
    subject?: string | null;
    dueAt: Date;
  }): Promise<void> {
    const dueAt = params.dueAt;
    if (
      Number.isNaN(dueAt.getTime()) ||
      dueAt.getTime() > Date.now() + 60_000
    ) {
      await this.retractPrematureScheduledNfdTasks({
        organizationId: params.organizationId,
        leadId: params.leadId,
      });
      return;
    }

    await this.onScheduledFollowupDue({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      assignedUserId: params.assignedUserId,
      leadName: params.leadName,
      followupId: params.followupId,
      subject: params.subject,
      dueAt,
    });
  }

  async onEscalationPaused(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    reason?: string;
    escalationCategory?: string | null;
    source?: string;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        params.source || 'escalation_pause',
      )
    )
      return;
    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) return;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });
    if (!assignedUserId) {
      this.logger.warn(
        `Skipping escalation task for lead ${params.leadId}: no assignee`,
      );
      return;
    }

    const sla = await this.loadSla(params.organizationId);
    const dueAt = new Date(Date.now() + sla.noAgentReplyMinutes * 60 * 1000);
    const title = `Follow up: ${params.leadName} — AI paused`;

    const task = await this.insertTaskUnlessOpen(
      params.organizationId,
      params.leadId,
      params.conversationId,
      {
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description: params.reason || 'AI paused — agent action needed',
        status: 'todo',
        priority: 'high',
        taskType: ESCALATION_TASK_TYPE,
        source: params.source || 'escalation_pause',
        escalationCategory: params.escalationCategory || null,
        dueAt,
        metadata: {
          pausedAt: new Date().toISOString(),
          why: params.reason || null,
        },
      },
    );
    // Another handler for the same chat created it a moment ago.
    if (!task) return;

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `Escalation task created — due ${dueAt.toLocaleString()}`,
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      leadName: params.leadName,
      reason: params.reason,
      escalationCategory: params.escalationCategory,
      taskKind: 'escalation',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * F4: the AI kept the chat but needs a rate the catalogue does not give ("Price on Request").
   * One open rate task per lead (a second request adds a line to it); assigned like a hand-over
   * (lead owner → routing → task load). Its own task type, so it never stands in for a real
   * hand-over task (findOpenTasksAcrossTypes looks only at escalation / workplace tasks).
   */
  async createRateRequestTask(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    title: string;
    description: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ id: string; created: boolean; assignedToId: string | null } | null> {
    const [open] = await this.db
      .select({ id: tasks.id, description: tasks.description, assignedToId: tasks.assignedToId })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, params.organizationId),
          eq(tasks.leadId, params.leadId),
          eq(tasks.taskType, 'rate_request'),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (open) {
      const line = params.title.replace(/^Rate needed:\s*/i, '');
      if (!String(open.description || '').includes(line)) {
        await this.db
          .update(tasks)
          .set({
            description: `${open.description || ''}\nAlso: ${line}`.trim().slice(0, 4000),
            updatedAt: new Date(),
          })
          .where(and(eq(tasks.id, open.id), eq(tasks.organizationId, params.organizationId)));
      }
      return { id: open.id, created: false, assignedToId: open.assignedToId ?? null };
    }
    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });
    if (!assignedUserId) {
      this.logger.warn(`Skipping rate request task for lead ${params.leadId}: no assignee`);
      return null;
    }
    const sla = await this.loadSla(params.organizationId);
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title: params.title.slice(0, 250),
        description: params.description.slice(0, 4000),
        status: 'todo',
        priority: 'high',
        taskType: 'rate_request',
        source: 'brain_v3',
        dueAt: new Date(Date.now() + sla.noAgentReplyMinutes * 60 * 1000),
        metadata: { ...(params.metadata || {}), requestedAt: new Date().toISOString() },
      })
      .returning({ id: tasks.id });
    if (!task) return null;
    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: 'Rate request task created (the AI keeps the chat)',
      metadata: { taskId: task.id },
    });
    this.emitTaskUpdated(params.organizationId);
    return { id: task.id, created: true, assignedToId: assignedUserId };
  }

  /**
   * A customer replied to our WhatsApp Status asking the rate or for details: the lead's owner
   * gets one task to follow up (one open task per chat — if one is open already, only a note
   * is added). Vendors, stop labels and won / lost leads are skipped.
   */
  async onStatusReplyInterest(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    intent: 'price' | 'interest';
    replyText: string;
    statusLabel: string | null;
  }): Promise<'created' | 'noted' | 'skipped'> {
    const { organizationId, leadId } = params;
    if (await this.skipForVendorOrStopLabel(organizationId, leadId, params.conversationId, 'status_reply')) return 'skipped';
    if (await this.isWonOrLost(organizationId, leadId)) return 'skipped';
    const what = params.statusLabel ? `“${params.statusLabel.slice(0, 80)}”` : 'our WhatsApp Status';
    const ask = params.intent === 'price' ? 'asked the rate' : 'asked for details';
    const reply = params.replyText.trim().slice(0, 300);
    if (await this.hasOpenTask(organizationId, leadId)) {
      await this.logTaskActivity(organizationId, leadId, {
        type: 'status_reply_interest',
        description: `Replied to ${what} and ${ask}: “${reply}”`,
        metadata: { intent: params.intent },
      });
      return 'noted';
    }
    const [lead] = await this.db
      .select({ name: leads.name, assignedToId: leads.assignedUserId })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    if (!lead) return 'skipped';
    const leadName = lead.name || 'Customer';
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId,
        leadId,
        conversationId: params.conversationId,
        // R8: the daily cap applies (overflow); no owner = the fallback chain.
        assignedToId: await this.applyTaskLoad(organizationId, leadId, lead.assignedToId || null),
        title: `Status reply: ${leadName} ${ask}`,
        description: `Replied to ${what}: “${reply}”. Answer in the chat or call.`,
        status: 'todo',
        priority: params.intent === 'price' ? 'urgent' : 'medium',
        taskType: ESCALATION_TASK_TYPE,
        source: 'status_reply',
        dueAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        metadata: { statusReply: true, intent: params.intent },
      })
      .returning();
    await this.logTaskActivity(organizationId, leadId, {
      type: 'status_reply_interest',
      description: `Status reply task opened — customer ${ask}`,
      metadata: { taskId: task.id, intent: params.intent },
    });
    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId,
      leadId,
      conversationId: params.conversationId,
      leadName,
      reason: task.description,
      escalationCategory: null,
      taskKind: 'escalation',
    });
    this.emitTaskUpdated(organizationId);
    return 'created';
  }

  async onStaleFollowUp(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    /**
     * From tasks/utils/stale-reminder-priority.util.ts: urgent only for an unanswered rate /
     * visit / address / call ask, low for ok / thanks / emoji / template. Default medium.
     */
    priority?: 'urgent' | 'medium' | 'low';
    priorityReason?: string;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, 'stale_reminder')
    )
      return;
    const isClosedStage = await this.isWonOrLost(
      params.organizationId,
      params.leadId,
    );
    if (isClosedStage) return;

    await this.completeOpenTask(params.organizationId, params.leadId, {
      reason: 'stale_follow_up_created',
      silent: true,
    });

    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const title = `Stale: ${params.leadName} — no customer reply 2d`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description:
          'Customer silent 48h after agent reply — manual follow-up needed',
        status: 'todo',
        priority: params.priority || 'medium',
        taskType: ESCALATION_TASK_TYPE,
        source: 'stale_reminder',
        dueAt,
        metadata: {
          staleSince: new Date().toISOString(),
          ...(params.priorityReason ? { priorityReason: params.priorityReason } : {}),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_stale_reopened',
      description: 'Stale follow-up task opened — customer silent 48h',
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      leadName: params.leadName,
      reason: task.description,
      escalationCategory: null,
      taskKind: 'stale',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * AI orchestration redesign — "silent lead" fix (see
   * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10). Previously, once a lead
   * exceeded the auto-follow-up cap (5 consecutive follow-ups, no customer reply) and stayed silent
   * another 24h, `AutoLostScannerService` silently parked it to the Future stage — no human was ever
   * notified, which is exactly the "leads just disappear after dozens of follow-ups" complaint this
   * closes. Mirrors `onStaleFollowUp`'s structure (dedupe any existing open task first, create a new
   * one, log activity, attach an AI brief, emit a realtime update) but with copy specific to this
   * scenario — a customer who has been silent through the WHOLE auto-follow-up sequence is a
   * materially different, stronger signal than the lighter "no reply 48h after one agent message"
   * case `onStaleFollowUp` handles, so it gets its own task title/description rather than reusing that
   * one's wording.
   */
  async onAutoFollowupExhausted(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    followupCount: number;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        'auto_followup_exhausted',
      )
    )
      return;
    const isClosedStage = await this.isWonOrLost(
      params.organizationId,
      params.leadId,
    );
    if (isClosedStage) return;

    await this.completeOpenTask(params.organizationId, params.leadId, {
      reason: 'auto_followup_exhausted',
      silent: true,
    });

    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const title = `Cold: ${params.leadName} — ${params.followupCount} follow-ups, no reply`;
    const description = `AI sent ${params.followupCount} follow-ups with no customer reply and has stopped trying. Decide: call, offer something different, or mark as lost.`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description,
        status: 'todo',
        priority: 'urgent',
        taskType: ESCALATION_TASK_TYPE,
        source: 'auto_followup_exhausted',
        dueAt,
        metadata: {
          followupCount: params.followupCount,
          exhaustedAt: new Date().toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_stale_reopened',
      description: `Auto-follow-ups exhausted (${params.followupCount}) — task opened for human decision`,
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      leadName: params.leadName,
      reason: description,
      escalationCategory: null,
      taskKind: 'stale',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * §10bf — silent lead → agent task, independent of AI follow-ups (Evolution quotas mean most silent
   * leads never reach the follow-up cap, so the "exhausted" task above almost never fires). Opened by
   * SilentLeadScannerService. Unlike the other triggers it:
   * - never replaces an open task — if the lead already has one, an agent already owns it → skip;
   * - never pauses the AI (follow-ups keep going as the quota allows);
   * - is closed automatically when the customer replies (`closeSilentTasksOnCustomerReply`).
   * Returns whether a task was created.
   */
  async onLeadSilent(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    kind: 'went_silent' | 'never_replied';
    source: string;
    priority: 'urgent' | 'high' | 'medium' | 'low';
    silentSince: Date;
    silentMinutes: number;
    buyingSignalScore?: number | null;
    /** The owner has messaged, called or noted this lead (default true when there is an owner). */
    ownerWorked?: boolean;
  }): Promise<boolean> {
    if (await this.isWonOrLost(params.organizationId, params.leadId)) return false;
    if (
      await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, params.source)
    )
      return false;
    const open = await this.findOpenTasksAcrossTypes(params.organizationId, params.leadId);
    if (open.length > 0) return false;
    // findOpenTasksAcrossTypes leaves out owner-created tasks (other callers must not replace them).
    // A silent task next to an owner's open task on the same lead is a second, conflicting job
    // for the agent (prod 2026-11-10: "check Makrana source" + "confirm Venatino ₹185"): skip.
    if (await this.hasOpenOwnerTaskForLead(params.organizationId, params.leadId)) return false;

    // A lead that has an assigned agent stays with that agent. Silent-lead tasks for assigned leads
    // are assigned directly to that agent. If assigned to an owner (owners don't call), re-route to calling agents.
    const previousOwnerId = params.assignedUserId || null;
    let assignedUserId: string | null = previousOwnerId;
    if (assignedUserId && (await this.isOrgOwner(params.organizationId, assignedUserId))) {
      assignedUserId = null;
    }
    let assignedViaPool = false;
    let poolQueued = false;
    if (!assignedUserId) {
      assignedUserId = await this.pickUnworkedLeadAgent(params.organizationId, null);
      if (!assignedUserId) {
        assignedUserId = await this.escalationRouting.pickNextEscalationAgent(params.organizationId);
      }
      if (!assignedUserId) {
        // Fallback to active calling agent in the organization (role = 'agent', NEVER owner)
        const [agentRow] = await this.db
          .select({ userId: organizationMemberships.userId })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, params.organizationId),
              eq(organizationMemberships.role, 'agent'),
              isNull(organizationMemberships.blockedAt),
              isNull(users.deletedAt),
              eq(users.status, 'active'),
            ),
          )
          .limit(1);
        assignedUserId = agentRow?.userId || null;
      }
      if (assignedUserId) {
        assignedViaPool = true;
        await writeSyncedAssignees(this.db, {
          leadId: params.leadId,
          conversationId: params.conversationId,
          assignee: assignedUserId,
        });
      } else {
        poolQueued = true;
      }
    }
    // R8: the daily cap applies here too. The lead keeps the owner written above; only this task
    // may go to an overflow agent. A queued task (nobody yet) stays queued for the pool.
    if (assignedUserId) {
      assignedUserId = await this.applyTaskLoad(params.organizationId, params.leadId, assignedUserId);
    }

    const wentSilent = params.kind === 'went_silent';
    const waited =
      params.silentMinutes >= 120
        ? `${Math.round(params.silentMinutes / 60)}h`
        : `${params.silentMinutes} min`;
    const leadLabel = await this.taskLeadLabel(params.leadId, params.leadName);
    const title = wentSilent
      ? `Silent: ${leadLabel} — no reply ${waited} after our message`
      : `First call: ${leadLabel} — never replied`;
    const description = wentSilent
      ? `The customer was chatting but has not replied for ${waited} after our last message. Call or message them now — the AI keeps following up; this task closes itself if they reply.`
      : `New lead has not replied to any message for ${waited}. Give them a first call — the AI keeps following up; this task closes itself if they reply.`;
    const dueAt = new Date(Date.now() + (wentSilent ? 60 : 240) * 60 * 1000);

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description,
        status: 'todo',
        priority: params.priority,
        taskType: ESCALATION_TASK_TYPE,
        source: params.source,
        dueAt,
        metadata: {
          silentKind: params.kind,
          silentSince: params.silentSince.toISOString(),
          buyingSignalScore: params.buyingSignalScore ?? null,
          // Pool-routed tasks count towards the per-agent limit; queued ones wait for an agent.
          assignedViaPool,
          poolQueued,
          previousOwnerId,
          ...(poolQueued ? { queuedAt: new Date().toISOString() } : {}),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_silent_lead',
      description:
        (wentSilent
          ? `Customer silent ${waited} after our message — task opened for an agent`
          : `New lead never replied (${waited}) — first-call task opened for an agent`) +
        (poolQueued ? ' (waiting in the queue — every pool agent is at the limit)' : ''),
      metadata: { taskId: task.id, assignedViaPool, poolQueued, previousOwnerId },
    });
    if (assignedViaPool && assignedUserId && assignedUserId !== previousOwnerId) {
      await this.notifyLeadAssigned({
        organizationId: params.organizationId,
        userId: assignedUserId,
        leadId: params.leadId,
        leadName: params.leadName,
        conversationId: params.conversationId,
        taskId: task.id,
      });
    }

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      leadName: params.leadName,
      reason: description,
      escalationCategory: null,
      taskKind: 'stale',
    });

    this.emitTaskUpdated(params.organizationId);
    return true;
  }

  /**
   * Pool agent with room for another unworked silent lead, or null (→ queue). The current owner keeps
   * it when they are in today's pool and have room — no needless owner change.
   */
  private async pickUnworkedLeadAgent(
    organizationId: string,
    currentOwnerId?: string | null,
  ): Promise<string | null> {
    const pool = await this.escalationRouting.getTodayPool(organizationId);
    if (pool.all.length === 0) return null;
    const loads = await this.unworkedLeadLoads(organizationId, pool.all);
    const limit = pool.autoPool.unworkedLeadLimit;
    if (currentOwnerId && pool.all.includes(currentOwnerId)) {
      const own = loads.get(currentOwnerId)?.open ?? 0;
      if (limit <= 0 || own < limit) return currentOwnerId;
    }
    return pickAgentWithCapacity(pool.all, loads, limit);
  }

  /** Open pool-routed silent tasks per agent — the only tasks the per-agent limit counts. */
  private async unworkedLeadLoads(
    organizationId: string,
    agentIds: string[],
  ): Promise<Map<string, PoolAgentLoad>> {
    const loads = new Map<string, PoolAgentLoad>();
    if (agentIds.length === 0) return loads;
    const rows = await this.db
      .select({
        userId: tasks.assignedToId,
        open: sql<number>`count(*) filter (where ${tasks.status} in ('todo', 'in_progress'))::int`,
        last: sql<string | null>`max(coalesce((${tasks.metadata}->>'dispatchedAt')::timestamptz, ${tasks.createdAt}))`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          inArray(tasks.source, [...SILENT_TASK_SOURCES]),
          sql`${tasks.metadata}->>'assignedViaPool' = 'true'`,
          inArray(tasks.assignedToId, agentIds),
        ),
      )
      .groupBy(tasks.assignedToId);
    for (const r of rows) {
      if (!r.userId) continue;
      loads.set(r.userId, { open: r.open, lastAssignedAt: r.last ? new Date(r.last).getTime() : 0 });
    }
    return loads;
  }

  /**
   * §10bn: hand queued unworked silent leads to pool agents with room (someone finished a task or
   * joined the pool with their first call). Hottest first, then oldest. Runs with the silent scan.
   */
  async dispatchSilentQueue(organizationId: string, now: Date = new Date()): Promise<number> {
    const queued = await this.db
      .select({
        id: tasks.id,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        title: tasks.title,
        metadata: tasks.metadata,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          eq(tasks.status, 'todo'),
          isNull(tasks.assignedToId),
          inArray(tasks.source, [...SILENT_TASK_SOURCES]),
          sql`${tasks.metadata}->>'poolQueued' = 'true'`,
        ),
      )
      .orderBy(
        sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`,
        tasks.createdAt,
      )
      .limit(100);
    if (queued.length === 0) return 0;

    const pool = await this.escalationRouting.getTodayPool(organizationId, now);
    const loads = await this.unworkedLeadLoads(organizationId, pool.all);
    let dispatched = 0;
    for (const q of queued) {
      const prevOwner = (q.metadata as any)?.previousOwnerId;
      let agentId: string | null = prevOwner || null;
      if (agentId && (await this.isOrgOwner(organizationId, agentId))) {
        agentId = null;
      }
      if (!agentId && pool.all.length > 0) {
        agentId = pickAgentWithCapacity(pool.all, loads, pool.autoPool.unworkedLeadLimit);
      }
      if (!agentId) {
        agentId = (await this.escalationRouting.pickNextEscalationAgent(organizationId)) || null;
      }
      if (!agentId) {
        // Fallback to active calling agent in the organization (role = 'agent', NEVER owner)
        const [agentRow] = await this.db
          .select({ userId: organizationMemberships.userId })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.role, 'agent'),
              isNull(organizationMemberships.blockedAt),
              isNull(users.deletedAt),
              eq(users.status, 'active'),
            ),
          )
          .limit(1);
        agentId = agentRow?.userId || null;
      }
      if (!agentId) break;
      const [claimed] = await this.db
        .update(tasks)
        .set({
          assignedToId: agentId,
          metadata: sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify({
            poolQueued: false,
            assignedViaPool: true,
            dispatchedAt: now.toISOString(),
          })}::jsonb`,
          updatedAt: now,
        })
        // Still queued (the customer may have replied and closed it meanwhile).
        .where(and(eq(tasks.id, q.id), isNull(tasks.assignedToId), eq(tasks.status, 'todo')))
        .returning({ id: tasks.id });
      if (!claimed) continue;
      await writeSyncedAssignees(this.db, {
        leadId: q.leadId,
        conversationId: q.conversationId,
        assignee: agentId,
      });
      if (q.leadId) {
        await this.logTaskActivity(organizationId, q.leadId, {
          type: 'assignment',
          description: 'Silent lead handed out from the queue to a free escalation-pool agent',
          metadata: { taskId: q.id, assignedUserId: agentId, source: 'silent_lead_queue' },
        });
        await this.notifyLeadAssigned({
          organizationId,
          userId: agentId,
          leadId: q.leadId,
          leadName: q.title.replace(/^(Silent|First call): /, '').split(' — ')[0] || 'Lead',
          conversationId: q.conversationId,
          taskId: q.id,
        });
      }
      const load = loads.get(agentId) ?? { open: 0, lastAssignedAt: 0 };
      loads.set(agentId, { open: load.open + 1, lastAssignedAt: now.getTime() });
      dispatched++;
    }
    if (dispatched) {
      this.logger.log(`Org ${organizationId}: ${dispatched} queued silent lead(s) handed out`);
      this.emitTaskUpdated(organizationId);
    }
    return dispatched;
  }

  /** Tell owners/admins once when queued silent leads have waited over `afterMinutes`. */
  async alertLongSilentQueue(
    organizationId: string,
    now: Date = new Date(),
    afterMinutes = 120,
  ): Promise<number> {
    const waiting = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          eq(tasks.status, 'todo'),
          isNull(tasks.assignedToId),
          sql`${tasks.metadata}->>'poolQueued' = 'true'`,
          sql`${tasks.metadata}->>'queueAlertedAt' IS NULL`,
          sql`${tasks.createdAt} < ${new Date(now.getTime() - afterMinutes * 60_000).toISOString()}::timestamptz`,
        ),
      );
    if (waiting.length === 0) return 0;
    const admins = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    for (const a of admins) {
      try {
        await this.notificationsService.createNotification(
          organizationId,
          a.userId,
          'Silent leads waiting for an agent',
          `${waiting.length} silent lead(s) have waited over ${Math.round(afterMinutes / 60)}h without an assigned agent. Assign them to an agent in Tasks.`,
          'workflow_alert',
          { event: 'silent_queue_waiting', count: waiting.length },
        );
      } catch (err) {
        this.logger.warn(`Silent queue alert failed for ${a.userId}: ${err}`);
      }
    }
    await this.db
      .update(tasks)
      .set({
        metadata: sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify({
          queueAlertedAt: now.toISOString(),
        })}::jsonb`,
      })
      .where(inArray(tasks.id, waiting.map((w) => w.id)));
    return waiting.length;
  }

  /** Close open silent-lead tasks whose customer has replied since the task was opened (§10bf). */
  async closeSilentTasksOnCustomerReply(organizationId: string): Promise<number> {
    const closed = (await this.db.execute(sql`
      UPDATE tasks t
      SET status = 'done', completed_at = now(), completed_reason = 'customer_replied', updated_at = now()
      WHERE t.organization_id = ${organizationId}
        AND t.deleted_at IS NULL
        AND t.status IN ('todo', 'in_progress', 'blocked')
        AND t.source IN ${sql.raw(`('${SILENT_TASK_SOURCES.join("','")}')`)}
        AND t.conversation_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = t.conversation_id AND m.sender_type = 'customer'
            AND NOT m.is_internal AND m.deleted_at IS NULL AND m.created_at > t.created_at
            AND ${notAutoReplySql('m')}
        )
      RETURNING t.id, t.lead_id
    `)) as unknown as Array<{ id: string; lead_id: string | null }>;
    for (const row of closed) {
      if (row.lead_id) {
        await this.logTaskActivity(organizationId, row.lead_id, {
          type: 'task_completed',
          description: 'Silent-lead task closed — customer replied',
          metadata: { taskId: row.id, reason: 'customer_replied' },
        });
      }
    }
    if (closed.length) this.emitTaskUpdated(organizationId);
    return closed.length;
  }

  /**
   * AI orchestration redesign — replacement for Goal Engine's dead terminal-handoff trigger (see
   * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10c and
   * 04-market-research-and-best-practices.md §8). Called by `StageProgressionService.evaluate` only
   * on an AUTOMATED move into a `lead_stages.handoff_to_human` stage — never for a manual/human-driven
   * stage change, since a human who just moved the lead is already aware of it. Deterministic:
   * no LLM judgment involved, matching the researched "Escalation Rules" pattern (data-attribute
   * based) rather than a natural-language-judged one.
   */
  async onLeadQualifiedForHandoff(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId?: string | null;
    leadName: string;
    stageName: string;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        'lead_qualified_for_handoff',
      )
    )
      return;
    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) return;

    const dueAt = new Date(Date.now() + 60 * 60 * 1000);
    const title = `Qualified: ${params.leadName} — ready for ${params.stageName}`;
    const description = `Lead reached "${params.stageName}" — qualification criteria met. Take over to close.`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description,
        status: 'todo',
        priority: 'urgent',
        taskType: ESCALATION_TASK_TYPE,
        source: 'lead_qualified_for_handoff',
        dueAt,
        metadata: {
          stageName: params.stageName,
          qualifiedAt: new Date().toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `Lead qualified — reached "${params.stageName}", handed off for human close`,
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId || '',
      leadName: params.leadName,
      reason: description,
      escalationCategory: 'qualified',
      taskKind: 'escalation',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * Reopen guard (conversation.resolver, closed-deal-reopen-guard.util.ts): a customer wrote on a
   * Won/Lost deal without a clear requirement (a photo with no caption, "ok", "kaise ho"). No new
   * deal was opened; one low-priority task asks the calling team to look. Any open task on the
   * lead already covers it.
   */
  async onClosedDealReviewNeeded(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    messageContent: string;
    kind: string;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, 'closed_deal_review')
    )
      return;
    const existing = await this.findOpenTaskAcrossTypes(params.organizationId, params.leadId);
    if (existing) return;

    const what =
      params.kind === 'media_only'
        ? 'sent a photo / file without any text'
        : `wrote "${params.messageContent.replace(/\s+/g, ' ').trim().slice(0, 120)}"`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title: `Review: ${params.leadName} wrote on a closed deal`,
        description: `Customer ${what} on a closed deal. No new deal was opened and the AI did not reply. Check the chat: if it is a new requirement, open a deal; if not, close this task.`,
        status: 'todo',
        priority: 'low',
        taskType: ESCALATION_TASK_TYPE,
        source: 'closed_deal_review',
        dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        metadata: { kind: params.kind, detectedAt: new Date().toISOString() },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: 'Closed deal: unclear customer message — low-priority review task',
      metadata: { taskId: task.id, source: 'closed_deal_review' },
    });
    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * AI orchestration redesign — high-value deal trigger (see
   * ai-orchestration-redesign/04-market-research-and-best-practices.md §8, trigger #7: "order total
   * over a certain value" is one of Intercom Fin's own shipped Escalation Rule examples). Called
   * whenever `leads.value` is written — from either `LeadsService.update` (manual dashboard/MCP
   * edits) or `memory-extraction.worker.ts`'s own direct write when it extracts a budget number from
   * the conversation — and the org has `settings.aiSettings.highValueDealThreshold` configured
   * (settable via the `update_ai_orchestration_settings` MCP tool or the AI Settings dashboard page's
   * Advanced tab, §10g). Deliberately inert (threshold unset) until an org owner configures a real
   * number; ships as a capability, not a guessed default.
   */
  async onHighValueDealDetected(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId?: string | null;
    leadName: string;
    dealValue: number;
    threshold: number;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        'high_value_deal_detected',
      )
    )
      return;
    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) return;

    const dueAt = new Date(Date.now() + 60 * 60 * 1000);
    const formattedValue = params.dealValue.toLocaleString('en-IN');
    const title = `High-value: ${params.leadName} — ₹${formattedValue}`;
    const description = `Deal value ₹${formattedValue} crossed the org's high-value threshold (₹${params.threshold.toLocaleString('en-IN')}). Review and take over.`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description,
        status: 'todo',
        priority: 'urgent',
        taskType: ESCALATION_TASK_TYPE,
        source: 'high_value_deal_detected',
        dueAt,
        metadata: {
          dealValue: params.dealValue,
          threshold: params.threshold,
          detectedAt: new Date().toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `High-value deal detected — ₹${formattedValue}, handed off for human review`,
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId || '',
      leadName: params.leadName,
      reason: description,
      escalationCategory: 'high_value',
      taskKind: 'escalation',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * AI orchestration redesign — the "Validate" step of the new turn loop (Understand → Retrieve → Act
   * → Validate, see ai-orchestration-redesign/02-plan.md §1 step 4). Called when a drafted reply either
   * fails the deterministic structural check or is judged non-compliant with an active behavior rule —
   * the reply is suppressed (never sent to the customer) and AI is paused for this conversation (both
   * handled by the caller in `ai-agent.service.ts`, before this task-creation call), so this is purely
   * "get a human to look at what almost went out and take over." `draftReply` is stored so the reviewer
   * doesn't have to guess what was blocked.
   */
  async onReplyFlaggedByValidate(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId?: string | null;
    leadName: string;
    draftReply: string;
    reason: string;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        'reply_flagged_by_validate',
      )
    )
      return;
    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) {
      // One open job per lead, but the held draft must still reach the person (audit R6): the
      // AI is paused on this chat now, so the open task carries the draft and the reason.
      const meta = ((existing as any).metadata ?? {}) as Record<string, unknown>;
      const note = `AI reply held: ${params.reason}`;
      const desc = String((existing as any).description || '');
      await this.db
        .update(tasks)
        .set({
          metadata: {
            ...meta,
            draftReply: params.draftReply.slice(0, 4000),
            reason: params.reason,
            flaggedAt: new Date().toISOString(),
          },
          ...(desc.includes(note) ? {} : { description: desc ? `${desc}\n\n${note}` : note }),
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, (existing as any).id));
      await this.logTaskActivity(params.organizationId, params.leadId, {
        type: 'task_updated',
        description: `AI reply flagged and blocked — ${params.reason}`,
        metadata: { taskId: (existing as any).id },
      });
      this.emitTaskUpdated(params.organizationId);
      return;
    }

    const dueAt = new Date(Date.now() + 15 * 60 * 1000);
    const title = `Flagged reply: ${params.leadName} — needs review`;
    const description = `AI's drafted reply was blocked before sending: ${params.reason}`;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description,
        status: 'todo',
        priority: 'urgent',
        taskType: ESCALATION_TASK_TYPE,
        source: 'reply_flagged_by_validate',
        dueAt,
        metadata: {
          draftReply: params.draftReply.slice(0, 4000),
          reason: params.reason,
          flaggedAt: new Date().toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `AI reply flagged and blocked — ${params.reason}`,
      metadata: { taskId: task.id },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId || '',
      leadName: params.leadName,
      reason: description,
      escalationCategory: 'validate_flagged',
      taskKind: 'escalation',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * Human-owned / paused lead: next follow-up date (NFD) is due — open an
   * agent task instead of (or before) auto-sending an AI silence message.
   */
  async onScheduledFollowupDue(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId?: string | null;
    leadName: string;
    followupId?: string;
    subject?: string | null;
    dueAt?: Date | null;
    /** When false, skip the "Follow-up due" push (task still opens). */
    notifyDue?: boolean;
  }): Promise<void> {
    const isClosedStage = await this.isWonOrLost(
      params.organizationId,
      params.leadId,
    );
    if (isClosedStage) return;
    // Vendor suite: a follow-up date a PERSON set is human work, also on a vendor / supplier lead
    // (asking for rates or a catalogue), so it opens a task. AI / rule follow-ups and the stale "NFD
    // due" path (no follow-up row) stay skipped on vendor leads, and so do old overdue dates (due more
    // than VENDOR_NFD_RECENT_MS ago), so deploying this never opens a burst of old vendor tasks.
    if (!(await this.isRecentHumanFollowup(params.organizationId, params.followupId))) {
      if (
        await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, 'scheduled_nfd', {
          vendorOnly: true,
        })
      )
        return;
    }

    const dueAt = params.dueAt || new Date();
    // "Next follow-up date reached" (escalation reminder) says nothing the task does not already say.
    const rawSubject = (params.subject || '').trim();
    const subject = /^next follow-up date reached\.?$/i.test(rawSubject) ? '' : rawSubject;
    const leadLabel = await this.taskLeadLabel(params.leadId, params.leadName);
    const headline = subject ? '' : await this.taskLeadHeadline(params.leadId);
    const title = subject
      ? `Follow up: ${leadLabel} — ${subject}`
      : `Follow up: ${leadLabel} — ${headline || 'scheduled'}`;
    const dueNow = dueAt.getTime() <= Date.now() + 60_000;
    const notifyDue = params.notifyDue ?? dueNow;

    // Never put a future NFD on today's task list. The delayed follow-up job
    // opens it on the due day. (A later change opened these immediately;
    // keep this gate here so other callers cannot regress it.)
    if (!dueNow) {
      await this.retractPrematureScheduledNfdTasks({
        organizationId: params.organizationId,
        leadId: params.leadId,
      });
      return;
    }

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });
    if (!assignedUserId) {
      this.logger.warn(
        `Skipping scheduled NFD task for lead ${params.leadId}: no assignee`,
      );
      return;
    }

    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) {
      // Refresh due date / title on the open task when agent reschedules NFD.
      if (
        existing.source === 'scheduled_nfd' ||
        existing.taskType === WORKPLACE_TASK_TYPE
      ) {
        await this.db
          .update(tasks)
          .set({
            title,
            dueAt,
            conversationId: params.conversationId || existing.conversationId,
            assignedToId: assignedUserId || existing.assignedToId,
            metadata: {
              ...((existing.metadata) || {}),
              followupId: params.followupId || null,
              nfdDueAt: dueAt.toISOString(),
            },
            updatedAt: new Date(),
          })
          .where(eq(tasks.id, existing.id));
      }
      await this.consumeDueScheduledFollowups(
        params.organizationId,
        params.leadId,
      );
      this.emitTaskUpdated(params.organizationId);
      return;
    }

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description: SCHEDULED_NFD_GENERIC_DESCRIPTION,
        status: 'todo',
        priority: 'high',
        taskType: WORKPLACE_TASK_TYPE,
        source: 'scheduled_nfd',
        dueAt,
        metadata: {
          followupId: params.followupId || null,
          nfdDueAt: dueAt.toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `Scheduled follow-up task opened — due ${dueAt.toLocaleString()}`,
      metadata: { taskId: task.id, followupId: params.followupId || null },
    });

    await this.consumeDueScheduledFollowups(
      params.organizationId,
      params.leadId,
    );

    await this.db
      .update(leads)
      .set({ nfdDueAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(leads.id, params.leadId),
          eq(leads.organizationId, params.organizationId),
        ),
      );

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId || '',
      leadName: params.leadName,
      reason: task.description,
      escalationCategory: null,
      taskKind: 'scheduled',
    });

    if (notifyDue && assignedUserId) {
      try {
        const note = subject ? ` Note: ${subject}` : '';
        await this.notificationsService.createNotification(
          params.organizationId,
          assignedUserId,
          'Follow-up due',
          `Time to follow up with ${params.leadName}.${note}`,
          'task_due',
          {
            leadId: params.leadId,
            taskId: task.id,
            conversationId: params.conversationId,
            followupId: params.followupId || null,
          },
        );
      } catch (err: any) {
        this.logger.error(
          `Failed to notify agent on scheduled follow-up: ${err?.message || err}`,
        );
      }
    }

    this.emitTaskUpdated(params.organizationId);
  }

  async onAgentAction(
    organizationId: string,
    leadId: string,
    reason:
      | 'agent_replied'
      | 'agent_note'
      | 'personal_ack'
      | 'guide_and_resume',
  ): Promise<void> {
    await this.completeOpenTask(organizationId, leadId, { reason });
    if (reason === 'agent_replied') {
      await this.completeDueOwnerLeadTasks(organizationId, leadId, 'agent_replied');
      await this.completeCustomerWaitingTasks(organizationId, leadId);
    }
  }

  /**
   * "Customer is waiting for a reply" (opened by the follow-up worker as an ai_scheduled task) is
   * done the moment a person replies — it was never closed, so it piled up as overdue.
   */
  private async completeCustomerWaitingTasks(organizationId: string, leadId: string): Promise<void> {
    const now = new Date();
    const closed = await this.db
      .update(tasks)
      .set({ status: 'done', completedAt: now, completedReason: 'agent_replied', updatedAt: now })
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.taskType, AI_SCHEDULED_TASK_TYPE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
          sql`${tasks.title} LIKE 'Customer is waiting for a reply%'`,
        ),
      )
      .returning({ id: tasks.id });
    if (closed.length) {
      await this.logTaskActivity(organizationId, leadId, {
        type: 'task_completed',
        description: 'Customer-waiting task completed — agent replied',
        metadata: { taskIds: closed.map((t) => t.id), reason: 'agent_replied' },
      });
      this.emitTaskUpdated(organizationId);
    }
  }

  /**
   * Owner / MCP tasks on a lead ("call karo", "send photos") close once the agent works the lead —
   * a chat reply or a connected call — but only when due today or overdue, so a task planned for
   * a later day is not closed by today's chat. Office tasks without a lead are never touched.
   */
  async completeDueOwnerLeadTasks(
    organizationId: string,
    leadId: string,
    reason: 'agent_replied' | 'agent_called',
    actedAt: Date = new Date(),
  ): Promise<number> {
    const timeZone = await loadOrgTimezone(this.db, organizationId);
    const { dayEnd } = orgDayBounds(actedAt, timeZone);
    const rows = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.taskType, WORKPLACE_TASK_TYPE),
          eq(tasks.source, OWNER_CREATED_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
          lte(tasks.createdAt, actedAt),
          lte(tasks.dueAt, dayEnd),
        ),
      );
    if (rows.length === 0) return 0;
    const completedAt = new Date();
    for (const open of rows) {
      await this.db
        .update(tasks)
        .set({ status: 'done', completedAt, completedReason: reason, updatedAt: completedAt })
        .where(eq(tasks.id, open.id));
      await this.logTaskActivity(organizationId, leadId, {
        type: 'task_completed',
        description: `Task "${open.title}" completed — ${reason === 'agent_called' ? 'agent called the customer' : 'agent replied'}`,
        metadata: { taskId: open.id, reason },
      });
      await this.materializeNextOccurrence(open).catch((err) => {
        this.logger.warn(`Failed to materialize next occurrence for task ${open.id}: ${err?.message || err}`);
      });
    }
    this.emitTaskUpdated(organizationId);
    return rows.length;
  }

  @OnEvent('call.connected_with_lead', { async: true })
  async onConnectedLeadCall(evt: {
    organizationId: string;
    leadId: string;
    calledAt?: Date | string | null;
  }): Promise<void> {
    try {
      const at = evt.calledAt ? new Date(evt.calledAt) : new Date();
      await this.completeDueOwnerLeadTasks(
        evt.organizationId,
        evt.leadId,
        'agent_called',
        Number.isNaN(at.getTime()) ? new Date() : at,
      );
    } catch (err) {
      this.logger.warn(`Owner task close on call failed: ${err}`);
    }
  }

  /**
   * The member logged how a call went (after-call sheet, web call popup, Power Hour). That call is
   * the work the lead's open follow-up / escalation task asked for, whatever the outcome (the sheet
   * sets the next follow-up itself): close it, as an internal note does. Before this, "Call back X"
   * stayed open and overdue after the call was saved.
   */
  @OnEvent('call.outcome_logged')
  async onCallOutcomeLogged(evt: { organizationId: string; leadId: string }): Promise<void> {
    try {
      await this.completeOpenTask(evt.organizationId, evt.leadId, { reason: 'agent_called' });
      await this.completeDueOwnerLeadTasks(evt.organizationId, evt.leadId, 'agent_called');
    } catch (err) {
      this.logger.warn(`Task close on logged call outcome failed: ${err}`);
    }
  }

  async onResume(organizationId: string, leadId: string): Promise<void> {
    await this.completeOpenTask(organizationId, leadId, {
      reason: 'ai_resumed',
    });
  }

  async onLeadClosed(
    organizationId: string,
    leadId: string,
    reason: 'lead_lost' | 'lead_won',
  ): Promise<void> {
    await this.completeOpenTask(organizationId, leadId, { reason });
    await this.completePromiseTasks(organizationId, { leadId }, reason);
  }

  /**
   * "Promise detected" (owner request 31 Oct 2026, inbox/utils/promise-task.util.ts): a team
   * member promised "abhi bhejta hoon" and sent no photo / price in time. One open promise task
   * per chat — a second promise while one is open only refreshes it. The task stays out of the
   * generic "one open task per lead" flows (findOpenTasksAcrossTypes), so a plain text reply does
   * not close it; sending media or a price does (onTeamOutboundForPromise).
   */
  async onPromiseNotKept(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId: string | null;
    leadName: string;
    promiseText: string;
    promiseAt: Date;
    promiseMessageId: string | null;
    title: string;
  }): Promise<{ created: boolean; taskId: string | null }> {
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        PROMISE_TASK_SOURCE,
      )
    )
      return { created: false, taskId: null };
    const [open] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, params.organizationId),
          eq(tasks.conversationId, params.conversationId),
          eq(tasks.source, PROMISE_TASK_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (open) return { created: false, taskId: open.id };

    const description = promiseTaskDescription(params.leadName, params.promiseText);
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: params.assignedUserId,
        title: params.title.slice(0, 250),
        description,
        status: 'todo',
        priority: 'high',
        taskType: WORKPLACE_TASK_TYPE,
        source: PROMISE_TASK_SOURCE,
        dueAt: new Date(Date.now() + 30 * 60 * 1000),
        metadata: {
          promiseText: params.promiseText,
          promiseAt: params.promiseAt.toISOString(),
          promiseMessageId: params.promiseMessageId,
        },
      })
      .returning({ id: tasks.id });

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `Promise task opened — "${params.promiseText}" not sent yet`,
      metadata: { taskId: task?.id, source: PROMISE_TASK_SOURCE },
    });
    this.emitTaskUpdated(params.organizationId);
    return { created: true, taskId: task?.id ?? null };
  }

  /** A person on the team sent media / a price in the chat: the promise is kept. */
  @OnEvent(TEAM_OUTBOUND_MESSAGE_EVENT, { async: true })
  async onTeamOutboundForPromise(evt: TeamOutboundMessageEvent): Promise<void> {
    try {
      if (!evt?.conversationId || !isPromiseDelivery(evt.content, evt.metadata)) return;
      await this.completePromiseTasks(
        evt.organizationId,
        { conversationId: evt.conversationId },
        'agent_replied',
      );
    } catch (err) {
      this.logger.warn(`Promise task close failed for ${evt?.conversationId}: ${err}`);
    }
  }

  private async completePromiseTasks(
    organizationId: string,
    where: { conversationId?: string; leadId?: string },
    reason: TaskCompletedReason,
  ): Promise<number> {
    const scope = where.conversationId
      ? eq(tasks.conversationId, where.conversationId)
      : where.leadId
        ? eq(tasks.leadId, where.leadId)
        : null;
    if (!scope) return 0;
    const now = new Date();
    const closed = await this.db
      .update(tasks)
      .set({ status: 'done', completedAt: now, completedReason: reason, updatedAt: now })
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          scope,
          eq(tasks.source, PROMISE_TASK_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .returning({ id: tasks.id });
    if (closed.length) this.emitTaskUpdated(organizationId);
    return closed.length;
  }

  /**
   * Team-late takeover is due but the AI must not answer (Extract Only number without backup mode,
   * or an angry / order-payment / manager chat): keep ONE urgent "Customer is waiting for a reply"
   * task on the lead. That title closes itself when an agent replies (completeCustomerWaitingTasks).
   */
  async onTeamLateNeedsHuman(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId: string | null;
    leadName: string;
    description: string;
    reason: string;
  }): Promise<{ created: boolean; taskId: string | null }> {
    if (
      await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, 'team_late_takeover')
    )
      return { created: false, taskId: null };
    const now = new Date();
    const [open] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, params.organizationId),
          eq(tasks.leadId, params.leadId),
          eq(tasks.taskType, AI_SCHEDULED_TASK_TYPE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
          sql`${tasks.title} LIKE 'Customer is waiting for a reply%'`,
        ),
      )
      .limit(1);
    if (open) {
      await this.db
        .update(tasks)
        .set({ priority: 'urgent', description: params.description, dueAt: now, updatedAt: now })
        .where(eq(tasks.id, open.id));
      this.emitTaskUpdated(params.organizationId);
      return { created: false, taskId: open.id };
    }
    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title: `Customer is waiting for a reply — ${params.leadName}`.slice(0, 250),
        description: params.description,
        status: 'todo',
        priority: 'urgent',
        taskType: AI_SCHEDULED_TASK_TYPE,
        source: 'team_late_takeover',
        dueAt: now,
        metadata: { reason: params.reason },
      })
      .returning({ id: tasks.id });
    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: 'Customer waiting, team late — urgent task opened (no AI reply)',
      metadata: { taskId: task?.id, source: 'team_late_takeover', reason: params.reason },
    });
    this.emitTaskUpdated(params.organizationId);
    return { created: true, taskId: task?.id ?? null };
  }

  async onCustomerReplyWhilePaused(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    leadName: string;
    reason?: string;
    escalationCategory?: string | null;
  }): Promise<void> {
    // Vendor chats get no task even when their customer type's reply-task setting is `low`.
    if (
      await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        'customer_reply_while_paused',
      )
    )
      return;
    const gate = await this.pausedReplyGate(
      params.organizationId,
      params.conversationId,
    );
    if (!gate.create && gate.reason === AWAITING_MEDIA) {
      await this.deferUntilMediaSettles(params.conversationId, { kind: 'paused', params });
      return;
    }
    if (!gate.create) {
      await this.logTaskActivity(params.organizationId, params.leadId, {
        type: 'paused_reply_task_skipped',
        description:
          gate.reason === ACK_WITHOUT_QUESTION
            ? 'Customer only acknowledged and our last message asked nothing — no task'
            : gate.reason === 'low_signal_message' || gate.reason === 'greeting_image'
              ? 'Customer sent a greeting / forward while AI paused — no task'
              : 'Customer wrote on a stopped chat while AI paused — no task',
        metadata: { reason: gate.reason, conversationId: params.conversationId },
      });
      return;
    }
    await this.createPausedReplyTask(params, gate.priority);
  }

  /**
   * The paused-chat gate for the chat's latest customer message, for callers that alert the
   * agent (WhatsApp ping, in-app alert, urgent reminders): stop label, ignored customer type,
   * greeting / forward card and bare "🙏" all mean "nothing for the agent to do".
   * `awaiting_media` = the picture is still downloading; callers keep their old behaviour.
   */
  async evaluatePausedReply(
    organizationId: string,
    conversationId: string,
  ): Promise<PausedReplyDecision> {
    return this.pausedReplyGate(organizationId, conversationId);
  }

  /** True while the lead still has an open agent task of any kind. */
  async hasOpenTask(organizationId: string, leadId: string): Promise<boolean> {
    return Boolean(await this.findOpenTaskAcrossTypes(organizationId, leadId));
  }

  /**
   * AI-active chats: is the customer's latest burst (messages after our last one) only
   * greeting cards — good morning / god / festival images with no real caption?
   * Then the AI must not reply, run photo-search or touch follow-ups.
   * Each photo's verdict is saved on its message (re-runs and the paused gate reuse it) and a
   * greeting is flagged with `greetingImage` so the stuck-inbound scanner leaves it alone.
   * Anything uncertain (text, voice note, picture we can't look at, check failed) → false.
   */
  async isGreetingOnlyCustomerBurst(
    organizationId: string,
    conversationId: string,
  ): Promise<boolean> {
    const recent = await this.db
      .select({
        id: messages.id,
        senderType: messages.senderType,
        content: messages.content,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(10);
    const burst: typeof recent = [];
    for (const m of recent) {
      if (m.senderType !== 'customer') break;
      burst.push(m);
    }
    if (!burst.length) return false;

    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const ignoreWords = resolveIgnoreWords(
      ((org?.settings as Record<string, unknown> | null) || {}).pausedReplyIgnoreWords,
    );

    const toLook: Array<{ id: string; media: InboundMediaInfo; saved: InboundImageKind | null }> = [];
    for (const m of burst) {
      const media = mediaInfoFromMetadata(m.metadata);
      const item = greetingBurstItem(m.content, media, ignoreWords);
      if (item === 'real') return false;
      if (item === 'skip' || !media) continue;
      const v = (m.metadata as Record<string, unknown> | null)?.[IMAGE_CHECK_META_KEY];
      const saved: InboundImageKind | null =
        v === 'work_related' || v === 'stone_or_work'
          ? 'work_related'
          : v === 'greeting_or_forward' || v === 'other'
            ? v
            : null;
      if (saved && saved !== 'greeting_or_forward') return false;
      toLook.push({ id: m.id, media, saved });
    }
    if (!toLook.length) return false; // stickers alone: leave it to the AI

    for (const p of toLook) {
      let kind = p.saved;
      let note: string | null = null;
      if (!kind) {
        const check = await this.checkInboundImage(organizationId, p.media);
        if (!check) return false; // couldn't look → never drop a possible enquiry
        kind = check.kind;
        note = check.note;
      }
      await this.db
        .update(messages)
        .set({
          metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || ${JSON.stringify({
            [IMAGE_CHECK_META_KEY]: kind,
            ...(note ? { [IMAGE_NOTE_META_KEY]: note } : {}),
            ...(kind === 'greeting_or_forward' ? { [GREETING_IMAGE_META_KEY]: true } : {}),
          })}::jsonb`,
        })
        .where(eq(messages.id, p.id))
        .catch(() => undefined);
      if (kind !== 'greeting_or_forward') return false;
    }
    // A sticker after the card is the burst's last message: flag it too, or the stuck-inbound
    // scanner re-runs the turn for it.
    const rest = burst.filter((m) => !toLook.some((p) => p.id === m.id)).map((m) => m.id);
    if (rest.length) {
      await this.db
        .update(messages)
        .set({
          metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || ${JSON.stringify({
            [GREETING_IMAGE_META_KEY]: true,
          })}::jsonb`,
        })
        .where(inArray(messages.id, rest))
        .catch(() => undefined);
    }
    return true;
  }

  /** Open (or bump) the paused-chat task once the gate said yes. */
  private async createPausedReplyTask(
    params: Parameters<EscalationTaskService['onCustomerReplyWhilePaused']>[0],
    priority: 'urgent' | 'low',
  ): Promise<void> {
    let open = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (!open) {
      await this.onEscalationPaused({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedUserId: params.assignedUserId,
        leadName: params.leadName,
        reason:
          params.reason ||
          'Customer replied while AI paused — agent action needed',
        escalationCategory: params.escalationCategory || null,
        source: 'customer_reply_while_paused',
      });
      open = await this.findOpenTaskAcrossTypes(
        params.organizationId,
        params.leadId,
      );
    }

    // Customer types set to `low` (e.g. suppliers) stay low priority: sourcing work, not a hot sale.
    if (open && open.priority !== priority) {
      if (priority === 'urgent' || open.source === 'customer_reply_while_paused') {
        await this.db
          .update(tasks)
          .set({ priority, updatedAt: new Date() })
          .where(eq(tasks.id, open.id));
        this.emitTaskUpdated(params.organizationId);
      }
    }

    // AI Agent (spec §3.9): the single choke point for text and settled media — the listener owns
    // the member's in-app nudge when their AI Agent is on (rule 12, one owner per event).
    await this.emitCustomerWrote(params);
  }

  /** `assistant.customer_wrote` with the chat's latest customer message (text or media kind). */
  private async emitCustomerWrote(
    params: Parameters<EscalationTaskService['onCustomerReplyWhilePaused']>[0],
  ): Promise<void> {
    if (!this.events) return;
    try {
      const [last] = await this.db
        .select({ id: messages.id, content: messages.content, metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, params.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const meta = last?.metadata as Record<string, unknown> | null;
      const kind = customerMessageKind(meta?.mediaType as string | undefined);
      const text = customerMessageText(last?.content, meta?.transcript);
      const evt: AssistantCustomerWroteEvent = {
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        messageId: last?.id ?? null,
        text,
        kind,
        assignedUserId: params.assignedUserId ?? null,
      };
      this.events.emit(ASSISTANT_CUSTOMER_WROTE_EVENT, evt);
    } catch (err) {
      this.logger.warn(`customer_wrote emit failed for ${params.conversationId}: ${err}`);
    }
  }

  /** Stop labels / ignored type / low-signal message / image check gate for paused-chat tasks. */
  private async pausedReplyGate(
    organizationId: string,
    conversationId: string,
    /** The triggering message when it is not saved yet; otherwise the latest saved one is read. */
    incoming?: { content: string | null; media?: InboundMediaInfo },
  ): Promise<PausedReplyDecision> {
    const [conv] = await this.db
      .select({
        labels: conversations.labels,
        aiPauseReason: conversations.aiPauseReason,
        leadId: conversations.activeLeadId,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    const typeReplyTask = await customerTypeReplyTaskForLead(this.db, organizationId, conv?.leadId);
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    let content: string | null | undefined;
    let media: InboundMediaInfo | undefined;
    let savedMessageId: string | null = null;
    let savedCreatedAt: Date | null = null;
    let savedVerdict: InboundImageKind | null = null;
    if (incoming) {
      content = incoming.content;
      media = incoming.media;
    } else {
      const [last] = await this.db
        .select({
          id: messages.id,
          content: messages.content,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      content = last?.content;
      media = mediaInfoFromMetadata(last?.metadata);
      savedMessageId = last?.id ?? null;
      savedCreatedAt = last?.createdAt ?? null;
      const v = (last?.metadata as Record<string, unknown> | null)?.[IMAGE_CHECK_META_KEY];
      savedVerdict =
        v === 'work_related' || v === 'stone_or_work' /* saved before the rename */
          ? 'work_related'
          : v === 'greeting_or_forward' || v === 'other'
            ? v
            : null;
    }

    const orgSettings = (org?.settings as Record<string, unknown> | null) || {};
    const ackTaskOnlyAfterQuestion = resolveAckTaskOnlyAfterQuestion(orgSettings.ackTaskOnlyAfterQuestion);
    // Only an acknowledgement ("ok", "ha ji") needs our last message: did we ask something?
    const lastOutbound =
      ackTaskOnlyAfterQuestion && !media && isPlainAcknowledgement(content)
        ? await this.lastOutboundForAck(organizationId, conversationId, savedCreatedAt)
        : null;
    const decision = decidePausedReplyTask({
      chatLabels: conv?.labels,
      stopLabels: cleanStopLabels(orgSettings.aiStopLabels),
      ignoreWords: resolveIgnoreWords(orgSettings.pausedReplyIgnoreWords),
      typeReplyTask,
      pauseReason: conv?.aiPauseReason,
      lastCustomerMessage: content,
      media,
      ackTaskOnlyAfterQuestion,
      lastOutbound,
    });
    if (!decision.create || !decision.needsImageCheck || !media) {
      const { needsImageCheck: _ignored, ...plain } = decision;
      return plain;
    }
    const check = savedVerdict ? null : await this.checkInboundImage(organizationId, media);
    const kind = savedVerdict ?? check?.kind ?? null;
    // Keep the verdict on the message: later backfills and re-runs read it instead of paying again.
    // The note ("good morning card with Ganesh ji") lets the task brief say what the photo shows.
    if (check && savedMessageId) {
      await this.db
        .update(messages)
        .set({
          metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || ${JSON.stringify({
            [IMAGE_CHECK_META_KEY]: check.kind,
            ...(check.note ? { [IMAGE_NOTE_META_KEY]: check.note } : {}),
            // Same flag as the AI-active greeting check: the stuck-inbound scanner leaves it alone.
            ...(check.kind === 'greeting_or_forward' ? { [GREETING_IMAGE_META_KEY]: true } : {}),
          })}::jsonb`,
        })
        .where(eq(messages.id, savedMessageId))
        .catch(() => undefined);
    }
    return applyImageVerdict(decision, kind);
  }

  /**
   * Our newest outbound message before the customer's message, of any kind: a person's or the
   * AI's reply, a template, follow-up or broadcast (a "yes" to our template question is an
   * answer). Failed sends and internal notes are skipped. A template counts its quick-reply
   * buttons (from the message or the saved template). Null when there is none.
   */
  private async lastOutboundForAck(
    organizationId: string,
    conversationId: string,
    before: Date | null,
  ): Promise<LastOutboundForAck | null> {
    const rows = await this.db
      .select({ content: messages.content, metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          inArray(messages.senderType, ['user', 'ai', 'system']),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          ...(before ? [lt(messages.createdAt, before)] : []),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(10);
    const row = rows.find(
      (r) => textOf((r.metadata as Record<string, unknown> | null)?.deliveryStatus).toLowerCase() !== 'failed',
    );
    if (!row) return null;
    const meta = (row.metadata as Record<string, unknown> | null) || {};
    let hasQuickReply =
      hasQuickReplyButton(meta.buttons) ||
      hasQuickReplyButton(meta.templateButtons) ||
      hasQuickReplyButton(meta.quickReplies);
    const templateName = typeof meta.templateName === 'string' ? meta.templateName.trim() : '';
    if (!hasQuickReply && templateName) {
      const templates = await this.db
        .select({ buttons: whatsappTemplates.buttons })
        .from(whatsappTemplates)
        .where(
          and(
            eq(whatsappTemplates.organizationId, organizationId),
            eq(whatsappTemplates.name, templateName),
          ),
        )
        .limit(5)
        .catch(() => [] as { buttons: unknown }[]);
      hasQuickReply = templates.some((t) => hasQuickReplyButton(t.buttons));
    }
    return { text: row.content ?? null, hasQuickReply };
  }

  /**
   * A photo / video arrived before its download finished, so it could not be looked at yet.
   * Park the task decision; onInboundMediaSettled finishes it. No Redis → decide now (task made).
   */
  private async deferUntilMediaSettles(
    conversationId: string,
    pending:
      | { kind: 'paused'; params: Parameters<EscalationTaskService['onCustomerReplyWhilePaused']>[0] }
      | { kind: 'human_owned'; params: Omit<Parameters<EscalationTaskService['onHumanOwnedActivity']>[0], 'messageContent' | 'messageMedia'> },
  ): Promise<void> {
    if (!this.redis) {
      if (pending.kind === 'paused') {
        await this.createPausedReplyTask(pending.params, 'urgent');
      } else {
        await this.onHumanOwnedActivity(pending.params);
      }
      return;
    }
    await this.redis.set(
      `${MEDIA_DEFER_KEY}:${conversationId}`,
      JSON.stringify(pending),
      MEDIA_DEFER_TTL_SECONDS,
    );
    await this.redis.hset(MEDIA_DEFER_INDEX_KEY, conversationId, String(Date.now()));
    // Paused chats: the message is already saved and its download may have finished while we
    // were deciding — then no settled event is coming, so finish now. (Manual-number messages
    // are not saved yet at this point; their ingest is queued after the save.)
    if (pending.kind === 'paused') {
      const [latest] = await this.db
        .select({ id: messages.id, metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const meta = (latest?.metadata || {}) as Record<string, unknown>;
      if (latest && meta.mediaIngestPending !== true) {
        await this.onInboundMediaSettled({
          organizationId: pending.params.organizationId,
          conversationId,
          messageId: latest.id,
        });
      }
    }
  }

  /**
   * Media ingest finished (stored, skipped or failed) for an inbound message. If a paused-chat /
   * manual-number task decision was waiting on it, decide now: the gate reads the stored photo.
   * A failed download leaves nothing to look at, so the gate makes the task.
   */
  @OnEvent(INBOUND_MEDIA_SETTLED_EVENT, { async: true })
  async onInboundMediaSettled(evt: {
    organizationId: string;
    conversationId: string;
    messageId: string;
  }): Promise<void> {
    try {
      if (!this.redis) return;
      const key = `${MEDIA_DEFER_KEY}:${evt.conversationId}`;
      const raw = await this.redis.get(key);
      if (!raw) return;
      // Only the customer's latest message decides; an older photo finishing late does not.
      const [latest] = await this.db
        .select({ id: messages.id, content: messages.content, metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, evt.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      if (!latest || latest.id !== evt.messageId) return;
      // Whoever deletes the key owns the decision (another instance or the sweep may race us).
      if (!(await this.redis.del(key))) return;
      await this.redis.hdel(MEDIA_DEFER_INDEX_KEY, evt.conversationId);
      const pending = JSON.parse(raw) as
        | { kind: 'paused'; params: Parameters<EscalationTaskService['onCustomerReplyWhilePaused']>[0] }
        | { kind: 'human_owned'; params: Parameters<EscalationTaskService['onHumanOwnedActivity']>[0] };
      if (pending.kind === 'paused') {
        await this.onCustomerReplyWhilePaused(pending.params);
      } else {
        await this.onHumanOwnedActivity({
          ...pending.params,
          messageContent: latest.content,
          messageMedia: { ...mediaInfoFromMetadata(latest.metadata), pending: false },
        });
      }
    } catch (err) {
      this.logger.warn(`Deferred paused-reply task decision failed: ${err}`);
    }
  }

  /**
   * Parked decisions whose download never settled (settled event lost on a restart, ingest
   * stuck): after MEDIA_DEFER_MAX_WAIT_MS make the task without looking at the picture.
   */
  async sweepStaleMediaDefers(): Promise<void> {
    if (!this.redis) return;
    try {
      const index = await this.redis.getClient().hgetall(MEDIA_DEFER_INDEX_KEY);
      const cutoff = Date.now() - MEDIA_DEFER_MAX_WAIT_MS;
      for (const [conversationId, parkedAt] of Object.entries(index || {})) {
        if (Number(parkedAt) > cutoff) continue;
        await this.redis.hdel(MEDIA_DEFER_INDEX_KEY, conversationId);
        const key = `${MEDIA_DEFER_KEY}:${conversationId}`;
        const raw = await this.redis.get(key);
        if (!raw || !(await this.redis.del(key))) continue; // already decided
        try {
          const pending = JSON.parse(raw) as
            | { kind: 'paused'; params: Parameters<EscalationTaskService['onCustomerReplyWhilePaused']>[0] }
            | { kind: 'human_owned'; params: Parameters<EscalationTaskService['onHumanOwnedActivity']>[0] };
          if (pending.kind === 'paused') {
            await this.createPausedReplyTask(pending.params, 'urgent');
          } else {
            // No messageContent → the gate is skipped and the task is made.
            await this.onHumanOwnedActivity(pending.params);
          }
        } catch (err) {
          this.logger.warn(`Stale media defer for ${conversationId} failed: ${err}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Media defer sweep failed: ${err}`);
    }
  }

  /** Recent verdicts by image hash: one forwarded card reaches many chats in a morning. */
  private readonly imageVerdictCache = new Map<string, { kind: InboundImageKind; note: string | null }>();

  private async classifyInboundImage(
    organizationId: string,
    media: InboundMediaInfo,
  ): Promise<InboundImageKind | null> {
    return (await this.checkInboundImage(organizationId, media))?.kind ?? null;
  }

  /**
   * Look at a customer photo / video thumbnail: stone or work vs. a forwarded greeting.
   * Returns null when it can't be checked (no Gemini key, spend cap, fetch/model error) —
   * callers then create the task, so a real enquiry is never dropped.
   */
  private async checkInboundImage(
    organizationId: string,
    media: InboundMediaInfo,
  ): Promise<{ kind: InboundImageKind; note: string | null } | null> {
    try {
      let mimeType = 'image/jpeg';
      let base64 = '';
      const imageRef = media.imageRef || '';
      const dataUrl = /^data:([^;]+);base64,(.*)$/s.exec(imageRef);
      if (media.storageKey) {
        const storage = this.moduleRef?.get(StorageService, { strict: false });
        const obj = storage ? await storage.readObject(media.storageKey) : null;
        const buf = obj?.buffer ?? (obj?.path ? await readFile(obj.path) : null);
        if (buf?.length && (obj?.mimeType || '').startsWith('image/')) {
          mimeType = obj!.mimeType;
          base64 = buf.toString('base64');
        }
      }
      if (base64) {
        // stored copy loaded above
      } else if (dataUrl) {
        mimeType = dataUrl[1];
        base64 = dataUrl[2];
      } else if (/^https?:\/\//i.test(imageRef)) {
        const res = await fetch(imageRef, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return null;
        mimeType = (res.headers.get('content-type') || mimeType).split(';')[0];
        if (!mimeType.startsWith('image/')) return null;
        base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
      } else {
        return null;
      }
      if (!base64) return null;

      // Per org: the verdict depends on what that business sells.
      const key = `${organizationId}:${createHash('sha1').update(base64).digest('hex')}`;
      const hit = this.imageVerdictCache.get(key);
      if (hit) return hit;

      const ai = this.moduleRef?.get(AiCoreService, { strict: false });
      if (!ai) return null;
      const [business] = await this.db
        .select({
          companyName: businessProfiles.companyName,
          industry: businessProfiles.industry,
          description: businessProfiles.description,
        })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, organizationId))
        .limit(1);
      const out = await ai.generateStructuredFromMedia(
        organizationId,
        'paused_reply_image_check',
        buildInboundImagePrompt(business),
        [{ mimeType, base64 }],
        {
          kind: 'work_related | greeting_or_forward | other',
          reason: 'a few words on what the photo shows',
        },
      );
      const raw = (out.kind || '').trim().toLowerCase();
      const kind: InboundImageKind =
        raw === 'greeting_or_forward' ? 'greeting_or_forward' : raw === 'other' ? 'other' : 'work_related';
      const note = (out.reason || '').trim().slice(0, 160) || null;
      if (this.imageVerdictCache.size > 1000) this.imageVerdictCache.clear();
      this.imageVerdictCache.set(key, { kind, note });
      return { kind, note };
    } catch (err) {
      this.logger.warn(`Paused-reply image check failed (task will be created): ${err}`);
      return null;
    }
  }

  async onLeadReassign(params: {
    organizationId: string;
    leadId: string;
    conversationId?: string | null;
    newAssigneeId: string | null;
    previousAssigneeId?: string | null;
    newAssigneeName: string;
    previousAssigneeName?: string | null;
    leadName?: string | null;
    /**
     * Manual handoff: close open agent tasks and open a fresh one for the
     * new assignee. System escalation / AI-paused threads must pass false
     * (or rely on auto-detect below) so the escalation task stays open.
     */
    replaceOpenTasks?: boolean;
  }): Promise<void> {
    let conversationId = params.conversationId ?? null;
    let leadName = (params.leadName || '').trim();
    if (!conversationId || !leadName) {
      const [lead] = await this.db
        .select({
          conversationId: leads.conversationId,
          name: leads.name,
        })
        .from(leads)
        .where(eq(leads.id, params.leadId))
        .limit(1);
      conversationId = conversationId ?? lead?.conversationId ?? null;
      if (!leadName) leadName = (lead?.name || '').trim() || 'Lead';
    }

    if (params.previousAssigneeId === params.newAssigneeId) {
      await writeSyncedAssignees(this.db, {
        leadId: params.leadId,
        conversationId,
        assignee: params.newAssigneeId,
      });
      return;
    }

    // System escalate (and any assignee move while AI is paused) must keep
    // the open escalation/follow-up task — only move ownership.
    let replaceOpenTasks = params.replaceOpenTasks !== false;
    if (replaceOpenTasks && conversationId) {
      const [conv] = await this.db
        .select({ aiStatus: conversations.aiStatus })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      if (
        conv?.aiStatus === 'paused_by_system' ||
        conv?.aiStatus === 'paused_by_human'
      ) {
        replaceOpenTasks = false;
      }
    }

    if (!replaceOpenTasks) {
      await writeSyncedAssignees(this.db, {
        leadId: params.leadId,
        conversationId,
        assignee: params.newAssigneeId,
      });

      const from = params.previousAssigneeName || 'Unassigned';
      const to = params.newAssigneeId
        ? params.newAssigneeName || 'Agent'
        : 'Unassigned';
      await this.logTaskActivity(params.organizationId, params.leadId, {
        type: 'task_reassigned',
        description: `Task assignee synced from ${from} → ${to} (escalation/active pause — tasks kept open)`,
        metadata: {
          previousAssigneeId: params.previousAssigneeId,
          newAssigneeId: params.newAssigneeId,
          conversationId,
          replaceOpenTasks: false,
        },
      });
      this.emitTaskUpdated(params.organizationId);
      if (params.newAssigneeId) {
        await this.notifyLeadAssigned({
          organizationId: params.organizationId,
          userId: params.newAssigneeId,
          leadId: params.leadId,
          leadName,
          conversationId,
        });
      }
      return;
    }

    // Close existing open agent/escalation tasks while they still show the
    // previous owner, then sync lead/conversation, then open fresh work.
    await this.completeOpenTask(params.organizationId, params.leadId, {
      reason: 'lead_reassigned',
      excludeSources: [OPERATIONS_SOURCE, OWNER_CREATED_SOURCE],
    });

    await writeSyncedAssignees(this.db, {
      leadId: params.leadId,
      conversationId,
      assignee: params.newAssigneeId,
      syncOpenTasks: false,
    });

    const from = params.previousAssigneeName || 'Unassigned';
    const to = params.newAssigneeId
      ? params.newAssigneeName || 'Agent'
      : 'Unassigned';
    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_reassigned',
      description: params.newAssigneeId
        ? `Lead reassigned from ${from} → ${to}; previous tasks closed, new task opened`
        : `Lead unassigned from ${from}; open tasks closed`,
      metadata: {
        previousAssigneeId: params.previousAssigneeId,
        newAssigneeId: params.newAssigneeId,
        conversationId,
        replaceOpenTasks: true,
      },
    });

    if (
      params.newAssigneeId &&
      !(await this.isWonOrLost(params.organizationId, params.leadId)) &&
      !(await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, conversationId, 'lead_reassign', {
        vendorOnly: true,
      }))
    ) {
      const sla = await this.loadSla(params.organizationId);
      const dueAt = new Date(
        Date.now() + sla.noAgentReplyMinutes * 60 * 1000,
      );
      const title = `Follow up: ${leadName} — assigned to you`;

      const [task] = await this.db
        .insert(tasks)
        .values({
          organizationId: params.organizationId,
          leadId: params.leadId,
          conversationId,
          assignedToId: params.newAssigneeId,
          title,
          description: `Lead reassigned from ${from}. Previous open tasks on this lead were closed.`,
          status: 'todo',
          priority: 'high',
          taskType: WORKPLACE_TASK_TYPE,
          source: 'lead_reassign',
          dueAt,
          metadata: {
            previousAssigneeId: params.previousAssigneeId ?? null,
            reassignedAt: new Date().toISOString(),
          },
        })
        .returning();

      await this.logTaskActivity(params.organizationId, params.leadId, {
        type: 'task_created',
        description: `Reassign task created for ${to} — due ${dueAt.toLocaleString()}`,
        metadata: { taskId: task.id, source: 'lead_reassign' },
      });

      await this.generateAndAttachBrief({
        taskId: task.id,
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: conversationId || '',
        leadName,
        reason: `Lead reassigned from ${from}`,
        taskKind: 'human_owned',
      });

      await this.notifyLeadAssigned({
        organizationId: params.organizationId,
        userId: params.newAssigneeId,
        leadId: params.leadId,
        leadName,
        conversationId,
        taskId: task.id,
        content: `A follow-up task was opened for lead "${leadName}".`,
      });
    } else if (params.newAssigneeId) {
      await this.notifyLeadAssigned({
        organizationId: params.organizationId,
        userId: params.newAssigneeId,
        leadId: params.leadId,
        leadName,
        conversationId,
      });
    }

    this.emitTaskUpdated(params.organizationId);
  }

  /**
   * Safety net for every task-closing path (owner rule: a worked task must never stay open). Closes
   * an open lead task when, after it was created, a person worked the lead: a real chat reply on any
   * of the lead's chats / channels / clients (app, phone WhatsApp, Business Suite echo), a connected
   * call, an internal note by a person, or the assignee's own lead update (stage, details, lead type,
   * tags, products, note, call log). Automated sends (our AI, follow-ups, Meta AI) and other people's
   * edits never count. Not touched: tasks due on a later day (org day), operations tasks, tasks
   * without a lead, tasks older than 120 days.
   */
  async sweepWorkedTasks(opts: { recentMinutes?: number } = {}): Promise<number> {
    // Quick mode: only leads with a chat message or a call (record) in the last few minutes.
    const recentLeads = opts.recentMinutes
      ? sql`AND t.lead_id IN (
          SELECT c.active_lead_id FROM conversations c
          WHERE c.last_message_at > now() - make_interval(mins => ${opts.recentMinutes})
            AND c.active_lead_id IS NOT NULL
          UNION
          SELECT l.id FROM conversations c JOIN leads l ON l.conversation_id = c.id
          WHERE c.last_message_at > now() - make_interval(mins => ${opts.recentMinutes})
          UNION
          SELECT coalesce(e.corrected_lead_id, e.lead_id) FROM agent_phone_call_events e
          WHERE e.updated_at > now() - make_interval(mins => ${opts.recentMinutes})
            AND e.duration_seconds > 0
        )`
      : sql``;
    const rows = (await this.db.execute(sql`
      WITH open_tasks AS (
        SELECT t.id, t.organization_id, t.lead_id, t.created_at, t.due_at, t.title, t.assigned_to_id,
               coalesce(
                 (SELECT z.name FROM pg_timezone_names z
                   WHERE z.name = coalesce(o.settings->>'timezone', o.settings->'businessHours'->>'timezone')),
                 'Asia/Kolkata'
               ) AS tz
        FROM tasks t
        JOIN organizations o ON o.id = t.organization_id
        WHERE t.status IN ('todo', 'in_progress', 'blocked')
          AND t.deleted_at IS NULL
          AND t.lead_id IS NOT NULL
          AND coalesce(t.source, '') <> ${OPERATIONS_SOURCE}
          AND t.created_at > now() - interval '120 days'
          ${recentLeads}
      ),
      due_now AS (
        SELECT * FROM open_tasks
        WHERE due_at IS NULL
           OR (due_at AT TIME ZONE tz)::date <= (now() AT TIME ZONE tz)::date
      ),
      worked AS (
        SELECT d.id, d.organization_id, d.lead_id, d.title,
          (SELECT min(a.created_at) FROM lead_activities a
            WHERE a.lead_id = d.lead_id AND a.created_at > d.created_at + interval '1 minute'
              AND a.performed_by_id = d.assigned_to_id
              AND a.type IN ('stage_change', 'lead_updated', 'lead_type_change', 'label_change',
                             'note_added', 'product_interest_updated', 'call')) AS updated_at,
          (SELECT min(m.created_at) FROM messages m
            WHERE m.conversation_id = ANY (ARRAY(
                SELECT c.id FROM conversations c WHERE c.active_lead_id = d.lead_id
                UNION
                SELECT l.conversation_id FROM leads l WHERE l.id = d.lead_id AND l.conversation_id IS NOT NULL
              ))
              AND m.sender_type = 'user' AND m.deleted_at IS NULL
              AND m.created_at > d.created_at + interval '30 seconds'
              AND (m.metadata ? 'sentBy')
              AND m.metadata->>'sentBy' NOT IN ('system', 'system_agent')
              AND coalesce(m.metadata->>'client', '') NOT IN ('system', 'system_agent')
              AND coalesce(m.metadata->>'metaAiGenerated', 'false') <> 'true') AS acted_at,
          (SELECT min(e.called_at) FROM agent_phone_call_events e
            WHERE e.organization_id = d.organization_id
              AND coalesce(e.corrected_lead_id, e.lead_id) = d.lead_id
              AND e.duration_seconds > 0 AND e.direction IN ('incoming', 'outgoing')
              AND e.called_at > d.created_at) AS called_at
        FROM due_now d
      )
      SELECT id, organization_id, lead_id, title, acted_at, called_at, updated_at
      FROM worked
      WHERE acted_at IS NOT NULL OR called_at IS NOT NULL OR updated_at IS NOT NULL
      LIMIT 300
    `)) as unknown as Array<{
      id: string;
      organization_id: string;
      lead_id: string;
      title: string;
      acted_at: Date | string | null;
      called_at: Date | string | null;
      updated_at: Date | string | null;
    }>;
    if (rows.length === 0) return 0;

    const orgs = new Set<string>();
    for (const r of rows) {
      // The earliest piece of work closes it: reply, connected call, or the assignee's own lead update.
      const evidence = (
        [
          ['agent_replied', r.acted_at],
          ['agent_called', r.called_at],
          ['agent_updated', r.updated_at],
        ] as Array<[TaskCompletedReason, Date | string | null]>
      )
        .filter(([, at]) => at)
        .map(([why, at]) => [why, new Date(at as string)] as const)
        .sort((a, b) => a[1].getTime() - b[1].getTime());
      if (!evidence.length) continue;
      const [reason, completedAt] = evidence[0];
      const byCall = reason === 'agent_called';
      const [done] = await this.db
        .update(tasks)
        .set({ status: 'done', completedAt, completedReason: reason, updatedAt: new Date() })
        .where(and(eq(tasks.id, r.id), inArray(tasks.status, [...OPEN_STATUSES])))
        .returning();
      if (!done) continue;
      orgs.add(r.organization_id);
      await this.logTaskActivity(r.organization_id, r.lead_id, {
        type: 'task_completed',
        description: `Task "${r.title}" completed — ${byCall ? 'agent called the customer' : reason === 'agent_updated' ? 'agent updated the lead' : 'agent replied'}`,
        metadata: { taskId: r.id, reason, via: 'worked_sweep' },
      });
      await this.materializeNextOccurrence(done).catch((err) => {
        this.logger.warn(`Failed to materialize next occurrence for task ${r.id}: ${err?.message || err}`);
      });
    }
    for (const org of orgs) this.emitTaskUpdated(org);
    return rows.length;
  }

  /**
   * One "task due" push per owner / MCP task when its due time arrives. Claims rows atomically
   * (metadata.dueReminderSentAt) so restarts or replicas never send twice. Only tasks that fell due
   * in the last 2 hours — not the backlog of old overdue tasks — and not tasks created already due
   * (the "New task" push covered those).
   */
  async sendDueTaskReminders(): Promise<number> {
    const claimed = (await this.db.execute(sql`
      UPDATE tasks t
      SET metadata = coalesce(t.metadata, '{}'::jsonb)
        || jsonb_build_object('dueReminderSentAt', to_jsonb(now()))
      WHERE t.id IN (
        SELECT id FROM tasks
        WHERE task_type = ${WORKPLACE_TASK_TYPE}
          AND source = ${OWNER_CREATED_SOURCE}
          AND status IN ('todo', 'in_progress', 'blocked')
          AND deleted_at IS NULL
          AND assigned_to_id IS NOT NULL
          AND due_at <= now()
          AND due_at > now() - interval '2 hours'
          AND due_at > created_at + interval '5 minutes'
          AND NOT (coalesce(metadata, '{}'::jsonb) ? 'dueReminderSentAt')
        ORDER BY due_at
        LIMIT 200
        FOR UPDATE SKIP LOCKED
      )
      RETURNING t.id, t.organization_id, t.title, t.assigned_to_id, t.lead_id,
        t.conversation_id, t.priority, t.due_at
    `)) as unknown as Array<{
      id: string;
      due_at: Date | string;
      organization_id: string;
      title: string;
      assigned_to_id: string;
      lead_id: string | null;
      conversation_id: string | null;
      priority: string | null;
    }>;
    for (const t of claimed) {
      void this.domainEvents?.taskOverdue({ organizationId: t.organization_id, taskId: t.id, dueAt: t.due_at, leadId: t.lead_id, taskType: WORKPLACE_TASK_TYPE, priority: t.priority, assignedToId: t.assigned_to_id });
      try {
        await this.notificationsService.createNotification(
          t.organization_id,
          t.assigned_to_id,
          t.priority === 'urgent' ? 'Urgent task due now' : 'Task due now',
          t.title,
          'task_due',
          {
            taskId: t.id,
            leadId: t.lead_id || null,
            conversationId: t.conversation_id || null,
          },
        );
      } catch (err) {
        this.logger.warn(`Due reminder for task ${t.id} failed: ${err}`);
      }
    }
    return claimed.length;
  }

  /**
   * Owner rule: a task linked to a lead has the same owner as the lead and its chat. When a lead
   * task is given to someone else, the lead + chat (and its other open tasks) move with it.
   */
  private async syncLeadOwnerToTaskAssignee(
    organizationId: string,
    leadId: string,
    assigneeId: string,
    taskType?: string | null,
  ): Promise<void> {
    // Vendor suite: a task on a vendor / supplier (or a vendor outreach task) never moves the vendor
    // lead's owner — asking a vendor for rates does not make the agent its owner.
    if (taskType === VENDOR_OUTREACH_TASK_TYPE) return;
    if ((await isVendorOrStopLabelled(this.db, organizationId, { leadId })).vendor) return;
    const [lead] = await this.db
      .select({
        assignedUserId: leads.assignedUserId,
        conversationId: leads.conversationId,
        name: leads.name,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    if (!lead || lead.assignedUserId === assigneeId) return;
    const names = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, [assigneeId, ...(lead.assignedUserId ? [lead.assignedUserId] : [])]));
    const nameOf = (id: string | null) => names.find((u) => u.id === id)?.name || null;
    await this.onLeadReassign({
      organizationId,
      leadId,
      conversationId: lead.conversationId,
      newAssigneeId: assigneeId,
      previousAssigneeId: lead.assignedUserId,
      newAssigneeName: nameOf(assigneeId) || 'Agent',
      previousAssigneeName: nameOf(lead.assignedUserId),
      leadName: lead.name,
      replaceOpenTasks: false,
    });
  }

  /** Push + in-app notification to the assignee of an owner / MCP task. Never fails the caller. */
  private async notifyTaskAssigned(
    organizationId: string,
    task: {
      id: string;
      title: string;
      assignedToId: string | null;
      leadId: string | null;
      conversationId: string | null;
      dueAt: Date | null;
      priority: string | null;
    },
  ): Promise<void> {
    if (!task.assignedToId) return;
    try {
      const timeZone = await loadOrgTimezone(this.db, organizationId);
      const due = task.dueAt
        ? task.dueAt.toLocaleString('en-IN', {
            timeZone,
            day: 'numeric',
            month: 'short',
            hour: 'numeric',
            minute: '2-digit',
          })
        : null;
      await this.notificationsService.createNotification(
        organizationId,
        task.assignedToId,
        task.priority === 'urgent' ? 'Urgent task for you' : 'New task for you',
        `${task.title}${due ? ` — due ${due}` : ''}`,
        'task_due',
        {
          taskId: task.id,
          leadId: task.leadId || null,
          conversationId: task.conversationId || null,
        },
      );
    } catch (err) {
      this.logger.warn(`Failed to notify assignee of task ${task.id}: ${err}`);
    }
  }

  async notifyLeadAssigned(params: {
    organizationId: string;
    userId: string;
    leadId: string;
    leadName: string;
    conversationId?: string | null;
    taskId?: string | null;
    content?: string;
  }): Promise<void> {
    try {
      await this.notificationsService.createNotification(
        params.organizationId,
        params.userId,
        'Lead assigned to you',
        params.content || `"${params.leadName}" is now assigned to you.`,
        'lead_assigned',
        {
          leadId: params.leadId,
          conversationId: params.conversationId || null,
          taskId: params.taskId || null,
        },
      );
    } catch (err) {
      this.logger.warn(
        `Failed to notify new assignee for lead ${params.leadId}: ${err}`,
      );
    }
  }

  private appendLeadConversationFilters(
    organizationId: string,
    listConditions: any[],
    filters: {
      escalationCategory?: string;
      leadSegmentId?: string;
      originInstanceId?: string;
      whatsappInstanceId?: string;
      channel?: string;
      phoneCountryCode?: string;
      leadSource?: string;
      campaignId?: string;
    },
  ) {
    // Every filter takes a CSV list: values of one filter OR together, filters AND together.
    const values = (raw?: string) =>
      parseCsvQueryParam(raw).filter((v) => v.toLowerCase() !== 'all');

    // Vendor outreach campaign (CSV of campaign ids).
    const campaignIds = values(filters.campaignId);
    if (campaignIds.length) {
      listConditions.push(
        and(
          eq(tasks.taskType, VENDOR_OUTREACH_TASK_TYPE),
          sql`${tasks.metadata}->>'campaignId' IN (${sql.join(
            campaignIds.map((v) => sql`${v}`),
            sql`, `,
          )})`,
        ),
      );
    }
    const inList = (expr: any, list: string[]) =>
      sql`${expr} IN (${sql.join(
        list.map((v) => sql`${v}`),
        sql`, `,
      )})`;
    const indiaMartSql = sql`(
      (${leads.tags}::jsonb ? 'indiamart')
      OR EXISTS (
        SELECT 1 FROM indiamart_leads il
        WHERE il.lead_id = ${leads.id}
          AND il.organization_id = ${organizationId}
      )
    )`;

    const escalationCategories = values(filters.escalationCategory);
    if (escalationCategories.length) {
      listConditions.push(inList(tasks.escalationCategory, escalationCategories));
    }

    const leadSegmentIds = values(filters.leadSegmentId);
    if (leadSegmentIds.length) {
      listConditions.push(inList(leads.segmentId, leadSegmentIds));
    }

    const originInstanceIds = values(filters.originInstanceId);
    if (originInstanceIds.length) {
      const convIdExpr = sql`COALESCE(${conversations.id}, ${leads.conversationId})`;
      const parts = originInstanceIds.map((originInstanceId) => {
        if (originInstanceId === 'indiamart') {
          return sql`(${indiaMartSql} OR ${effectiveLeadSourceSql(leads.source)} = 'indiamart')`;
        }
        if (isNonChannelLeadSource(originInstanceId)) {
          return sql`(${leads.id} IS NOT NULL AND ${effectiveLeadSourceSql(leads.source)} = ${originInstanceId})`;
        }
        if (originInstanceId === 'instagram' || originInstanceId === 'messenger') {
          return sql`(
            COALESCE(${leads.aiMemory}->>'origin_channel', '') = ${originInstanceId}
            OR EXISTS (
              SELECT 1
              FROM ${leadOriginMessagesSubquery(organizationId)} o
              WHERE o.conversation_id = ${convIdExpr}
                AND COALESCE(o.origin_channel, '') = ${originInstanceId}
            )
          )`;
        }
        return sql`EXISTS (
          SELECT 1
          FROM ${leadOriginMessagesSubquery(organizationId)} o
          WHERE o.conversation_id = ${convIdExpr}
            AND o.origin_instance = ${originInstanceId}
        )`;
      });
      listConditions.push(parts.length === 1 ? parts[0] : or(...parts)!);
    }

    // Where the lead came from (leads.source); IndiaMART also matches older tagged leads.
    const leadSources = values(filters.leadSource).map((v) => v.toLowerCase());
    if (leadSources.length) {
      const parts: any[] = [inList(effectiveLeadSourceSql(leads.source), leadSources)];
      if (leadSources.includes('indiamart')) parts.push(indiaMartSql);
      listConditions.push(and(isNotNull(leads.id), or(...parts))!);
    }

    const whatsappInstanceIds = values(filters.whatsappInstanceId);
    if (whatsappInstanceIds.length) {
      listConditions.push(
        inList(
          sql`(
            SELECT m.metadata->>'providerInstanceId'
            FROM messages m
            WHERE m.conversation_id = COALESCE(${conversations.id}, ${leads.conversationId})
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          )`,
          whatsappInstanceIds,
        ),
      );
    }

    const channels = values(filters.channel).map((c) => c.toLowerCase());
    if (channels.length) {
      listConditions.push(
        inList(
          sql`COALESCE(
            (
              SELECT m.metadata->>'channel'
              FROM messages m
              WHERE m.conversation_id = COALESCE(${conversations.id}, ${leads.conversationId})
                AND m.deleted_at IS NULL
              ORDER BY m.created_at DESC
              LIMIT 1
            ),
            'whatsapp'
          )`,
          channels,
        ),
      );
    }

    if (filters.phoneCountryCode) {
      const phoneExpr = sql`COALESCE(${leads.phone}, ${conversations.customerPhone})`;
      const codeExpr = phoneCallingCodeSql(phoneExpr);
      const codes = parseCsvQueryParam(filters.phoneCountryCode);
      const hasMissing = codes.includes(MISSING_FILTER_VALUE);
      const rest = codes.filter((c) => c !== MISSING_FILTER_VALUE);
      const codeParts: any[] = [];
      if (hasMissing) codeParts.push(sql`${codeExpr} IS NULL`);
      if (rest.length === 1) codeParts.push(sql`${codeExpr} = ${rest[0]}`);
      else if (rest.length > 1) {
        codeParts.push(
          sql`${codeExpr} IN (${sql.join(
            rest.map((c) => sql`${c}`),
            sql`, `,
          )})`,
        );
      }
      if (codeParts.length === 1) listConditions.push(codeParts[0]);
      else if (codeParts.length > 1) listConditions.push(or(...codeParts)!);
    }
  }

  async getSummary(
    organizationId: string,
    userId: string,
    role: string,
    type?: string,
    filters?: TaskSummaryFilters,
  ): Promise<TaskSummary> {
    const compute = () =>
      this.computeSummary(organizationId, userId, role, type, filters);
    if (!this.redis) return compute();
    const redis = this.redis;
    // Version is bumped on every task change here, so a refetch after task:updated misses.
    const version =
      (await redis
        .get(this.summaryVersionKey(organizationId))
        .catch(() => null)) || '0';
    const scope = createHash('sha1')
      .update(JSON.stringify([userId, role, type ?? null, filters ?? {}]))
      .digest('hex')
      .slice(0, 16);
    return swrCache(
      redis,
      `${SUMMARY_CACHE_PREFIX}${organizationId}:${version}:${scope}`,
      SUMMARY_SWR,
      compute,
    );
  }

  private summaryVersionKey(organizationId: string): string {
    return taskSummaryVersionKey(organizationId);
  }

  /** Callers outside this service that change tasks can call this before emitting task:updated. */
  invalidateSummaryCache(organizationId: string): void {
    this.redis
      ?.set(
        this.summaryVersionKey(organizationId),
        `${Date.now()}`,
        // Outlives every cached entry so an expired version never revives old ones.
        24 * 60 * 60,
      )
      .catch((err) =>
        this.logger.warn(`Task summary cache bump failed: ${err?.message || err}`),
      );
  }

  private async computeSummary(
    organizationId: string,
    userId: string,
    role: string,
    type?: string,
    filters?: TaskSummaryFilters,
  ): Promise<TaskSummary> {
    const teamScope = await this.listScope(organizationId, {
      userId,
      role,
    });
    const picked = this.assigneeAndPriorityConditions(
      filters?.assignedToId,
      filters?.priority,
    );

    const conditions: any[] = [
      eq(tasks.organizationId, organizationId),
      isNull(tasks.deletedAt),
    ];
    const typeCond = this.taskBucketCondition(type);
    if (typeCond) conditions.push(typeCond);
    const areaCond = this.areaCondition(filters?.area);
    if (areaCond) conditions.push(areaCond);
    const teamCond = this.teamCondition(teamScope);
    if (teamCond) conditions.push(teamCond);
    if (picked.assignee) conditions.push(picked.assignee);
    if (picked.priority) conditions.push(picked.priority);
    this.appendLeadConversationFilters(organizationId, conditions, filters || {});

    const whereClause = and(
      ...conditions,
      or(isNull(leads.deletedAt), isNull(leads.id)),
      or(isNull(conversations.deletedAt), isNull(conversations.id)),
    );
    const openStatusSql = sql`${tasks.status} IN ('todo', 'in_progress', 'blocked')`;
    const segmentSql = sql`
      CASE
        WHEN ${openStatusSql} AND ${tasks.dueAt} IS NOT NULL AND ${tasks.dueAt} < now() THEN 'pending'
        WHEN ${openStatusSql} THEN 'open'
        WHEN ${tasks.status} = 'done'
          AND ${tasks.dueAt} IS NOT NULL
          AND ${tasks.completedAt} IS NOT NULL
          AND ${tasks.completedAt} > ${tasks.dueAt} THEN 'done_delayed'
        WHEN ${tasks.status} = 'done' THEN 'done_on_time'
        ELSE NULL
      END
    `;
    const bucketSql = sql`
      CASE
        WHEN ${tasks.taskType} = ${WORKPLACE_TASK_TYPE}
          AND ${tasks.source} = ${OWNER_CREATED_SOURCE}
          AND ${this.mcpCategorySql()}
          THEN 'mcp'
        WHEN ${tasks.taskType} = ${WORKPLACE_TASK_TYPE}
          AND (${tasks.source} = ${OWNER_CREATED_SOURCE} OR ${tasks.source} = ${OPERATIONS_SOURCE})
          THEN 'office'
        WHEN ${this.officeWorkTypeSql()} THEN 'office'
        WHEN ${tasks.taskType} = ${ESCALATION_TASK_TYPE} THEN 'agent'
        WHEN ${tasks.taskType} = ${WORKPLACE_TASK_TYPE} THEN 'agent'
        ELSE NULL
      END
    `;
    const mineSql = sql`(${tasks.assignedToId} = ${userId} OR ${this.candidateSql([userId])})`;
    const areaSql = sql`
      CASE
        WHEN ${tasks.source} = ${OPERATIONS_SOURCE} THEN 'operations'
        WHEN ${tasks.taskType} = ${WORKPLACE_TASK_TYPE}
          AND ${tasks.source} = ${OWNER_CREATED_SOURCE}
          AND ${this.notMcpCategorySql()}
          THEN 'office'
        WHEN ${this.officeWorkTypeSql()} THEN 'office'
        ELSE 'sales'
      END
    `;

    const [row] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        open: sql<number>`count(*) FILTER (WHERE ${segmentSql} = 'open')::int`,
        pending: sql<number>`count(*) FILTER (WHERE ${segmentSql} = 'pending')::int`,
        doneOnTime: sql<number>`count(*) FILTER (WHERE ${segmentSql} = 'done_on_time')::int`,
        doneDelayed: sql<number>`count(*) FILTER (WHERE ${segmentSql} = 'done_delayed')::int`,
        mine: sql<number>`count(*) FILTER (WHERE ${openStatusSql} AND ${mineSql})::int`,
        prioUrgent: sql<number>`count(*) FILTER (WHERE ${openStatusSql} AND lower(COALESCE(${tasks.priority}::text, 'medium')) = 'urgent')::int`,
        prioHigh: sql<number>`count(*) FILTER (WHERE ${openStatusSql} AND lower(COALESCE(${tasks.priority}::text, 'medium')) = 'high')::int`,
        prioMedium: sql<number>`count(*) FILTER (WHERE ${openStatusSql} AND lower(COALESCE(${tasks.priority}::text, 'medium')) = 'medium')::int`,
        prioLow: sql<number>`count(*) FILTER (WHERE ${openStatusSql} AND lower(COALESCE(${tasks.priority}::text, 'medium')) = 'low')::int`,
        agentOpen: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'agent' AND ${segmentSql} = 'open')::int`,
        agentPending: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'agent' AND ${segmentSql} = 'pending')::int`,
        agentMine: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'agent' AND ${openStatusSql} AND ${mineSql})::int`,
        officeOpen: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'office' AND ${segmentSql} = 'open')::int`,
        officePending: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'office' AND ${segmentSql} = 'pending')::int`,
        officeMine: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'office' AND ${openStatusSql} AND ${mineSql})::int`,
        mcpOpen: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'mcp' AND ${segmentSql} = 'open')::int`,
        mcpPending: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'mcp' AND ${segmentSql} = 'pending')::int`,
        mcpMine: sql<number>`count(*) FILTER (WHERE ${bucketSql} = 'mcp' AND ${openStatusSql} AND ${mineSql})::int`,
        salesOpen: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'sales' AND ${segmentSql} = 'open')::int`,
        salesPending: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'sales' AND ${segmentSql} = 'pending')::int`,
        salesMine: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'sales' AND ${openStatusSql} AND ${mineSql})::int`,
        opsOpen: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'operations' AND ${segmentSql} = 'open')::int`,
        opsPending: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'operations' AND ${segmentSql} = 'pending')::int`,
        opsMine: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'operations' AND ${openStatusSql} AND ${mineSql})::int`,
        officeAreaOpen: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'office' AND ${segmentSql} = 'open')::int`,
        officeAreaPending: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'office' AND ${segmentSql} = 'pending')::int`,
        officeAreaMine: sql<number>`count(*) FILTER (WHERE ${areaSql} = 'office' AND ${openStatusSql} AND ${mineSql})::int`,
        avgCompleteMinutes: sql<number | null>`
          CASE WHEN count(*) FILTER (
            WHERE ${tasks.completedAt} IS NOT NULL AND ${tasks.createdAt} IS NOT NULL
          ) = 0 THEN NULL
          ELSE round(
            avg(extract(epoch FROM (${tasks.completedAt} - ${tasks.createdAt}))) FILTER (
              WHERE ${tasks.completedAt} IS NOT NULL
                AND ${tasks.createdAt} IS NOT NULL
                AND ${tasks.completedAt} >= ${tasks.createdAt}
            ) / 60.0
          )::int
          END
        `,
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
      .where(whereClause);

    const total = Number(row?.total || 0);
    const open = Number(row?.open || 0);
    const pending = Number(row?.pending || 0);
    const doneOnTime = Number(row?.doneOnTime || 0);
    const doneDelayed = Number(row?.doneDelayed || 0);
    const pct = (n: number) =>
      total === 0 ? 0 : Math.round((n / total) * 1000) / 10;

    return {
      open,
      pending,
      overdue: pending,
      doneOnTime,
      doneDelayed,
      mine: Number(row?.mine || 0),
      total,
      openPct: pct(open),
      pendingPct: pct(pending),
      doneOnTimePct: pct(doneOnTime),
      doneDelayedPct: pct(doneDelayed),
      avgCompleteMinutes:
        row?.avgCompleteMinutes == null
          ? null
          : Number(row.avgCompleteMinutes),
      byPriority: {
        urgent: Number(row?.prioUrgent || 0),
        high: Number(row?.prioHigh || 0),
        medium: Number(row?.prioMedium || 0),
        low: Number(row?.prioLow || 0),
      },
      byBucket: {
        agent: {
          open: Number(row?.agentOpen || 0),
          pending: Number(row?.agentPending || 0),
          mine: Number(row?.agentMine || 0),
        },
        office: {
          open: Number(row?.officeOpen || 0),
          pending: Number(row?.officePending || 0),
          mine: Number(row?.officeMine || 0),
        },
        mcp: {
          open: Number(row?.mcpOpen || 0),
          pending: Number(row?.mcpPending || 0),
          mine: Number(row?.mcpMine || 0),
        },
      },
      byArea: {
        sales: {
          open: Number(row?.salesOpen || 0),
          pending: Number(row?.salesPending || 0),
          mine: Number(row?.salesMine || 0),
        },
        operations: {
          open: Number(row?.opsOpen || 0),
          pending: Number(row?.opsPending || 0),
          mine: Number(row?.opsMine || 0),
        },
        office: {
          open: Number(row?.officeAreaOpen || 0),
          pending: Number(row?.officeAreaPending || 0),
          mine: Number(row?.officeAreaMine || 0),
        },
      },
    };
  }

  /** Mutually exclusive agent vs office vs MCP bucket for badges. */
  private classifyTaskBucket(row: {
    taskType: string | null;
    source?: string | null;
    metadata?: Record<string, unknown> | null;
  }): 'agent' | 'office' | 'mcp' | null {
    const category =
      typeof row.metadata?.category === 'string' ? row.metadata.category : '';
    if (
      row.taskType === WORKPLACE_TASK_TYPE &&
      row.source === OWNER_CREATED_SOURCE &&
      isMcpTaskCategory(category)
    ) {
      return 'mcp';
    }
    if (
      row.taskType === WORKPLACE_TASK_TYPE &&
      (row.source === OWNER_CREATED_SOURCE || row.source === OPERATIONS_SOURCE)
    ) {
      return 'office';
    }
    if (row.taskType === ESCALATION_TASK_TYPE) return 'agent';
    if (row.taskType === WORKPLACE_TASK_TYPE) return 'agent';
    return null;
  }

  async listTasks(
    organizationId: string,
    query: {
      status?: string;
      segment?: string;
      mine?: boolean;
      userId: string;
      role: string;
      type?: string;
      category?: string;
      assignedToId?: string;
      priority?: string;
      escalationCategory?: string;
      leadSegmentId?: string;
      originInstanceId?: string;
      whatsappInstanceId?: string;
      channel?: string;
      phoneCountryCode?: string;
      leadSource?: string;
      leadFilter?: string;
      area?: string;
      /** Mobile board tab (agent | office); takes over from `type`. */
      tab?: string;
      kind?: string;
      kinds?: string[];
      workGroupId?: string;
      step?: string;
      /** Vendor outreach campaign id (CSV). */
      campaignId?: string;
      /** Work view (Task Engine tabs): chain, exact step, item search, how late, order and page. */
      chainId?: string;
      stepId?: string;
      itemQuery?: string;
      late?: string;
      sort?: string;
      limit?: string | number;
      offset?: string | number;
    },
  ) {
    const [teamScope, timeZone] = await Promise.all([
      this.listScope(organizationId, {
        userId: query.userId,
        role: query.role,
      }),
      loadOrgTimezone(this.db, organizationId),
    ]);
    const rawSegment = (query.segment || '').trim();
    const boardSegment = isBoardSegment(rawSegment) ? rawSegment : null;
    const segment = (boardSegment ? '' : rawSegment) as TaskSegment | '';
    const boardTab = parseBoardTab(query.tab);
    const now = new Date();
    const bounds = orgDayBounds(now, timeZone);
    const categoryFilter = (query.category || '').trim();
    const assignedToId = (query.assignedToId || '').trim();
    const priorityFilter = (query.priority || '').trim().toLowerCase();

    let statusFilter;
    if (boardSegment) {
      statusFilter = this.boardSegmentCondition(boardSegment, bounds);
    } else if (segment === 'done_on_time' || segment === 'done_delayed') {
      statusFilter = eq(tasks.status, 'done');
    } else if (segment === 'open' || segment === 'pending') {
      statusFilter = inArray(tasks.status, [...OPEN_STATUSES]);
    } else if (query.status === 'done') {
      statusFilter = eq(tasks.status, 'done');
    } else if (query.status === 'all') {
      statusFilter = undefined;
    } else {
      statusFilter = inArray(tasks.status, [...OPEN_STATUSES]);
    }

    const listConditions: any[] = [
      eq(tasks.organizationId, organizationId),
      isNull(tasks.deletedAt),
      or(isNull(leads.deletedAt), isNull(leads.id)),
      or(isNull(conversations.deletedAt), isNull(conversations.id)),
    ];
    const typeCond = boardTab
      ? this.boardScopeCondition(boardTab, parseBoardKind(query.kind), query.kinds)
      : this.taskBucketCondition(query.type);
    if (boardTab === 'fms' || boardTab === 'checklist') {
      const fms = await this.fmsWorkCondition(organizationId, query.workGroupId, query.step);
      if (fms) listConditions.push(fms);
    }
    const view = this.workViewCondition(boardTab, query);
    if (view) listConditions.push(view);
    const page = parsePage(query.limit, query.offset);
    const workSort = parseWorkSort(query.sort);
    if (typeCond) listConditions.push(typeCond);
    const areaCond = this.areaCondition(query.area);
    if (areaCond) listConditions.push(areaCond);
    if (statusFilter) listConditions.push(statusFilter);
    // Split open/pending/done_* in SQL so the row limit never hides a whole segment.
    if (segment === 'pending') {
      listConditions.push(and(isNotNull(tasks.dueAt), lt(tasks.dueAt, now)));
    } else if (segment === 'open') {
      listConditions.push(or(isNull(tasks.dueAt), gte(tasks.dueAt, now)));
    } else if (segment === 'done_delayed') {
      listConditions.push(
        sql`${tasks.dueAt} IS NOT NULL AND ${tasks.completedAt} IS NOT NULL AND ${tasks.completedAt} > ${tasks.dueAt}`,
      );
    } else if (segment === 'done_on_time') {
      listConditions.push(
        sql`NOT (${tasks.dueAt} IS NOT NULL AND ${tasks.completedAt} IS NOT NULL AND ${tasks.completedAt} > ${tasks.dueAt})`,
      );
    }
    const picked = this.assigneeAndPriorityConditions(
      assignedToId,
      priorityFilter,
    );
    if (query.mine) {
      listConditions.push(this.mineCondition(query.userId));
    } else {
      const teamCond = this.teamCondition(teamScope);
      if (teamCond) listConditions.push(teamCond);
      if (picked.assignee) listConditions.push(picked.assignee);
    }
    if (picked.priority) listConditions.push(picked.priority);
    // Office category narrows owner-given work only (same rule as getBoard).
    if (
      categoryFilter &&
      categoryFilter.toLowerCase() !== 'all' &&
      (!boardTab || isCategoryTab(boardTab))
    ) {
      listConditions.push(
        sql`lower(COALESCE(${tasks.metadata}->>'category', '')) = ${categoryFilter.toLowerCase()}`,
      );
    }
    // Lead/chat filters apply to lead work only (same rule as getBoard).
    if (!boardTab || boardTab === 'agent') {
      this.appendLeadConversationFilters(organizationId, listConditions, query);
      const leadFilterCond = await this.leadFilterCondition(organizationId, query.leadFilter);
      if (leadFilterCond) listConditions.push(leadFilterCond);
    }

    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        dueAt: tasks.dueAt,
        createdAt: tasks.createdAt,
        completedAt: tasks.completedAt,
        completedReason: tasks.completedReason,
        leadId: tasks.leadId,
        // Tasks made on reassignment carry no chat; fall back to the lead's chat
        // so Open chat / Call always work on lead tasks.
        conversationId: sql<string | null>`COALESCE(${tasks.conversationId}, ${leads.conversationId})`,
        assignedToId: tasks.assignedToId,
        assigneeName: users.name,
        leadName: leads.name,
        leadPhone: leads.phone,
        leadSourceRaw: effectiveLeadSourceSql(leads.source),
        leadEmail: leads.email,
        leadTags: leads.tags,
        customerPhone: conversations.customerPhone,
        extractedData: leadStates.extractedData,
        escalationCategory: tasks.escalationCategory,
        metadata: tasks.metadata,
        taskType: tasks.taskType,
        source: tasks.source,
        recurrenceRule: tasks.recurrenceRule,
        recurrenceParentId: tasks.recurrenceParentId,
        occurrenceIndex: tasks.occurrenceIndex,
        aiPauseReason: conversations.aiPauseReason,
        processInstanceId: tasks.processInstanceId,
        processStepId: tasks.processStepId,
        candidateUserIds: tasks.candidateUserIds,
        pinRank: this.pinRank(),
      })
      .from(tasks)
      .leftJoin(users, eq(tasks.assignedToId, users.id))
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(...listConditions))
      .orderBy(...this.listOrder(boardSegment, workSort))
      .limit(page.limit)
      .offset(page.offset);
    const workNames = await this.loadWorkNames(rows);

    const leadIds = [
      ...new Set(rows.map((r) => r.leadId).filter((id): id is string => !!id)),
    ];
    const conversationIds = [
      ...new Set(
        rows.map((r) => r.conversationId).filter((id): id is string => !!id),
      ),
    ];
    const sourcingTaskIds = rows
      .filter((r) => r.taskType === 'sourcing_request')
      .map((r) => r.id);
    const notifyLeadIds = [
      ...new Set(
        rows
          .filter((r) => r.taskType !== 'sourcing_request' && r.leadId)
          .map((r) => r.leadId as string),
      ),
    ];
    const cardByLeadId = new Map<string, TaskLeadCard>();
    const [
      leadSummaryByLeadId,
      lastCustomerByConversationId,
      channelByConv,
      sourcingByTaskId,
      lastNotifyByLeadId,
      originByConv,
      callsByLeadId,
    ] = await Promise.all([
      this.loadLeadSummariesForTasks(organizationId, leadIds, rows, cardByLeadId),
      this.loadLastCustomerMessages(conversationIds),
      this.loadChannelsForConversations(organizationId, conversationIds),
      this.loadSourcingEnquiriesForTasks(organizationId, sourcingTaskIds),
      this.loadLastAgentNotifyAt(organizationId, notifyLeadIds),
      this.loadChatOrigins(organizationId, conversationIds),
      this.loadCallCounts(organizationId, leadIds),
    ]);

    // Who closed done tasks by hand (Mark done / force) — for the "why it closed" line on cards.
    const closerIds = [
      ...new Set(
        rows
          // Also who did a step for someone else (done from that member's Tasks view).
          .flatMap((r) => [(r.metadata)?.completedById, readOnBehalf(r.metadata)?.byUserId])
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const closerNames = new Map<string, string>();
    if (closerIds.length) {
      const closers = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, closerIds));
      for (const u of closers) closerNames.set(u.id, u.name || 'Someone');
    }

    const enriched = rows.map((row) => {
      const {
        leadPhone,
        extractedData,
        leadSourceRaw,
        leadTags,
        customerPhone: conversationCustomerPhone,
        ...taskRow
      } = row;
      // Same order as the Lead Source filter: Import / Manual / IndiaMART / Meta ads, else the
      // WhatsApp number or IG / FB page the chat came in on.
      const origin = row.conversationId
        ? originByConv.get(row.conversationId)
        : undefined;
      const known = leadSourceLabel(leadSourceRaw, leadTags);
      const leadSource = !row.leadId
        ? null
        : known &&
            ['import', 'manual', 'indiamart', 'meta_form', 'meta_ctwa', 'web_capture', 'linkedin'].includes(
              known.key,
            )
          ? known
          : origin ?? known;
      const displayPhone = resolveDisplayPhone({
        leadPhone,
        conversationCustomerPhone,
        extractedData: (extractedData as Record<string, unknown>) || {},
      });
      const meta = row.metadata || {};
      const agentBrief = this.taskAgentBrief.isBrief(meta.agentBrief)
        ? meta.agentBrief
        : null;
      const lastCustomer = row.conversationId
        ? lastCustomerByConversationId.get(row.conversationId)
        : undefined;
      const channel = row.conversationId
        ? channelByConv.get(row.conversationId)
        : undefined;
      const seg = classifySegment({
        status: row.status,
        dueAt: row.dueAt,
        completedAt: row.completedAt,
        now,
      });
      const delay = delayHours({
        dueAt: row.dueAt,
        completedAt: row.status === 'done' ? row.completedAt : null,
        now,
      });
      const typeLabel = this.displayTypeLabel(row);
      const isSourcing = row.taskType === 'sourcing_request';
      const sourcingEnquiry = isSourcing
        ? sourcingByTaskId.get(row.id) || null
        : null;
      return {
        ...taskRow,
        customerPhone: displayPhone,
        taskType: row.taskType,
        source: row.source,
        leadSource: leadSource?.key ?? null,
        leadSourceLabel: leadSource?.label ?? null,
        // Card facts (lead tasks only).
        leadType: row.leadId ? cardByLeadId.get(row.leadId)?.leadType ?? null : null,
        leadTags: row.leadId ? cardByLeadId.get(row.leadId)?.tags ?? [] : [],
        quantity: row.leadId ? cardByLeadId.get(row.leadId)?.quantity ?? null : null,
        timeline: row.leadId ? cardByLeadId.get(row.leadId)?.timeline ?? null : null,
        callsTotal: row.leadId ? callsByLeadId.get(row.leadId)?.total ?? 0 : 0,
        callsConnected: row.leadId ? callsByLeadId.get(row.leadId)?.connected ?? 0 : 0,
        isMcp: typeLabel === 'MCP',
        // "Silent" tasks: the brief describes the situation, not something the customer said.
        isSilentTask: (SILENT_TASK_SOURCES as readonly string[]).includes(row.source ?? ''),
        boardSegment: classifyBoardSegment(row, bounds),
        typeLabel,
        displayType: typeLabel,
        category: typeof meta.category === 'string' ? meta.category : null,
        opsRecordId:
          typeof meta.opsRecordId === 'string' ? meta.opsRecordId : null,
        // PI approval tasks: the proforma to open (approve / send back) from the card.
        proformaId: typeof meta.proformaId === 'string' ? meta.proformaId : null,
        opsStageId:
          typeof meta.opsStageId === 'string' ? meta.opsStageId : null,
        opsExternalId:
          typeof meta.opsExternalId === 'string' ? meta.opsExternalId : null,
        // Task Engine (factory) card fields.
        blockNumber:
          typeof meta.blockNumber === 'string' ? meta.blockNumber : null,
        stepKey: typeof meta.stepKey === 'string' ? meta.stepKey : null,
        // Decision at a step: the card asks "choose the next step" instead of a form.
        isDecision: !!meta.decision && typeof meta.decision === 'object',
        processInstanceId: row.processInstanceId ?? null,
        // Done for this member by someone else (the owner / a team role, from their Tasks view).
        doneForByName:
          row.status === 'done' ? (closerNames.get(readOnBehalf(meta)?.byUserId ?? '') ?? null) : null,
        // Work view: the chain and the step this task sits at.
        chainId: (row.processInstanceId && workNames.chainByInstance.get(row.processInstanceId)?.id) || null,
        chainName: (row.processInstanceId && workNames.chainByInstance.get(row.processInstanceId)?.name) || null,
        stepId: row.processStepId ?? null,
        stepName: (row.processStepId && workNames.stepName.get(row.processStepId)) || null,
        sharedCount: row.candidateUserIds?.length ?? 0,
        helpParentTaskId:
          typeof meta.parentTaskId === 'string' ? meta.parentTaskId : null,
        remarks: typeof meta.remarks === 'string' ? meta.remarks : null,
        completedByName:
          typeof meta.completedById === 'string' ? closerNames.get(meta.completedById) ?? null : null,
        completionLabel: taskCompletionLabel({
          status: row.status,
          reason: row.completedReason,
          completedByName:
            typeof meta.completedById === 'string' ? closerNames.get(meta.completedById) ?? null : null,
        }),
        completionRemark:
          typeof meta.completionRemark === 'string'
            ? meta.completionRemark
            : null,
        channel: channel?.channel || null,
        channelName: channel?.channelName || null,
        dueAt: row.dueAt?.toISOString() || null,
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt?.toISOString() || null,
        isOverdue: seg === 'pending',
        segment: seg,
        delayHours:
          seg === 'pending' || seg === 'done_delayed' ? delay : null,
        recurrenceRule: row.recurrenceRule || null,
        recurrenceParentId: row.recurrenceParentId || null,
        occurrenceIndex: row.occurrenceIndex || null,
        lastAgentNotifyAt: isSourcing
          ? null
          : row.leadId
            ? lastNotifyByLeadId.get(row.leadId) || null
            : null,
        // Escalation/workplace brief only — sourcing has its own payload.
        leadSummary: isSourcing
          ? []
          : row.leadId
            ? leadSummaryByLeadId.get(row.leadId) || []
            : [],
        lastCustomerMessage: isSourcing
          ? null
          : lastCustomer?.content || null,
        lastCustomerMessageAt: isSourcing
          ? null
          : lastCustomer?.createdAt || null,
        agentBrief: isSourcing ? null : agentBrief,
        // Validate-blocked reply (§10ay): the draft the AI wanted to send, for the agent to review.
        blockedDraft:
          typeof meta.draftReply === 'string' && meta.draftReply.trim()
            ? meta.draftReply
            : null,
        sourcingEnquiry,
      };
    });

    // Board segments come back in SQL order (see listOrder).
    if (boardSegment) return enriched;

    const filtered = segment
      ? enriched.filter((t) => t.segment === segment)
      : enriched;

    filtered.sort((a, b) => {
      // Chains the owner pins (workerButtons.pinTop) come first.
      const pa = Number((a as { pinRank?: number }).pinRank ?? 1);
      const pb = Number((b as { pinRank?: number }).pinRank ?? 1);
      if (pa !== pb) return pa - pb;
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      // Newest first (recent → old) for both open and completed lists.
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return filtered;
  }

  /**
   * 0 = a chain step whose chain the owner pinned to the top
   * (settings.workerButtons.pinTop: the chain's own override, else the org's), 1 = the rest.
   */
  private pinRank() {
    return sql<number>`CASE WHEN ${tasks.workKind} = 'fms' AND COALESCE(
      (SELECT (pt.settings->'workerButtons'->>'pinTop')::boolean
         FROM ${processInstances} pi
         JOIN ${processTemplates} pt ON pt.id = pi.template_id
        WHERE pi.id = ${tasks.processInstanceId}),
      (SELECT (o.settings->'taskEngine'->'workerButtons'->>'pinTop')::boolean
         FROM organizations o WHERE o.id = ${tasks.organizationId}),
      false) THEN 0 ELSE 1 END`;
  }

  /** today: soonest due first · overdue: most recently missed first · done: latest first. Pinned chains first. */
  private listOrder(segment: BoardSegment | null, workSort?: string | null) {
    const prioRank = sql`CASE ${tasks.priority} WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
    const pin = this.pinRank();
    // Work view orders (the owner picked one): no pinning, the pick decides.
    if (workSort === 'late' || workSort === 'due') {
      return [sql`${tasks.dueAt} ASC NULLS LAST`, desc(tasks.createdAt)];
    }
    if (workSort === 'newest') return [desc(tasks.createdAt)];
    if (workSort === 'item') {
      return [sql`${tasks.metadata}->>'blockNumber' ASC NULLS LAST`, sql`${tasks.title} ASC`];
    }
    if (segment === 'today') {
      return [pin, sql`${tasks.dueAt} ASC NULLS LAST`, prioRank, desc(tasks.createdAt)];
    }
    if (segment === 'overdue') {
      return [pin, sql`${tasks.dueAt} DESC`, prioRank];
    }
    if (segment === 'done_today') {
      return [desc(tasks.completedAt)];
    }
    if (segment === 'upcoming') {
      return [pin, sql`${tasks.dueAt} ASC`, prioRank];
    }
    // Old order: enum desc puts the last enum value first — kept for the web/MCP callers.
    return [pin, desc(tasks.priority), desc(tasks.createdAt)];
  }

  /** Chain (by item) and step names for a page of rows. */
  private async loadWorkNames(
    rows: Array<{ processInstanceId: string | null; processStepId: string | null }>,
  ) {
    const instanceIds = [...new Set(rows.map((r) => r.processInstanceId).filter((id): id is string => !!id))];
    const stepIds = [...new Set(rows.map((r) => r.processStepId).filter((id): id is string => !!id))];
    const [chains, steps] = await Promise.all([
      instanceIds.length
        ? this.db
            .select({ instanceId: processInstances.id, id: processTemplates.id, name: processTemplates.name })
            .from(processInstances)
            .innerJoin(processTemplates, eq(processTemplates.id, processInstances.templateId))
            .where(inArray(processInstances.id, instanceIds))
        : Promise.resolve([]),
      stepIds.length
        ? this.db
            .select({ id: processSteps.id, name: processSteps.name })
            .from(processSteps)
            .where(inArray(processSteps.id, stepIds))
        : Promise.resolve([]),
    ]);
    return {
      chainByInstance: new Map(chains.map((c) => [c.instanceId, { id: c.id, name: c.name }])),
      stepName: new Map(steps.map((st) => [st.id, st.name])),
    };
  }

  private async loadSourcingEnquiriesForTasks(
    organizationId: string,
    taskIds: string[],
  ): Promise<
    Map<
      string,
      {
        enquiryId: string;
        leadId: string;
        requestedName: string;
        quantity: string | null;
        unit: string | null;
        timeline: string | null;
        status: string;
        referencePhotos: Array<{ url?: string; storageKey?: string }> | null;
        marketQuote: Record<string, unknown> | null;
      }
    >
  > {
    const map = new Map<
      string,
      {
        enquiryId: string;
        leadId: string;
        requestedName: string;
        quantity: string | null;
        unit: string | null;
        timeline: string | null;
        status: string;
        referencePhotos: Array<{ url?: string; storageKey?: string }> | null;
        marketQuote: Record<string, unknown> | null;
      }
    >();
    if (taskIds.length === 0) return map;

    const rows = await this.db
      .select({
        taskId: leadEnquiries.sourcingTaskId,
        enquiryId: leadEnquiries.id,
        leadId: leadEnquiries.leadId,
        requestedName: leadEnquiries.requestedName,
        quantity: leadEnquiries.quantity,
        unit: leadEnquiries.unit,
        timeline: leadEnquiries.timeline,
        status: leadEnquiries.status,
        referencePhotos: leadEnquiries.referencePhotos,
        marketQuote: leadEnquiries.marketQuote,
      })
      .from(leadEnquiries)
      .where(
        and(
          eq(leadEnquiries.organizationId, organizationId),
          inArray(leadEnquiries.sourcingTaskId, taskIds),
        ),
      );

    for (const row of rows) {
      if (!row.taskId) continue;
      map.set(row.taskId, {
        enquiryId: row.enquiryId,
        leadId: row.leadId,
        requestedName: row.requestedName,
        quantity: row.quantity != null ? String(row.quantity) : null,
        unit: row.unit,
        timeline: row.timeline,
        status: row.status,
        referencePhotos: row.referencePhotos || [],
        marketQuote: row.marketQuote || null,
      });
    }
    return map;
  }

  private async loadChannelsForConversations(
    organizationId: string,
    conversationIds: string[],
  ): Promise<Map<string, { channel: string; channelName: string }>> {
    const map = new Map<string, { channel: string; channelName: string }>();
    if (conversationIds.length === 0) return map;

    try {
      // LATERAL + LIMIT 1 reads one index row per conversation instead of every message.
      const lastMessages = await this.db.execute(sql`
        SELECT
          c.id AS conversation_id,
          m.provider_instance_id,
          m.channel
        FROM unnest(ARRAY[${sql.join(
          conversationIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::uuid[]) AS c(id)
        CROSS JOIN LATERAL (
          SELECT
            metadata->>'providerInstanceId' AS provider_instance_id,
            metadata->>'channel' AS channel
          FROM messages
          WHERE conversation_id = c.id
            AND deleted_at IS NULL
          ORDER BY created_at DESC
          LIMIT 1
        ) m
      `);

      const instances = await this.db
        .select({
          providerInstanceId: whatsappInstances.providerInstanceId,
          name: whatsappInstances.name,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId));
      const instMap = new Map(
        instances.map((i) => [i.providerInstanceId, i.name || '']),
      );

      for (const row of lastMessages as any[]) {
        const pid = row.provider_instance_id as string | null;
        let channel = (row.channel as string) || 'whatsapp';
        let channelName = '';
        if (pid && instMap.has(pid)) {
          channel = 'whatsapp';
          channelName = instMap.get(pid) || '';
        } else if (pid) {
          // Instagram / Messenger ids aren't in WA table — keep metadata channel.
          channel = (row.channel as string) || 'unknown';
        }
        map.set(row.conversation_id, { channel, channelName });
      }
    } catch (err) {
      this.logger.warn(`loadChannelsForConversations failed: ${err}`);
    }
    return map;
  }

  /** Phone calls logged with each lead (all / connected = had talk time). Uses agent_phone_call_events_org_lead_idx. */
  private async loadCallCounts(
    organizationId: string,
    leadIds: string[],
  ): Promise<Map<string, { total: number; connected: number }>> {
    const map = new Map<string, { total: number; connected: number }>();
    if (leadIds.length === 0) return map;
    const leadExpr = sql`COALESCE(${agentPhoneCallEvents.correctedLeadId}, ${agentPhoneCallEvents.leadId})`;
    try {
      const rows = await this.db
        .select({
          leadId: sql<string>`${leadExpr}`,
          total: sql<number>`count(*)::int`,
          connected: sql<number>`count(*) FILTER (WHERE COALESCE(${agentPhoneCallEvents.durationSeconds}, 0) > 0)::int`,
        })
        .from(agentPhoneCallEvents)
        .where(
          and(
            eq(agentPhoneCallEvents.organizationId, organizationId),
            sql`${leadExpr} IN (${sql.join(
              leadIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`,
          ),
        )
        .groupBy(leadExpr);
      for (const r of rows) {
        map.set(r.leadId, { total: Number(r.total || 0), connected: Number(r.connected || 0) });
      }
    } catch (err) {
      this.logger.warn(`loadCallCounts failed: ${err}`);
    }
    return map;
  }

  /**
   * Where each chat came in: the first message's WhatsApp number / IG / FB page
   * (ids match the Lead Source filter options).
   */
  private async loadChatOrigins(
    organizationId: string,
    conversationIds: string[],
  ): Promise<Map<string, { key: string; label: string }>> {
    const map = new Map<string, { key: string; label: string }>();
    if (conversationIds.length === 0) return map;
    try {
      const rows = (await this.db.execute(sql`
        SELECT c.id AS conversation_id, o.instance_id, o.channel,
          COALESCE(wa.name, ig.name, fb.name) AS name,
          CASE WHEN wa.provider_instance_id IS NOT NULL THEN 'WA'
               WHEN ig.id IS NOT NULL THEN 'IG'
               WHEN fb.id IS NOT NULL THEN 'FB' END AS prefix
        FROM unnest(ARRAY[${sql.join(
          conversationIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::uuid[]) AS c(id)
        CROSS JOIN LATERAL (
          SELECT metadata->>'providerInstanceId' AS instance_id,
                 metadata->>'channel' AS channel
          FROM messages
          WHERE conversation_id = c.id
            AND deleted_at IS NULL
            AND (COALESCE(metadata->>'providerInstanceId', '') <> ''
              OR COALESCE(metadata->>'channel', '') <> '')
          ORDER BY created_at ASC
          LIMIT 1
        ) o
        LEFT JOIN whatsapp_instances wa
          ON wa.provider_instance_id = o.instance_id AND wa.organization_id = ${organizationId}
        LEFT JOIN instagram_instances ig
          ON ig.id::text = o.instance_id AND ig.organization_id = ${organizationId}
        LEFT JOIN messenger_instances fb
          ON fb.id::text = o.instance_id AND fb.organization_id = ${organizationId}
      `)) as any[];
      for (const r of rows) {
        if (r.prefix && r.instance_id) {
          map.set(r.conversation_id, {
            key: r.instance_id,
            label: `${r.prefix}: ${r.name || r.instance_id}`,
          });
        } else if (r.instance_id) {
          // Number / page no longer connected: keep its id so the filter still matches.
          map.set(r.conversation_id, {
            key: r.instance_id,
            label:
              r.channel === 'instagram'
                ? 'Instagram'
                : r.channel === 'messenger'
                  ? 'Messenger'
                  : 'WhatsApp',
          });
        } else if (r.channel === 'instagram' || r.channel === 'messenger') {
          map.set(r.conversation_id, {
            key: r.channel,
            label: r.channel === 'instagram' ? 'Instagram' : 'Messenger',
          });
        }
      }
    } catch (err) {
      this.logger.warn(`loadChatOrigins failed: ${err}`);
    }
    return map;
  }

  /**
   * Startup / background: AI briefs for all open tasks missing metadata.agentBrief.
   * Volume is small (<100 active tasks), so process all in one pass.
   */
  async backfillMissingAgentBriefs(): Promise<{
    filled: number;
    skipped: number;
  }> {
    const rows = await this.db
      .select({
        id: tasks.id,
        organizationId: tasks.organizationId,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        description: tasks.description,
        escalationCategory: tasks.escalationCategory,
        metadata: tasks.metadata,
        leadName: leads.name,
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .where(
        and(
          isNull(tasks.deletedAt),
          inArray(tasks.status, [...OPEN_STATUSES]),
          inArray(tasks.taskType, [
            ESCALATION_TASK_TYPE,
            'human_owned_follow_up',
          ]),
          sql`(${tasks.metadata}->>'agentBrief') IS NULL`,
        ),
      )
      .limit(100);

    if (rows.length === 0) {
      return { filled: 0, skipped: 0 };
    }

    this.logger.log(
      `Backfilling AI agent briefs for ${rows.length} open task(s)…`,
    );

    const result = await this.taskAgentBrief.fillMissingBriefs(
      rows.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        leadId: row.leadId,
        conversationId: row.conversationId,
        leadName: row.leadName,
        description: row.description,
        escalationCategory: row.escalationCategory,
        metadata: row.metadata || {},
      })),
    );

    const orgs = new Set(rows.map((r) => r.organizationId));
    for (const orgId of orgs) {
      this.emitTaskUpdated(orgId);
    }

    return { filled: result.filled, skipped: result.failed };
  }

  /**
   * R2 (audit 2026-11-10): a brief written days ago still said "video call today 5 PM" and "customer
   * only said hello". Rewrite the brief of an open task when, after it was written, the customer
   * wrote, a call was logged, or the task fell due (in the last day). Small batches: AI spend.
   */
  async refreshStaleAgentBriefs(opts: { limit?: number } = {}): Promise<number> {
    const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
    const rows = (await this.db.execute(sql`
      WITH open_briefed AS (
        SELECT t.id, t.organization_id, t.lead_id, t.conversation_id, t.description,
               t.escalation_category, t.source, t.task_type, t.due_at,
               (t.metadata->>'descriptionFromBrief') = 'true' AS description_from_brief,
               (t.metadata->'agentBrief'->>'generatedAt')::timestamptz AS generated_at
        FROM tasks t
        WHERE t.status IN ('todo', 'in_progress', 'blocked')
          AND t.deleted_at IS NULL
          AND t.lead_id IS NOT NULL
          AND t.conversation_id IS NOT NULL
          AND coalesce(t.source, '') <> ${OPERATIONS_SOURCE}
          AND t.created_at > now() - interval '30 days'
          AND t.metadata->'agentBrief'->>'generatedAt' LIKE '____-__-__T%'
      )
      SELECT b.id, b.organization_id, b.lead_id, b.conversation_id, b.description,
             b.escalation_category, b.source, b.task_type, b.description_from_brief,
             l.name AS lead_name
      FROM open_briefed b
      JOIN leads l ON l.id = b.lead_id
      WHERE b.generated_at < now() - interval '30 minutes'
        AND (
          (b.due_at <= now() AND b.due_at > b.generated_at AND b.due_at > now() - interval '1 day')
          OR EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = b.conversation_id AND m.sender_type = 'customer'
              AND m.deleted_at IS NULL AND m.created_at > b.generated_at
          )
          OR EXISTS (
            SELECT 1 FROM lead_activities a
            WHERE a.lead_id = b.lead_id AND a.type = 'call' AND a.created_at > b.generated_at
          )
        )
      ORDER BY b.due_at ASC NULLS LAST
      LIMIT ${limit}
    `)) as unknown as Array<{
      id: string;
      organization_id: string;
      lead_id: string;
      conversation_id: string;
      description: string | null;
      escalation_category: string | null;
      source: string | null;
      task_type: string | null;
      description_from_brief: boolean | null;
      lead_name: string | null;
    }>;
    const orgs = new Set<string>();
    for (const r of rows) {
      const taskKind =
        r.source === 'scheduled_nfd'
          ? 'scheduled'
          : r.source === 'stale_reminder'
            ? 'stale'
            : r.task_type === 'human_owned_follow_up'
              ? 'human_owned'
              : 'escalation';
      await this.generateAndAttachBrief({
        taskId: r.id,
        organizationId: r.organization_id,
        leadId: r.lead_id,
        conversationId: r.conversation_id,
        leadName: r.lead_name,
        // A description the last brief wrote is that brief's advice, not why the task exists.
        reason: r.description_from_brief ? SCHEDULED_NFD_GENERIC_DESCRIPTION : r.description,
        escalationCategory: r.escalation_category,
        taskKind,
        extraMetadata: { agentBriefRefreshedAt: new Date().toISOString() },
        onlyWhileOpen: true,
      });
      orgs.add(r.organization_id);
    }
    for (const orgId of orgs) this.emitTaskUpdated(orgId);
    return rows.length;
  }

  /**
   * R3 (audit 2026-11-10): a passive-activity / AI-paused reply task stayed "urgent" for five days
   * after the customer went quiet. Urgent → high once the customer has not written for 48h since
   * the task was made. Closing on the agent's reply is sweepWorkedTasks' job.
   */
  async relaxQuietUrgentTasks(): Promise<number> {
    const rows = (await this.db.execute(sql`
      UPDATE tasks t
      SET priority = 'high',
          metadata = coalesce(t.metadata, '{}'::jsonb)
            || jsonb_build_object('priorityRelaxedAt', now(), 'priorityRelaxedFrom', 'urgent'),
          updated_at = now()
      WHERE t.status IN ('todo', 'in_progress', 'blocked')
        AND t.deleted_at IS NULL
        AND t.priority = 'urgent'
        AND t.source IN ('passive_activity', 'customer_reply_while_paused')
        AND t.conversation_id IS NOT NULL
        AND t.created_at < now() - interval '48 hours'
        AND NOT EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = t.conversation_id AND m.sender_type = 'customer'
            AND m.deleted_at IS NULL AND m.created_at > now() - interval '48 hours'
        )
      RETURNING t.organization_id
    `)) as unknown as Array<{ organization_id: string }>;
    for (const orgId of new Set(rows.map((r) => r.organization_id))) this.emitTaskUpdated(orgId);
    return rows.length;
  }

  /**
   * R5 (audit 2026-11-10): a lead with no real name showed as "Silent: Lead — no reply 14h". Use the
   * name when it is a real one, else the phone's last digits and the lead source ("…5206 · IndiaMART").
   */
  private async taskLeadLabel(leadId: string, name: string | null | undefined): Promise<string> {
    const real = usableCustomerName(name);
    if (real) return real;
    let row: { phone: string | null; source: string | null } | undefined;
    try {
      [row] = await this.db
        .select({ phone: leads.phone, source: leads.source })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);
    } catch {
      row = undefined;
    }
    const digits = String(row?.phone || '').replace(/\D/g, '');
    const source = row?.source && isLeadSource(row.source) ? LEAD_SOURCE_LABELS[row.source] : null;
    const parts = [digits.length >= 4 ? `…${digits.slice(-4)}` : null, source].filter(Boolean);
    return parts.length ? parts.join(' · ') : (String(name || '').trim() || 'Lead');
  }

  /** "Bottochino · 20000 sqft" from the lead's facts, or '' (R1 title for a scheduled follow-up). */
  private async taskLeadHeadline(leadId: string): Promise<string> {
    try {
      return await this.loadTaskLeadHeadline(leadId);
    } catch {
      return ''; // title detail only — never blocks the task
    }
  }

  private async loadTaskLeadHeadline(leadId: string): Promise<string> {
    const [row] = await this.db
      .select({
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!row) return '';
    const q = resolveQualification([
      { name: 'agent', data: row.facts as Record<string, unknown> },
      { name: 'ai', data: row.extractedData as Record<string, unknown> },
      { name: 'lead', data: row.customerData as Record<string, unknown> },
      { name: 'ai', data: (row.aiMemory || {}) },
    ]) as Record<string, { value?: unknown } | undefined>;
    const text = (v: unknown) => textOf(v).trim().slice(0, 40);
    const material = text(q.material_type?.value);
    const qty = text(q.quantity_sqft?.value);
    const sqft = qty ? (/sq|ft/i.test(qty) ? qty : `${qty} sqft`) : '';
    return [material, sqft].filter(Boolean).join(' · ');
  }

  private async generateAndAttachBrief(params: {
    taskId: string;
    organizationId: string;
    leadId: string;
    conversationId: string;
    leadName?: string | null;
    reason?: string | null;
    escalationCategory?: string | null;
    taskKind: 'escalation' | 'stale' | 'scheduled' | 'human_owned' | 'backfill';
    /** Extra metadata keys merged in with the brief (never the row's metadata — the write is a jsonb merge). */
    extraMetadata?: Record<string, unknown> | null;
    /** Team notes / calls newer than this reach the brief (see GenerateBriefInput.internalSince). */
    internalSince?: Date | string | null;
    /** Background refresh: do not write onto a task completed while the brief was generating. */
    onlyWhileOpen?: boolean;
  }): Promise<void> {
    try {
      const brief = await this.taskAgentBrief.generateBrief({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        leadName: params.leadName,
        reason: params.reason,
        escalationCategory: params.escalationCategory,
        taskKind: params.taskKind,
        taskId: params.taskId,
        internalSince: params.internalSince,
      });
      await this.taskAgentBrief.attachBriefToTask(params.taskId, params.extraMetadata, brief, {
        onlyWhileOpen: params.onlyWhileOpen,
      });
      // R1: the generic "Next follow-up date reached…" line was the whole card text on 13 of 34
      // audited tasks. Put the brief's next step there, and keep it current on brief refreshes.
      const next = brief.source === 'ai' ? (brief.agentShould || '').trim() : '';
      if (next) {
        await this.db
          .update(tasks)
          .set({
            description: next.slice(0, 1000),
            metadata: sql`coalesce(${tasks.metadata}, '{}'::jsonb) || '{"descriptionFromBrief": true}'::jsonb`,
          })
          .where(
            and(
              eq(tasks.id, params.taskId),
              sql`(${tasks.description} = ${SCHEDULED_NFD_GENERIC_DESCRIPTION} OR ${tasks.metadata}->>'descriptionFromBrief' = 'true')`,
            ),
          );
      }
    } catch (err: any) {
      this.logger.warn(
        `Could not attach AI brief to task ${params.taskId}: ${err?.message || err}`,
      );
    }
  }

  private async loadLeadSummariesForTasks(
    organizationId: string,
    leadIds: string[],
    taskRows: {
      leadId: string | null;
      leadName: string | null;
      leadPhone: string | null;
      customerPhone: string | null;
      extractedData?: Record<string, unknown> | null;
    }[],
    /** Filled with the card facts (lead type, tags, quantity, timeline) from the same rows. */
    cardByLeadId?: Map<string, TaskLeadCard>,
  ): Promise<Map<string, LeadSummaryItem[]>> {
    const summaryByLeadId = new Map<string, LeadSummaryItem[]>();
    if (leadIds.length === 0) return summaryByLeadId;

    const leadMetaById = new Map(
      taskRows
        .filter((r): r is typeof r & { leadId: string } => !!r.leadId)
        .map((r) => [
          r.leadId,
          {
            leadName: r.leadName,
            phone: resolveDisplayPhone({
              leadPhone: r.leadPhone,
              conversationCustomerPhone: r.customerPhone,
              extractedData: r.extractedData || {},
            }),
          },
        ]),
    );

    const detailRows = await this.db
      .select({
        leadId: leads.id,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        leadPhone: leads.phone,
        leadName: leads.name,
        stageName: leadStages.name,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
        conversationExtractedData: leadConversationStates.extractedData,
        tags: leads.tags,
        segmentLabel: nurtureSegments.label,
      })
      .from(leads)
      .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(
        leadConversationStates,
        eq(leadConversationStates.leadId, leads.id),
      )
      .where(
        and(
          eq(leads.organizationId, organizationId),
          inArray(leads.id, leadIds),
        ),
      );

    const index = this.leadFields
      ? await this.leadFields.index(organizationId)
      : undefined;
    for (const row of detailRows) {
      // lead_conversation_states is not unique per lead — keep first row only.
      if (summaryByLeadId.has(row.leadId)) continue;
      const meta = leadMetaById.get(row.leadId);
      if (cardByLeadId) {
        const q = resolveQualification([
          { name: 'agent', data: row.facts as Record<string, unknown> },
          { name: 'ai', data: row.extractedData as Record<string, unknown> },
          { name: 'ai', data: row.conversationExtractedData as Record<string, unknown> },
          { name: 'lead', data: row.customerData as Record<string, unknown> },
          { name: 'ai', data: (row.aiMemory || {}) },
        ]);
        const leadTypeFact = resolveLeadTypeFact([
          row.facts as Record<string, unknown>,
          row.extractedData as Record<string, unknown>,
          row.customerData as Record<string, unknown>,
        ]);
        cardByLeadId.set(row.leadId, {
          leadType: row.segmentLabel || leadTypeFact,
          tags: Array.isArray(row.tags) ? (row.tags).filter(Boolean) : [],
          quantity: q.quantity_sqft?.value ?? null,
          timeline: q.timeline?.value ?? null,
        });
      }
      summaryByLeadId.set(
        row.leadId,
        buildLeadSummary({
          facts: (row.facts as Record<string, unknown>) || {},
          leadStateData: (row.extractedData as Record<string, unknown>) || {},
          conversationStateData:
            (row.conversationExtractedData as Record<string, unknown>) || {},
          customerData: (row.customerData as Record<string, unknown>) || {},
          aiMemory: row.aiMemory || {},
          phone: row.leadPhone || meta?.phone || null,
          stageName: row.stageName,
          leadName: row.leadName || meta?.leadName || null,
          index,
        }),
      );
    }

    for (const leadId of leadIds) {
      if (summaryByLeadId.has(leadId)) continue;
      const meta = leadMetaById.get(leadId);
      summaryByLeadId.set(
        leadId,
        buildLeadSummary({
          phone: meta?.phone || null,
          leadName: meta?.leadName || null,
        }),
      );
    }

    return summaryByLeadId;
  }

  private async loadLastCustomerMessages(
    conversationIds: string[],
  ): Promise<Map<string, { content: string; createdAt: string }>> {
    const byConversationId = new Map<
      string,
      { content: string; createdAt: string }
    >();
    if (conversationIds.length === 0) return byConversationId;

    // One backward index probe per conversation (messages_conv_created_sender_idx).
    const rows = await this.db.execute(sql`
      SELECT c.id AS conversation_id, m.content, m.created_at
      FROM unnest(ARRAY[${sql.join(
        conversationIds.map((id) => sql`${id}`),
        sql`, `,
      )}]::uuid[]) AS c(id)
      CROSS JOIN LATERAL (
        SELECT content, created_at
        FROM messages
        WHERE conversation_id = c.id
          AND sender_type = 'customer'
          AND is_internal = false
          AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) m
    `);

    for (const row of rows as any[]) {
      const conversationId = row.conversation_id as string | undefined;
      if (!conversationId) continue;
      const content = this.formatMessageContent(String(row.content || ''));
      if (!content) continue;
      const createdAtRaw = row.created_at;
      byConversationId.set(conversationId, {
        content: content.length > 500 ? `${content.slice(0, 497)}…` : content,
        createdAt:
          createdAtRaw instanceof Date
            ? createdAtRaw.toISOString()
            : new Date(createdAtRaw).toISOString(),
      });
    }

    return byConversationId;
  }

  private formatMessageContent(content: string): string {
    if (!content) return '';
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed.message === 'string') {
        return parsed.message.trim();
      }
    } catch {
      // plain text
    }
    return content.trim();
  }

  /** Latest agent-notify time per lead, one query for the whole task list. */
  private async loadLastAgentNotifyAt(
    organizationId: string,
    leadIds: string[],
  ): Promise<Map<string, string>> {
    const byLeadId = new Map<string, string>();
    if (leadIds.length === 0) return byLeadId;

    const rows = await this.db
      .selectDistinctOn([leadActivities.leadId], {
        leadId: leadActivities.leadId,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          inArray(leadActivities.leadId, leadIds),
          inArray(leadActivities.type, [...AGENT_NOTIFY_ACTIVITY_TYPES]),
        ),
      )
      .orderBy(leadActivities.leadId, desc(leadActivities.createdAt));

    for (const row of rows) {
      if (!row.leadId) continue;
      const meta = (row.metadata as Record<string, unknown>) || {};
      const lastPingAt = meta.lastPingAt as string | undefined;
      byLeadId.set(row.leadId, lastPingAt || row.createdAt.toISOString());
    }
    return byLeadId;
  }

  private async findOpenEscalationTask(organizationId: string, leadId: string) {
    const [row] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.taskType, ESCALATION_TASK_TYPE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    return row || null;
  }

  /**
   * Insert a lead task only if no open task exists for this chat — checked again under a
   * per-conversation advisory lock, so concurrent handlers (photo burst, webhook fan-out)
   * create one task, not one each. Returns null when an open task already exists.
   * The re-check reads through this.db: the lock holder commits its insert before the lock
   * is released, so the next handler sees it (READ COMMITTED).
   */
  private async insertTaskUnlessOpen(
    organizationId: string,
    leadId: string,
    conversationId: string,
    values: typeof tasks.$inferInsert,
  ): Promise<typeof tasks.$inferSelect | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${OPEN_TASK_CREATE_LOCK_NS}, hashtext(${organizationId + ':' + conversationId}))`,
      );
      if (await this.findOpenTaskAcrossTypes(organizationId, leadId)) return null;
      const [task] = await tx.insert(tasks).values(values).returning();
      return task ?? null;
    });
  }

  private async findOpenTaskAcrossTypes(
    organizationId: string,
    leadId: string,
  ) {
    const rows = await this.findOpenTasksAcrossTypes(organizationId, leadId);
    return rows[0] || null;
  }

  /**
   * Leads whose real phone ends in [last10]: lead.phone through the
   * phone-tail index, plus phones a social (PSID) lead gave in chat
   * (lead_states), checked only on the org's few social leads.
   */
  private async findPhoneTwinLeadIds(
    organizationId: string,
    last10: string,
  ): Promise<string[]> {
    const byPhone = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          // Same expression as leads_import_phone_tail_idx.
          sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
          sqlDigitsLast10Equals(sql`${leads.phone}`, last10),
        ),
      )
      .limit(50);
    const social = await this.socialLeadIdsFor(organizationId);
    const byChatPhone = social.length
      ? await this.db
          .select({ id: leadStates.leadId })
          .from(leadStates)
          .where(
            and(
              inArray(leadStates.leadId, social),
              or(
                sqlDigitsLast10Equals(
                  sql`${leadStates.extractedData}->>'phone'`,
                  last10,
                ),
                sqlDigitsLast10Equals(
                  sql`${leadStates.extractedData}->>'mobileNumber'`,
                  last10,
                ),
                sqlDigitsLast10Equals(
                  sql`${leadStates.extractedData}->>'phoneNumber'`,
                  last10,
                ),
              ),
            ),
          )
          .limit(50)
      : [];
    return [...new Set([...byPhone, ...byChatPhone].map((r) => r.id))];
  }

  private async socialLeadIdsFor(organizationId: string): Promise<string[]> {
    const cached = this.socialLeadIds.get(organizationId);
    if (cached && Date.now() - cached.at < 60_000) return cached.ids;
    const rows = await this.db
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(conversations, eq(conversations.id, leads.conversationId))
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          isNull(leads.deletedAt),
          // Cheap guards first; same rule as isPlatformSenderId.
          sql`length(${conversations.customerPhone}) >= 14`,
          sql`${conversations.customerPhone} NOT LIKE '+%'`,
          sql`length(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g')) BETWEEN 14 AND 20`,
        ),
      );
    const ids = rows.map((r) => r.id);
    this.socialLeadIds.set(organizationId, { at: Date.now(), ids });
    return ids;
  }

  /**
   * Open agent/escalation tasks for this lead, its conversation, and social↔WA
   * twins (same real last-10 phone or merged_into pointer). Messenger/IG
   * tasks must close when the agent replies on the WhatsApp twin.
   */
  private async findOpenTasksAcrossTypes(
    organizationId: string,
    leadId: string,
  ) {
    const [lead] = await this.db
      .select({
        conversationId: leads.conversationId,
        phone: leads.phone,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    const conversationId = lead?.conversationId || null;

    let convPhone: string | null = null;
    let mergedIntoId: string | null = null;
    if (conversationId) {
      const [conv] = await this.db
        .select({
          customerPhone: conversations.customerPhone,
          mergedIntoConversationId: conversations.mergedIntoConversationId,
        })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      convPhone = conv?.customerPhone ?? null;
      mergedIntoId = conv?.mergedIntoConversationId ?? null;
    }

    const [state, mergedFromRows] = await Promise.all([
      this.db
        .select({ extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId))
        .limit(1)
        .then((rows) => rows[0] || null),
      conversationId
        ? this.db
            .select({ id: conversations.id })
            .from(conversations)
            .where(
              and(
                eq(conversations.organizationId, organizationId),
                eq(conversations.mergedIntoConversationId, conversationId),
              ),
            )
        : Promise.resolve([] as { id: string }[]),
    ]);

    const last10 = taskMatchLast10({
      leadPhone: lead?.phone,
      conversationPhone: convPhone,
      extractedData: (state?.extractedData as Record<string, unknown>) || null,
    });

    const twins = last10
      ? await this.db
          .select({
            id: conversations.id,
            customerPhone: conversations.customerPhone,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, organizationId),
              isNull(conversations.deletedAt),
              sqlDigitsLast10Equals(sql`${conversations.customerPhone}`, last10),
            ),
          )
      : [];

    const relatedIds = collectRelatedConversationIds({
      conversationId,
      mergedIntoId,
      mergedFromIds: mergedFromRows.map((row) => row.id),
      phoneTwinIds: twins
        .filter((row) => !isPlatformSenderId(row.customerPhone))
        .map((row) => row.id),
    });
    const relatedListSql =
      relatedIds.length > 0
        ? sql.join(
            relatedIds.map((id) => sql`${id}`),
            sql`, `,
          )
        : null;

    // Phone twins, as indexed lookups. One OR over leads + lead_states phone
    // fields was a full scan of both (~75k rows each) on every message.
    const twinLeadIds = last10
      ? await this.findPhoneTwinLeadIds(organizationId, last10)
      : [];
    const twinLeadMatch = twinLeadIds.length
      ? inArray(tasks.leadId, twinLeadIds)
      : sql`false`;

    return this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          inArray(tasks.taskType, [ESCALATION_TASK_TYPE, WORKPLACE_TASK_TYPE]),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
          or(
            isNull(tasks.source),
            and(
              sql`${tasks.source} <> ${OWNER_CREATED_SOURCE}`,
              // Promise tasks close on media / price only (onTeamOutboundForPromise).
              sql`${tasks.source} <> ${PROMISE_TASK_SOURCE}`,
            ),
          ),
          or(
            eq(tasks.leadId, leadId),
            relatedListSql
              ? sql`${tasks.conversationId} IN (${relatedListSql})`
              : sql`false`,
            relatedListSql
              ? sql`${tasks.leadId} IN (
                  SELECT id FROM leads
                  WHERE organization_id = ${organizationId}
                    AND deleted_at IS NULL
                    AND conversation_id IN (${relatedListSql})
                )`
              : sql`false`,
            twinLeadMatch,
          ),
        ),
      );
  }

  async onHumanOwnedActivity(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId: string;
    leadName: string;
    description?: string;
    /**
     * The inbound message that triggered this (existing leads). When given, the
     * paused-reply gate runs: stop-labelled chats and media / greeting-only
     * messages get no task. Omitted for a brand-new lead's first message.
     */
    messageContent?: string | null;
    /** Media facts for that message (type + thumbnail / URL), so a photo can be looked at. */
    messageMedia?: InboundMediaInfo;
  }): Promise<void> {
    if (
      await this.skipForVendorOrStopLabel(params.organizationId, params.leadId, params.conversationId, 'passive_activity')
    )
      return;
    if (params.messageContent !== undefined) {
      const gate = await this.pausedReplyGate(
        params.organizationId,
        params.conversationId,
        { content: params.messageContent, media: params.messageMedia },
      );
      if (!gate.create && gate.reason === AWAITING_MEDIA) {
        const { messageContent: _c, messageMedia: _m, ...rest } = params;
        await this.deferUntilMediaSettles(params.conversationId, { kind: 'human_owned', params: rest });
        return;
      }
      if (!gate.create) {
        await this.logTaskActivity(params.organizationId, params.leadId, {
          type: 'paused_reply_task_skipped',
          description:
            gate.reason === 'low_signal_message' || gate.reason === 'greeting_image'
              ? 'Customer sent a greeting / forward on a manual number — no task'
              : 'Customer wrote on a stopped chat — no task',
          metadata: { reason: gate.reason, conversationId: params.conversationId },
        });
        return;
      }
    }

    const existing = await this.findOpenTaskAcrossTypes(
      params.organizationId,
      params.leadId,
    );
    if (existing) return;

    const assignedUserId = await this.resolveFollowupTaskAssignee({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      preferredUserId: params.assignedUserId,
    });
    if (!assignedUserId) {
      this.logger.warn(
        `Skipping human-owned task for lead ${params.leadId}: no assignee`,
      );
      return;
    }

    const dueAt = new Date(Date.now() + 4 * 60 * 60 * 1000); // 4h SLA
    const title = `Human follow up: ${params.leadName}`;

    const task = await this.insertTaskUnlessOpen(
      params.organizationId,
      params.leadId,
      params.conversationId,
      {
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: assignedUserId,
        title,
        description:
          params.description ||
          'Passive instance activity — manual follow-up needed',
        status: 'todo',
        priority: 'medium',
        taskType: 'human_owned_follow_up',
        source: 'passive_activity',
        dueAt,
      },
    );
    // Another handler for the same chat created it a moment ago.
    if (!task) return;

    await this.logTaskActivity(params.organizationId, params.leadId, {
      type: 'task_created',
      description: `Human task created — due ${dueAt.toLocaleString()}`,
      metadata: { taskId: task.id },
    });

    try {
      await this.notificationsService.createNotification(
        params.organizationId,
        assignedUserId,
        'New Human Task',
        `New customer message received on your passive instance. A manual follow-up task has been created for lead "${params.leadName}".`,
        'lead_assigned',
        { leadId: params.leadId, taskId: task.id },
      );
    } catch (err: any) {
      this.logger.error(
        `Failed to trigger in-app notification: ${err.message}`,
      );
    }

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      leadName: params.leadName,
      reason: task.description,
      escalationCategory: null,
      taskKind: 'human_owned',
    });

    this.emitTaskUpdated(params.organizationId);
  }

  async onSuccessorDealOpened(params: {
    organizationId: string;
    previousLeadId?: string | null;
    newLeadId: string;
    conversationId: string;
  }): Promise<void> {
    const priorId = params.previousLeadId;
    if (priorId) {
      await this.completeOpenTask(params.organizationId, priorId, {
        reason: 'superseded_by_new_deal',
      });
      await this.db
        .update(leadFollowups)
        .set({
          status: 'cancelled',
          outcome: 'Superseded by new deal on this conversation',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(leadFollowups.leadId, priorId),
            eq(leadFollowups.organizationId, params.organizationId),
            eq(leadFollowups.status, 'scheduled'),
          ),
        );
    }
    this.emitTaskUpdated(params.organizationId);
  }

  private async completeOpenTask(
    organizationId: string,
    leadId: string,
    options: {
      reason: TaskCompletedReason;
      silent?: boolean;
      /** Soft-exclude these task sources (e.g. keep ops tasks on reassign). */
      excludeSources?: string[];
    },
  ): Promise<void> {
    let openRows = await this.findOpenTasksAcrossTypes(
      organizationId,
      leadId,
    );
    if (options.excludeSources?.length) {
      const excluded = new Set(options.excludeSources);
      openRows = openRows.filter(
        (row) => !row.source || !excluded.has(row.source),
      );
    }
    if (openRows.length === 0) return;

    const completedAt = new Date();
    for (const open of openRows) {
      await this.db
        .update(tasks)
        .set({
          status: 'done',
          completedAt,
          completedReason: options.reason,
          updatedAt: completedAt,
        })
        .where(eq(tasks.id, open.id));

      if (!options.silent && open.leadId) {
        const typeLabel = taskTypeLabel(open.taskType);
        await this.logTaskActivity(organizationId, open.leadId, {
          type: 'task_completed',
          description: `${typeLabel} task completed — ${options.reason.replace(/_/g, ' ')}`,
          metadata: { taskId: open.id, reason: options.reason },
        });
      }

      await this.closeChildHelpSlips(organizationId, open.id, completedAt);

    await this.materializeNextOccurrence(open).catch((err) => {
        this.logger.warn(
          `Failed to materialize next occurrence for task ${open.id}: ${err?.message || err}`,
        );
      });
    }

    this.emitTaskUpdated(organizationId);
  }

  /** Complete open ops-linked tasks when a stage advances or record finishes. */
  async completeOpsLinkedTasks(
    organizationId: string,
    opsRecordId: string,
    opsStageId?: string | null,
  ) {
    const conditions: any[] = [
      eq(tasks.organizationId, organizationId),
      isNull(tasks.deletedAt),
      inArray(tasks.status, [...OPEN_STATUSES]),
      eq(tasks.source, OPERATIONS_SOURCE),
      sql`${tasks.metadata}->>'opsRecordId' = ${opsRecordId}`,
    ];
    if (opsStageId) {
      conditions.push(
        sql`${tasks.metadata}->>'opsStageId' = ${opsStageId}`,
      );
    }

    const open = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(...conditions));

    if (!open.length) return { completed: 0 };

    await this.db
      .update(tasks)
      .set({
        status: 'done',
        completedAt: new Date(),
        completedReason: 'manual',
        updatedAt: new Date(),
      })
      .where(
        inArray(
          tasks.id,
          open.map((r) => r.id),
        ),
      );

    this.emitTaskUpdated(organizationId);
    return { completed: open.length };
  }

  /**
   * Owner/admin/manager creates an Office task (one-time or recurring).
   * MCP `create_task` always lands in category MCP with cleaned copy.
   */
  async createWorkplaceTask(
    organizationId: string,
    createdById: string,
    body: {
      title: string;
      description?: string;
      assignedToId: string;
      leadId?: string | null;
      conversationId?: string | null;
      dueAt: string;
      priority?: 'low' | 'medium' | 'high' | 'urgent';
      category?: string | null;
      recurrenceRule?: TaskRecurrenceRule | null;
      via?: 'mcp' | 'ui';
    },
  ) {
    const dueAt = new Date(body.dueAt);
    if (Number.isNaN(dueAt.getTime())) {
      throw new BadRequestException('Invalid dueAt');
    }
    const rule = body.recurrenceRule
      ? parseRecurrenceRule(body.recurrenceRule)
      : null;
    const isRecurring = !!(rule && rule.frequency !== 'once');
    const fromMcp = body.via === 'mcp';
    const title = fromMcp
      ? sanitizeMcpTaskText(body.title, 255) || 'Follow up'
      : body.title.trim().slice(0, 255);
    const description = fromMcp
      ? sanitizeMcpTaskText(body.description, 2000) || null
      : body.description?.trim().slice(0, 2000) || null;
    const category = fromMcp
      ? MCP_TASK_CATEGORY
      : body.category?.trim() || null;

    let conversationId = body.conversationId || null;
    if (!conversationId && body.leadId) {
      const [lead] = await this.db
        .select({ conversationId: leads.conversationId })
        .from(leads)
        .where(
          and(
            eq(leads.id, body.leadId),
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      conversationId = lead?.conversationId || null;
    }

    const [row] = await this.db
      .insert(tasks)
      .values({
        organizationId,
        title,
        description,
        status: 'todo',
        priority: body.priority || 'medium',
        assignedToId: body.assignedToId,
        leadId: body.leadId || null,
        conversationId,
        taskType: WORKPLACE_TASK_TYPE,
        source: OWNER_CREATED_SOURCE,
        dueAt,
        recurrenceRule: isRecurring ? rule : null,
        recurrenceParentId: null,
        occurrenceIndex: isRecurring ? '0' : null,
        metadata: {
          createdById,
          seriesRoot: true,
          ...(fromMcp ? { createdVia: 'mcp' } : {}),
          ...(category ? { category } : {}),
        },
      })
      .returning();

    if (row.leadId && row.assignedToId) {
      await this.syncLeadOwnerToTaskAssignee(organizationId, row.leadId, row.assignedToId);
    }
    this.emitTaskUpdated(organizationId);
    if (row.assignedToId && row.assignedToId !== createdById) {
      await this.notifyTaskAssigned(organizationId, row);
    }
    return {
      ...row,
      typeLabel: fromMcp ? 'MCP' : 'Office',
      displayType: fromMcp ? 'MCP' : 'Office',
      category,
      dueAt: row.dueAt?.toISOString() || null,
      createdAt: row.createdAt.toISOString(),
      segment: classifySegment({
        status: row.status,
        dueAt: row.dueAt,
        completedAt: row.completedAt,
      }),
      delayHours: null,
    };
  }

  /**
   * AI orchestration redesign — `schedule_task`, the Act-loop tool letting the live AI put a
   * future-dated work item on the calendar mid-conversation (e.g. "send a quote by Friday", "site
   * visit next Tuesday") — distinct from `schedule_followup`, which nudges the LEAD again later, not
   * a human. Assigns to the conversation's current assignedUserId when known; otherwise the R8
   * fallback chain picks someone (routing rule's agent → overflow agent → default notifier →
   * owner), so the task is never unassigned. No dedupe — unlike escalation tasks, an AI-scheduled work
   * item is a reminder, and a lead can reasonably have more than one at once.
   */
  async createAiInitiatedTask(params: {
    organizationId: string;
    leadId?: string | null;
    conversationId?: string | null;
    assignedUserId?: string | null;
    title: string;
    description?: string | null;
    dueAt: Date;
  }) {
    if (
      (params.leadId || params.conversationId) &&
      (await this.skipForVendorOrStopLabel(
        params.organizationId,
        params.leadId,
        params.conversationId,
        AI_SCHEDULED_SOURCE,
      ))
    )
      return null;
    const [row] = await this.db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        title: params.title.trim().slice(0, 255),
        description: params.description?.trim().slice(0, 2000) || null,
        status: 'todo',
        priority: 'medium',
        assignedToId:
          params.assignedUserId ||
          (await this.fallbackTaskAssignee(params.organizationId, params.leadId || null)),
        leadId: params.leadId || null,
        conversationId: params.conversationId || null,
        taskType: AI_SCHEDULED_TASK_TYPE,
        source: AI_SCHEDULED_SOURCE,
        dueAt: params.dueAt,
      })
      .returning();

    this.emitTaskUpdated(params.organizationId);
    return row;
  }

  /** A help slip still open on a finished task has nothing left to solve. */
  private async closeChildHelpSlips(
    organizationId: string,
    parentTaskId: string,
    at: Date,
  ) {
    await this.db
      .update(tasks)
      .set({
        status: 'done',
        completedAt: at,
        completedReason: 'parent_closed',
        updatedAt: at,
      })
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.taskType, 'help_slip'),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->>'parentTaskId' = ${parentTaskId}`,
        ),
      );
  }

  async completeTaskById(
    organizationId: string,
    userId: string,
    role: string,
    taskId: string,
    body: {
      remark?: string;
      force?: boolean;
      proof?: {
        files?: unknown;
        number?: unknown;
        via?: 'app' | 'mcp' | 'whatsapp';
      };
      /** The slip that did a form task (set only by the worker's form submit). */
      formSubmissionId?: string;
      /**
       * `'undo'` = Brain History undo re-closing a task it reopened (WS-M): the row is written
       * as it was, proof is not asked again and the completion listeners (recurrence, child help
       * slips, lead-context refresh) stay quiet. The timeline row is of type `undo`.
       */
      source?: 'undo';
    },
  ) {
    const teamScope = await resolveTeamDataScope(this.db, organizationId, {
      userId,
      role,
    });
    const [open] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!open) throw new BadRequestException('Task not found');
    if (open.status === 'done') {
      return { ok: true, alreadyDone: true };
    }
    if (body.source === 'undo') {
      return this.recloseAfterUndo(organizationId, userId, open);
    }
    // A help slip is closed with "Hal ho gaya" so its blocked task opens again.
    if (open.taskType === 'help_slip') {
      throw new TeError('task.helpSlipCloseFromSlip');
    }
    // Task Engine steps close only when their Ops Form is submitted (or skipped).
    if (open.taskType === 'fms') {
      const proof = open.metadata?.proof;
      if (proof !== 'none' || open.status === 'skipped') {
        throw new TeError('task.closesByForm');
      }
    }
    if (!canAccessAssignedUser(teamScope, open.assignedToId)) {
      throw new BadRequestException('Not allowed to complete this task');
    }
    if (body.force && isAgent(role)) {
      throw new BadRequestException('Only managers can force-complete tasks');
    }
    // A task with a form closes when that form is sent (a manager's force skips it).
    if (open.formId && !body.formSubmissionId && !body.force) {
      throw new TeError('task.closesByForm');
    }
    // Proof the task asks for (Task Engine Phase 2 S1) — a manager's force skips it;
    // a sent form is the proof.
    const proof = body.formSubmissionId
      ? { value: null, error: null }
      : completionProof(open.proofType, body.proof, userId, organizationId);
    if (proof.error && !body.force) throw new TeError(proof.error);

    const completedAt = new Date();
    const meta = {
      ...((open.metadata as Record<string, unknown>) || {}),
      completedById: userId,
      ...(body.remark?.trim()
        ? { completionRemark: body.remark.trim().slice(0, 2000) }
        : {}),
    };
    const reason: TaskCompletedReason = body.force
      ? 'force_complete'
      : 'agent_completed';

    await this.db
      .update(tasks)
      .set({
        status: 'done',
        completedAt,
        completedReason: reason,
        metadata: meta,
        ...(proof.value ? { proof: proof.value } : {}),
        ...(body.formSubmissionId
          ? { formSubmissionId: body.formSubmissionId }
          : {}),
        updatedAt: completedAt,
      })
      .where(eq(tasks.id, open.id));

    if (open.leadId) {
      await this.logTaskActivity(organizationId, open.leadId, {
        type: 'task_completed',
        description: `${this.displayTypeLabel(open)} task completed — ${reason.replace(/_/g, ' ')}`,
        metadata: {
          taskId: open.id,
          reason,
          remark: body.remark?.trim() || null,
          force: !!body.force,
          completedById: userId,
        },
      });
    }

    // A completion remark is team context for the lead's rolling summary.
    if (body.remark?.trim() && open.conversationId) {
      this.events?.emit(LEAD_CONTEXT_CHANGED, {
        organizationId,
        conversationId: open.conversationId,
        reason: 'task_remark',
      });
    }

    await this.closeChildHelpSlips(organizationId, open.id, completedAt);

    await this.materializeNextOccurrence(open).catch((err) => {
      this.logger.warn(
        `Failed to materialize next occurrence for task ${open.id}: ${err?.message || err}`,
      );
    });

    this.emitTaskUpdated(organizationId);
    return { ok: true, reason };
  }

  /** Metadata keys `completeTaskById` adds; a reopen removes them so the row reads as never done. */
  private static readonly COMPLETION_META_KEYS = ['completedById', 'completionRemark'] as const;

  /**
   * Brain History undo of a `task_done` row (addendum WS-M): put the task back to `todo` exactly as
   * it was, without the completion listeners. Nothing here materialises the next occurrence,
   * closes child help slips or refreshes the lead context, and the missed-task fallback holds off
   * because the `undo` timeline row counts as a person acting on the lead. Idempotent: an open
   * task returns `{ ok: true, alreadyOpen: true }`.
   */
  async reopenTaskById(
    organizationId: string,
    userId: string,
    taskId: string,
    opts: { source: 'undo'; note?: string },
  ): Promise<
    | { ok: true; alreadyOpen: true }
    | { ok: true; alreadyOpen?: false; previous: { completedAt: string | null; completedReason: string | null } }
  > {
    const [task] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new BadRequestException('Task not found');
    if (task.status !== 'done') return { ok: true, alreadyOpen: true };

    const now = new Date();
    const previousMeta = (task.metadata as Record<string, unknown>) || {};
    const meta: Record<string, unknown> = { ...previousMeta };
    for (const key of EscalationTaskService.COMPLETION_META_KEYS) delete meta[key];
    meta.reopenedByUndo = {
      byUserId: userId,
      at: now.toISOString(),
      completedAt: task.completedAt ? task.completedAt.toISOString() : null,
      completedReason: task.completedReason ?? null,
      completedById: (previousMeta.completedById as string | undefined) ?? null,
    };

    // Guarded by status so two undo taps (or undo + WhatsApp undo) reopen once.
    const [reopened] = await this.db
      .update(tasks)
      .set({
        status: 'todo',
        completedAt: null,
        completedReason: null,
        proof: null,
        metadata: meta,
        updatedAt: now,
      })
      .where(and(eq(tasks.id, task.id), eq(tasks.status, 'done')))
      .returning({ id: tasks.id });
    if (!reopened) return { ok: true, alreadyOpen: true };

    if (task.leadId) {
      await this.db.insert(leadActivities).values({
        organizationId,
        leadId: task.leadId,
        type: 'undo',
        description: `${this.displayTypeLabel(task)} task reopened — completion undone`,
        metadata: {
          undo: 'task_done',
          taskId: task.id,
          completedAt: task.completedAt ? task.completedAt.toISOString() : null,
          completedReason: task.completedReason ?? null,
          note: opts.note?.trim() || null,
        },
        performedById: userId,
      });
    }

    this.emitTaskUpdated(organizationId);
    return {
      ok: true,
      previous: {
        completedAt: task.completedAt ? task.completedAt.toISOString() : null,
        completedReason: task.completedReason ?? null,
      },
    };
  }

  /** `completeTaskById({ source: 'undo' })`: the undo of a reopen — close again, listeners quiet. */
  private async recloseAfterUndo(
    organizationId: string,
    userId: string,
    open: typeof tasks.$inferSelect,
  ) {
    const now = new Date();
    const previousMeta = (open.metadata as Record<string, unknown>) || {};
    const undoInfo = (previousMeta.reopenedByUndo as Record<string, unknown> | undefined) || {};
    const meta: Record<string, unknown> = { ...previousMeta, completedById: userId };
    delete meta.reopenedByUndo;
    const reason: TaskCompletedReason =
      (typeof undoInfo.completedReason === 'string' && (undoInfo.completedReason as TaskCompletedReason)) ||
      'manual';
    const [closed] = await this.db
      .update(tasks)
      .set({
        status: 'done',
        completedAt: now,
        completedReason: reason,
        metadata: meta,
        updatedAt: now,
      })
      .where(and(eq(tasks.id, open.id), inArray(tasks.status, [...OPEN_STATUSES])))
      .returning({ id: tasks.id });
    if (!closed) return { ok: true as const, alreadyDone: true as const };
    if (open.leadId) {
      await this.db.insert(leadActivities).values({
        organizationId,
        leadId: open.leadId,
        type: 'undo',
        description: `${this.displayTypeLabel(open)} task closed again — reopen undone`,
        metadata: { undo: 'task_reopen', taskId: open.id, reason },
        performedById: userId,
      });
    }
    this.emitTaskUpdated(organizationId);
    return { ok: true as const, reason };
  }

  /**
   * Edit an open task: title, description, due date, priority, assignee, Office category.
   * Managers only (agents work tasks, they don't reshape them). Task Engine steps / help slips
   * are edited from their own screens.
   */
  async updateTask(
    organizationId: string,
    userId: string,
    role: string,
    taskId: string,
    patch: {
      title?: string;
      description?: string | null;
      dueAt?: string;
      priority?: string;
      assignedToId?: string;
      category?: string | null;
      via?: 'mcp' | 'ui';
    },
  ) {
    if (isAgent(role)) {
      throw new BadRequestException('Only managers can edit tasks');
    }
    const teamScope = await resolveTeamDataScope(this.db, organizationId, {
      userId,
      role,
    });
    const [open] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!open) throw new BadRequestException('Task not found');
    if (!canAccessAssignedUser(teamScope, open.assignedToId)) {
      throw new BadRequestException('Not allowed to edit this task');
    }
    if (!(OPEN_STATUSES as readonly string[]).includes(open.status)) {
      throw new BadRequestException('Only open tasks can be edited');
    }
    if (open.taskType === 'fms' || open.taskType === 'help_slip') {
      throw new BadRequestException('Factory tasks are edited from the Task Engine');
    }

    const fromMcp = patch.via === 'mcp';
    const set: Partial<typeof tasks.$inferInsert> = { updatedAt: new Date() };
    const meta = { ...((open.metadata as Record<string, unknown>) || {}) };
    const changed: string[] = [];

    if (patch.title !== undefined) {
      const title = fromMcp
        ? sanitizeMcpTaskText(patch.title, 255)
        : patch.title.trim().slice(0, 255);
      if (!title) throw new BadRequestException('Title cannot be empty');
      set.title = title;
      changed.push('title');
    }
    if (patch.description !== undefined) {
      set.description = fromMcp
        ? sanitizeMcpTaskText(patch.description, 2000) || null
        : patch.description?.trim().slice(0, 2000) || null;
      changed.push('description');
    }
    if (patch.dueAt !== undefined) {
      const dueAt = new Date(patch.dueAt);
      if (Number.isNaN(dueAt.getTime())) {
        throw new BadRequestException('Invalid dueAt');
      }
      set.dueAt = dueAt;
      changed.push('dueAt');
      // A delegation's date move is counted (its colour), as in change_task_due.
      if (open.workKind === 'delegation' && open.dueAt?.getTime() !== dueAt.getTime()) {
        set.originalDueAt = open.originalDueAt ?? open.dueAt;
        set.dueChangeCount = open.dueChangeCount + 1;
        set.escalationLevel = 0;
      }
    }
    if (patch.priority !== undefined) {
      const p = patch.priority.trim().toLowerCase();
      if (!['low', 'medium', 'high', 'urgent'].includes(p)) {
        throw new BadRequestException('priority must be low, medium, high or urgent');
      }
      set.priority = p as 'low' | 'medium' | 'high' | 'urgent';
      changed.push('priority');
    }
    if (patch.assignedToId !== undefined && patch.assignedToId !== open.assignedToId) {
      const [member] = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, patch.assignedToId),
            isNull(organizationMemberships.blockedAt),
          ),
        )
        .limit(1);
      if (!member) throw new BadRequestException('Assignee is not in this organization (or is blocked)');
      if (!canAccessAssignedUser(teamScope, patch.assignedToId)) {
        throw new BadRequestException('Not allowed to assign to this user');
      }
      set.assignedToId = patch.assignedToId;
      changed.push('assignedToId');
    }
    // MCP tasks stay MCP; only owner-created Office tasks carry a free category.
    if (
      patch.category !== undefined &&
      !isMcpTaskCategory(textOf(meta.category)) &&
      open.source === OWNER_CREATED_SOURCE
    ) {
      const category = patch.category?.trim() || null;
      if (category) meta.category = category;
      else delete meta.category;
      changed.push('category');
    }
    if (!changed.length) return { ok: true, changed };

    meta.editedAt = new Date().toISOString();
    meta.editedById = userId;
    set.metadata = meta;
    await this.db.update(tasks).set(set).where(eq(tasks.id, open.id));
    if (set.dueChangeCount !== undefined) {
      await this.db.insert(taskEvents).values({
        organizationId,
        taskId: open.id,
        actorId: userId,
        event: 'due_changed',
        data: {
          from: open.dueAt?.toISOString() ?? null,
          to: set.dueAt!.toISOString(),
          count: set.dueChangeCount,
        },
      });
    }

    if (open.leadId) {
      await this.logTaskActivity(organizationId, open.leadId, {
        type: 'task_updated',
        description: `${this.displayTypeLabel(open)} task edited — ${changed.join(', ')}`,
        metadata: { taskId: open.id, changed, editedById: userId, via: patch.via || 'ui' },
      });
    }
    if (changed.includes('assignedToId') && open.leadId && set.assignedToId) {
      await this.syncLeadOwnerToTaskAssignee(organizationId, open.leadId, set.assignedToId, open.taskType);
    }
    this.emitTaskUpdated(organizationId);
    if (changed.includes('assignedToId') && set.assignedToId !== userId) {
      await this.notifyTaskAssigned(organizationId, { ...open, ...set });
    }
    return { ok: true, changed };
  }

  async updateTaskRemarks(
    organizationId: string,
    userId: string,
    role: string,
    taskId: string,
    remarks: string,
  ) {
    const teamScope = await resolveTeamDataScope(this.db, organizationId, {
      userId,
      role,
    });
    const [open] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!open) throw new BadRequestException('Task not found');
    if (!canAccessAssignedUser(teamScope, open.assignedToId)) {
      throw new BadRequestException('Not allowed to update this task');
    }

    const meta = {
      ...((open.metadata as Record<string, unknown>) || {}),
      remarks: remarks.trim().slice(0, 2000),
      remarksUpdatedAt: new Date().toISOString(),
      remarksUpdatedById: userId,
    };
    await this.db
      .update(tasks)
      .set({ metadata: meta, updatedAt: new Date() })
      .where(eq(tasks.id, open.id));
    this.emitTaskUpdated(organizationId);
    if (open.conversationId) {
      this.events?.emit(LEAD_CONTEXT_CHANGED, {
        organizationId,
        conversationId: open.conversationId,
        reason: 'task_remark',
      });
    }
    return { ok: true, remarks: meta.remarks };
  }

  /** Most brief rewrites per lead per day (Redis counter; no Redis → the memory debounce bounds it). */
  static readonly BRIEF_REFRESH_DAILY_CAP = 6;
  /** A brief younger than this is not rewritten. */
  static readonly BRIEF_REFRESH_MIN_AGE_MS = 10 * 60_000;

  /**
   * Rewrite the briefs of the lead's open tasks on that chat after the memory run consumed
   * human-added context (a call, a note, a task remark) — so "Customer said / Do this" never
   * contradicts what the team agreed. ≤3 tasks per call, newest first; a brief under 10 min old is
   * skipped; ≤6 rewrites per lead per day. Called by memory-extraction.worker.ts when
   * followupPolicy.taskBriefAutoRefresh is on.
   */
  async refreshOpenBriefsForLead(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    reason: string;
    /** The memory watermark before the run that triggered this refresh (see GenerateBriefInput.internalSince). */
    internalSince?: Date | string | null;
  }): Promise<number> {
    const rows = await this.db
      .select({
        id: tasks.id,
        description: tasks.description,
        escalationCategory: tasks.escalationCategory,
        metadata: tasks.metadata,
        leadName: leads.name,
      })
      .from(tasks)
      .innerJoin(leads, eq(leads.id, tasks.leadId))
      .where(
        and(
          eq(tasks.organizationId, params.organizationId),
          eq(tasks.leadId, params.leadId),
          // The lead's open work, whichever way it was opened: from the chat, the lead page, MCP or
          // routing (conversation_id null) — all of it goes stale after a call / note.
          or(isNull(tasks.conversationId), eq(tasks.conversationId, params.conversationId)),
          isNull(tasks.deletedAt),
          inArray(tasks.status, [...OPEN_STATUSES]),
          sql`COALESCE(${tasks.taskType}, '') NOT IN ('fms', 'help_slip')`,
        ),
      )
      .orderBy(desc(tasks.updatedAt))
      .limit(3);
    let changed = 0;
    for (const t of rows) {
      const brief = (t.metadata as Record<string, any> | null)?.agentBrief;
      const generatedAt = typeof brief?.generatedAt === 'string' ? Date.parse(brief.generatedAt) : 0;
      if (generatedAt && Date.now() - generatedAt < EscalationTaskService.BRIEF_REFRESH_MIN_AGE_MS) continue;
      if (this.redis) {
        const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const key = `brief-refresh:${params.leadId}:${day}`;
        const client = this.redis.getClient();
        const n = await client.incr(key);
        if (n === 1) await client.expire(key, 36 * 3600);
        if (n > EscalationTaskService.BRIEF_REFRESH_DAILY_CAP) break;
      }
      await this.generateAndAttachBrief({
        taskId: t.id,
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        leadName: t.leadName,
        reason: t.description,
        escalationCategory: t.escalationCategory,
        taskKind: 'backfill',
        // Merged into the row's current metadata at write time: a remark or completion written
        // while the brief was generating is kept, never overwritten from this snapshot.
        extraMetadata: { agentBriefRefreshedReason: params.reason },
        internalSince: params.internalSince,
        onlyWhileOpen: true,
      });
      changed += 1;
    }
    if (changed) this.emitTaskUpdated(params.organizationId);
    return changed;
  }

  async getTaskCategories(organizationId: string): Promise<string[]> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const catalog = (org?.settings as any)?.taskCategoryCatalog;
    return Array.isArray(catalog)
      ? catalog.filter((c: unknown) => typeof c === 'string' && c.trim())
      : [];
  }

  async updateTaskCategories(
    organizationId: string,
    categories: string[],
  ): Promise<string[]> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new BadRequestException('Organization not found');
    const cleaned = (categories || [])
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter(Boolean);
    await this.db
      .update(organizations)
      .set({
        settings: {
          ...((org.settings as Record<string, unknown>) || {}),
          taskCategoryCatalog: cleaned,
        },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return cleaned;
  }

  private async materializeNextOccurrence(completed: {
    id: string;
    organizationId: string;
    title: string;
    description: string | null;
    priority: string;
    assignedToId: string | null;
    leadId: string | null;
    conversationId: string | null;
    taskType: string | null;
    dueAt: Date | null;
    recurrenceRule: unknown;
    recurrenceParentId: string | null;
    occurrenceIndex: string | null;
    source?: string | null;
    metadata: unknown;
  }): Promise<void> {
    if (completed.taskType !== WORKPLACE_TASK_TYPE) return;

    let rule = parseRecurrenceRule(completed.recurrenceRule);
    let parentId = completed.recurrenceParentId || completed.id;
    const occurrenceIndex = parseInt(completed.occurrenceIndex || '0', 10) || 0;

    if (!rule && completed.recurrenceParentId) {
      const [parent] = await this.db
        .select({
          recurrenceRule: tasks.recurrenceRule,
        })
        .from(tasks)
        .where(eq(tasks.id, completed.recurrenceParentId))
        .limit(1);
      rule = parseRecurrenceRule(parent?.recurrenceRule);
    }
    if (!rule || rule.frequency === 'once' || !completed.dueAt) return;

    // Closed late: skip the days already gone so the next copy is not born overdue.
    let nextIndex = occurrenceIndex;
    let nextDue = nextDueAt(rule, completed.dueAt, nextIndex);
    const now = Date.now();
    for (let guard = 0; nextDue && nextDue.getTime() <= now && guard < 1000; guard++) {
      nextIndex += 1;
      nextDue = nextDueAt(rule, nextDue, nextIndex);
    }
    if (!nextDue) return;

    // Avoid duplicate open occurrences for the same series.
    const [existing] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, completed.organizationId),
          eq(tasks.recurrenceParentId, parentId),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (existing) return;

    const [root] = await this.db
      .select({ id: tasks.id, source: tasks.source, metadata: tasks.metadata })
      .from(tasks)
      .where(eq(tasks.id, parentId))
      .limit(1);
    if (!root) parentId = completed.id;

    // The copy stays the same kind of task as the series (owner-given / MCP),
    // so it keeps its Mark done and its bucket. Old copies said 'recurrence'.
    const series = root ?? completed;
    const seriesMeta = (series.metadata as Record<string, unknown>) || {};
    const source =
      series.source && series.source !== 'recurrence'
        ? series.source
        : OWNER_CREATED_SOURCE;
    const carried: Record<string, unknown> = {};
    for (const key of ['category', 'createdById', 'createdVia']) {
      if (seriesMeta[key] != null) carried[key] = seriesMeta[key];
    }

    await this.db.insert(tasks).values({
      organizationId: completed.organizationId,
      title: completed.title,
      description: completed.description,
      status: 'todo',
      priority:
        (completed.priority as 'low' | 'medium' | 'high' | 'urgent') ||
        'medium',
      assignedToId: completed.assignedToId,
      leadId: completed.leadId,
      conversationId: completed.conversationId,
      taskType: WORKPLACE_TASK_TYPE,
      source,
      dueAt: nextDue,
      recurrenceRule: null,
      recurrenceParentId: parentId,
      occurrenceIndex: String(nextIndex + 1),
      metadata: {
        ...carried,
        recurrence: true,
        fromTaskId: completed.id,
      },
    });
  }

  private async logTaskActivity(
    organizationId: string,
    leadId: string,
    event: {
      type: string;
      description: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: event.type,
      description: event.description,
      metadata: event.metadata || {},
    });
  }

  /** True when the lead's timeline already has this activity type within the last `hours`. */
  private async loggedRecently(
    organizationId: string,
    leadId: string,
    type: string,
    hours: number,
  ): Promise<boolean> {
    try {
      const rows = await this.db
        .select({ id: leadActivities.id })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.leadId, leadId),
            eq(leadActivities.type, type),
            gte(leadActivities.createdAt, new Date(Date.now() - hours * 3600_000)),
          ),
        )
        .limit(1);
      return Array.isArray(rows) && rows.length > 0;
    } catch {
      return false;
    }
  }

  private async loadSla(
    organizationId: string,
  ): Promise<EscalationSlaSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveEscalationSla(
      (org?.settings as Record<string, unknown>) || {},
    );
  }

  private async isWonOrLost(
    organizationId: string,
    leadId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ stageName: leadStages.name })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);
    const stage = (row?.stageName || '').toLowerCase();
    return stage.includes('won') || stage.includes('lost');
  }

  /** For callers outside this service that change tasks (block, priority bump…): live refresh + fresh counts. */
  notifyTasksChanged(organizationId: string): void {
    this.emitTaskUpdated(organizationId);
  }

  private emitTaskUpdated(organizationId: string): void {
    this.invalidateSummaryCache(organizationId);
    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });
  }

  /** Tasks written outside this service (vendor outreach): refresh boards and the summary cache. */
  emitTasksChanged(organizationId: string): void {
    this.emitTaskUpdated(organizationId);
  }

  /**
   * Vendor outreach: one notification per assignee for a batch of new tasks (not one per vendor).
   * Never fails the caller.
   */
  async notifyVendorOutreachAssigned(
    organizationId: string,
    assignments: Array<{ userId: string; count: number; campaignName: string; campaignId: string }>,
  ): Promise<void> {
    for (const a of assignments) {
      if (!a.userId || a.count <= 0) continue;
      try {
        await this.notificationsService.createNotification(
          organizationId,
          a.userId,
          'New vendor tasks for you',
          `${a.count} vendor${a.count === 1 ? '' : 's'} to contact — ${a.campaignName}`,
          'task_due',
          { campaignId: a.campaignId },
        );
      } catch (err) {
        this.logger.warn(`Failed to notify ${a.userId} of vendor outreach tasks: ${err}`);
      }
    }
  }

  async getOpenTasksByLeadIds(
    organizationId: string,
    leadIds: string[],
  ): Promise<
    Map<
      string,
      {
        id: string;
        status: string;
        dueAt: string | null;
        isOverdue: boolean;
        priority: string;
      }
    >
  > {
    const result = new Map<
      string,
      {
        id: string;
        status: string;
        dueAt: string | null;
        isOverdue: boolean;
        priority: string;
      }
    >();
    if (leadIds.length === 0) return result;

    const rows = await this.db
      .select({
        id: tasks.id,
        leadId: tasks.leadId,
        status: tasks.status,
        dueAt: tasks.dueAt,
        priority: tasks.priority,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          inArray(tasks.taskType, [
            ESCALATION_TASK_TYPE,
            'human_owned_follow_up',
          ]),
          inArray(tasks.leadId, leadIds),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      );

    const now = new Date();
    for (const row of rows) {
      if (!row.leadId) continue;
      result.set(row.leadId, {
        id: row.id,
        status: row.status,
        dueAt: row.dueAt?.toISOString() || null,
        isOverdue: row.dueAt ? row.dueAt < now : false,
        priority: row.priority,
      });
    }
    return result;
  }

  /**
   * Idempotent startup backfill — creates open tasks for paused escalations
   * that pre-date the task system. Safe to run on every deploy/restart.
   */
  async backfillMissingOpenTasks(): Promise<{
    created: number;
    skipped: number;
  }> {
    const pausedRows = await this.db
      .select({
        organizationId: conversations.organizationId,
        conversationId: conversations.id,
        leadId: leads.id,
        leadName: leads.name,
        leadAssignedUserId: leads.assignedUserId,
        conversationAssignedUserId: conversations.assignedUserId,
        aiPausedAt: conversations.aiPausedAt,
        escalatedAt: conversations.escalatedAt,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
        aiStatus: conversations.aiStatus,
        stageName: leadStages.name,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          isNull(leads.deletedAt),
        ),
      )
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          isNull(conversations.deletedAt),
          inArray(conversations.aiStatus, [
            'paused_by_system',
            'paused_by_human',
          ]),
          // Skip inbox-reply auto-pauses — those aren't escalations and will
          // auto-resume on their own; no agent task should be created for them.
          isNull(conversations.aiAutoResumeAt),
        ),
      );

    let created = 0;
    let skipped = 0;

    for (const row of pausedRows) {
      const stage = (row.stageName || '').toLowerCase();
      if (stage.includes('won') || stage.includes('lost')) {
        skipped += 1;
        continue;
      }

      if (await this.isPlaygroundConversation(row.conversationId)) {
        skipped += 1;
        continue;
      }

      // A stop-label pause ('Label "Type: Vendor" — AI off for this chat') is not an escalation,
      // and vendor / supplier chats never get a sales task (owner rule). pausedReplyGate below let
      // these through when the vendor type's reply-task setting was `low`.
      if (
        isStopLabelPauseReason(row.aiPauseReason) ||
        (await isVendorOrStopLabelled(this.db, row.organizationId, {
          leadId: row.leadId,
          conversationId: row.conversationId,
        })).blocked
      ) {
        skipped += 1;
        continue;
      }

      if (await this.findOpenTaskAcrossTypes(row.organizationId, row.leadId)) {
        skipped += 1;
        continue;
      }

      // The last thing the "customer" sent is their own bot's auto-reply — nothing to follow up.
      if (await this.lastCustomerMessageIsAutoReply(row.conversationId)) {
        skipped += 1;
        continue;
      }

      // Same rules as the live flow: stop-labelled / ignored-type chats and
      // media-or-greeting-only last messages never get a backfilled task.
      if (!(await this.pausedReplyGate(row.organizationId, row.conversationId)).create) {
        skipped += 1;
        continue;
      }

      // Soft agent-reply pauses (incl. leftovers with lost auto-resume marker)
      // are not escalations — never backfill a task for them.
      if (
        isAgentReplySoftPauseReason(row.aiPauseReason) &&
        !row.escalationCategory
      ) {
        skipped += 1;
        continue;
      }

      // Phase 3A — skip recreating tasks for non-allowlisted pause categories
      if (
        !shouldCreateHumanCollabTask({
          escalationCategory: row.escalationCategory,
          aiStatus: row.aiStatus || 'paused_by_system',
        })
      ) {
        skipped += 1;
        continue;
      }

      const pausedAt = row.aiPausedAt || row.escalatedAt;
      if (
        pausedAt &&
        (await this.hasAgentActionSincePause(row.conversationId, pausedAt))
      ) {
        skipped += 1;
        continue;
      }

      // Notes / completed tasks after pause must not be re-opened on deploy.
      // hasAgentActionSincePause only looked at customer-facing replies, so
      // an internal note completed the task and the next restart recreated it.
      if (
        pausedAt &&
        (await this.wasHandledAfterTimestamp(
          row.leadId,
          row.conversationId,
          pausedAt,
        ))
      ) {
        skipped += 1;
        continue;
      }

      try {
        await this.insertBackfillTask(row, pausedAt);
        created += 1;
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === '23505') {
          skipped += 1;
          continue;
        }
        this.logger.warn(`Backfill task failed for lead ${row.leadId}: ${err}`);
        skipped += 1;
      }
    }

    if (created > 0) {
      const orgIds = [...new Set(pausedRows.map((r) => r.organizationId))];
      for (const orgId of orgIds) {
        this.emitTaskUpdated(orgId);
      }
    }

    this.logger.log(
      `Escalation task backfill: ${created} created, ${skipped} skipped (${pausedRows.length} paused leads scanned)`,
    );

    return { created, skipped };
  }

  /**
   * Paused thread, last visible message is the customer's, no open task, agent
   * has not acted after that message. Create an urgent follow-up so they are
   * not left silent. Skips Lost/Won, STOP/opt-out, and playground.
   */
  async backfillCustomerWaitingWhilePaused(): Promise<{
    created: number;
    skipped: number;
  }> {
    const pausedRows = await this.db
      .select({
        organizationId: conversations.organizationId,
        conversationId: conversations.id,
        leadId: leads.id,
        leadName: leads.name,
        leadAssignedUserId: leads.assignedUserId,
        conversationAssignedUserId: conversations.assignedUserId,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
        stageName: leadStages.name,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          isNull(conversations.deletedAt),
          isNull(conversations.blockedAt),
          isNull(conversations.aiAutoResumeAt),
          inArray(conversations.aiStatus, [
            'paused_by_system',
            'paused_by_human',
          ]),
        ),
      );

    let created = 0;
    let skipped = 0;

    for (const row of pausedRows) {
      const stage = (row.stageName || '').toLowerCase();
      if (stage.includes('won') || stage.includes('lost')) {
        skipped += 1;
        continue;
      }

      if (isOptOutPause(row.aiPauseReason) || isStopLabelPauseReason(row.aiPauseReason)) {
        skipped += 1;
        continue;
      }
      if (
        (await isVendorOrStopLabelled(this.db, row.organizationId, {
          leadId: row.leadId,
          conversationId: row.conversationId,
        })).blocked
      ) {
        skipped += 1;
        continue;
      }

      if (await this.isPlaygroundConversation(row.conversationId)) {
        skipped += 1;
        continue;
      }

      if (await this.findOpenTaskAcrossTypes(row.organizationId, row.leadId)) {
        skipped += 1;
        continue;
      }

      const [lastVisible] = await this.db
        .select({
          senderType: messages.senderType,
          content: messages.content,
          createdAt: messages.createdAt,
          metadata: messages.metadata,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, row.conversationId),
            isNull(messages.deletedAt),
            eq(messages.isInternal, false),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      if (!lastVisible || lastVisible.senderType !== 'customer') {
        skipped += 1;
        continue;
      }

      if (
        isCustomerOptOutMessage(lastVisible.content) ||
        // Flag OR text: messages saved before the ingest flag existed carry no flag.
        isAutoReplyMessage(lastVisible)
      ) {
        skipped += 1;
        continue;
      }

      if (
        await this.wasHandledAfterTimestamp(
          row.leadId,
          row.conversationId,
          lastVisible.createdAt,
        )
      ) {
        skipped += 1;
        continue;
      }

      let assignedUserId =
        row.conversationAssignedUserId || row.leadAssignedUserId || null;
      if (!assignedUserId) {
        assignedUserId =
          (await this.escalationRouting.pickNextEscalationAgent(
            row.organizationId,
          )) || null;
        if (assignedUserId) {
          await writeSyncedAssignees(this.db, {
            leadId: row.leadId,
            conversationId: row.conversationId,
            assignee: assignedUserId,
          });
        }
      }

      try {
        await this.onCustomerReplyWhilePaused({
          organizationId: row.organizationId,
          leadId: row.leadId,
          conversationId: row.conversationId,
          assignedUserId,
          leadName: row.leadName || 'Lead',
          reason:
            row.aiPauseReason ||
            'Customer wrote while AI paused — no agent reply yet',
          escalationCategory: row.escalationCategory,
        });
        created += 1;
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code === '23505') {
          skipped += 1;
          continue;
        }
        this.logger.warn(
          `Customer-waiting task backfill failed for lead ${row.leadId}: ${err}`,
        );
        skipped += 1;
      }
    }

    if (created > 0) {
      const orgIds = [...new Set(pausedRows.map((r) => r.organizationId))];
      for (const orgId of orgIds) {
        this.emitTaskUpdated(orgId);
      }
    }

    this.logger.log(
      `Customer-waiting paused backfill: ${created} created, ${skipped} skipped (${pausedRows.length} paused leads scanned)`,
    );

    return { created, skipped };
  }

  /**
   * Assign paused+unassigned conversations/leads (and their open escalation
   * tasks) via org escalation pool round-robin / configured routing. No WhatsApp
   * re-notify — only DB + activity log.
   */
  async backfillUnassignedPausedEscalations(): Promise<{
    assigned: number;
    skipped: number;
  }> {
    const rows = await this.db
      .select({
        organizationId: conversations.organizationId,
        conversationId: conversations.id,
        leadId: leads.id,
        leadName: leads.name,
        conversationAssignedUserId: conversations.assignedUserId,
        leadAssignedUserId: leads.assignedUserId,
        escalationCategory: conversations.escalationCategory,
        stageName: leadStages.name,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          isNull(leads.deletedAt),
        ),
      )
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          isNull(conversations.deletedAt),
          inArray(conversations.aiStatus, [
            'paused_by_system',
            'paused_by_human',
          ]),
          isNull(conversations.aiAutoResumeAt),
          isNull(conversations.assignedUserId),
          // Empty Excel/CSV imports are paused so AI does not blast them.
          // They are not escalations — do not dump them on the pool.
          isNotNull(conversations.lastMessageAt),
          sql`EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = ${conversations.id}
              AND m.deleted_at IS NULL
              AND COALESCE(m.is_internal, false) = false
              AND m.sender_type = 'customer'
              AND ${notAutoReplySql('m')}
          )`,
        ),
      );

    let assigned = 0;
    let skipped = 0;

    for (const row of rows) {
      const stage = (row.stageName || '').toLowerCase();
      if (stage.includes('won') || stage.includes('lost')) {
        skipped += 1;
        continue;
      }

      if (await this.isPlaygroundConversation(row.conversationId)) {
        skipped += 1;
        continue;
      }

      const pickedUserId = await this.escalationRouting.pickNextEscalationAgent(
        row.organizationId,
      );

      if (!pickedUserId) {
        skipped += 1;
        continue;
      }

      try {
        await writeSyncedAssignees(this.db, {
          leadId: row.leadId,
          conversationId: row.conversationId,
          assignee: pickedUserId,
        });

        await this.db.insert(leadActivities).values({
          organizationId: row.organizationId,
          leadId: row.leadId,
          type: 'assignment',
          description:
            'Backfill: assigned escalation agent (round-robin) for paused unassigned lead',
          metadata: {
            assignedUserId: pickedUserId,
            source: 'unassigned_paused_backfill',
            escalationCategory: row.escalationCategory,
          },
        });

        assigned += 1;
      } catch (err) {
        this.logger.warn(
          `Unassigned pause backfill failed for lead ${row.leadId}: ${err}`,
        );
        skipped += 1;
      }
    }

    if (assigned > 0) {
      const orgIds = [...new Set(rows.map((r) => r.organizationId))];
      for (const orgId of orgIds) {
        this.emitTaskUpdated(orgId);
      }
    }

    this.logger.log(
      `Unassigned paused escalation backfill: ${assigned} assigned (round-robin), ${skipped} skipped (${rows.length} scanned)`,
    );

    return { assigned, skipped };
  }

  /**
   * Fix open escalation tasks with null assignedToId:
   * 1) Copy from conversation/lead assignee when present
   * 2) Else round-robin pick, assign conversation + lead + task
   *
   * Covers the common mess where pause created an unassigned task even if the
   * chat later got (or already had) an owner — or never got one.
   */
  async backfillUnassignedOpenTasks(): Promise<{
    syncedFromOwner: number;
    assignedRoundRobin: number;
    skipped: number;
  }> {
    const rows = await this.db
      .select({
        taskId: tasks.id,
        organizationId: tasks.organizationId,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        conversationAssignedUserId: conversations.assignedUserId,
        leadAssignedUserId: leads.assignedUserId,
        aiStatus: conversations.aiStatus,
        stageName: leadStages.name,
      })
      .from(tasks)
      .innerJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(conversations, eq(tasks.conversationId, conversations.id))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          isNull(tasks.deletedAt),
          isNull(leads.deletedAt),
          eq(tasks.taskType, ESCALATION_TASK_TYPE),
          inArray(tasks.status, [...OPEN_STATUSES]),
          isNull(tasks.assignedToId),
          // Queued silent leads wait for a free pool agent (§10bn) — never force-assign them.
          sql`coalesce(${tasks.metadata}->>'poolQueued', 'false') <> 'true'`,
        ),
      );

    let syncedFromOwner = 0;
    let assignedRoundRobin = 0;
    let skipped = 0;
    const touchedOrgs = new Set<string>();

    for (const row of rows) {
      if (!row.leadId) {
        skipped += 1;
        continue;
      }

      const stage = (row.stageName || '').toLowerCase();
      if (stage.includes('won') || stage.includes('lost')) {
        skipped += 1;
        continue;
      }

      if (
        row.conversationId &&
        (await this.isPlaygroundConversation(row.conversationId))
      ) {
        skipped += 1;
        continue;
      }

      const existingOwner =
        row.conversationAssignedUserId || row.leadAssignedUserId || null;

      try {
        // Keep the current owner even if they are outside the escalation pool.
        // Pool round-robin is only for truly unassigned threads.
        if (existingOwner) {
          await writeSyncedAssignees(this.db, {
            leadId: row.leadId,
            conversationId: row.conversationId,
            assignee: existingOwner,
          });

          syncedFromOwner += 1;
          touchedOrgs.add(row.organizationId);
          continue;
        }

        const pickedUserId =
          await this.escalationRouting.pickNextEscalationAgent(
            row.organizationId,
          );
        if (!pickedUserId) {
          skipped += 1;
          continue;
        }

        await writeSyncedAssignees(this.db, {
          leadId: row.leadId,
          conversationId: row.conversationId,
          assignee: pickedUserId,
        });

        if (row.leadId) {
          await this.db.insert(leadActivities).values({
            organizationId: row.organizationId,
            leadId: row.leadId,
            type: 'assignment',
            description:
              'Backfill: assigned agent (round-robin) for open unassigned escalation task',
            metadata: {
              assignedUserId: pickedUserId,
              source: 'unassigned_open_task_backfill',
              taskId: row.taskId,
              aiStatus: row.aiStatus,
            },
          });
        }

        assignedRoundRobin += 1;
        touchedOrgs.add(row.organizationId);
      } catch (err) {
        this.logger.warn(
          `Unassigned open task backfill failed for task ${row.taskId}: ${err}`,
        );
        skipped += 1;
      }
    }

    for (const orgId of touchedOrgs) {
      this.emitTaskUpdated(orgId);
    }

    this.logger.log(
      `Unassigned open task backfill: ${syncedFromOwner} synced from owner, ${assignedRoundRobin} round-robin, ${skipped} skipped (${rows.length} scanned)`,
    );

    return { syncedFromOwner, assignedRoundRobin, skipped };
  }

  /**
   * The latest thing the customer sent is their own bot's auto-reply (see auto-reply.util.ts).
   * Checks the text too: messages saved before the ingest flag existed carry no flag, and the
   * startup backfill re-reads exactly those old chats on every deploy.
   */
  private async lastCustomerMessageIsAutoReply(conversationId: string): Promise<boolean> {
    const [last] = await this.db
      .select({ metadata: messages.metadata, content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return !!last && isAutoReplyMessage(last);
  }

  private async insertBackfillTask(
    row: {
      organizationId: string;
      conversationId: string;
      leadId: string;
      leadName: string | null;
      leadAssignedUserId: string | null;
      conversationAssignedUserId: string | null;
      aiPauseReason: string | null;
      escalationCategory: string | null;
    },
    pausedAt: Date | null,
  ): Promise<void> {
    const sla = await this.loadSla(row.organizationId);
    const pauseMs = pausedAt?.getTime() ?? Date.now();
    const dueAt = new Date(pauseMs + sla.noAgentReplyMinutes * 60 * 1000);
    const leadName = row.leadName || 'Lead';
    let assignedToId =
      row.leadAssignedUserId || row.conversationAssignedUserId || null;

    if (!assignedToId) {
      assignedToId =
        (await this.escalationRouting.pickNextEscalationAgent(
          row.organizationId,
        )) || null;
      if (assignedToId) {
        await writeSyncedAssignees(this.db, {
          leadId: row.leadId,
          conversationId: row.conversationId,
          assignee: assignedToId,
        });
      }
    }
    // R8: the daily cap applies (the lead keeps its owner).
    if (assignedToId) {
      assignedToId = await this.applyTaskLoad(row.organizationId, row.leadId, assignedToId);
    }

    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId: row.organizationId,
        leadId: row.leadId,
        conversationId: row.conversationId,
        assignedToId,
        title: `Follow up: ${leadName} — AI paused`,
        description: row.aiPauseReason || 'AI paused — agent action needed',
        status: 'todo',
        priority: dueAt < new Date() ? 'urgent' : 'high',
        taskType: ESCALATION_TASK_TYPE,
        source: 'startup_backfill',
        escalationCategory: row.escalationCategory,
        dueAt,
        metadata: {
          pausedAt: pausedAt?.toISOString() || new Date().toISOString(),
          why: row.aiPauseReason,
          backfilledAt: new Date().toISOString(),
        },
      })
      .returning();

    await this.logTaskActivity(row.organizationId, row.leadId, {
      type: 'task_created',
      description: `Escalation task backfilled for existing pause — due ${dueAt.toLocaleString()}`,
      metadata: { taskId: task.id, source: 'startup_backfill' },
    });

    await this.generateAndAttachBrief({
      taskId: task.id,
      organizationId: row.organizationId,
      leadId: row.leadId,
      conversationId: row.conversationId,
      leadName,
      reason: row.aiPauseReason,
      escalationCategory: row.escalationCategory,
      taskKind: 'backfill',
    });
  }

  private async isPlaygroundConversation(
    conversationId: string,
  ): Promise<boolean> {
    const [latestMsg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const providerInstanceId = (latestMsg?.metadata as Record<string, unknown>)
      ?.providerInstanceId;
    return (
      typeof providerInstanceId === 'string' &&
      providerInstanceId.startsWith('playground_instance_')
    );
  }

  private async wasHandledAfterTimestamp(
    leadId: string,
    conversationId: string,
    after: Date,
  ): Promise<boolean> {
    const [internal] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, true),
          eq(messages.senderType, 'user'),
          gt(messages.createdAt, after),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);
    if (internal) return true;

    const [activity] = await this.db
      .select({ id: leadActivities.id })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          inArray(leadActivities.type, ['note', 'note_added', 'call']),
          gt(leadActivities.createdAt, after),
        ),
      )
      .limit(1);
    if (activity) return true;

    const [doneTask] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.leadId, leadId),
          eq(tasks.status, 'done'),
          isNull(tasks.deletedAt),
          or(
            and(isNotNull(tasks.completedAt), gt(tasks.completedAt, after)),
            and(isNull(tasks.completedAt), gt(tasks.updatedAt, after)),
          ),
        ),
      )
      .limit(1);
    return Boolean(doneTask);
  }

  private async hasAgentActionSincePause(
    conversationId: string,
    pausedAt: Date,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.createdAt, pausedAt),
          eq(messages.senderType, 'user'),
          isNull(messages.deletedAt),
          or(
            eq(messages.isInternal, true),
            sql`(
              coalesce(${messages.metadata}->>'sentBy', '') NOT IN ('system', 'system_agent')
              AND coalesce(${messages.metadata}->>'isFollowup', '') <> 'true'
              AND coalesce(${messages.metadata}->>'isEscalationHolding', '') <> 'true'
            )`,
          ),
        ),
      )
      .limit(1);

    if (row) return true;

    const [personal] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.createdAt, pausedAt),
          isNull(messages.deletedAt),
          sql`coalesce(${messages.metadata}->>'personalReply', '') = 'true'`,
        ),
      )
      .limit(1);
    return Boolean(personal);
  }
}
