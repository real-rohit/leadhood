import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  nurturePlaybooks,
  nurtureSegments,
  nurtureEngagementStatuses,
  leads,
  leadStates,
  type NurturePlaybookStep,
  type NurturePlaybookStrategy,
} from '../../../core/database/schema/index.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { eq, and, desc, isNull } from 'drizzle-orm';
import { ProductsService } from '../../products/products.service.js';
import { FollowupLifecycleService } from '../../followups/followup-lifecycle.service.js';
import { NurtureChannelSettingsService } from './nurture-channel-settings.service.js';
import { resolveNurtureCustomerName } from '../utils/resolve-customer-name.util.js';
import {
  buildDefaultPlaybookSteps,
  defaultPlaybookName,
} from '../utils/default-playbook-steps.util.js';

const ALLOWED_STRATEGIES: NurturePlaybookStrategy[] = [
  'soft_checkin',
  'send_related_catalog',
  'share_link',
  'ask_meeting',
  'custom_message',
  'assign_human',
  'session_keeper_cta',
];

export interface ResolvedPlaybookContent {
  strategy: NurturePlaybookStrategy;
  step: NurturePlaybookStep | null;
  /** Customer-facing text only — never raw caption_hint. */
  body: string;
  /**
   * Internal agent instruction from the playbook step. Downstream polish/AI
   * may use this as guidance; it must never be sent to the customer as-is.
   */
  captionHint?: string | null;
  assignHuman: boolean;
  mediaHints?: string[];
  reason: string;
}

