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
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import {
  CreativeLearningService,
  type CreativeActor,
} from './creative-learning.service.js';

/**
 * Creative learning (package M3) under the Meta ads routes. Reads: owner, admin, manager (agents
 * never). Changes: owner or admin (checked in the service, shared with MCP).
 */
@Controller('organizations/:organizationId/meta-ads/creative-learning')
@UseGuards(JwtAuthGuard)
export class CreativeLearningController {
  constructor(private readonly service: CreativeLearningService) {}

  private actor(req: any, organizationId: string): CreativeActor {
    if (req.user?.organizationId !== organizationId)
      throw new ForbiddenException('Unauthorized');
    return {
      userId: req.user.id ?? null,
      role: String(req.user.role || ''),
      source: 'web',
    };
  }

  @Get()
  overview(
    @Param('organizationId') org: string,
    @Query('days') days: string | undefined,
    @Request() req: any,
  ) {
    return this.service.overview(org, this.actor(req, org), {
      days: days ? Number(days) : undefined,
    });
  }

  @Get('creatives/:adId')
  creative(
    @Param('organizationId') org: string,
    @Param('adId') adId: string,
    @Request() req: any,
  ) {
    return this.service.creative(org, this.actor(req, org), adId);
  }

  @Patch('creatives/:adId/tags')
  setTag(
    @Param('organizationId') org: string,
    @Param('adId') adId: string,
    @Body()
    body: { key?: string; value?: string | null; productId?: string | null },
    @Request() req: any,
  ) {
    return this.service.setTag(
      org,
      this.actor(req, org),
      adId,
      String(body?.key ?? ''),
      body?.value ?? null,
      body?.productId ?? null,
    );
  }

  @Post('sync')
  sync(@Param('organizationId') org: string, @Request() req: any) {
    return this.service.runSync(org, this.actor(req, org));
  }

  @Get('report')
  report(@Param('organizationId') org: string, @Request() req: any) {
    return this.service.latestReport(org, this.actor(req, org));
  }

  @Post('report/run')
  runReport(
    @Param('organizationId') org: string,
    @Body() body: { sync?: boolean },
    @Request() req: any,
  ) {
    return this.service.runReport(org, this.actor(req, org), {
      sync: body?.sync !== false,
    });
  }

  @Get('proposals')
  proposals(
    @Param('organizationId') org: string,
    @Query('status') status: string | undefined,
    @Request() req: any,
  ) {
    return this.service.listProposals(org, this.actor(req, org), status);
  }

  @Post('proposals/:id/accept')
  accept(
    @Param('organizationId') org: string,
    @Param('id') id: string,
    @Body() body: { headline?: string; primaryText?: string },
    @Request() req: any,
  ) {
    return this.service.accept(org, this.actor(req, org), id, {
      headline: body?.headline,
      primaryText: body?.primaryText,
    });
  }

  @Post('proposals/:id/dismiss')
  dismiss(
    @Param('organizationId') org: string,
    @Param('id') id: string,
    @Body() body: { note?: string },
    @Request() req: any,
  ) {
    return this.service.dismiss(
      org,
      this.actor(req, org),
      id,
      body?.note ?? null,
    );
  }

  @Get('settings')
  settings(@Param('organizationId') org: string, @Request() req: any) {
    return this.service.getSettings(org, this.actor(req, org));
  }

  @Patch('settings')
  updateSettings(
    @Param('organizationId') org: string,
    @Body() body: Record<string, unknown>,
    @Request() req: any,
  ) {
    return this.service.updateSettings(org, this.actor(req, org), body ?? {});
  }
}
