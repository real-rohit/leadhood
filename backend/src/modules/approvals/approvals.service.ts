import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DatabaseService } from '../../core/database/database.service.js';
import { eq, and, sql } from 'drizzle-orm';
import { approvalRequests } from '../../core/database/schema/business_rules.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { InboxService } from '../inbox/inbox.service.js';

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly inboxService: InboxService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async getPendingApprovals(organizationId: string) {
    const rawRequests = await this.db.db
      .select({
        id: approvalRequests.id,
        artifactId: approvalRequests.artifactId,
        requestedDiscount: approvalRequests.requestedDiscount,
        status: approvalRequests.status,
        reason: approvalRequests.reason,
        requestedBy: approvalRequests.requestedBy,
        createdAt: approvalRequests.createdAt,
        convCustomerPhone: conversations.customerPhone,
        // One name per approval: a chat can carry several leads (deals), and a join on leads
        // returned the same approval once per lead. The newest lead that is not deleted wins.
        convCustomerName: sql<string | null>`(
          SELECT l.name FROM ${leads} l
          WHERE l.conversation_id = ${conversations.id} AND l.deleted_at IS NULL
          ORDER BY l.created_at DESC
          LIMIT 1
        )`,
      })
      .from(approvalRequests)
      .leftJoin(
        conversations,
        eq(approvalRequests.artifactId, conversations.id),
      )
      .where(
        and(
          eq(approvalRequests.organizationId, organizationId),
          eq(approvalRequests.status, 'pending'),
        ),
      );

    return rawRequests.map((req) => {
      return {
        id: req.id,
        artifactId: req.artifactId, // the conversation id (inbox links)
        requestedDiscount: req.requestedDiscount,
        status: req.status,
        reason: req.reason,
        requestedBy: req.requestedBy,
        createdAt: req.createdAt,
        customerName: req.convCustomerName,
        customerPhone: req.convCustomerPhone,
      };
    });
  }

  async approveRequest(
    organizationId: string,
    requestId: string,
    decisionMakerId: string,
  ) {
    const [request] = await this.db.db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, requestId),
          eq(approvalRequests.organizationId, organizationId),
        ),
      );

    if (!request) throw new NotFoundException('Approval request not found');
    if (request.status !== 'pending')
      throw new BadRequestException('Request is no longer pending');

    // 1. Resolve actual conversationId and verify it exists
    const conversationId: string | null = request.artifactId;

    let conversationExists = false;
    if (conversationId) {
      const [conv] = await this.db.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      if (conv) conversationExists = true;
    }

    // 2. Update Request
    await this.db.db
      .update(approvalRequests)
      .set({ status: 'approved', decisionMakerId, updatedAt: new Date() })
      .where(eq(approvalRequests.id, requestId));

    // 3. Add a system note and resume AI (if conversation exists)
    if (conversationExists && conversationId) {
      try {
        await this.inboxService.addNote(
          organizationId,
          decisionMakerId,
          conversationId,
          `Manager approved the custom pricing request.`,
        );

        await this.inboxService.resumeAi(
          organizationId,
          decisionMakerId,
          conversationId,
        );
      } catch (err: any) {
        this.logger.error(
          `Failed to update inbox after approval ${requestId}: ${err.message}`,
          err.stack,
        );
      }
    }

    return { success: true, status: 'approved' };
  }

  async rejectRequest(
    organizationId: string,
    requestId: string,
    decisionMakerId: string,
    reason?: string,
  ) {
    const [request] = await this.db.db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, requestId),
          eq(approvalRequests.organizationId, organizationId),
        ),
      );

    if (!request) throw new NotFoundException('Approval request not found');
    if (request.status !== 'pending')
      throw new BadRequestException('Request is no longer pending');

    // 1. Resolve actual conversationId and verify it exists
    const conversationId: string | null = request.artifactId;

    let conversationExists = false;
    if (conversationId) {
      const [conv] = await this.db.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      if (conv) conversationExists = true;
    }

    // 2. Update Request
    await this.db.db
      .update(approvalRequests)
      .set({
        status: 'rejected',
        decisionMakerId,
        reason: reason || 'Manager rejected',
        updatedAt: new Date(),
      })
      .where(eq(approvalRequests.id, requestId));

    // 3. Add a system note (if conversation exists)
    if (conversationExists && conversationId) {
      try {
        await this.inboxService.addNote(
          organizationId,
          decisionMakerId,
          conversationId,
          `Manager rejected the custom pricing request. Reason: ${reason || 'None'}`,
        );
      } catch (err: any) {
        this.logger.error(
          `Failed to update inbox after rejection ${requestId}: ${err.message}`,
          err.stack,
        );
      }
    }

    // We do not resume AI, the manager will handle it.

    return { success: true, status: 'rejected' };
  }

  async counterRequest(
    organizationId: string,
    requestId: string,
    decisionMakerId: string,
    newDiscountPercent: number,
    reason?: string,
  ) {
    const [request] = await this.db.db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.id, requestId),
          eq(approvalRequests.organizationId, organizationId),
        ),
      );

    if (!request) throw new NotFoundException('Approval request not found');
    if (request.status !== 'pending')
      throw new BadRequestException('Request is no longer pending');

    // 1. Resolve actual conversationId and verify it exists
    const conversationId: string | null = request.artifactId;

    let conversationExists = false;
    if (conversationId) {
      const [conv] = await this.db.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId));
      if (conv) conversationExists = true;
    }

    // 2. Update Request
    await this.db.db
      .update(approvalRequests)
      .set({
        status: 'countered',
        decisionMakerId,
        approvedDiscount: newDiscountPercent.toString(),
        reason: reason || 'Manager countered',
        updatedAt: new Date(),
      })
      .where(eq(approvalRequests.id, requestId));

    // 3. Add a system note and resume AI (if conversation exists)
    if (conversationExists && conversationId) {
      try {
        await this.inboxService.addNote(
          organizationId,
          decisionMakerId,
          conversationId,
          `System Instruction for AI: The manager has countered the discount request. They approved a maximum discount of ${newDiscountPercent}%. Please present this counter-offer to the customer.`,
        );

        await this.inboxService.resumeAi(
          organizationId,
          decisionMakerId,
          conversationId,
        );

        this.eventEmitter.emit('messages.aggregated', {
          organizationId,
          timestamp: new Date(),
          conversationId,
          contactId: conversationId,
          content: `[SYSTEM: Manager has countered the request to ${newDiscountPercent}% maximum discount. Present the offer now.]`,
          channel: 'system',
        });
      } catch (err: any) {
        this.logger.error(
          `Failed to update inbox after counter ${requestId}: ${err.message}`,
          err.stack,
        );
      }
    }

    return { success: true, status: 'countered' };
  }
}
