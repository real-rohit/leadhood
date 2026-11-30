import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { PlatformOwnerGuard } from './platform-owner.guard.js';
import { BotCommandCenterService } from './bot-command-center.service.js';
import { BotThreadsService } from './bot-threads.service.js';
import { BotWatchdogService } from './bot-watchdog.service.js';

const actor = (req: { user?: { id?: string } }) => String(req.user?.id ?? '');

/** Bot Command Center: the platform owner (CTO) only. Live stream: socket `bot-live:watch`. */
@Controller('bot-command-center')
@UseGuards(JwtAuthGuard, SuperAdminGuard, PlatformOwnerGuard)
@IsSuperAdmin()
export class BotCommandCenterController {
  constructor(
    private readonly center: BotCommandCenterService,
    private readonly threads: BotThreadsService,
    private readonly watchdog: BotWatchdogService,
  ) {}

  @Get('me')
  me() {
    return { ok: true };
  }

  @Get('overview')
  overview() {
    return this.center.overview();
  }

  @Get('runs/:id')
  run(@Param('id', ParseUUIDPipe) id: string) {
    return this.center.run(id);
  }

  @Get('employees/:id/memory')
  memory(@Param('id', ParseUUIDPipe) id: string) {
    return this.center.memory(id);
  }

  @Get('employees/:id/runs')
  employeeRuns(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
  ) {
    return this.center.employeeRuns(id, Number(limit) || 40);
  }

  /* threads */
  @Get('threads')
  listThreads() {
    return this.threads.list();
  }

  @Post('threads')
  createThread(
    @Req() req: any,
    @Body() body: Parameters<BotThreadsService['create']>[1],
  ) {
    return this.threads.create(actor(req), body ?? {});
  }

  @Get('threads/:id')
  thread(@Param('id', ParseUUIDPipe) id: string) {
    return this.threads.get(id);
  }

  @Patch('threads/:id')
  updateThread(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Parameters<BotThreadsService['update']>[1],
  ) {
    return this.threads.update(id, body ?? {});
  }

  @Post('threads/:id/agents')
  addAgent(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Parameters<BotThreadsService['addAgent']>[2],
  ) {
    return this.threads.addAgent(actor(req), id, body ?? {});
  }

  @Patch('agents/:id')
  updateAgent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Parameters<BotThreadsService['updateAgent']>[1],
  ) {
    return this.threads.updateAgent(id, body ?? {});
  }

  @Post('threads/:id/messages')
  send(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Parameters<BotThreadsService['send']>[2],
  ) {
    return this.threads.send(actor(req), id, body ?? {});
  }

  /* calendar */
  @Get('calendar')
  calendar(@Query('from') from: string, @Query('to') to: string) {
    return this.center.calendar(from, to);
  }

  @Post('checks')
  scheduleCheck(
    @Req() req: any,
    @Body() body: Parameters<BotCommandCenterService['scheduleCheck']>[1],
  ) {
    return this.center.scheduleCheck(actor(req), body ?? {});
  }

  @Post('checks/:id/cancel')
  cancelCheck(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.center.cancelCheck(actor(req), id);
  }

  /* watchdog */
  @Get('watchdog')
  watchdogList() {
    return this.watchdog.list();
  }

  @Put('watchdog/settings')
  watchdogSettings(@Req() req: any, @Body() body: { enabled?: boolean }) {
    return this.watchdog.setEnabled(actor(req), body?.enabled !== false);
  }

  @Post('watchdog/:id/retry')
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.watchdog.retryNow(id);
  }

  @Post('watchdog/:id/give-up')
  giveUp(@Param('id', ParseUUIDPipe) id: string) {
    return this.watchdog.giveUp(id);
  }

  /* team: super admins / developers */
  @Get('team')
  team() {
    return this.center.team();
  }

  @Post('team/:id/:action')
  teamAction(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
  ) {
    return this.center.teamAction(actor(req), id, action);
  }
}
