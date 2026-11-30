import { Controller, Get, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { RuleWatchService } from './services/rule-watch.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';

/** Rule watch after approval (self-improving rules, Phase C). Same permission as the AI rules screen. */
@Controller('ai/rule-watches')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class AiRuleWatchesController {
  constructor(private readonly watches: RuleWatchService) {}

  @Get()
  list(
    @Request() req: any,
    @Query('verdict') verdict?: string,
    @Query('ruleId') ruleId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.watches.list(req.organizationId, {
      verdict,
      ruleId,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('rules/:ruleId')
  ruleEffect(@Request() req: any, @Param('ruleId') ruleId: string) {
    return this.watches.ruleEffect(req.organizationId, ruleId);
  }

  @Post(':id/check')
  check(@Request() req: any, @Param('id') id: string) {
    return this.watches.checkNow(req.organizationId, id);
  }
}
