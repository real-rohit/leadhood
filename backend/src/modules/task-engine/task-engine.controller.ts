import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import type {
  TaskEngineSettings,
  TaskEngineSettingsOverride,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineService,
  type PlanItemsBody,
  type PlanOpenBody,
  type ReplanBody,
} from './task-engine.service.js';
import { TaskEngineWorkService } from './task-engine-work.service.js';
import { TaskEngineEntryPointsService } from './task-engine-entry-points.service.js';
import { TaskEngineActionButtonsService } from './task-engine-action-buttons.service.js';
import {
  TaskEnginePlanBoardService,
  type PlanEntryInput,
  type TeamInput,
} from './task-engine-plan-board.service.js';
import { TaskEngineTeamsService } from './task-engine-teams.service.js';
import { TaskEnginePlanningService } from './task-engine-planning.service.js';
import {
  TaskEngineFmsSearchService,
  withoutTesters,
} from './task-engine-fms-search.service.js';
import { TaskEngineDoerRulesService } from './task-engine-doer-rules.service.js';
import { TaskEngineStepDataService } from './task-engine-step-data.service.js';
import { TaskEngineBoardService } from './task-engine-board.service.js';
import {
  TaskEngineChecklistService,
  type ChecklistBulkInput,
  type ChecklistInput,
} from './task-engine-checklist.service.js';
import { TaskEngineWaReplyService } from './task-engine-wa-reply.service.js';
import { TaskEngineScoreboardService } from './task-engine-scoreboard.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TeError } from './i18n/translate.js';
import {
  TaskEngineQuestionsService,
  type AskInput,
} from './task-engine-questions.service.js';
import {
  TaskEngineHelpSlipService,
  type RaiseHelpSlipInput,
} from './task-engine-help-slip.service.js';
import {
  TaskEngineDelegationService,
  type DelegationDraft,
  type DelegationListQuery,
  type DelegationPatch,
} from './task-engine-delegation.service.js';
import { TaskEngineDelegationFlowService } from './task-engine-delegation-flow.service.js';
import { TaskEngineOverviewService } from './task-engine-overview.service.js';
import {
  TaskEngineGroupsService,
  type GroupInput,
} from './task-engine-groups.service.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
  type ImpactApply,
  type StepInput,
  type TemplateInput,
} from './task-engine-templates.service.js';
import { TaskEngineHealthService } from './task-engine-health.service.js';
import { TaskEngineGroupOverviewService } from './task-engine-group-overview.service.js';
import {
  TaskEngineBulkService,
  type PeopleMap,
} from './task-engine-bulk.service.js';
import {
  TaskEngineMissingInfoService,
  type MissingInfoRuleInput,
} from './task-engine-missing-info.service.js';
import { TaskEngineSetupHistoryService } from './task-engine-setup-history.service.js';
import { TaskEngineAccessGuard, TeAccess } from './task-engine-access.guard.js';
import { isOwnerRole } from './utils/access.util.js';
import { changedKeys } from './utils/change-log.util.js';

const webActor = (req: any): ChangeActor => ({
  userId: req.user.id,
  via: 'web',
});

/**
 * Owner-facing configuration for the Task Engine. Reads need view_operations,
 * every write needs manage_operations (owner / admin).
 */
@Controller('task-engine')
@UseGuards(
  JwtAuthGuard,
  OrganizationRoleGuard,
  PermissionsGuard,
  TaskEngineAccessGuard,
)
export class TaskEngineController {
  constructor(
    private readonly doerRules: TaskEngineDoerRulesService,
    private readonly settings: TaskEngineSettingsService,
    private readonly templates: TaskEngineTemplatesService,
    private readonly engine: TaskEngineService,
    private readonly work: TaskEngineWorkService,
    private readonly entryPoints: TaskEngineEntryPointsService,
    private readonly actionButtons: TaskEngineActionButtonsService,
    private readonly planning: TaskEnginePlanningService,
    private readonly boardService: TaskEngineBoardService,
    private readonly checklists: TaskEngineChecklistService,
    private readonly delegations: TaskEngineDelegationService,
    private readonly delegationFlow: TaskEngineDelegationFlowService,
    private readonly helpSlips: TaskEngineHelpSlipService,
    private readonly questions: TaskEngineQuestionsService,
    private readonly waReplies: TaskEngineWaReplyService,
    private readonly scoreboard: TaskEngineScoreboardService,
    private readonly language: TaskEngineLanguageService,
    private readonly overviews: TaskEngineOverviewService,
    private readonly groups: TaskEngineGroupsService,
    private readonly health: TaskEngineHealthService,
    private readonly groupOverview: TaskEngineGroupOverviewService,
    private readonly bulk: TaskEngineBulkService,
    private readonly setupHistory: TaskEngineSetupHistoryService,
    private readonly missingInfo: TaskEngineMissingInfoService,
    private readonly fmsSearch: TaskEngineFmsSearchService,
    private readonly stepData: TaskEngineStepDataService,
    private readonly planBoard: TaskEnginePlanBoardService,
    private readonly teamsSvc: TaskEngineTeamsService,
  ) {}

  /** Production board — owner / admin / manager. */
  @Get('board')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async board(
    @Req() req: any,
    @Query('templateId') templateId?: string,
    @Query('groupId') groupId?: string,
  ) {
    // ?groupId= (G3): every chain of the group, one lane each.
    const scope = await this.groups.scope(req.user.organizationId, groupId);
    if (scope)
      return this.boardService.groupBoard(
        req.user.organizationId,
        req.user.role,
        await this.lang(req),
        scope,
      );
    return this.boardService.board(
      req.user.organizationId,
      req.user.role,
      await this.lang(req),
      templateId || undefined,
    );
  }

  /** Find a block by number for its journey. */
  @Get('blocks')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  searchBlocks(@Req() req: any, @Query('q') q?: string) {
    return this.boardService.searchBlocks(
      req.user.organizationId,
      String(q ?? ''),
    );
  }

