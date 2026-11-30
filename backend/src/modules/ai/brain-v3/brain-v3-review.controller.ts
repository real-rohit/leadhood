import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { dashboardViewerFromReq } from '../../custom-dashboards/custom-dashboards.service.js';
import { assertCanManageBrainV3 } from './brain-v3-settings.service.js';
import {
  BrainV3ReviewService,
  assertCanReviewBrainV3,
  v3SummaryFromTrace,
  type ReviewActor,
} from './brain-v3-review.service.js';
import {
  BrainV3PairVoteDto,
  BrainV3SandboxDraftDto,
} from './dto/brain-v3-review.dto.js';

function actorOf(req: any): ReviewActor {
  const v = dashboardViewerFromReq(req);
  return {
    organizationId: v.organizationId,
    userId: String(v.userId ?? ''),
    role: v.role,
  };
}

/** Chat brain v3 (P6): blind review of today's reply vs the v3 draft. Org from the session only. */
@Controller('ai/brain-v3/review')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class BrainV3ReviewController {
  constructor(
    private readonly review: BrainV3ReviewService,
    private readonly moduleRef: ModuleRef,
  ) {}

  @Get('pairs')
  pairs(
    @Req() req: any,
    @Query('filter') filter?: 'todo' | 'voted' | 'all',
    @Query('pattern') pattern?: string,
    @Query('source') source?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.review.listPairs(actorOf(req), {
      filter,
      pattern,
      source,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('pairs/:id/vote')
  vote(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BrainV3PairVoteDto,
  ) {
    return this.review.vote(actorOf(req), id, dto.choice, dto.note);
  }

  @Get('tally')
  tally(@Req() req: any) {
    return this.review.tally(actorOf(req));
  }

  /**
   * AI sandbox: a v3 draft for the newest customer message of a sandbox chat, saved as a pair beside
   * the reply today's AI gave. Owner / admin (it spends AI budget). Nothing is sent.
   */
  @Post('sandbox-draft')
  async sandboxDraft(@Req() req: any, @Body() dto: BrainV3SandboxDraftDto) {
    const actor = actorOf(req);
    assertCanManageBrainV3(actor.role);
    assertCanReviewBrainV3(actor.role);
    const { BrainV3Service } = await import('./brain-v3.service.js');
    const brain = this.moduleRef.get(BrainV3Service, { strict: false });
    if (!brain)
      throw new ServiceUnavailableException('Chat brain v3 is not available');
    const out = await brain.draftForConversation(
      actor.organizationId,
      dto.conversationId,
    );
    if (!out.rowId && out.reason === 'no_briefing')
      throw new NotFoundException(
        'Chat brain v3 has no briefing for this business yet',
      );
    if (!out.rowId)
      throw new NotFoundException('No customer message to answer in this chat');
    const turn = await this.review.turnRow(actor.organizationId, out.rowId);
    return {
      status: out.status,
      messages: (turn?.draft?.messages ?? []) as string[],
      summary: v3SummaryFromTrace(turn?.trace, turn?.draft),
      costUsd: turn?.costUsd == null ? null : Number(turn.costUsd),
      latencyMs: turn?.latencyMs ?? null,
      versionId: turn?.versionId ?? null,
      error: turn?.error ?? null,
    };
  }
}
