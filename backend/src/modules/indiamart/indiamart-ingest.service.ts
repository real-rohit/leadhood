import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { LeadRoutingService } from '../leads/routing/lead-routing.service.js';
import { isAnyOrgInternalPhone } from '../leads/utils/org-internal-phones.loader.js';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import {
  leadActivities,
  leads,
  leadStages,
} from '../../core/database/schema/leads.js';
import {
  indiamartConnections,
  indiamartLeads,
} from '../../core/database/schema/indiamart.js';
import { EventBusService } from '../../core/events/event-bus.service.js';
import { withHumanInboxActivity } from '../inbox/utils/human-inbox-activity.util.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  extractIndiamartLeadBody,
  IndiamartPayloadMapper,
} from './indiamart-payload.mapper.js';
import {
  IndiamartIngestSource,
  IndiamartLeadPayload,
} from './indiamart.types.js';
import { IndiamartWelcomeService } from './indiamart-welcome.service.js';
import { BuyLeadService } from './buylead.service.js';

/** IndiaMART query types a bought BuyLead arrives with. */
export function isBoughtBuyleadQueryType(queryType: unknown): boolean {
  const t = String(queryType ?? '').trim().toUpperCase();
  return t === 'B' || t === 'BIZ';
}

@Injectable()
export class IndiamartIngestService {
  private readonly logger = new Logger(IndiamartIngestService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly mapper: IndiamartPayloadMapper,
    private readonly welcomeService: IndiamartWelcomeService,
    private readonly eventBus: EventBusService,
    private readonly realtimeGateway: RealtimeGateway,
    @Inject(forwardRef(() => LeadRoutingService))
    private readonly leadRouting: LeadRoutingService,
    @Optional() private readonly buyleads?: BuyLeadService,
  ) {}

  async ingestRawPayload(
    organizationId: string,
    raw: Record<string, any>,
    source: IndiamartIngestSource,
  ) {
    const body = extractIndiamartLeadBody(raw);
    if (!body?.UNIQUE_QUERY_ID) {
      this.logger.warn(
        `IndiaMART ${source}: missing UNIQUE_QUERY_ID, ignoring`,
      );
      return { status: 'ignored' as const, reason: 'missing_unique_query_id' };
    }
    return this.ingestLead(organizationId, body, source);
  }

  async ingestLead(
    organizationId: string,
    payload: IndiamartLeadPayload,
    source: IndiamartIngestSource,
    /** Historical (date-range) pulls: no welcome for people already in the CRM. */
    opts: { welcomeNewLeadsOnly?: boolean } = {},
  ) {
    const mapped = this.mapper.mapForLead(payload);
    if (!mapped.uniqueQueryId) {
      return { status: 'ignored' as const, reason: 'missing_unique_query_id' };
    }

    const [connection] = await this.databaseService.db
      .select()
      .from(indiamartConnections)
      .where(eq(indiamartConnections.organizationId, organizationId))
      .limit(1);

    if (!connection?.enabled) {
      this.logger.warn(
        `IndiaMART ingest skipped — connection disabled for org ${organizationId}`,
      );
      return { status: 'ignored' as const, reason: 'disabled' };
    }

    const accepted = (connection.acceptedQueryTypes || [
      'W',
      'B',
      'P',
      'BIZ',
      'WA',
    ]) as string[];
    if (
      mapped.queryType &&
      accepted.length > 0 &&
      !accepted.includes(mapped.queryType)
    ) {
      return { status: 'ignored' as const, reason: 'query_type_filtered' };
    }

    // Our own numbers (team, WhatsApp, Settings → Organization Phone Numbers) are never leads.
    if (
      mapped.phone &&
      (await isAnyOrgInternalPhone(this.databaseService.db, organizationId, [mapped.phone]))
    ) {
      this.logger.log(
        `IndiaMART enquiry ${mapped.uniqueQueryId} is from an organization phone number — not creating a lead`,
      );
      return { status: 'ignored' as const, reason: 'organization_phone_number' };
    }

    // Dedup
    const [existing] = await this.databaseService.db
      .select()
      .from(indiamartLeads)
      .where(
        and(
          eq(indiamartLeads.organizationId, organizationId),
          eq(indiamartLeads.uniqueQueryId, mapped.uniqueQueryId),
        ),
      )
      .limit(1);

    if (existing) {
      return {
        status: 'duplicate' as const,
        indiamartLeadId: existing.id,
        leadId: existing.leadId,
      };
    }

    const result = await this.databaseService.db.transaction(async (tx) => {
      let conversationId: string | null = null;
      let leadId: string | null = null;
      let createdNewLead = false;

      if (mapped.phone) {
        const [existingConv] = await tx
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, organizationId),
              eq(conversations.customerPhone, mapped.phone),
              isNull(conversations.deletedAt),
            ),
          )
          .limit(1);

        if (existingConv) {
          conversationId = existingConv.id;
        } else {
          const [created] = await tx
            .insert(conversations)
            .values({
              organizationId,
              customerPhone: mapped.phone,
              status: 'open',
              unreadCount: 0,
              ...withHumanInboxActivity(new Date()),
            })
            .returning();
          conversationId = created.id;
        }

        // Seed a system note so inbox has context (not a WhatsApp outbound).
        const noteLines = [
          `IndiaMART enquiry (${mapped.queryType || 'unknown'})`,
          mapped.customerData.subject
            ? `Subject: ${mapped.customerData.subject}`
            : null,
          mapped.productName ? `Product: ${mapped.productName}` : null,
          mapped.customerData.message
            ? String(mapped.customerData.message).slice(0, 1500)
            : null,
        ].filter(Boolean);

        await tx.insert(messages).values({
          organizationId,
          conversationId,
          senderType: 'system',
          content: noteLines.join('\n'),
          isInternal: true,
          metadata: {
            channel: 'indiamart',
            source: 'indiamart',
            uniqueQueryId: mapped.uniqueQueryId,
            queryType: mapped.queryType,
          },
        });

        // Find open lead on conversation or by phone
        const [leadOnConv] = await tx
          .select()
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              eq(leads.conversationId, conversationId),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);

