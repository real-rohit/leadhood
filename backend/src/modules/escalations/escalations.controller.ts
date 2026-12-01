import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { EscalationsService } from './escalations.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';

@Controller('admin/escalations')
@UseGuards(JwtAuthGuard)
export class EscalationsController {
  constructor(private readonly escalationsService: EscalationsService) {}

  @Get('summary')
  getSummary(
    @Req() req: { user: { organizationId: string } },
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.escalationsService.getSummary(
      req.user.organizationId,
      from,
      to,
    );
  }

  @Get()
  list(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Query('status') status?: string,
    @Query('assignee') assignee?: string,
    @Query('category') category?: string,
    @Query('slaBreached') slaBreached?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.escalationsService.listEscalations(
      req.user.organizationId,
      {
        status,
        assignee,
        category,
        slaBreached: slaBreached === 'true',
        from,
        to,
        sort,
        page: page ? parseInt(page, 10) : undefined,
        limit: limit ? parseInt(limit, 10) : undefined,
      },
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Get('counts')
  getCounts(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
  ) {
    return this.escalationsService.getCounts(req.user.organizationId, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  @Get(':leadId/timeline')
  timeline(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('leadId') leadId: string,
  ) {
    return this.escalationsService.getTimeline(
      req.user.organizationId,
      leadId,
      {
        userId: req.user.id,
        role: req.user.role,
      },
    );
  }

  @Post(':leadId/mark-lost')
  markLost(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('leadId') leadId: string,
  ) {
    return this.escalationsService.markLost(req.user.organizationId, leadId, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  @Patch(':leadId/assign')
  assignAgent(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('leadId') leadId: string,
    @Body() body: { assignedUserId: string },
  ) {
    return this.escalationsService.assignAgent(
      req.user.organizationId,
      req.user.id,
      leadId,
      body.assignedUserId,
      { userId: req.user.id, role: req.user.role },
    );
  }

  @Post(':leadId/re-notify-agent')
  reNotifyAgent(
    @Req() req: { user: { id: string; organizationId: string; role: string } },
    @Param('leadId') leadId: string,
  ) {
    return this.escalationsService.reNotifyAgent(
      req.user.organizationId,
      req.user.id,
      leadId,
      { userId: req.user.id, role: req.user.role },
    );
  }
}
