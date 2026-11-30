import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import {
  SubscriptionsService,
  type SubscriptionViewer,
} from './subscriptions.service.js';

/**
 * "Wakes up when…" REST (docs/ai-agent/ai-employees-v2-api.md, P2). Same service and permissions as
 * the MCP tools (mcp-ai-employee-events.executor.ts). 403 unless `aiEmployeesV2` is on.
 */
@Controller('assistant/employee-events')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AiEmployeeEventsController {
  constructor(private readonly subs: SubscriptionsService) {}

  private viewer(req: any): SubscriptionViewer {
    return {
      organizationId: req.organizationId ?? req.user?.organizationId,
      userId: req.user?.userId ?? req.user?.id,
      role: req.membership?.role ?? req.user?.role ?? 'agent',
    };
  }

  @Get('event-types')
  eventTypes() {
    return this.subs.eventTypes();
  }

  @Get('employees/:id/subscriptions')
  list(@Req() req: any, @Param('id') id: string) {
    return this.subs.list(this.viewer(req), id);
  }

  @Post('employees/:id/subscriptions')
  create(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.subs.save(this.viewer(req), {
      ...(body ?? {}),
      employeeId: id,
      subscriptionId: undefined,
    });
  }

  @Patch('subscriptions/:subId')
  update(
    @Req() req: any,
    @Param('subId') subId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.subs.save(this.viewer(req), {
      ...(body ?? {}),
      subscriptionId: subId,
    });
  }

  @Delete('subscriptions/:subId')
  remove(@Req() req: any, @Param('subId') subId: string) {
    return this.subs.remove(this.viewer(req), subId);
  }

  @Post('subscriptions/:subId/test')
  @HttpCode(200)
  test(@Req() req: any, @Param('subId') subId: string) {
    return this.subs.test(this.viewer(req), subId);
  }

  @Get('subscriptions/:subId/replay')
  replay(@Req() req: any, @Param('subId') subId: string) {
    return this.subs.replay(this.viewer(req), subId);
  }

  @Post('subscriptions/:subId/go-live')
  @HttpCode(200)
  goLive(@Req() req: any, @Param('subId') subId: string) {
    return this.subs.setStatus(this.viewer(req), subId, 'live');
  }

  @Post('subscriptions/:subId/pause')
  @HttpCode(200)
  pause(@Req() req: any, @Param('subId') subId: string) {
    return this.subs.setStatus(this.viewer(req), subId, 'paused');
  }
}
