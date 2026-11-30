import { TaskEngineStepDataService } from '../task-engine/task-engine-step-data.service.js';
import { TaskEngineDoerRulesService } from '../task-engine/task-engine-doer-rules.service.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { tasks as taskRows } from '../../core/database/schema/tasks.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { opsForms } from '../../core/database/schema/operations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import { CASCADE_SETTING_KEYS } from '../../core/database/schema/task_engine.js';
import type {
  TaskEngineAccessArea,
  TaskEngineSettings,
  TaskEngineSettingsOverride,
} from '../../core/database/schema/task_engine.js';
import {
  Permission,
  hasEffectivePermission,
} from '../../core/auth/rbac/permissions.js';
import { TaskEngineService } from '../task-engine/task-engine.service.js';
import { TaskEngineSettingsService } from '../task-engine/task-engine-settings.service.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
  type ImpactApply,
  type StepInput,
} from '../task-engine/task-engine-templates.service.js';
import { TaskEngineBoardService } from '../task-engine/task-engine-board.service.js';
import { TaskEngineChecklistService } from '../task-engine/task-engine-checklist.service.js';
import { TaskEngineDelegationService } from '../task-engine/task-engine-delegation.service.js';
import { TaskEngineDelegationFlowService } from '../task-engine/task-engine-delegation-flow.service.js';
import { TaskEngineHelpSlipService } from '../task-engine/task-engine-help-slip.service.js';
import { TaskEngineQuestionsService } from '../task-engine/task-engine-questions.service.js';
import { TaskEngineScoreboardService } from '../task-engine/task-engine-scoreboard.service.js';
import { TaskEngineWorkService } from '../task-engine/task-engine-work.service.js';
import { TaskEngineEntryPointsService } from '../task-engine/task-engine-entry-points.service.js';
import { TaskEngineActionButtonsService } from '../task-engine/task-engine-action-buttons.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { TaskEngineLanguageService } from '../task-engine/task-engine-language.service.js';
import { TaskEngineGroupsService } from '../task-engine/task-engine-groups.service.js';
import { TaskEngineHealthService } from '../task-engine/task-engine-health.service.js';
import { TaskEngineGroupOverviewService } from '../task-engine/task-engine-group-overview.service.js';
import { TaskEngineBulkService } from '../task-engine/task-engine-bulk.service.js';
import {
  TaskEngineMissingInfoService,
  type MissingInfoRuleInput,
} from '../task-engine/task-engine-missing-info.service.js';
import { TaskEngineHistoryService } from '../task-engine/task-engine-history.service.js';
import { TaskEngineSlipPrintService } from '../task-engine/task-engine-slip-print.service.js';
import { TaskEngineSetupHistoryService } from '../task-engine/task-engine-setup-history.service.js';
import { readDecision } from '../task-engine/utils/decision.util.js';
import { readPlanning } from '../task-engine/utils/planning.util.js';
import { TaskEnginePlanningService } from '../task-engine/task-engine-planning.service.js';
import { TaskEnginePlanBoardService } from '../task-engine/task-engine-plan-board.service.js';
import { TaskEngineTeamsService } from '../task-engine/task-engine-teams.service.js';
import { taskInScope } from '../task-engine/utils/group-scope.util.js';
import { changedKeys } from '../task-engine/utils/change-log.util.js';
import {
  isOwnerRole,
  isTaskManager,
} from '../task-engine/utils/access.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { MCP_TASK_ENGINE_TOOLS } from './mcp-task-engine.tools.js';
import { TaskEngineFmsSearchService } from '../task-engine/task-engine-fms-search.service.js';
import { TaskEngineOverviewService } from '../task-engine/task-engine-overview.service.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';
import {
  fieldKey,
  mergeListArg,
  textKey,
  withMergedList,
  type ListKeyFn,
} from './mcp-list-merge.util.js';
import { APP_LANGUAGE_LIST, isAppLanguage } from '../../shared/i18n/app-languages.js';

const NAMES = new Set(MCP_TASK_ENGINE_TOOLS.map((t) => t.name));

/** CRM permission per tool — the same rule the web page applies. */
const PERMISSIONS: Record<string, Permission> = {
  get_task_engine_setup: Permission.VIEW_OPERATIONS,
  get_production_board: Permission.VIEW_OPERATIONS,
  search_blocks: Permission.VIEW_OPERATIONS,
  get_block_journey: Permission.VIEW_OPERATIONS,
  list_factory_tasks: Permission.VIEW_OPERATIONS,
  go_live_report: Permission.VIEW_OPERATIONS,
  create_chain: Permission.VIEW_OPERATIONS,
  delete_chain: Permission.VIEW_OPERATIONS,
  list_work_groups: Permission.VIEW_OPERATIONS,
  save_work_group: Permission.VIEW_OPERATIONS,
  delete_work_group: Permission.VIEW_OPERATIONS,
  set_chain_active: Permission.VIEW_OPERATIONS,
  update_process_step: Permission.VIEW_OPERATIONS,
  get_step_doer_rules: Permission.VIEW_OPERATIONS,
  preview_step_doer_rules: Permission.VIEW_OPERATIONS,
  add_process_step: Permission.VIEW_OPERATIONS,
  update_task_engine_settings: Permission.VIEW_OPERATIONS,
  go_live_apply: Permission.VIEW_OPERATIONS,
  skip_factory_task: Permission.SUBMIT_OPERATIONS,
  decide_not_required: Permission.SUBMIT_OPERATIONS,
  block_factory_task: Permission.SUBMIT_OPERATIONS,
  hold_factory_task: Permission.SUBMIT_OPERATIONS,
  release_held_task: Permission.SUBMIT_OPERATIONS,
  list_held_tasks: Permission.VIEW_OPERATIONS,
  resolve_help_slip: Permission.SUBMIT_OPERATIONS,
  update_chain: Permission.VIEW_OPERATIONS,
  list_entry_points: Permission.VIEW_OPERATIONS,
  set_entry_points: Permission.VIEW_OPERATIONS,
  list_action_buttons: Permission.VIEW_OPERATIONS,
  preview_action_button: Permission.VIEW_OPERATIONS,
  save_action_button: Permission.VIEW_OPERATIONS,
  delete_action_button: Permission.VIEW_OPERATIONS,
  reorder_action_buttons: Permission.VIEW_OPERATIONS,
  press_action_button: Permission.VIEW_OPERATIONS,
  reorder_process_steps: Permission.VIEW_OPERATIONS,
  delete_process_step: Permission.VIEW_OPERATIONS,
  get_factory_task: Permission.VIEW_OPERATIONS,
  set_task_kitting: Permission.SUBMIT_OPERATIONS,
  reassign_factory_task: Permission.VIEW_OPERATIONS,
  bulk_reassign_factory_tasks: Permission.VIEW_OPERATIONS,
  move_orphan_tasks: Permission.VIEW_OPERATIONS,
  get_group_overview: Permission.VIEW_OPERATIONS,
  get_resolved_settings: Permission.VIEW_OPERATIONS,
  get_missing_info: Permission.VIEW_OPERATIONS,
  get_work_history: Permission.VIEW_OPERATIONS,
  get_slip_print: Permission.VIEW_OPERATIONS,
  list_slip_edits: Permission.VIEW_OPERATIONS,
  set_missing_info_rule: Permission.VIEW_OPERATIONS,
  create_missing_info_tasks: Permission.VIEW_OPERATIONS,
  bulk_group_action: Permission.VIEW_OPERATIONS,
  list_setup_changes: Permission.VIEW_OPERATIONS,
  undo_setup_change: Permission.VIEW_OPERATIONS,
  move_chains: Permission.VIEW_OPERATIONS,
  get_copy_people: Permission.VIEW_OPERATIONS,
  copy_chain: Permission.VIEW_OPERATIONS,
  copy_group: Permission.VIEW_OPERATIONS,
  get_chain_health: Permission.VIEW_OPERATIONS,
  fix_chain_health: Permission.VIEW_OPERATIONS,
  replay_chain_slips: Permission.VIEW_OPERATIONS,
  list_chain_changes: Permission.VIEW_OPERATIONS,
  undo_chain_change: Permission.VIEW_OPERATIONS,
  // Deciders are checked on the task; who may move a block is the owner's setting.
  decide_next_step: Permission.SUBMIT_OPERATIONS,
  // Planners are checked per step (owner / admin / manager always may).
  list_planning: Permission.VIEW_OPERATIONS,
  get_plan_calendar: Permission.VIEW_OPERATIONS,
  plan_items: Permission.SUBMIT_OPERATIONS,
  plan_open_tasks: Permission.SUBMIT_OPERATIONS,
  list_teams: Permission.VIEW_OPERATIONS,
  get_teams_overview: Permission.VIEW_OPERATIONS,
  save_team_role: Permission.SUBMIT_OPERATIONS,
  get_team_work: Permission.VIEW_OPERATIONS,
  save_team: Permission.SUBMIT_OPERATIONS,
  delete_team: Permission.SUBMIT_OPERATIONS,
  list_plan_entries: Permission.VIEW_OPERATIONS,
  save_plan_entry: Permission.SUBMIT_OPERATIONS,
  delete_plan_entry: Permission.SUBMIT_OPERATIONS,
  replan_task: Permission.SUBMIT_OPERATIONS,
  unplan_task: Permission.SUBMIT_OPERATIONS,
  claim_factory_task: Permission.SUBMIT_OPERATIONS,
  take_open_into_planning: Permission.SUBMIT_OPERATIONS,
  move_block_to_step: Permission.SUBMIT_OPERATIONS,
  request_block_split: Permission.SUBMIT_OPERATIONS,
  // Pick-up steps and a step's data from the journey: the chain's rules in the service.
  list_pick_up_blocks: Permission.SUBMIT_OPERATIONS,
  pick_up_block: Permission.SUBMIT_OPERATIONS,
  get_block_step_forms: Permission.VIEW_OPERATIONS,
  fill_block_step: Permission.SUBMIT_OPERATIONS,
  edit_block_step_slip: Permission.SUBMIT_OPERATIONS,
  get_slip_changes: Permission.VIEW_OPERATIONS,
  // Owner / admin / PC rule is checked in the checklist service.
  list_checklists: Permission.VIEW_OPERATIONS,
  save_checklist: Permission.VIEW_OPERATIONS,
  delete_checklist: Permission.VIEW_OPERATIONS,
  get_checklist: Permission.VIEW_OPERATIONS,
  checklist_action: Permission.VIEW_OPERATIONS,
  // Owner / manager / PC rule is checked in the delegation service.
  create_delegation: Permission.VIEW_OPERATIONS,
  change_task_due: Permission.VIEW_OPERATIONS,
  get_follow_up: Permission.VIEW_OPERATIONS,
  list_delegations: Permission.VIEW_OPERATIONS,
  remind_overdue: Permission.VIEW_OPERATIONS,
  update_delegation: Permission.VIEW_OPERATIONS,
  cancel_delegation: Permission.VIEW_OPERATIONS,
  check_delegation: Permission.VIEW_OPERATIONS,
  decide_delegation_time: Permission.VIEW_OPERATIONS,
  raise_help_slip: Permission.VIEW_OPERATIONS,
  answer_help_slip: Permission.VIEW_OPERATIONS,
  list_questions: Permission.VIEW_OPERATIONS,
  get_question: Permission.VIEW_OPERATIONS,
  answer_question: Permission.VIEW_OPERATIONS,
  close_question: Permission.VIEW_OPERATIONS,
  get_scoreboard: Permission.VIEW_OPERATIONS,
  sign_commitment: Permission.VIEW_OPERATIONS,
  get_task_engine_language: Permission.VIEW_OPERATIONS,
  get_task_engine_status: Permission.VIEW_OPERATIONS,
  search_task_engine: Permission.VIEW_OPERATIONS,
  get_task_overview: Permission.VIEW_OPERATIONS,
  submit_task_form: Permission.SUBMIT_OPERATIONS,
  set_task_urgent: Permission.SUBMIT_OPERATIONS,
  get_my_task_access: Permission.VIEW_OPERATIONS,
  // Doer side; "only the doer" is checked in the delegation flow service.
  mark_delegation_done: Permission.VIEW_OPERATIONS,
  ask_delegation_time: Permission.VIEW_OPERATIONS,
  add_delegation_progress: Permission.VIEW_OPERATIONS,
  get_question_options: Permission.VIEW_OPERATIONS,
  ask_question: Permission.VIEW_OPERATIONS,
};

