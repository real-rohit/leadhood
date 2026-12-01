import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../../shared/auth/guards/organization-role.guard.js';
import {
  DecideDto,
  DecideManyDto,
  GiveFeedbackDto,
  TeachDto,
  UpdateFeedbackSettingsDto,
} from './discovery-feedback.dto.js';
import { DiscoveryFeedbackSignalsService } from './discovery-feedback-signals.service.js';
import {
  DiscoveryFeedbackService,
  type FeedbackActor,
} from './discovery-feedback.service.js';
import { canDecide } from './feedback-settings.util.js';

function actor(req: any): FeedbackActor {
  const client = String(
    req?.headers?.['x-client'] || req?.headers?.['x-app-client'] || '',
  ).toLowerCase();
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.membership?.role || req?.user?.role || ''),
    grantedPermissions: req?.membership?.permissions ?? [],
    via: client.includes('mobile') || client.includes('app') ? 'app' : 'web',
  };
}

/**
 * Teach product search (package D5): feedback under AI product suggestions, the corrections queue,
 * owner teaching, settings. Reading needs READ_INBOX (the buttons live in the chat); the role rules
 * (who may give, whose feedback applies, who decides) are in the service, shared with MCP.
 */
@Controller('products/discovery-feedback')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_INBOX)
export class DiscoveryFeedbackController {
  constructor(
    private readonly feedback: DiscoveryFeedbackService,
    private readonly signals: DiscoveryFeedbackSignalsService,
  ) {}

  @Get('settings')
  getSettings(@Request() req: any) {
    return this.feedback.getSettings(req.organizationId, actor(req));
  }

  @Patch('settings')
  updateSettings(@Request() req: any, @Body() body: UpdateFeedbackSettingsDto) {
    return this.feedback.updateSettings(
      req.organizationId,
      actor(req),
      body as Record<string, unknown>,
    );
  }

  @Get('conversations/:id')
  suggestions(@Request() req: any, @Param('id') id: string) {
    return this.feedback.suggestions(req.organizationId, actor(req), id);
  }

  @Get('products')
  products(@Request() req: any, @Query('q') q?: string) {
    return this.feedback.pickProducts(req.organizationId, q || '');
  }

  @Post('feedback')
  give(@Request() req: any, @Body() body: GiveFeedbackDto) {
    return this.feedback.give(req.organizationId, actor(req), body);
  }

  @Post('feedback/:id/undo')
  undo(@Request() req: any, @Param('id') id: string) {
    return this.feedback.undo(req.organizationId, actor(req), id);
  }

  @Get('proposals')
  proposals(
    @Request() req: any,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('origin') origin?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.feedback.listProposals(req.organizationId, actor(req), {
      status,
      kind,
      origin,
      limit: Number(limit),
      offset: Number(offset),
    });
  }

  @Post('proposals/decide')
  decideMany(@Request() req: any, @Body() body: DecideManyDto) {
    return this.feedback.decideMany(
      req.organizationId,
      actor(req),
      body.ids,
      body.decision,
    );
  }

  @Get('proposals/:id')
  proposal(@Request() req: any, @Param('id') id: string) {
    return this.feedback.proposalHistory(req.organizationId, actor(req), id);
  }

  @Post('proposals/:id/decide')
  decide(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: DecideDto,
  ) {
    return this.feedback.decide(req.organizationId, actor(req), id, body);
  }

  @Post('teach')
  teach(@Request() req: any, @Body() body: TeachDto) {
    return this.feedback.teach(req.organizationId, actor(req), body);
  }

  @Get('summary')
  summary(@Request() req: any, @Query('days') days?: string) {
    return this.feedback.summary(
      req.organizationId,
      actor(req),
      Number(days) || 7,
    );
  }

  @Post('signals/run')
  async runSignals(@Request() req: any) {
    if (!canDecide(actor(req).role))
      throw new ForbiddenException(
        'Only the owner or an admin can run the signal check',
      );
    return this.signals.runOrg(req.organizationId);
  }
}