        if (leadOnConv) {
          leadId = leadOnConv.id;
        } else if (mapped.phoneDigits && mapped.phoneDigits.length >= 10) {
          const last10 = mapped.phoneDigits.slice(-10);
          const [leadByPhone] = await tx
            .select()
            .from(leads)
            .where(
              and(
                eq(leads.organizationId, organizationId),
                isNull(leads.deletedAt),
                sql`RIGHT(REGEXP_REPLACE(COALESCE(${leads.phone}, ''), '\\D', '', 'g'), 10) = ${last10}`,
              ),
            )
            .limit(1);

          if (leadByPhone) {
            leadId = leadByPhone.id;
            if (!leadByPhone.conversationId && conversationId) {
              await tx
                .update(leads)
                .set({
                  conversationId,
                  updatedAt: new Date(),
                })
                .where(eq(leads.id, leadByPhone.id));
            }
          }
        }
      }

      if (!leadId) {
        let stageId = connection.defaultStageId || null;
        if (!stageId) {
          const [firstStage] = await tx
            .select()
            .from(leadStages)
            .where(eq(leadStages.organizationId, organizationId))
            .orderBy(leadStages.order)
            .limit(1);
          stageId = firstStage?.id || null;
        }

        const [newLead] = await tx
          .insert(leads)
          .values({
            organizationId,
            name: mapped.name,
            email: mapped.email,
            phone: mapped.phone,
            company: mapped.company,
            priority: 'medium',
            stageId,
            tags: ['indiamart'],
            source: 'indiamart',
            conversationId,
            customerData: mapped.customerData,
            aiMemory: mapped.aiMemory as any,
          })
          .returning();

        leadId = newLead.id;
        createdNewLead = true;

        await tx.insert(leadActivities).values({
          organizationId,
          leadId: newLead.id,
          type: 'lead_created',
          description: `Lead created from IndiaMART (${source})`,
          performedById: null,
        });
      }

      const [imLead] = await tx
        .insert(indiamartLeads)
        .values({
          organizationId,
          uniqueQueryId: mapped.uniqueQueryId,
          queryType: mapped.queryType,
          payload: payload as any,
          leadId,
          welcomeStatus: 'skipped',
          source,
        })
        .returning();

      return {
        imLead,
        leadId,
        conversationId,
        createdNewLead,
        phone: mapped.phone,
        mapped,
      };
    });

    // A BuyLead the Leadhood Capture extension bought: link it to its decision (tag + note).
    // IndiaMART sends bought BuyLeads as 'B' or, since Nov 2026, as 'BIZ'; a BIZ lead with no
    // matching recent purchase simply finds no decision.
    let boughtDecisionId: string | null = null;
    if (result.leadId && isBoughtBuyleadQueryType(result.mapped?.queryType)) {
      boughtDecisionId = (await this.buyleads?.linkPulledLead(organizationId, result.leadId, {
        productName: result.mapped.productName,
        subject: (result.mapped.customerData as Record<string, unknown> | undefined)?.subject as string | undefined,
        city: (result.mapped.customerData as Record<string, unknown> | undefined)?.city as string | undefined,
      })) ?? null;
    }

    if (result.createdNewLead && result.leadId) {
      // Lead Routing Rules before the welcome goes out (so the sending number's owner
      // does not grab a lead a rule meant for someone else).
      await this.leadRouting.onLeadCreated(organizationId, result.leadId);
      const [leadRow] = await this.databaseService.db
        .select()
        .from(leads)
        .where(eq(leads.id, result.leadId))
        .limit(1);

      if (leadRow) {
        this.realtimeGateway.emitToOrganization(
          organizationId,
          'lead:lead:created',
          leadRow,
        );
      }

      void this.eventBus
        .dispatch('lead.created', {
          organizationId,
          timestamp: new Date(),
          leadId: result.leadId,
          source: 'indiamart',
          channel: 'whatsapp',
          providerInstanceId: undefined,
        })
        .catch((err: Error) => {
          this.logger.error(
            `Failed to dispatch lead.created for IndiaMART lead ${result.leadId}: ${err.message}`,
          );
        });
    }

    // After routing: the bought BuyLead's call task, lead details and suggested opener (own switches).
    if (result.leadId && boughtDecisionId) {
      await this.buyleads?.afterBuy(organizationId, result.leadId, boughtDecisionId);
    }

    // Welcome after commit
    let welcomeStatus: string = 'skipped';
    try {
      if (opts.welcomeNewLeadsOnly && !result.createdNewLead) {
        await this.databaseService.db
          .update(indiamartLeads)
          .set({ welcomeStatus: 'skipped', welcomeError: 'existing_lead' })
          .where(eq(indiamartLeads.id, result.imLead.id));
      } else {
        welcomeStatus = await this.welcomeService.maybeSendWelcome({
          organizationId,
          connection,
          leadId: result.leadId,
          conversationId: result.conversationId,
          phone: result.phone,
          mapped: result.mapped,
          indiamartLeadId: result.imLead.id,
        });
      }
    } catch (err: any) {
      this.logger.error(
        `IndiaMART welcome failed for ${mapped.uniqueQueryId}: ${err.message}`,
      );
      welcomeStatus = 'failed';
      await this.databaseService.db
        .update(indiamartLeads)
        .set({
          welcomeStatus: 'failed',
          welcomeError: err.message?.slice(0, 2000) || 'welcome_failed',
        })
        .where(eq(indiamartLeads.id, result.imLead.id));
    }

    if (welcomeStatus === 'failed' && result.createdNewLead && result.leadId) {
      try {
        const [row] = await this.databaseService.db
          .select({ welcomeError: indiamartLeads.welcomeError })
          .from(indiamartLeads)
          .where(eq(indiamartLeads.id, result.imLead.id))
          .limit(1);
        await this.welcomeService.createCallTaskForFailedWelcome({
          organizationId,
          leadId: result.leadId,
          conversationId: result.conversationId,
          mapped: result.mapped,
          reason: row?.welcomeError ?? null,
        });
      } catch (err: any) {
        this.logger.error(
          `IndiaMART call task after failed welcome failed for ${mapped.uniqueQueryId}: ${err.message}`,
        );
      }
    }

    this.logger.log(
      `IndiaMART ${source} ingested UNIQUE_QUERY_ID=${mapped.uniqueQueryId} lead=${result.leadId} welcome=${welcomeStatus}`,
    );

    return {
      status: 'created' as const,
      leadId: result.leadId,
      conversationId: result.conversationId,
      indiamartLeadId: result.imLead.id,
      createdNewLead: result.createdNewLead,
      welcomeStatus,
    };
  }
}
