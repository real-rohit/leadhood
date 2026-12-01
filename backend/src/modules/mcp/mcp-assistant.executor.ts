import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AssistantAgentService } from '../assistant/assistant-agent.service.js';
import { AssistantBriefingService } from '../assistant/assistant-briefing.service.js';
import { AssistantEditionService } from '../assistant/assistant-edition.service.js';
import { AssistantContextService } from '../assistant/assistant-context.service.js';
import {
  AssistantDirectivesService,
  canDirect,
} from '../assistant/assistant-directives.service.js';
import { AssistantImpactService } from '../assistant/assistant-impact.service.js';
import { impactRange } from '../assistant/assistant-impact.util.js';
import {
  AssistantDraftsService,
  type DraftVariantOpt,
} from '../assistant/assistant-drafts.service.js';
import { AssistantCallSummaryService } from '../assistant/assistant-call-summary.service.js';
import { AssistantCoachService } from '../assistant/assistant-coach.service.js';
import { AssistantAutopilotService } from '../assistant/assistant-autopilot.service.js';
import {
  AssistantBriefService,
  type BriefPatch,
} from '../assistant/assistant-brief.service.js';
import { AssistantBudgetService } from '../assistant/assistant-budget.service.js';
import { AssistantPulseService } from '../assistant/assistant-pulse.service.js';
import { AssistantWatchService } from '../assistant/assistant-watch.service.js';
import { AssistantAssistService } from '../assistant/assistant-assist.service.js';
import { AssistantCompanionService } from '../assistant/assistant-companion.service.js';
import {
  AssistantQueueService,
  type QueueStep,
} from '../assistant/assistant-queue.service.js';
import { AssistantSuggestionsService } from '../assistant/assistant-suggestions.service.js';
import type { SuggestionResult } from '../assistant/assistant.types.js';
import { AssistantBrainService } from '../assistant/assistant-brain.service.js';
import { AssistantHealthService } from '../assistant/assistant-health.service.js';
import { AssistantHistoryService } from '../assistant/assistant-history.service.js';
import { AssistantMemoryService } from '../assistant/assistant-memory.service.js';
import { assertBrainAccess } from '../assistant/assistant-brain.guard.js';
import { requireConfirm } from './mcp-tool.util.js';
import type { DirectiveInput } from '../assistant/assistant.types.js';
import { AssistantOrgHealthService } from '../assistant/assistant-org-health.service.js';
import { WATCH_SETTING_FIELDS } from '../assistant/assistant-settings.util.js';
import {
  MCP_AGENT_SELF_TOOLS,
  MCP_ASSISTANT_TOOLS,
} from './mcp-assistant.tools.js';
import { McpLedgerExecutor } from './mcp-ledger.executor.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ASSISTANT_TOOLS.map((t) => t.name));
/** The caller's own AI Agent (status, thread, briefing, instruction cards, nudge snooze). */
const SELF_TOOLS = new Set(MCP_AGENT_SELF_TOOLS.map((t) => t.name));

/** AI Brain tools (addendum D): userId optional = caller; owner/admin any member, manager own set, agent self. */
export const BRAIN_TOOLS = new Set([
  'get_agent_brain_team',
  'get_agent_brain_map',
  'get_agent_memory',
  'add_agent_memory',
  'update_agent_memory',
  'delete_agent_memory',
  'restore_agent_memory',
  'clear_agent_memory',
  'update_agent_memory_summary',
  'get_agent_schedules',
  'update_agent_schedule',
  'get_agent_history',
  'undo_agent_action',
  'get_agent_member_health',
]);
const UUID = /^[0-9a-f-]{36}$/i;

/** Morning Brief setup per member (brief-and-ai-employees-spec.md Part A). */
export const BRIEF_TOOLS = new Set([
  'get_member_brief',
  'update_member_brief',
  'preview_member_brief',
]);
const BRIEF_PATCH_KEYS = [
  'sections',
  'custom',
  'time',
  'days',
  'length',
  'note',
  'memberCanEdit',
  'listRemove',
  'listReplace',
  'copyFromUserId',
  'reset',
] as const satisfies readonly (keyof BriefPatch)[];

