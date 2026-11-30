import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leads } from '../../../core/database/schema/leads.js';
import { followupV3Events } from '../../../core/database/schema/followups_v3.js';
import { featureOn } from './contracts.js';
import { UUID_RE, withOrg } from './followups-v3-db.util.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import { FollowupContextDrafterService } from './followup-context-drafter.service.js';
import { LeadKnowledgeService } from './lead-knowledge.service.js';
import { buildHandoverContext } from './handover-context.util.js';
import { isMediaPlaceholder } from './followup-context.util.js';
import type { V3Viewer } from './lost-reason.service.js';

/** Facade for the controller and MCP: settings, previews, summaries, stats (same rules on both). */
@Injectable()
export class FollowupsV3Service {
  constructor(
    private readonly database: DatabaseService,
    private readonly settings: FollowupsV3SettingsService,
    private readonly drafter: FollowupContextDrafterService,
    private readonly knowledge: LeadKnowledgeService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async assertLead(v: V3Viewer, leadId: string) {
    if (!UUID_RE.test(leadId)) throw new BadRequestException('Invalid lead');
    const [lead] = await this.database.db
      .select({
        id: leads.id,
        assignedUserId: leads.assignedUserId,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, v.organizationId)),
      )
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    if (v.role === 'agent' && lead.assignedUserId !== v.userId)
      throw new ForbiddenException('This lead is not yours');
    return lead;
  }

  async handoverSummary(v: V3Viewer, leadId: string) {
    await this.assertLead(v, leadId);
    const k = await this.knowledge.load(v.organizationId, leadId);
    if (!k) throw new NotFoundException('Lead not found');
    const ctx = buildHandoverContext({
      facts: k.facts,
      known: k.known,
      deal: {
        items: k.deal?.items || [],
        summary: k.deal?.summary || '',
      },
      lastCustomerMessages: k.chat
        .filter((m) => m.role === 'customer' && !isMediaPlaceholder(m.text))
        .slice(-2)
        .map((m) => m.text),
      reason: null,
      customerName: k.customerName,
      language: k.language,
    });
    return {
      ...ctx,
      known: k.known,
      customerFile: !!k.customerFileText,
      prepared: k.prep
        ? { nextMove: k.prep.nextMove, followUpAt: k.prep.followUpAt }
        : null,
    };
  }

  /** Draft (no send) the follow-up the AI would write now. One model call: owner, admin or manager. */
  async previewDraft(v: V3Viewer, leadId: string, trueReason?: string | null) {
    if (!['owner', 'admin', 'manager', 'super_admin'].includes(v.role)) {
      throw new ForbiddenException(
        'Only an owner, admin or manager can run a preview',
      );
    }
    const lead = await this.assertLead(v, leadId);
    if (!lead.conversationId)
      throw new BadRequestException('This lead has no chat');
    const r = await this.drafter.draftForLead(
      v.organizationId,
      leadId,
      lead.conversationId,
      { trueReason: trueReason || null },
    );
    if (!r.ok)
      throw new BadRequestException(
        'No follow-up could be written for this lead',
      );
    return r.draft;
  }

  /** What P14 did in the last 30 days (counts per kind, spend, drafts that failed a check). */
  async stats(v: V3Viewer) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = (await withOrg(this.database.db, v.organizationId, (tx) =>
      tx
        .select({
          kind: followupV3Events.kind,
          n: sql<number>`count(*)::int`,
          cost: sql<number>`coalesce(sum(${followupV3Events.costUsd}), 0)::float`,
          failed: sql<number>`count(*) filter (where ${followupV3Events.payload}->>'passed' = 'false')::int`,
        })
        .from(followupV3Events)
        .where(
          and(
            eq(followupV3Events.organizationId, v.organizationId),
            gt(followupV3Events.createdAt, since),
          ),
        )
        .groupBy(followupV3Events.kind),
    )) as any[];
    const s = await this.settings.get(v.organizationId);
    return {
      enabled: s.enabled,
      features: {
        contextDrafts: featureOn(s, 'contextDrafts'),
        handoverContext: featureOn(s, 'handoverContext'),
        hotLeadAlert: featureOn(s, 'hotLeadAlert'),
        lostReasons: featureOn(s, 'lostReasons'),
        winBack: featureOn(s, 'winBack'),
      },
      last30Days: Object.fromEntries(
        rows.map((r) => [
          r.kind,
          {
            count: r.n,
            costUsd: Math.round(r.cost * 10000) / 10000,
            failedChecks: r.failed,
          },
        ]),
      ),
    };
  }
}
