import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { BusinessRulesService } from './business-rules.service.js';
import { BusinessRulesGenerationService } from './business-rules-generation.service.js';
import { ObjectionIntelligenceEngine } from '../ai/services/objection-intelligence.engine.js';
import { GenerateRuleDto } from './dto/generate-rule.dto.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { UpsertBusinessProfileDto } from './dto/business-profile.dto.js';
import { UpsertNegotiationRuleDto } from './dto/negotiation-rule.dto.js';
import { UpsertObjectionPlaybookDto } from './dto/objection-playbook.dto.js';
import {
  CreatePricingRuleDto,
  UpdatePricingRuleDto,
} from './dto/pricing-rule.dto.js';

import {
  CreateEscalationRuleDto,
  UpdateEscalationRuleDto,
} from './dto/escalation-rule.dto.js';
import {
  CreateCustomIntentDto,
  UpdateCustomIntentDto,
} from './dto/custom-intent.dto.js';

@Controller('v1/business-rules')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class BusinessRulesController {
  constructor(
    private readonly businessRulesService: BusinessRulesService,
    private readonly generationService: BusinessRulesGenerationService,
    @Inject(forwardRef(() => ObjectionIntelligenceEngine))
    private readonly objectionEngine: ObjectionIntelligenceEngine,
  ) {}

  // --- AI Generation ---
  @Post('generate')
  async generateRule(@Req() req: any, @Body() dto: GenerateRuleDto) {
    const orgId = req.user.organizationId;
    return this.generationService.generate(
      orgId,
      dto.type,
      dto.prompt,
      dto.existingContent,
    );
  }

  // --- Business Profile ---
  @Get('profile')
  async getBusinessProfile(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.getBusinessProfile(orgId);
  }

  @Put('profile')
  async upsertBusinessProfile(
    @Req() req: any,
    @Body() dto: UpsertBusinessProfileDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.upsertBusinessProfile(orgId, dto);
  }

  // --- Pricing Rules ---
  @Get('pricing')
  async listPricingRules(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.listPricingRules(orgId);
  }

  @Post('pricing')
  async createPricingRule(@Req() req: any, @Body() dto: CreatePricingRuleDto) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.createPricingRule(orgId, dto);
  }

  @Put('pricing/:id')
  async updatePricingRule(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdatePricingRuleDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.updatePricingRule(orgId, id, dto);
  }

  @Delete('pricing/:id')
  async deletePricingRule(@Req() req: any, @Param('id') id: string) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.deletePricingRule(orgId, id);
  }

  // --- Escalation Rules ---
  @Get('escalation')
  async listEscalationRules(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.listEscalationRules(orgId);
  }

  @Post('escalation')
  async createEscalationRule(
    @Req() req: any,
    @Body() dto: CreateEscalationRuleDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.createEscalationRule(orgId, dto);
  }

  @Put('escalation/:id')
  async updateEscalationRule(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateEscalationRuleDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.updateEscalationRule(orgId, id, dto);
  }

  @Delete('escalation/:id')
  async deleteEscalationRule(@Req() req: any, @Param('id') id: string) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.deleteEscalationRule(orgId, id);
  }

  @Get('negotiation')
  async getNegotiationRule(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.getNegotiationRule(orgId);
  }

  @Put('negotiation')
  async upsertNegotiationRule(
    @Req() req: any,
    @Body() dto: UpsertNegotiationRuleDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.upsertNegotiationRule(orgId, dto);
  }

  // --- Objection Playbooks ---
  @Get('playbooks')
  async listObjectionPlaybooks(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.listObjectionPlaybooks(orgId);
  }

  @Put('playbooks')
  async upsertObjectionPlaybook(
    @Req() req: any,
    @Body() dto: UpsertObjectionPlaybookDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.upsertObjectionPlaybook(orgId, dto);
  }

  @Delete('playbooks/:id')
  async deleteObjectionPlaybook(@Req() req: any, @Param('id') id: string) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.deleteObjectionPlaybook(orgId, id);
  }

  // --- Custom Intents ---
  @Get('custom-intents')
  async listCustomIntents(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.listCustomIntents(orgId);
  }

  @Post('custom-intents')
  async createCustomIntent(
    @Req() req: any,
    @Body() dto: CreateCustomIntentDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.createCustomIntent(orgId, dto);
  }

  @Put('custom-intents/:id')
  async updateCustomIntent(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateCustomIntentDto,
  ) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.updateCustomIntent(orgId, id, dto);
  }

  @Delete('custom-intents/:id')
  async deleteCustomIntent(@Req() req: any, @Param('id') id: string) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.deleteCustomIntent(orgId, id);
  }

  @Post('custom-intents/seed')
  async seedCustomIntents(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.businessRulesService.seedCustomIntents(orgId);
  }

  @Post('custom-intents/test')
  async testCustomIntent(@Req() req: any, @Body('text') text: string) {
    const orgId = req.user.organizationId;
    return this.objectionEngine.testCustomIntent(orgId, text);
  }
}
