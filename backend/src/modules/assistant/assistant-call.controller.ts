import { Body, Controller, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { runWithAiContext } from './assistant-ai.adapter.js';
import { AssistantAgentService, type AssistantViewer } from './assistant-agent.service.js';
import { AssistantCallSummaryService } from './assistant-call-summary.service.js';
import { AssistantCoachService } from './assistant-coach.service.js';
import { AssistantDraftsService, DRAFT_OP } from './assistant-drafts.service.js';
import { sseComment, sseEvent } from './assistant-stream.util.js';
import type { AssistantMessage } from './assistant.types.js';
import { CallSummaryDto, CoachDto, ObjectionDto } from './dto/assistant-call.dto.js';
import { DraftReplyDto } from './dto/assistant.dto.js';

/**
 * WS-D model tools (spec §3.7): coach, structured objection, call summary and draft-reply v2.
 * All behind the member's AI Agent switch; over budget / model error → 200 with a `note`.
 */
@Controller('assistant')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantCallController {
  constructor(
    private readonly agent: AssistantAgentService,
    private readonly coachService: AssistantCoachService,
    private readonly summaries: AssistantCallSummaryService,
    private readonly drafts: AssistantDraftsService,
  ) {}

  private async viewer(req: any): Promise<AssistantViewer> {
    const v = dashboardViewerFromReq(req);
    const viewer = { ...v, permissions: req.membership?.permissions ?? [] };
    await this.agent.assertEnabled(viewer);
    return viewer;
  }

  /** What to say now (1–3 sendable lines in the customer's language), cached 6 h. */
  @Post('coach')
  @HttpCode(200)
  async coach(@Req() req: any, @Body() dto: CoachDto) {
    const v = await this.viewer(req);
    return runWithAiContext({ userId: v.userId, leadId: dto.leadId, intent: dto.intent || 'coach', surface: 'inbox' }, () => this.coachService.coach(v, dto));
  }

  /** Objection card: playbook + battlecard (rules) and 2 lines to say back. */
  @Post('objection')
  @HttpCode(200)
  async objection(@Req() req: any, @Body() dto: ObjectionDto) {
    const v = await this.viewer(req);
    return runWithAiContext({ userId: v.userId, leadId: dto.leadId, intent: 'objection', surface: 'inbox' }, () => this.coachService.objection(v, dto));
  }

  /** Summary card for a call: note + commitments saved at once, one confirm for stage / follow-up. */
  @Post('call-summary')
  @HttpCode(200)
  async callSummary(@Req() req: any, @Body() dto: CallSummaryDto) {
    const v = await this.viewer(req);
    return runWithAiContext({ userId: v.userId, leadId: dto.leadId, intent: 'call_summary', surface: 'call' }, () => this.summaries.summarize(v, dto));
  }

  /**
   * Reply draft v2 (nothing is sent). `Accept: text/event-stream` → SSE: one `blocks` frame with
   * the `draft` block (whole message: Gemini has no deltas, spec §3.8), then `message`.
   */
  @Post('draft-reply')
  async draftReply(@Req() req: any, @Res() reply: FastifyReply, @Body() dto: DraftReplyDto) {
    const v = await this.viewer(req);
    const run = () => runWithAiContext({ userId: v.userId, leadId: dto.leadId, intent: dto.variant || 'draft', surface: 'inbox' }, () => this.drafts.draft(v, dto));
    const accept = String(req.headers?.accept || '');
    if (!accept.includes('text/event-stream')) {
      const out = await run();
      return reply.status(200).send(out);
    }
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
      const out = await run();
      if (out.block) write(sseEvent('blocks', { blocks: [out.block] }));
      const message: AssistantMessage = {
        id: `draft-${out.block?.cacheKey ?? dto.leadId}`,
        role: 'assistant',
        text: out.text,
        blocks: out.block ? [out.block] : [],
        createdAt: new Date().toISOString(),
        meta: { op: out.text && !out.cached ? DRAFT_OP : undefined, llm: !!out.text && !out.cached, note: out.note ?? null },
      };
      write(sseEvent('message', { messages: [message] }));
    } catch (err: any) {
      write(sseEvent('error', { message: String(err?.message || 'Something went wrong').slice(0, 300) }));
    } finally {
      clearInterval(heartbeat);
      open = false;
      if (!raw.writableEnded) raw.end();
    }
  }
}
