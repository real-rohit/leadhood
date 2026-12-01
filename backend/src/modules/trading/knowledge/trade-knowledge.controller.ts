import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { TradeKnowledgeService, type KnowledgeInput } from './trade-knowledge.service.js';

const MANAGERS = ['owner', 'admin'];

/** Only owners / admins approve what the bot may say: others' edits stay unapproved. */
export function stripApproval(input: KnowledgeInput, role: string): KnowledgeInput {
  if (MANAGERS.includes(role)) return input;
  const { approved: _a, ...rest } = input ?? {};
  return { ...rest, ...(Array.isArray(rest.faq) ? { faq: rest.faq.map((f) => ({ ...f, approved: false })) } : {}) };
}

/** Stone Gyaan + Rate Index routes (/trading/...). */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeKnowledgeController {
  constructor(private readonly knowledge: TradeKnowledgeService) {}

  @Get('knowledge')
  list(@CurrentUser('organizationId') orgId: string, @Query() q: { q?: string; approved?: string; limit?: string }) {
    return this.knowledge.list(orgId, { q: q.q, approved: q.approved === 'true' ? true : q.approved === 'false' ? false : undefined, limit: Number(q.limit) || undefined });
  }

  @Post('knowledge')
  @HttpCode(200)
  upsert(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Body() body: KnowledgeInput) {
    return this.knowledge.upsert(orgId, stripApproval(body ?? {}, role));
  }

  @Patch('knowledge/:id')
  patch(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: KnowledgeInput) {
    return this.knowledge.patch(orgId, id, stripApproval(body ?? {}, role));
  }

  @Post('knowledge/:id/faq/:index/approve')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  approveFaq(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() body: { approved?: boolean },
  ) {
    return this.knowledge.setFaqApproved(orgId, id, index, body?.approved !== false);
  }

  @Get('rate-index')
  rateIndex(@CurrentUser('organizationId') orgId: string, @Query() q: { material?: string; city?: string }) {
    return this.knowledge.rateIndex(orgId, q ?? {});
  }
}
