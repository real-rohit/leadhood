import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import type { LearningActor, TeachInput } from './contracts.js';
import {
  BrainSaveDto,
  BrainTestDto,
  BrainTextDto,
  BriefingEditDto,
  ApproveDto,
  DeferDto,
  LearningSettingsDto,
  MapLegacyDto,
  ReasonDto,
  ResolveConflictDto,
  RolloutDto,
  TeachDto,
} from './dto/learning.dto.js';
import { LearningBriefingEditorService } from './learning-briefing-editor.service.js';
import { LearningCandidatesService } from './learning-candidates.service.js';
import { LearningLegacyService } from './learning-legacy.service.js';
import { LearningSettingsService } from './learning-settings.service.js';
import { LearningStatsService } from './learning-stats.service.js';
import { LearningVersionsService } from './learning-versions.service.js';

const list = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** A person in the web app: owner kind for the owner, staff for everyone else. */
export function learningActorFromReq(req: any): LearningActor {
  const v = dashboardViewerFromReq(req);
  return {
    organizationId: v.organizationId,
    userId: v.userId ?? null,
    role: v.role,
    kind: v.role === 'owner' ? 'owner' : 'staff',
  };
}

/**
 * Governed learning (chat brain v3 P9): teach, what it knows, approvals, versions. Org from the session.
 * The owner screens are P10; the same actions are on MCP (mcp-learning.tools.ts).
 */
