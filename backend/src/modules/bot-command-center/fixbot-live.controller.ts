import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { PlatformOwnerGuard } from './platform-owner.guard.js';
import { FixbotLiveService } from './fixbot-live.service.js';

const actor = (req: { user?: { id?: string } }) => String(req.user?.id ?? '');

/** Bot Command Center → FixBot (the headless Claude on the owner's PC). Platform owner (CTO) only. */
@Controller('bot-command-center/fixbot')
@UseGuards(JwtAuthGuard, SuperAdminGuard, PlatformOwnerGuard)
@IsSuperAdmin()
export class FixbotLiveController {
  constructor(private readonly fixbot: FixbotLiveService) {}

  @Get('overview')
  overview() {
    return this.fixbot.overview();
  }

  @Get('feed')
  feed(@Query('after') after?: string, @Query('limit') limit?: string) {
    return this.fixbot.feed(after, Number(limit) || 200);
  }

  @Get('jobs/:id')
  job(@Param('id') id: string, @Query('afterSeq') afterSeq?: string) {
    return this.fixbot.job(id, afterSeq);
  }

  @Post('jobs/:id/retry')
  retry(@Req() req: any, @Param('id') id: string) {
    return this.fixbot.jobCommand(actor(req), id, 'retry');
  }

  @Post('jobs/:id/stop')
  stop(@Req() req: any, @Param('id') id: string) {
    return this.fixbot.jobCommand(actor(req), id, 'stop');
  }

  @Put('pause')
  pause(@Req() req: any, @Body() body: { paused?: boolean }) {
    return this.fixbot.setPaused(actor(req), body?.paused === true);
  }

  @Post('threads')
  createThread(@Req() req: any, @Body() body: Parameters<FixbotLiveService['createThread']>[1]) {
    return this.fixbot.createThread(actor(req), body ?? {});
  }

  @Get('threads/:id')
  thread(@Param('id') id: string, @Query('after') after?: string) {
    return this.fixbot.thread(id, after);
  }

  @Patch('threads/:id')
  updateThread(@Param('id') id: string, @Body() body: Parameters<FixbotLiveService['updateThread']>[1]) {
    return this.fixbot.updateThread(id, body ?? {});
  }

  @Post('threads/:id/messages')
  send(@Req() req: any, @Param('id') id: string, @Body() body: { text?: string }) {
    return this.fixbot.send(actor(req), id, body ?? {});
  }

  @Post('threads/:id/agents')
  addAgent(@Req() req: any, @Param('id') id: string, @Body() body: Parameters<FixbotLiveService['addAgent']>[2]) {
    return this.fixbot.addAgent(actor(req), id, body ?? {});
  }

  @Patch('agents/:id')
  updateAgent(@Param('id', ParseUUIDPipe) id: string, @Body() body: Parameters<FixbotLiveService['updateAgent']>[1]) {
    return this.fixbot.updateAgent(id, body ?? {});
  }

  @Get('schedules')
  schedules(@Query('from') from?: string, @Query('to') to?: string) {
    return this.fixbot.schedules(from, to);
  }

  @Post('schedules')
  addSchedule(@Req() req: any, @Body() body: Parameters<FixbotLiveService['addSchedule']>[1]) {
    return this.fixbot.addSchedule(actor(req), body ?? {});
  }

  @Post('schedules/:id/:action')
  scheduleAction(@Param('id', ParseUUIDPipe) id: string, @Param('action') action: string) {
    return this.fixbot.scheduleAction(id, action);
  }

  @Get('memory')
  memory() {
    return this.fixbot.memory();
  }

  @Get('memory/item')
  memoryItem(@Query('path') path: string) {
    return this.fixbot.memoryItem(path);
  }
}
