import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantBriefService, type BriefPatch, type BriefViewer } from './assistant-brief.service.js';
import { MemberBriefDto, MemberBriefPreviewDto } from './dto/assistant.dto.js';

/**
 * Morning Brief setup per member (brief-and-ai-employees-spec.md Part A). `:userId` = a member id
 * or `me`. Owner / admin: any member; a manager: their own team; a member: their own brief (read,
 * and the order / visibility of built-in sections while the owner allows it).
 */
@Controller('assistant/brief')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantBriefController {
  constructor(private readonly briefs: AssistantBriefService) {}

  private viewer(req: any): BriefViewer {
    return dashboardViewerFromReq(req);
  }

  private target(v: BriefViewer, userId: string): string {
    return userId === 'me' ? v.userId : userId;
  }

  @Get(':userId')
  get(@Req() req: any, @Param('userId') userId: string) {
    const v = this.viewer(req);
    return this.briefs.get(v, this.target(v, userId));
  }

  @Patch(':userId')
  update(@Req() req: any, @Param('userId') userId: string, @Body() body: MemberBriefDto) {
    const v = this.viewer(req);
    return this.briefs.update(v, this.target(v, userId), stripUnsetDtoFields(body) as BriefPatch);
  }

  /** The brief built for this member now; nothing is saved to their thread and no push goes out. */
  @Post(':userId/preview')
  @HttpCode(200)
  preview(@Req() req: any, @Param('userId') userId: string, @Body() body: MemberBriefPreviewDto) {
    const v = this.viewer(req);
    return this.briefs.preview(v, this.target(v, userId), body?.brief);
  }
}
