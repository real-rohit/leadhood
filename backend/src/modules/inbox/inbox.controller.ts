import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Inject,
  Headers,
  forwardRef,
} from '@nestjs/common';
import { PhoneCallEventsService } from '../agent-reports/phone-call-events.service.js';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { InboxService } from './inbox.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { CreateLeadFromCallDto } from './dto/create-lead-from-call.dto.js';
import { AssignConversationDto } from './dto/assign-conversation.dto.js';
import {
  UpdateLabelsDto,
  UpdatePausedReplyIgnoreWordsDto,
  UpdateQuickNotesDto,
} from './dto/update-labels.dto.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { SendMessageDto } from './dto/send-message.dto.js';
import { CreateNoteDto } from './dto/create-note.dto.js';
import { SimulateMessageDto } from './dto/simulate-message.dto.js';
import { ResumeAiDto } from './dto/resume-ai.dto.js';
import { safeOutboundSendAuditFromRequest } from './utils/outbound-send-audit.util.js';
import { cleanProductIds } from '../vendors/vendor-product-source.util.js';

/** Send audit + the products the message shows (kept on the message metadata). */
function withProductIds<T extends object>(audit: T | undefined, productIds: unknown): (T & { productIds?: string[] }) | undefined {
  const ids = cleanProductIds(productIds);
  if (!ids.length) return audit;
  return { ...((audit || {}) as T), productIds: ids };
}

@Controller('inbox')
@UseGuards(JwtAuthGuard)
export class InboxController {
  constructor(
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    private readonly phoneCallEvents: PhoneCallEventsService,
  ) {}

  /** Recording of a call made before this account took over the phone. */
  private async isBeforeAccountSwitch(
    orgId: string,
    userId: string,
    deviceId: string | undefined,
    body: { startedAt?: string; calledAt?: string },
  ): Promise<boolean> {
    const floor = await this.phoneCallEvents.deviceCallFloor(
      orgId,
      userId,
      deviceId,
    );
    return PhoneCallEventsService.beforeDeviceFloor(
      floor,
      body.startedAt || body.calledAt,
    );
  }

  /**
   * Turn a non-CRM call into a lead: creates (or reuses) the lead for the
   * call's number, then moves the number's earlier calls and stored
   * recordings onto it.
   */
  @Post('calls/:eventId/create-lead')
  @HttpCode(HttpStatus.OK)
  async createLeadFromCall(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('eventId') eventId: string,
    @Body() body: CreateLeadFromCallDto,
  ) {
    const call = await this.inboxService.callEventForLeadCreation(orgId, eventId, {
      userId,
      role,
    });
    const lead = await this.leadsService.create(
      orgId,
      userId,
      { name: body.name?.trim() || `+${call.phoneDigits}`, phone: call.phoneDigits } as any,
      { userId, role },
    );
    const attached = await this.inboxService.attachNonCrmCallsToLead(orgId, lead.id);
    return { leadId: lead.id, conversationId: lead.conversationId ?? null, ...attached };
  }

  @Get('conversations')
  async listConversations(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('assignedUserId') assignedUserId?: string,
    @Query('aiStatus') aiStatus?: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('providerInstanceId') providerInstanceId?: string,
    @Query('originInstanceId') originInstanceId?: string,
    @Query('escalationCategory') escalationCategory?: string,
    @Query('channel') channel?: string,
    @Query('messagesAfter') messagesAfter?: string,
    @Query('messagesBefore') messagesBefore?: string,
    @Query('followupDue') followupDue?: string,
    @Query('followupCountMin') followupCountMin?: number,
    @Query('followupCountMax') followupCountMax?: number,
    @Query('label') label?: string,
    @Query('filters') filters?: string,
    @Query('stageId') stageId?: string,
    @Query('segmentId') segmentId?: string,
    @Query('hasCallRecording') hasCallRecording?: string,
    @Query('campaignId') campaignId?: string,
    @Query('followupOutcome') followupOutcome?: string,
    @Query('phoneCountryCode') phoneCountryCode?: string,
    @Query('city') city?: string,
    @Query('callBucket') callBucket?: string,
    @Query('hasVisits') hasVisits?: string,
    @Query('filledFormId') filledFormId?: string,
    @Query('sort') sort?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.inboxService.listConversations(
      orgId,
      {
        status,
        search,
        assignedUserId,
        aiStatus,
        whatsappInstanceId,
        providerInstanceId,
        originInstanceId,
        escalationCategory,
        channel,
        messagesAfter,
        messagesBefore,
        followupDue,
        followupCountMin:
          followupCountMin !== undefined ? Number(followupCountMin) : undefined,
        followupCountMax:
          followupCountMax !== undefined ? Number(followupCountMax) : undefined,
        label,
        filters,
        stageId,
        segmentId,
        hasCallRecording,
        campaignId,
        followupOutcome,
        phoneCountryCode,
        city,
        callBucket,
        hasVisits,
        filledFormId,
        sort,
        // Without a limit this returned every conversation (121 MB) and ran the backend out of heap.
        limit: Math.min(Number(limit) > 0 ? Number(limit) : 50, 500),
        offset: offset ? Number(offset) : undefined,
      },
      { userId, role },
    );
  }

