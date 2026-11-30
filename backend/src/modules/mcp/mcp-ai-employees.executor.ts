import { BadRequestException, Injectable } from '@nestjs/common';
import { AssistantEmployeeRunnerService } from '../assistant/assistant-employee-runner.service.js';
import { AssistantEmployeesService } from '../assistant/assistant-employees.service.js';
import { canDirect } from '../assistant/assistant-directives.service.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { MCP_AI_EMPLOYEES_TOOLS } from './mcp-ai-employees.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import { AssistantEmployeesV2Service } from '../assistant/assistant-employees-v2.service.js';
import { AssistantHistoryService } from '../assistant/assistant-history.service.js';
import {
  resolveActorKind,
  type HoldDecision,
} from '../ai-employees/contracts.js';

/**
 * Decision and settings tools are for a person only (API doc §1): any AI kind (WebMCP, dashboard, AI
 * Agent, AI employee, extension) is refused; a decision from an MCP key is refused too (the owner
 * decides in Approvals). Settings writes from an MCP key need confirm=true.
 */
const DECISION_TOOLS = new Set([
  'decide_ai_employee_hold',
  'decide_ai_employee_holds',
  'decide_ai_employee_promotion',
  'review_ai_employee_sample',
]);
const SETTINGS_TOOLS = new Set([
  'update_ai_employee_grants',
  'revoke_ai_employee_grant',
  'make_ai_employee_live',
  'extend_ai_employee_probation',
  'resume_all_ai_employees',
  'update_ai_employee_budget',
  'update_ai_employee_memory',
  'delete_ai_employee_memory',
  'restore_ai_employee_memory',
  'trust_ai_employee_memory',
  'update_ai_send_guard_settings',
  'resume_ai_employee_number',
  'undo_ai_employee_action',
]);
const PERSON_KINDS = new Set(['human', 'super_admin', 'mcp_key']);

const NAMES = new Set(MCP_AI_EMPLOYEES_TOOLS.map((t) => t.name));
const SETUP_KEYS = [
  'face',
  'personality',
  'name',
  'title',
  'avatar',
  'job',
  'reportsTo',
  'watches',
  'duties',
  'tools',
  'toolPack',
  'dailyBudgetUsd',
  'status',
] as const;

