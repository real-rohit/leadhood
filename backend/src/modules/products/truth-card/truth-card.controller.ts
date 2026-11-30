import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import {
  BulkConfirmDto,
  ConfirmTruthDto,
  DismissReviewDto,
  InstallPresetDto,
  SetTruthValueDto,
  StartTruthRunDto,
  TruthFilterDto,
  UpdateAttributeDto,
  UpdateTruthSettingsDto,
} from './truth-card.dto.js';
import { TruthCardExtractionService } from './truth-card-extraction.service.js';
import { TruthCardService } from './truth-card.service.js';
import type { TruthActor } from './truth-card.types.js';

export function truthActor(req: any, via: TruthActor['via'] = 'web'): TruthActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.user?.role || req?.membership?.role || ''),
    via,
  };
}

/**
 * Product truth cards (D1). Reading needs READ_PRODUCTS (every member who sees products);
 * suggesting a correction too. Confirming, the review queue actions, settings, attributes and
 * extraction runs are owner / admin only (checked in the services, shared with MCP).
 */
@Controller('products/truth-cards')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_PRODUCTS)
export class TruthCardController {
  constructor(
    private readonly cards: TruthCardService,
    private readonly runs: TruthCardExtractionService,
  ) {}

  @Get('overview')
  overview(@Request() req: any) {
    return this.cards.overview(req.organizationId, truthActor(req));
  }

  @Get('review')
  review(
    @Request() req: any,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('reason') reason?: string,
    @Query('key') key?: string,
  ) {
    return this.cards.reviewQueue(req.organizationId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      reason: reason || undefined,
      key: key || undefined,
    });
  }

  @Get('index')
  index(@Request() req: any) {
    return this.cards.getIndex(req.organizationId);
  }

  @Post('filter')
  filter(@Request() req: any, @Body() body: TruthFilterDto) {
    return this.cards.filterProducts(req.organizationId, body);
  }

  @Post('confirm')
  confirm(@Request() req: any, @Body() body: ConfirmTruthDto) {
    return this.cards.confirm(req.organizationId, truthActor(req), body.items);
  }

  @Post('bulk-confirm')
  bulkConfirm(@Request() req: any, @Body() body: BulkConfirmDto) {
    return this.cards.bulkConfirm(req.organizationId, truthActor(req), body);
  }

  @Post('dismiss')
  dismiss(@Request() req: any, @Body() body: DismissReviewDto) {
    return this.cards.dismissReview(req.organizationId, truthActor(req), body.productId, body.key);
  }

  @Patch('settings')
  updateSettings(@Request() req: any, @Body() body: UpdateTruthSettingsDto) {
    return this.cards.updateSettings(req.organizationId, truthActor(req), body);
  }

  @Post('attributes/preset')
  installPreset(@Request() req: any, @Body() body: InstallPresetDto) {
    return this.cards.installPreset(req.organizationId, truthActor(req), body.preset);
  }

  @Patch('attributes/:id')
  updateAttribute(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateAttributeDto) {
    return this.cards.updateDef(req.organizationId, truthActor(req), id, body);
  }

  @Post('runs/estimate')
  estimate(@Request() req: any, @Body() body: StartTruthRunDto) {
    return this.runs.estimate(req.organizationId, body);
  }

  @Get('runs')
  listRuns(@Request() req: any) {
    return this.runs.list(req.organizationId);
  }

  @Post('runs')
  startRun(@Request() req: any, @Body() body: StartTruthRunDto) {
    return this.runs.start(req.organizationId, truthActor(req), body);
  }

  @Get('runs/:id')
  getRun(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(req.organizationId, id);
  }

  @Post('runs/:id/pause')
  pause(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.pause(req.organizationId, truthActor(req), id);
  }

  @Post('runs/:id/resume')
  resume(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.resume(req.organizationId, truthActor(req), id);
  }

  @Post('runs/:id/cancel')
  cancel(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.runs.cancel(req.organizationId, truthActor(req), id);
  }

  @Get(':productId')
  card(@Request() req: any, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.cards.getCard(req.organizationId, productId, truthActor(req));
  }

  @Post(':productId/values')
  setValue(@Request() req: any, @Param('productId', ParseUUIDPipe) productId: string, @Body() body: SetTruthValueDto) {
    return this.cards.setValue(req.organizationId, truthActor(req, req.headers?.['x-client'] === 'app' ? 'app' : 'web'), productId, body.key, body.value, body.note);
  }

  @Post(':productId/refresh-feed')
  refreshFeed(@Request() req: any, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.cards.fillFromFeed(req.organizationId, productId).then((r) => ({ changed: r.changed, unreadable: r.unreadable }));
  }
}