  /** Must be registered before `conversations/:id` routes. */
  @Get('conversations/facets')
  async getConversationFacets(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('assignedUserId') assignedUserId?: string,
    @Query('aiStatus') aiStatus?: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('providerInstanceId') providerInstanceId?: string,
    @Query('originInstanceId') originInstanceId?: string,
    @Query('escalationCategory') escalationCategory?: string,
    @Query('channel') channel?: string,
    @Query('messagesAfter') messagesAfter?: string,
    @Query('messagesBefore') messagesBefore?: string,
    @Query('followupDue') followupDue?: string,
    @Query('followupCountMin') followupCountMin?: number,
    @Query('followupCountMax') followupCountMax?: number,
    @Query('label') label?: string,
    @Query('filters') filters?: string,
    @Query('stageId') stageId?: string,
    @Query('segmentId') segmentId?: string,
    @Query('campaignId') campaignId?: string,
    @Query('followupOutcome') followupOutcome?: string,
    @Query('phoneCountryCode') phoneCountryCode?: string,
    @Query('city') city?: string,
    @Query('callBucket') callBucket?: string,
    @Query('hasVisits') hasVisits?: string,
    @Query('filledFormId') filledFormId?: string,
  ) {
    return this.inboxService.getConversationFacets(
      orgId,
      {
        status,
        search,
        assignedUserId,
        aiStatus,
        whatsappInstanceId,
        providerInstanceId,
        originInstanceId,
        escalationCategory,
        channel,
        messagesAfter,
        messagesBefore,
        followupDue,
        followupCountMin:
          followupCountMin !== undefined ? Number(followupCountMin) : undefined,
        followupCountMax:
          followupCountMax !== undefined ? Number(followupCountMax) : undefined,
        label,
        filters,
        stageId,
        segmentId,
        campaignId,
        followupOutcome,
        phoneCountryCode,
        city,
        callBucket,
        hasVisits,
        filledFormId,
      },
      { userId, role },
    );
  }

  /**
   * Customer photo gallery — inbound images from chats, linked to leads.
   * Intended for sales agents researching similar market products.
   */
  @Get('photo-gallery')
  async listPhotoGallery(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('search') search?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('stageId') stageId?: string,
    @Query('assignedUserId') assignedUserId?: string,
    @Query('priority') priority?: string,
    @Query('tag') tag?: string,
    @Query('instanceId') instanceId?: string,
    @Query('segmentId') segmentId?: string,
    @Query('engagementStatusId') engagementStatusId?: string,
    @Query('intentId') intentId?: string,
    @Query('nurtureDeliveryState') nurtureDeliveryState?: string,
    @Query('filters') filters?: string,
  ) {
    return this.inboxService.listPhotoGallery(
      orgId,
      {
        search,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
        startDate,
        endDate,
        stageId,
        assignedUserId,
        priority,
        tag,
        instanceId,
        segmentId,
        engagementStatusId,
        intentId,
        nurtureDeliveryState,
        filters,
      },
      { userId, role },
    );
  }

  @Get('labels/catalog')
  async getLabelCatalog(@CurrentUser('organizationId') orgId: string) {
    return this.inboxService.getLabelCatalog(orgId);
  }

  /** Only owner / admin can add, rename or delete tags in the org tag list. */
  @Put('labels/catalog')
  async updateLabelCatalog(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateLabelsDto,
  ) {
    return this.inboxService.updateLabelCatalog(orgId, dto.labels, { userId, role });
  }

  /** Preset texts for internal notes (call outcomes etc.). */
  @Get('quick-notes')
  async getQuickNotes(@CurrentUser('organizationId') orgId: string) {
    return this.inboxService.getQuickNotes(orgId);
  }

  @Put('quick-notes')
  async updateQuickNotes(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateQuickNotesDto,
  ) {
    return this.inboxService.updateQuickNotes(orgId, dto.notes, { userId, role });
  }

  /** Words that alone never open a paused-chat task (greetings, wishes). */
  @Get('paused-reply/ignore-words')
  async getPausedReplyIgnoreWords(@CurrentUser('organizationId') orgId: string) {
    return this.inboxService.getPausedReplyIgnoreWords(orgId);
  }