/** AI Agent tools over MCP — same services and owner/admin rule as the web pages. */
@Injectable()
export class McpAssistantExecutor {
  constructor(
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    private readonly pulse: AssistantPulseService,
    private readonly context: AssistantContextService,
    private readonly impact: AssistantImpactService,
    private readonly drafts: AssistantDraftsService,
    private readonly autopilot: AssistantAutopilotService,
    private readonly budget: AssistantBudgetService,
    private readonly assist: AssistantAssistService,
    private readonly companion: AssistantCompanionService,
    private readonly queue: AssistantQueueService,
    private readonly suggestions: AssistantSuggestionsService,
    private readonly memory: AssistantMemoryService,
    private readonly history: AssistantHistoryService,
    private readonly assistantHealth: AssistantHealthService,
    private readonly brain: AssistantBrainService,
    private readonly coach: AssistantCoachService,
    private readonly callSummaries: AssistantCallSummaryService,
    private readonly orgHealth: AssistantOrgHealthService,
    private readonly briefs: AssistantBriefService,
    // Resolved lazily: AssistantAgentService depends on McpExecutorService (no constructor cycle).
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private lazy<T>(type: abstract new (...a: never[]) => T): T {
    if (!this.moduleRef)
      throw new ForbiddenException(
        'The AI Agent is not available on this server.',
      );
    return this.moduleRef.get(type as never, { strict: false });
  }

  private get agent(): AssistantAgentService {
    return this.lazy(AssistantAgentService);
  }

  private get briefing(): AssistantBriefingService {
    return this.lazy(AssistantBriefingService);
  }

  private get edition(): AssistantEditionService {
    return this.lazy(AssistantEditionService);
  }

  /** Same checks as the /assistant routes: the caller's own agent; most need it switched on. */
  private async dispatchSelf(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ) {
    const v = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: (actor.role || '').toLowerCase(),
      permissions: actor.grantedPermissions ?? [],
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    const id = str('directiveId');
    // These two work while the caller's own agent is off (same as the routes).
    switch (name) {
      case 'get_agent_status':
        return this.agent.status(v);
      case 'answer_agent_question': {
        const verdict = str('verdict');
        return this.directives.answer(
          v.organizationId,
          { userId: v.userId, role: v.role },
          id,
          {
            verdict:
              verdict === 'approve' || verdict === 'decline' ? verdict : null,
            text: str('text') || null,
          },
        );
      }
    }
    await this.agent.assertEnabled(v);
    switch (name) {
      case 'get_agent_briefing':
        return this.briefing.briefing(v.organizationId, v);
      case 'list_agent_messages': {
        const before = str('before') || undefined;
        if (!before) void this.impact.markRead(v.organizationId, v.userId);
        const limit = typeof args.limit === 'number' ? args.limit : 30;
        return this.agent.messages(v, before, limit);
      }
      case 'refresh_agent_morning_edition':
        return { message: await this.edition.refresh(v) };
      case 'mark_agent_directive_seen':
        return this.directives.markSeen(v.organizationId, v.userId, v.role, id);
      case 'mark_agent_directive_done':
        return this.directives.markDone(
          v.organizationId,
          v.userId,
          v.role,
          id,
          str('note') || undefined,
        );
      case 'ask_boss_via_agent':
        return this.directives.ask(
          v.organizationId,
          { userId: v.userId, role: v.role },
          str('text'),
          Array.isArray(args.leadIds) ? args.leadIds.map(String) : [],
        );
      case 'snooze_agent_nudge':
        return this.watch.snooze(
          v.organizationId,
          v.userId,
          str('key'),
          typeof args.minutes === 'number' ? args.minutes : 30,
        );
      default:
        throw new ForbiddenException(`Unknown AI Agent tool ${name}`);
    }
  }

  /** Morning Brief tools: `userId` optional = the caller; AssistantBriefService checks who may do what. */
  private dispatchBrief(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ) {
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: (actor.role || '').toLowerCase(),
    };
    const userId =
      typeof args.userId === 'string' && args.userId.trim()
        ? args.userId.trim()
        : actor.userId;
    switch (name) {
      case 'get_member_brief':
        return this.briefs.get(viewer, userId);
      case 'preview_member_brief':
        return this.briefs.preview(viewer, userId, args.brief);
      case 'update_member_brief': {
        // Only the brief's own fields travel on (never the whole args object over saved settings).
        const patch: BriefPatch = {};
        for (const key of BRIEF_PATCH_KEYS)
          if (args[key] !== undefined) patch[key] = args[key];
        return this.briefs.update(viewer, userId, patch);
      }
      default:
        throw new ForbiddenException(`Unknown Morning Brief tool ${name}`);
    }
  }