@Injectable()
export class NurturePlaybookService {
  private readonly logger = new Logger(NurturePlaybookService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => ProductsService))
    private readonly productsService: ProductsService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly lifecycle: FollowupLifecycleService,
    private readonly channelSettings: NurtureChannelSettingsService,
  ) {}

  async findAll(organizationId: string) {
    return this.db.db
      .select({
        id: nurturePlaybooks.id,
        organizationId: nurturePlaybooks.organizationId,
        segmentId: nurturePlaybooks.segmentId,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
        name: nurturePlaybooks.name,
        isActive: nurturePlaybooks.isActive,
        steps: nurturePlaybooks.steps,
        createdAt: nurturePlaybooks.createdAt,
        updatedAt: nurturePlaybooks.updatedAt,
      })
      .from(nurturePlaybooks)
      .leftJoin(
        nurtureSegments,
        eq(nurturePlaybooks.segmentId, nurtureSegments.id),
      )
      .where(eq(nurturePlaybooks.organizationId, organizationId));
  }

  async findOne(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select()
      .from(nurturePlaybooks)
      .where(
        and(
          eq(nurturePlaybooks.id, id),
          eq(nurturePlaybooks.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Playbook not found');
    return row;
  }

  private validateSteps(steps: NurturePlaybookStep[]): NurturePlaybookStep[] {
    if (!Array.isArray(steps)) {
      throw new BadRequestException('steps must be an array');
    }
    return steps.map((raw, idx) => {
      if (!ALLOWED_STRATEGIES.includes(raw.strategy)) {
        throw new BadRequestException(
          `Invalid strategy at step ${idx}: ${raw.strategy}`,
        );
      }
      if (raw.strategy === 'share_link') {
        const url = (raw.strategy_config as any)?.url;
        if (!url || typeof url !== 'string') {
          throw new BadRequestException(
            `share_link step ${idx} requires strategy_config.url`,
          );
        }
      }
      if (raw.strategy === 'custom_message') {
        const template = (raw.strategy_config as any)?.template;
        if (!template || typeof template !== 'string') {
          throw new BadRequestException(
            `custom_message step ${idx} requires strategy_config.template`,
          );
        }
      }
      return {
        id: raw.id || randomUUID(),
        order: typeof raw.order === 'number' ? raw.order : idx + 1,
        after_silent_hours:
          typeof raw.after_silent_hours === 'number'
            ? raw.after_silent_hours
            : 48,
        match_engagement_status_slugs: Array.isArray(
          raw.match_engagement_status_slugs,
        )
          ? raw.match_engagement_status_slugs
          : [],
        match_attempt_min:
          typeof raw.match_attempt_min === 'number' ? raw.match_attempt_min : 0,
        match_attempt_max:
          raw.match_attempt_max === null ||
          typeof raw.match_attempt_max === 'number'
            ? raw.match_attempt_max
            : null,
        strategy: raw.strategy,
        strategy_config: raw.strategy_config || {},
        caption_hint: raw.caption_hint ?? null,
      };
    });
  }

  async create(
    organizationId: string,
    data: {
      segmentId: string;
      name: string;
      isActive?: boolean;
      steps?: NurturePlaybookStep[];
    },
  ) {
    const [segment] = await this.db.db
      .select({ id: nurtureSegments.id })
      .from(nurtureSegments)
      .where(
        and(
          eq(nurtureSegments.id, data.segmentId),
          eq(nurtureSegments.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!segment) throw new BadRequestException('Invalid segmentId for org');

    const steps = this.validateSteps(data.steps || []);
    try {
      const [row] = await this.db.db
        .insert(nurturePlaybooks)
        .values({
          organizationId,
          segmentId: data.segmentId,
          name: data.name,
          isActive: data.isActive ?? true,
          steps,
        })
        .returning();
      return row;
    } catch (err: any) {
      if (String(err?.message || '').includes('nurture_playbooks_org_segment')) {
        throw new BadRequestException(
          'A playbook already exists for this segment',
        );
      }
      throw err;
    }
  }

  /**
   * Ensure every active segment has an active playbook.
   * Existing playbooks are left untouched; only missing ones are created.
   */
  async ensurePlaybooksForAllSegments(organizationId: string): Promise<{
    created: Array<{ segmentId: string; segmentSlug: string; playbookId: string }>;
    skipped: Array<{ segmentId: string; segmentSlug: string; reason: string }>;
  }> {
    const segments = await this.db.db
      .select({
        id: nurtureSegments.id,
        slug: nurtureSegments.slug,
        label: nurtureSegments.label,
        isActive: nurtureSegments.isActive,
      })
      .from(nurtureSegments)
      .where(
        and(
          eq(nurtureSegments.organizationId, organizationId),
          eq(nurtureSegments.isActive, true),
        ),
      );

    const existing = await this.db.db
      .select({
        id: nurturePlaybooks.id,
        segmentId: nurturePlaybooks.segmentId,
      })
      .from(nurturePlaybooks)
      .where(eq(nurturePlaybooks.organizationId, organizationId));

    const bySegment = new Set(existing.map((p) => p.segmentId));
    const created: Array<{
      segmentId: string;
      segmentSlug: string;
      playbookId: string;
    }> = [];
    const skipped: Array<{
      segmentId: string;
      segmentSlug: string;
      reason: string;
    }> = [];

    for (const seg of segments) {
      if (bySegment.has(seg.id)) {
        skipped.push({
          segmentId: seg.id,
          segmentSlug: seg.slug,
          reason: 'already_exists',
        });
        continue;
      }

      const steps = this.validateSteps(
        buildDefaultPlaybookSteps(seg.slug, seg.label),
      );
      const [row] = await this.db.db
        .insert(nurturePlaybooks)
        .values({
          organizationId,
          segmentId: seg.id,
          name: defaultPlaybookName(seg.label),
          isActive: true,
          steps,
        })
        .returning({ id: nurturePlaybooks.id });

      created.push({
        segmentId: seg.id,
        segmentSlug: seg.slug,
        playbookId: row.id,
      });
      this.logger.log(
        `Created default playbook for segment ${seg.slug} (${seg.id})`,
      );
    }

    return { created, skipped };
  }

  /**
   * Replace every active segment's playbook with the detailed 9-step ladder
   * (creates missing ones; overwrites existing steps).
   */
  async upgradeAllPlaybooksToDetailed(organizationId: string): Promise<{
    updated: Array<{ segmentSlug: string; playbookId: string; steps: number }>;
    created: Array<{ segmentSlug: string; playbookId: string; steps: number }>;
  }> {
    const segments = await this.db.db
      .select({
        id: nurtureSegments.id,
        slug: nurtureSegments.slug,
        label: nurtureSegments.label,
      })
      .from(nurtureSegments)
      .where(
        and(
          eq(nurtureSegments.organizationId, organizationId),
          eq(nurtureSegments.isActive, true),
        ),
      );

    const updated: Array<{
      segmentSlug: string;
      playbookId: string;
      steps: number;
    }> = [];
    const created: Array<{
      segmentSlug: string;
      playbookId: string;
      steps: number;
    }> = [];

    for (const seg of segments) {
      const steps = this.validateSteps(
        buildDefaultPlaybookSteps(seg.slug, seg.label),
      );
      const name = defaultPlaybookName(seg.label);

      const [existing] = await this.db.db
        .select({ id: nurturePlaybooks.id })
        .from(nurturePlaybooks)
        .where(
          and(
            eq(nurturePlaybooks.organizationId, organizationId),
            eq(nurturePlaybooks.segmentId, seg.id),
          ),
        )
        .limit(1);

      if (existing) {
        await this.db.db
          .update(nurturePlaybooks)
          .set({
            name,
            steps,
            isActive: true,
            updatedAt: new Date(),
          })
          .where(eq(nurturePlaybooks.id, existing.id));
        updated.push({
          segmentSlug: seg.slug,
          playbookId: existing.id,
          steps: steps.length,
        });
      } else {
        const [row] = await this.db.db
          .insert(nurturePlaybooks)
          .values({
            organizationId,
            segmentId: seg.id,
            name,
            isActive: true,
            steps,
          })
          .returning({ id: nurturePlaybooks.id });
        created.push({
          segmentSlug: seg.slug,
          playbookId: row.id,
          steps: steps.length,
        });
      }
    }

    return { updated, created };
  }

  /** Create a default playbook for a newly-created segment (no-op if exists). */
  async ensurePlaybookForSegment(
    organizationId: string,
    segment: { id: string; slug: string; label: string },
  ): Promise<{ created: boolean; playbookId?: string }> {
    const [existing] = await this.db.db
      .select({ id: nurturePlaybooks.id })
      .from(nurturePlaybooks)
      .where(
        and(
          eq(nurturePlaybooks.organizationId, organizationId),
          eq(nurturePlaybooks.segmentId, segment.id),
        ),
      )
      .limit(1);
    if (existing) return { created: false, playbookId: existing.id };

    const steps = this.validateSteps(
      buildDefaultPlaybookSteps(segment.slug, segment.label),
    );
    const [row] = await this.db.db
      .insert(nurturePlaybooks)
      .values({
        organizationId,
        segmentId: segment.id,
        name: defaultPlaybookName(segment.label),
        isActive: true,
        steps,
      })
      .returning({ id: nurturePlaybooks.id });
    return { created: true, playbookId: row.id };
  }

  async update(
    organizationId: string,
    id: string,
    data: {
      name?: string;
      isActive?: boolean;
      steps?: NurturePlaybookStep[];
      segmentId?: string;
    },
  ) {
    await this.findOne(organizationId, id);
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (data.name !== undefined) patch.name = data.name;
    if (data.isActive !== undefined) patch.isActive = data.isActive;
    if (data.steps !== undefined) patch.steps = this.validateSteps(data.steps);
    if (data.segmentId !== undefined) patch.segmentId = data.segmentId;

    const [row] = await this.db.db
      .update(nurturePlaybooks)
      .set(patch)
      .where(
        and(
          eq(nurturePlaybooks.id, id),
          eq(nurturePlaybooks.organizationId, organizationId),
        ),
      )
      .returning();
    return row;
  }

  async remove(organizationId: string, id: string) {
    await this.findOne(organizationId, id);
    await this.db.db
      .delete(nurturePlaybooks)
      .where(
        and(
          eq(nurturePlaybooks.id, id),
          eq(nurturePlaybooks.organizationId, organizationId),
        ),
      );
    return { success: true };
  }

  /**
   * Pick the first matching playbook step by silent hours, attempt count, engagement status.
   */
  pickStep(
    steps: NurturePlaybookStep[],
    opts: {
      silentHours: number;
      attemptCount: number;
      engagementStatusSlug: string | null;
    },
  ): NurturePlaybookStep | null {
    const sorted = [...steps].sort((a, b) => a.order - b.order);
    for (const step of sorted) {
      if (opts.silentHours < step.after_silent_hours) continue;
      if (opts.attemptCount < step.match_attempt_min) continue;
      if (
        step.match_attempt_max !== null &&
        opts.attemptCount > step.match_attempt_max
      ) {
        continue;
      }
      if (
        step.match_engagement_status_slugs?.length > 0 &&
        opts.engagementStatusSlug &&
        !step.match_engagement_status_slugs.includes(opts.engagementStatusSlug)
      ) {
        continue;
      }
      if (
        step.match_engagement_status_slugs?.length > 0 &&
        !opts.engagementStatusSlug
      ) {
        continue;
      }
      return step;
    }
    return null;
  }

  async resolveForLead(
    organizationId: string,
    leadId: string,
    stepId?: string,
  ): Promise<ResolvedPlaybookContent> {
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        segmentId: leads.segmentId,
        conversationId: leads.conversationId,
        nurtureSummary: leads.nurtureSummary,
        aiMemory: leads.aiMemory,
        engagementStatusId: leads.engagementStatusId,
        extractedData: leadStates.extractedData,
        facts: leadStates.facts,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);

    if (!lead) throw new NotFoundException('Lead not found');

    const customerName = resolveNurtureCustomerName({
      facts: lead.facts as Record<string, unknown> | null,
      extractedData: lead.extractedData as Record<string, unknown> | null,
      aiMemory: lead.aiMemory as Record<string, unknown> | null,
      leadName: lead.name,
    });

    const settings = await this.channelSettings.findOne(organizationId);
    if (!settings.playbookEnabled || !lead.segmentId) {
      return {
        strategy: 'soft_checkin',
        step: null,
        body: this.defaultSoftCheckin(customerName),
        assignHuman: false,
        reason: !settings.playbookEnabled
          ? 'Playbooks disabled — soft check-in fallback'
          : 'No segment — soft check-in fallback',
      };
    }

    const [playbook] = await this.db.db
      .select()
      .from(nurturePlaybooks)
      .where(
        and(
          eq(nurturePlaybooks.organizationId, organizationId),
          eq(nurturePlaybooks.segmentId, lead.segmentId),
          eq(nurturePlaybooks.isActive, true),
        ),
      )
      .limit(1);

    if (!playbook || !(playbook.steps as NurturePlaybookStep[])?.length) {
      return {
        strategy: 'soft_checkin',
        step: null,
        body: this.defaultSoftCheckin(customerName),
        assignHuman: false,
        reason: 'No active playbook for segment — soft check-in fallback',
      };
    }

    let engagementStatusSlug: string | null = null;
    if (lead.engagementStatusId) {
      const [st] = await this.db.db
        .select({ slug: nurtureEngagementStatuses.slug })
        .from(nurtureEngagementStatuses)
        .where(eq(nurtureEngagementStatuses.id, lead.engagementStatusId))
        .limit(1);
      engagementStatusSlug = st?.slug ?? null;
    }

    const silentHours = await this.computeSilentHours(lead.conversationId);
    const attemptCount = Number((lead.aiMemory as any)?.followup_count) || 0;
    const steps = playbook.steps as NurturePlaybookStep[];

    let step: NurturePlaybookStep | null = null;
    if (stepId) {
      step = steps.find((s) => s.id === stepId) || null;
    }
    if (!step) {
      step = this.pickStep(steps, {
        silentHours,
        attemptCount,
        engagementStatusSlug,
      });
    }
    if (!step) {
      return {
        strategy: 'soft_checkin',
        step: null,
        body: this.defaultSoftCheckin(customerName),
        assignHuman: false,
        reason: 'No playbook step matched — soft check-in fallback',
      };
    }

    return this.renderStep(organizationId, { ...lead, name: customerName }, step);
  }

  /**
   * Dry-run for UI. Prefer playbookId / draft steps so editors can test the
   * playbook open in the modal even when the sample lead has no segment yet.
   */
  async preview(
    organizationId: string,
    leadId: string,
    opts?: {
      stepId?: string;
      playbookId?: string;
      steps?: NurturePlaybookStep[];
    },
  ) {
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        segmentId: leads.segmentId,
        conversationId: leads.conversationId,
        nurtureSummary: leads.nurtureSummary,
        aiMemory: leads.aiMemory,
        engagementStatusId: leads.engagementStatusId,
        extractedData: leadStates.extractedData,
        facts: leadStates.facts,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);

    if (!lead) throw new NotFoundException('Lead not found');

    const customerName = resolveNurtureCustomerName({
      facts: lead.facts as Record<string, unknown> | null,
      extractedData: lead.extractedData as Record<string, unknown> | null,
      aiMemory: lead.aiMemory as Record<string, unknown> | null,
      leadName: lead.name,
    });

    let engagementStatusSlug: string | null = null;
    let engagementStatusLabel: string | null = null;
    if (lead.engagementStatusId) {
      const [st] = await this.db.db
        .select({
          slug: nurtureEngagementStatuses.slug,
          label: nurtureEngagementStatuses.label,
        })
        .from(nurtureEngagementStatuses)
        .where(eq(nurtureEngagementStatuses.id, lead.engagementStatusId))
        .limit(1);
      engagementStatusSlug = st?.slug ?? null;
      engagementStatusLabel = st?.label ?? null;
    }

    let segmentLabel: string | null = null;
    if (lead.segmentId) {
      const [seg] = await this.db.db
        .select({ label: nurtureSegments.label })
        .from(nurtureSegments)
        .where(eq(nurtureSegments.id, lead.segmentId))
        .limit(1);
      segmentLabel = seg?.label ?? null;
    }

    const silentHours = await this.computeSilentHours(lead.conversationId);
    const attemptCount = Number((lead.aiMemory as any)?.followup_count) || 0;

    const diagnostics = {
      leadName: customerName || lead.name,
      leadHasSegment: !!lead.segmentId,
      segmentId: lead.segmentId,
      segmentLabel,
      engagementStatusSlug,
      engagementStatusLabel,
      silentHours: Math.round(silentHours * 10) / 10,
      attemptCount,
      mode: 'live_resolve' as 'live_resolve' | 'playbook_force',
      warning: null as string | null,
    };

    let content: ResolvedPlaybookContent;

    const draftSteps = opts?.steps?.length
      ? this.validateSteps(opts.steps)
      : null;

    let forcedPlaybookSteps: NurturePlaybookStep[] | null = draftSteps;
    if (!forcedPlaybookSteps && opts?.playbookId) {
      const [pb] = await this.db.db
        .select()
        .from(nurturePlaybooks)
        .where(
          and(
            eq(nurturePlaybooks.id, opts.playbookId),
            eq(nurturePlaybooks.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (pb?.steps?.length) {
        forcedPlaybookSteps = pb.steps as NurturePlaybookStep[];
      }
    }

    if (forcedPlaybookSteps?.length) {
      diagnostics.mode = 'playbook_force';
      if (!lead.segmentId) {
        diagnostics.warning =
          'This lead has no nurture segment yet (classifier has not tagged them). Preview is forcing the playbook you are editing — live nurture would still soft-fallback until they are segmented.';
      } else {
        diagnostics.warning =
          'Previewing against the playbook open in the editor (including unsaved draft steps if sent), not only the lead’s saved segment mapping.';
      }

      let step: NurturePlaybookStep | null = null;
      if (opts?.stepId) {
        step = forcedPlaybookSteps.find((s) => s.id === opts.stepId) || null;
      }
      if (!step) {
        step = this.pickStep(forcedPlaybookSteps, {
          silentHours,
          attemptCount,
          engagementStatusSlug,
        });
      }
      if (!step) {
        content = {
          strategy: 'soft_checkin',
          step: null,
          body: this.defaultSoftCheckin(customerName),
          assignHuman: false,
          reason:
            `No step matched this lead’s state (silence ~${Math.round(silentHours)}h, attempts ${attemptCount}` +
            `${engagementStatusSlug ? `, status ${engagementStatusSlug}` : ', no engagement status'}). Soft check-in fallback.`,
        };
      } else {
        content = await this.renderStep(
          organizationId,
          { ...lead, name: customerName },
          step,
        );
      }
    } else {
      content = await this.resolveForLead(
        organizationId,
        leadId,
        opts?.stepId,
      );
      if (!lead.segmentId && content.reason?.includes('No segment')) {
        diagnostics.warning =
          'Almost all untagged leads hit this result. Wait for an inbound message (classifier) or set segment on the lead, then preview again — or open a saved playbook and re-run dry-run so we force that playbook’s steps.';
      }
    }

    let policy: { decision: string; reason?: string } | null = null;
    if (lead.conversationId) {
      policy = await this.lifecycle.resolveMessagingPolicy(
        leadId,
        lead.conversationId,
      );
    }

    return { ...content, policy, diagnostics };
  }

  private async renderStep(
    organizationId: string,
    lead: {
      id: string;
      name: string | null;
      conversationId: string | null;
      nurtureSummary: any;
      aiMemory: any;
    },
    step: NurturePlaybookStep,
  ): Promise<ResolvedPlaybookContent> {
    const hint = step.caption_hint?.trim();
    const lastTopic =
      lead.nurtureSummary?.last_topic ||
      lead.nurtureSummary?.wants ||
      'your recent inquiry';
    const name = lead.name || '';

    switch (step.strategy) {
      case 'assign_human':
        return {
          strategy: step.strategy,
          step,
          body: '',
          assignHuman: true,
          reason: 'Playbook step assigns human',
        };
      case 'share_link': {
        const url = String((step.strategy_config as any).url);
        // caption_hint is an INTERNAL instruction — never send as the body.
        const body = `Sharing a useful link related to ${lastTopic}: ${url}`;
        return {
          strategy: step.strategy,
          step,
          body,
          captionHint: hint || null,
          assignHuman: false,
          reason: 'share_link strategy',
        };
      }
      case 'custom_message': {
        let template = String((step.strategy_config as any).template);
        template = template
          .replace(/\{\{name\}\}/gi, name)
          .replace(/\{\{last_topic\}\}/gi, lastTopic)
          .replace(/\{\{customerName\}\}/gi, name);
        return {
          strategy: step.strategy,
          step,
          body: template,
          captionHint: hint || null,
          assignHuman: false,
          reason: 'custom_message strategy',
        };
      }
      case 'ask_meeting': {
        // caption_hint is Hinglish agent guidance (e.g. "Do option do… force mat karo")
        // — never use it as the outbound body.
        const body = `Would you like to schedule a factory visit or a video call to discuss ${lastTopic}? No pressure — just let us know what works best for you.`;
        return {
          strategy: step.strategy,
          step,
          body,
          captionHint: hint || null,
          assignHuman: false,
          reason: 'ask_meeting strategy',
        };
      }
      case 'session_keeper_cta': {
        const body =
          'Quick check — still interested, or any questions I can help with?';
        return {
          strategy: step.strategy,
          step,
          body,
          captionHint: hint || null,
          assignHuman: false,
          reason: 'session_keeper_cta strategy',
        };
      }
      case 'send_related_catalog': {
        const maxItems = Number((step.strategy_config as any).max_items) || 3;
        const fallback =
          ((step.strategy_config as any).fallback_strategy as NurturePlaybookStrategy) ||
          'soft_checkin';
        const query =
          lead.nurtureSummary?.last_topic ||
          lead.nurtureSummary?.wants ||
          (lead.aiMemory as any)?.summary ||
          '';
        try {
          if (query && lead.conversationId) {
            const results = await this.productsService.aiLookup(
              organizationId,
              lead.conversationId,
              String(query).slice(0, 200),
            );
            const items = (results?.items || []).slice(0, maxItems);
            if (items.length > 0) {
              const lines = items.map(
                (p: any, i: number) =>
                  `${i + 1}. ${p.name || p.title || 'Item'}${p.sku ? ` (${p.sku})` : ''}`,
              );
              const body =
                `A few options related to ${lastTopic}:` +
                '\n' +
                lines.join('\n');
              return {
                strategy: step.strategy,
                step,
                body,
                captionHint: hint || null,
                assignHuman: false,
                mediaHints: items
                  .map((p: any) => p.id)
                  .filter(Boolean)
                  .slice(0, maxItems),
                reason: `send_related_catalog matched ${items.length} items`,
              };
            }
          }
        } catch (err: any) {
          this.logger.warn(
            `Catalog lookup failed for lead ${lead.id}: ${err.message}`,
          );
        }
        if (fallback === 'soft_checkin' || !ALLOWED_STRATEGIES.includes(fallback)) {
          return {
            strategy: 'soft_checkin',
            step,
            body: this.defaultSoftCheckin(name),
            assignHuman: false,
            reason: 'send_related_catalog fallback soft_checkin',
          };
        }
        return this.renderStep(organizationId, lead, {
          ...step,
          strategy: fallback,
          strategy_config: step.strategy_config,
        });
      }
      case 'soft_checkin':
      default: {
        // caption_hint is INTERNAL only — never outbound.
        const body = this.defaultSoftCheckin(name, lastTopic);
        return {
          strategy: 'soft_checkin',
          step,
          body,
          captionHint: hint || null,
          assignHuman: false,
          reason: 'soft_checkin strategy',
        };
      }
    }
  }

  private defaultSoftCheckin(name?: string | null, topic?: string) {
    const who = name ? ` ${name}` : '';
    const about = topic ? ` about ${topic}` : '';
    return `Hi${who}! Just checking in${about} — any questions I can help with?`;
  }

  private async computeSilentHours(
    conversationId: string | null,
  ): Promise<number> {
    if (!conversationId) return 999;
    const [lastCustomer] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (!lastCustomer) return 999;
    return (Date.now() - lastCustomer.createdAt.getTime()) / (1000 * 60 * 60);
  }
}