  @Put('paused-reply/ignore-words')
  @UseGuards(OrganizationRoleGuard)
  @RequireRole('owner', 'admin', 'manager')
  async updatePausedReplyIgnoreWords(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: UpdatePausedReplyIgnoreWordsDto,
  ) {
    return this.inboxService.updatePausedReplyIgnoreWords(orgId, dto);
  }

  /** Chat labels that switch the AI off for a chat (no reply, handoff or follow-up). */
  @Get('labels/ai-stop')
  async getAiStopLabels(@CurrentUser('organizationId') orgId: string) {
    return this.inboxService.getAiStopLabels(orgId);
  }

  @Put('labels/ai-stop')
  @UseGuards(OrganizationRoleGuard)
  @RequireRole('owner', 'admin', 'manager')
  async updateAiStopLabels(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: UpdateLabelsDto,
  ) {
    return this.inboxService.updateAiStopLabels(orgId, dto.labels);
  }

  @Post('broadcast')
  @HttpCode(HttpStatus.OK)
  async broadcast(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body()
    body: { leadIds: string[]; content: string; templateName?: string },
  ) {
    return this.inboxService.broadcast(orgId, userId, role, body);
  }

  /** Must be registered before `conversations/:id` routes. */
  @Get('conversations/ids')
  async listConversationIds(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('assignedUserId') assignedUserId?: string,
    @Query('aiStatus') aiStatus?: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('providerInstanceId') providerInstanceId?: string,
    @Query('originInstanceId') originInstanceId?: string,
    @Query('escalationCategory') escalationCategory?: string,
    @Query('channel') channel?: string,
    @Query('messagesAfter') messagesAfter?: string,
    @Query('messagesBefore') messagesBefore?: string,
    @Query('followupDue') followupDue?: string,
    @Query('followupCountMin') followupCountMin?: number,
    @Query('followupCountMax') followupCountMax?: number,
    @Query('label') label?: string,
    @Query('filters') filters?: string,
    @Query('stageId') stageId?: string,
    @Query('segmentId') segmentId?: string,
    @Query('hasCallRecording') hasCallRecording?: string,
    @Query('campaignId') campaignId?: string,
    @Query('followupOutcome') followupOutcome?: string,
    @Query('city') city?: string,
    @Query('limit') limit?: number,
  ) {
    return this.inboxService.listConversationIds(
      orgId,
      {
        status,
        search,
        assignedUserId,
        aiStatus,
        whatsappInstanceId,
        providerInstanceId,
        originInstanceId,
        escalationCategory,
        channel,
        messagesAfter,
        messagesBefore,
        followupDue,
        followupCountMin:
          followupCountMin !== undefined ? Number(followupCountMin) : undefined,
        followupCountMax:
          followupCountMax !== undefined ? Number(followupCountMax) : undefined,
        label,
        filters,
        stageId,
        segmentId,
        hasCallRecording,
        campaignId,
        followupOutcome,
        city,
        limit: limit ? Number(limit) : undefined,
      },
      { userId, role },
    );
  }

  @Get('conversations/:id')
  async getConversation(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    const liveId = await this.inboxService.resolveLiveConversationId(orgId, id);
    const page = await this.inboxService.listConversations(
      orgId,
      { conversationId: liveId, limit: 1 },
      { userId, role },
    );
    const items = Array.isArray(page)
      ? page
      : ((page as { items?: unknown[] }).items ?? []);
    const item = items[0];
    if (!item) {
      throw new NotFoundException('Conversation not found');
    }
    return item;
  }

  @Get('conversations/:id/messages')
  async getMessages(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Query('limit') limit?: number,
    @Query('before') before?: string,
    @Query('callRecordingsOnly') callRecordingsOnly?: string,
  ) {
    return this.inboxService.getMessages(
      orgId,
      conversationId,
      { userId, role },
      {
        limit: limit ? Number(limit) : undefined,
        before,
        callRecordingsOnly:
          callRecordingsOnly === 'true' ||
          callRecordingsOnly === '1' ||
          callRecordingsOnly === 'yes',
      },
    );
  }

  @Get('conversations/:id/notes')
  async getNotes(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Query('limit') limit?: number,
    @Query('before') before?: string,
  ) {
    return this.inboxService.getNotes(
      orgId,
      conversationId,
      { userId, role },
      {
        limit: limit ? Number(limit) : undefined,
        before,
      },
    );
  }

