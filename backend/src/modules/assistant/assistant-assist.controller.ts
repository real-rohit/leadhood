import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { AssistantAgentService, type AssistantViewer } from './assistant-agent.service.js';
import { AssistantAssistService } from './assistant-assist.service.js';
import { AssistantCompanionService } from './assistant-companion.service.js';
import { AssistantQueueService, type QueueStep } from './assistant-queue.service.js';
import { sseComment, sseEvent } from './assistant-stream.util.js';
import {
  ApplySummaryDto,
  AssistDto,
  CallPrepDto,
  CompleteTaskDto,
  PriceCheckDto,
  QuoteDraftDto,
  ScheduleFollowupDto,
  StockLookupDto,
  TemplatePickDto,
  TimelineDto,
} from './dto/assistant-assist.dto.js';
import { withHumanAction } from '../mcp/mcp-call-context.js';

/**
 * Companion endpoints (CONTRACT §13, spec §3.7): lead panel, assist (rule cards first, model line
 * streamed), today line, thin tool wrappers, cheap navigation, pending call summaries. All behind
 * the member's AI Agent switch (`assertEnabled`); no turn counter on any of them.
 */
@Controller('assistant')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantAssistController {
  constructor(
    private readonly agent: AssistantAgentService,
    private readonly assist: AssistantAssistService,
    private readonly companion: AssistantCompanionService,
    private readonly queue: AssistantQueueService,
  ) {}

  private async viewer(req: any): Promise<AssistantViewer> {
    const v = dashboardViewerFromReq(req);
    const viewer = { ...v, permissions: req.membership?.permissions ?? [] };
    await this.agent.assertEnabled(viewer);
    return viewer;
  }

  @Get('lead/:id/panel')
  async panel(@Req() req: any, @Param('id') id: string) {
    return this.assist.panel(await this.viewer(req), id);
  }

  @Get('lead/:id/card')
  async leadCard(@Req() req: any, @Param('id') id: string) {
    return this.queue.card(await this.viewer(req), id);
  }

  @Post('lead/:id/timeline')
  @HttpCode(200)
  async timeline(@Req() req: any, @Param('id') id: string, @Body() dto: TimelineDto) {
    return this.companion.leadTimeline(await this.viewer(req), { leadId: id, days: dto.days, limit: dto.limit });
  }

  @Post('assist')
  @HttpCode(200)
  async assistCards(@Req() req: any, @Body() dto: AssistDto) {
    return this.assist.assist(await this.viewer(req), dto);
  }

  /** SSE: `blocks` (rule cards), then `blocks` (the model line as a draft) or nothing, then `message`. */
  @Post('assist/stream')
  async assistStream(@Req() req: any, @Res() reply: FastifyReply, @Body() dto: AssistDto) {
    const viewer = await this.viewer(req);
    // Rule cards are computed before the stream opens, so a bad request is a plain HTTP error.
    const first = await this.assist.assist(viewer, dto);
    reply.hijack();
    const raw = reply.raw;
    const preset = reply.getHeaders() as Record<string, string | string[] | number>;
    raw.writeHead(200, { ...preset, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    let open = true;
    const write = (chunk: string) => {
      if (!open || raw.writableEnded || raw.destroyed) return;
      try {
        raw.write(chunk);
      } catch {
        open = false;
      }
    };
    write(sseComment('open'));
    const heartbeat = setInterval(() => write(sseComment('ping')), 10_000);
    raw.on('close', () => {
      open = false;
      clearInterval(heartbeat);
    });
    try {
      await this.assist.assistStream(viewer, dto, (event, data) => write(sseEvent(event, data)), first);
    } catch (err: any) {
      write(sseEvent('error', { message: String(err?.message || 'Something went wrong').slice(0, 300) }));
    } finally {
      clearInterval(heartbeat);
      open = false;
      if (!raw.writableEnded) raw.end();
    }
  }

  @Get('today-line')
  async todayLine(@Req() req: any) {
    return this.queue.todayLine(await this.viewer(req));
  }

  @Post('price-check')
  @HttpCode(200)
  async priceCheck(@Req() req: any, @Body() dto: PriceCheckDto) {
    return this.companion.priceCheck(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('quote-draft')
  @HttpCode(200)
  async quoteDraft(@Req() req: any, @Body() dto: QuoteDraftDto) {
    return this.companion.quoteDraft(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('call-prep')
  @HttpCode(200)
  async callPrep(@Req() req: any, @Body() dto: CallPrepDto) {
    return this.companion.callPrep(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('template-pick')
  @HttpCode(200)
  async templatePick(@Req() req: any, @Body() dto: TemplatePickDto) {
    return this.companion.templatePick(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('schedule-followup')
  @HttpCode(200)
  async scheduleFollowup(@Req() req: any, @Body() dto: ScheduleFollowupDto) {
    return this.companion.scheduleFollowup(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('stock')
  @HttpCode(200)
  async stock(@Req() req: any, @Body() dto: StockLookupDto) {
    return this.companion.stockLookup(await this.viewer(req), dto as unknown as Record<string, unknown>);
  }

  @Post('queue/:action')
  @HttpCode(200)
  async queueStep(@Req() req: any, @Param('action') action: string) {
    const step: QueueStep = action === 'skip' ? 'skip' : action === 'done' ? 'done' : 'next';
    return this.queue.step(await this.viewer(req), step);
  }

  @Post('tasks/:id/complete')
  @HttpCode(200)
  async completeTask(@Req() req: any, @Param('id') id: string, @Body() dto: CompleteTaskDto) {
    return this.queue.completeTask(await this.viewer(req), id, dto.remark);
  }

  @Get('pending-summaries')
  async pendingSummaries(@Req() req: any) {
    return this.assist.pendingSummaries(await this.viewer(req));
  }

  @Post('summaries/:noteId/apply')
  @HttpCode(200)
  async applySummary(@Req() req: any, @Param('noteId') noteId: string, @Body() dto: ApplySummaryDto) {
    const viewer = await this.viewer(req);
    // The member's own Apply tap on the call summary card: the server-seen human action.
    return withHumanAction(viewer.userId, () => this.assist.applySummary(viewer, noteId, dto));
  }

  /** GET /assistant/turns/:clientTurnId → the stored assist result (Redis 10 min), for idempotent retries. */
  @Get('turns/:clientTurnId')
  async turn(@Req() req: any, @Param('clientTurnId') clientTurnId: string, @Query('leadId') _leadId?: string) {
    const viewer = await this.viewer(req);
    return this.assist.storedTurn(viewer, clientTurnId);
  }
}
