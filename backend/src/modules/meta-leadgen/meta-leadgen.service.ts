import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { leadActivities, leads, leadStages } from '../../core/database/schema/leads.js';
import { metaAdAttributions } from '../../core/database/schema/meta_ads.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { EventBusService } from '../../core/events/event-bus.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { orgModuleOn } from '../../shared/utils/org-modules-gate.util.js';
import type { MetaLeadgenReceivedEvent } from '../../shared/utils/meta-webhook-messaging.util.js';
import { InboxService } from '../inbox/inbox.service.js';
import { withHumanInboxActivity } from '../inbox/utils/human-inbox-activity.util.js';
import { LeadRoutingService } from '../leads/routing/lead-routing.service.js';
import { ORG_PHONE_CONVERSATION_LOCK_NS } from '../leads/utils/conversation-lead-lock.util.js';
import { isAnyOrgInternalPhone } from '../leads/utils/org-internal-phones.loader.js';
import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import { MetaAdsGraphClient } from '../meta-ads/meta-ads-graph.client.js';
import { MetaAdsSyncService } from '../meta-ads/meta-ads-sync.service.js';
import type { MetaLeadAdsLead } from '../meta-ads/meta-ads.types.js';
import { WhatsappTemplateSendService } from '../evolution/services/whatsapp-template-send.service.js';
import { MetaLeadgenSettingsService, autoReplyKindFor } from './meta-leadgen-settings.service.js';
import {
  autoReplySkipReason,
  decideLeadIngest,
  extractLeadFormContact,
  fillLeadFormPlaceholders,
  last10,
  leadQualityFlags,
  type IngestDecision,
  type LeadFormContact,
  type LeadFormSettings,
  type LeadQualityFlags,
} from './meta-leadgen.util.js';

export type LeadgenSource = 'webhook' | 'poll' | 'backfill';

export type LeadgenIngestResult = {
  organizationId: string;
  leadgenId: string;
  status: 'created' | 'merged' | 'skipped' | 'duplicate' | 'linked' | 'not_linked' | 'off' | 'failed';
  reason?: string;
  leadId?: string | null;
  autoReply?: string | null;
};

/** Advisory-lock namespace: one ingest at a time per (org, leadgen id), so webhook + poll never race. */
const LEADGEN_LOCK_NS = 7320;
const FINAL_STATUSES = new Set(['created', 'merged', 'skipped']);

type Plan = {
  contact: LeadFormContact;
  flags: LeadQualityFlags;
  decision: IngestDecision;
};

/**
 * Meta lead-form submission → CRM lead (Meta 360 WS2).
 * Webhook (`leadgen`), the hourly poll and the backfill tool all end here; the attribution row's
 * ingest_status (unique per org + leadgen id) is the dedupe, so a lead is never created twice.
 */