  @Post('conversations/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  async sendMessage(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body() dto: SendMessageDto,
    @Req() req: FastifyRequest,
  ) {
    const sent = await this.inboxService.sendMessage(
      orgId,
      userId,
      conversationId,
      dto.content,
      withProductIds(safeOutboundSendAuditFromRequest(req), dto.productIds),
      dto.providerInstanceId,
      { userId, role },
    );
    // The app shows the vendor box under a sent vendor product straight away (team with the Vendors page).
    return dto.productIds?.length ? this.inboxService.withVendorSources(orgId, { userId, role }, sent) : sent;
  }

  @Post('conversations/:id/messages/:messageId/retry')
  @HttpCode(HttpStatus.OK)
  async retryFailedMessage(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Param('messageId') messageId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.inboxService.retryFailedMessage(
      orgId,
      userId,
      conversationId,
      messageId,
      { userId, role },
      safeOutboundSendAuditFromRequest(req),
    );
  }

  @Post('conversations/:id/upload-media')
  @HttpCode(HttpStatus.OK)
  async uploadMessageMedia(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body('fileName') fileName: string,
    @Body('mimeType') mimeType: string,
    @Body('fileData') fileData: string,
  ) {
    return this.inboxService.uploadMessageMedia(
      orgId,
      conversationId,
      fileName,
      mimeType,
      fileData,
      { userId, role },
    );
  }

  /** Upload call recording → internal note with audio (never sent to customer). */
  @Post('conversations/:id/import-call-recording')
  @HttpCode(HttpStatus.CREATED)
  async importCallRecording(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Headers('x-device-id') deviceId: string | undefined,
    @Param('id') conversationId: string,
    @Body()
    body: {
      fileName: string;
      mimeType: string;
      fileData: string;
      summary?: string;
      leadId?: string;
      calledAt?: string;
      guideAi?: boolean;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
      originalFileName?: string;
      matchMethod?: string;
    },
  ) {
    if (await this.isBeforeAccountSwitch(orgId, userId, deviceId, body)) {
      return { skipped: true as const, reason: 'before_account_switch' as const };
    }
    return this.inboxService.importCallRecording(
      orgId,
      userId,
      conversationId,
      body,
      { userId, role },
    );
  }

  /** Upload a recording that did not match a CRM lead (no Whisper on this path). */
  @Post('import-non-crm-call-recording')
  @HttpCode(HttpStatus.CREATED)
  async importNonCrmCallRecording(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Headers('x-device-id') deviceId: string | undefined,
    @Body()
    body: {
      fileName: string;
      mimeType: string;
      fileData: string;
      calledAt?: string;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
      originalFileName?: string;
      matchMethod?: string;
    },
  ) {
    if (await this.isBeforeAccountSwitch(orgId, userId, deviceId, body)) {
      return { skipped: true as const, reason: 'before_account_switch' as const };
    }
    return this.inboxService.importNonCrmCallRecording(orgId, userId, body, {
      userId,
      role,
    });
  }

  @Post('non-crm-call-recordings/promote')
  @HttpCode(HttpStatus.OK)
  async promoteNonCrmCallRecording(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { sourceFingerprint: string; name?: string; phone?: string },
  ) {
    return this.inboxService.promoteNonCrmCallRecording(orgId, userId, body, {
      userId,
      role,
    });
  }

