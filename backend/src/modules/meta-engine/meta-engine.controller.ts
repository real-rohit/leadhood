import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { MetaEngineService, type EngineActor } from './meta-engine.service.js';

/**
 * Meta engine (package M4) under the Meta ads routes. Reads: owner, admin, manager. Runs, settings,
 * approve / reject / undo: owner or admin (checked in the service, shared with MCP).
 */
@Controller('organizations/:organizationId/meta-ads/engine')
@UseGuards(JwtAuthGuard)
export class MetaEngineController {
  constructor(private readonly engine: MetaEngineService) {}

  private actor(req: any, organizationId: string): EngineActor {
    if (req.user?.organizationId !== organizationId) throw new ForbiddenException('Unauthorized');
    return { userId: req.user.id ?? null, role: String(req.user.role || ''), source: 'web' };
  }

  @Get()
  report(@Param('organizationId') org: string, @Request() req: any) {
    return this.engine.report(org, this.actor(req, org));
  }

  @Get('settings')
  settings(@Param('organizationId') org: string, @Request() req: any) {
    return this.engine.getSettings(org, this.actor(req, org));
  }

  @Patch('settings')
  updateSettings(@Param('organizationId') org: string, @Body() body: Record<string, unknown>, @Request() req: any) {
    return this.engine.updateSettings(org, this.actor(req, org), body ?? {});
  }

  @Post('run')
  run(@Param('organizationId') org: string, @Body() body: { dryRun?: boolean }, @Request() req: any) {
    return this.engine.run(org, this.actor(req, org), { dryRun: body?.dryRun === true, trigger: 'manual' });
  }

  @Get('runs')
  runs(@Param('organizationId') org: string, @Query('limit') limit: string | undefined, @Request() req: any) {
    return this.engine.runs(org, this.actor(req, org), limit ? Number(limit) : 20);
  }

  @Get('runs/:id')
  getRun(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.engine.getRun(org, this.actor(req, org), id);
  }

  @Get('proposals')
  proposals(@Param('organizationId') org: string, @Request() req: any) {
    return this.engine.proposals(org, this.actor(req, org));
  }

  @Post('proposals/:id/approve')
  approve(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.engine.approve(org, this.actor(req, org), id);
  }

  @Post('proposals/:id/reject')
  reject(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: { note?: string }, @Request() req: any) {
    return this.engine.reject(org, this.actor(req, org), id, typeof body?.note === 'string' ? body.note : null);
  }

  @Post('changes/:id/undo')
  undo(@Param('organizationId') org: string, @Param('id') id: string, @Request() req: any) {
    return this.engine.undo(org, this.actor(req, org), id);
  }
}
