import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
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
  TaskEngineActionButtonsService,
  type PressContext,
} from './task-engine-action-buttons.service.js';
import type { ActionButtonPlaceId } from '../../core/database/schema/action_buttons.js';

const actor = (req: any) => ({ userId: req.user.id as string, role: (req.user.role ?? null) as string | null });

function pressContext(q: Record<string, unknown>): PressContext {
  const s = (k: string) => (typeof q[k] === 'string' && (q[k] as string).trim() ? (q[k] as string).trim() : null);
  return {
    place: s('place') as ActionButtonPlaceId | null,
    chainId: s('chainId'),
    stepKey: s('stepKey'),
    recordId: s('recordId'),
    taskId: s('taskId'),
    leadId: s('leadId'),
    conversationId: s('conversationId'),
  };
}

/** Owner buttons: my buttons on a screen, pressing one, and the owner's setup. */
@Controller('action-buttons')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard, TaskEngineAccessGuard)
export class TaskEngineActionButtonsController {
  constructor(private readonly buttons: TaskEngineActionButtonsService) {}

  /** ?place=tasks|home|records|task|lead|chat|menu plus what is open (chainId, recordId, taskId, leadId, conversationId). */
  @Get('mine')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async mine(@Req() req: any, @Query() q: Record<string, unknown>) {
    return { data: await this.buttons.mine(req.user.organizationId, actor(req), pressContext(q)) };
  }

  /** Run the server part of a button (quick entry, give task, notify); returns what to open next. */
  @Post(':id/run')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  run(@Req() req: any, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.buttons.run(req.user.organizationId, actor(req), id, pressContext(body ?? {}), {
      assigneeId: typeof body?.assigneeId === 'string' ? body.assigneeId : null,
    });
  }

  // ---- Owner setup (whoever may edit chains) ----

  @Get()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  async list(
    @Req() req: any,
    @Query('place') place?: string,
    @Query('chainId') chainId?: string,
    @Query('deleted') deleted?: string,
  ) {
    return {
      data: await this.buttons.list(req.user.organizationId, actor(req), {
        place: place || null,
        chainId: chainId || null,
        deleted: deleted === 'true',
      }),
    };
  }

  @Post('preview')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  preview(@Req() req: any, @Body() body: Record<string, unknown>) {
    return this.buttons.preview(req.user.organizationId, actor(req), body ?? {});
  }

  @Post()
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  create(@Req() req: any, @Body() body: Record<string, unknown>) {
    const { id: _ignore, ...rest } = body ?? {};
    return this.buttons.save(req.user.organizationId, actor(req), rest);
  }

  @Patch('order')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  reorder(@Req() req: any, @Body() body: { ids?: string[] }) {
    return this.buttons.reorder(req.user.organizationId, actor(req), body?.ids ?? []);
  }

  @Patch(':id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  update(@Req() req: any, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.buttons.save(req.user.organizationId, actor(req), { ...(body ?? {}), id });
  }

  @Delete(':id')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  remove(@Req() req: any, @Param('id') id: string) {
    return this.buttons.remove(req.user.organizationId, actor(req), id);
  }
}
