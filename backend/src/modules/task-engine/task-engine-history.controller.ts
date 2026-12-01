import { Controller, Get, Param, ParseUUIDPipe, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import {
  TaskEngineHistoryService,
  type HistoryQuery,
} from './task-engine-history.service.js';
import { TaskEngineSlipPrintService } from './task-engine-slip-print.service.js';

/** History on Tasks: a person's done work by kind and day, and slips changed later. */
@Controller('task-engine/history')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class TaskEngineHistoryController {
  constructor(
    private readonly history: TaskEngineHistoryService,
    private readonly slipPrint: TaskEngineSlipPrintService,
  ) {}

  private viewer(req: any) {
    return {
      userId: req.user.id as string,
      role: (req.user.isSuperAdmin ? 'owner' : req.user.role) as string,
    };
  }

  /** Counts per tab / stage / form / person, the people I may pick, my access. */
  @Get('summary')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  summary(@Req() req: any, @Query() q: HistoryQuery) {
    return this.history.summary(req.user.organizationId, this.viewer(req), q);
  }

  /** Slips changed after submit, old → new (owner / team lead). */
  @Get('edits')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  edits(@Req() req: any, @Query() q: HistoryQuery) {
    return this.history.edits(req.user.organizationId, this.viewer(req), q);
  }

  /** A slip as a print document for a pocket Bluetooth printer (print / reprint). */
  @Get('print/slip/:submissionId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  printSlip(@Req() req: any, @Param('submissionId', ParseUUIDPipe) id: string) {
    return this.slipPrint.forSubmission(req.user.organizationId, this.viewer(req), id);
  }

  /** A task's slip, or the task card when nothing is filled yet. */
  @Get('print/task/:taskId')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  printTask(@Req() req: any, @Param('taskId', ParseUUIDPipe) id: string) {
    return this.slipPrint.forTask(req.user.organizationId, this.viewer(req), id);
  }

  /** One page of a tab: ?kind=stage|form|checklist|delegation|help_slip&from&to&q&sort&stepId&formId&who&page. */
  @Get()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  list(@Req() req: any, @Query() q: HistoryQuery) {
    return this.history.list(req.user.organizationId, this.viewer(req), q);
  }
}