  /** Block ka safar: every step, who, when, late or on time, what comes next. */
  @Get('blocks/:instanceId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async journey(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
  ) {
    const j = await this.boardService.journey(
      req.user.organizationId,
      instanceId,
      await this.lang(req),
    );
    // Block facts from forms; "Task kholo" only for the holder or a manager.
    const open = j.rows.filter(
      (r) => r.taskId && (r.status === 'open' || r.status === 'blocked'),
    );
    const extras = await this.fmsSearch.journeyExtras(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      j.instance.blockNumber,
      open.map((r) => r.taskId!),
      j.instance.templateId,
    );
    const isTester = await this.fmsSearch.testerCheck(req.user.organizationId);
    return {
      ...j,
      info: extras.info,
      rows: j.rows.map((r) => ({
        ...r,
        by: withoutTesters(r.by, isTester),
        canOpen: r.taskId ? extras.canOpen.has(r.taskId) : false,
      })),
    };
  }

  /** Mobile FMS tab search: any block, mine first, then others', then finished. */
  @Get('fms/search')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async searchFms(@Req() req: any, @Query('q') q?: string) {
    return this.fmsSearch.search(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      String(q ?? '').slice(0, 100),
      await this.lang(req),
    );
  }

  @Get('notifier-options')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('settings')
  notifierOptions(@Req() req: any) {
    return this.boardService.notifierOptions(req.user.organizationId);
  }

  /** Does this org run a chain? (sidebar shows "Mera kaam" only then) */
  @Get('status')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  status(@Req() req: any) {
    return this.work.status(req.user.organizationId);
  }

  /** The "Shuru karo" buttons I get on the Tasks page (owner-set entry points of active chains). */
  @Get('entry-points')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async myEntryPoints(@Req() req: any) {
    // Older apps: chain entry points, plus the Tasks-page form buttons that replaced them.
    const [old, buttons] = await Promise.all([
      this.entryPoints.forUser(req.user.organizationId, req.user.id, req.user.role ?? null),
      this.actionButtons.legacyEntryPoints(req.user.organizationId, {
        userId: req.user.id,
        role: req.user.role ?? null,
      }),
    ]);
    const seen = new Set(old.map((e) => e.formId));
    return { data: [...old, ...buttons.filter((b) => !seen.has(b.formId))] };
  }

  /** Mera kaam: all my open work (every kind), help slips, this week's score, NR waiting for me. */
  /** ?userId= opens someone else's work (owner / manager / PC only). */
  @Get('my-work')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async myWork(@Req() req: any, @Query('userId') userId?: string) {
    const who = await this.overviews.personInScope(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      userId,
    );
    return this.work.myWork(
      req.user.organizationId,
      who.userId,
      who.role,
      req.user.id,
    );
  }