/** AI Employees over MCP — the same services and permission checks as the web API. */
@Injectable()
export class McpAiEmployeesExecutor {
  constructor(
    private readonly employees: AssistantEmployeesService,
    private readonly runner: AssistantEmployeeRunnerService,
    private readonly v2: AssistantEmployeesV2Service,
    private readonly history: AssistantHistoryService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const v = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: (actor.role || '').toLowerCase(),
      permissions: actor.grantedPermissions ?? [],
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    // Only the setup keys that were sent (a partial update never wipes saved fields).
    const setup = () =>
      definedOnly(
        Object.fromEntries(SETUP_KEYS.map((k) => [k, args[k]])),
      ) as Record<string, unknown>;
    const kind = resolveActorKind({
      ...actor,
      scopes: actor.grantedPermissions ?? [],
    });
    if (DECISION_TOOLS.has(name) && !this.v2.decidingKind(actor)) {
      return {
        error:
          'Only a person can decide this. Open Approvals in Leadhood (Settings → AI Employees → Approvals) to approve or reject it.',
        refusal: {
          kind: 'refusal.ai_cannot_decide',
          params: { actorKind: kind },
        },
      };
    }
    if (SETTINGS_TOOLS.has(name) && !PERSON_KINDS.has(kind)) {
      return {
        error: 'Only a person can change this, in Leadhood.',
        refusal: {
          kind: 'refusal.ai_cannot_decide',
          params: { actorKind: kind },
        },
      };
    }
    const id = str('employeeId');
    const n = (k: string) =>
      typeof args[k] === 'number' ? args[k] : undefined;
    switch (name) {
      case 'list_ai_employee_presets':
        this.employees.assertManager(v);
        await this.v2.assertOn(v.organizationId);
        return this.v2.presets();
      case 'preview_ai_employee':
        return this.v2.preview(v, {
          preset: str('preset') || undefined,
          watches: {
            userIds: Array.isArray(args.watchedUserIds)
              ? (args.watchedUserIds as string[])
              : [],
          },
        });
      case 'get_ai_employee_grants':
        return this.v2.grants(v, id);
      case 'update_ai_employee_grants':
        requireConfirm(args, name);
        return this.v2.updateGrants(v, id, {
          preset: str('preset') || undefined,
          rows: Array.isArray(args.rows) ? (args.rows as never) : undefined,
        });
      case 'revoke_ai_employee_grant':
        requireConfirm(args, name);
        return this.v2.revokeGrant(v, id, str('grantId'));
      case 'list_ai_employee_holds':
        return this.v2.listHolds(v, {
          status: str('status') || null,
          employeeId: id || null,
        });
      case 'get_ai_employee_hold':
        return this.v2.getHold(v, str('holdId'));
      case 'decide_ai_employee_hold': {
        const action = str('action');
        if (action !== 'approve' && action !== 'reject')
          throw new BadRequestException('action must be approve or reject');
        const decision: HoldDecision =
          action === 'approve'
            ? {
                action,
                editedArgs:
                  (args.editedArgs as Record<string, unknown>) ?? undefined,
                alwaysAllow: args.alwaysAllow === true,
                note: str('note') || undefined,
              }
            : { action, note: str('note') || undefined };
        return this.runner.decideHold(v, str('holdId'), decision);
      }
      case 'decide_ai_employee_holds':
        return this.v2.decideBatch(
          v,
          Array.isArray(args.items) ? (args.items as never) : [],
        );
      case 'get_ai_employee_probation':
        return this.v2.probation(v, id);
      case 'make_ai_employee_live':
        requireConfirm(args, name);
        return this.v2.makeLive(v, id);
      case 'extend_ai_employee_probation':
        return this.v2.extendProbation(v, id);
      case 'stop_all_ai_employees':
        return this.runner.stopAll(v, id || null);
      case 'resume_all_ai_employees':
        return this.runner.resumeAll(v, id || null);
      case 'get_ai_employee_diary':
        return this.runner.diary(v, id, str('date') || null);
      case 'list_ai_employee_journal':
        return this.v2.journalList(v, id, {
          cursor: str('cursor') || null,
          kind: str('kind') || null,
          limit: n('limit'),
        });
      case 'undo_ai_employee_action':
        requireConfirm(args, name);
        await this.v2.assertOn(v.organizationId);
        return this.history.undoEmployee(v, {
          rowId: str('rowId') || null,
          runId: str('runId') || null,
        });
      case 'get_ai_employee_budget':
        return this.v2.getBudget(v, id);
      case 'update_ai_employee_budget':
        requireConfirm(args, name);
        return this.v2.updateBudget(
          v,
          id,
          definedOnly({
            dailyBudgetInr: n('dailyBudgetInr'),
            dailyBudgetUsd: n('dailyBudgetUsd'),
            quietHours: args.quietHours as never,
            perEmployeePerDayEvolution: n('perEmployeePerDayEvolution'),
          }),
        );
      case 'get_ai_employee_run':
        return this.v2.run(v, str('runId'));
      case 'get_ai_employee':
        return this.employees.get(v, id);
      case 'list_ai_employee_runs':
        return this.runner.runs(v, id);
      case 'get_ai_employees_status':
        return this.v2.status(v);
      case 'list_ai_employee_summaries':
        return this.v2.v2Summaries(v);
      case 'get_ai_employee_subscription_stats':
        return this.v2.subscriptionStats(v, id);
      case 'list_ai_employee_wakeups':
        return this.runner.wakeups(v, id);
      case 'cancel_ai_employee_wakeup':
        return this.runner.cancelWakeup(v, str('wakeupId'));
      case 'list_ai_employee_memory':
        return this.v2.listMemory(v, id);
      case 'update_ai_employee_memory':
        requireConfirm(args, name);
        return this.v2.updateMemory(v, str('memoryId'), str('text'));
      case 'delete_ai_employee_memory':
        requireConfirm(args, name);
        return this.v2.deleteMemory(v, str('memoryId'));
      case 'restore_ai_employee_memory':
        return n('version')
          ? this.v2.restoreMemory(v, str('memoryId'), n('version') as number)
          : this.v2.memoryVersions(v, str('memoryId'));
      case 'trust_ai_employee_memory':
        requireConfirm(args, name);
        return this.v2.trustMemory(v, str('memoryId'));
      case 'list_ai_employee_promotions':
        return this.v2.promotions(v, id);
      case 'decide_ai_employee_promotion':
        return this.v2.decidePromotion(
          v,
          str('promotionId'),
          args.accept === true,
        );
      case 'get_ai_employee_weekly_sample':
        return this.v2.weeklySample(v, id);
      case 'review_ai_employee_sample': {
        const verdict = str('verdict');
        if (verdict !== 'right' && verdict !== 'wrong')
          throw new BadRequestException('verdict must be right or wrong');
        return this.v2.reviewSample(v, str('rowId'), verdict);
      }
      case 'get_ai_employee_daily_digest':
        return this.v2.dailyDigest(v, str('date') || null);
      case 'get_ai_send_guard_settings':
        this.employees.assertManager(v);
        return this.v2.sendGuard(v);
      case 'update_ai_send_guard_settings': {
        requireConfirm(args, name);
        const patch = Object.fromEntries(
          Object.entries(args).filter(([k]) => k !== 'confirm'),
        );
        return this.v2.updateSendGuard(v, definedOnly(patch));
      }
      case 'get_ai_employee_number_health':
        return this.v2.numbers(v);
      case 'resume_ai_employee_number':
        requireConfirm(args, name);
        return this.v2.resumeNumber(v, str('instanceId'));
      case 'list_ai_employees':
        if (canDirect(v.role))
          return {
            ...(await this.employees.list(v)),
            ...this.employees.templates(),
          };
        return this.employees.team(v);
      case 'create_ai_employee':
        // v2 on: shadow probation, sponsor = the caller, preset (default the most restrictive).
        return this.v2.createEmployee(v, {
          ...setup(),
          ...(str('template') ? { template: str('template') } : {}),
          ...(str('preset') ? { preset: str('preset') } : {}),
        });
      case 'update_ai_employee':
        return this.employees.update(v, str('employeeId'), setup());
      case 'pause_ai_employee':
        return this.employees.setStatus(
          v,
          str('employeeId'),
          args.resume === true ? 'active' : 'paused',
        );
      case 'delete_ai_employee':
        requireConfirm(args, 'delete_ai_employee');
        return this.employees.remove(v, str('employeeId'));
      case 'run_ai_employee_duty':
        return this.runner.runDuty(v, str('employeeId'), {
          dutyId: str('dutyId') || null,
          kind: str('kind') || null,
          text: str('text') || null,
        });
      case 'get_ai_employee_thread':
        return this.employees.thread(v, str('employeeId'), {
          before: str('before') || null,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          withUserId: str('userId') || null,
        });
      case 'message_ai_employee':
        return this.runner.chat(v, str('employeeId'), str('text'));
      case 'list_ai_employee_reports':
        return this.employees.reports(v, {
          employeeId: str('employeeId') || null,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'answer_ai_employee_suggestion': {
        const decision = str('decision');
        if (decision !== 'approve' && decision !== 'decline')
          throw new BadRequestException('decision must be approve or decline');
        return decision === 'approve'
          ? this.runner.confirm(v, str('employeeId'), str('actionId'))
          : this.runner.cancel(v, str('employeeId'), str('actionId'));
      }
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
