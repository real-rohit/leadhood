import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { MemoryService, type MemoryViewer } from './memory.service.js';
import { AddMemoryFactDto, EditMemoryFactDto, ForgetMemoryDto, MemoryBlockDto, MemorySettingsDto } from './dto/memory.dto.js';

/**
 * Agent memory v2 for the Brain page (search, timeline, edit, delete, blocks) and Settings → AI
 * memory. Gated by the agentMemoryV2 org module (api: 'memory'); per-scope rules live in
 * MemoryService, shared with the MCP tools.
 */
@Controller('memory')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  private v(req: any): MemoryViewer {
    return dashboardViewerFromReq(req) as MemoryViewer;
  }

  @Get('settings')
  settings(@Req() req: any) {
    return this.memory.settings(this.v(req));
  }

  @Patch('settings')
  updateSettings(@Req() req: any, @Body() dto: MemorySettingsDto) {
    return this.memory.updateSettings(this.v(req), stripUnsetDtoFields(dto) as any);
  }

  @Get('facts')
  search(
    @Req() req: any,
    @Query('scopeKind') scopeKind?: string,
    @Query('scopeId') scopeId?: string,
    @Query('q') q?: string,
    @Query('asOf') asOf?: string,
    @Query('limit') limit?: string,
  ) {
    return this.memory.search(this.v(req), { scopeKind, scopeId, q, asOf, limit: limit ? Number(limit) : undefined });
  }

  @Post('facts')
  add(@Req() req: any, @Body() dto: AddMemoryFactDto) {
    return this.memory.add(this.v(req), dto);
  }

  @Get('facts/:id/timeline')
  timeline(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.memory.timeline(this.v(req), { factId: id });
  }

  @Get('timeline')
  slotTimeline(@Req() req: any, @Query('scopeKind') scopeKind?: string, @Query('scopeId') scopeId?: string, @Query('slotKey') slotKey?: string) {
    return this.memory.timeline(this.v(req), { scopeKind, scopeId, slotKey });
  }

  @Patch('facts/:id')
  edit(@Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EditMemoryFactDto) {
    return this.memory.edit(this.v(req), id, stripUnsetDtoFields(dto));
  }

  @Delete('facts/:id')
  remove(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.memory.remove(this.v(req), id);
  }

  @Post('facts/:id/restore')
  @HttpCode(200)
  restore(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.memory.restore(this.v(req), id);
  }

  @Post('forget')
  @HttpCode(200)
  forget(@Req() req: any, @Body() dto: ForgetMemoryDto) {
    return this.memory.forgetAbout(this.v(req), dto);
  }

  @Get('blocks')
  blocks(@Req() req: any, @Query('scopeKind') scopeKind?: string, @Query('scopeId') scopeId?: string) {
    return this.memory.blocks(this.v(req), { scopeKind, scopeId });
  }

  @Put('blocks')
  updateBlock(@Req() req: any, @Body() dto: MemoryBlockDto) {
    return this.memory.updateBlock(this.v(req), dto);
  }

  @Post('backfill')
  @HttpCode(200)
  backfill(@Req() req: any) {
    return this.memory.backfill(this.v(req));
  }
}
