import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator';
import {
  LeadRoutingService,
  type LeadRoutingRuleInput,
} from './lead-routing.service.js';
import {
  LEAD_ROUTING_TRIGGERS,
  type LeadRoutingTrigger,
} from '../../../core/database/schema/lead_routing.js';

const MANAGERS = ['owner', 'admin', 'manager', 'super_admin'];

/** Lead Routing Rules — who gets a new / escalated lead. Owner, admin and manager only. */
@Controller('lead-routing-rules')
@UseGuards(JwtAuthGuard)
export class LeadRoutingController {
  constructor(private readonly routing: LeadRoutingService) {}

  private guard(role: string) {
    if (!MANAGERS.includes((role || '').toLowerCase())) {
      throw new ForbiddenException('Only owners, admins and managers can manage lead routing');
    }
  }

  @Get()
  list(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string) {
    this.guard(role);
    return this.routing.list(orgId);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: LeadRoutingRuleInput,
  ) {
    this.guard(role);
    return this.routing.create(orgId, userId, body || {});
  }

  @Post('preview')
  preview(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { whenFilter?: Record<string, unknown>; unlessFilter?: Record<string, unknown> },
  ) {
    this.guard(role);
    return this.routing.preview(orgId, body || {});
  }

  @Get('explain/:leadId')
  explain(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('leadId') leadId: string,
    @Query('trigger') trigger?: string,
  ) {
    this.guard(role);
    return this.routing.explain(
      orgId,
      leadId,
      (trigger && (LEAD_ROUTING_TRIGGERS as readonly string[]).includes(trigger)
        ? trigger
        : 'lead_created') as LeadRoutingTrigger,
    );
  }

  @Put('order')
  reorder(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { ids?: string[] },
  ) {
    this.guard(role);
    return this.routing.reorder(orgId, Array.isArray(body?.ids) ? body.ids.map(String) : []);
  }

  @Get(':id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    this.guard(role);
    return this.routing.get(orgId, id);
  }

  @Get(':id/hits')
  hits(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    this.guard(role);
    return this.routing.hits(orgId, id, Number(limit) || 20);
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() body: LeadRoutingRuleInput,
  ) {
    this.guard(role);
    return this.routing.update(orgId, id, body || {});
  }

  @Delete(':id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    this.guard(role);
    return this.routing.remove(orgId, id);
  }
}
