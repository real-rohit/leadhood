import {
  Body,
  Controller,
  Get,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { stripUnsetDtoFields } from '../../../shared/utils/defined-only.util.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import {
  BrainV3SettingsService,
  assertCanManageBrainV3,
  type BrainV3SettingsPatch,
} from './brain-v3-settings.service.js';
import { BrainV3SettingsDto } from './dto/brain-v3-settings.dto.js';

/** Chat brain v3 (P4): Settings → AI → Chat brain v3. Org from the session only. */
@Controller('ai/brain-v3')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BrainV3Controller {
  constructor(private readonly settings: BrainV3SettingsService) {}

  @Get('settings')
  get(@Req() req: any) {
    return this.settings.get(dashboardViewerFromReq(req).organizationId);
  }

  @Patch('settings')
  update(@Req() req: any, @Body() dto: BrainV3SettingsDto) {
    const v = dashboardViewerFromReq(req);
    return this.settings.update(
      v.organizationId,
      v.role,
      stripUnsetDtoFields(dto) as BrainV3SettingsPatch,
    );
  }

  /** Recent v3 turns with their decision trace (owner / admin: the trace shows drafts and costs). */
  @Get('turns')
  turns(
    @Req() req: any,
    @Query('conversationId') conversationId?: string,
    @Query('mode') mode?: string,
    @Query('limit') limit?: string,
  ) {
    const v = dashboardViewerFromReq(req);
    assertCanManageBrainV3(v.role, 'read');
    return this.settings.turns(v.organizationId, {
      conversationId,
      mode,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
