import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { DeviceAuthGuard, type DeviceRequestContext } from '../../ai-employees/device/device-auth.guard.js';
import { StudioFlowService, type FlowDeviceCaller } from './studio-flow.service.js';

const DeviceCtx = createParamDecorator((_: unknown, ctx: ExecutionContext): DeviceRequestContext => {
  const req = ctx.switchToHttp().getRequest<{ deviceAuth?: DeviceRequestContext }>();
  if (!req.deviceAuth?.device) throw new HttpException({ error: 'device_auth' }, 401);
  return req.deviceAuth;
});

const caller = (ctx: DeviceRequestContext, req: { headers: Record<string, unknown> }): FlowDeviceCaller => {
  const v = req.headers['x-viq-ext-version'];
  // The version the extension sends on this call; the paired one when it sends none.
  const ext = typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v : ctx.device!.extVersion;
  return { organizationId: ctx.organizationId, userId: ctx.userId, deviceId: ctx.device!.id, extVersion: ext };
};

/**
 * Google Flow for Video Studio, from the Leadhood Capture extension (1.10.0+). Every route is
 * POST and signed with the device key (DeviceAuthGuard, the same rules as /api/device/*). The
 * extension pulls batches and the next job, sends one log line per step, fetches the reference
 * photos as bytes, uploads the finished file raw and closes the job. Confirm / decline are sent
 * only from the panel's own trusted click on the confirm card.
 */
@Controller('device/flow')
@UseGuards(DeviceAuthGuard)
export class StudioFlowDeviceController {
  constructor(private readonly flow: StudioFlowService) {}

  /** {} → {usable, dailyCap, usedToday, thumbnails, notice, batches: [confirm cards], job | null}. */
  @Post('pull')
  @HttpCode(200)
  pull(@DeviceCtx() ctx: DeviceRequestContext, @Req() req: { headers: Record<string, unknown> }) {
    return this.flow.pull(caller(ctx, req));
  }

  @Post('batches/:batchId/confirm')
  @HttpCode(200)
  confirm(@DeviceCtx() ctx: DeviceRequestContext, @Req() req: { headers: Record<string, unknown> }, @Param('batchId') batchId: string) {
    return this.flow.confirm(caller(ctx, req), batchId);
  }

  @Post('batches/:batchId/decline')
  @HttpCode(200)
  decline(@DeviceCtx() ctx: DeviceRequestContext, @Req() req: { headers: Record<string, unknown> }, @Param('batchId') batchId: string) {
    return this.flow.decline(caller(ctx, req), batchId);
  }

  /** {step, text}: one line of the visible log; keeps the job's lease alive. */
  @Post('jobs/:id/progress')
  @HttpCode(200)
  progress(
    @DeviceCtx() ctx: DeviceRequestContext,
    @Req() req: { headers: Record<string, unknown> },
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.flow.progress(caller(ctx, req), id, body);
  }

  /** The reference photo `i` of the running job, as raw bytes. */
  @Post('jobs/:id/refs/:i')
  @HttpCode(200)
  async ref(
    @DeviceCtx() ctx: DeviceRequestContext,
    @Req() req: { headers: Record<string, unknown> },
    @Param('id') id: string,
    @Param('i') i: string,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.flow.refFile(caller(ctx, req), id, Math.max(0, Math.min(5, Number(i) || 0)));
    reply.header('Content-Type', file.mime);
    reply.header('Cache-Control', 'no-store');
    return reply.send(file.buffer);
  }

  /** Raw file (Content-Type application/octet-stream), ?mimeType=video/mp4&part=main|thumbnail. */
  @Post('jobs/:id/upload')
  @HttpCode(200)
  upload(
    @DeviceCtx() ctx: DeviceRequestContext,
    @Req() req: { body?: unknown; headers: Record<string, unknown> },
    @Param('id') id: string,
    @Query('mimeType') mimeType: string,
    @Query('part') part: string,
  ) {
    return this.flow.upload(caller(ctx, req), id, req.body, mimeType, part === 'thumbnail' ? 'thumbnail' : 'main');
  }

  /** {ok: true} after the upload, or {ok: false, code, message}. */
  @Post('jobs/:id/finish')
  @HttpCode(200)
  finish(
    @DeviceCtx() ctx: DeviceRequestContext,
    @Req() req: { headers: Record<string, unknown> },
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.flow.finish(caller(ctx, req), id, body ?? {});
  }
}
