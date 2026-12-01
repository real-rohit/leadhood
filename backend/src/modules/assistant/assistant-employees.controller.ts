import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantEmployeeRunnerService } from './assistant-employee-runner.service.js';
import {
  AssistantEmployeesService,
  type EmployeeViewer,
} from './assistant-employees.service.js';
import {
  CreateEmployeeDto,
  EmployeeDiaryQueryDto,
  EmployeeHoldDecisionDto,
  EmployeeHoldsQueryDto,
  EmployeeStopDto,
  EmployeeMessageDto,
  EmployeeReportsQueryDto,
  EmployeeThreadQueryDto,
  RunEmployeeDutyDto,
  UpdateEmployeeDto,
  EmployeePreviewDto,
  UpdateEmployeeGrantsDto,
  EmployeeBatchDecisionDto,
  EmployeeJournalQueryDto,
  UpdateEmployeeBudgetDto,
  UpdateEmployeeMemoryDto,
  RestoreEmployeeMemoryDto,
  UpdateSendGuardDto,
  DecidePromotionDto,
  ReviewSampleDto,
} from './dto/assistant-employees.dto.js';
import { AssistantEmployeesV2Service } from './assistant-employees-v2.service.js';
import { AssistantHistoryService } from './assistant-history.service.js';
import { withHumanAction } from '../mcp/mcp-call-context.js';

/**
 * AI Employees (docs/ai-agent/brief-and-ai-employees-spec.md, Part B).
 * Setup routes: owner / admin. Thread routes: the people an employee reports to or looks after.
 */
