import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { KnowledgeSourcesService } from './knowledge-sources.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import {
  CreateTestimonialDto,
  UpdateTestimonialDto,
} from './dto/testimonial.dto.js';
import {
  CreateCaseStudyDto,
  UpdateCaseStudyDto,
} from './dto/case-study.dto.js';
import {
  CreateBattlecardDto,
  UpdateBattlecardDto,
} from './dto/battlecard.dto.js';

@Controller('v1/knowledge-sources')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class KnowledgeSourcesController {
  constructor(
    private readonly knowledgeSourcesService: KnowledgeSourcesService,
  ) {}

  // Testimonials
  @Get('testimonials')
  async getTestimonials(@Req() req: any) {
    return this.knowledgeSourcesService.getTestimonials(
      req.user.organizationId,
    );
  }

  @Post('testimonials')
  async createTestimonial(@Req() req: any, @Body() dto: CreateTestimonialDto) {
    return this.knowledgeSourcesService.createTestimonial(
      req.user.organizationId,
      dto,
    );
  }

  @Put('testimonials/:id')
  async updateTestimonial(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateTestimonialDto,
  ) {
    return this.knowledgeSourcesService.updateTestimonial(
      req.user.organizationId,
      id,
      dto,
    );
  }

  @Delete('testimonials/:id')
  async deleteTestimonial(@Req() req: any, @Param('id') id: string) {
    return this.knowledgeSourcesService.deleteTestimonial(
      req.user.organizationId,
      id,
    );
  }

  // Case Studies
  @Get('case-studies')
  async getCaseStudies(@Req() req: any) {
    return this.knowledgeSourcesService.getCaseStudies(req.user.organizationId);
  }

  @Post('case-studies')
  async createCaseStudy(@Req() req: any, @Body() dto: CreateCaseStudyDto) {
    return this.knowledgeSourcesService.createCaseStudy(
      req.user.organizationId,
      dto,
    );
  }

  @Put('case-studies/:id')
  async updateCaseStudy(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateCaseStudyDto,
  ) {
    return this.knowledgeSourcesService.updateCaseStudy(
      req.user.organizationId,
      id,
      dto,
    );
  }

  @Delete('case-studies/:id')
  async deleteCaseStudy(@Req() req: any, @Param('id') id: string) {
    return this.knowledgeSourcesService.deleteCaseStudy(
      req.user.organizationId,
      id,
    );
  }

  // Battlecards
  @Get('battlecards')
  async getBattlecards(@Req() req: any) {
    return this.knowledgeSourcesService.getBattlecards(req.user.organizationId);
  }

  @Post('battlecards')
  async createBattlecard(@Req() req: any, @Body() dto: CreateBattlecardDto) {
    return this.knowledgeSourcesService.createBattlecard(
      req.user.organizationId,
      dto,
    );
  }

  @Put('battlecards/:id')
  async updateBattlecard(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateBattlecardDto,
  ) {
    return this.knowledgeSourcesService.updateBattlecard(
      req.user.organizationId,
      id,
      dto,
    );
  }

  @Delete('battlecards/:id')
  async deleteBattlecard(@Req() req: any, @Param('id') id: string) {
    return this.knowledgeSourcesService.deleteBattlecard(
      req.user.organizationId,
      id,
    );
  }

  // Re-embed all knowledge records with current embedding model
  @Post('reembed-all')
  async reembedAll(@Req() req: any) {
    return this.knowledgeSourcesService.reembedAll(req.user.organizationId);
  }
}