/**
 * The owner's permission per tool (Settings → Permissions, groups plan G1) —
 * the same areas the web routes check. Any one area is enough.
 */
export const MCP_TE_ACCESS: Record<string, TaskEngineAccessArea[]> = {
  go_live_report: ['chains'],
  create_chain: ['chains'],
  delete_chain: ['chains'],
  save_work_group: ['groups'],
  delete_work_group: ['groups'],
  set_chain_active: ['chains'],
  update_process_step: ['chains'],
  add_process_step: ['chains'],
  update_task_engine_settings: ['settings'],
  go_live_apply: ['chains'],
  update_chain: ['chains'],
  set_entry_points: ['chains'],
  save_action_button: ['chains'],
  delete_action_button: ['chains'],
  reorder_action_buttons: ['chains'],
  reorder_process_steps: ['chains'],
  delete_process_step: ['chains'],
  reassign_factory_task: ['reassign'],
  bulk_reassign_factory_tasks: ['reassign'],
  move_orphan_tasks: ['chains', 'health'],
  get_chain_health: ['chains', 'health'],
  fix_chain_health: ['health'],
  replay_chain_slips: ['health'],
  list_chain_changes: ['chains', 'health'],
  undo_chain_change: ['health'],
  bulk_group_action: ['groups'],
  list_setup_changes: ['chains', 'groups', 'settings', 'health'],
  undo_setup_change: ['health'],
  move_chains: ['groups'],
  get_copy_people: ['chains', 'groups'],
  copy_chain: ['chains'],
  copy_group: ['groups'],
};

const SETTINGS_KEYS: (keyof TaskEngineSettings)[] = [
  'language',
  'escalationLadder',
  'helpSlip',
  'skipReasons',
  'notifierInstanceId',
  'alerts',
  'workingDays',
  'holidays',
  'leaves',
  'roles',
  'score',
  'notRequired',
  'proof',
  'delegation',
  'checklist',
  'commitment',
  'whatsappReplies',
  'hold',
  'moveBlock',
  'stepData',
  'questions',
  'workerButtons',
  'workHistory',
  'slipPrint',
  'access',
  'talkMessage',
  'missingEstimates',
  'itemGroupings',
];

/** Hold reason key: its id, else the id the normaliser makes from the label (hold.util slug). */
const holdReasonKey: ListKeyFn<Record<string, unknown>> = (r) =>
  textKey(r?.id) ||
  textOf(r?.label)
    .trim()
    .slice(0, 80)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

/**
 * Settings list arguments merge into the saved list by key (owner rule 31 Oct 2026 — an
 * assistant that sends one holiday must not delete the rest); listRemove / listReplace
 * (mcp-list-merge.util.ts) for the rest. `saved` is the org settings, or a group's / chain's
 * resolved settings (its own override, else what it inherits). Keys in `skip` (being cleared
 * back to inherited in the same call) are left as sent. Ordered chains (questions.routeOrder,
 * fallbackChain, inquiryTargets), choice sets (workingDays, askModes, channels) and people
 * lists stay whole-list.
 */
function mergeSettingsLists(
  args: Record<string, unknown>,
  saved: TaskEngineSettings,
  skip: string[] = [],
): Record<string, unknown> {
  let out = args;
  const merge = (path: string, list: unknown, key: ListKeyFn<any>) => {
    if (skip.includes(path.split('.')[0])) return;
    out = withMergedList(out, path, (list ?? []) as unknown[], key);
  };
  merge('escalationLadder', saved.escalationLadder, fieldKey('afterHours'));
  merge('holidays', saved.holidays, fieldKey('date'));
  merge('leaves', saved.leaves, fieldKey('userId', 'from'));
  merge('skipReasons', saved.skipReasons, textKey);
  merge(
    'missingEstimates',
    saved.missingEstimates,
    fieldKey('formId', 'field'),
  );
  merge('helpSlip.reasons', saved.helpSlip?.reasons, textKey);
  merge('helpSlip.categories', saved.helpSlip?.categories, fieldKey('label'));
  merge('helpSlip.digestTimes', saved.helpSlip?.digestTimes, textKey);
  merge('hold.reasons', saved.hold?.reasons, holdReasonKey);
  merge('moveBlock.reasons', saved.moveBlock?.reasons, textKey);
  // Groupings key on id; a sent one without id takes the id of the saved grouping with the
  // same chain + name, else a free grouping_N (the normaliser numbers by position, which
  // could clash with a saved id once lists merge).
  if (!skip.includes('itemGroupings') && Array.isArray(out.itemGroupings)) {
    const savedGroupings = (saved.itemGroupings ?? []) as unknown as Record<
      string,
      unknown
    >[];
    const used = new Set(savedGroupings.map((g) => String(g.id)));
    let n = 1;
    out = {
      ...out,
      itemGroupings: (out.itemGroupings as unknown[]).map((raw) => {
        const g = (raw && typeof raw === 'object' ? raw : {}) as Record<
          string,
          unknown
        >;
        if (typeof g.id === 'string' && g.id.trim()) return g;
        const same = savedGroupings.find(
          (s) =>
            textKey(s.templateId) === textKey(g.templateId) &&
            textKey(s.name) === textKey(g.name),
        );
        if (same) return { ...g, id: same.id };
        while (used.has(`grouping_${n}`)) n++;
        used.add(`grouping_${n}`);
        return { ...g, id: `grouping_${n}` };
      }),
    };
  }
  merge('itemGroupings', saved.itemGroupings, fieldKey('id'));
  return out;
}

const mcpActor = (actor: McpActor): ChangeActor => ({
  userId: actor.userId,
  via: 'mcp',
});

/**
 * MCP for the factory Task Engine (docs/task-engine-plan.md §8b): thin wrappers over
 * the same services the web uses, so Claude / ChatGPT follow the same rules.
 */
