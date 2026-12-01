import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import {
  canAccessAssignedUser,
  isAgent,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  UpsertWorkTargetsDto,
  WorkTargetQueryDto,
} from './dto/work-targets.dto.js';
import {
  resolveWorkTargetPeriod,
  WorkTargetsService,
} from './work-targets.service.js';

@Controller('work-targets')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@RequireRole('owner', 'admin', 'manager', 'agent')
export class WorkTargetsController {
  constructor(
    private readonly workTargetsService: WorkTargetsService,
    private readonly databaseService: DatabaseService,
  ) {}

  @Get('me')
  async getMine(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: WorkTargetQueryDto,
  ) {
    const periodType = query.periodType || 'day';
    const { periodStart } = resolveWorkTargetPeriod(periodType, query.from);
    return this.workTargetsService.listTargets(req.organizationId, {
      periodType,
      periodStart,
      userId: req.user!.id,
    });
  }

  @Put('me')
  async upsertMine(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: UpsertWorkTargetsDto,
  ) {
    return this.workTargetsService.upsertTargets(
      req.organizationId,
      req.user!.id,
      req.user!.id,
      body,
    );
  }

  @Get('progress')
  async getProgress(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: WorkTargetQueryDto,
  ) {
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    let targetUserId = query.userId;
    const periodType = query.periodType || 'day';

    if (isAgent(role)) {
      if (targetUserId && targetUserId !== userId) {
        throw new ForbiddenException('Agents may only view their own targets');
      }
      targetUserId = userId;
    }

    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      req.organizationId,
      { userId, role },
    );
    if (
      targetUserId &&
      !canAccessAssignedUser(teamScope, targetUserId)
    ) {
      throw new ForbiddenException('You may only view targets for your team');
    }

    const result = await this.workTargetsService.getProgress(
      req.organizationId,
      {
        periodType,
        from: query.from,
        userId: targetUserId,
      },
    );

    if (!teamScope.unrestricted && !targetUserId && Array.isArray(result?.agents)) {
      const allow = new Set(teamScope.assignedUserIds);
      return {
        ...result,
        agents: result.agents.filter((a: { userId: string }) =>
          allow.has(a.userId),
        ),
      };
    }
    return result;
  }

  @Get()
  async list(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: WorkTargetQueryDto,
  ) {
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    let targetUserId = query.userId;
    const periodType = query.periodType || 'day';

    if (isAgent(role)) {
      targetUserId = userId;
    }

    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      req.organizationId,
      { userId, role },
    );
    if (
      targetUserId &&
      !canAccessAssignedUser(teamScope, targetUserId)
    ) {
      throw new ForbiddenException('You may only view targets for your team');
    }

    const { periodStart } = resolveWorkTargetPeriod(periodType, query.from);
    const rows = await this.workTargetsService.listTargets(req.organizationId, {
      periodType,
      periodStart,
      userId: targetUserId,
    });

    if (!teamScope.unrestricted && !targetUserId && Array.isArray(rows)) {
      const allow = new Set(teamScope.assignedUserIds);
      return rows.filter((r: { userId?: string }) =>
        r.userId ? allow.has(r.userId) : true,
      );
    }
    return rows;
  }

  @Put(':userId')
  async upsertForUser(
    @Req() req: OrgAuthenticatedRequest,
    @Param('userId') userId: string,
    @Body() body: UpsertWorkTargetsDto,
  ) {
    const role = req.membership?.role || req.user?.role || 'agent';
    const selfId = req.user!.id;

    if (isAgent(role) && userId !== selfId) {
      throw new ForbiddenException(
        'Only managers can set targets for other agents',
      );
    }

    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      req.organizationId,
      { userId: selfId, role },
    );
    if (!canAccessAssignedUser(teamScope, userId)) {
      throw new ForbiddenException(
        'You can only set targets for people on your team',
      );
    }

    return this.workTargetsService.upsertTargets(
      req.organizationId,
      userId,
      selfId,
      body,
    );
  }
}
