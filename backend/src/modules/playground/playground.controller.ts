import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Req,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseService } from '../../core/database/database.service.js';
import { eq, and, isNull, desc, sql, inArray } from 'drizzle-orm';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import {
  leads,
  leadActivities,
  leadStages,
  leadStates,
} from '../../core/database/schema/leads.js';
import {
  aiLearningReviews,
  aiDecisionTraces,
} from '../../core/database/schema/ai_training.js';
import {
  whatsappInstances,
  whatsappWebhookLogs,
} from '../../core/database/schema/whatsapp.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { InboxService } from '../inbox/inbox.service.js';
import { UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CoachingService } from '../ai/services/coaching.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { PlaygroundCleanupService } from './playground-cleanup.service.js';
import { PlaygroundTemplateSimService } from './playground-template-sim.service.js';

@Controller('playground')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class PlaygroundController {
  constructor(
    private readonly db: DatabaseService,
    private readonly inboxService: InboxService,
    @InjectQueue('evolution-webhooks') private readonly webhooksQueue: Queue,
    private readonly coachingService: CoachingService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly playgroundCleanup: PlaygroundCleanupService,
    private readonly templateSim: PlaygroundTemplateSimService,
  ) {}

  @Post('session/start')
  async startSession(
    @Req() req: any,
    @Body()
    body: {
      phone: string;
      simulateTemplate?: {
        templateName: string;
        templateLanguage?: string;
        whatsappInstanceId?: string;
        bodyText?: string;
      };
    },
  ) {
    const orgId = req.user.organizationId;
    const phone = body.phone.replace(/[^0-9]/g, '');

    // 1. Ensure dummy playground instance exists
    const playgroundInstanceId = `playground_instance_${orgId}`;
    await this.db.db
      .insert(whatsappInstances)
      .values({
        organizationId: orgId,
        name: 'Playground Dummy Instance',
        phoneNumber: '+10000000000',
        provider: 'evolution',
        providerInstanceId: playgroundInstanceId,
        status: 'CONNECTED',
        isDefault: false,
      })
      .onConflictDoUpdate({
        target: whatsappInstances.providerInstanceId,
        set: {
          status: 'CONNECTED',
        },
      });

    // 2. Find or Create conversation/lead by simulating an incoming message if it doesn't exist
    let conv = await this.db.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.customerPhone, phone),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      await this.inboxService.simulateIncoming(
        orgId,
        phone,
        '',
        '',
        playgroundInstanceId,
        true,
      );
      conv = await this.db.db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.customerPhone, phone),
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
    }

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conv[0].id),
          eq(leads.organizationId, orgId),
        ),
      )
      .limit(1);

    let seedResult: {
      templateCtx: any;
      bodySource: string | null;
    } | null = null;

    if (lead && body.simulateTemplate?.templateName) {
      seedResult = await this.templateSim.seedLeadForTemplateSim({
        orgId,
        leadId: lead.id,
        conversationId: conv[0].id,
        simulate: body.simulateTemplate,
      });
    }

    await this.playgroundCleanup.cleanupOrganizationExcept(orgId, conv[0].id);

    return {
      success: true,
      conversationId: conv[0].id,
      simulateTemplate: seedResult?.templateCtx
        ? {
            templateName: seedResult.templateCtx.templateName,
            bodyText: seedResult.templateCtx.bodyText,
            bodySource: seedResult.bodySource,
          }
        : null,
    };
  }

  /** AI Sandbox: simulate a template send mid-chat (keeps the lead's memory) — §10aw. */
  @Post('session/send-template')
  async sendTemplate(
    @Req() req: any,
    @Body()
    body: {
      phone: string;
      templateName: string;
      templateLanguage?: string;
      bodyText?: string;
    },
  ) {
    const orgId = req.user.organizationId;
    const phone = String(body?.phone || '').replace(/[^0-9]/g, '');
    const templateName = String(body?.templateName || '').trim();
    if (!phone || !templateName) {
      throw new BadRequestException('phone and templateName are required');
    }
    const [conv] = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.customerPhone, phone),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    const [lead] = conv
      ? await this.db.db
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.conversationId, conv.id),
              eq(leads.organizationId, orgId),
            ),
          )
          .limit(1)
      : [];
    if (!conv || !lead) {
      throw new NotFoundException(
        'No sandbox session for this number — start one first',
      );
    }
    const result = await this.templateSim.sendTemplateToSandboxLead({
      orgId,
      leadId: lead.id,
      conversationId: conv.id,
      simulate: {
        templateName,
        templateLanguage: body.templateLanguage,
        bodyText: body.bodyText,
      },
    });
    return {
      success: true,
      templateName: result.templateCtx.templateName,
      bodyText: result.templateCtx.bodyText,
      bodySource: result.bodySource,
    };
  }

  @Post('message')
  async sendMessage(
    @Req() req: any,
    @Body() body: { phone: string; text: string },
  ) {
    const orgId = req.user.organizationId;
    const phone = body.phone.replace(/[^0-9]/g, '');
    const text = body.text;
    const playgroundInstanceId = `playground_instance_${orgId}`;

    // Create a mock Evolution API webhook payload for an incoming message
    const mockPayload = {
      event: 'messages.upsert',
      instance: playgroundInstanceId,
      data: {
        key: {
          id: String(Date.now()),
          fromMe: false,
          remoteJid: `${phone}@s.whatsapp.net`,
        },
        message: {
          conversation: text,
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
    };

    // Store in webhook logs
    const [log] = await this.db.db
      .insert(whatsappWebhookLogs)
      .values({
        providerInstanceId: playgroundInstanceId,
        eventType: 'messages.upsert',
        payload: mockPayload,
      })
      .returning();

    // Enqueue webhook for processing
    await this.webhooksQueue.add('process-webhook', {
      logId: log.id,
      payload: mockPayload,
    });

    return { success: true, message: 'Message sent to pipeline' };
  }

  @Get('debug/:conversationId')
  async getDebugInfo(
    @Req() req: any,
    @Param('conversationId') conversationId: string,
  ) {
    const orgId = req.user.organizationId;

    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        stage: leadStages.name,
        priority: leads.priority,
        value: leads.value,
        aiMemory: leads.aiMemory,
        tags: leads.tags,
        extractedData: leadStates.extractedData,
        facts: leadStates.facts,
        runtimeContext: leadStates.runtimeContext,
        objections: leadStates.objections,
        commitments: leadStates.commitments,
        customerType: nurtureSegments.label,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
      .leftJoin(leadStates, eq(leads.id, leadStates.leadId))
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.organizationId, orgId),
        ),
      );

    if (!lead) {
      return { lead: null, activities: [] };
    }

    const recentActivities = await this.db.db
      .select()
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, lead.id),
          eq(leadActivities.organizationId, orgId),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(15);

    let leadState: Record<string, unknown> | null = null;
    if (lead.extractedData) {
      leadState = {
        extractedData: lead.extractedData || {},
        runtimeContext: lead.runtimeContext,
        objections: lead.objections || [],
        commitments: lead.commitments || [],
      };
    }

    return {
      lead: {
        id: lead.id,
        name: lead.name,
        stage: lead.stage,
        customerType: lead.customerType,
        // What the new engine saves (update_lead_info / save_lead_memory) — §10ax.
        facts: lead.facts || {},
        priority: lead.priority,
        value: lead.value,
        aiMemory: lead.aiMemory,
        tags: lead.tags,
        leadState,
      },
      activities: recentActivities,
    };
  }

  @Get('session/active')
  async getActiveSession(@Req() req: any) {
    const orgId = req.user.organizationId;
    const playgroundInstanceId = `playground_instance_${orgId}`;

    // Find the most recent message for this playground instance (matches with or without agent suffix)
    const [latestMessage] = await this.db.db
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, orgId),
          sql`${messages.metadata}->>'providerInstanceId' LIKE ${playgroundInstanceId + '%'}`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    if (!latestMessage) {
      return { active: false };
    }

    // Get the conversation details
    const [conv] = await this.db.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, latestMessage.conversationId),
          isNull(conversations.deletedAt),
        ),
      );

    if (!conv) {
      return { active: false };
    }

    return {
      active: true,
      conversationId: conv.id,
      phone: conv.customerPhone,
    };
  }

  @Post('session/reset')
  async resetSession(@Req() req: any, @Body() body: { phone: string }) {
    const orgId = req.user.organizationId;
    const phone = body.phone.replace(/[^0-9]/g, '');

    // Find all conversations for this phone number (even deleted ones) to completely wipe them
    const convs = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.customerPhone, phone),
          eq(conversations.organizationId, orgId),
        ),
      );

    if (convs.length === 0) {
      return { success: true };
    }

    const convIds = convs.map((c) => c.id);

    // 1. Delete associated workflow runs (using raw SQL because of JSONB context)
    // Actually it's easier to just wipe workflow runs for the org that have this conversation ID in their context
    // NOTE: workflow_runs table does not exist in this schema, so this is disabled.
    // for (const cid of convIds) {
    //   await this.db.db.execute(sql`
    //     DELETE FROM workflow_runs
    //     WHERE organization_id = ${orgId}
    //     AND context->>'conversationId' = ${cid}
    //   `);
    // }

    // 2. Hard delete leads
    await this.db.db
      .delete(leads)
      .where(inArray(leads.conversationId, convIds));

    // 3. Hard delete conversations (this cascades to messages)
    await this.db.db
      .delete(conversations)
      .where(inArray(conversations.id, convIds));

    return { success: true };
  }

  @Post('session/rewind')
  async rewindSession(
    @Req() req: any,
    @Body() body: { conversationId: string; messageId: string },
  ) {
    const orgId = req.user.organizationId;
    const { conversationId, messageId } = body;

    const [conv] = await this.db.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    const [targetMsg] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, orgId),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);

    if (!targetMsg) {
      throw new NotFoundException('Target message not found');
    }

    const allMsgs = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(messages.createdAt);

    const msgIndex = allMsgs.findIndex((m) => m.id === messageId);
    if (msgIndex === -1) {
      throw new NotFoundException('Message not found in conversation');
    }

    let snapshot: any = null;
    for (let i = msgIndex; i >= 0; i--) {
      const meta = allMsgs[i].metadata as any;
      if (meta?.playgroundLeadStateSnapshot) {
        snapshot = meta.playgroundLeadStateSnapshot;
        break;
      }
    }

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.organizationId, orgId),
        ),
      )
      .limit(1);

    if (lead) {
      if (snapshot) {
        await this.db.db
          .update(leadStates)
          .set({
            extractedData: snapshot.extractedData || {},
            runtimeContext: snapshot.runtimeContext || {},
            objections: snapshot.objections || [],
            commitments: snapshot.commitments || [],
            updatedAt: new Date(),
          })
          .where(eq(leadStates.leadId, lead.id));
      } else {
        await this.db.db
          .update(leadStates)
          .set({
            extractedData: {},
            runtimeContext: {},
            objections: [],
            commitments: [],
            updatedAt: new Date(),
          })
          .where(eq(leadStates.leadId, lead.id));
      }
    }

    const subsequentMsgIds = allMsgs.slice(msgIndex + 1).map((m) => m.id);
    if (subsequentMsgIds.length > 0) {
      await this.db.db
        .delete(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            inArray(messages.id, subsequentMsgIds),
          ),
        );
    }

    this.realtimeGateway.emitToOrganization(orgId, 'playground_rewound', {
      conversationId,
    });

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: conv,
    });

    return { success: true };
  }

  @Get('trace/:messageId')
  async getTrace(@Req() req: any, @Param('messageId') messageId: string) {
    const orgId = req.user.organizationId;

    // First, try to fetch it from the message metadata (fast, typical case for playground)
    const [msg] = await this.db.db
      .select({
        metadata: messages.metadata,
        conversationId: messages.conversationId,
      })
      .from(messages)
      .where(
        and(eq(messages.id, messageId), eq(messages.organizationId, orgId)),
      );

    if (!msg) {
      throw new NotFoundException('Message not found');
    }

    const meta = msg.metadata as any;
    if (meta?.decisionTrace) {
      return meta.decisionTrace;
    }

    // If not in metadata, check the ai_decision_traces table
    const [trace] = await this.db.db
      .select()
      .from(aiDecisionTraces)
      .where(
        and(
          eq(aiDecisionTraces.messageId, messageId),
          eq(aiDecisionTraces.organizationId, orgId),
        ),
      );

    if (trace) {
      return {
        intent: trace.intent,
        intentConfidence: 100, // Not stored in schema currently, mock it
        rulesUsed: trace.rulesUsed,
        toolsCalled: trace.toolsCalled,
      };
    }

    // Default empty trace
    return {
      intent: 'Unknown',
      intentConfidence: 0,
      rulesUsed: [],
      toolsCalled: [],
    };
  }

  @Post('coach')
  async submitCoaching(
    @Req() req: any,
    @Body() body: { messageId: string; feedbackText: string },
  ) {
    const orgId = req.user.organizationId;

    // 1. Fetch message and its metadata
    const [msg] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, body.messageId),
          eq(messages.organizationId, orgId),
        ),
      );

    if (!msg) {
      throw new NotFoundException('Message not found');
    }

    // 2. If it was flagged, persist the transient decision trace so the coaching agent can use it
    const meta = msg.metadata as any;
    if (meta?.decisionTrace) {
      // Check if it's already in the DB to avoid duplicates
      const [existingTrace] = await this.db.db
        .select()
        .from(aiDecisionTraces)
        .where(
          and(
            eq(aiDecisionTraces.messageId, body.messageId),
            eq(aiDecisionTraces.organizationId, orgId),
          ),
        );

      if (!existingTrace) {
        await this.db.db.insert(aiDecisionTraces).values({
          organizationId: orgId,
          conversationId: msg.conversationId,
          messageId: body.messageId,
          intent: meta.decisionTrace.intent || 'Unknown',
          rulesUsed: meta.decisionTrace.rulesUsed || [],
          toolsCalled: meta.decisionTrace.toolsCalled || [],
        });
      }
    }

    // 3. Draft the rule asynchronously or synchronously. The coaching service handles saving to pending state and emitting ws.
    // For now we will run it but we shouldn't block the request if it takes too long.
    // Wait, the frontend might be okay with waiting a few seconds, or we can fire and forget.
    // Let's fire and forget so the UI is responsive.
    this.coachingService
      .draftRule(orgId, msg.conversationId, body.messageId, body.feedbackText)
      .catch((e) => {
        console.error('Error drafting rule in background', e);
      });

    return { success: true };
  }

  @Post('coach/sessions')
  async createCoachingSession(
    @Req() req: any,
    @Body() body: { relatedMessageId?: string },
  ) {
    const orgId = req.user.organizationId;
    return this.coachingService.createSession(orgId, body.relatedMessageId);
  }

  @Get('coach/sessions')
  async getCoachingSessions(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.coachingService.fetchSessions(orgId);
  }

  @Get('coach/sessions/:sessionId/messages')
  async getSessionMessages(
    @Req() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    const orgId = req.user.organizationId;
    return this.coachingService.fetchSessionMessages(orgId, sessionId);
  }

  @Post('coach/sessions/:sessionId/message')
  async appendSessionMessage(
    @Req() req: any,
    @Param('sessionId') sessionId: string,
    @Body()
    body: {
      content: string;
    },
  ) {
    const orgId = req.user.organizationId;
    return this.coachingService.chatWithCoach(orgId, sessionId, body.content);
  }
}