  /** The member a brain tool acts for: `userId` or the caller; access checked against the viewer's set. */
  private async brainTarget(
    actor: McpActor,
    args: Record<string, unknown>,
  ): Promise<string> {
    const given =
      typeof args.userId === 'string' && args.userId.trim()
        ? args.userId.trim()
        : actor.userId;
    if (!UUID.test(given)) throw new ForbiddenException('Member not found');
    if (given !== actor.userId) {
      const visible = await this.brain.setOf({
        organizationId: actor.organizationId,
        userId: actor.userId,
        role: (actor.role || '').toLowerCase(),
      });
      assertBrainAccess(
        { userId: actor.userId, role: (actor.role || '').toLowerCase() },
        given,
        visible,
      );
    }
    return given;
  }

  private async dispatchBrain(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ) {
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: (actor.role || '').toLowerCase(),
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k] : undefined;
    switch (name) {
      case 'get_agent_brain_team': {
        const members = await this.brain.visibleMembers(viewer);
        if (!['owner', 'admin', 'super_admin', 'manager'].includes(viewer.role))
          return { rows: [], members };
        return { ...(await this.brain.team(viewer)), members };
      }
      case 'update_agent_memory_summary':
        return this.memory.updateSummary(
          viewer,
          actor.userId,
          str('text') || '',
        );
    }
    const userId = await this.brainTarget(actor, args);
    switch (name) {
      case 'get_agent_memory':
        return this.memory.list(viewer, userId);
      case 'add_agent_memory':
        return this.memory.add(viewer, userId, {
          text: str('text') || '',
          kind: str('kind') ?? null,
          leadId: str('leadId') ?? null,
        });
      case 'update_agent_memory':
        return this.memory.update(viewer, userId, str('memoryId') || '', {
          text: str('text'),
          kind: str('kind'),
          pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
        });
      case 'delete_agent_memory':
        return this.memory.remove(viewer, userId, str('memoryId') || '');
      case 'restore_agent_memory':
        return this.memory.restore(viewer, userId, str('memoryId') || '');
      case 'clear_agent_memory':
        requireConfirm(args, 'clear this memory');
        return this.memory.clearAll(viewer, userId);
      case 'get_agent_schedules':
        return this.brain.schedules(viewer, userId);
      case 'update_agent_schedule':
        return this.brain.toggle(
          viewer,
          userId,
          str('key') || '',
          args.on === true,
          str('until') ?? null,
        );
      case 'get_agent_brain_map':
        return this.brain.map(viewer, userId);
      case 'get_agent_history': {
        const q = {
          kinds: Array.isArray(args.kinds) ? args.kinds.map(String) : undefined,
          outcome: str('outcome') ?? null,
          from: str('from') ?? null,
          to: str('to') ?? null,
          leadId: str('leadId') ?? null,
          cursor: str('cursor') ?? null,
          limit:
            args.limit !== undefined
              ? Math.min(200, Math.max(1, Number(args.limit) || 50))
              : 50,
        };
        if (str('format') === 'csv')
          return { csv: await this.history.csv(viewer, userId, q) };
        return this.history.list(viewer, userId, q);
      }
      case 'undo_agent_action':
        return this.history.undo(viewer, userId, str('historyId') || '');
      case 'get_agent_member_health':
        return this.assistantHealth.member(viewer, userId);
      default:
        throw new ForbiddenException(`Unknown AI Brain tool ${name}`);
    }
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private directiveInput(
    args: Record<string, unknown>,
  ): Partial<DirectiveInput> & {
    status?: string;
    snoozedUntil?: string | null;
  } {
    const out: Partial<DirectiveInput> & {
      status?: string;
      snoozedUntil?: string | null;
    } = {};
    if (typeof args.text === 'string') out.text = args.text;
    if (args.audience && typeof args.audience === 'object')
      out.audience = args.audience;
    if (Array.isArray(args.leadIds)) out.leadIds = args.leadIds.map(String);
    if (args.priority !== undefined && args.priority !== null)
      out.priority = Number(args.priority);
    if (typeof args.priorityLevel === 'string')
      out.priorityLevel = args.priorityLevel as DirectiveInput['priorityLevel'];
    if (args.scope === null) out.scope = null;
    else if (args.scope && typeof args.scope === 'object')
      out.scope = args.scope as DirectiveInput['scope'];
    if (typeof args.schedule === 'string')
      out.schedule = args.schedule as DirectiveInput['schedule'];
    if (args.scheduleTime !== undefined)
      out.scheduleTime =
        typeof args.scheduleTime === 'string' && args.scheduleTime
          ? args.scheduleTime
          : null;
    if (args.scheduleDays !== undefined)
      out.scheduleDays = Array.isArray(args.scheduleDays)
        ? args.scheduleDays.map(Number)
        : null;
    if (args.expiresAt !== undefined)
      out.expiresAt =
        typeof args.expiresAt === 'string' && args.expiresAt
          ? args.expiresAt
          : null;
    if (args.assignLeads !== undefined)
      out.assignLeads = args.assignLeads === true;
    if (typeof args.status === 'string') out.status = args.status;
    if (args.snoozedUntil !== undefined)
      out.snoozedUntil =
        typeof args.snoozedUntil === 'string' && args.snoozedUntil
          ? args.snoozedUntil
          : null;
    return out;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const role = (actor.role || '').toLowerCase();
    if (BRAIN_TOOLS.has(name)) return this.dispatchBrain(actor, name, args);
    if (BRIEF_TOOLS.has(name)) return this.dispatchBrief(actor, name, args);
    if (SELF_TOOLS.has(name)) return this.dispatchSelf(actor, name, args);
    // Any member, for leads they can see (same rule as the agent's lead cards).
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role,
      permissions: actor.grantedPermissions ?? [],
    };
    const leadArg = typeof args.leadId === 'string' ? args.leadId : '';
    switch (name) {
      // ---- WS-B companion (same services as the /assistant companion endpoints) ----
      case 'get_lead_assist_panel':
        return this.assist.panel(viewer, leadArg);
      case 'get_lead_next_move':
        return (await this.companion.nextMove(viewer, args)).result;
      case 'check_lead_price':
        return (await this.companion.priceCheck(viewer, args)).result;
      case 'draft_lead_quote':
        return (await this.companion.quoteDraft(viewer, args)).result;
      case 'get_call_prep':
        return (await this.companion.callPrep(viewer, args)).result;
      case 'pick_lead_template':
        return (await this.companion.templatePick(viewer, args)).result;
      case 'schedule_lead_followup':
        return (await this.companion.scheduleFollowup(viewer, args)).result;
      case 'get_lead_timeline': {
        const result = (await this.companion.leadTimeline(viewer, args)).result;
        if (args.includeLedger !== true) return result;
        // Chat brain v3 P1: the lead's experience log beside the timeline (same lead-visibility rule).
        const ledger = this.moduleRef?.get(McpLedgerExecutor, { strict: false });
        const log = ledger ? await ledger.leadLedger(actor, { leadId: args.leadId, limit: 50 }) : null;
        return { ...(result as Record<string, unknown>), ledger: log };
      }
      case 'lookup_stock_for_lead':
        return (await this.companion.stockLookup(viewer, args)).result;
      case 'assist_lead': {
        const clientTurnId =
          typeof args.clientTurnId === 'string' ? args.clientTurnId : '';
        if (clientTurnId) {
          const stored = await this.assist.storedTurn(viewer, clientTurnId);
          if (stored.found) return stored.result;
        }
        return this.assist.assist(viewer, {
          leadId: leadArg,
          intent: typeof args.intent === 'string' ? args.intent : 'overview',
          messageText:
            typeof args.messageText === 'string' ? args.messageText : undefined,
          currentDraft:
            typeof args.currentDraft === 'string'
              ? args.currentDraft
              : undefined,
          instruction:
            typeof args.instruction === 'string' ? args.instruction : undefined,
          clientTurnId: clientTurnId || undefined,
        });
      }
      case 'get_agent_today_line':
        return this.queue.todayLine(viewer);
      case 'step_agent_queue': {
        const a = typeof args.action === 'string' ? args.action : 'next';
        const step: QueueStep =
          a === 'skip' ? 'skip' : a === 'done' ? 'done' : 'next';
        return this.queue.step(viewer, step);
      }
      case 'get_agent_lead_card':
        return this.queue.card(viewer, leadArg);
      case 'complete_task_via_agent':
        return this.queue.completeTask(
          viewer,
          typeof args.taskId === 'string' ? args.taskId : '',
          typeof args.remark === 'string' ? args.remark : undefined,
        );
      case 'list_pending_call_summaries':
        return this.assist.pendingSummaries(viewer);
      case 'apply_call_summary':
        return this.assist.applySummary(
          viewer,
          typeof args.noteId === 'string' ? args.noteId : '',
          {
            stageName:
              typeof args.stageName === 'string' ? args.stageName : undefined,
            followUp:
              args.followUp && typeof args.followUp === 'object'
                ? (args.followUp as { dueAt: string; subject: string })
                : undefined,
          },
        );
      case 'draft_lead_reply': {
        const str = (k: string) =>
          typeof args[k] === 'string' && args[k].trim()
            ? args[k].trim()
            : undefined;
        const variant = str('variant');
        const language = str('language');
        return this.drafts.draft(
          { organizationId: actor.organizationId, userId: actor.userId, role },
          {
            leadId: str('leadId') || '',
            messageId: str('messageId'),
            instruction: str('instruction'),
            currentDraft: str('currentDraft'),
            variant:
              variant &&
              [
                'suggested',
                'shorter',
                'softer',
                'firmer',
                'translated',
                'expanded',
              ].includes(variant)
                ? (variant as DraftVariantOpt)
                : undefined,
            language:
              language === 'english' ||
              language === 'hinglish' ||
              language === 'hindi'
                ? language
                : undefined,
            attachProductIds: Array.isArray(args.attachProductIds)
              ? args.attachProductIds.map(String)
              : undefined,
            providerInstanceId: str('providerInstanceId'),
            includeRate: args.includeRate === true,
          },
        );
      }
      // WS-D model tools: same services as POST /assistant/coach | objection | call-summary.
      case 'coach_lead': {
        const viewer = {
          organizationId: actor.organizationId,
          userId: actor.userId,
          role,
        };
        return this.coach.coach(viewer, {
          leadId: typeof args.leadId === 'string' ? args.leadId : '',
          customerText:
            typeof args.customerText === 'string'
              ? args.customerText
              : undefined,
          messageId:
            typeof args.messageId === 'string' ? args.messageId : undefined,
          intent: typeof args.intent === 'string' ? args.intent : undefined,
          drill: args.drill === true,
        });
      }
      case 'get_objection_card':
        return this.coach.objection(
          { organizationId: actor.organizationId, userId: actor.userId, role },
          {
            said: typeof args.said === 'string' ? args.said : '',
            leadId: typeof args.leadId === 'string' ? args.leadId : undefined,
          },
        );
      case 'summarize_lead_call':
        return this.callSummaries.summarize(
          {
            organizationId: actor.organizationId,
            userId: actor.userId,
            role,
            permissions: actor.grantedPermissions ?? [],
          },
          {
            leadId: typeof args.leadId === 'string' ? args.leadId : '',
            noteId: typeof args.noteId === 'string' ? args.noteId : undefined,
            outcome:
              typeof args.outcome === 'string' ? args.outcome : undefined,
            note: typeof args.note === 'string' ? args.note : undefined,
            transcript:
              typeof args.transcript === 'string' ? args.transcript : undefined,
          },
        );
      case 'prepare_agent_autopilot':
        return this.autopilot.plan({
          organizationId: actor.organizationId,
          userId: actor.userId,
          role,
        });
      case 'get_agent_budget_status': {
        const target =
          typeof args.userId === 'string' && args.userId
            ? args.userId
            : actor.userId;
        if (target !== actor.userId && !canDirect(role)) {
          throw new ForbiddenException(
            "Only the owner or an admin can see another member's AI Agent budget.",
          );
        }
        return this.budget.getStatus(actor.organizationId, target);
      }
      case 'run_agent_autopilot_item':
        return this.autopilot.runItem(
          { organizationId: actor.organizationId, userId: actor.userId, role },
          actor,
          typeof args.planId === 'string' ? args.planId : '',
          typeof args.itemId === 'string'
            ? args.itemId
            : typeof args.itemId === 'number'
              ? String(args.itemId)
              : '',
          typeof args.text === 'string' ? args.text : undefined,
        );
    }
    const org = actor.organizationId;
    const id = typeof args.directiveId === 'string' ? args.directiveId : '';
    // Instructions: owner/admin everything; manager = own team (the service scopes and checks ownership).
    switch (name) {
      case 'list_agent_directives':
        return {
          directives: await this.directives.list(org, viewer, {
            status: typeof args.status === 'string' ? args.status : undefined,
            memberId:
              typeof args.memberId === 'string' ? args.memberId : undefined,
            q: typeof args.q === 'string' ? args.q : undefined,
          }),
        };
      case 'get_agent_directive':
        return this.directives.get(org, viewer, id);
      case 'create_agent_directive':
        return this.directives.create(
          org,
          viewer,
          this.directiveInput(args) as DirectiveInput,
        );
      case 'update_agent_directive':
        return this.directives.update(
          org,
          viewer,
          id,
          this.directiveInput(args),
        );
      case 'archive_agent_directive':
        return this.directives.archive(org, viewer, id);
      case 'confirm_agent_directive':
        return this.directives.confirm(org, viewer, id);
      case 'restate_agent_directive':
        return this.directives.restateNow(org, viewer, id);
      case 'answer_agent_directive_ask':
        return this.directives.answerAsk(
          org,
          viewer,
          id,
          Number(args.index),
          typeof args.text === 'string' ? args.text : '',
        );
      case 'run_agent_directive_assign':
        return this.directives.runAssign(org, viewer, id);
      case 'cancel_agent_directive_assign':
        return this.directives.cancelAssign(org, viewer, id);
      case 'report_agent_directive':
        return this.directives.reportNow(org, viewer, id);
      case 'note_agent_directive':
        return this.directives.note(
          org,
          viewer,
          id,
          typeof args.text === 'string' ? args.text : '',
        );
      case 'duplicate_agent_directive':
        return this.directives.duplicate(org, viewer, id);
      case 'list_agent_directive_segments':
        return { segments: await this.directives.segments(org, viewer) };
      case 'get_agent_directive_segment_count':
        return this.directives.segmentCount(
          org,
          viewer,
          typeof args.presetId === 'string' ? args.presetId : '',
        );
      case 'get_agent_audience':
        return this.directives.audienceOptions(org, viewer);
    }
    if (!canDirect(role)) {
      throw new ForbiddenException(
        'Agent Watch settings, nudges, pulse and impact are for the owner and admins.',
      );
    }
    switch (name) {
      case 'get_agent_watch_settings': {
        const [settings, setBy] = await Promise.all([
          this.watch.getSettings(org),
          this.watch.getSettingsMeta(org),
        ]);
        return { settings, setBy };
      }
      case 'update_agent_watch_settings': {
        // Only the setting fields (never organization / meta args); validated + merged in the service
        // (nudges / nightlyPrep by key, copilotRules replaced).
        const patch = Object.fromEntries(
          WATCH_SETTING_FIELDS.filter((k) => args[k] !== undefined).map((k) => [
            k,
            args[k],
          ]),
        );
        return this.watch.updateSettings(
          org,
          { userId: actor.userId, role },
          patch,
        );
      }
      case 'get_agent_health_report':
        return this.orgHealth.report(org, { fresh: args.fresh === true });
      case 'rate_agent_suggestion': {
        const suggestionId =
          typeof args.suggestionId === 'string' ? args.suggestionId : '';
        const result = (
          typeof args.result === 'string' ? args.result : ''
        ) as SuggestionResult;
        return this.suggestions.result(org, actor.userId, suggestionId, result);
      }
      case 'get_agent_suggestions_report':
        return this.suggestions.report(
          org,
          { userId: actor.userId, role },
          {
            days:
              args.days !== undefined && args.days !== null
                ? Number(args.days)
                : undefined,
            userId: typeof args.userId === 'string' ? args.userId : null,
          },
        );
      case 'acknowledge_agent_nudge': {
        const key = typeof args.key === 'string' ? args.key : '';
        if (!/^[a-z_]+:[A-Za-z0-9-]{1,60}$/.test(key))
          throw new ForbiddenException('Unknown nudge');
        await this.watch.touch(org, actor.userId, key);
        return { ok: true };
      }
      case 'quiet_agent_nudge_kind': {
        const target =
          typeof args.userId === 'string' && args.userId
            ? args.userId
            : actor.userId;
        if (target !== actor.userId && !canDirect(role))
          throw new ForbiddenException(
            "Only the owner or an admin can quiet another member's nudges",
          );
        return this.watch.fewer(
          org,
          target,
          typeof args.kind === 'string' ? args.kind : '',
        );
      }
      case 'get_agent_nudges': {
        const userId = typeof args.userId === 'string' ? args.userId : '';
        if (!/^[0-9a-f-]{36}$/i.test(userId))
          throw new ForbiddenException('Member not found');
        const member = await this.context.member(org, userId);
        if (!member) throw new ForbiddenException('Member not found');
        const res = await this.watch.nudges(org, { userId, role: member.role });
        return { member: member.name, aiAgent: member.aiAgent, ...res };
      }
      case 'get_business_pulse': {
        const settings = await this.watch.getSettings(org);
        return this.pulse.pulse(
          org,
          { userId: actor.userId, role },
          'english',
          settings.hotReplyMinutes,
        );
      }
      case 'get_agent_impact':
        return this.impact.impact(org, impactRange(args.days));
      default:
        throw new ForbiddenException(`Unknown AI Agent tool ${name}`);
    }
  }
}
