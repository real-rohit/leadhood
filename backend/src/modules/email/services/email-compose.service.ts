import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { emailAddresses } from '../../../core/database/schema/email.js';
import {
  emailCustomerId,
  normalizeEmailAddress,
} from '../utils/email-address.util.js';
import type { EmailActor } from './email-admin.service.js';

/**
 * Start an email chat from the CRM (web "Send email" on a lead, MCP send_email).
 * The chat is a normal inbox conversation (customerPhone = email:<address>), so the
 * reply lands in it and the agent / AI keep answering there.
 */
@Injectable()
export class EmailComposeService {
  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  async composeToLead(
    actor: EmailActor,
    input: {
      leadId?: string;
      to?: string;
      fromAddressId?: string;
      subject: string;
      text: string;
    },
  ) {
    const orgId = actor.organizationId;
    if (!orgId) throw new BadRequestException('Pick an organization first');
    if (!input.subject?.trim())
      throw new BadRequestException('Subject is required');
    if (!input.text?.trim()) throw new BadRequestException('Write a message');

    let lead: typeof leads.$inferSelect | undefined;
    if (input.leadId) {
      [lead] = await this.db
        .select()
        .from(leads)
        .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, orgId)))
        .limit(1);
      if (!lead) throw new NotFoundException('Lead not found');
    }
    const to = normalizeEmailAddress(input.to || lead?.email);
    if (!to)
      throw new BadRequestException(
        'This lead has no email address — add one first',
      );

    const boxes = await this.db
      .select()
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.organizationId, orgId),
          eq(emailAddresses.active, true),
          eq(emailAddresses.createLeads, true),
        ),
      )
      .orderBy(asc(emailAddresses.createdAt));
    const box = input.fromAddressId
      ? boxes.find((b) => b.id === input.fromAddressId)
      : boxes.find((b) => !b.userId) || boxes[0];
    if (!box)
      throw new BadRequestException(
        'No email address that can send to leads — the owner can add one in Settings → Email',
      );

    const customerPhone = emailCustomerId(to);
    let [conv] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.customerPhone, customerPhone),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!conv) {
      [conv] = await this.db
        .insert(conversations)
        .values({
          organizationId: orgId,
          customerPhone,
          customerId: lead?.customerId || null,
          activeLeadId: lead?.id || null,
          assignedUserId: lead?.assignedUserId || actor.userId,
          // A chat the agent starts: the AI waits until the customer answers.
          aiStatus: 'paused_by_human',
          lastMessageAt: new Date(),
        })
        .returning();
    }

    const { InboxService } = await import('../../inbox/inbox.service.js');
    const inbox = this.moduleRef.get(InboxService, { strict: false });
    const message = await inbox.sendMessage(
      orgId,
      actor.userId,
      conv.id,
      input.text,
      { emailSubject: input.subject.trim() },
      box.id,
      {
        userId: actor.userId,
        role: actor.isSuperAdmin ? 'owner' : actor.role || 'agent',
      },
    );
    return { conversationId: conv.id, from: box.address, to, message };
  }
}
