import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { buildSegmentView } from '../../../leads/utils/segment-view.util.js';
import { LeadFieldsService } from '../../../leads/lead-fields/lead-fields.service.js';
import { isLeadSignalKey } from '../../../leads/utils/lead-fields.util.js';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import {
  leads,
  leadStages,
  leadStates,
} from '../../../../core/database/schema/leads.js';
import { nurtureSegments } from '../../../../core/database/schema/nurture.js';
import { segmentPlaybooks } from '../../../../core/database/schema/business_rules.js';
import { templateOffers } from '../../../../core/database/schema/template_offers.js';
import { messages } from '../../../../core/database/schema/conversations.js';
import { resolveRequiredFields } from '../orchestration-v2/resolve-required-fields.util.js';
import { isWithinReplyWindow } from '../template-offers/template-offers.service.js';
import { buildKnownInfo, buildStillToCollect } from './lead-ai-state.util.js';
import {
  buildLeadProfile,
  profileAsFacts,
  type ProfileEntry,
} from '../../../leads/utils/lead-profile.util.js';
import { checkStageExitCriteria } from '../../../leads/gates/propose-stage-change.gate.js';
import {
  buyingSignalTier,
  readHits,
} from '../buying-signals/buying-signals.util.js';

/**
 * One lead as the new engine sees it (§10ay) — shown in the inbox side panel, the lead page and the
 * AI Sandbox: customer type, stage, known info, still-to-collect, the template the customer is
 * replying to (and its offer), and the last AI reply's diagnostics. Replaces the old engine's
 * process / goal-pipeline view.
 */