@Injectable()
export class McpTaskEngineExecutor {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly engine: TaskEngineService,
    private readonly settings: TaskEngineSettingsService,
    private readonly templates: TaskEngineTemplatesService,
    private readonly board: TaskEngineBoardService,
    private readonly tasks: EscalationTaskService,
    private readonly work: TaskEngineWorkService,
    private readonly checklists: TaskEngineChecklistService,
    private readonly delegations: TaskEngineDelegationService,
    private readonly helpSlips: TaskEngineHelpSlipService,
    private readonly questions: TaskEngineQuestionsService,
    private readonly scoreboard: TaskEngineScoreboardService,
    private readonly language: TaskEngineLanguageService,
    private readonly groups: TaskEngineGroupsService,
    private readonly health: TaskEngineHealthService,
    private readonly groupOverview: TaskEngineGroupOverviewService,
    private readonly bulk: TaskEngineBulkService,
    private readonly setupHistory: TaskEngineSetupHistoryService,
    private readonly missingInfo: TaskEngineMissingInfoService,
    private readonly planning: TaskEnginePlanningService,
    private readonly entryPoints: TaskEngineEntryPointsService,
    private readonly opsForms: OpsFormsService,
    private readonly planBoard: TaskEnginePlanBoardService,
    private readonly teamsSvc: TaskEngineTeamsService,
    private readonly delegationFlow: TaskEngineDelegationFlowService,
    private readonly doerRules: TaskEngineDoerRulesService,
    private readonly actionButtons: TaskEngineActionButtonsService,
    private readonly workHistory: TaskEngineHistoryService,
    private readonly fmsSearch: TaskEngineFmsSearchService,
    private readonly overviews: TaskEngineOverviewService,
    // Last and optional: older scripts build this executor by position.
    @Optional() private readonly stepDataSvc?: TaskEngineStepDataService,
    @Optional() private readonly slipPrintSvc?: TaskEngineSlipPrintService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** userId from args (default: the caller); someone else only for owner / manager / PC. */
  private async personInScope(
    org: string,
    actor: McpActor,
    args: Record<string, unknown>,
  ): Promise<{ userId: string; role: string }> {
    const userId = this.str(args, 'userId') ?? actor.userId;
    if (userId === actor.userId) return { userId, role: actor.role };
    const s = await this.settings.get(org);
    if (!isTaskManager(actor.role) && !s.roles.pcUserIds.includes(actor.userId))
      throw new BadRequestException(
        "Only the owner, a manager or a PC can see someone else's work",
      );
    const [member] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, org),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!member)
      throw new BadRequestException('This person is not in the team');
    return { userId, role: String(member.role) };
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const org = actor.organizationId;
    const needs = PERMISSIONS[name];
    if (needs) this.requirePermission(actor, needs);
    const areas = MCP_TE_ACCESS[name];
    if (areas?.length) {
      let allowed = false;
      for (const area of areas)
        if (await this.settings.can(org, actor.userId, actor.role, area)) {
          allowed = true;
          break;
        }
      if (!allowed)
        await this.settings.assertCan(org, actor.userId, actor.role, areas[0]);
    }
    switch (name) {
      case 'get_task_engine_setup':
        return this.setup(org);
      case 'get_production_board': {
        const scope = await this.groups.scope(org, this.str(args, 'groupId'));
        if (scope)
          return this.board.groupBoard(org, actor.role, 'english', scope);
        return this.board.board(
          org,
          actor.role,
          'english',
          this.str(args, 'templateId'),
        );
      }
      case 'search_blocks':
        return this.board.searchBlocks(org, this.str(args, 'q') ?? '');
      case 'get_block_journey': {
        let instanceId = this.str(args, 'instanceId');
        if (!instanceId) {
          const q = this.str(args, 'blockNumber');
          if (!q)
            throw new BadRequestException('Give instanceId or blockNumber');
          const hits = await this.board.searchBlocks(org, q);
          const exact = hits.find(
            (h) => (h.blockNumber ?? '').toLowerCase() === q.toLowerCase(),
          );
          instanceId = (exact ?? hits[0])?.instanceId;
          if (!instanceId)
            throw new NotFoundException(
              `"${q}" not found (it may be from before go-live)`,
            );
        }
        return this.board.journey(org, instanceId);
      }
      case 'list_factory_tasks':
        return this.listFactoryTasks(actor, args);
      case 'go_live_report':
        return this.goLive(actor, args, false);
      case 'go_live_apply':
        requireConfirm(args, 'go_live_apply');
        return this.goLive(actor, args, true);
      case 'create_chain': {
        const t = await this.templates.createTemplate(
          org,
          {
            name: this.str(args, 'name'),
            startFormId: this.str(args, 'startFormId') ?? null,
            subjectKeyField: this.str(args, 'itemNumberField') ?? null,
            subjectLabel: this.str(args, 'subjectLabel') ?? null,
            infoFields: Array.isArray(args.infoFields)
              ? (args.infoFields as string[])
              : undefined,
            groupIds: Array.isArray(args.groupIds)
              ? (args.groupIds as string[])
              : undefined,
          },
          mcpActor(actor),
        );
        return {
          templateId: t.id,
          name: t.name,
          active: t.active,
          next: 'add_process_step for each step (templateId), then set_chain_active',
        };
      }
      case 'delete_chain':
        requireConfirm(args, 'delete_chain');
        return this.templates.deleteTemplate(
          org,
          this.req(args, 'templateId'),
          mcpActor(actor),
        );
      case 'list_work_groups':
        return this.groups.list(org);
      case 'save_work_group': {
        const { id, ...body } = args as Record<string, any>;
        return id
          ? this.groups.update(org, String(id), body, mcpActor(actor))
          : this.groups.create(org, body, mcpActor(actor));
      }
      case 'delete_work_group':
        requireConfirm(args, 'delete_work_group');
        return this.groups.remove(org, this.req(args, 'id'), mcpActor(actor));
      case 'set_chain_active': {
        const templateId = await this.templateId(org, args);
        if (typeof args.active !== 'boolean')
          throw new BadRequestException('Give active: true or false');
        const t = await this.templates.updateTemplate(
          org,
          templateId,
          { active: args.active },
          mcpActor(actor),
        );
        return { templateId: t.id, name: t.name, active: t.active };
      }
      case 'update_process_step':
        return this.updateStep(actor, args);
      case 'get_step_doer_rules':
        return this.stepDoerRules(actor, args);
      case 'preview_step_doer_rules':
        return this.previewDoerRules(actor, args);
      case 'add_process_step':
        return this.addStep(actor, args);
      case 'get_group_overview': {
        const groupId = this.str(args, 'groupId');
        return groupId
          ? this.groupOverview.detail(org, actor.userId, actor.role, groupId)
          : this.groupOverview.overview(org, actor.userId, actor.role);
      }
      case 'get_chain_health': {
        const templateId = await this.templateId(org, args);
        const checks = await this.health.check(org, templateId);
        return {
          templateId,
          blockers: checks.filter((c) => c.severity === 'blocker').length,
          warnings: checks.filter((c) => c.severity === 'warning').length,
          checks: checks.map((c) => ({
            checkId: c.id,
            severity: c.severity,
            title: c.title,
            count: c.count,
            stepKey: c.stepKey,
            sample: c.sample,
            fix: c.fix
              ? {
                  kind: c.fix.kind,
                  options: c.fix.options?.map((o) => ({
                    stepId: o.value,
                    name: o.label,
                  })),
                }
              : null,
          })),
        };
      }
      case 'fix_chain_health': {
        const templateId = await this.templateId(org, args);
        let option = this.str(args, 'option') ?? null;
        if (option) {
          // A step key works as well as a step id.
          const t = await this.templates.getTemplate(org, templateId);
          option = t.steps.find((s) => s.key === option)?.id ?? option;
        }
        return this.health.fix(
          org,
          templateId,
          this.req(args, 'checkId'),
          option,
          mcpActor(actor),
        );
      }
      case 'replay_chain_slips': {
        const ids = Array.isArray(args.submissionIds)
          ? args.submissionIds.map((x) => String(x))
          : [];
        return this.engine.replaySubmissions(org, ids, actor.userId, {
          dryRun: args.dryRun === true || args.dryRun === 'true',
        });
      }
      case 'list_chain_changes': {
        const templateId = await this.templateId(org, args);
        const rows = await this.templates.listChanges(org, templateId, {
          stepKey: this.str(args, 'stepKey'),
          since: this.str(args, 'since'),
          limit: this.num(args, 'limit') ?? 30,
        });
        return rows.map((r) => ({
          changeId: r.id,
          at: r.createdAt,
          by: r.actorName ?? (r.via === 'system' ? 'system' : null),
          via: r.via,
          action: r.action,
          stepKey: r.stepKey,
          before: r.before,
          after: r.after,
          effects: r.effects,
          undone: !!r.undoneAt,
          canUndo: r.canUndo,
        }));
      }
      case 'undo_chain_change': {
        requireConfirm(args, 'undo_chain_change');
        const templateId = await this.templateId(org, args);
        const t = await this.templates.undoChange(
          org,
          templateId,
          this.req(args, 'changeId'),
          mcpActor(actor),
          (args.apply as ImpactApply) ?? {},
        );
        return { ok: true, steps: t.steps.map((st) => st.key) };
      }
      case 'list_planning': {
        if (args.open === true)
          return this.planning.openWork(org, actor.userId, actor.role);
        const stepId = this.str(args, 'stepId');
        return stepId
          ? this.planning.items(org, actor.userId, actor.role, stepId)
          : this.planning.lists(org, actor.userId, actor.role);
      }
      case 'plan_items':
        return this.engine.planItems(org, actor.userId, actor.role, {
          taskIds: Array.isArray(args.taskIds)
            ? (args.taskIds as string[])
            : [],
          toStepKey: this.req(args, 'toStepKey'),
          date: this.req(args, 'date'),
          assigneeUserIds: Array.isArray(args.assigneeUserIds)
            ? (args.assigneeUserIds as string[])
            : undefined,
          batch: this.str(args, 'batch'),
          shift: this.str(args, 'shift'),
          note: this.str(args, 'note'),
          force: args.force === true,
          spread: args.spread === true,
          dryRun: args.dryRun === true,
        });
      case 'plan_open_tasks':
        return this.engine.planOpenTasks(org, actor.userId, actor.role, {
          taskIds: Array.isArray(args.taskIds)
            ? (args.taskIds as string[])
            : [],
          date: this.req(args, 'date'),
          spread: args.spread === true,
          assigneeUserIds: Array.isArray(args.assigneeUserIds)
            ? (args.assigneeUserIds as string[])
            : undefined,
          note: this.str(args, 'note'),
          dryRun: args.dryRun === true,
        });
      case 'save_team_role': {
        const { id, remove, ...body } = args as Record<string, any>;
        if (remove === true && id)
          return this.teamsSvc.deleteRole(org, actor.role, String(id));
        return this.teamsSvc.saveRole(
          org,
          actor.role,
          id ? String(id) : null,
          body,
        );
      }
      case 'get_teams_overview':
        return this.teamsSvc.overview(org);
      case 'get_team_work': {
        const id = this.req(args, 'id');
        return {
          work: await this.teamsSvc.work(org, id),
          score: await this.teamsSvc.score(org, id),
        };
      }
      case 'list_teams':
        return this.planBoard.listTeams(org);
      case 'save_team': {
        const { id, ...body } = args as Record<string, any>;
        return this.planBoard.saveTeam(
          org,
          actor.role,
          id ? String(id) : null,
          body,
          actor.userId,
        );
      }
      case 'delete_team':
        if (args.confirm !== true)
          throw new BadRequestException('Send confirm=true');
        return this.planBoard.deleteTeam(org, actor.role, this.req(args, 'id'));
      case 'list_plan_entries':
        return this.planBoard.listEntries(
          org,
          this.req(args, 'from'),
          this.req(args, 'to'),
        );
      case 'save_plan_entry': {
        const { id, ...body } = args as Record<string, any>;
        return id
          ? this.planBoard.updateEntry(org, actor.role, String(id), body)
          : this.planBoard.createEntry(org, actor.userId, actor.role, body);
      }
      case 'delete_plan_entry':
        return this.planBoard.deleteEntry(
          org,
          actor.role,
          this.req(args, 'id'),
        );
      case 'get_plan_calendar':
        return this.planning.calendar(org, actor.userId, actor.role, {
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          templateId: this.str(args, 'templateId'),
        });
      case 'replan_task':
        return this.engine.replanTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            date: this.str(args, 'date'),
            assigneeUserIds: Array.isArray(args.assigneeUserIds)
              ? (args.assigneeUserIds as string[])
              : undefined,
            order: this.num(args, 'order') ?? undefined,
            force: args.force === true,
          },
        );
      case 'unplan_task':
        return this.engine.unplanTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { note: this.str(args, 'note') },
        );
      case 'take_open_into_planning': {
        const dryRun = args.dryRun === true;
        if (!dryRun) requireConfirm(args, 'take_open_into_planning');
        return this.engine.takeOpenIntoPlanning(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'stepId'),
          { dryRun },
        );
      }
      case 'claim_factory_task':
        return args.release === true
          ? this.engine.unclaimTask(
              org,
              actor.userId,
              actor.role,
              this.req(args, 'taskId'),
            )
          : this.engine.claimTask(
              org,
              actor.userId,
              actor.role,
              this.req(args, 'taskId'),
            );
      case 'decide_next_step':
        return this.engine.decideNextStep(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            toStepKey: this.req(args, 'toStepKey'),
            note: this.str(args, 'note'),
          },
        );
      case 'move_block_to_step': {
        let instanceId = this.str(args, 'instanceId');
        if (!instanceId) {
          const q = this.req(args, 'blockNumber');
          const hits = await this.board.searchBlocks(org, q);
          const exact = hits.find(
            (h) => (h.blockNumber ?? '').toLowerCase() === q.toLowerCase(),
          );
          instanceId = (exact ?? hits[0])?.instanceId;
          if (!instanceId) throw new NotFoundException(`"${q}" not found`);
        }
        return this.engine.moveBlock(org, actor.userId, actor.role, {
          instanceId,
          toStepKey: this.req(args, 'toStepKey'),
          reason: this.req(args, 'reason'),
          note: this.str(args, 'note'),
        });
      }
      case 'list_pick_up_blocks':
        return this.engine.pickUpBoard(org, actor.userId, actor.role, {
          q: this.str(args, 'q'),
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'pick_up_block':
        return this.engine.pickUpItem(org, actor.userId, actor.role, {
          stepKey: this.req(args, 'stepKey'),
          instanceId: await this.itemId(org, args),
        });
      case 'get_block_step_forms':
        return this.stepDataSvc!.stepForms(org, actor.userId, actor.role, await this.itemId(org, args));
      case 'fill_block_step': {
        const instanceId = await this.itemId(org, args);
        const stepKey = this.req(args, 'stepKey');
        const formId = this.req(args, 'formId');
        if (args.dryRun !== false || !args.payload)
          return {
            dryRun: true,
            ...(await this.stepDataSvc!.fillForm(org, actor.userId, actor.role, instanceId, stepKey, formId)),
          };
        return this.stepDataSvc!.submitFill(org, actor.userId, actor.role, instanceId, stepKey, {
          formId,
          payload: args.payload as Record<string, unknown>,
        });
      }
      case 'edit_block_step_slip': {
        const instanceId = await this.itemId(org, args);
        const stepKey = this.req(args, 'stepKey');
        const submissionId = this.req(args, 'submissionId');
        const current = await this.stepDataSvc!.slipForEdit(org, actor.userId, actor.role, instanceId, stepKey, submissionId);
        if (args.dryRun !== false || !args.payload) return { dryRun: true, ...current };
        return this.stepDataSvc!.editSlip(org, actor.userId, actor.role, instanceId, stepKey, submissionId, {
          payload: { ...current.payload, ...(args.payload as Record<string, unknown>) },
        });
      }
      case 'get_slip_changes':
        return this.stepDataSvc!.slipChanges(org, await this.itemId(org, args), this.req(args, 'submissionId'));
      case 'request_block_split': {
        let instanceId = this.str(args, 'instanceId');
        if (!instanceId) {
          const q = this.req(args, 'blockNumber');
          const hits = await this.board.searchBlocks(org, q);
          const exact = hits.find(
            (h) => (h.blockNumber ?? '').toLowerCase() === q.toLowerCase(),
          );
          instanceId = (exact ?? hits[0])?.instanceId;
          if (!instanceId) throw new NotFoundException(`"${q}" not found`);
        }
        return this.engine.requestSplit(org, actor.userId, actor.role, {
          instanceId,
          piece: this.str(args, 'piece'),
          note: this.str(args, 'note'),
        });
      }
      case 'update_task_engine_settings': {
        const groupId = this.str(args, 'groupId');
        const templateId = groupId ? undefined : this.str(args, 'templateId');
        const clear = Array.isArray(args.clear)
          ? (args.clear as unknown[]).map(String)
          : [];
        if (groupId || templateId) {
          // G4 ladder: an override for one group (and its sub-groups) or one chain.
          const target = { groupId, templateId };
          const view = await this.settings.scopeView(org, target);
          // Lists merge into this group's / chain's current list (its own override, else
          // what it inherits) — not the org list.
          const resolved = view.settings as unknown as Record<string, unknown>;
          const merged = mergeSettingsLists(args, view.settings, clear);
          const patch: Record<string, unknown> = {};
          for (const key of SETTINGS_KEYS) {
            const v = merged[key];
            if (v === undefined) continue;
            // setOverrides merges an object section over the ORG value; start it from this
            // scope's own value so a partial section (e.g. helpSlip {reasons}) keeps the
            // group's / chain's other fields.
            if (!(CASCADE_SETTING_KEYS as readonly string[]).includes(key))
              throw new BadRequestException(
                `"${key}" can only be set at org level, not for one group or chain`,
              );
            // Alerts: only the switches sent; each other switch stays as it is.
            if (key === 'alerts') {
              patch[key] = args.alerts;
              continue;
            }
            const base = resolved[key];
            patch[key] =
              !clear.includes(key) &&
              v &&
              typeof v === 'object' &&
              !Array.isArray(v) &&
              base &&
              typeof base === 'object' &&
              !Array.isArray(base)
                ? { ...base, ...v }
                : v;
          }
          const { before, after } = await this.settings.setOverrides(
            org,
            target,
            patch,
            clear,
          );
          if (JSON.stringify(before) !== JSON.stringify(after))
            await this.templates.logChange(
              org,
              templateId ?? null,
              mcpActor(actor),
              {
                action: 'settings_changed',
                scope: 'settings',
                targetId: view.target.id,
                targetName: view.target.name,
                before,
                after,
              },
            );
          return this.settings.scopeView(org, target);
        }
        const before = await this.settings.get(org);
        const merged = mergeSettingsLists(args, before);
        const patch: Partial<TaskEngineSettings> = {};
        for (const key of SETTINGS_KEYS) {
          if (merged[key] !== undefined)
            (patch as Record<string, unknown>)[key] = merged[key];
        }
        if (!Object.keys(patch).length)
          throw new BadRequestException('No settings sent');
        const saved = await this.settings.update(org, patch, {
          byOwner: isOwnerRole(actor.role),
        });
        const diff = changedKeys(
          before as unknown as Record<string, unknown>,
          saved as unknown as Record<string, unknown>,
          Object.keys(saved),
        );
        if (diff)
          await this.templates.logChange(org, null, mcpActor(actor), {
            action: 'settings_changed',
            scope: 'settings',
            ...diff,
          });
        return saved;
      }
      case 'list_setup_changes': {
        const rows = await this.setupHistory.list(org, {
          groupId: this.str(args, 'groupId'),
          templateId: this.str(args, 'templateId'),
          scope: this.str(args, 'scope'),
          since: this.str(args, 'since'),
          limit: this.num(args, 'limit') ?? 30,
        });
        return rows.map((r) => ({
          changeId: r.id,
          at: r.createdAt,
          by: r.actorName ?? (r.via === 'system' ? 'system' : null),
          via: r.via,
          scope: r.scope,
          action: r.action,
          target: r.targetName,
          templateId: r.templateId,
          stepKey: r.stepKey,
          before: r.before,
          after: r.after,
          effects: r.effects,
          undone: !!r.undoneAt,
          canUndo: r.canUndo,
        }));
      }
      case 'undo_setup_change':
        requireConfirm(args, 'undo_setup_change');
        return this.setupHistory.undo(org, this.req(args, 'changeId'), {
          ...mcpActor(actor),
          role: actor.role,
        });
      case 'bulk_group_action': {
        const action = this.req(args, 'action');
        if (action !== 'chains_on' && action !== 'chains_off')
          throw new BadRequestException('action: chains_on | chains_off');
        return this.bulk.switchGroupChains(
          org,
          this.req(args, 'groupId'),
          action === 'chains_on',
          { dryRun: args.dryRun !== false, actor: mcpActor(actor) },
        );
      }
      case 'move_chains':
        return this.bulk.moveChains(
          org,
          {
            templateIds: Array.isArray(args.templateIds)
              ? (args.templateIds as string[])
              : undefined,
            fromGroupId: this.str(args, 'fromGroupId'),
            addGroupIds: Array.isArray(args.addGroupIds)
              ? (args.addGroupIds as string[])
              : [],
            removeGroupIds: Array.isArray(args.removeGroupIds)
              ? (args.removeGroupIds as string[])
              : [],
          },
          mcpActor(actor),
        );
      case 'get_copy_people':
        return this.bulk.peopleUsed(org, {
          templateId: this.str(args, 'templateId'),
          groupId: this.str(args, 'templateId')
            ? undefined
            : this.str(args, 'groupId'),
        });
      case 'copy_chain':
        return this.bulk.copyChain(
          org,
          this.req(args, 'templateId'),
          {
            name: this.str(args, 'name'),
            groupIds: Array.isArray(args.groupIds)
              ? (args.groupIds as string[])
              : undefined,
            peopleMap: (args.peopleMap as Record<string, string | null>) ?? {},
          },
          mcpActor(actor),
        );
      case 'copy_group':
        return this.bulk.copyGroup(
          org,
          this.req(args, 'groupId'),
          {
            name: this.str(args, 'name'),
            parentId: this.str(args, 'parentId') ?? null,
            peopleMap: (args.peopleMap as Record<string, string | null>) ?? {},
            dryRun: args.dryRun !== false,
          },
          mcpActor(actor),
        );
      case 'get_work_history': {
        const viewer = { userId: actor.userId, role: actor.role };
        const q = {
          kind: this.str(args, 'kind'),
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          q: this.str(args, 'q'),
          sort: this.str(args, 'sort'),
          stepId: this.str(args, 'stepId'),
          formId: this.str(args, 'formId'),
          who: this.str(args, 'who'),
          page: Number(args.page) || 1,
          limit: Number(args.limit) || 30,
        };
        const summary = await this.workHistory.summary(org, viewer, q);
        if (!q.kind) return { summary };
        return { summary, ...(await this.workHistory.list(org, viewer, q)) };
      }
      case 'get_slip_print': {
        if (!this.slipPrintSvc) throw new BadRequestException('Slip printing is not available');
        const viewer = { userId: actor.userId, role: actor.role };
        const submissionId = this.str(args, 'submissionId');
        const taskId = this.str(args, 'taskId');
        if (submissionId) return this.slipPrintSvc.forSubmission(org, viewer, submissionId);
        if (taskId) return this.slipPrintSvc.forTask(org, viewer, taskId);
        throw new BadRequestException('Send submissionId or taskId');
      }
      case 'list_slip_edits':
        return this.workHistory.edits(
          org,
          { userId: actor.userId, role: actor.role },
          {
            from: this.str(args, 'from'),
            to: this.str(args, 'to'),
            who: this.str(args, 'who'),
            formId: this.str(args, 'formId'),
            q: this.str(args, 'q'),
            page: Number(args.page) || 1,
            limit: Number(args.limit) || 30,
          },
        );
      case 'get_missing_info': {
        if (args.mine === true) return this.missingInfo.mine(org, actor.userId);
        this.missingInfo.assertManager(actor.role);
        const [rules, list] = await Promise.all([
          this.missingInfo.rulesView(org),
          this.missingInfo.overview(org, {
            formId: this.str(args, 'formId'),
            userId: this.str(args, 'userId'),
          }),
        ]);
        return { rules, ...list };
      }
      case 'set_missing_info_rule': {
        this.missingInfo.assertOwner(actor.role);
        const input: MissingInfoRuleInput = {
          scope: this.req(args, 'scope') as MissingInfoRuleInput['scope'],
          targetId: this.str(args, 'targetId') ?? null,
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          mode: this.str(args, 'mode') as MissingInfoRuleInput['mode'],
          assigneeUserIds: Array.isArray(args.assigneeUserIds)
            ? (args.assigneeUserIds as string[])
            : undefined,
          dueHours: this.num(args, 'dueHours'),
          questionKeys: Array.isArray(args.questionKeys)
            ? (args.questionKeys as string[])
            : undefined,
        };
        if (args.dryRun === true) return this.missingInfo.preview(org, input);
        const saved = await this.missingInfo.setRule(
          org,
          actor.userId,
          input,
          'mcp',
        );
        const made =
          saved.enabled && saved.mode === 'auto'
            ? await this.missingInfo.sweepAuto(org, actor.userId)
            : { created: 0, alreadyHad: 0 };
        return { rules: await this.missingInfo.rulesView(org), ...made };
      }
      case 'create_missing_info_tasks': {
        this.missingInfo.assertManager(actor.role);
        const ids = Array.isArray(args.submissionIds)
          ? (args.submissionIds as string[])
          : undefined;
        const formId = this.str(args, 'formId');
        const userId = this.str(args, 'userId');
        if (args.all !== true && !ids?.length && !formId && !userId)
          throw new BadRequestException(
            'Send submissionIds, formId, userId, or all=true',
          );
        return this.missingInfo.createTasks(org, actor.userId, {
          submissionIds: ids?.length ? ids : undefined,
          formId,
          userId,
          assignTo: this.str(args, 'assignTo'),
          reroute: args.reroute === true,
        });
      }
      case 'get_resolved_settings':
        return this.settings.scopeView(org, {
          groupId: this.str(args, 'groupId'),
          templateId: this.str(args, 'groupId')
            ? undefined
            : this.str(args, 'templateId'),
        });
      case 'skip_factory_task':
        return this.engine.skipTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            reason: this.str(args, 'reason'),
            note: this.str(args, 'note'),
          },
        );
      case 'create_delegation':
        // You read the owner's words yourself; Leadhood spends no AI tokens here.
        if (args.confirm !== true)
          throw new BadRequestException(
            'Show the tasks to the owner first, then send tasks + confirm=true',
          );
        return this.delegations.create(org, actor.userId, actor.role, {
          tasks: Array.isArray(args.tasks)
            ? await Promise.all(
                args.tasks.map(async (t: any) => ({
                  ...t,
                  groupIds: await this.groups.cleanIds(org, t?.groupIds ?? []),
                })),
              )
            : (args.tasks as any[]),
          whatsapp: args.whatsapp === true,
          via: 'mcp',
        });
      case 'change_task_due':
        return this.delegations.changeDue(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { dueAt: this.str(args, 'dueAt'), note: this.str(args, 'note') },
        );
      case 'get_follow_up':
        return this.delegations.followUp(
          org,
          actor.userId,
          actor.role,
          new Date(),
          await this.groups.scope(org, this.str(args, 'groupId')),
        );
      case 'list_delegations':
        return this.delegations.list(org, actor.userId, actor.role, {
          doerUserId: this.str(args, 'doerUserId'),
          givenByUserId: this.str(args, 'givenByUserId'),
          status: this.str(args, 'status'),
          timing: this.str(args, 'timing'),
          colour: this.str(args, 'colour'),
          dateField: this.str(args, 'dateField'),
          from: this.str(args, 'from'),
          to: this.str(args, 'to'),
          q: this.str(args, 'q'),
          needs: this.str(args, 'needs'),
          limit: this.num(args, 'limit'),
          scope: await this.groups.scope(org, this.str(args, 'groupId')),
        });
      case 'check_delegation':
        return this.delegationFlow.check(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { ok: args.ok === true, note: this.str(args, 'note') },
        );
      case 'decide_delegation_time':
        return this.delegationFlow.decideTime(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { ok: args.ok === true, note: this.str(args, 'note') },
        );
      case 'remind_overdue':
        // Preview unless send=true — the owner sees who gets what first.
        return this.delegations.remindOverdue(org, actor.userId, actor.role, {
          userIds: Array.isArray(args.userIds)
            ? args.userIds.map(String)
            : undefined,
          send: args.send === true,
        });
      case 'update_delegation': {
        if (args.dueAt !== undefined)
          throw new BadRequestException(
            'The date is changed with change_task_due (each move is counted)',
          );
        const has = (k: string) =>
          Object.prototype.hasOwnProperty.call(args, k);
        return this.delegations.update(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            ...(has('title') ? { title: this.str(args, 'title') ?? '' } : {}),
            ...(has('description')
              ? { description: this.str(args, 'description') ?? null }
              : {}),
            ...(has('assigneeUserId')
              ? { assigneeUserId: this.str(args, 'assigneeUserId') }
              : {}),
            ...(has('proofType')
              ? { proofType: this.str(args, 'proofType') }
              : {}),
            ...(has('priority')
              ? { priority: this.str(args, 'priority') }
              : {}),
            ...(has('formId')
              ? { formId: (this.str(args, 'formId') ?? null) as string | null }
              : {}),
            ...(has('formPrefill')
              ? {
                  formPrefill:
                    args.formPrefill && typeof args.formPrefill === 'object'
                      ? (args.formPrefill as Record<string, unknown>)
                      : null,
                }
              : {}),
            ...(has('groupIds')
              ? { groupIds: await this.groups.cleanIds(org, args.groupIds) }
              : {}),
            whatsapp: args.whatsapp === true,
          },
        );
      }
      case 'cancel_delegation':
        requireConfirm(args, 'cancel_delegation');
        return this.delegations.cancel(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { reason: this.str(args, 'reason') },
        );
      case 'list_checklists':
        return this.checklists.list(
          org,
          new Date(),
          await this.groups.scope(org, this.str(args, 'groupId')),
        );
      case 'save_checklist': {
        const { id, ...body } = args as Record<string, any>;
        return id
          ? this.checklists.update(
              org,
              actor.userId,
              actor.role,
              String(id),
              body,
              'mcp',
            )
          : this.checklists.create(org, actor.userId, actor.role, body, 'mcp');
      }
      case 'get_checklist':
        return this.checklists.detail(
          org,
          this.req(args, 'id'),
          this.num(args, 'days') ?? 90,
        );
      case 'checklist_action': {
        const action = this.req(args, 'action');
        const date = this.str(args, 'date') ?? null;
        if (action === 'delete' && args.confirm !== true)
          throw new BadRequestException('Send confirm=true');
        const ids = Array.isArray(args.ids) ? (args.ids as string[]) : [];
        if (ids.length)
          return this.checklists.bulk(
            org,
            actor.userId,
            actor.role,
            {
              ids,
              action: action as any,
              date,
              toUserId: this.str(args, 'toUserId'),
              groupIds: Array.isArray(args.groupIds)
                ? (args.groupIds as string[])
                : undefined,
            },
            'mcp',
          );
        const id = this.req(args, 'id');
        const a = [org, actor.userId, actor.role, id] as const;
        switch (action) {
          case 'pause':
            return this.checklists.pause(...a, date, 'mcp');
          case 'resume':
            return this.checklists.resume(...a, 'mcp');
          case 'stop':
            return this.checklists.stop(...a, date, 'mcp');
          case 'skip':
            return this.checklists.skipDay(...a, date, 'mcp');
          case 'handover':
            return this.checklists.handover(
              ...a,
              this.req(args, 'toUserId'),
              date,
              'mcp',
            );
          case 'duplicate':
            return this.checklists.duplicate(...a, 'mcp');
          case 'groups':
            return this.checklists.update(
              ...a,
              {
                groupIds: Array.isArray(args.groupIds)
                  ? (args.groupIds as string[])
                  : [],
              },
              'mcp',
            );
          case 'delete':
            return this.checklists.remove(...a, 'mcp');
          default:
            throw new BadRequestException('Unknown action');
        }
      }
      case 'delete_checklist':
        if (args.confirm !== true)
          throw new BadRequestException('Send confirm=true');
        return this.checklists.remove(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'id'),
          'mcp',
        );
      case 'decide_not_required':
        return this.engine.decideNotRequired(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          { approve: args.approve === true, note: this.str(args, 'note') },
        );
      case 'get_my_work': {
        const who = await this.personInScope(org, actor, args);
        return this.work.myWork(org, who.userId, who.role, actor.userId);
      }
      case 'list_help_slips': {
        const who = await this.personInScope(org, actor, args);
        return this.helpSlips.mine(org, who.userId);
      }
      case 'set_task_engine_language': {
        const raw = this.str(args, 'language');
        const language = raw === 'default' ? null : raw;
        const userId = this.str(args, 'userId');
        if (!userId) {
          if (!isTaskManager(actor.role))
            throw new BadRequestException(
              'Only the owner, an admin or a manager can set the org default',
            );
          if (!isAppLanguage(language))
            throw new BadRequestException(
              `The org default needs one of: ${APP_LANGUAGE_LIST}`,
            );
          await this.settings.update(org, {
            language: language as TaskEngineSettings['language'],
          });
          this.language.forgetOrg(org);
          return { ok: true, orgDefault: language };
        }
        if (userId !== actor.userId && !isTaskManager(actor.role))
          throw new BadRequestException(
            "Only the owner, an admin or a manager can set someone else's language",
          );
        return this.language.setForUser(org, userId, language);
      }
      case 'get_scoreboard': {
        if (args.team === true)
          return this.scoreboard.team(
            org,
            actor.userId,
            actor.role,
            this.str(args, 'week'),
            new Date(),
            await this.groups.scope(org, this.str(args, 'groupId')),
          );
        const who = this.str(args, 'userId') ?? actor.userId;
        if (who !== actor.userId) {
          const s = await this.settings.get(org);
          if (
            actor.role === 'agent' &&
            !s.roles.pcUserIds.includes(actor.userId)
          )
            throw new BadRequestException(
              "Only the owner, a manager or a PC can see someone else's score",
            );
        }
        return this.scoreboard.me(org, who, this.str(args, 'week'));
      }
      case 'sign_commitment':
        return this.scoreboard.sign(org, actor.userId, actor.role, {
          userId: this.str(args, 'userId'),
          notDonePct:
            typeof args.notDonePct === 'number' ? args.notDonePct : null,
          latePct: typeof args.latePct === 'number' ? args.latePct : null,
          reason: this.str(args, 'reason'),
        });
      case 'raise_help_slip':
        return this.helpSlips.raise(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            problem: this.str(args, 'problem'),
            solutions: Array.isArray(args.solutions)
              ? (args.solutions as string[])
              : [],
            category: this.str(args, 'category') ?? null,
            routeToUserId: this.str(args, 'routeToUserId') ?? null,
            noIdea: args.noIdea === true,
          },
        );
      case 'list_questions': {
        const scope = this.str(args, 'scope');
        const status = this.str(args, 'status');
        return this.questions.list(
          { orgId: org, userId: actor.userId, role: actor.role },
          {
            scope: scope === 'mine' || scope === 'all' ? scope : 'forMe',
            status:
              status === 'open' || status === 'answered' || status === 'closed'
                ? status
                : undefined,
            taskId: this.str(args, 'taskId') ?? undefined,
          },
        );
      }
      case 'get_question':
        return this.questions.get(
          { orgId: org, userId: actor.userId, role: actor.role },
          this.req(args, 'threadId'),
        );
      case 'answer_question':
        return this.questions.reply(
          { orgId: org, userId: actor.userId, role: actor.role },
          this.req(args, 'threadId'),
          { body: this.req(args, 'body') },
        );
      case 'close_question':
        return this.questions.close(
          { orgId: org, userId: actor.userId, role: actor.role },
          this.req(args, 'threadId'),
        );
      case 'answer_help_slip':
        return this.helpSlips.answer(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'slipId'),
          {
            chosen: typeof args.chosen === 'number' ? args.chosen : 0,
            note: this.str(args, 'note'),
          },
        );
      case 'hold_factory_task':
        return this.engine.holdTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            reasonId: this.req(args, 'reasonId'),
            note: this.str(args, 'note') ?? undefined,
            until: this.str(args, 'until') ?? null,
          },
        );
      case 'release_held_task':
        return this.engine.releaseHeldTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            note: this.str(args, 'note') ?? undefined,
          },
        );
      case 'list_held_tasks':
        return this.engine.listHolds(org, actor.userId, actor.role);
      case 'block_factory_task':
        if ((await this.settings.get(org)).helpSlip.requireSolutions > 0)
          throw new BadRequestException(
            'Rules setup requires solutions — use raise_help_slip',
          );
        return this.engine.blockTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            reason: this.str(args, 'reason'),
            need: this.str(args, 'need'),
            etaDays: this.num(args, 'etaDays') ?? null,
          },
        );
      case 'resolve_help_slip':
        return this.engine.resolveHelpSlip(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'helpSlipId'),
          {
            note: this.str(args, 'note'),
          },
        );
      case 'update_chain': {
        const templateId = await this.templateId(org, args);
        const body: Record<string, unknown> = {};
        for (const k of [
          'name',
          'startFormId',
          'subjectLabel',
          'altKeyFields',
          'referencePattern',
          'infoFields',
          'groupIds',
          'primaryGroupId',
          'childChains',
          'boardColumns',
          'startFromFormIds',
          'active',
        ]) {
          if (args[k] !== undefined) body[k] = args[k];
        }
        // A client with an old tool list sends the id list as text ('["id"]' or 'id1,id2').
        if (typeof body.startFromFormIds === 'string') {
          const text = body.startFromFormIds.trim();
          let list: unknown = null;
          try {
            list = JSON.parse(text);
          } catch {
            list = text ? text.split(',').map((v) => v.trim()) : [];
          }
          body.startFromFormIds = Array.isArray(list) ? list : [String(list)];
        }
        if (args.itemNumberField !== undefined)
          body.subjectKeyField = args.itemNumberField;
        if (!Object.keys(body).length)
          throw new BadRequestException('Send something to change');
        const t = await this.templates.updateTemplate(
          org,
          templateId,
          body,
          mcpActor(actor),
        );
        return {
          templateId: t.id,
          name: t.name,
          active: t.active,
          startFormId: t.startFormId,
          subjectLabel: t.subjectLabel,
          itemNumberField: t.subjectKeyField,
          infoFields: t.infoFields,
          groupIds: t.groupIds,
          startFromFormIds: t.startFromFormIds ?? [],
        };
      }
      case 'list_action_buttons': {
        const who = { userId: actor.userId, role: actor.role };
        if (args.mine === true)
          return {
            buttons: await this.actionButtons.mine(org, who, {
              place: (this.str(args, 'place') as any) ?? 'tasks',
              chainId: this.str(args, 'chainId'),
              recordId: this.str(args, 'recordId'),
              taskId: this.str(args, 'taskId'),
              leadId: this.str(args, 'leadId'),
              conversationId: this.str(args, 'conversationId'),
            }),
          };
        return {
          buttons: await this.actionButtons.list(org, who, {
            place: this.str(args, 'place'),
            chainId: this.str(args, 'chainId'),
            deleted: args.deleted === true,
          }),
        };
      }
      case 'preview_action_button':
        return this.actionButtons.preview(org, { userId: actor.userId, role: actor.role }, args as any);
      case 'save_action_button':
        return this.actionButtons.save(org, { userId: actor.userId, role: actor.role }, args as any);
      case 'delete_action_button': {
        requireConfirm(args, 'delete this button');
        const id = this.str(args, 'id');
        if (!id) throw new BadRequestException('Send id');
        return this.actionButtons.remove(org, { userId: actor.userId, role: actor.role }, id);
      }
      case 'reorder_action_buttons':
        return this.actionButtons.reorder(
          org,
          { userId: actor.userId, role: actor.role },
          Array.isArray(args.ids) ? (args.ids as string[]) : [],
        );
      case 'press_action_button': {
        requireConfirm(args, 'press this button');
        const id = this.str(args, 'id');
        if (!id) throw new BadRequestException('Send id');
        return this.actionButtons.run(
          org,
          { userId: actor.userId, role: actor.role },
          id,
          {
            recordId: this.str(args, 'recordId'),
            taskId: this.str(args, 'taskId'),
            leadId: this.str(args, 'leadId'),
            conversationId: this.str(args, 'conversationId'),
          },
          { assigneeId: this.str(args, 'assigneeId') },
        );
      }
      case 'list_entry_points': {
        if (args.setup !== true)
          return {
            buttons: await this.entryPoints.forUser(
              org,
              actor.userId,
              actor.role,
            ),
          };
        await this.settings.assertCan(org, actor.userId, actor.role, 'chains');
        const only = this.str(args, 'templateId');
        const chains = (await this.templates.listTemplates(org)).filter(
          (t) => !only || t.id === only,
        );
        return {
          chains: await Promise.all(
            chains.map(async (t) => ({
              templateId: t.id,
              name: t.name,
              active: t.active,
              entryPoints: await this.entryPoints.describe(org, t),
            })),
          ),
        };
      }
      case 'set_entry_points': {
        const templateId = await this.templateId(org, args);
        // Merged into the saved buttons by formId; listRemove / listReplace for the rest.
        const current = await this.templates.getTemplate(org, templateId);
        const entryPoints = mergeListArg(
          args,
          'entryPoints',
          ((current as { entryPoints?: unknown }).entryPoints ?? []) as Record<
            string,
            unknown
          >[],
          fieldKey('formId'),
        );
        if (entryPoints === undefined)
          throw new BadRequestException(
            'Send entryPoints (merged by formId), listRemove {"entryPoints": [formIds]} or listReplace ["entryPoints"]',
          );
        const t = await this.templates.updateTemplate(
          org,
          templateId,
          { entryPoints },
          mcpActor(actor),
        );
        let described = await this.entryPoints.describe(org, t);
        const added: { formId: string; formName: string }[] = [];
        if (args.addToAudience === true) {
          for (const d of described) {
            if (!d.needsAudience || !d.canAddToAudience) continue;
            await this.opsForms.updateForm(org, actor.userId, d.formId, {
              audience: d.canAddToAudience,
            });
            added.push({ formId: d.formId, formName: d.formName ?? '' });
          }
          if (added.length) described = await this.entryPoints.describe(org, t);
        }
        return {
          templateId: t.id,
          name: t.name,
          active: t.active,
          entryPoints: described,
          addedToFormAudience: added,
          needsAudience: described
            .filter((d) => d.needsAudience)
            .map((d) => ({
              formId: d.formId,
              formName: d.formName,
              missing: d.needsAudience,
              canAddToAudience: !!d.canAddToAudience,
            })),
        };
      }
      case 'reorder_process_steps': {
        const templateId = await this.templateId(org, args);
        const template = await this.templates.getTemplate(org, templateId);
        const keys = Array.isArray(args.stepKeys)
          ? (args.stepKeys as string[])
          : [];
        const ids = keys.map(
          (k) => template.steps.find((st) => st.key === k)?.id,
        );
        if (ids.some((id) => !id) || ids.length !== template.steps.length) {
          throw new BadRequestException(
            `Send all step keys in the new order: ${template.steps.map((st) => st.key).join(', ')}`,
          );
        }
        const t = await this.templates.reorderSteps(
          org,
          templateId,
          ids as string[],
          mcpActor(actor),
        );
        return { order: t.steps.map((st) => st.key) };
      }
      case 'delete_process_step': {
        const templateId = await this.templateId(org, args);
        const template = await this.templates.getTemplate(org, templateId);
        const step = template.steps.find(
          (st) => st.key === this.req(args, 'stepKey'),
        );
        if (!step)
          throw new NotFoundException(
            `Step not found. Steps: ${template.steps.map((st) => st.key).join(', ')}`,
          );
        const moveKey = this.str(args, 'moveTasksToStepKey');
        const moveTo = moveKey
          ? template.steps.find((st) => st.key === moveKey)
          : undefined;
        if (moveKey && !moveTo)
          throw new NotFoundException(
            `Step "${moveKey}" not found. Steps: ${template.steps.map((st) => st.key).join(', ')}`,
          );
        if (args.dryRun === true || args.confirm !== true) {
          return {
            dryRun: true,
            saved: false,
            impact: await this.templates.deleteStepPreview(
              org,
              templateId,
              step.id,
              moveTo?.id,
            ),
            hint: 'Show the owner this impact, then call again with confirm=true (and moveTasksToStepKey when there are open tasks).',
          };
        }
        const t = await this.templates.deleteStep(org, templateId, step.id, {
          moveTasksToStepId: moveTo?.id,
          actor: mcpActor(actor),
        });
        return { ok: true, remaining: t.steps.map((st) => st.key) };
      }
      case 'move_orphan_tasks': {
        const templateId = await this.templateId(org, args);
        const template = await this.templates.getTemplate(org, templateId);
        const toKey = this.req(args, 'toStepKey');
        const to = template.steps.find((st) => st.key === toKey);
        if (!to)
          throw new NotFoundException(
            `Step "${toKey}" not found. Steps: ${template.steps.map((st) => st.key).join(', ')}`,
          );
        return this.templates.moveDeletedStepTasks(
          org,
          templateId,
          this.req(args, 'fromStepKey'),
          to.id,
          mcpActor(actor),
        );
      }
      case 'get_task_engine_language':
        return this.language.describe(org, actor.userId);
      case 'get_task_engine_status':
        return this.work.status(org);
      case 'search_task_engine':
        return this.fmsSearch.search(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'q').slice(0, 100),
          (await this.language.describe(org, actor.userId)).language,
        );
      case 'get_task_overview':
        return this.overviews.overview(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
        );
      case 'submit_task_form': {
        const payload = args.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload))
          throw new BadRequestException('payload must be an object of answers');
        const csid = this.str(args, 'clientSubmissionId');
        return this.work.submitTaskForm(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            formId: this.req(args, 'formId'),
            payload: payload as Record<string, unknown>,
            clientSubmissionId:
              csid && /^[A-Za-z0-9_-]{8,64}$/.test(csid) ? csid : undefined,
            onBehalfOf: this.str(args, 'onBehalfOf'),
          },
        );
      }
      case 'set_task_urgent':
        return this.engine.setUrgent(org, actor.userId, actor.role, {
          taskIds: args.taskIds,
          urgent: args.urgent === true,
        });
      case 'get_my_task_access':
        return this.settings.accessOf(org, actor.userId, actor.role);
      case 'mark_delegation_done':
        return this.delegationFlow.done(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            remark: this.str(args, 'remark'),
            next:
              args.next && typeof args.next === 'object' ? args.next : null,
            proof:
              args.proof && typeof args.proof === 'object'
                ? args.proof
                : undefined,
          },
        );
      case 'ask_delegation_time':
        return this.delegationFlow.askTime(
          org,
          actor.userId,
          this.req(args, 'taskId'),
          { dueAt: this.req(args, 'dueAt'), reason: this.str(args, 'reason') },
        );
      case 'add_delegation_progress':
        return this.delegationFlow.progress(
          org,
          actor.userId,
          this.req(args, 'taskId'),
          { note: this.req(args, 'note') },
        );
      case 'get_question_options':
        return this.questions.options(
          { orgId: org, userId: actor.userId, role: actor.role },
          this.str(args, 'taskId') ?? null,
          'web',
        );
      case 'ask_question':
        return this.questions.ask(
          { orgId: org, userId: actor.userId, role: actor.role },
          {
            taskId: this.str(args, 'taskId') ?? null,
            body: this.req(args, 'body'),
            pickUserId: this.str(args, 'pickUserId') ?? null,
            // Same as the web route: WhatsApp asking is set only by the WhatsApp handler.
            channel: 'web',
          },
        );
      case 'get_factory_task':
        return this.work.taskDetail(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
        );
      case 'set_task_kitting':
        return this.work.setKitting(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          Array.isArray(args.done) ? (args.done as string[]) : [],
        );
      case 'bulk_reassign_factory_tasks':
        requireConfirm(args, 'bulk_reassign_factory_tasks');
        return this.engine.bulkReassignTasks(org, actor.userId, actor.role, {
          taskIds: args.taskIds,
          toUserId: this.str(args, 'toUserId'),
          note: this.str(args, 'note'),
        });
      case 'reassign_factory_task':
        return this.engine.reassignTask(
          org,
          actor.userId,
          actor.role,
          this.req(args, 'taskId'),
          {
            toUserId: this.str(args, 'toUserId'),
            note: this.str(args, 'note'),
          },
        );
      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }

  // -------------------------------------------------------------------------
  // Tools with more than one call
  // -------------------------------------------------------------------------

  /** The whole chain with people and forms named, settings, team numbers and warnings. */
  private async setup(org: string) {
    const [templates, settings, numbers, members, groups, health] =
      await Promise.all([
        this.templates.listTemplates(org),
        this.settings.get(org),
        this.board.notifierOptions(org),
        this.db
          .select({
            id: users.id,
            name: users.name,
            role: organizationMemberships.role,
            profile: users.profile,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, org),
              isNull(users.deletedAt),
            ),
          ),
        this.groups.list(org),
        this.health.summary(org),
      ]);
    const formIds = [
      ...new Set(
        templates.flatMap((t) => [
          t.startFormId,
          ...(t.startFromFormIds ?? []),
          ...t.steps.flatMap((s) => s.formIds),
        ]),
      ),
    ].filter((x): x is string => Boolean(x));
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, name: opsForms.name })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const formName = new Map(forms.map((f) => [f.id, f.name]));
    const person = new Map(members.map((m) => [m.id, m.name]));
    const warnings: string[] = [];
    // One start form in two ON chains starts an item in both — allowed, but say so.
    const startedBy = new Map<string, string[]>();
    for (const t of templates) {
      if (!t.active || !t.startFormId) continue;
      startedBy.set(t.startFormId, [
        ...(startedBy.get(t.startFormId) ?? []),
        t.name,
      ]);
    }
    for (const [formId, names] of startedBy) {
      if (names.length > 1)
        warnings.push(
          `Form "${formName.get(formId) ?? formId}" starts ${names.length} chains at once: ${names.join(', ')}`,
        );
    }
    for (const t of templates) {
      if (!t.startFormId) warnings.push(`${t.name}: no start form`);
      for (const f of t.unlinkedForms)
        warnings.push(
          `${t.name} · ${f.stepName}: form "${f.formName}" has no lookup into the start form and no "${t.subjectKeyField ?? 'item number'}" question — its entries will not move the chain`,
        );
    }
    const chains = templates.map((t) => ({
      templateId: t.id,
      name: t.name,
      active: t.active,
      startForm: t.startFormId
        ? { id: t.startFormId, name: formName.get(t.startFormId) ?? '?' }
        : null,
      startOnlyFrom: (t.startFromFormIds ?? []).map((id) => ({
        id,
        name: formName.get(id) ?? '?',
      })),
      itemNumberField: t.subjectKeyField,
      subjectLabel: t.subjectLabel,
      groupIds: t.groupIds,
      infoFields: t.infoFields,
      entryPoints: t.entryPoints,
      steps: t.steps.map((s) => {
        if (s.active && !s.formIds.length)
          warnings.push(`${t.name} · ${s.name}: no form linked`);
        if (s.active && !s.assigneeUserIds.length)
          warnings.push(`${t.name} · ${s.name}: nobody assigned`);
        return {
          key: s.key,
          name: s.name,
          active: s.active,
          forms: s.formIds.map((id) => ({ id, name: formName.get(id) ?? '?' })),
          people: s.assigneeUserIds.map((id) => ({
            id,
            name: person.get(id) ?? '?',
          })),
          sharing: s.assigneeMode,
          slaDays:
            s.slaHours == null ? null : Math.round((s.slaHours / 24) * 10) / 10,
          slaFrom: s.slaFrom,
          slaAnchorStepKeys: s.slaAnchorStepKeys,
          proof: s.proof,
          notRequired: s.skipMode,
          kittingItems: s.kittingItems,
          nextRules: s.nextRules,
          decision: readDecision(s),
          planning: readPlanning(s),
          dailyLimit: s.dailyLimit,
          claimHours: s.claimHours,
          instructions: s.instructions,
          doerRules: s.doerRules.map((r) => ({
            person: person.get(r.userId) ?? r.userId,
            userId: r.userId,
            when: r.when,
          })),
          doerRulesMode: s.doerRulesMode,
          unmatchedTo: s.unmatchedTo,
        };
      }),
    }));
    for (const h of health) {
      if (h.blockers || h.warnings)
        warnings.push(
          `${h.name}: Chain Health has ${h.blockers} blockers, ${h.warnings} warnings — call get_chain_health`,
        );
    }
    if (!templates.length)
      warnings.push('No chain yet — make one with create_chain');
    const ladderGaps = settings.escalationLadder.filter(
      (r) => r.notify.includes('users') && !(r.userIds ?? []).length,
    );
    if (ladderGaps.length)
      warnings.push(
        `Late ladder: ${ladderGaps.map((r) => `${r.afterHours}h`).join(', ')} has nobody`,
      );
    return {
      chains,
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        path: g.path,
        parentId: g.parentId,
      })),
      settings,
      team: members.map((m) => {
        const raw = (m.profile as Record<string, unknown>)?.whatsappNumber;
        const phone =
          typeof raw === 'string' || typeof raw === 'number'
            ? String(raw).trim()
            : '';
        return {
          id: m.id,
          name: m.name,
          role: m.role,
          whatsapp: phone || 'Number not available',
        };
      }),
      whatsappNumbers: numbers,
      warnings,
    };
  }

  private async listFactoryTasks(
    actor: McpActor,
    args: Record<string, unknown>,
  ) {
    const filter = this.str(args, 'filter') ?? 'open';
    const scope = await this.groups.scope(
      actor.organizationId,
      this.str(args, 'groupId'),
    );
    const limit = Math.min(200, Math.max(1, this.num(args, 'limit') ?? 50));
    const stepKey = this.str(args, 'stepKey');
    const assignedToId = this.str(args, 'assignedToId');
    // listTasks returns one segment at a time: open (not yet due) and pending (late).
    const segments = filter === 'late' ? ['pending'] : ['open', 'pending'];
    const rows: Array<Record<string, any>> = [];
    for (const segment of segments) {
      const part = (await this.tasks.listTasks(actor.organizationId, {
        userId: actor.userId,
        role: actor.role,
        area: 'operations',
        segment,
        assignedToId,
      })) as Array<Record<string, any>>;
      for (const r of part) if (!rows.some((x) => x.id === r.id)) rows.push(r);
    }
    const pick = rows.filter((r) => {
      if (filter === 'help_slips') return r.taskType === 'help_slip';
      if (r.taskType !== 'fms') return false;
      if (filter === 'blocked' && r.status !== 'blocked') return false;
      if (filter === 'decisions' && !r.isDecision) return false;
      if (stepKey && r.stepKey !== stepKey) return false;
      return true;
    });
    if (scope && pick.length) {
      // Group filter (G3): the task's chain / checklist / own groups.
      const inside = new Set(
        (
          await this.db
            .select({ id: taskRows.id })
            .from(taskRows)
            .where(
              and(
                inArray(
                  taskRows.id,
                  pick.map((r) => String(r.id)),
                ),
                taskInScope(scope),
              ),
            )
        ).map((r) => r.id),
      );
      for (let i = pick.length - 1; i >= 0; i -= 1)
        if (!inside.has(String(pick[i].id))) pick.splice(i, 1);
    }
    pick.sort((a, b) => (b.delayHours ?? -1) - (a.delayHours ?? -1));
    return {
      filter,
      total: pick.length,
      items: pick.slice(0, limit).map((r) => ({
        taskId: r.id,
        title: r.title,
        kind:
          r.taskType === 'help_slip'
            ? 'help_slip'
            : r.isDecision
              ? 'decision'
              : 'factory_step',
        blockNumber: r.blockNumber ?? null,
        stepKey: r.stepKey ?? null,
        status: r.status,
        dueAt: r.dueAt,
        delayHours: r.delayHours,
        holder:
          r.assigneeName ??
          (r.sharedCount > 1 ? `${r.sharedCount} log (sabko dikhe)` : null),
        instanceId: r.processInstanceId ?? null,
        description: r.taskType === 'help_slip' ? r.description : undefined,
      })),
    };
  }

  private async goLive(
    actor: McpActor,
    args: Record<string, unknown>,
    apply: boolean,
  ) {
    const templateId = await this.templateId(actor.organizationId, args);
    const stale = this.num(args, 'staleDays');
    const exclude = Array.isArray(args.excludeBlockIds)
      ? args.excludeBlockIds.filter((x): x is string => typeof x === 'string')
      : [];
    const result = await this.engine.goLive(actor.organizationId, templateId, {
      apply,
      staleDays: stale == null ? null : Math.round(stale),
      excludeBlockIds: exclude,
      actorId: actor.userId,
    });
    return {
      applied: result.applied,
      created: result.created,
      summary: result.summary,
      rows: result.rows.map((r) => ({
        blockSubmissionId: r.blockSubmissionId,
        blockNumber: r.blockNumber,
        quality: r.quality,
        status: r.status,
        lastStep: r.lastStepName,
        lastEntryAt: r.lastActivityAt,
        nextStep: r.nextStepName,
        nextPeople: r.nextPeople,
        nextDueAt: r.nextDueAt,
        excluded: r.excluded,
      })),
    };
  }

  /** An item's UUID from instanceId or its exact (else first matching) number. */
  private async itemId(org: string, args: Record<string, unknown>): Promise<string> {
    const id = this.str(args, 'instanceId');
    if (id) return id;
    const q = this.str(args, 'blockNumber');
    if (!q) throw new BadRequestException('Give instanceId or blockNumber');
    const hits = await this.board.searchBlocks(org, q);
    const exact = hits.find((h) => (h.blockNumber ?? '').toLowerCase() === q.toLowerCase());
    const found = (exact ?? hits[0])?.instanceId;
    if (!found) throw new NotFoundException(`"${q}" not found`);
    return found;
  }

  private async updateStep(actor: McpActor, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const templateId = await this.templateId(org, args);
    const template = await this.templates.getTemplate(org, templateId);
    const key = this.req(args, 'stepKey');
    const step = template.steps.find((s) => s.key === key);
    if (!step) {
      throw new NotFoundException(
        `"${key}" step not found. Steps: ${template.steps.map((s) => s.key).join(', ')}`,
      );
    }
    const input: StepInput = {};
    const copy = <K extends keyof StepInput>(k: K) => {
      if (args[k as string] !== undefined)
        input[k] = args[k as string] as StepInput[K];
    };
    (
      [
        'name',
        'formIds',
        'assigneeMode',
        'slaFrom',
        'slaAnchorStepKeys',
        'proof',
        'skipMode',
        'nextRules',
        'active',
        'decision',
        'planning',
        'dailyLimit',
        'claimHours',
        'instructions',
        'gate',
        'verify',
        'pickUp',
      ] as const
    ).forEach(copy);
    // Taiyari list merges into the step's saved items by text; listRemove / listReplace.
    const kittingItems = mergeListArg(
      args,
      'kittingItems',
      ((step as { kittingItems?: unknown }).kittingItems ?? []) as string[],
      textKey,
    );
    if (kittingItems !== undefined) input.kittingItems = kittingItems;
    const newKey = this.str(args, 'newKey');
    if (newKey) input.key = newKey;
    if (Array.isArray(args.assigneeUserIds)) {
      input.assigneeUserIds = args.assigneeUserIds as string[];
    } else if (
      Array.isArray(args.addAssigneeUserIds) ||
      Array.isArray(args.removeAssigneeUserIds)
    ) {
      const add = (args.addAssigneeUserIds as string[] | undefined) ?? [];
      const remove = new Set(
        (args.removeAssigneeUserIds as string[] | undefined) ?? [],
      );
      input.assigneeUserIds = [
        ...new Set([...step.assigneeUserIds, ...add]),
      ].filter((id) => !remove.has(id));
    }
    if (args.doerRules !== undefined || args.unmatchedTo !== undefined) {
      const resolved = await this.resolveDoerArgs(
        org,
        templateId,
        input.assigneeUserIds ?? step.assigneeUserIds,
        args,
      );
      Object.assign(input, resolved);
    }
    if (args.doerRulesMode !== undefined)
      input.doerRulesMode = args.doerRulesMode as StepInput['doerRulesMode'];
    if (args.noDeadline === true) input.slaHours = null;
    else if (this.num(args, 'slaDays') != null)
      input.slaHours = Math.round(this.num(args, 'slaDays')! * 24);
    if (!Object.keys(input).length)
      throw new BadRequestException(
        'Send something to change (e.g. slaDays, addAssigneeUserIds)',
      );
    const consent =
      args.confirm === true ||
      (typeof args.apply === 'object' && args.apply !== null);
    if (args.dryRun === true || !consent) {
      const impact = await this.templates.stepImpact(
        org,
        templateId,
        step.id,
        input,
      );
      if (args.dryRun === true || impact.effects.length > 0)
        return {
          dryRun: true,
          saved: false,
          impact,
          hint: impact.effects.length
            ? 'This change hits open tasks. Ask the owner for each effect, then call again with confirm=true and apply: { kind: choice } (the default choice is used when left out).'
            : 'No open task is affected. Call again without dryRun to save.',
        };
    }
    const saved = await this.templates.updateStep(
      org,
      templateId,
      step.id,
      input,
      { apply: (args.apply as ImpactApply) ?? {}, actor: mcpActor(actor) },
    );
    const after = saved.steps.find((s) => s.id === step.id);
    return { ok: true, step: after };
  }

  private async stepByKey(org: string, args: Record<string, unknown>) {
    const templateId = await this.templateId(org, args);
    const template = await this.templates.getTemplate(org, templateId);
    const key = this.req(args, 'stepKey');
    const step = template.steps.find((s) => s.key === key);
    if (!step)
      throw new NotFoundException(
        `"${key}" step not found. Steps: ${template.steps.map((s) => s.key).join(', ')}`,
      );
    return { templateId, step };
  }

  private async orgPeople(org: string) {
    return this.db
      .select({ id: users.id, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, org),
          isNull(users.deletedAt),
        ),
      );
  }

  /** Person by user UUID or name (case-insensitive, whole name first, then part). */
  private pickPerson(
    people: { id: string; name: string }[],
    ref: string,
    within?: string[],
  ): string {
    const pool = within ? people.filter((p) => within.includes(p.id)) : people;
    const r = ref.trim().toLowerCase();
    const hit =
      pool.find((p) => p.id === ref.trim()) ??
      pool.find((p) => p.name.trim().toLowerCase() === r) ??
      (() => {
        const part = pool.filter((p) => p.name.toLowerCase().includes(r));
        return part.length === 1 ? part[0] : undefined;
      })();
    if (!hit)
      throw new BadRequestException(
        `"${ref}" is not ${within ? "one of this step's people" : 'a team member'}. Choose from: ${pool.map((p) => p.name).join(', ')}`,
      );
    return hit.id;
  }

  /** MCP doerRules / unmatchedTo (names, labels) → stored ids and field keys. */
  private async resolveDoerArgs(
    org: string,
    templateId: string,
    stepPeople: string[],
    args: Record<string, unknown>,
  ): Promise<Partial<StepInput>> {
    const out: Partial<StepInput> = {};
    const people = await this.orgPeople(org);
    if (args.unmatchedTo !== undefined) {
      const to = textOf(args.unmatchedTo).trim();
      out.unmatchedTo =
        !to || to === 'everyone' || to === 'managers'
          ? to || 'everyone'
          : this.pickPerson(people, to);
    }
    if (args.doerRules === undefined) return out;
    if (!Array.isArray(args.doerRules))
      throw new BadRequestException('doerRules must be a list');
    const { fields } = await this.doerRules.fields(org, templateId);
    const fieldKey = (ref: string) => {
      const r = ref.trim().toLowerCase();
      const f =
        fields.find((x) => x.key.toLowerCase() === r) ??
        fields.find((x) => x.label.trim().toLowerCase() === r);
      if (!f)
        throw new BadRequestException(
          `Field "${ref}" is not on the chain's start form. Fields: ${fields.map((x) => `${x.label} (${x.key})`).join(', ') || 'none'}`,
        );
      return f;
    };
    out.doerRules = (args.doerRules as Record<string, any>[]).map((r) => ({
      userId: this.pickPerson(
        people,
        String(r?.person ?? r?.userId ?? ''),
        stepPeople,
      ),
      when: (Array.isArray(r?.when) ? r.when : []).map(
        (c: Record<string, any>) => {
          const f = fieldKey(String(c?.field ?? ''));
          const values = (Array.isArray(c?.values) ? c.values : [c?.values])
            .filter((v: unknown) => v != null && v !== '')
            .map(String);
          // Use the option's own spelling when it exists; new values are kept as typed.
          const spelled = values.map(
            (v: string) =>
              f.options.find((o) => o.toLowerCase() === v.toLowerCase()) ?? v,
          );
          return { field: f.key, op: c?.op ?? 'in', values: spelled };
        },
      ),
    }));
    return out;
  }

  private async stepDoerRules(actor: McpActor, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const { templateId, step } = await this.stepByKey(org, args);
    const people = await this.orgPeople(org);
    const name = new Map(people.map((p) => [p.id, p.name]));
    const { fields } = await this.doerRules.fields(org, templateId);
    return {
      stepKey: step.key,
      people: step.assigneeUserIds.map((id) => ({
        id,
        name: name.get(id) ?? '?',
      })),
      doerRules: step.doerRules.map((r) => ({
        person: name.get(r.userId) ?? r.userId,
        when: r.when,
      })),
      doerRulesMode: step.doerRulesMode,
      unmatchedTo: name.get(step.unmatchedTo) ?? step.unmatchedTo,
      fields,
    };
  }

  private async previewDoerRules(
    actor: McpActor,
    args: Record<string, unknown>,
  ) {
    const org = actor.organizationId;
    const { templateId, step } = await this.stepByKey(org, args);
    const draft =
      args.doerRules !== undefined
        ? await this.resolveDoerArgs(org, templateId, step.assigneeUserIds, {
            doerRules: args.doerRules,
          })
        : {};
    return this.doerRules.preview(org, step.id, draft);
  }

  private async addStep(actor: McpActor, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const templateId = await this.templateId(org, args);
    const name = this.req(args, 'name');
    const key =
      this.str(args, 'key') ??
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/^(\d)/, 's_$1')
        .slice(0, 60);
    const days = this.num(args, 'slaDays');
    const saved = await this.templates.createStep(
      org,
      templateId,
      {
        key,
        name,
        formIds: Array.isArray(args.formIds)
          ? (args.formIds as string[])
          : undefined,
        assigneeUserIds: Array.isArray(args.assigneeUserIds)
          ? (args.assigneeUserIds as string[])
          : undefined,
        slaHours: Math.round((days ?? 2) * 24),
        slaFrom: 'prev_done',
        nextRules: [{ when: null, go: '@end' }],
        ...(args.decision !== undefined ? { decision: args.decision } : {}),
        ...(args.gate !== undefined ? { gate: args.gate } : {}),
        ...(args.verify !== undefined ? { verify: args.verify } : {}),
        ...(args.planning !== undefined ? { planning: args.planning } : {}),
      },
      mcpActor(actor),
    );
    return {
      ok: true,
      step: saved.steps.find((s) => s.key === key),
      hint: 'Point the previous step\'s rule "go" at this key, or no item will reach this step.',
    };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private requirePermission(actor: McpActor, permission: Permission) {
    if (actor.role === 'owner') return;
    if (
      !hasEffectivePermission(actor.role, actor.grantedPermissions, permission)
    ) {
      throw new ForbiddenException(
        `Your role (${actor.role}) cannot do this in Leadhood either`,
      );
    }
  }

  /**
   * templateId arg, else the org's only chain. With two or more chains a guess
   * could change the wrong one, so the caller must say which.
   */
  private async templateId(
    org: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const given = this.str(args, 'templateId');
    if (given) return given;
    const all = await this.templates.listTemplates(org);
    if (!all.length)
      throw new BadRequestException(
        'No chain yet — make one with create_chain',
      );
    if (all.length > 1)
      throw new BadRequestException(
        `This org has ${all.length} chains — send templateId: ${all
          .map((t) => `${t.name} = ${t.id}`)
          .join('; ')}`,
      );
    return all[0].id;
  }

  private str(args: Record<string, unknown>, key: string): string | undefined {
    const v = args[key];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  }

  private req(args: Record<string, unknown>, key: string): string {
    const v = this.str(args, key);
    if (!v) throw new BadRequestException(`${key} is required`);
    return v;
  }

  private num(args: Record<string, unknown>, key: string): number | undefined {
    const v = args[key];
    const n =
      typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : undefined;
  }
}