  @Post('conversations/:id/notes')
  @HttpCode(HttpStatus.CREATED)
  async addNote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body() dto: CreateNoteDto,
  ) {
    return this.inboxService.addNote(
      orgId,
      userId,
      conversationId,
      dto.content,
      {
        userId,
        role,
      },
      {
        mediaUrl: dto.mediaUrl,
        storageKey: dto.storageKey,
        mediaType: dto.mediaType,
        fileName: dto.fileName,
      },
    );
  }

  @Put('conversations/:id/assign')
  async assignConversation(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body() dto: AssignConversationDto,
  ) {
    return this.inboxService.assignConversation(
      orgId,
      userId,
      conversationId,
      dto.assignedUserId || null,
      { userId, role },
    );
  }

  @Put('conversations/:id/labels')
  async updateLabels(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body() dto: UpdateLabelsDto,
  ) {
    return this.inboxService.updateLabels(orgId, conversationId, dto.labels, {
      userId,
      role,
    });
  }

  @Put('conversations/:id/status')
  async updateStatus(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body('status') status: string,
  ) {
    return this.inboxService.updateStatus(orgId, conversationId, status, {
      userId,
      role,
    });
  }

  @Post('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  async markAsRead(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
  ) {
    return this.inboxService.markAsRead(orgId, conversationId, {
      userId,
      role,
    });
  }

  @Post('conversations/simulate-incoming')
  @HttpCode(HttpStatus.CREATED)
  async simulateIncoming(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: SimulateMessageDto,
  ) {
    return this.inboxService.simulateIncoming(
      orgId,
      dto.customerPhone,
      dto.content,
      dto.customerName,
    );
  }

  @Post('conversations/:id/pause-ai')
  @HttpCode(HttpStatus.OK)
  async pauseAi(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body('reason') reason?: string,
  ) {
    return this.inboxService.pauseAi(
      orgId,
      userId,
      conversationId,
      reason || 'Manually paused by user',
      'paused_by_human',
      { autoResume: true, skipTaskCreation: true },
      { userId, role },
    );
  }

  @Post('conversations/:id/resume-ai')
  @HttpCode(HttpStatus.OK)
  async resumeAi(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
    @Body() dto: ResumeAiDto,
  ) {
    return this.inboxService.resumeAi(
      orgId,
      userId,
      conversationId,
      {
        hint: dto.hint,
        force: dto.force,
      },
      { userId, role },
    );
  }

  @Get('conversations/:id/escalation')
  async getEscalationState(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
  ) {
    return this.inboxService.getConversationEscalationState(
      orgId,
      conversationId,
      { userId, role },
    );
  }

  /** Must be registered before `conversations/:id` routes. */
  @Get('blocked')
  async listBlocked(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.inboxService.listBlockedConversations(orgId, { userId, role });
  }

  @Post('conversations/:id/block')
  @HttpCode(HttpStatus.OK)
  async blockConversation(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
  ) {
    return this.inboxService.blockConversation(orgId, conversationId, userId, {
      userId,
      role,
    });
  }

  @Post('conversations/:id/unblock')
  @HttpCode(HttpStatus.OK)
  async unblockConversation(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
  ) {
    return this.inboxService.unblockConversation(
      orgId,
      conversationId,
      userId,
      { userId, role },
    );
  }

  @Delete('conversations/:id')
  @HttpCode(HttpStatus.OK)
  async deleteConversation(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') conversationId: string,
  ) {
    return this.inboxService.deleteConversation(orgId, conversationId, {
      userId,
      role,
    });
  }

  /** Call recordings the current user attached (manage / rematch UI). */
  @Get('call-recordings')
  async listMyCallRecordings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('crmLead') crmLead?: string,
    @Query('direction') direction?: string,
  ) {
    const crmRaw = String(crmLead || '')
      .trim()
      .toLowerCase();
    const crmLeadFilter =
      crmRaw === 'true' || crmRaw === '1' || crmRaw === 'crm'
        ? true
        : crmRaw === 'false' || crmRaw === '0' || crmRaw === 'non_crm'
          ? false
          : undefined;
    return this.inboxService.listMyCallRecordings(
      orgId,
      userId,
      {
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
        search: search?.trim() || undefined,
        from: from?.trim() || undefined,
        to: to?.trim() || undefined,
        crmLead: crmLeadFilter,
        direction: direction?.trim() || undefined,
        // Manage UI is always "my attachments".
        mineOnly: true,
      },
      { userId, role },
    );
  }

  /**
   * Dry-run (default) or apply repair for call recordings whose filename phone
   * does not match the chat they were attached to.
   */
  @Post('call-recordings/repair-mismatches')
  @HttpCode(HttpStatus.OK)
  async repairMismatchedCallRecordings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body?: { dryRun?: boolean; limit?: number; phone?: string },
  ) {
    return this.inboxService.repairMismatchedCallRecordings(
      orgId,
      userId,
      {
        dryRun: body?.dryRun,
        limit: body?.limit,
        phone: body?.phone,
      },
      { userId, role },
    );
  }

  @Delete('call-recordings/by-activity/:activityId')
  @HttpCode(HttpStatus.OK)
  async deleteCallRecordingByActivity(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('activityId') activityId: string,
  ) {
    return this.inboxService.deleteCallRecordingByActivity(
      orgId,
      userId,
      activityId,
      { userId, role },
    );
  }

  @Delete('call-recordings/:noteId')
  @HttpCode(HttpStatus.OK)
  async deleteCallRecordingNote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('noteId') noteId: string,
  ) {
    return this.inboxService.deleteCallRecordingNote(orgId, userId, noteId, {
      userId,
      role,
    });
  }

  @Post('call-recordings/:noteId/reassign')
  @HttpCode(HttpStatus.OK)
  async reassignCallRecordingNote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('noteId') noteId: string,
    @Body() body: { conversationId: string; leadId?: string },
  ) {
    return this.inboxService.reassignCallRecordingNote(
      orgId,
      userId,
      noteId,
      body,
      { userId, role },
    );
  }
}
