import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { TenantsService, type DeskActor } from './tenants.service.js';

function actorOf(req: any): DeskActor {
  return {
    userId: req.user?.userId ?? req.user?.id,
    organizationId: req.organizationId ?? null,
    role: req.membership?.role ?? req.user?.role ?? null,
    isSuperAdmin: req.user?.isSuperAdmin === true,
  };
}

/** Leadhood workspace → Tenants: every customer workspace, its trial / plan, and its requests. */
@Controller('tenants')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  /** Whether the Tenants page shows for this user in this workspace. */
  @Get('access')
  async access(@Request() req: any) {
    return { allowed: await this.tenants.canUseDesk(actorOf(req)) };
  }

  @Get()
  list(@Request() req: any) {
    return this.tenants.list(actorOf(req));
  }

  @Get('requests')
  requests(@Request() req: any, @Query('status') status?: string) {
    return this.tenants.requests(actorOf(req), status);
  }

  @Post('requests/:id/close')
  @HttpCode(200)
  close(
    @Request() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: unknown },
  ) {
    return this.tenants.closeRequest(actorOf(req), id, body?.note);
  }

  /** { days, note? } — days may be 0.5 (12 hours). */
  @Post(':id/trial')
  @HttpCode(200)
  trial(
    @Request() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { days?: unknown; note?: unknown },
  ) {
    return this.tenants.extendTrial(actorOf(req), id, body?.days, body?.note);
  }

  /** { note? } — ends the free trial now; the workspace locks and sees the pay screen. */
  @Post(':id/end-trial')
  @HttpCode(200)
  endTrial(
    @Request() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: unknown },
  ) {
    return this.tenants.endTrial(actorOf(req), id, body?.note);
  }

  /** { name, price (₹ before GST), interval, users?, whatsappNumbers? } */
  @Post(':id/custom-plan')
  @HttpCode(200)
  customPlan(
    @Request() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.tenants.customPlan(actorOf(req), id, body ?? {});
  }
}

/**
 * The locked workspace's "Contact Leadhood" button. Any member; under /billing/ so it works
 * while the trial or plan has ended.
 */
@Controller('billing/contact-request')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class ContactVentaiqController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  mine(@Request() req: any) {
    return this.tenants.myRequest(req.organizationId);
  }

  @Post()
  @HttpCode(200)
  raise(@Request() req: any, @Body() body: { message?: unknown }) {
    return this.tenants.raise(
      req.organizationId,
      req.user?.userId ?? req.user?.id,
      body?.message,
    );
  }
}
