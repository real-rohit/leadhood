import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../custom-dashboards/custom-dashboards.service.js';
import { stripUnsetDtoFields } from '../../shared/utils/defined-only.util.js';
import { AssistantAgentService, type AssistantViewer } from './assistant-agent.service.js';
import { AssistantAutopilotService } from './assistant-autopilot.service.js';
import { AssistantBriefingService } from './assistant-briefing.service.js';
import { AssistantBudgetService } from './assistant-budget.service.js';
import { AssistantDraftsService } from './assistant-drafts.service.js';
import { AssistantEditionService } from './assistant-edition.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import { AssistantImpactService } from './assistant-impact.service.js';
import { impactRange } from './assistant-impact.util.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { AssistantSuggestionsService } from './assistant-suggestions.service.js';
import { frameToSse, sseComment, sseEvent } from './assistant-stream.util.js';
import { ASSISTANT_SURFACES, type AssistantSurface, type ChatContext, type ChatRequest } from './assistant.types.js';
import {
  AssistantChatDto,
  AutopilotRunItemDto,
  AssistantEventDto,
  AssistantMessagesQueryDto,
  DirectiveDto,
  DirectiveAnswerAskDto,
  DirectiveDoneDto,
  DirectiveListQueryDto,
  DirectiveNoteDto,
  DirectiveVoiceDto,
  AskBossDto,
  AnswerQuestionDto,
  SnoozeNudgeDto,
  NudgeFewerDto,
  SuggestionsReportQueryDto,
  UpdateDirectiveDto,
  WatchSettingsDto,
} from './dto/assistant.dto.js';
import { withHumanAction } from '../mcp/mcp-call-context.js';

/** The screen context of a chat turn (CONTRACT §4): only known fields, trimmed, ids shape-checked. */
export function chatContextOf(raw: unknown): ChatContext | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const c = raw as Record<string, unknown>;
  const str = (k: string, max: number) => (typeof c[k] === 'string' && (c[k] as string).trim() ? (c[k] as string).trim().slice(0, max) : undefined);
  const id = (k: string) => {
    const v = str(k, 80);
    return v && /^[A-Za-z0-9_-]{1,80}$/.test(v) ? v : undefined;
  };
  const surface = (ASSISTANT_SURFACES as readonly string[]).includes(String(c.surface)) ? (c.surface as AssistantSurface) : undefined;
  const out: ChatContext = {
    leadId: id('leadId'),
    conversationId: id('conversationId'),
    taskId: id('taskId'),
    directiveId: id('directiveId'),
    surface,
    intent: str('intent', 40),
    messageId: id('messageId'),
    selection: str('selection', 600),
    currentDraft: str('currentDraft', 2000),
    providerInstanceId: id('providerInstanceId'),
    clientTurnId: id('clientTurnId'),
  };
  return Object.values(out).some((v) => v !== undefined) ? out : undefined;
}