@Injectable()
export class LeadAiStateService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  /**
   * §10bb: what will move this lead next — a remembered blocked rule move ("waiting to move to X,
   * needs …") and/or the stage's auto-advance target with the exit criteria still missing.
   */
  private async stageProgress(
    organizationId: string,
    lead: {
      stageName: string | null;
      exitCriteria: unknown;
      autoAdvanceToStageId: string | null;
    },
    pending: {
      toStageSlug?: string;
      missing?: string[];
      at?: string;
      trigger?: string;
    } | null,
    profile: Map<string, ProfileEntry>,
    leadId: string,
  ) {
    const criteria = (
      Array.isArray(lead.exitCriteria) ? lead.exitCriteria : []
    ) as Array<{ key: string; label: string }>;
    // Same facts the stage gate checks: the profile (Lead Fields aliases) + detected signals.
    const facts = profileAsFacts(profile);
    if (this.leadFields && criteria.some((c) => isLeadSignalKey(c.key)))
      for (const [k, v] of Object.entries(await this.leadFields.signals(leadId)))
        if (v) facts[k] = true;
    const missing =
      checkStageExitCriteria(criteria, facts).missingCriteria?.map(
        (c) => c.label,
      ) || [];
    const names = new Map<string, string>();
    const ids = [lead.autoAdvanceToStageId].filter(Boolean) as string[];
    const slugs = [pending?.toStageSlug].filter(Boolean) as string[];
    if (ids.length || slugs.length) {
      const rows = await this.db.db
        .select({
          id: leadStages.id,
          slug: leadStages.slug,
          name: leadStages.name,
        })
        .from(leadStages)
        .where(eq(leadStages.organizationId, organizationId));
      for (const r of rows) {
        names.set(r.id, r.name);
        if (r.slug) names.set(`slug:${r.slug}`, r.name);
      }
    }
    return {
      pendingMove: pending?.toStageSlug
        ? {
            toStageName:
              names.get(`slug:${pending.toStageSlug}`) || pending.toStageSlug,
            trigger: pending.trigger || null,
            since: pending.at || null,
            missing,
          }
        : null,
      autoAdvance: lead.autoAdvanceToStageId
        ? {
            toStageName: names.get(lead.autoAdvanceToStageId) || 'next stage',
            missing,
          }
        : null,
      exitCriteriaMissing: missing,
    };
  }

  async get(organizationId: string, leadId: string) {
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        conversationId: leads.conversationId,
        stageId: leads.stageId,
        segmentId: leads.segmentId,
        segmentStatus: leads.segmentClassificationStatus,
        segmentSource: leads.segmentSource,
        nurtureMeta: leads.nurtureMeta,
        stageName: leadStages.name,
        exitCriteria: leadStages.exitCriteria,
        handoffToHuman: leadStages.handoffToHuman,
        autoAdvanceToStageId: leadStages.autoAdvanceToStageId,
        segmentLabel: nurtureSegments.label,
        customerData: leads.customerData,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        aiMemory: leads.aiMemory,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');

    const [[state], [playbook], [last]] = await Promise.all([
      this.db.db
        .select({
          facts: leadStates.facts,
          extractedData: leadStates.extractedData,
          runtimeContext: leadStates.runtimeContext,
        })
        .from(leadStates)
        .where(eq(leadStates.leadId, lead.id))
        .limit(1),
      lead.segmentId
        ? this.db.db
            .select({
              toneGuidance: segmentPlaybooks.toneGuidance,
              requiredFields: segmentPlaybooks.requiredFields,
            })
            .from(segmentPlaybooks)
            .where(
              and(
                eq(segmentPlaybooks.organizationId, organizationId),
                eq(segmentPlaybooks.segmentId, lead.segmentId),
                eq(segmentPlaybooks.isActive, true),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      lead.conversationId
        ? this.db.db
            .select({
              id: messages.id,
              createdAt: messages.createdAt,
              trace: sql<any>`${messages.metadata}->'decisionTrace'`,
            })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, lead.conversationId),
                isNotNull(
                  sql`${messages.metadata}->'decisionTrace'->'pipeline'`,
                ),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(1)
        : Promise.resolve([]),
    ]);

    const index = await this.leadFields?.index(organizationId);
    const fields = resolveRequiredFields(
      lead.exitCriteria as any,
      playbook?.requiredFields,
      index,
    );
    const profile = buildLeadProfile({
      facts: state?.facts as Record<string, unknown>,
      extractedData: state?.extractedData as Record<string, unknown>,
      customerData: lead.customerData as Record<string, unknown>,
      record: lead,
      labels: Object.fromEntries(fields.map((f) => [f.key, f.label])),
      index,
    });
    const lastTemplate =
      (state?.runtimeContext as any)?.lastOutboundTemplate || null;

    let template: {
      name: string;
      sentAt: string | null;
      offerTitle: string | null;
    } | null = null;
    if (lastTemplate?.templateName && isWithinReplyWindow(lastTemplate)) {
      const offers = await this.db.db
        .select({
          title: templateOffers.title,
          validUntil: templateOffers.validUntil,
        })
        .from(templateOffers)
        .where(
          and(
            eq(templateOffers.organizationId, organizationId),
            eq(templateOffers.templateName, lastTemplate.templateName),
            eq(templateOffers.isActive, true),
          ),
        );
      const live = offers.find(
        (o) => !o.validUntil || new Date(o.validUntil) > new Date(),
      );
      template = {
        name: lastTemplate.templateName,
        sentAt: lastTemplate.sentAt ?? null,
        offerTitle: live?.title ?? null,
      };
    }

    return {
      customerType: (() => {
        const view = buildSegmentView({
          id: lead.segmentId,
          label: lead.segmentLabel,
          status: lead.segmentStatus,
          source: lead.segmentSource,
          meta: lead.nurtureMeta,
        });
        return view
          ? {
              label: lead.segmentLabel,
              hasScript: !!playbook?.toneGuidance?.trim(),
              needsReview: view.needsReview,
              source: view.source,
              confidence: view.confidence,
              evidence: view.evidence,
              review: view.review,
              aiSuggestion: view.aiSuggestion,
              candidate: view.candidate,
              lastCheckFailedAt: view.lastCheckFailedAt,
              phoneMismatchAt: view.phoneMismatchAt,
            }
          : null;
      })(),
      buyingSignals: (() => {
        const mem = (lead.aiMemory as Record<string, unknown>) || {};
        const hits = readHits(mem.buying_signal_hits);
        const score = hits.length ? Number(mem.buying_signals) || 0 : 0;
        return { score, tier: buyingSignalTier(score), hits };
      })(),
      stageProgress: await this.stageProgress(
        organizationId,
        lead,
        (state?.runtimeContext as any)?.pendingStageMove || null,
        profile,
        lead.id,
      ),
      stage: lead.stageId
        ? { name: lead.stageName, handoffToHuman: !!lead.handoffToHuman }
        : null,
      knownInfo: buildKnownInfo(profile),
      stillToCollect: buildStillToCollect(fields, profile),
      template,
      lastReply: last
        ? {
            messageId: last.id,
            at: last.createdAt,
            pipeline: last.trace?.pipeline ?? null,
            validateBlockedDraft: last.trace?.validateBlockedDraft ?? null,
          }
        : null,
    };
  }
}