@Controller('assistant/employees')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantEmployeesController {
  constructor(
    private readonly employees: AssistantEmployeesService,
    private readonly runner: AssistantEmployeeRunnerService,
    private readonly v2: AssistantEmployeesV2Service,
    // Undo lives here (AssistantModule): the runner in AssistantCoreModule cannot reach it.
    private readonly history: AssistantHistoryService,
  ) {}

  private async undo(req: any, target: { rowId?: string; runId?: string }) {
    const viewer = this.viewer(req);
    await this.v2.assertOn(viewer.organizationId);
    return this.history.undoEmployee(viewer, target);
  }

  private viewer(req: any): EmployeeViewer {
    const v = dashboardViewerFromReq(req);
    return { ...v, permissions: req.membership?.permissions ?? [] };
  }

  /* ----- setup (owner / admin) ----- */

  @Get()
  list(@Req() req: any) {
    return this.employees.list(this.viewer(req));
  }

  @Get('templates')
  templates(@Req() req: any) {
    this.employees.assertManager(this.viewer(req));
    return this.employees.templates();
  }

  @Get('people')
  people(@Req() req: any) {
    return this.employees.people(this.viewer(req));
  }

  /* ----- a person's AI team (anyone it works with) ----- */

  @Get('team')
  team(@Req() req: any) {
    return this.employees.team(this.viewer(req));
  }

  @Get('reports')
  reports(@Req() req: any, @Query() q: EmployeeReportsQueryDto) {
    return this.employees.reports(this.viewer(req), {
      employeeId: q.employeeId ?? null,
      limit: q.limit,
    });
  }

  /* ----- v2: kill switch, approvals, undo (static paths before :id) ----- */

  @Post('stop-all')
  @HttpCode(200)
  stopAll(@Req() req: any, @Body() dto: EmployeeStopDto) {
    return this.runner.stopAll(this.viewer(req), dto.employeeId ?? null);
  }

  @Post('resume-all')
  @HttpCode(200)
  resumeAll(@Req() req: any, @Body() dto: EmployeeStopDto) {
    return this.runner.resumeAll(this.viewer(req), dto.employeeId ?? null);
  }

  @Get('holds')
  holds(@Req() req: any, @Query() q: EmployeeHoldsQueryDto) {
    return this.v2.listHolds(this.viewer(req), {
      status: q.status ?? null,
      employeeId: q.employeeId ?? null,
    });
  }

  @Post('holds/:holdId/decide')
  @HttpCode(200)
  decide(
    @Req() req: any,
    @Param('holdId') holdId: string,
    @Body() dto: EmployeeHoldDecisionDto,
  ) {
    const decision =
      dto.action === 'approve'
        ? {
            action: 'approve' as const,
            editedArgs: dto.editedArgs,
            alwaysAllow: dto.alwaysAllow,
            note: dto.note,
          }
        : { action: 'reject' as const, note: dto.note };
    return this.runner.decideHold(this.viewer(req), holdId, decision);
  }

  @Post('journal/:rowId/undo')
  @HttpCode(200)
  undoRow(@Req() req: any, @Param('rowId') rowId: string) {
    return this.undo(req, { rowId });
  }

  @Post('runs/:runId/undo')
  @HttpCode(200)
  undoRun(@Req() req: any, @Param('runId') runId: string) {
    return this.undo(req, { runId });
  }

  @Post('wakeups/:wakeupId/cancel')
  @HttpCode(200)
  cancelWakeup(@Req() req: any, @Param('wakeupId') wakeupId: string) {
    return this.runner.cancelWakeup(this.viewer(req), wakeupId);
  }

  /* ----- v2 (WS5): status, presets, preview, batch decide, run steps, memory, send guard, numbers ----- */

  @Get('v2/status')
  v2Status(@Req() req: any) {
    return this.v2.status(this.viewer(req));
  }

  @Get('v2/summaries')
  v2Summaries(@Req() req: any) {
    return this.v2.v2Summaries(this.viewer(req));
  }

  @Get('presets')
  async presets(@Req() req: any) {
    const viewer = this.viewer(req);
    this.employees.assertManager(viewer);
    await this.v2.assertOn(viewer.organizationId);
    return this.v2.presets();
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Req() req: any, @Body() dto: EmployeePreviewDto) {
    return this.v2.preview(this.viewer(req), stripUnsetDtoFields(dto));
  }

  @Post('holds/decide-batch')
  @HttpCode(200)
  decideBatch(@Req() req: any, @Body() dto: EmployeeBatchDecisionDto) {
    return this.v2.decideBatch(this.viewer(req), dto.items);
  }

  @Get('holds/:holdId')
  hold(@Req() req: any, @Param('holdId') holdId: string) {
    return this.v2.getHold(this.viewer(req), holdId);
  }

  @Get('runs/:runId')
  runDetail(@Req() req: any, @Param('runId') runId: string) {
    return this.v2.run(this.viewer(req), runId);
  }

  @Patch('memory/:memoryId')
  updateMemory(
    @Req() req: any,
    @Param('memoryId') memoryId: string,
    @Body() dto: UpdateEmployeeMemoryDto,
  ) {
    return this.v2.updateMemory(this.viewer(req), memoryId, dto.text);
  }

  @Delete('memory/:memoryId')
  deleteMemory(@Req() req: any, @Param('memoryId') memoryId: string) {
    return this.v2.deleteMemory(this.viewer(req), memoryId);
  }

  @Get('memory/:memoryId/versions')
  memoryVersions(@Req() req: any, @Param('memoryId') memoryId: string) {
    return this.v2.memoryVersions(this.viewer(req), memoryId);
  }

  @Post('memory/:memoryId/restore')
  @HttpCode(200)
  restoreMemory(
    @Req() req: any,
    @Param('memoryId') memoryId: string,
    @Body() dto: RestoreEmployeeMemoryDto,
  ) {
    return this.v2.restoreMemory(this.viewer(req), memoryId, dto.version);
  }

  @Post('memory/:memoryId/trust')
  @HttpCode(200)
  trustMemory(@Req() req: any, @Param('memoryId') memoryId: string) {
    return this.v2.trustMemory(this.viewer(req), memoryId);
  }

  @Post('promotions/:promotionId/decide')
  @HttpCode(200)
  decidePromotion(
    @Req() req: any,
    @Param('promotionId') promotionId: string,
    @Body() dto: DecidePromotionDto,
  ) {
    return this.v2.decidePromotion(this.viewer(req), promotionId, dto.accept);
  }

  @Post('weekly-sample/:rowId/review')
  @HttpCode(200)
  reviewSample(
    @Req() req: any,
    @Param('rowId') rowId: string,
    @Body() dto: ReviewSampleDto,
  ) {
    return this.v2.reviewSample(this.viewer(req), rowId, dto.verdict);
  }

  @Get('daily-digest')
  dailyDigest(@Req() req: any, @Query() q: EmployeeDiaryQueryDto) {
    return this.v2.dailyDigest(this.viewer(req), q.date ?? null);
  }

  @Get('send-guard')
  sendGuard(@Req() req: any) {
    const viewer = this.viewer(req);
    this.employees.assertManager(viewer);
    return this.v2.sendGuard(viewer);
  }

  @Patch('send-guard')
  updateSendGuard(@Req() req: any, @Body() dto: UpdateSendGuardDto) {
    return this.v2.updateSendGuard(this.viewer(req), stripUnsetDtoFields(dto));
  }

  @Get('number-health')
  numberHealth(@Req() req: any) {
    return this.v2.numbers(this.viewer(req));
  }

  @Post('number-health/:instanceId/resume')
  @HttpCode(200)
  resumeNumber(@Req() req: any, @Param('instanceId') instanceId: string) {
    return this.v2.resumeNumber(this.viewer(req), instanceId);
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreateEmployeeDto) {
    const body = stripUnsetDtoFields(dto) as unknown as Record<string, unknown>;
    // A hire into probation (default preset watcher); refused while the org switch is off.
    return this.v2.createEmployee(this.viewer(req), body);
  }

  @Get(':id')
  get(@Req() req: any, @Param('id') id: string) {
    return this.employees.get(this.viewer(req), id);
  }

  @Patch(':id')
  update(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employees.update(
      this.viewer(req),
      id,
      stripUnsetDtoFields(dto) as unknown as Record<string, unknown>,
    );
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(@Req() req: any, @Param('id') id: string) {
    return this.employees.setStatus(this.viewer(req), id, 'paused');
  }

  @Post(':id/resume')
  @HttpCode(200)
  resume(@Req() req: any, @Param('id') id: string) {
    return this.employees.setStatus(this.viewer(req), id, 'active');
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.employees.remove(this.viewer(req), id);
  }

  @Post(':id/run')
  @HttpCode(200)
  run(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: RunEmployeeDutyDto,
  ) {
    return this.runner.runDuty(this.viewer(req), id, {
      dutyId: dto.dutyId ?? null,
      kind: dto.kind ?? null,
      text: dto.text ?? null,
    });
  }

  @Get(':id/wakeups')
  wakeups(@Req() req: any, @Param('id') id: string) {
    return this.runner.wakeups(this.viewer(req), id);
  }

  @Get(':id/diary')
  diary(
    @Req() req: any,
    @Param('id') id: string,
    @Query() q: EmployeeDiaryQueryDto,
  ) {
    return this.runner.diary(this.viewer(req), id, q.date ?? null);
  }

  @Get(':id/runs')
  runs(@Req() req: any, @Param('id') id: string) {
    return this.runner.runs(this.viewer(req), id);
  }

  @Get(':id/grants')
  grants(@Req() req: any, @Param('id') id: string) {
    return this.v2.grants(this.viewer(req), id);
  }

  @Put(':id/grants')
  updateGrants(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeGrantsDto,
  ) {
    return this.v2.updateGrants(this.viewer(req), id, stripUnsetDtoFields(dto));
  }

  @Delete(':id/grants/:grantId')
  revokeGrant(
    @Req() req: any,
    @Param('id') id: string,
    @Param('grantId') grantId: string,
  ) {
    return this.v2.revokeGrant(this.viewer(req), id, grantId);
  }

  @Get(':id/probation')
  probation(@Req() req: any, @Param('id') id: string) {
    return this.v2.probation(this.viewer(req), id);
  }

  @Post(':id/make-live')
  @HttpCode(200)
  makeLive(@Req() req: any, @Param('id') id: string) {
    return this.v2.makeLive(this.viewer(req), id);
  }

  @Post(':id/extend-probation')
  @HttpCode(200)
  extendProbation(@Req() req: any, @Param('id') id: string) {
    return this.v2.extendProbation(this.viewer(req), id);
  }

  @Get(':id/journal')
  journal(
    @Req() req: any,
    @Param('id') id: string,
    @Query() q: EmployeeJournalQueryDto,
  ) {
    return this.v2.journalList(this.viewer(req), id, {
      cursor: q.cursor ?? null,
      kind: q.kind ?? null,
      limit: q.limit,
    });
  }

  @Get(':id/budget')
  budget(@Req() req: any, @Param('id') id: string) {
    return this.v2.getBudget(this.viewer(req), id);
  }

  @Patch(':id/budget')
  updateBudget(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeBudgetDto,
  ) {
    return this.v2.updateBudget(this.viewer(req), id, stripUnsetDtoFields(dto));
  }

  @Get(':id/promotions')
  promotions(@Req() req: any, @Param('id') id: string) {
    return this.v2.promotions(this.viewer(req), id);
  }

  @Get(':id/weekly-sample')
  weeklySample(@Req() req: any, @Param('id') id: string) {
    return this.v2.weeklySample(this.viewer(req), id);
  }

  @Get(':id/subscription-stats')
  subscriptionStats(@Req() req: any, @Param('id') id: string) {
    return this.v2.subscriptionStats(this.viewer(req), id);
  }

  @Get(':id/memory')
  memory(@Req() req: any, @Param('id') id: string) {
    return this.v2.listMemory(this.viewer(req), id);
  }

  /* ----- threads ----- */

  @Get(':id/thread')
  thread(
    @Req() req: any,
    @Param('id') id: string,
    @Query() q: EmployeeThreadQueryDto,
  ) {
    return this.employees.thread(this.viewer(req), id, {
      before: q.before ?? null,
      limit: q.limit,
      withUserId: q.userId ?? null,
    });
  }

  @Post(':id/messages')
  @HttpCode(200)
  message(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: EmployeeMessageDto,
  ) {
    return this.runner.chat(this.viewer(req), id, dto.text);
  }

  @Post(':id/confirm/:actionId')
  @HttpCode(200)
  confirm(
    @Req() req: any,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
  ) {
    const viewer = this.viewer(req);
    // The approver's own Approve tap on a hold card in the thread: the server-seen human action.
    return withHumanAction(viewer.userId, () =>
      this.runner.confirm(viewer, id, actionId),
    );
  }

  @Post(':id/cancel/:actionId')
  @HttpCode(200)
  cancel(
    @Req() req: any,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
  ) {
    return this.runner.cancel(this.viewer(req), id, actionId);
  }
}