/** AI Agent (staff assistant) — docs/ai-agent/CONTRACT.md §3, §7. */
@Controller('assistant')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AssistantController {
  constructor(
    private readonly agent: AssistantAgentService,
    private readonly briefing: AssistantBriefingService,
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    private readonly edition: AssistantEditionService,
    private readonly impact: AssistantImpactService,
    private readonly drafts: AssistantDraftsService,
    private readonly autopilot: AssistantAutopilotService,
    private readonly budget: AssistantBudgetService,
    private readonly suggestions: AssistantSuggestionsService,
  ) {}

  private viewer(req: any): AssistantViewer {
    const v = dashboardViewerFromReq(req);
    return { ...v, permissions: req.membership?.permissions ?? [] };
  }

  private assertDirector(v: AssistantViewer) {
    if (!canDirect(v.role)) throw new ForbiddenException('Only the owner or an admin can do this');
  }

  @Get('status')
  status(@Req() req: any) {
    return this.agent.status(this.viewer(req));
  }

  /** Today's AI Agent spend against the org and member daily caps (any member, own numbers). */
  @Get('budget')
  budgetStatus(@Req() req: any) {
    const v = this.viewer(req);
    return this.budget.getStatus(v.organizationId, v.userId);
  }

  @Get('briefing')
  async getBriefing(@Req() req: any) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.briefing.briefing(v.organizationId, v);
  }

  @Get('messages')
  async messages(@Req() req: any, @Query() q: AssistantMessagesQueryDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    // Opening the thread = today's Morning Edition was seen (impact view).
    if (q.day === 'today' || (!q.day && !q.before)) void this.impact.markRead(v.organizationId, v.userId);
    if (q.day) return this.agent.messagesForDay(v, q.day);
    return this.agent.messages(v, q.before, q.limit ? Number(q.limit) : 30);
  }

  /** Rebuild today's Morning Edition in place (fresh numbers). */
  @Post('edition/refresh')
  @HttpCode(200)
  async refreshEdition(@Req() req: any) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return { message: await this.edition.refresh(v) };
  }

  @Delete('messages')
  async clear(@Req() req: any) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.agent.clear(v);
  }

  private chatInput(dto: AssistantChatDto): ChatRequest {
    const image =
      dto.image && typeof dto.image.base64 === 'string' && dto.image.base64
        ? {
            base64: dto.image.base64.replace(/^data:[^,]+,/, ''),
            mimeType: /^image\/[a-z0-9.+-]+$/i.test(String(dto.image.mimeType || '')) ? dto.image.mimeType : 'image/jpeg',
          }
        : undefined;
    const context = chatContextOf(dto.context);
    return { text: dto.text, image, context, voice: dto.voice === true };
  }

  @Post('chat')
  @HttpCode(200)
  chat(@Req() req: any, @Body() dto: AssistantChatDto) {
    return this.agent.chat(this.viewer(req), this.chatInput(dto));
  }

  /**
   * Same turn as POST /chat, streamed as Server-Sent Events: `step` (live thinking steps),
   * `status` (after 3 s without a step), `blocks` (cards as soon as a tool makes them), `text`
   * (final reply text, streaming providers only), then `message` ({messages}, same as /chat) or
   * `error` ({message}), then the stream closes.
   * Errors before the turn starts (agent off, bad body) are plain HTTP errors, so clients
   * can fall back to /chat.
   */
  @Post('chat/stream')
  async chatStream(@Req() req: any, @Res() reply: FastifyReply, @Body() dto: AssistantChatDto) {
    const viewer = this.viewer(req);
    const input = this.chatInput(dto);
    await this.agent.assertEnabled(viewer);

    reply.hijack();
    const raw = reply.raw;
    // Keep the headers Fastify hooks already set (CORS) — writeHead on raw skips reply.header().
    const preset = reply.getHeaders() as Record<string, string | string[] | number>;
    raw.writeHead(200, {
      ...preset,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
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
    // The member closed the screen: stop writing; the turn still finishes and is saved.
    raw.on('close', () => {
      open = false;
      clearInterval(heartbeat);
    });

    try {
      const out = await this.agent.chat(viewer, input, (frame) => write(frameToSse(frame)));
      write(sseEvent('message', out));
    } catch (err: any) {
      const res = typeof err?.getResponse === 'function' ? err.getResponse() : null;
      const message =
        (res && typeof res === 'object' && typeof (res as any).message === 'string' && (res as any).message) ||
        String(err?.message || 'Something went wrong');
      write(sseEvent('error', { message: message.slice(0, 300) }));
    } finally {
      clearInterval(heartbeat);
      open = false;
      if (!raw.writableEnded) raw.end();
    }
  }

  /** Stop: the member's turn in flight ends after its current step and saves what it has. */
  @Post('chat/stop')
  @HttpCode(200)
  stopChat(@Req() req: any) {
    return this.agent.stop(this.viewer(req));
  }

  @Post('actions/:id/confirm')
  @HttpCode(200)
  confirm(@Req() req: any, @Param('id') id: string) {
    return this.agent.confirm(this.viewer(req), id);
  }

  @Post('actions/:id/cancel')
  @HttpCode(200)
  cancel(@Req() req: any, @Param('id') id: string, @Body() body: { edited?: boolean } = {}) {
    // edited: the member sent their own edited text instead of the draft (no "Cancelled" line).
    return this.agent.cancel(this.viewer(req), id, { edited: body?.edited === true });
  }

  // POST /assistant/draft-reply (v2, SSE-capable) lives in assistant-call.controller.ts (WS-D).

  /** Autopilot (CONTRACT §11): prepare today's work as one approvable plan (nothing is sent). */
  @Post('autopilot/plan')
  @HttpCode(200)
  async autopilotPlan(@Req() req: any) {
    const v = this.viewer(req);
    await this.drafts.assertAgentOn(v);
    return this.autopilot.plan(v);
  }

  /** Run one approved Autopilot item as the member (each item once). */
  @Post('autopilot/run-item')
  @HttpCode(200)
  async autopilotRunItem(@Req() req: any, @Body() dto: AutopilotRunItemDto) {
    const v = this.viewer(req);
    await this.drafts.assertAgentOn(v);
    // The member's own tap on the row: the server-seen human action (AI Employees v2 plan §4).
    return withHumanAction(v.userId, () => this.autopilot.runItem(v, this.autopilot.actorFor(v), dto.planId, dto.itemId, dto.text));
  }

  @Post('events')
  @HttpCode(200)
  async event(@Req() req: any, @Body() dto: AssistantEventDto) {
    const v = this.viewer(req);
    // Telemetry (spec §3.9): what happened to a rendered suggestion / nudge. No model, no thread turn.
    if (dto.type === 'suggestion') {
      await this.agent.assertEnabled(v);
      if (!dto.suggestionId || !dto.result) throw new BadRequestException('suggestionId and result are required');
      await this.suggestions.result(v.organizationId, v.userId, dto.suggestionId, dto.result);
      return { messages: [] };
    }
    return this.agent.event(v, dto);
  }

  private director(req: any): { userId: string; role: string } {
    const v = this.viewer(req);
    return { userId: v.userId, role: v.role };
  }

  @Post('directives/:id/seen')
  @HttpCode(200)
  async seen(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.directives.markSeen(v.organizationId, v.userId, v.role, id);
  }

  /** Member: finished this instruction (optional note for the giver). */
  @Post('directives/:id/done')
  @HttpCode(200)
  async done(@Req() req: any, @Param('id') id: string, @Body() dto: DirectiveDoneDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.directives.markDone(v.organizationId, v.userId, v.role, id, dto?.note);
  }

  /** A note on an instruction by anyone it reaches (member, manager) or its giver. */
  @Post('directives/:id/note')
  @HttpCode(200)
  noteDirective(@Req() req: any, @Param('id') id: string, @Body() dto: DirectiveNoteDto) {
    const v = this.viewer(req);
    return this.directives.note(v.organizationId, this.director(req), id, dto.text);
  }

  /** Owner/admin: every instruction; manager: own + rows reaching their team (read-only). */
  @Get('directives')
  async listDirectives(@Req() req: any, @Query() q: DirectiveListQueryDto) {
    const v = this.viewer(req);
    return { directives: await this.directives.list(v.organizationId, this.director(req), q) };
  }

  /** Saved lead filter presets usable as an instruction segment (names only). */
  @Get('directives/segments')
  segments(@Req() req: any) {
    const v = this.viewer(req);
    return this.directives.segments(v.organizationId, this.director(req));
  }

  /** Lead count of one preset (on tap; Redis 10 min). */
  @Get('directives/segments/:id/count')
  segmentCount(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.segmentCount(v.organizationId, this.director(req), id);
  }

  @Get('directives/:id')
  getDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.get(v.organizationId, this.director(req), id);
  }

  @Post('directives')
  createDirective(@Req() req: any, @Body() dto: DirectiveDto) {
    const v = this.viewer(req);
    return this.directives.create(v.organizationId, this.director(req), dto);
  }

  /** A member asks the boss through the agent (any member with the agent on). */
  @Post('directives/ask')
  @HttpCode(200)
  async askBoss(@Req() req: any, @Body() dto: AskBossDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.directives.ask(v.organizationId, { userId: v.userId, role: v.role }, dto.text, dto.leadIds || []);
  }

  /** The boss answers a member's question. */
  @Post('directives/:id/answer')
  @HttpCode(200)
  answerQuestion(@Req() req: any, @Param('id') id: string, @Body() dto: AnswerQuestionDto) {
    const v = this.viewer(req);
    return this.directives.answer(v.organizationId, { userId: v.userId, role: v.role }, id, dto);
  }

  @Post('directives/voice')
  @HttpCode(200)
  uploadDirectiveVoice(@Req() req: any, @Body() dto: DirectiveVoiceDto) {
    const v = this.viewer(req);
    return this.directives.uploadVoice(v.organizationId, v.role, dto.fileData, dto.mimeType);
  }

  @Patch('directives/:id')
  updateDirective(@Req() req: any, @Param('id') id: string, @Body() dto: UpdateDirectiveDto) {
    const v = this.viewer(req);
    // DTO instances carry unset fields as undefined; only given ones change.
    const patch = Object.fromEntries(Object.entries(dto).filter(([, x]) => x !== undefined));
    return this.directives.update(v.organizationId, this.director(req), id, patch);
  }

  @Delete('directives/:id')
  archiveDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.archive(v.organizationId, this.director(req), id);
  }

  /** That's right — stamps confirmedAt and runs the held lead move. */
  @Post('directives/:id/confirm')
  @HttpCode(200)
  confirmDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.confirm(v.organizationId, this.director(req), id);
  }

  @Post('directives/:id/restate')
  @HttpCode(200)
  restateDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.restateNow(v.organizationId, this.director(req), id);
  }

  @Post('directives/:id/answer-ask')
  @HttpCode(200)
  answerDirectiveAsk(@Req() req: any, @Param('id') id: string, @Body() dto: DirectiveAnswerAskDto) {
    const v = this.viewer(req);
    return this.directives.answerAsk(v.organizationId, this.director(req), id, dto.index, dto.text);
  }

  /** Move now — run the held lead move. */
  @Post('directives/:id/run-assign')
  @HttpCode(200)
  runDirectiveAssign(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.runAssign(v.organizationId, this.director(req), id);
  }

  @Post('directives/:id/cancel-assign')
  @HttpCode(200)
  cancelDirectiveAssign(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.cancelAssign(v.organizationId, this.director(req), id);
  }

  /** Report now (SQL only). */
  @Post('directives/:id/report')
  @HttpCode(200)
  reportDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.reportNow(v.organizationId, this.director(req), id);
  }

  @Post('directives/:id/duplicate')
  @HttpCode(200)
  duplicateDirective(@Req() req: any, @Param('id') id: string) {
    const v = this.viewer(req);
    return this.directives.duplicate(v.organizationId, this.director(req), id);
  }

  @Get('audience')
  audience(@Req() req: any) {
    const v = this.viewer(req);
    return this.directives.audienceOptions(v.organizationId, this.director(req));
  }

  /** Owner/admin: is the AI Agent worth it? Use, cost, work done, before vs after. */
  @Get('impact')
  agentImpact(@Req() req: any, @Query('days') days?: string) {
    const v = this.viewer(req);
    this.assertDirector(v);
    return this.impact.impact(v.organizationId, impactRange(days));
  }

  // ---- Agent Watch (§7) ----

  @Get('nudges')
  async nudges(@Req() req: any) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.watch.nudges(v.organizationId, v);
  }

  @Post('nudges/:key/snooze')
  @HttpCode(200)
  async snooze(@Req() req: any, @Param('key') key: string, @Body() dto: SnoozeNudgeDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.watch.snooze(v.organizationId, v.userId, key, dto.minutes ?? 30);
  }

  /** "Fewer like this": quiet that kind for 7 days (`aiAgentQuiet[kind]`, weekly reset). `key` = "<kind>:<id>" or a bare kind. */
  @Post('nudges/:key/fewer')
  @HttpCode(200)
  async fewer(@Req() req: any, @Param('key') key: string, @Body() dto: NudgeFewerDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    const kind = (dto.kind || key.split(':')[0] || '').trim();
    return this.watch.fewer(v.organizationId, v.userId, kind, dto.suggestionId ?? null);
  }

  /** The member opened / acted on a nudge: it stays listed but stops pushing. */
  @Post('nudges/:key/touch')
  @HttpCode(200)
  async touch(@Req() req: any, @Param('key') key: string) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    await this.watch.touch(v.organizationId, v.userId, key);
    return { ok: true };
  }

  /** Acceptance per suggestion kind (owner/admin: whole org or one member; a member: own rows). */
  @Get('suggestions/report')
  async suggestionsReport(@Req() req: any, @Query() q: SuggestionsReportQueryDto) {
    const v = this.viewer(req);
    await this.agent.assertEnabled(v);
    return this.suggestions.report(v.organizationId, v, { days: q.days ? Number(q.days) : undefined, userId: q.userId ?? null });
  }

  @Get('watch-settings')
  watchSettings(@Req() req: any) {
    const v = this.viewer(req);
    this.assertDirector(v);
    return this.watch.getSettings(v.organizationId);
  }

  /** Provenance per field: { [field]: { byUserId, byName, at } } ("Set by {name} · {ago}"). */
  @Get('watch-settings/meta')
  watchSettingsMeta(@Req() req: any) {
    const v = this.viewer(req);
    this.assertDirector(v);
    return this.watch.getSettingsMeta(v.organizationId);
  }

  @Patch('watch-settings')
  updateWatchSettings(@Req() req: any, @Body() dto: WatchSettingsDto) {
    const v = this.viewer(req);
    return this.watch.updateSettings(v.organizationId, { userId: v.userId, role: v.role }, stripUnsetDtoFields(dto));
  }
}
