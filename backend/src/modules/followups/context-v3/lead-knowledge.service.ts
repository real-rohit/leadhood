import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { customers } from '../../../core/database/schema/customers.js';
import {
  leads,
  leadStages,
  leadStates,
} from '../../../core/database/schema/leads.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import {
  buildLeadProfile,
  profileFields,
} from '../../leads/utils/lead-profile.util.js';
import {
  followupMessageText,
  unansweredOutboundTexts,
} from '../utils/followup-silence.util.js';
import { topicOf } from '../../memory/customer-file/customer-file.util.js';
import type { DealMemory } from '../../memory/customer-file/customer-file.contracts.js';
import {
  QUIET_PREP_PROVIDER,
  type QuietPrepForPrompt,
} from '../../episodes/contracts.js';
import type { CustomerLanguage, DraftTurn, KnownSlot } from './contracts.js';
import { loadBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.query.js';
import type { BusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.util.js';
import {
  customerLanguage,
  realCustomerName,
  slotOfFact,
  slotOfLabel,
  slotsAnsweredInChat,
} from './followup-context.util.js';

export type LeadKnowledge = {
  leadId: string;
  /** The business's own product words (business-vocabulary.util.ts). */
  vocab: BusinessVocabulary;
  conversationId: string | null;
  rawName: string | null;
  customerName: string | null;
  assignedUserId: string | null;
  stageName: string | null;
  stageKind: string | null;
  language: CustomerLanguage;
  chat: (DraftTurn & { id: string; at: string })[];
  unanswered: string[];
  known: Partial<Record<KnownSlot, string>>;
  facts: { topic: string; text: string }[];
  customerFileText: string;
  deal: DealMemory | null;
  prep: QuietPrepForPrompt | null;
  businessName: string | null;
  timeZone: string;
  lastCustomerAt: Date | null;
};

const CHAT_MESSAGES = 30;

/**
 * Everything P14 reads about one lead: the customer file (P5), deal memory, the prepared next move and best
 * follow-up time (P7), the chat, the org's lead fields. Read only; every query filters by org. The P5 / P7
 * services are taken lazily through ModuleRef so FollowupsModule does not import MemoryModule (no cycle);
 * when one is missing or switched off, the loader works from the chat and the lead fields alone.
 */
@Injectable()
export class LeadKnowledgeService {
  private readonly logger = new Logger(LeadKnowledgeService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  private lazy<T>(token: any): T | null {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return null;
    }
  }

  async load(
    organizationId: string,
    leadId: string,
    conversationId?: string | null,
  ): Promise<LeadKnowledge | null> {
    const db = this.database.db;
    const [lead] = await db
      .select({
        id: leads.id,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        aiMemory: leads.aiMemory,
        customerData: leads.customerData,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        stageName: leadStages.name,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);
    if (!lead) return null;
    const convId = conversationId || lead.conversationId || null;

    const [state] = await db
      .select({
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
        preferredLanguage: leadStates.preferredLanguage,
      })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);

    let contactName: string | null = null;
    let rows: {
      id: string;
      senderType: string;
      content: string | null;
      isInternal: boolean;
      createdAt: Date;
    }[] = [];
    if (convId) {
      const [conv] = await db
        .select({ contactName: customers.name })
        .from(conversations)
        .leftJoin(customers, eq(customers.id, conversations.customerId))
        .where(
          and(
            eq(conversations.id, convId),
            eq(conversations.organizationId, organizationId),
          ),
        )
        .limit(1);
      contactName = conv?.contactName ?? null;
      rows = await db
        .select({
          id: messages.id,
          senderType: messages.senderType,
          content: messages.content,
          isInternal: messages.isInternal,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, convId),
            eq(messages.organizationId, organizationId),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(CHAT_MESSAGES);
      rows.reverse();
    }
    const visible = rows.filter(
      (r) => !r.isInternal && r.senderType !== 'system',
    );
    const chat = visible
      .map((r): DraftTurn & { id: string; at: string } => ({
        id: r.id,
        role:
          r.senderType === 'customer'
            ? 'customer'
            : r.senderType === 'ai'
              ? 'ai'
              : 'staff',
        text: followupMessageText(r.content).slice(0, 600),
        at: r.createdAt.toISOString(),
      }))
      .filter((m) => m.text);
    const unanswered = unansweredOutboundTexts(
      rows.map((r) => ({
        senderType: r.senderType,
        content: r.content,
        isInternal: r.isInternal,
      })),
    );
    const lastCustomer = [...visible]
      .reverse()
      .find((r) => r.senderType === 'customer');

    // Known: chat answers, then the org's lead fields, then customer-file facts (later wins).
    const vocab = await loadBusinessVocabulary(this.database, organizationId);
    const known: Partial<Record<KnownSlot, string>> = slotsAnsweredInChat(
      chat,
      vocab,
    );
    try {
      const index = this.leadFields
        ? await this.leadFields.index(organizationId)
        : undefined;
      const profile = buildLeadProfile({
        facts: state?.facts as Record<string, unknown> | null,
        extractedData: state?.extractedData as Record<string, unknown> | null,
        customerData: lead.customerData as Record<string, unknown> | null,
        aiMemory: lead.aiMemory,
        record: lead,
        index,
      });
      for (const f of profileFields(profile)) {
        const slot = slotOfLabel(`${f.key} ${f.label}`, vocab);
        if (slot && slot !== 'name' && f.display)
          known[slot] = String(f.display).slice(0, 80);
      }
    } catch (err) {
      this.logger.debug(
        `lead fields not read for ${leadId}: ${String((err as Error)?.message || err)}`,
      );
    }

    // P5: customer file text + live facts (only when the org has the customer file on).
    let customerFileText = '';
    let facts: { topic: string; text: string; slotKey: string | null }[] = [];
    let deal: DealMemory | null = null;
    try {
      const { CustomerFileService } =
        await import('../../memory/customer-file/customer-file.service.js');
      const { DealMemoryService } =
        await import('../../memory/customer-file/deal-memory.service.js');
      const { MemoryStoreService } =
        await import('../../memory/memory-store.service.js');
      const file =
        this.lazy<InstanceType<typeof CustomerFileService>>(
          CustomerFileService,
        );
      const deals =
        this.lazy<InstanceType<typeof DealMemoryService>>(DealMemoryService);
      const store =
        this.lazy<InstanceType<typeof MemoryStoreService>>(MemoryStoreService);
      if (file) {
        const f = await file.getForPrompt(organizationId, leadId, 600);
        customerFileText = f.text || '';
      }
      if (customerFileText && store) {
        const live = await store.listLive(
          organizationId,
          [{ kind: 'lead', id: leadId } as any],
          { limit: 60 },
        );
        facts = live.map((x: any) => ({
          topic: topicOf(x),
          text: String(x.text || ''),
          slotKey: x.slotKey ?? null,
        }));
        for (const x of facts) {
          const slot = slotOfFact(x.slotKey, x.text, vocab);
          if (slot && x.topic !== 'objection' && x.topic !== 'promise')
            known[slot] = x.text.slice(0, 80);
        }
      }
      if (deals) deal = await deals.forLead(organizationId, leadId);
    } catch (err) {
      this.logger.debug(
        `customer file not read for ${leadId}: ${String((err as Error)?.message || err)}`,
      );
    }

    // P7: prepared next move + best follow-up time.
    let prep: QuietPrepForPrompt | null = null;
    try {
      const qp = this.lazy<{
        getForPrompt(o: string, l: string): Promise<QuietPrepForPrompt>;
      }>(QUIET_PREP_PROVIDER);
      if (qp) prep = await qp.getForPrompt(organizationId, leadId);
    } catch {
      prep = null;
    }

    const fileName = facts
      .find((x) => /^lead\.name/.test(String(x.slotKey || '')))
      ?.text?.replace(/^name:\s*/i, '');
    const customerName =
      realCustomerName(fileName) ||
      realCustomerName(lead.name) ||
      realCustomerName(contactName);
    if (customerName) known.name = customerName;

    const [biz] = await db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);

    return {
      leadId,
      vocab,
      conversationId: convId,
      rawName: lead.name || contactName || null,
      customerName,
      assignedUserId: lead.assignedUserId ?? null,
      stageName: lead.stageName ?? null,
      stageKind: lead.stageKind ?? null,
      language: customerLanguage(chat, state?.preferredLanguage),
      chat,
      unanswered,
      known,
      facts: facts.map(({ topic, text }) => ({ topic, text })),
      customerFileText,
      deal,
      prep: prep && prep.text ? prep : null,
      businessName: biz?.name ?? null,
      timeZone: await loadOrgTimezone(db, organizationId).catch(
        () => 'Asia/Kolkata',
      ),
      lastCustomerAt: lastCustomer?.createdAt ?? null,
    };
  }
}
