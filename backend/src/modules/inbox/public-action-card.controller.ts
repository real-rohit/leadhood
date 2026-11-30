import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Query,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  NotFoundException,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ActionCardService } from './services/action-card.service.js';
import { safeOutboundSendAuditFromRequest } from './utils/outbound-send-audit.util.js';

@Controller('public/action-card')
export class PublicActionCardController {
  constructor(private readonly actionCardService: ActionCardService) {}

  private parseLimit(limit?: string): number {
    if (!limit) return 50;
    const parsed = parseInt(limit, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      throw new BadRequestException('Invalid limit');
    }
    return Math.min(parsed, 100);
  }

  @Get()
  async getActionCard(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.actionCardService.getActionCard(leadId, agentId, {
      limit: this.parseLimit(limit),
      before,
    });
  }

  @Get('messages')
  async getActionCardMessages(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ) {
    return this.actionCardService.getActionCardMessages(leadId, agentId, {
      limit: this.parseLimit(limit),
      before,
    });
  }

  @Post('reply')
  @HttpCode(HttpStatus.OK)
  async sendReply(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Req() req: FastifyRequest,
    @Body('text') text: string,
    @Body('mediaUrl') mediaUrl?: string,
    @Body('storageKey') storageKey?: string,
  ) {
    return this.actionCardService.sendReply(
      leadId,
      agentId,
      text,
      mediaUrl,
      storageKey,
      safeOutboundSendAuditFromRequest(req, 'action_card'),
    );
  }

  @Post('notes')
  @HttpCode(HttpStatus.OK)
  async addInternalNote(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Body('text') text: string,
  ) {
    return this.actionCardService.addInternalNote(leadId, agentId, text);
  }

  @Post('upload')
  @HttpCode(HttpStatus.OK)
  async uploadMedia(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Body('fileName') fileName: string,
    @Body('mimeType') mimeType: string,
    @Body('fileData') fileData: string,
  ) {
    return this.actionCardService.uploadMedia(
      leadId,
      agentId,
      fileName,
      mimeType,
      fileData,
    );
  }

  @Post('acknowledge-personal-reply')
  @HttpCode(HttpStatus.OK)
  async acknowledgePersonalReply(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Body('note') note?: string,
    @Body('snoozeUntil') snoozeUntil?: string,
  ) {
    return this.actionCardService.acknowledgePersonalReply(
      leadId,
      agentId,
      note,
      snoozeUntil,
    );
  }

  @Get('media')
  async serveMedia(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Query('key') storageKey: string,
    @Res() res: FastifyReply,
  ) {
    if (!storageKey) {
      throw new NotFoundException('Media key is required');
    }
    const file = await this.actionCardService.serveActionCardMedia(
      leadId,
      agentId,
      storageKey,
    );
    res.header('Content-Type', file.mimeType);
    res.header('Cache-Control', 'private, max-age=3600');
    const fileName = storageKey.split('/').pop() || 'download';
    res.header(
      'Content-Disposition',
      `inline; filename="${fileName.replace(/"/g, '')}"`,
    );
    if (file.path) {
      const { createReadStream } = await import('node:fs');
      return res.send(createReadStream(file.path));
    }
    return res.send(file.buffer);
  }

  @Post('agent-feedback')
  @HttpCode(HttpStatus.OK)
  async submitAgentFeedback(
    @Query('leadId') leadId: string,
    @Query('agentId') agentId: string,
    @Body()
    body: {
      stageId?: string;
      reassignToUserId?: string;
      aiContext?: string;
      resumeAi?: boolean;
      /** S3: with a Won stage, the sale amount, or valueSkipped when the agent skips it. */
      saleValue?: number;
      valueSkipped?: boolean;
    },
  ) {
    return this.actionCardService.submitAgentFeedback(leadId, agentId, body);
  }
}
