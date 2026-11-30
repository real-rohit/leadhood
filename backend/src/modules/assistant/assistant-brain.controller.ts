import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantBrainService } from './assistant-brain.service.js';
import { AssistantHealthService } from './assistant-health.service.js';
import { AssistantHistoryService } from './assistant-history.service.js';
import { AssistantMemoryService } from './assistant-memory.service.js';
import { HistoryQueryDto, MemoryAddDto, MemoryPatchDto, MemorySummaryDto, ScheduleToggleDto, historyKinds } from './dto/assistant-brain.dto.js';

type Viewer = { organizationId: string; userId: string; role: string };

/**
 * AI Brain per member (addendum B): team strip, Memory, Schedules & automations, History with
 * undo, member Health. Access: owner/admin any member, manager own set, agent self. Zero LLM.
 */
@Controller('assistant/brain')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantBrainController {
  constructor(
    private readonly brain: AssistantBrainService,
    private readonly memory: AssistantMemoryService,
    private readonly history: AssistantHistoryService,
    private readonly health: AssistantHealthService,
  ) {}

  private viewer(req: any): Viewer {
    const v = dashboardViewerFromReq(req);
    // A super admin viewing a tenant has no membership row: treated as the owner (B "Access").
    return { ...v, role: req.membership?.role ?? (req.user?.isSuperAdmin ? 'super_admin' : v.role) };
  }

  @Get('team')
  team(@Req() req: any) {
    return this.brain.team(this.viewer(req));
  }

  @Get('members')
  members(@Req() req: any) {
    return this.brain.visibleMembers(this.viewer(req)).then((members) => ({ members }));
  }

  @Get(':userId/map')
  map(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.brain.map(this.viewer(req), userId);
  }

  // ---- memory ----

  @Get(':userId/memory')
  memoryList(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.memory.list(this.viewer(req), userId);
  }

  @Post(':userId/memory')
  memoryAdd(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: MemoryAddDto) {
    return this.memory.add(this.viewer(req), userId, { text: dto.text, kind: dto.kind, leadId: dto.leadId });
  }

  @Patch(':userId/memory/summary')
  memorySummary(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: MemorySummaryDto) {
    return this.memory.updateSummary(this.viewer(req), userId, dto.text);
  }

  @Patch(':userId/memory/:id')
  memoryUpdate(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MemoryPatchDto) {
    return this.memory.update(this.viewer(req), userId, id, { text: dto.text, kind: dto.kind, pinned: dto.pinned });
  }

  @Delete(':userId/memory/:id')
  memoryDelete(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.memory.remove(this.viewer(req), userId, id);
  }

  @Post(':userId/memory/:id/restore')
  @HttpCode(200)
  memoryRestore(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.memory.restore(this.viewer(req), userId, id);
  }

  @Delete(':userId/memory')
  memoryClear(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.memory.clearAll(this.viewer(req), userId);
  }

  // ---- schedules ----

  @Get(':userId/schedules')
  schedules(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.brain.schedules(this.viewer(req), userId);
  }

  @Patch(':userId/schedules/:key')
  toggle(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Param('key') key: string, @Body() dto: ScheduleToggleDto) {
    return this.brain.toggle(this.viewer(req), userId, key, dto.on, dto.until ?? null);
  }

  // ---- history ----

  private historyQuery(q: HistoryQueryDto) {
    const limit = Number(q.limit);
    return {
      kinds: historyKinds(q.kinds),
      outcome: q.outcome ?? null,
      from: q.from ?? null,
      to: q.to ?? null,
      leadId: q.leadId ?? null,
      cursor: q.cursor ?? null,
      limit: Number.isFinite(limit) && limit > 0 ? Math.min(200, Math.floor(limit)) : 50,
    };
  }

  @Get(':userId/history')
  historyList(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Query() q: HistoryQueryDto) {
    return this.history.list(this.viewer(req), userId, this.historyQuery(q));
  }

  @Get(':userId/history.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="ai-brain-history.csv"')
  historyCsv(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Query() q: HistoryQueryDto) {
    return this.history.csv(this.viewer(req), userId, this.historyQuery(q));
  }

  @Post(':userId/history/:id/undo')
  @HttpCode(200)
  undo(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Param('id') id: string) {
    return this.history.undo(this.viewer(req), userId, id);
  }

  // ---- health ----

  @Get(':userId/health')
  memberHealth(@Req() req: any, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.health.member(this.viewer(req), userId);
  }
}
