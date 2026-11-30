import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversationEvents,
  leadFollowups,
  proformaInvoices,
} from '../../../core/database/schema/index.js';
import {
  POLICY_DEAL_EVENT_TYPES,
  type DealMemory,
} from './customer-file.contracts.js';
import {
  buildDealMemory,
  dealItemsFromFollowups,
  dealItemsFromLedger,
  dealItemsFromProformas,
} from './deal-memory.util.js';

const LEDGER_LIMIT = 80;

/**
 * Deal memory per lead (top-seller deep dive §2.2): every commercial thing said to this customer, from
 * the experience ledger (any event whose payload carries `dealKind`, see DealLedgerPayload), sent
 * proformas and scheduled follow-ups (promises). Built on read, so it is never stale; every query is
 * scoped by organization_id + lead_id.
 */
@Injectable()
export class DealMemoryService {
  constructor(private readonly database: DatabaseService) {}

  async forLead(
    organizationId: string,
    leadId: string,
    now = new Date(),
  ): Promise<DealMemory> {
    const db = this.database.db;
    const [ledger, pis, fus] = await Promise.all([
      db
        .select({
          id: conversationEvents.id,
          type: conversationEvents.eventType,
          payload: conversationEvents.payload,
          at: conversationEvents.createdAt,
          actorKind: conversationEvents.actorKind,
        })
        .from(conversationEvents)
        .where(
          and(
            eq(conversationEvents.organizationId, organizationId),
            eq(conversationEvents.leadId, leadId),
            or(
              sql`${conversationEvents.payload} ? 'dealKind'`,
              inArray(conversationEvents.eventType, [
                ...POLICY_DEAL_EVENT_TYPES,
              ] as any),
            ),
          ),
        )
        .orderBy(desc(conversationEvents.createdAt))
        .limit(LEDGER_LIMIT),
      db
        .select({
          id: proformaInvoices.id,
          number: proformaInvoices.number,
          status: proformaInvoices.status,
          currency: proformaInvoices.currency,
          grandTotal: proformaInvoices.grandTotal,
          validUntil: proformaInvoices.validUntil,
          sentAt: proformaInvoices.sentAt,
          createdAt: proformaInvoices.createdAt,
        })
        .from(proformaInvoices)
        .where(
          and(
            eq(proformaInvoices.organizationId, organizationId),
            eq(proformaInvoices.leadId, leadId),
            eq(proformaInvoices.kind, 'proforma'),
          ),
        )
        .orderBy(desc(proformaInvoices.createdAt))
        .limit(10),
      db
        .select({
          id: leadFollowups.id,
          subject: leadFollowups.subject,
          status: leadFollowups.status,
          dueAt: leadFollowups.dueAt,
          completedAt: leadFollowups.completedAt,
          createdAt: leadFollowups.createdAt,
          type: leadFollowups.type,
        })
        .from(leadFollowups)
        .where(
          and(
            eq(leadFollowups.organizationId, organizationId),
            eq(leadFollowups.leadId, leadId),
          ),
        )
        .orderBy(desc(leadFollowups.createdAt))
        .limit(10),
    ]);
    return buildDealMemory([
      ...dealItemsFromLedger(ledger, now),
      ...dealItemsFromProformas(pis, now),
      ...dealItemsFromFollowups(fus),
    ]);
  }
}
