import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { LeadStagesService } from './lead-stages.service.js';
import { StageProgressionService } from './stage-progression.service.js';
import {
  CreateLeadStageDto,
  UpdateLeadStageDto,
  ReorderStagesDto,
  CreateStageProgressionRuleDto,
  UpdateStageProgressionRuleDto,
  SeedStageProgressionRulesDto,
} from './dto/lead-stages.dto.js';

@Controller('lead-stages')
// Reads are open to every member (pickers, boards); changing the pipeline is owner / admin / manager.
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class LeadStagesController {
  constructor(
    private readonly leadStagesService: LeadStagesService,
    private readonly stageProgression: StageProgressionService,
  ) {}

  @Get()
  async findAll(@CurrentUser('organizationId') orgId: string) {
    return this.leadStagesService.findAll(orgId);
  }

  @Post()
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateLeadStageDto,
  ) {
    const stage = await this.leadStagesService.create(orgId, dto);
    const slug = stage.slug || '';
    if (
      slug === 'photos_price_shared' ||
      slug === 'interested_follow_up' ||
      slug === 'requirement_collected' ||
      slug === 'visit_video_call_scheduled'
    ) {
      await this.stageProgression.seedRulesForOrganization(orgId, {
        includeMarbleTemplate: true,
      });
    } else if (
      slug === 'ready_to_buy_on_call' ||
      slug === 'ready_to_visit_factory'
    ) {
      await this.stageProgression.seedRulesForOrganization(orgId, {
        includeStoneTemplate: true,
      });
    }
    return stage;
  }

  @Put('reorder')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async reorder(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: ReorderStagesDto,
  ) {
    return this.leadStagesService.reorder(orgId, dto.stages);
  }

  /** §10bb: per stage, last 7 days — automatic moves out / in, and moves blocked by exit criteria. */
  @Get('progression-stats')
  async progressionStats(@CurrentUser('organizationId') orgId: string) {
    return this.stageProgression.progressionStats(orgId);
  }

  @Get('progression-rules')
  async listProgressionRules(@CurrentUser('organizationId') orgId: string) {
    return this.stageProgression.listRules(orgId);
  }

  @Post('progression-rules')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  @HttpCode(HttpStatus.CREATED)
  async createProgressionRule(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateStageProgressionRuleDto,
  ) {
    return this.stageProgression.createRule(orgId, {
      ...dto,
      config: dto.config,
    });
  }

  @Post('progression-rules/seed')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async seedProgressionRules(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: SeedStageProgressionRulesDto,
  ) {
    return this.stageProgression.seedRulesForOrganization(orgId, {
      includeStoneTemplate: dto.includeStoneTemplate,
      includeMarbleTemplate: dto.includeMarbleTemplate,
    });
  }

  @Put('progression-rules/:id')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async updateProgressionRule(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateStageProgressionRuleDto,
  ) {
    const updated = await this.stageProgression.updateRule(orgId, id, {
      ...dto,
      config: dto.config,
    });
    if (!updated) throw new NotFoundException('Progression rule not found');
    return updated;
  }

  @Delete('progression-rules/:id')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async disableProgressionRule(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    const updated = await this.stageProgression.disableRule(orgId, id);
    if (!updated) throw new NotFoundException('Progression rule not found');
    return updated;
  }

  @Put(':id')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateLeadStageDto,
  ) {
    return this.leadStagesService.update(orgId, id, dto);
  }

  @Delete(':id')
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  async remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
  ) {
    return this.leadStagesService.remove(orgId, id);
  }
}
