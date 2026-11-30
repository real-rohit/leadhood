import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { TaskEngineAccessGuard } from './task-engine-access.guard.js';
import {
  TaskEngineRecordsService,
  type RecordsQuery,
} from './task-engine-records.service.js';
import { TaskEngineStartersService } from './task-engine-starters.service.js';

/** Records board per chain and the record page (non-managers see their own records). */
@Controller('task-engine/records')
@UseGuards(
  JwtAuthGuard,
  OrganizationRoleGuard,
  PermissionsGuard,
  TaskEngineAccessGuard,
)
export class TaskEngineRecordsController {
  constructor(
    private readonly records: TaskEngineRecordsService,
    private readonly starters: TaskEngineStartersService,
  ) {}

  /** Copyable starters (forms + chains), e.g. Order to Dispatch. */
  @Get('starters')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  listStarters() {
    return this.starters.list();
  }

  /** apply=false previews; apply=true makes the forms and (off) chains. */
  @Post('starters/:key/install')
  @RequirePermissions(Permission.MANAGE_OPERATIONS)
  installStarter(
    @Req() req: any,
    @Param('key') key: string,
    @Body() body: { apply?: boolean; suffix?: string },
  ) {
    return this.starters.install(req.user.organizationId, req.user.id, key, {
      apply: body?.apply === true,
      suffix: body?.suffix,
    });
  }

  private viewer(req: any) {
    return {
      userId: req.user.id,
      role: String(req.membership?.role ?? req.user.role ?? ''),
    };
  }

  @Get('chain/:templateId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  list(
    @Req() req: any,
    @Param('templateId') templateId: string,
    @Query('q') q?: string,
    @Query('stepKey') stepKey?: string,
    @Query('status') status?: RecordsQuery['status'],
    @Query('doerId') doerId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.records.listRecords(
      req.user.organizationId,
      this.viewer(req),
      templateId,
      {
        q,
        stepKey,
        status:
          status && ['running', 'done', 'stopped', 'all'].includes(status)
            ? status
            : undefined,
        doerId,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
    );
  }

  @Get(':instanceId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  get(@Req() req: any, @Param('instanceId') instanceId: string) {
    return this.records.getRecord(
      req.user.organizationId,
      this.viewer(req),
      instanceId,
    );
  }
}