  /** PC task drawer: any kind of task, its dates, history, help slip and what I may do. */
  @Get('tasks/:id/overview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  taskOverview(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.overviews.overview(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  /** Task drawer: block info, kitting, forms with the block filled in, what comes next. */
  @Get('tasks/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  taskDetail(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.work.taskDetail(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  /** The worker's form for this task: the item and its copied answers stay as filled. */
  @Post('tasks/:id/submit-form')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  submitTaskForm(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      formId?: string;
      payload?: Record<string, unknown>;
      clientSubmissionId?: string;
      /** The member whose Tasks view this was done from (owner / team role working for them). */
      onBehalfOf?: string;
    },
  ) {
    if (!body?.formId || typeof body.formId !== 'string')
      throw new TeError('task.formNotOnTask', {}, 'bad');
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? body.payload
        : {};
    const clientSubmissionId =
      typeof body.clientSubmissionId === 'string' &&
      /^[A-Za-z0-9_-]{8,64}$/.test(body.clientSubmissionId)
        ? body.clientSubmissionId
        : undefined;
    return this.work.submitTaskForm(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      {
        formId: body.formId,
        payload,
        clientSubmissionId,
        onBehalfOf: typeof body.onBehalfOf === 'string' ? body.onBehalfOf : undefined,
      },
    );
  }

  @Put('tasks/:id/kitting')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  setKitting(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { done?: string[] },
  ) {
    return this.work.setKitting(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      Array.isArray(body?.done) ? body.done : [],
    );
  }

  /** Zarurat nahi — the task's people or a manager. */
  @Post('tasks/:id/skip')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  skipTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string; note?: string },
  ) {
    return this.engine.skipTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Decision at a step: the decider picks where the block goes next. */
  @Post('tasks/:id/decide')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  decideNextStep(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { toStepKey?: string; note?: string },
  ) {
    return this.engine.decideNextStep(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  // --- Planning: the next step starts when a planner puts it on a day ------

  /** Every waiting list this person may plan, across chains, with counts. */
  @Get('planning')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  planningLists(@Req() req: any) {
    return this.planning.lists(
      req.user.organizationId,
      req.user.id,
      req.user.role,
    );
  }

  /** Planned work by day (the plan calendar). */
  @Get('planning-calendar')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  planningCalendar(
    @Req() req: any,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('templateId') templateId?: string,
  ) {
    return this.planning.calendar(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      { from, to, templateId },
    );
  }

  /** Open (not started) work at any step this person may plan. */
  @Get('planning-open')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  planningOpen(@Req() req: any) {
    return this.planning.openWork(
      req.user.organizationId,
      req.user.id,
      req.user.role,
    );
  }

  /** One waiting list: items, choices, people, and the next two weeks' load. */
  @Get('planning/:stepId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  planningItems(
    @Req() req: any,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ) {
    return this.planning.items(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      stepId,
    );
  }

  /** Plan waiting items: next step, day, people (asks first over the daily limit). */
  @Post('planning/plan')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  planItems(@Req() req: any, @Body() body: PlanItemsBody) {
    return this.engine.planItems(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  /** Plan open (not started) work at any step: a day or auto-fill by daily limit, people. */
  @Post('planning/plan-open')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  planOpenTasks(@Req() req: any, @Body() body: PlanOpenBody) {
    return this.engine.planOpenTasks(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  // --- Plan playground: teams, plan cards, routes ---------------------------

  @Get('teams')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listTeams(@Req() req: any) {
    return this.planBoard.listTeams(req.user.organizationId);
  }

  /** Teams with today's numbers per team and person, and people in no team. */
  @Get('teams-overview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  teamsOverview(@Req() req: any) {
    return this.teamsSvc.overview(req.user.organizationId);
  }

  @Get('teams/:id/work')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  teamWork(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.teamsSvc.work(req.user.organizationId, id);
  }

  @Get('teams/:id/score')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  workTeamScore(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.teamsSvc.score(req.user.organizationId, id);
  }

  @Post('teams')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  createTeam(@Req() req: any, @Body() body: TeamInput) {
    return this.planBoard.saveTeam(
      req.user.organizationId,
      req.user.role,
      null,
      body ?? {},
      req.user.id,
    );
  }

  @Patch('teams/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  updateTeam(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TeamInput,
  ) {
    return this.planBoard.saveTeam(
      req.user.organizationId,
      req.user.role,
      id,
      body ?? {},
      req.user.id,
    );
  }

  /** Roles inside teams (built-in + the owner's own). */
  @Get('team-roles')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  teamRoles(@Req() req: any) {
    return this.teamsSvc.roles(req.user.organizationId);
  }

  @Post('team-roles')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  createTeamRole(
    @Req() req: any,
    @Body()
    body: {
      name?: string;
      getsWork?: boolean;
      toldWhenLate?: boolean;
      canEditTeam?: boolean;
      seesTeamWork?: boolean;
      canReassign?: boolean;
      canDecide?: boolean;
      canFillForTeam?: boolean;
    },
  ) {
    return this.teamsSvc.saveRole(
      req.user.organizationId,
      req.user.role,
      null,
      body ?? {},
    );
  }

  @Patch('team-roles/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  updateTeamRole(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      name?: string;
      getsWork?: boolean;
      toldWhenLate?: boolean;
      canEditTeam?: boolean;
      seesTeamWork?: boolean;
      canReassign?: boolean;
      canDecide?: boolean;
      canFillForTeam?: boolean;
    },
  ) {
    return this.teamsSvc.saveRole(
      req.user.organizationId,
      req.user.role,
      id,
      body ?? {},
    );
  }

  @Delete('team-roles/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  deleteTeamRole(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.teamsSvc.deleteRole(req.user.organizationId, req.user.role, id);
  }

  @Delete('teams/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  deleteTeam(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.planBoard.deleteTeam(
      req.user.organizationId,
      req.user.role,
      id,
    );
  }

  /** Plan cards (forms, jobs, checklist changes, routes) on days from..to. */
  @Get('plan-entries')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listPlanEntries(
    @Req() req: any,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.planBoard.listEntries(req.user.organizationId, from, to);
  }

  @Post('plan-entries')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  createPlanEntry(@Req() req: any, @Body() body: PlanEntryInput) {
    return this.planBoard.createEntry(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  @Patch('plan-entries/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  updatePlanEntry(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PlanEntryInput,
  ) {
    return this.planBoard.updateEntry(
      req.user.organizationId,
      req.user.role,
      id,
      body ?? {},
    );
  }

  @Delete('plan-entries/:id')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  deletePlanEntry(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.planBoard.deleteEntry(
      req.user.organizationId,
      req.user.role,
      id,
    );
  }

  /** Mark items urgent (or not): first in the lists, urgent on every later step. */
  @Post('planning/urgent')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  setUrgent(
    @Req() req: any,
    @Body() body: { taskIds?: string[]; urgent?: boolean },
  ) {
    return this.engine.setUrgent(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  /** Owner / admin: put this step's not-started next-step tasks back in its waiting list (dryRun counts). */
  @Post('planning/:stepId/take-open')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  takeOpenIntoPlanning(
    @Req() req: any,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() body: { dryRun?: boolean },
  ) {
    return this.engine.takeOpenIntoPlanning(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      stepId,
      { dryRun: body?.dryRun === true },
    );
  }

  /** Change a planned task's day, people or order. */
  @Post('tasks/:id/replan')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  replanTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReplanBody,
  ) {
    return this.engine.replanTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Send a planned (not started) task back to its waiting list. */
  @Post('tasks/:id/unplan')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  unplanTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.engine.unplanTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** "I'm doing it": take a shared task for the step's hours. */
  @Post('tasks/:id/claim')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  claimTask(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.engine.claimTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  /** Give a taken task back to everyone. */
  @Post('tasks/:id/unclaim')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  unclaimTask(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.engine.unclaimTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  /** Send a block to any step by hand — owner / admin / PC (owner's setting), with a reason. */
  @Post('blocks/:instanceId/move')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  moveBlock(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Body() body: { toStepKey?: string; reason?: string; note?: string },
  ) {
    return this.engine.moveBlock(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      { ...(body ?? {}), instanceId },
    );
  }

  /** Pick-up steps this person may use, with the items waiting where they pick from. */
  @Get('pick-up')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  pickUpBoard(@Req() req: any, @Query('q') q?: string, @Query('limit') limit?: string) {
    return this.engine.pickUpBoard(req.user.organizationId, req.user.id, req.user.role, {
      q,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** Take a waiting item for a pick-up step; the new task is the picker's. */
  @Post('pick-up')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  pickUpItem(@Req() req: any, @Body() body: { instanceId?: string; stepKey?: string }) {
    return this.engine.pickUpItem(req.user.organizationId, req.user.id, req.user.role, body);
  }

  /** The item's steps with their forms, its slips, and Fill / Edit for this person. */
  @Get('blocks/:instanceId/step-forms')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  stepForms(@Req() req: any, @Param('instanceId', ParseUUIDPipe) instanceId: string) {
    return this.stepData.stepForms(req.user.organizationId, req.user.id, req.user.role, instanceId);
  }

  /** The form to fill a step for this item, prefilled with the item. */
  @Get('blocks/:instanceId/steps/:stepKey/fill/:formId')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  fillForm(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Param('stepKey') stepKey: string,
    @Param('formId', ParseUUIDPipe) formId: string,
  ) {
    return this.stepData.fillForm(req.user.organizationId, req.user.id, req.user.role, instanceId, stepKey, formId);
  }

  /** Save a step's form for this item from its journey (a step behind is recorded only). */
  @Post('blocks/:instanceId/steps/:stepKey/fill')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  submitFill(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Param('stepKey') stepKey: string,
    @Body() body: { formId?: string; payload?: Record<string, unknown> },
  ) {
    return this.stepData.submitFill(req.user.organizationId, req.user.id, req.user.role, instanceId, stepKey, body);
  }

  /** A filled slip of this item's step, to fix it. */
  @Get('blocks/:instanceId/steps/:stepKey/slips/:submissionId')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  slipForEdit(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Param('stepKey') stepKey: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
  ) {
    return this.stepData.slipForEdit(req.user.organizationId, req.user.id, req.user.role, instanceId, stepKey, submissionId);
  }

  /** Fix a filled slip; the old answers stay in its history. */
  @Patch('blocks/:instanceId/steps/:stepKey/slips/:submissionId')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  editSlip(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Param('stepKey') stepKey: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() body: { payload?: Record<string, unknown> },
  ) {
    return this.stepData.editSlip(req.user.organizationId, req.user.id, req.user.role, instanceId, stepKey, submissionId, body);
  }

  /** Who changed which answer of this slip, from what to what. */
  @Get('blocks/:instanceId/slips/:submissionId/changes')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  slipChanges(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
  ) {
    return this.stepData.slipChanges(req.user.organizationId, instanceId, submissionId);
  }

  /** Ask for a piece of a block not cut yet: the block goes to its chain's split step. */
  @Post('blocks/:instanceId/request-split')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  requestSplit(
    @Req() req: any,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Body() body: { piece?: string; note?: string },
  ) {
    return this.engine.requestSplit(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      { ...(body ?? {}), instanceId },
    );
  }

  /** PC answers a "Not required" — approve moves a waiting chain, reject brings the step back. */
  @Post('tasks/:id/not-required/decide')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  decideNotRequired(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { approve?: boolean; note?: string },
  ) {
    return this.engine.decideNotRequired(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Atka hai — raises a help slip to the people set in Settings. */
  @Post('tasks/:id/block')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  async blockTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string; need?: string; etaDays?: number | null },
  ) {
    await this.assertOldBlockAllowed(req.user.organizationId);
    return this.engine.blockTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Hold: park a chain step with one of the owner's reasons (who may: per reason). */
  @Post('tasks/:id/hold')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  holdTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reasonId?: string; note?: string; until?: string | null },
  ) {
    return this.engine.holdTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Release a held step: back to work with the time that was left. */
  @Post('tasks/:id/release-hold')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  releaseHeldTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.engine.releaseHeldTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Every held step, oldest first. */
  @Get('holds')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listHolds(@Req() req: any) {
    return this.engine.listHolds(
      req.user.organizationId,
      req.user.id,
      req.user.role,
    );
  }

  /** Owner / PC: give an open factory task or help slip to one person. */
  @Post('tasks/:id/reassign')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('reassign')
  reassignTask(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { toUserId?: string; note?: string },
  ) {
    return this.engine.reassignTask(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /**
   * Owner / PC: give many open factory tasks or help slips to one person in one go. Each task
   * goes through the same checks as a single reassign; the answer says how many moved and why
   * the rest did not.
   */
  @Post('tasks/bulk-reassign')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('reassign')
  bulkReassignTasks(
    @Req() req: any,
    @Body() body: { taskIds?: unknown; toUserId?: string; note?: string },
  ) {
    return this.engine.bulkReassignTasks(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  /** PC: help slip sorted — the blocked task opens again. */
  @Post('help-slips/:id/resolve')
  @RequirePermissions(Permission.SUBMIT_OPERATIONS)
  resolveHelpSlip(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.engine.resolveHelpSlip(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  @Get('settings')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getSettings(@Req() req: any) {
    return this.settings.get(req.user.organizationId);
  }

  /** Settings of one group or chain (G4 ladder): what it runs on and what it overrides. */
  @Get('settings/scope')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  settingsScope(
    @Req() req: any,
    @Query('groupId') groupId?: string,
    @Query('templateId') templateId?: string,
  ) {
    return this.settings.scopeView(req.user.organizationId, {
      groupId: groupId || undefined,
      templateId: templateId || undefined,
    });
  }

  /** Override settings for a group or a chain; `clear` = back to inherited. */
  @Put('settings/override')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('settings')
  async settingsOverride(
    @Req() req: any,
    @Body()
    body: {
      groupId?: string;
      templateId?: string;
      patch?: TaskEngineSettingsOverride;
      clear?: string[];
    },
  ) {
    const org = req.user.organizationId;
    const target = {
      groupId: body?.groupId || undefined,
      templateId: body?.groupId ? undefined : body?.templateId || undefined,
    };
    if (!target.groupId && !target.templateId)
      throw new TeError('group.notFound', {}, 'notFound');
    const view = await this.settings.scopeView(org, target);
    const { before, after } = await this.settings.setOverrides(
      org,
      target,
      body?.patch ?? {},
      Array.isArray(body?.clear) ? body.clear : [],
    );
    if (JSON.stringify(before) !== JSON.stringify(after))
      await this.templates.logChange(
        org,
        target.templateId ?? null,
        webActor(req),
        {
          action: 'settings_changed',
          scope: 'settings',
          targetId: view.target.id,
          targetName: view.target.name,
          before,
          after,
        },
      );
    this.language.forgetOrg(org);
    return this.settings.scopeView(org, target);
  }

  /** What I may do (Settings → Permissions) — screens show or hide by this. */
  @Get('access/me')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  accessMe(@Req() req: any) {
    return this.settings.accessOf(
      req.user.organizationId,
      req.user.id,
      req.user.isSuperAdmin ? 'owner' : req.user.role,
    );
  }

  @Put('settings')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('settings')
  async updateSettings(
    @Req() req: any,
    @Body() body: Partial<TaskEngineSettings>,
  ) {
    const before = await this.settings.get(req.user.organizationId);
    const saved = await this.settings.update(
      req.user.organizationId,
      body ?? {},
      { byOwner: isOwnerRole(req.user.role) },
    );
    // Setup history (G6): the org settings keys that really changed.
    const diff = changedKeys(
      before as unknown as Record<string, unknown>,
      saved as unknown as Record<string, unknown>,
      Object.keys(saved),
    );
    if (diff)
      await this.templates.logChange(
        req.user.organizationId,
        null,
        webActor(req),
        {
          action: 'settings_changed',
          scope: 'settings',
          ...diff,
        },
      );
    this.language.forgetOrg(req.user.organizationId);
    return saved;
  }

  /** My language for Task Engine screens and WhatsApp (own choice, else org default). */
  @Get('language')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getLanguage(@Req() req: any) {
    return this.language.describe(req.user.organizationId, req.user.id);
  }

  /** Change my own language; null goes back to the org default. */
  @Put('language')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  setLanguage(@Req() req: any, @Body() body: { language?: unknown }) {
    return this.language.setForUser(
      req.user.organizationId,
      req.user.id,
      body?.language ?? null,
    );
  }

  @Get('templates')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listTemplates(@Req() req: any) {
    return this.templates.listTemplates(req.user.organizationId);
  }

  /** A new, empty chain (switched off) — an org may run as many as it likes. */
  @Post('templates')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  createTemplate(@Req() req: any, @Body() body: TemplateInput) {
    return this.templates.createTemplate(
      req.user.organizationId,
      body ?? {},
      webActor(req),
    );
  }

  /** Only an OFF chain with nothing running in it. */
  @Delete('templates/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  deleteTemplate(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.deleteTemplate(
      req.user.organizationId,
      id,
      webActor(req),
    );
  }

  // ---------------------------------------------------------------------------
  // Owner groups — the owner's own way to sort chains and checklists
  // ---------------------------------------------------------------------------

  @Get('groups')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listGroups(@Req() req: any) {
    return this.groups.list(req.user.organizationId);
  }

  /** G6: the whole setup history — by group (with its sub-groups, chains, checklists) or chain. */
  @Get('setup-history')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'groups', 'settings', 'health')
  setupHistoryList(
    @Req() req: any,
    @Query('groupId') groupId?: string,
    @Query('templateId') templateId?: string,
    @Query('scope') scope?: string,
    @Query('since') since?: string,
    @Query('limit') limit?: string,
  ) {
    return this.setupHistory.list(req.user.organizationId, {
      groupId: groupId || undefined,
      templateId: templateId || undefined,
      scope: scope || undefined,
      since: since || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** G6: undo the latest change of a thing (step, chain, group, settings, checklist, bulk, copy). */
  @Post('setup-history/:changeId/undo')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('health')
  undoSetupChange(
    @Req() req: any,
    @Param('changeId', ParseUUIDPipe) changeId: string,
  ) {
    return this.setupHistory.undo(req.user.organizationId, changeId, {
      ...webActor(req),
      role: req.user.role,
    });
  }

  /** G5: switch every chain of a group (and its sub-groups) on / off; ?dryRun=true = effect only. */
  @Post('groups/:id/chains-active')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  switchGroupChains(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('dryRun') dryRun: string | undefined,
    @Body() body: { active?: boolean },
  ) {
    return this.bulk.switchGroupChains(
      req.user.organizationId,
      id,
      body?.active === true,
      {
        dryRun: dryRun === 'true',
        actor: webActor(req),
      },
    );
  }

  /** G5: move chains between groups (a list, or every chain of fromGroupId). */
  @Post('chains/move-groups')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  moveChainsBetweenGroups(
    @Req() req: any,
    @Body()
    body: {
      templateIds?: string[];
      fromGroupId?: string;
      addGroupIds?: string[];
      removeGroupIds?: string[];
    },
  ) {
    return this.bulk.moveChains(
      req.user.organizationId,
      body ?? {},
      webActor(req),
    );
  }

  /** G5: everyone a chain or a group uses — the people map before a copy. */
  @Get('copy/people')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'groups')
  copyPeople(
    @Req() req: any,
    @Query('templateId') templateId?: string,
    @Query('groupId') groupId?: string,
  ) {
    return this.bulk.peopleUsed(req.user.organizationId, {
      templateId: templateId || undefined,
      groupId: templateId ? undefined : groupId || undefined,
    });
  }

  @Post('templates/:id/copy')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  copyChain(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { name?: string; groupIds?: string[]; peopleMap?: PeopleMap },
  ) {
    return this.bulk.copyChain(
      req.user.organizationId,
      id,
      body ?? {},
      webActor(req),
    );
  }

  @Post('groups/:id/copy')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  copyGroup(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      name?: string;
      parentId?: string | null;
      peopleMap?: PeopleMap;
      dryRun?: boolean;
    },
  ) {
    return this.bulk.copyGroup(
      req.user.organizationId,
      id,
      body ?? {},
      webActor(req),
    );
  }

  /** Group Overview (G2): every group with its work, sub-groups rolled in. */
  @Get('groups/overview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  groupsOverview(@Req() req: any) {
    return this.groupOverview.overview(
      req.user.organizationId,
      req.user.id,
      req.user.role,
    );
  }

  /** One group (or "none"): its chains, open work and who holds it. */
  @Get('groups/:id/overview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  groupOverviewDetail(@Req() req: any, @Param('id') id: string) {
    return this.groupOverview.detail(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  /** Missing-info rules the owner has set, with what each covers. */
  @Get('missing-info/rules')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  missingInfoRules(@Req() req: any) {
    this.missingInfo.assertManager(req.user.role);
    return this.missingInfo.rulesView(req.user.organizationId);
  }

  /** Turn missing-info follow-up on / off (or change mode, people, time) at one level. */
  @Put('missing-info/rules')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async setMissingInfoRule(
    @Req() req: any,
    @Body() body: MissingInfoRuleInput,
  ) {
    this.missingInfo.assertOwner(req.user.role);
    const org = req.user.organizationId;
    const saved = await this.missingInfo.setRule(org, req.user.id, body);
    // Auto mode: what is already missing becomes tasks right now.
    const made =
      saved.enabled && saved.mode === 'auto'
        ? await this.missingInfo.sweepAuto(org, req.user.id)
        : { created: 0, alreadyHad: 0 };
    return { rules: await this.missingInfo.rulesView(org), ...made };
  }

  /** What turning this rule on would find — nothing is saved or created. */
  @Post('missing-info/preview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  missingInfoPreview(@Req() req: any, @Body() body: MissingInfoRuleInput) {
    this.missingInfo.assertOwner(req.user.role);
    return this.missingInfo.preview(req.user.organizationId, body);
  }

  /**
   * Make tasks from the list: chosen submissions, or a whole form / person, or
   * everything (`all`). assignTo = give them all to one person (e.g. the owner);
   * otherwise each goes to whoever submitted it (or the rule's people).
   */
  @Post('missing-info/tasks')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async missingInfoTasks(
    @Req() req: any,
    @Body()
    body: {
      submissionIds?: string[];
      formId?: string;
      userId?: string;
      all?: boolean;
      assignTo?: string;
      reroute?: boolean;
    },
  ) {
    this.missingInfo.assertManager(req.user.role);
    if (
      !body?.all &&
      !body?.submissionIds?.length &&
      !body?.formId &&
      !body?.userId
    )
      throw new BadRequestException(
        'Pick submissions, a form, a person, or all',
      );
    return this.missingInfo.createTasks(req.user.organizationId, req.user.id, {
      submissionIds: body.submissionIds?.length
        ? body.submissionIds
        : undefined,
      formId: body.formId || undefined,
      userId: body.userId || undefined,
      assignTo: body.assignTo || undefined,
      reroute: body.reroute === true,
    });
  }

  /** My own page: slips I filled with blanks. `enabled` false = the owner has it off. */
  @Get('missing-info/mine')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  missingInfoMine(@Req() req: any) {
    return this.missingInfo.mine(req.user.organizationId, req.user.id);
  }

  /** Who left which question blank — by person, by form and by question. */
  @Get('missing-info')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  missingInfoList(
    @Req() req: any,
    @Query('formId') formId?: string,
    @Query('userId') userId?: string,
  ) {
    this.missingInfo.assertManager(req.user.role);
    return this.missingInfo.overview(req.user.organizationId, {
      formId: formId || undefined,
      userId: userId || undefined,
    });
  }

  @Post('groups')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  createGroup(@Req() req: any, @Body() body: GroupInput) {
    return this.groups.create(
      req.user.organizationId,
      body ?? {},
      webActor(req),
    );
  }

  @Patch('groups/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  updateGroup(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: GroupInput,
  ) {
    return this.groups.update(
      req.user.organizationId,
      id,
      body ?? {},
      webActor(req),
    );
  }

  @Delete('groups/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('groups')
  removeGroup(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.groups.remove(req.user.organizationId, id, webActor(req));
  }

  /**
   * Go-live: where every block in the factory stands today. Dry-run unless
   * ?apply=true; staleDays leaves out blocks quiet for longer than that.
   */
  @Post('templates/:id/go-live')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  goLive(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('apply') apply: string | undefined,
    @Body() body: { staleDays?: number | null; excludeBlockIds?: string[] },
  ) {
    const stale =
      body?.staleDays == null ? null : Math.round(Number(body.staleDays));
    if (
      stale != null &&
      (!Number.isFinite(stale) || stale < 1 || stale > 3650)
    ) {
      throw new TeError('goLive.badStaleDays');
    }
    return this.engine.goLive(req.user.organizationId, id, {
      apply: apply === 'true',
      staleDays: stale,
      excludeBlockIds: Array.isArray(body?.excludeBlockIds)
        ? body.excludeBlockIds.filter((x) => typeof x === 'string')
        : [],
      actorId: req.user.id,
    });
  }

  @Get('templates/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getTemplate(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.getTemplate(req.user.organizationId, id);
  }

  @Patch('templates/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  updateTemplate(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TemplateInput,
  ) {
    return this.templates.updateTemplate(
      req.user.organizationId,
      id,
      body ?? {},
      webActor(req),
    );
  }

  @Post('templates/:id/steps')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  createStep(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StepInput,
  ) {
    return this.templates.createStep(
      req.user.organizationId,
      id,
      body ?? {},
      webActor(req),
    );
  }

  @Put('templates/:id/steps/order')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  reorderSteps(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { stepIds?: string[] },
  ) {
    return this.templates.reorderSteps(
      req.user.organizationId,
      id,
      body?.stepIds ?? [],
      webActor(req),
    );
  }

  @Patch('templates/:id/steps/:stepId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  updateStep(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() body: StepInput & { apply?: ImpactApply },
  ) {
    const { apply, ...input } = body ?? {};
    return this.templates.updateStep(
      req.user.organizationId,
      id,
      stepId,
      input,
      {
        apply: apply ?? {},
        actor: webActor(req),
      },
    );
  }

  /** Start-form fields an owner can filter blocks on, with their options. */
  @Get('templates/:id/doer-rule-fields')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  doerRuleFields(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.doerRules.fields(req.user.organizationId, id);
  }

  /** Dry run of per-person block filters on a step's open blocks (body = draft rules). */
  @Post('templates/:id/steps/:stepId/doer-rules/preview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  doerRulesPreview(
    @Req() req: any,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() body: Pick<StepInput, 'doerRules' | 'assigneeUserIds'>,
  ) {
    return this.doerRules.preview(req.user.organizationId, stepId, body ?? {});
  }

  /**
   * What a step save (body = the same fields as PATCH) or a delete (?delete=true)
   * would do to its open tasks, with the owner's choices. Writes nothing.
   */
  @Post('templates/:id/steps/:stepId/impact')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  stepImpact(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Query('delete') del: string | undefined,
    @Body() body: StepInput,
  ) {
    return this.templates.stepImpact(
      req.user.organizationId,
      id,
      stepId,
      del === 'true' ? null : (body ?? {}),
    );
  }

  @Delete('templates/:id/steps/:stepId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains')
  deleteStep(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Query('moveTasksTo') moveTasksTo?: string,
  ) {
    return this.templates.deleteStep(req.user.organizationId, id, stepId, {
      moveTasksToStepId: moveTasksTo || undefined,
      actor: webActor(req),
    });
  }

  /** Chain Health: every problem that can strand or slow work, each with its fix. */
  @Get('templates/:id/health')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'health')
  chainHealth(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.health.check(req.user.organizationId, id);
  }

  /** Blocker / warning counts per chain (menu badge). */
  @Get('health-summary')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'health')
  async healthSummary(@Req() req: any, @Query('groupId') groupId?: string) {
    return this.health.summary(
      req.user.organizationId,
      await this.groups.scope(req.user.organizationId, groupId),
    );
  }

  @Post('templates/:id/health/fix')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('health')
  fixHealth(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { checkId?: string; option?: string | null },
  ) {
    return this.health.fix(
      req.user.organizationId,
      id,
      String(body?.checkId ?? ''),
      body?.option ?? null,
      { userId: req.user.id, via: 'web' },
    );
  }

  /** Run slips that never reached the chain, oldest first (see TaskEngineService.replaySubmissions). */
  @Post('replay-slips')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('health')
  replaySlips(
    @Req() req: any,
    @Body() body: { submissionIds?: string[]; dryRun?: boolean },
  ) {
    return this.engine.replaySubmissions(
      req.user.organizationId,
      Array.isArray(body?.submissionIds) ? body.submissionIds.map(String) : [],
      req.user.id,
      { dryRun: body?.dryRun === true },
    );
  }

  /** Who changed what in the chain, newest first. */
  @Get('templates/:id/history')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'health')
  chainHistory(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('stepKey') stepKey?: string,
    @Query('limit') limit?: string,
  ) {
    return this.templates.listChanges(req.user.organizationId, id, {
      stepKey: stepKey || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('templates/:id/history/:changeId/undo')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('health')
  undoChange(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Body() body: { apply?: ImpactApply },
  ) {
    return this.templates.undoChange(
      req.user.organizationId,
      id,
      changeId,
      webActor(req),
      body?.apply ?? {},
    );
  }

  /** Open tasks whose step was deleted earlier, per old step key. */
  @Get('templates/:id/orphan-tasks')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'health')
  async orphanTasks(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.engine.orphanTaskCounts(req.user.organizationId);
    return rows
      .filter((r) => r.template_id === id)
      .map((r) => ({ stepKey: r.step_key, count: r.n }));
  }

  @Post('templates/:id/orphan-tasks/move')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  @TeAccess('chains', 'health')
  moveOrphanTasks(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { stepKey?: string; toStepId?: string },
  ) {
    if (!body?.stepKey || !body?.toStepId)
      throw new TeError('template.moveTargetMissing');
    return this.templates.moveDeletedStepTasks(
      req.user.organizationId,
      id,
      body.stepKey,
      body.toStepId,
      webActor(req),
    );
  }

  // ---------------------------------------------------------------------------
  // Checklist Master (Phase 2 S2) — owner / admin / PC edit; checked in the service
  // ---------------------------------------------------------------------------

  @Get('checklists')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async listChecklists(@Req() req: any, @Query('groupId') groupId?: string) {
    return this.checklists.list(
      req.user.organizationId,
      new Date(),
      await this.groups.scope(req.user.organizationId, groupId),
    );
  }

  @Post('checklists')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  createChecklist(@Req() req: any, @Body() body: ChecklistInput) {
    return this.checklists.create(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  @Patch('checklists/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  updateChecklist(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ChecklistInput,
  ) {
    return this.checklists.update(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** One checklist in full: next dates, history, weekly %, change log. */
  @Get('checklists/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  checklistDetail(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('days') days?: string,
  ) {
    return this.checklists.detail(
      req.user.organizationId,
      id,
      Number(days) || 90,
    );
  }

  /** Pause (through a day, or until resumed), resume, stop, skip a day, hand over, duplicate. */
  @Post('checklists/:id/:action')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  checklistAction(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() body: { date?: string | null; toUserId?: string },
  ) {
    const a = [
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    ] as const;
    const date = body?.date || null;
    switch (action) {
      case 'pause':
        return this.checklists.pause(...a, date);
      case 'resume':
        return this.checklists.resume(...a);
      case 'stop':
        return this.checklists.stop(...a, date);
      case 'skip':
        return this.checklists.skipDay(...a, date);
      case 'handover':
        return this.checklists.handover(
          ...a,
          String(body?.toUserId ?? ''),
          date,
        );
      case 'duplicate':
        return this.checklists.duplicate(...a);
      default:
        throw new NotFoundException('Unknown action');
    }
  }

  /** One action on many checklists. */
  @Post('checklists-bulk')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  checklistBulk(@Req() req: any, @Body() body: ChecklistBulkInput) {
    return this.checklists.bulk(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  @Delete('checklists/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  removeChecklist(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.checklists.remove(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
    );
  }

  // ---------------------------------------------------------------------------
  // Delegation + PC follow-up (Phase 2 S3) — owner / admin / manager / PC, checked in the service
  // ---------------------------------------------------------------------------

  @Post('delegations')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async createDelegations(
    @Req() req: any,
    @Body() body: { tasks?: DelegationDraft[]; whatsapp?: boolean },
  ) {
    const org = req.user.organizationId;
    const tasks = Array.isArray(body?.tasks)
      ? await Promise.all(
          body.tasks.map(async (t) => ({
            ...t,
            groupIds: await this.groups.cleanIds(org, t?.groupIds ?? []),
          })),
        )
      : body?.tasks;
    return this.delegations.create(org, req.user.id, req.user.role, {
      tasks,
      whatsapp: body?.whatsapp === true,
      via: 'app',
    });
  }

  /** Nayi date: counted as a date change (delegation colour). */
  @Patch('tasks/:id/due')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  changeDue(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { dueAt?: string; note?: string },
  ) {
    return this.delegations.changeDue(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** PC board: overdue to call, delegation sheet, counts. */
  @Get('follow-up')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async followUp(@Req() req: any, @Query('groupId') groupId?: string) {
    return this.delegations.followUp(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      new Date(),
      await this.groups.scope(req.user.organizationId, groupId),
    );
  }

  /** Remind every late doer: preview by default, send with { send: true }. */
  @Post('follow-up/remind')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  remindOverdue(
    @Req() req: any,
    @Body() body: { userIds?: string[]; send?: boolean },
  ) {
    return this.delegations.remindOverdue(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      {
        userIds: Array.isArray(body?.userIds)
          ? body.userIds.map(String)
          : undefined,
        send: body?.send === true,
      },
    );
  }

  /** Delegation register: done and open, any period, with a tally. */
  @Get('delegations')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async listDelegations(
    @Req() req: any,
    @Query() query: DelegationListQuery & { groupId?: string },
  ) {
    const { groupId, ...rest } = query ?? {};
    return this.delegations.list(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      {
        ...rest,
        scope: await this.groups.scope(req.user.organizationId, groupId),
        limit: rest?.limit ? Number(rest.limit) : undefined,
      },
    );
  }

  /** Change an open delegation (title, description, doer, proof — not the date). */
  @Patch('delegations/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async updateDelegation(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DelegationPatch,
  ) {
    const patch = { ...(body ?? {}) };
    if (patch.groupIds !== undefined)
      patch.groupIds = await this.groups.cleanIds(
        req.user.organizationId,
        patch.groupIds,
      );
    return this.delegations.update(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      patch,
    );
  }

  /** Call off an open delegation (out of the doer's list and the score). */
  @Post('delegations/:id/cancel')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  cancelDelegation(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string },
  ) {
    return this.delegations.cancel(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Doer: Done with a remark (owner's rule) and, if wanted, the next follow-up date. */
  @Post('delegations/:id/done')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  delegationDone(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      remark?: string;
      next?: { dueAt?: string; note?: string } | null;
      proof?: { files?: unknown; number?: unknown };
    },
  ) {
    return this.delegationFlow.done(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Giver: OK a Done, or send it back with a note. */
  @Post('delegations/:id/check')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  checkDelegation(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { ok?: boolean; note?: string },
  ) {
    return this.delegationFlow.check(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Doer: ask for a new date, with why. */
  @Post('delegations/:id/ask-time')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  askDelegationTime(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { dueAt?: string; reason?: string },
  ) {
    return this.delegationFlow.askTime(
      req.user.organizationId,
      req.user.id,
      id,
      body ?? {},
    );
  }

  /** Giver: yes (date moves, counted for the colour) or no to more time. */
  @Post('delegations/:id/ask-time/decide')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  decideDelegationTime(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { ok?: boolean; note?: string },
  ) {
    return this.delegationFlow.decideTime(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Doer: a "how far" update before Done. */
  @Post('delegations/:id/progress')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  delegationProgress(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.delegationFlow.progress(
      req.user.organizationId,
      req.user.id,
      id,
      body ?? {},
    );
  }

  // ---------------------------------------------------------------------------
  // Help Slip v2 (Phase 2 S4)
  // ---------------------------------------------------------------------------

  /** Problem + the doer's own solutions → the solver; the task is "atka" until answered. */
  @Post('tasks/:id/help-slip')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  raiseHelpSlip(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RaiseHelpSlipInput,
  ) {
    return this.helpSlips.raise(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** Solver ticks one solution (or writes their own) → doer is told, task opens. */
  @Post('help-slips/:id/answer')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  answerHelpSlip(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { chosen?: number; note?: string },
  ) {
    return this.helpSlips.answer(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      id,
      body ?? {},
    );
  }

  /** "Meri pichli slips" + what the form needs (categories, solutions count, digest times). */
  @Get('help-slips/mine')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  myHelpSlips(@Req() req: any) {
    return this.helpSlips.mine(req.user.organizationId, req.user.id);
  }

  /** The HELP a doer sent on WhatsApp, to pre-fill the Help Slip form (own drafts only). */
  @Get('wa/help-draft/:taskId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  helpDraft(@Req() req: any, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.waReplies
      .helpDraft(req.user.organizationId, req.user.id, taskId)
      .then((d) => d ?? { problem: '', category: null });
  }

  // ---------------------------------------------------------------------------
  // Worker questions (docs/task-engine-questions-plan.md Q2)
  // ---------------------------------------------------------------------------

  private asker(req: any) {
    return {
      orgId: req.user.organizationId as string,
      userId: req.user.id as string,
      role: req.user.role as string,
    };
  }

  /** What the "Poochho" form needs: switches, people to pick, photo / voice. */
  @Get('questions/options')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  questionOptions(
    @Req() req: any,
    @Query('taskId') taskId?: string,
    @Query('channel') channel?: string,
  ) {
    return this.questions.options(
      this.asker(req),
      taskId || null,
      channel === 'app' ? 'app' : 'web',
    );
  }

  /** Badge numbers: questions waiting for me, answers I have not read. */
  @Get('questions/badge')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  questionBadge(@Req() req: any) {
    return this.questions.badge(this.asker(req));
  }

  /** scope mine (default) · forMe · all (needs the "questions" permission); ?taskId= for a drawer. */
  @Get('questions')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listQuestions(
    @Req() req: any,
    @Query('scope') scope?: string,
    @Query('status') status?: string,
    @Query('taskId') taskId?: string,
  ) {
    return this.questions.list(this.asker(req), {
      scope: scope === 'forMe' || scope === 'all' ? scope : 'mine',
      status:
        status === 'open' || status === 'answered' || status === 'closed'
          ? status
          : undefined,
      taskId: taskId || undefined,
    });
  }

  /** Ask a question on a task (taskId) or a general inquiry (no taskId). */
  @Post('questions')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  askQuestion(@Req() req: any, @Body() body: AskInput) {
    return this.questions.ask(this.asker(req), {
      ...(body ?? {}),
      // WhatsApp asking is set only by the WhatsApp handler, never by this route.
      channel: body?.channel === 'app' ? 'app' : 'web',
    });
  }

  @Get('questions/:id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  getQuestion(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.questions.get(this.asker(req), id);
  }

  @Post('questions/:id/reply')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  replyQuestion(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { body?: string; attachment?: AskInput['attachment'] },
  ) {
    return this.questions.reply(this.asker(req), id, body ?? {});
  }

  @Post('questions/:id/close')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  closeQuestion(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.questions.close(this.asker(req), id);
  }

  // ---------------------------------------------------------------------------
  // Scoreboard (Phase 2 S6)
  // ---------------------------------------------------------------------------

  /** Mera scoreboard: last closed week by default (?week=YYYY-MM-DD for another; ?userId= for owner / manager / PC). */
  @Get('scoreboard/me')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async myScore(
    @Req() req: any,
    @Query('week') week?: string,
    @Query('userId') userId?: string,
  ) {
    const who = await this.overviews.personInScope(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      userId,
    );
    return this.scoreboard.me(req.user.organizationId, who.userId, week);
  }

  /** Ek nazar: the team, worst first (owner / admin / PC; a manager sees their team). */
  @Get('scoreboard/team')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async teamScore(
    @Req() req: any,
    @Query('week') week?: string,
    @Query('groupId') groupId?: string,
  ) {
    return this.scoreboard.team(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      week,
      new Date(),
      await this.groups.scope(req.user.organizationId, groupId),
    );
  }

  /** Sign this week's promise (locked after signing; owner / PC change it with a reason). */
  @Post('scoreboard/commitment')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  signCommitment(
    @Req() req: any,
    @Body()
    body: {
      userId?: string;
      notDonePct?: number | null;
      latePct?: number | null;
      reason?: string;
    },
  ) {
    return this.scoreboard.sign(
      req.user.organizationId,
      req.user.id,
      req.user.role,
      body ?? {},
    );
  }

  private lang(req: any) {
    return this.language.forUser(req.user.organizationId, req.user.id);
  }

  /** The old reason-only "Atka hai" can't skip the solutions Rules setup requires. */
  private async assertOldBlockAllowed(orgId: string) {
    const s = await this.settings.get(orgId);
    if (s.helpSlip.requireSolutions > 0)
      throw new TeError('helpSlip.useNewSlip', {
        n: s.helpSlip.requireSolutions,
      });
  }
}