@Injectable()
export class MetaLeadgenService {
  private readonly logger = new Logger(MetaLeadgenService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: MetaLeadgenSettingsService,
    private readonly graph: MetaAdsGraphClient,
    private readonly sync: MetaAdsSyncService,
    private readonly eventBus: EventBusService,
    private readonly realtime: RealtimeGateway,
    @Inject(forwardRef(() => LeadRoutingService))
    private readonly leadRouting: LeadRoutingService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    private readonly templateSend: WhatsappTemplateSendService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** One `meta.leadgen.received` event: route it to its org(s) and ingest. */
  async handleReceived(event: MetaLeadgenReceivedEvent): Promise<LeadgenIngestResult[]> {
    const orgIds = event.organizationId
      ? [event.organizationId]
      : event.pageId
        ? await this.settings.organizationsForPage(event.pageId)
        : [];
    if (!orgIds.length) {
      this.logger.warn(`Leadgen ${event.leadgenId}: no organization uses page ${event.pageId ?? '(none)'}`);
      return [];
    }
    const results: LeadgenIngestResult[] = [];
    for (const organizationId of orgIds) {
      results.push(await this.ingestById(organizationId, event.leadgenId, {
        source: event.source,
        pageId: event.pageId ?? null,
        formId: event.formId ?? null,
      }));
    }
    return results;
  }

  private async ingestById(
    organizationId: string,
    leadgenId: string,
    opts: { source: LeadgenSource; pageId: string | null; formId: string | null },
  ): Promise<LeadgenIngestResult> {
    const base = { organizationId, leadgenId };
    if (!(await orgModuleOn(this.db, organizationId, 'metaAds'))) return { ...base, status: 'off', reason: 'module_off' };

    const [row] = await this.db
      .select({ ingestStatus: metaAdAttributions.ingestStatus, leadId: metaAdAttributions.leadId, rawPayload: metaAdAttributions.rawPayload })
      .from(metaAdAttributions)
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.metaLeadId, leadgenId)))
      .limit(1);
    if (row?.ingestStatus && FINAL_STATUSES.has(row.ingestStatus)) return { ...base, status: 'duplicate', leadId: row.leadId };

    const ctx = await this.settings.context(organizationId);
    // The poll already saved and matched this lead; with lead creation off there is nothing to add.
    if (opts.source === 'poll' && !ctx.settings.createLeads) return { ...base, status: 'off', reason: 'create_leads_off' };

    let metaLead: MetaLeadAdsLead | null =
      opts.source !== 'webhook' && Array.isArray((row?.rawPayload as any)?.field_data) ? (row!.rawPayload as MetaLeadAdsLead) : null;
    if (!metaLead) {
      const pageId = opts.pageId || (await this.settings.pageIdFor(organizationId));
      const tokens = await this.settings.resolveLeadsToken(organizationId, pageId);
      if (!tokens.length) throw new Error(`No Meta token to read lead ${leadgenId} (org ${organizationId})`);
      let lastError: unknown = null;
      for (const token of tokens) {
        try {
          metaLead = await this.graph.getLead(leadgenId, token);
          break;
        } catch (err) {
          lastError = err;
        }
      }
      // Thrown so the queue retries (Meta can send the webhook a moment before the lead is readable).
      if (!metaLead) throw new Error(`Could not read lead ${leadgenId} from Meta: ${(lastError as Error)?.message || lastError}`);
    }
    if (!metaLead.id) metaLead = { ...metaLead, id: leadgenId };
    return this.ingestLead(organizationId, metaLead, { ...opts, settings: ctx.settings });
  }

  /** What would happen to this form lead (no writes): used by the ingest and the backfill dry run. */
  private async plan(
    organizationId: string,
    metaLead: MetaLeadAdsLead,
    defaultCountryCode: string,
    linkedLeadId: string | null,
    db: any = this.db,
    serviceAreas: string[] = [],
  ): Promise<Plan & { openLead: { id: string; conversationId: string | null; assignedUserId: string | null } | null }> {
    const contact = extractLeadFormContact(metaLead.field_data, defaultCountryCode);
    const phoneKey = last10(contact.phone);
    const internalPhone = contact.phone ? await isAnyOrgInternalPhone(db, organizationId, [contact.phone]) : false;

    let openLead: { id: string; conversationId: string | null; assignedUserId: string | null } | null = null;
    let earlierSubmission = false;
    let recentSubmits = 0;
    if (phoneKey) {
      // Same rule as creating a lead by hand: an open (not won / lost) lead with this phone is reused.
      const [hit] = await db
        .select({ id: leads.id, conversationId: leads.conversationId, assignedUserId: leads.assignedUserId })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phoneKey}`,
            or(isNull(leads.stageId), sql`${leadStages.kind} NOT IN ('won', 'lost')`),
          ),
        )
        .orderBy(sql`(${leads.conversationId} IS NOT NULL) DESC`, desc(leads.createdAt))
        .limit(1);
      openLead = hit ?? null;
      const [earlier] = await db
        .select({ id: metaAdAttributions.id })
        .from(metaAdAttributions)
        .where(
          and(
            eq(metaAdAttributions.organizationId, organizationId),
            eq(metaAdAttributions.source, 'lead_ads'),
            ne(metaAdAttributions.metaLeadId, metaLead.id),
            sql`right(regexp_replace(coalesce(${metaAdAttributions.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phoneKey}`,
          ),
        )
        .limit(1);
      earlierSubmission = !!earlier;
      if (earlierSubmission) {
        // Same phone, other form submissions in the 24 hours before this one (spam check).
        const at = metaLead.created_time ? new Date(metaLead.created_time) : new Date();
        const [row] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(metaAdAttributions)
          .where(
            and(
              eq(metaAdAttributions.organizationId, organizationId),
              eq(metaAdAttributions.source, 'lead_ads'),
              ne(metaAdAttributions.metaLeadId, metaLead.id),
              sql`right(regexp_replace(coalesce(${metaAdAttributions.phone}, ''), '[^0-9]', '', 'g'), 10) = ${phoneKey}`,
              sql`${metaAdAttributions.createdTime} between ${new Date(at.getTime() - 86400_000).toISOString()}::timestamptz and ${at.toISOString()}::timestamptz`,
            ),
          );
        recentSubmits = Number(row?.n ?? 0);
      }
    }

    const flags = leadQualityFlags({
      fieldData: metaLead.field_data,
      contact,
      isOrganic: metaLead.is_organic ?? null,
      duplicate: !!openLead || !!linkedLeadId || earlierSubmission,
      internalPhone,
      recentSubmits,
      serviceAreas,
    });
    return { contact, flags, decision: decideLeadIngest({ flags, linkedLeadId, openLeadId: openLead?.id ?? null }), openLead };
  }

  async ingestLead(
    organizationId: string,
    metaLead: MetaLeadAdsLead,
    opts: { source: LeadgenSource; pageId?: string | null; formId?: string | null; settings?: LeadFormSettings; forceCreate?: boolean },
  ): Promise<LeadgenIngestResult> {
    const base = { organizationId, leadgenId: metaLead.id };
    const ctx = await this.settings.context(organizationId);
    const settings = opts.settings ?? ctx.settings;
    const formId = metaLead.form_id || opts.formId || null;
    const createdTime = metaLead.created_time ? new Date(metaLead.created_time) : null;

    // Lead creation off: keep today's behaviour (save the row, link it to a lead that exists),
    // now in real time, and record the quality flags for CAPI.
    if (!settings.createLeads && !opts.forceCreate) {
      const linked = await this.sync.upsertLeadAdsAttribution(organizationId, metaLead, formId ?? undefined);
      const plan = await this.plan(organizationId, metaLead, ctx.defaultCountryCode, null, this.db, settings.serviceAreas);
      await this.db
        .update(metaAdAttributions)
        .set({ qualityFlags: plan.flags as Record<string, boolean>, pageId: opts.pageId ?? null, ingestSource: opts.source })
        .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.metaLeadId, metaLead.id)));
      return { ...base, status: linked.matched ? 'linked' : 'not_linked', reason: 'create_leads_off' };
    }

    const outcome = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LEADGEN_LOCK_NS}, hashtext(${organizationId + ':' + metaLead.id}))`);
      const [row] = await tx
        .select({ ingestStatus: metaAdAttributions.ingestStatus, leadId: metaAdAttributions.leadId })
        .from(metaAdAttributions)
        .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.metaLeadId, metaLead.id)))
        .limit(1);
      if (row?.ingestStatus && FINAL_STATUSES.has(row.ingestStatus)) {
        return { status: 'duplicate' as const, leadId: row.leadId, conversationId: null as string | null, plan: null as Plan | null };
      }

      const plan = await this.plan(organizationId, metaLead, ctx.defaultCountryCode, row?.leadId ?? null, tx, settings.serviceAreas);
      const { contact, decision } = plan;
      let leadId: string | null = null;
      let conversationId: string | null = null;
      let status: 'created' | 'merged' | 'skipped' = 'skipped';

      if (decision.action !== 'skip') {
        const conv = contact.chatPhone ? await this.findOrCreateConversation(tx, organizationId, contact.chatPhone) : null;
        conversationId = conv?.id ?? null;

        if (decision.action === 'merge') {
          status = 'merged';
          leadId = decision.leadId;
          const [lead] = await tx
            .select({ conversationId: leads.conversationId })
            .from(leads)
            .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
            .limit(1);
          if (lead?.conversationId) conversationId = lead.conversationId;
          else if (conversationId) {
            await tx.update(leads).set({ conversationId, updatedAt: new Date() }).where(eq(leads.id, leadId));
          }
          // Fill only what the lead does not have yet; a person's edits are never replaced.
          await tx
            .update(leads)
            .set({
              email: sql`coalesce(nullif(${leads.email}, ''), ${contact.email})`,
              customerData: sql`coalesce(${leads.customerData}, '{}'::jsonb) || ${JSON.stringify({ metaForm: this.formData(metaLead, contact, formId) })}::jsonb`,
            })
            .where(eq(leads.id, leadId));
          await tx.insert(leadActivities).values({
            organizationId,
            leadId,
            type: 'other',
            description: 'Filled a Meta lead form',
            performedById: null,
            metadata: { source: 'meta_form', metaLeadId: metaLead.id, formId },
          });
        } else {
          status = 'created';
          const [firstStage] = await tx
            .select({ id: leadStages.id })
            .from(leadStages)
            .where(eq(leadStages.organizationId, organizationId))
            .orderBy(leadStages.order)
            .limit(1);
          const [newLead] = await tx
            .insert(leads)
            .values({
              organizationId,
              name: contact.name || contact.phone || contact.email || 'Meta form lead',
              email: contact.email,
              phone: contact.phone,
              company: contact.company,
              priority: 'medium',
              stageId: firstStage?.id ?? null,
              source: 'meta_form',
              conversationId,
              // An existing chat keeps its owner; a new chat is left to the routing rules.
              assignedUserId: conv?.assignedUserId ?? null,
              customerData: {
                ...(contact.city ? { city: contact.city } : {}),
                metaForm: this.formData(metaLead, contact, formId),
              },
            })
            .returning({ id: leads.id });
          leadId = newLead.id;
          await tx.insert(leadActivities).values({
            organizationId,
            leadId,
            type: 'lead_created',
            description: `Lead created from a Meta lead form (${opts.source})`,
            performedById: null,
          });
          if (conversationId) {
            await tx
              .update(conversations)
              .set({ activeLeadId: leadId, updatedAt: new Date() })
              .where(and(eq(conversations.id, conversationId), isNull(conversations.activeLeadId)));
          }
        }

        if (conversationId) {
          await tx.insert(messages).values({
            organizationId,
            conversationId,
            senderType: 'system',
            content: this.inboxNote(metaLead, contact),
            isInternal: true,
            metadata: { channel: 'meta_form', source: 'meta_lead_form', metaLeadId: metaLead.id, formId },
          });
        }
      }

      const ingest = {
        leadId,
        pageId: opts.pageId ?? null,
        qualityFlags: plan.flags as Record<string, boolean>,
        ingestStatus: status,
        ingestReason: decision.action === 'skip' ? decision.reason : null,
        ingestSource: opts.source,
        ingestedAt: new Date(),
        updatedAt: new Date(),
      };
      await tx
        .insert(metaAdAttributions)
        .values({
          organizationId,
          metaLeadId: metaLead.id,
          formId,
          adId: metaLead.ad_id || null,
          adName: metaLead.ad_name || null,
          campaignId: metaLead.campaign_id || null,
          campaignName: metaLead.campaign_name || null,
          adsetId: metaLead.adset_id || null,
          adsetName: metaLead.adset_name || null,
          // Same form as the poll saves (local digits), so phone matching reads one format.
          phone: contact.phone && contact.rawPhone ? normalizePhoneNumber(contact.rawPhone).slice(0, 50) : null,
          source: 'lead_ads',
          createdTime,
          rawPayload: metaLead as any,
          ...ingest,
        })
        .onConflictDoUpdate({
          target: [metaAdAttributions.organizationId, metaAdAttributions.metaLeadId],
          set: { ...ingest, leadId: sql`coalesce(${metaAdAttributions.leadId}, ${leadId})` },
        });
      return { status, leadId, conversationId, plan: plan as Plan };
    });

    if (outcome.status === 'duplicate' || !outcome.plan) return { ...base, status: 'duplicate', leadId: outcome.leadId };
    const { plan } = outcome;
    if (outcome.status === 'skipped' || !outcome.leadId) {
      this.logger.log(`Leadgen ${metaLead.id} skipped for org ${organizationId}: ${plan.decision.action === 'skip' ? plan.decision.reason : 'no lead'}`);
      return { ...base, status: 'skipped', reason: plan.decision.action === 'skip' ? plan.decision.reason : undefined };
    }

    // Ad names + hierarchy, source "meta_form" (an ad source always wins) and the mapped form answers.
    try {
      await this.sync.upsertLeadAdsAttribution(organizationId, metaLead, formId ?? undefined);
    } catch (err: any) {
      this.logger.warn(`Leadgen ${metaLead.id}: attribution details failed: ${err?.message || err}`);
    }

    if (outcome.status === 'created') {
      // Routing rules first, so the first message and the AI chat start with the right owner.
      await this.leadRouting.onLeadCreated(organizationId, outcome.leadId);
      const [leadRow] = await this.db.select().from(leads).where(eq(leads.id, outcome.leadId)).limit(1);
      if (leadRow) this.realtime.emitToOrganization(organizationId, 'lead:lead:created', leadRow);
      void this.eventBus
        .dispatch('lead.created', {
          organizationId,
          timestamp: new Date(),
          leadId: outcome.leadId,
          source: 'meta_form',
          channel: 'whatsapp',
          providerInstanceId: undefined,
        })
        .catch((err: Error) => this.logger.error(`lead.created dispatch failed for ${outcome.leadId}: ${err.message}`));
    }

    // "AI first": no task for a new form lead. The first message goes out; the AI answers the reply.
    const autoReply = await this.autoReply(organizationId, {
      settings,
      source: opts.source,
      metaLead,
      plan,
      conversationId: outcome.conversationId,
      createdTime,
    });
    await this.db
      .update(metaAdAttributions)
      .set({ autoReplyStatus: autoReply.status, autoReplyError: autoReply.detail ?? null })
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.metaLeadId, metaLead.id)));

    this.logger.log(`Leadgen ${metaLead.id} (${opts.source}) → lead ${outcome.leadId} ${outcome.status}, auto-reply ${autoReply.status}${autoReply.detail ? ` (${autoReply.detail})` : ''}`);
    return { ...base, status: outcome.status, leadId: outcome.leadId, autoReply: autoReply.status };
  }

  private formData(metaLead: MetaLeadAdsLead, contact: LeadFormContact, formId: string | null) {
    return {
      leadgenId: metaLead.id,
      formId,
      adName: metaLead.ad_name || null,
      campaignName: metaLead.campaign_name || null,
      platform: metaLead.platform || null,
      submittedAt: metaLead.created_time || null,
      ...(contact.phone ? {} : contact.rawPhone ? { phoneAsTyped: contact.rawPhone.slice(0, 40) } : {}),
      answers: contact.answers,
    };
  }

  /** Internal inbox note with what the customer filled in (not a WhatsApp message). */
  private inboxNote(metaLead: MetaLeadAdsLead, contact: LeadFormContact): string {
    const label = (q: string) => q.replace(/_/g, ' ').replace(/\?$/, '').trim();
    return [
      'Meta lead form',
      contact.name ? `Name: ${contact.name}` : null,
      contact.rawPhone ? `Phone: ${contact.rawPhone}` : null,
      contact.email ? `Email: ${contact.email}` : null,
      contact.city ? `City: ${contact.city}` : null,
      ...Object.entries(contact.answers).map(([q, a]) => `${label(q)}: ${a}`),
      metaLead.ad_name ? `Ad: ${metaLead.ad_name}` : null,
      metaLead.campaign_name ? `Campaign: ${metaLead.campaign_name}` : null,
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 3000);
  }

  private async findOrCreateConversation(
    tx: any,
    organizationId: string,
    chatPhone: string,
  ): Promise<{ id: string; assignedUserId: string | null }> {
    const cols = { id: conversations.id, assignedUserId: conversations.assignedUserId };
    const find = async () => {
      const [exact] = await tx
        .select(cols)
        .from(conversations)
        .where(and(eq(conversations.organizationId, organizationId), eq(conversations.customerPhone, chatPhone), isNull(conversations.deletedAt)))
        .orderBy(sql`${conversations.lastMessageAt} DESC NULLS LAST`, desc(conversations.createdAt))
        .limit(1);
      if (exact) return exact;
      const [fuzzy] = await tx
        .select(cols)
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
            sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${chatPhone.slice(-10)}`,
            sql`length(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g')) between 10 and 15`,
          ),
        )
        .orderBy(desc(conversations.updatedAt))
        .limit(1);
      return fuzzy ?? null;
    };
    const found = await find();
    if (found) return { id: found.id, assignedUserId: found.assignedUserId ?? null };
    // Same lock as creating a lead by hand, so two creators never make two chats for one phone.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ORG_PHONE_CONVERSATION_LOCK_NS}, hashtext(${organizationId + ':' + chatPhone}))`);
    const again = await find();
    if (again) return { id: again.id, assignedUserId: again.assignedUserId ?? null };
    const [created] = await tx
      .insert(conversations)
      .values({ organizationId, customerPhone: chatPhone, status: 'open', unreadCount: 0, ...withHumanInboxActivity(new Date()) })
      .returning(cols);
    return { id: created.id, assignedUserId: created.assignedUserId ?? null };
  }

  /** "Lead form auto-reply": the first WhatsApp message, from the number the owner chose. */
  private async autoReply(
    organizationId: string,
    input: {
      settings: LeadFormSettings;
      source: LeadgenSource;
      metaLead: MetaLeadAdsLead;
      plan: Plan;
      conversationId: string | null;
      createdTime: Date | null;
    },
  ): Promise<{ status: 'queued' | 'skipped' | 'failed'; detail?: string }> {
    const a = input.settings.autoReply;
    const { contact, flags } = input.plan;
    try {
      let lastChatMessageAt: Date | null = null;
      let blocked = false;
      if (input.conversationId) {
        const [conv] = await this.db
          .select({ blockedAt: conversations.blockedAt })
          .from(conversations)
          .where(eq(conversations.id, input.conversationId))
          .limit(1);
        blocked = !!conv?.blockedAt;
        const [last] = await this.db
          .select({ createdAt: messages.createdAt })
          .from(messages)
          .where(and(eq(messages.conversationId, input.conversationId), eq(messages.isInternal, false), isNull(messages.deletedAt)))
          .orderBy(desc(messages.createdAt))
          .limit(1);
        lastChatMessageAt = last?.createdAt ?? null;
      }
      const skip = autoReplySkipReason({
        settings: a,
        source: input.source,
        flags,
        hasPhone: !!contact.chatPhone && !!input.conversationId,
        leadCreatedTime: input.createdTime,
        lastChatMessageAt,
        blocked,
      });
      if (skip) return { status: 'skipped', detail: skip };

      const conversationId = input.conversationId!;
      const [instance] = await this.db
        .select()
        .from(whatsappInstances)
        .where(and(eq(whatsappInstances.id, a.whatsappInstanceId!), eq(whatsappInstances.organizationId, organizationId)))
        .limit(1);
      if (!instance) return { status: 'failed', detail: 'whatsapp_number_not_found' };
      if (instance.status !== 'CONNECTED') return { status: 'failed', detail: `whatsapp_number_${String(instance.status).toLowerCase()}` };

      const fill = (text: string) => fillLeadFormPlaceholders(text, { name: contact.name, city: contact.city });
      const meta = { source: 'meta_lead_form_auto_reply', metaLeadId: input.metaLead.id, channel: 'whatsapp' };
      const kind = autoReplyKindFor(instance.provider);

      if (kind === 'doubletick_template') {
        if (!a.templateId) return { status: 'failed', detail: 'no_template' };
        await this.templateSend.send({ organizationId, userId: 'system', conversationId, templateId: a.templateId, extraMetadata: meta });
      } else if (kind === 'meta_template') {
        if (!a.templateName) return { status: 'failed', detail: 'no_template' };
        const language = a.templateLanguage || 'en';
        const bodyVars = a.templateBodyVars.map(fill);
        const [bubble] = await this.db
          .insert(messages)
          .values({
            organizationId,
            conversationId,
            senderType: 'user',
            content: `[Template: ${a.templateName}] ${bodyVars.join(' | ')}`.trim(),
            isInternal: false,
            metadata: {
              ...meta,
              sentBy: 'system',
              providerInstanceId: instance.providerInstanceId,
              templateName: a.templateName,
              templateLanguage: language,
              templateBodyVars: bodyVars,
            },
          })
          .returning({ id: messages.id });
        await this.outboundQueue.add('send-message', {
          providerInstanceId: instance.providerInstanceId,
          whatsappInstanceId: instance.id,
          to: contact.chatPhone,
          type: 'template',
          channel: 'whatsapp',
          isAutomated: true,
          allowWhilePaused: true,
          conversationId,
          organizationId,
          crmMessageId: bubble?.id,
          templateName: a.templateName,
          templateLanguage: language,
          templateBodyVars: bodyVars,
        });
      } else {
        if (!a.text) return { status: 'failed', detail: 'no_text' };
        await this.inbox.sendMessage(organizationId, 'system', conversationId, fill(a.text), meta, instance.providerInstanceId);
      }
      return { status: 'queued' };
    } catch (err: any) {
      this.logger.warn(`Lead form auto-reply failed for ${input.metaLead.id}: ${err?.message || err}`);
      return { status: 'failed', detail: String(err?.message || err).slice(0, 500) };
    }
  }

  /**
   * Import the last N days of form leads as CRM leads (dry run first). Reads the forms from Meta,
   * so it also covers leads from before the webhook was on. Never sends the auto-reply.
   */
  async importFormLeads(organizationId: string, input: { days?: number; dryRun?: boolean; limit?: number } = {}) {
    const days = Math.min(90, Math.max(1, Math.round(Number(input.days) || 7)));
    const limit = Math.min(500, Math.max(1, Math.round(Number(input.limit) || 200)));
    const dryRun = input.dryRun !== false;
    const pageId = await this.settings.pageIdFor(organizationId);
    if (!pageId) return { ok: false as const, error: 'No Facebook Page connected: set the Page on Meta Ads settings or connect Messenger.' };
    const tokens = await this.settings.resolveLeadsToken(organizationId, pageId);
    if (!tokens.length) return { ok: false as const, error: 'No Meta token to read lead forms: connect Meta Ads first.' };

    const sinceUnix = Math.floor((Date.now() - days * 24 * 60 * 60 * 1000) / 1000);
    let formLeads: Array<{ formId: string; lead: MetaLeadAdsLead }> | null = null;
    let lastError: string | null = null;
    for (const token of tokens) {
      try {
        const forms = await this.graph.listLeadgenForms(pageId, token);
        const collected: Array<{ formId: string; lead: MetaLeadAdsLead }> = [];
        for (const form of forms) {
          if (!form.id || collected.length >= limit) continue;
          for (const lead of await this.graph.listFormLeads(form.id, token, sinceUnix)) {
            if (lead?.id) collected.push({ formId: form.id, lead });
          }
        }
        formLeads = collected;
        break;
      } catch (err: any) {
        lastError = String(err?.message || err);
      }
    }
    if (!formLeads) return { ok: false as const, error: `Could not read lead forms from Meta: ${lastError}` };

    const total = formLeads.length;
    formLeads = formLeads
      .sort((x, y) => String(y.lead.created_time || '').localeCompare(String(x.lead.created_time || '')))
      .slice(0, limit);
    const ctx = await this.settings.context(organizationId);
    const counts: Record<string, number> = { create: 0, merge: 0, skip: 0, alreadyDone: 0, failed: 0 };
    const rows: Array<Record<string, unknown>> = [];

    for (const { formId, lead } of formLeads) {
      const [row] = await this.db
        .select({ ingestStatus: metaAdAttributions.ingestStatus, leadId: metaAdAttributions.leadId })
        .from(metaAdAttributions)
        .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.metaLeadId, lead.id)))
        .limit(1);
      let action: string;
      let reason: string | undefined;
      let leadId: string | null = row?.leadId ?? null;
      const contact = extractLeadFormContact(lead.field_data, ctx.defaultCountryCode);
      if (row?.ingestStatus && FINAL_STATUSES.has(row.ingestStatus)) {
        action = 'alreadyDone';
      } else if (dryRun) {
        const plan = await this.plan(organizationId, lead, ctx.defaultCountryCode, row?.leadId ?? null, this.db, ctx.settings.serviceAreas);
        action = plan.decision.action;
        if (plan.decision.action === 'skip') reason = plan.decision.reason;
        if (plan.decision.action === 'merge') leadId = plan.decision.leadId;
      } else {
        try {
          const result = await this.ingestLead(organizationId, lead, { source: 'backfill', pageId, formId, forceCreate: true });
          action = result.status === 'created' ? 'create' : result.status === 'merged' ? 'merge' : result.status === 'duplicate' ? 'alreadyDone' : 'skip';
          reason = result.reason;
          leadId = result.leadId ?? leadId;
        } catch (err: any) {
          action = 'failed';
          reason = String(err?.message || err).slice(0, 200);
        }
      }
      counts[action] = (counts[action] ?? 0) + 1;
      if (rows.length < 50) {
        rows.push({
          leadgenId: lead.id,
          formId,
          submittedAt: lead.created_time ?? null,
          name: contact.name,
          phone: contact.phone,
          action,
          ...(reason ? { reason } : {}),
          ...(leadId ? { leadId } : {}),
        });
      }
    }

    return {
      ok: true as const,
      dryRun,
      days,
      found: total,
      checked: formLeads.length,
      ...(total > formLeads.length ? { note: `Only the newest ${formLeads.length} of ${total} were checked; run again with a higher limit (max 500) or fewer days.` } : {}),
      counts,
      leads: rows,
      next: dryRun ? 'Nothing was changed. Run again with dryRun: false to create and merge these leads (no auto-reply is sent to imported leads).' : undefined,
    };
  }
}
