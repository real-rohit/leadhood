import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { DeviceManageService, type ManageActor } from './device-manage.service.js';
import { DeviceScreenshotsService } from './device-screenshots.service.js';

/** The signed-in member as a management actor (kind human: their own tap on the web page). */
const WebActor = createParamDecorator((_: unknown, ctx: ExecutionContext): ManageActor => {
  const req = ctx.switchToHttp().getRequest<{
    user?: { id: string; role: string; organizationId: string };
    organizationId?: string;
    membership?: { role?: string };
  }>();
  if (!req.user) throw new ForbiddenException();
  return {
    organizationId: req.organizationId ?? req.user.organizationId,
    userId: req.user.id,
    role: String(req.membership?.role ?? req.user.role ?? ''),
    kind: 'human',
  };
});

/**
 * The Browser hands web page (/dashboard/browser-hands, Track D) and the Approvals thumbnail (R5).
 * Members see their own devices, tasks and lookups; owner / admin see everyone's and the settings.
 * MCP has the same actions with the same permissions (Track B tools call DeviceManageService).
 */
@Controller('browser-hands')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class DeviceWebController {
  constructor(
    private readonly manage: DeviceManageService,
    private readonly screenshots: DeviceScreenshotsService,
  ) {}

  @Get('status')
  status(@WebActor() actor: ManageActor) {
    return this.manage.status(actor);
  }

  @Get('devices')
  devices(@WebActor() actor: ManageActor, @Query('userId') userId?: string, @Query('includeRevoked') includeRevoked?: string) {
    return this.manage.listDevices(actor, { userId, includeRevoked: includeRevoked === 'true' });
  }

  @Post('devices/:id/disconnect')
  disconnect(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.disconnectDevice(actor, { deviceId: id });
  }

  @Get('tasks')
  tasks(
    @WebActor() actor: ManageActor,
    @Query('status') status?: string,
    @Query('days') days?: string,
    @Query('userId') userId?: string,
  ) {
    return this.manage.listTasks(actor, { status, days, userId });
  }

  /** {goal, startUrl?, userId?}: waits for the person's Start in the side panel (1 h). */
  @Post('tasks')
  requestTask(@WebActor() actor: ManageActor, @Body() body: { goal?: string; startUrl?: string; userId?: string }) {
    return this.manage.requestTask(actor, body ?? {});
  }

  @Get('tasks/:id')
  task(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.getTask(actor, { taskId: id });
  }

  @Post('tasks/:id/stop')
  stopTask(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.stopTask(actor, { taskId: id });
  }

  /** {url (10 min, null on local disk storage → use /image), expiresInSeconds, blurredFields, origin}. */
  @Get('screenshots/:id/url')
  screenshotUrl(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.screenshotUrl(actor, { screenshotId: id });
  }

  @Get('screenshots/:id/image')
  async screenshotImage(@WebActor() actor: ManageActor, @Param('id') id: string) {
    const obj = await this.screenshots.read(id, actor);
    if (!obj) throw new NotFoundException('That screenshot was not found.');
    const opts = { type: 'image/jpeg', disposition: `inline; filename="${id}.jpg"` };
    if (obj.buffer) return new StreamableFile(obj.buffer, opts);
    if (obj.path) return new StreamableFile(createReadStream(obj.path), opts);
    throw new NotFoundException('That screenshot was not found.');
  }

  @Get('settings')
  settings(@WebActor() actor: ManageActor) {
    return this.manage.getSettings(actor);
  }

  /** Any field of settings.browserHands (lists are whole lists here; allowedOrigins only on this page). */
  @Patch('settings')
  updateSettings(@WebActor() actor: ManageActor, @Body() body: Record<string, unknown>) {
    return this.manage.updateSettings(actor, body ?? {}, { web: true });
  }

  @Get('lookup/jobs')
  lookupJobs(@WebActor() actor: ManageActor, @Query('status') status?: string, @Query('userId') userId?: string) {
    return this.manage.getPhoneLookupJobs(actor, { status, userId });
  }

  /** {datasetKey, nameColumn, cityColumn?, extraColumns?, sources?, limitRows?, userId?} → job awaiting_start. */
  @Post('lookup/jobs')
  createLookup(@WebActor() actor: ManageActor, @Body() body: Record<string, unknown>) {
    return this.manage.startPhoneLookup(actor, body ?? {});
  }

  @Post('lookup/jobs/:id/start')
  startLookup(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.startPhoneLookupFromWeb(actor, id);
  }

  @Post('lookup/jobs/:id/pause')
  pauseLookup(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.pausePhoneLookup(actor, id);
  }

  @Post('lookup/jobs/:id/resume')
  resumeLookup(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.resumePhoneLookup(actor, id);
  }

  @Post('lookup/jobs/:id/cancel')
  cancelLookup(@WebActor() actor: ManageActor, @Param('id') id: string) {
    return this.manage.cancelPhoneLookup(actor, id);
  }
}