@Controller('learning')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class LearningController {
  constructor(
    private readonly candidates: LearningCandidatesService,
    private readonly versions: LearningVersionsService,
    private readonly settings: LearningSettingsService,
    private readonly legacy: LearningLegacyService,
    private readonly stats: LearningStatsService,
    private readonly briefing: LearningBriefingEditorService,
  ) {}

  /** F5: the brain's text (briefing, handbook, facts, limits, team contacts), pending version, history. */
  @Get('briefing')
  briefingGet(@Req() req: any) {
    return this.briefing.get(learningActorFromReq(req));
  }

  @Post('briefing/preview')
  briefingPreview(@Req() req: any, @Body() dto: BrainTextDto) {
    return this.briefing.preview(learningActorFromReq(req), stripUnsetDtoFields(dto) as any);
  }

  /** Save = a new agent version (draft, shadow or live), never an in-place change. */
  @Post('briefing')
  briefingSave(@Req() req: any, @Body() dto: BrainSaveDto) {
    return this.briefing.save(learningActorFromReq(req), stripUnsetDtoFields(dto) as any);
  }

  @Post('briefing/:id/go-live')
  briefingGoLive(@Req() req: any, @Param('id') id: string, @Body() dto: RolloutDto) {
    return this.briefing.goLive(learningActorFromReq(req), id, dto?.percent ?? 100);
  }

  @Post('briefing/:id/test')
  briefingTest(@Req() req: any, @Param('id') id: string, @Body() dto: BrainTestDto) {
    return this.briefing.test(learningActorFromReq(req), id, {
      limit: dto.limit,
      budgetUsd: dto.budgetUsd,
      estimateOnly: dto.estimateOnly === true,
    });
  }

  /** Propose an exact briefing / handbook text change for approval (a `briefing_edit` candidate). */
  @Post('briefing-edits')
  briefingEdit(@Req() req: any, @Body() dto: BriefingEditDto) {
    return this.candidates.proposeBriefingEdit(learningActorFromReq(req), dto);
  }

  /**
   * P10 (owner screens): is training switched on, the settings, and what this person may do. The
   * flags mirror the service checks (settings owner only; rollback / rollout owner or admin; deciding
   * per tier, see `whoCanApprove` on each change).
   */
  @Get('status')
  async status(@Req() req: any) {
    const actor = learningActorFromReq(req);
    const [on, settings] = await Promise.all([
      this.candidates.isOn(actor.organizationId),
      this.settings.get(actor.organizationId),
    ]);
    const owner = actor.role === 'owner';
    const ownerOrAdmin = owner || actor.role === 'admin';
    return {
      on,
      settings,
      role: actor.role,
      can: {
        teach: actor.kind !== 'ai',
        editSettings: owner,
        manageVersions: ownerOrAdmin,
        decideOwnerItems: owner,
        decideAdminItems: ownerOrAdmin,
      },
    };
  }

  @Get('settings')
  getSettings(@Req() req: any) {
    return this.settings.get(learningActorFromReq(req).organizationId);
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: LearningSettingsDto) {
    return this.settings.update(
      learningActorFromReq(req),
      stripUnsetDtoFields(dto),
    );
  }

  @Post('teach/preview')
  preview(@Req() req: any, @Body() dto: TeachDto) {
    return this.candidates.preview(
      learningActorFromReq(req),
      dto as unknown as TeachInput,
    );
  }

  @Post('teach')
  teach(@Req() req: any, @Body() dto: TeachDto) {
    return this.candidates.teach(
      learningActorFromReq(req),
      dto as unknown as TeachInput,
    );
  }

  @Get('candidates')
  candidatesList(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('source') source?: string,
    @Query('limit') limit?: string,
  ) {
    return this.candidates.listCandidates(
      learningActorFromReq(req).organizationId,
      {
        status: list(status),
        source: source || undefined,
        limit: limit ? Number(limit) : undefined,
      },
    );
  }

  @Get('candidates/:id')
  candidate(@Req() req: any, @Param('id') id: string) {
    return this.candidates.getCandidate(
      learningActorFromReq(req).organizationId,
      id,
    );
  }

  @Post('candidates/:id/approve')
  approve(@Req() req: any, @Param('id') id: string, @Body() dto: ApproveDto) {
    return this.candidates.approve(
      learningActorFromReq(req),
      id,
      stripUnsetDtoFields(dto),
    );
  }

  @Post('candidates/:id/reject')
  reject(@Req() req: any, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.candidates.reject(
      learningActorFromReq(req),
      id,
      dto?.reason ?? null,
    );
  }

  @Post('candidates/:id/defer')
  defer(@Req() req: any, @Param('id') id: string, @Body() dto: DeferDto) {
    return this.candidates.defer(learningActorFromReq(req), id, dto ?? {});
  }

  @Get('playbook')
  playbook(@Req() req: any) {
    return this.candidates.listPlaybook(
      learningActorFromReq(req).organizationId,
    );
  }

  @Post('playbook/:id/retire')
  retire(@Req() req: any, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.candidates.retireItem(
      learningActorFromReq(req),
      id,
      dto?.reason ?? null,
    );
  }

  @Get('conflicts')
  conflicts(@Req() req: any, @Query('status') status?: string) {
    return this.candidates.listConflicts(
      learningActorFromReq(req).organizationId,
      status || 'open',
    );
  }

  @Post('conflicts/:id/resolve')
  resolve(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: ResolveConflictDto,
  ) {
    return this.candidates.resolveConflict(
      learningActorFromReq(req),
      id,
      dto.decision,
      {
        retireItemId: dto.retireItemId ?? null,
      },
    );
  }

  @Get('versions')
  versionsList(@Req() req: any, @Query('limit') limit?: string) {
    return this.versions.list(
      learningActorFromReq(req).organizationId,
      limit ? Number(limit) : 50,
    );
  }

  /** P10: ledger counts per version for "How it is doing" (read-only). */
  @Get('versions/stats')
  versionStats(@Req() req: any) {
    return this.stats.versionStats(learningActorFromReq(req).organizationId);
  }

  @Get('versions/:id')
  version(@Req() req: any, @Param('id') id: string) {
    return this.versions.get(learningActorFromReq(req).organizationId, id);
  }

  @Post('versions/:id/rollback')
  rollback(@Req() req: any, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.versions.rollback(
      learningActorFromReq(req),
      id,
      dto?.reason ?? null,
    );
  }

  @Post('versions/:id/promote')
  promote(@Req() req: any, @Param('id') id: string, @Body() dto: RolloutDto) {
    return this.versions.promoteShadow(
      learningActorFromReq(req),
      id,
      dto?.percent ?? 100,
    );
  }

  @Post('versions/live/rollout')
  rollout(@Req() req: any, @Body() dto: RolloutDto) {
    return this.versions.setRollout(learningActorFromReq(req), dto.percent);
  }

  @Post('legacy/map')
  mapLegacy(@Req() req: any, @Body() dto: MapLegacyDto) {
    return this.legacy.mapReviews(learningActorFromReq(req), dto ?? {});
  }
}
