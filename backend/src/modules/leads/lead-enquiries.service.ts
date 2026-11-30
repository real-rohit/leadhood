import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  leadEnquiries,
  leadActivities,
  leadProducts,
  leads,
  nurtureSegments,
  products,
  organizations,
  organizationMemberships,
  tasks,
  users,
  type LeadEnquiryMarketQuote,
} from '../../core/database/schema/index.js';
import { EscalationRoutingService } from '../organizations/escalation-routing.service.js';
import {
  assignedUserCondition,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { CreateEnquiryDto } from './dto/create-enquiry.dto.js';
import { ReviewEnquiryDto } from './dto/review-enquiry.dto.js';
import { SubmitMarketQuoteDto } from './dto/submit-market-quote.dto.js';
import { LeadsService } from './leads.service.js';
import {
  informativeTokens,
  isJunkEnquiryLine,
  isSameEnquiry,
  isVendorLead,
} from './enquiry-quality.util.js';

const SOURCING_TASK_TYPE = 'sourcing_request';
const SOURCING_SOURCE = 'enquiry_review';

function normalizeFingerprint(name: string, unit?: string | null): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const u = (unit || '').trim().toLowerCase();
  return `${n}|${u}`;
}

export type AiEnquiryDraftLine = {
  requestedName: string;
  quantity: string | null;
  unit: string | null;
  timeline: string | null;
  notes?: string | null;
};

export type EnquiryReferencePhoto = {
  url?: string;
  storageKey?: string;
};

function asTrimmedString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t : null;
}

function normalizeReferencePhotos(value: unknown): EnquiryReferencePhoto[] {
  if (!Array.isArray(value)) return [];
  const out: EnquiryReferencePhoto[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      if (typeof item === 'string' && item.trim()) {
        const url = item.trim();
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url });
      }
      continue;
    }
    const row = item as Record<string, unknown>;
    const url = asTrimmedString(row.url) || undefined;
    const storageKey = asTrimmedString(row.storageKey) || undefined;
    if (!url && !storageKey) continue;
    const key = storageKey || url!;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url, storageKey });
    if (out.length >= 5) break;
  }
  return out;
}

/**
 * Only accept explicit AI-provided enquiry lines — never scrape business-specific
 * process fields (materialName, requirementSqft, property_type, etc.).
 */
export function normalizeAiEnquiryLines(
  payload: Record<string, unknown> | null | undefined,
): AiEnquiryDraftLine[] {
  if (!payload || typeof payload !== 'object') return [];

  const lines: AiEnquiryDraftLine[] = [];
  const pushRow = (row: Record<string, unknown>) => {
    const requestedName =
      asTrimmedString(row.requestedName) ||
      asTrimmedString(row.name) ||
      asTrimmedString(row.product) ||
      '';
    if (!requestedName) return;
    lines.push({
      requestedName: requestedName.slice(0, 500),
      quantity: asTrimmedString(row.quantity ?? row.qty),
      unit: asTrimmedString(row.unit),
      timeline: asTrimmedString(row.timeline),
      notes: asTrimmedString(row.notes),
    });
  };

  const arr = payload.items ?? payload.enquiries ?? payload.enquiry_lines;
  if (Array.isArray(arr)) {
    for (const item of arr) {
      if (item && typeof item === 'object')
        pushRow(item as Record<string, unknown>);
    }
  }

  // Single-line tool call shape
  if (lines.length === 0) {
    pushRow(payload);
  }

  return lines;
}

@Injectable()
export class LeadEnquiriesService {
  private readonly logger = new Logger(LeadEnquiriesService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly escalationRouting: EscalationRoutingService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
  ) {}

  private async assertLeadAccess(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
  ) {
    return this.leadsService.findOne(organizationId, leadId, scope);
  }

  async listForLead(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
  ) {
    await this.assertLeadAccess(organizationId, leadId, scope);
    return this.fetchEnquiries(organizationId, leadId);
  }

  async fetchEnquiries(organizationId: string, leadId: string) {
    const rows = await this.databaseService.db
      .select({
        id: leadEnquiries.id,
        leadId: leadEnquiries.leadId,
        productId: leadEnquiries.productId,
        productName: products.name,
        requestedName: leadEnquiries.requestedName,
        quantity: leadEnquiries.quantity,
        unit: leadEnquiries.unit,
        timeline: leadEnquiries.timeline,
        neededBy: leadEnquiries.neededBy,
        status: leadEnquiries.status,
        source: leadEnquiries.source,
        reviewDecision: leadEnquiries.reviewDecision,
        rejectionReason: leadEnquiries.rejectionReason,
        suggestedProductId: leadEnquiries.suggestedProductId,
        matchConfidence: leadEnquiries.matchConfidence,
        reviewedById: leadEnquiries.reviewedById,
        reviewedAt: leadEnquiries.reviewedAt,
        sourcingTaskId: leadEnquiries.sourcingTaskId,
        marketQuote: leadEnquiries.marketQuote,
        referencePhotos: leadEnquiries.referencePhotos,
        createdAt: leadEnquiries.createdAt,
        updatedAt: leadEnquiries.updatedAt,
      })
      .from(leadEnquiries)
      .leftJoin(products, eq(leadEnquiries.productId, products.id))
      .where(
        and(
          eq(leadEnquiries.organizationId, organizationId),
          eq(leadEnquiries.leadId, leadId),
        ),
      )
      .orderBy(desc(leadEnquiries.createdAt));

    return rows;
  }

  async createManual(
    organizationId: string,
    userId: string,
    leadId: string,
    dto: CreateEnquiryDto,
    scope?: RequestScope,
  ) {
    await this.assertLeadAccess(organizationId, leadId, scope);

    const fingerprint = normalizeFingerprint(dto.requestedName, dto.unit);
    const referencePhotos = normalizeReferencePhotos(dto.referencePhotos);
    const [row] = await this.databaseService.db
      .insert(leadEnquiries)
      .values({
        organizationId,
        leadId,
        requestedName: dto.requestedName.trim().slice(0, 500),
        quantity:
          dto.quantity !== undefined && dto.quantity !== null
            ? String(dto.quantity)
            : null,
        unit: dto.unit?.trim() || null,
        timeline: dto.timeline?.trim() || null,
        productId: dto.productId || null,
        status: dto.productId ? 'mapped' : 'needs_review',
        source: 'agent',
        reviewDecision: dto.productId ? 'map_catalog' : null,
        reviewedById: dto.productId ? userId : null,
        reviewedAt: dto.productId ? new Date() : null,
        referencePhotos,
        fingerprint,
      })
      .returning();

    if (dto.productId) {
      await this.syncLeadProductInterest(
        organizationId,
        leadId,
        dto.productId,
        dto.quantity ?? 1,
      );
    }

    await this.logActivity(
      organizationId,
      leadId,
      userId,
      'enquiry_created',
      `Enquiry created: ${row.requestedName}`,
      { enquiryId: row.id },
    );

    this.emitLeadUpdated(organizationId, leadId);
    return row;
  }

  /**
   * Human review gate. AI never calls this.
   * map_catalog | request_sourcing | reject
   */
  async review(
    organizationId: string,
    userId: string,
    leadId: string,
    enquiryId: string,
    dto: ReviewEnquiryDto,
    scope?: RequestScope,
  ) {
    const lead = await this.assertLeadAccess(organizationId, leadId, scope);
    const enquiry = await this.getEnquiryOrThrow(
      organizationId,
      leadId,
      enquiryId,
    );

    if (enquiry.status === 'rejected') {
      throw new BadRequestException('Enquiry already rejected');
    }

    if (dto.decision === 'map_catalog') {
      if (!dto.productId) {
        throw new BadRequestException('productId is required to map enquiry');
      }
      const [product] = await this.databaseService.db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(
          and(
            eq(products.id, dto.productId),
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (!product) throw new NotFoundException('Product not found');

      const [updated] = await this.databaseService.db
        .update(leadEnquiries)
        .set({
          productId: dto.productId,
          status: 'mapped',
          reviewDecision: 'map_catalog',
          rejectionReason: null,
          reviewedById: userId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(leadEnquiries.id, enquiryId))
        .returning();

      await this.syncLeadProductInterest(
        organizationId,
        leadId,
        dto.productId,
        enquiry.quantity ? Number(enquiry.quantity) : 1,
      );

      await this.logActivity(
        organizationId,
        leadId,
        userId,
        'enquiry_mapped',
        `Enquiry mapped to ${product.name}`,
        { enquiryId, productId: dto.productId },
      );

      this.emitLeadUpdated(organizationId, leadId);
      return updated;
    }

    if (dto.decision === 'reject') {
      const [updated] = await this.databaseService.db
        .update(leadEnquiries)
        .set({
          status: 'rejected',
          reviewDecision: 'reject',
          rejectionReason: dto.rejectionReason?.trim() || 'not_appropriate',
          reviewedById: userId,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(leadEnquiries.id, enquiryId))
        .returning();

      await this.logActivity(
        organizationId,
        leadId,
        userId,
        'enquiry_rejected',
        `Enquiry rejected: ${enquiry.requestedName}`,
        {
          enquiryId,
          rejectionReason: updated.rejectionReason,
        },
      );

      this.emitLeadUpdated(organizationId, leadId);
      return updated;
    }

    // request_sourcing — human-only; never from AI match failure
    if (enquiry.status === 'sourcing' && enquiry.sourcingTaskId) {
      throw new BadRequestException(
        'Sourcing already requested for this enquiry',
      );
    }

    const assigneeId = await this.pickSourcingAgent(organizationId);
    if (!assigneeId) {
      throw new BadRequestException(
        'No sourcing agents configured. Mark team members as sourcing agents first.',
      );
    }

    const dueAt = new Date();
    dueAt.setHours(dueAt.getHours() + 24);

    const [task] = await this.databaseService.db
      .insert(tasks)
      .values({
        organizationId,
        title: `Source: ${enquiry.requestedName}`.slice(0, 255),
        description: [
          `Lead: ${lead.name}`,
          enquiry.quantity
            ? `Qty: ${enquiry.quantity}${enquiry.unit ? ` ${enquiry.unit}` : ''}`
            : null,
          enquiry.timeline ? `Timeline: ${enquiry.timeline}` : null,
          'Find market availability and quote price back to the tele agent.',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 2000),
        status: 'todo',
        priority: 'high',
        assignedToId: assigneeId,
        leadId,
        conversationId: lead.conversationId || null,
        taskType: SOURCING_TASK_TYPE,
        source: SOURCING_SOURCE,
        dueAt,
        metadata: {
          enquiryId,
          requestedName: enquiry.requestedName,
          createdById: userId,
        },
      })
      .returning();

    const [updated] = await this.databaseService.db
      .update(leadEnquiries)
      .set({
        status: 'sourcing',
        reviewDecision: 'request_sourcing',
        productId: null,
        rejectionReason: null,
        reviewedById: userId,
        reviewedAt: new Date(),
        sourcingTaskId: task.id,
        updatedAt: new Date(),
      })
      .where(eq(leadEnquiries.id, enquiryId))
      .returning();

    await this.logActivity(
      organizationId,
      leadId,
      userId,
      'enquiry_sourcing_requested',
      `Sourcing requested for: ${enquiry.requestedName}`,
      { enquiryId, taskId: task.id, assignedToId: assigneeId },
    );

    this.emitLeadUpdated(organizationId, leadId);
    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      id: task.id,
    });

    return {
      ...updated,
      sourcingTask: { id: task.id, assignedToId: assigneeId },
    };
  }

  async submitMarketQuote(
    organizationId: string,
    userId: string,
    role: string,
    leadId: string,
    enquiryId: string,
    dto: SubmitMarketQuoteDto,
  ) {
    const enquiry = await this.getEnquiryOrThrow(
      organizationId,
      leadId,
      enquiryId,
    );

    if (enquiry.status !== 'sourcing' && enquiry.status !== 'sourced') {
      throw new BadRequestException(
        'Market quote can only be submitted for sourcing enquiries',
      );
    }

    const isManager = ['owner', 'admin', 'manager'].includes(role);
    if (!isManager) {
      const inPool = await this.isUserInSourcingPool(organizationId, userId);
      const assignedToMe =
        enquiry.sourcingTaskId &&
        (await this.isTaskAssignedTo(enquiry.sourcingTaskId, userId));
      if (!inPool && !assignedToMe) {
        throw new ForbiddenException(
          'Only sourcing agents can submit market quotes',
        );
      }
    }

    const marketQuote: LeadEnquiryMarketQuote = {
      price: dto.price ?? null,
      currency: dto.currency ?? 'INR',
      unit: dto.unit ?? enquiry.unit,
      vendorName: dto.vendorName ?? null,
      leadTime: dto.leadTime ?? null,
      notes: dto.notes ?? null,
      photoUrls: dto.photoUrls ?? [],
    };

    const [updated] = await this.databaseService.db
      .update(leadEnquiries)
      .set({
        status: 'sourced',
        marketQuote,
        updatedAt: new Date(),
      })
      .where(eq(leadEnquiries.id, enquiryId))
      .returning();

    if (enquiry.sourcingTaskId) {
      await this.databaseService.db
        .update(tasks)
        .set({
          status: 'done',
          completedAt: new Date(),
          completedReason: 'market_quote_submitted',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tasks.id, enquiry.sourcingTaskId),
            eq(tasks.organizationId, organizationId),
          ),
        );
    }

    await this.logActivity(
      organizationId,
      leadId,
      userId,
      'enquiry_market_quoted',
      `Market quote submitted for: ${enquiry.requestedName}`,
      { enquiryId, marketQuote },
    );

    this.emitLeadUpdated(organizationId, leadId);
    return updated;
  }

  /**
   * AI draft path — creates/updates needs_review rows only.
   * Never sets reviewDecision or creates sourcing tasks.
   * Expects explicit enquiry lines from the draft_product_enquiry tool
   * (or an `items`/`enquiries` array) — does not scrape process fields.
   */
  async upsertAiDraftsFromExtraction(
    organizationId: string,
    leadId: string,
    extractedPayload: Record<string, unknown>,
    opts?: { referencePhotos?: EnquiryReferencePhoto[] },
  ): Promise<void> {
    try {
      const enabled = await this.isProductEnquiriesEnabled(organizationId);
      if (!enabled) return;

      const config = await this.getProductEnquiriesConfig(organizationId);
      const photosFromPayload = normalizeReferencePhotos(
        extractedPayload.referencePhotos ?? extractedPayload.photos,
      );
      const referencePhotos = normalizeReferencePhotos([
        ...(opts?.referencePhotos || []),
        ...photosFromPayload,
      ]);

      // Vendors / suppliers sell to us — their messages are offers, not buyer enquiries.
      // Deleted leads must not collect new enquiries either.
      const [leadRow] = await this.databaseService.db
        .select({
          tags: leads.tags,
          aiMemory: leads.aiMemory,
          deletedAt: leads.deletedAt,
          segmentSlug: nurtureSegments.slug,
          segmentLabel: nurtureSegments.label,
        })
        .from(leads)
        .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
        .where(
          and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
        )
        .limit(1);
      if (!leadRow || leadRow.deletedAt) return;
      if (
        isVendorLead({
          segmentSlug: leadRow.segmentSlug,
          segmentLabel: leadRow.segmentLabel,
          tags: leadRow.tags,
          aiMemory: leadRow.aiMemory,
        })
      ) {
        return;
      }

      // Drop junk lines: media placeholders, "price", "ok thanks", system strings…
      const hints = normalizeAiEnquiryLines(extractedPayload)
        .map((h) => ({
          ...h,
          unit: h.unit || config.defaultUnit || null,
        }))
        .filter((h) => !isJunkEnquiryLine(h));

      // All of the lead's enquiries: open drafts collapse re-phrasings and take photos;
      // reviewed rows (mapped / sourcing / rejected…) block AI re-drafts of the same request.
      const leadRows = await this.databaseService.db
        .select()
        .from(leadEnquiries)
        .where(
          and(
            eq(leadEnquiries.organizationId, organizationId),
            eq(leadEnquiries.leadId, leadId),
          ),
        )
        .orderBy(desc(leadEnquiries.createdAt));
      const openDrafts = leadRows.filter((r) => r.status === 'needs_review');
      const reviewedRows = leadRows.filter((r) => r.status !== 'needs_review');

      // Photo/video-only message: attach to the lead's latest open enquiry instead of
      // creating a new "Photo enquiry" row. If there is none yet, wait for the customer
      // to name the material — the photo stays in the chat.
      if (hints.length === 0) {
        if (referencePhotos.length > 0 && openDrafts[0]) {
          const latest = openDrafts[0];
          await this.databaseService.db
            .update(leadEnquiries)
            .set({
              referencePhotos: normalizeReferencePhotos([
                ...((latest.referencePhotos as EnquiryReferencePhoto[]) || []),
                ...referencePhotos,
              ]),
              updatedAt: new Date(),
            })
            .where(eq(leadEnquiries.id, latest.id));
          this.emitLeadUpdated(organizationId, leadId);
        }
        return;
      }

      // Do not overwrite human-reviewed rows
      for (const hint of hints) {
        const fingerprint = normalizeFingerprint(hint.requestedName, hint.unit);

        const [exactMatch] = await this.databaseService.db
          .select()
          .from(leadEnquiries)
          .where(
            and(
              eq(leadEnquiries.organizationId, organizationId),
              eq(leadEnquiries.leadId, leadId),
              eq(leadEnquiries.fingerprint, fingerprint),
            ),
          )
          .limit(1);

        if (exactMatch && exactMatch.status !== 'needs_review') {
          continue;
        }

        // A human already handled this request in other words → leave it alone.
        if (
          !exactMatch &&
          reviewedRows.some((r) =>
            isSameEnquiry(r.requestedName, hint.requestedName),
          )
        ) {
          continue;
        }

        // Same request said differently ("white marble" vs "Venatino White marble")
        // → update the open draft instead of adding another row.
        const existing =
          exactMatch ??
          openDrafts.find((d) =>
            isSameEnquiry(d.requestedName, hint.requestedName),
          );
        // Keep the more specific wording on the merged row.
        const moreSpecific =
          existing &&
          existing.id !== exactMatch?.id &&
          informativeTokens(hint.requestedName).length >
            informativeTokens(existing.requestedName).length;

        const suggestion = await this.suggestCatalogProduct(
          organizationId,
          hint.requestedName,
        );

        const mergedPhotos = normalizeReferencePhotos([
          ...((existing?.referencePhotos as EnquiryReferencePhoto[]) || []),
          ...referencePhotos,
        ]);

        if (existing) {
          await this.databaseService.db
            .update(leadEnquiries)
            .set({
              ...(moreSpecific
                ? { requestedName: hint.requestedName, fingerprint }
                : {}),
              quantity: hint.quantity ?? existing.quantity,
              unit: hint.unit ?? existing.unit,
              timeline: hint.timeline ?? existing.timeline,
              suggestedProductId:
                suggestion?.productId ?? existing.suggestedProductId,
              matchConfidence:
                suggestion?.confidence ?? existing.matchConfidence,
              referencePhotos: mergedPhotos,
              updatedAt: new Date(),
            })
            .where(eq(leadEnquiries.id, existing.id));
          if (moreSpecific) existing.requestedName = hint.requestedName;
        } else {
          const [created] = await this.databaseService.db
            .insert(leadEnquiries)
            .values({
              organizationId,
              leadId,
              requestedName: hint.requestedName,
              quantity: hint.quantity,
              unit: hint.unit,
              timeline: hint.timeline,
              status: 'needs_review',
              source: 'ai',
              suggestedProductId: suggestion?.productId ?? null,
              matchConfidence: suggestion?.confidence ?? null,
              referencePhotos: mergedPhotos,
              fingerprint,
            })
            .returning();
          // Later lines in this same batch must dedupe against it too.
          if (created) openDrafts.unshift(created);
        }
      }

      this.emitLeadUpdated(organizationId, leadId);
    } catch (err: any) {
      this.logger.warn(
        `AI enquiry draft upsert failed for lead ${leadId}: ${err.message}`,
      );
    }
  }

  private async suggestCatalogProduct(
    organizationId: string,
    requestedName: string,
  ): Promise<{ productId: string; confidence: string } | null> {
    const q = requestedName.trim();
    if (q.length < 2) return null;

    const [hit] = await this.databaseService.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
          sql`${products.name} ILIKE ${'%' + q.replace(/[%_]/g, '') + '%'}`,
        ),
      )
      .limit(1);

    if (!hit) return null;
    // Soft suggestion only — confidence is informational
    const confidence =
      hit.name.trim().toLowerCase() === q.toLowerCase() ? '0.9000' : '0.4500';
    return { productId: hit.id, confidence };
  }

  async isProductEnquiriesEnabled(organizationId: string): Promise<boolean> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const modules = (org?.settings as any)?.enabledModules;
    // Opt-in capability pack
    return modules?.productEnquiries === true;
  }

  /**
   * Per-business enquiry drafting hints (not field-name maps).
   * Stored under settings.productEnquiriesConfig.
   */
  async getProductEnquiriesConfig(organizationId: string): Promise<{
    defaultUnit: string | null;
    aiInstructions: string | null;
  }> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const cfg = (org?.settings as any)?.productEnquiriesConfig || {};
    return {
      defaultUnit:
        typeof cfg.defaultUnit === 'string' && cfg.defaultUnit.trim()
          ? cfg.defaultUnit.trim().slice(0, 40)
          : null,
      aiInstructions:
        typeof cfg.aiInstructions === 'string' && cfg.aiInstructions.trim()
          ? cfg.aiInstructions.trim().slice(0, 2000)
          : null,
    };
  }

  async pickSourcingAgent(organizationId: string): Promise<string | null> {
    const pool = await this.databaseService.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.isSourcingAgent, true),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .orderBy(asc(organizationMemberships.userId));

    if (pool.length === 0) return null;
    if (pool.length === 1) return pool[0].userId;

    // Reuse org escalation routing method for distribution style
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const routing = this.escalationRouting.resolveRoutingSettings(
      org?.settings as Record<string, unknown>,
    );
    const agentIds = pool.map((p) => p.userId);
    const cursor = (org?.settings as any)?.sourcingRouting
      ?.lastAssignedUserId as string | null | undefined;

    let picked = agentIds[0];
    if (routing.method === 'random') {
      picked = agentIds[Math.floor(Math.random() * agentIds.length)];
    } else {
      // round_robin default
      if (cursor) {
        const idx = agentIds.indexOf(cursor);
        picked = agentIds[idx === -1 ? 0 : (idx + 1) % agentIds.length];
      }
      const currentSettings = (org?.settings || {}) as Record<string, unknown>;
      await this.databaseService.db
        .update(organizations)
        .set({
          settings: {
            ...currentSettings,
            sourcingRouting: { lastAssignedUserId: picked },
          },
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
    }
    return picked;
  }

  private async isUserInSourcingPool(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    const [row] = await this.databaseService.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.isSourcingAgent, true),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async isTaskAssignedTo(
    taskId: string,
    userId: string,
  ): Promise<boolean> {
    const [row] = await this.databaseService.db
      .select({ assignedToId: tasks.assignedToId })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    return row?.assignedToId === userId;
  }

  private async getEnquiryOrThrow(
    organizationId: string,
    leadId: string,
    enquiryId: string,
  ) {
    const [enquiry] = await this.databaseService.db
      .select()
      .from(leadEnquiries)
      .where(
        and(
          eq(leadEnquiries.id, enquiryId),
          eq(leadEnquiries.organizationId, organizationId),
          eq(leadEnquiries.leadId, leadId),
        ),
      )
      .limit(1);
    if (!enquiry) throw new NotFoundException('Enquiry not found');
    return enquiry;
  }

  private async syncLeadProductInterest(
    organizationId: string,
    leadId: string,
    productId: string,
    quantity: number,
  ) {
    const qty =
      Number.isFinite(quantity) && quantity > 0 ? Math.round(quantity) : 1;
    const [existing] = await this.databaseService.db
      .select()
      .from(leadProducts)
      .where(
        and(
          eq(leadProducts.leadId, leadId),
          eq(leadProducts.productId, productId),
        ),
      )
      .limit(1);

    if (existing) {
      await this.databaseService.db
        .update(leadProducts)
        .set({ quantity: qty })
        .where(
          and(
            eq(leadProducts.leadId, leadId),
            eq(leadProducts.productId, productId),
          ),
        );
    } else {
      await this.databaseService.db.insert(leadProducts).values({
        organizationId,
        leadId,
        productId,
        quantity: qty,
      });
    }
  }

  private async logActivity(
    organizationId: string,
    leadId: string,
    performedById: string | null,
    type: string,
    description: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.databaseService.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type,
      description,
      performedById,
      metadata: metadata || {},
    });
  }

  private emitLeadUpdated(organizationId: string, leadId: string) {
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      {
        id: leadId,
      },
    );
  }

  /** Org-wide queue of open sourcing enquiries for sourcing agents. */
  async listSourcingQueue(
    organizationId: string,
    userId: string,
    role: string,
  ) {
    return this.listEnquiries(organizationId, userId, role, {
      status: ['sourcing', 'sourced'],
    });
  }

  /**
   * Enquiries board.
   * - owner: all enquiries
   * - admin/manager: their team tree
   * - agent: assigned leads, plus sourcing tasks assigned to them
   */
  async listEnquiries(
    organizationId: string,
    userId: string,
    role: string,
    opts?: { status?: string[] },
  ) {
    const isPrivileged = ['owner', 'admin', 'manager'].includes(role);
    const enabled = await this.isProductEnquiriesEnabled(organizationId);
    if (!enabled && !isPrivileged) {
      return [];
    }

    const conditions: any[] = [
      eq(leadEnquiries.organizationId, organizationId),
      // Enquiries of deleted leads are orphans — keep them off the board.
      isNull(leads.deletedAt),
    ];

    if (opts?.status?.length) {
      conditions.push(
        inArray(
          leadEnquiries.status,
          opts.status as Array<
            'needs_review' | 'mapped' | 'sourcing' | 'sourced' | 'rejected'
          >,
        ),
      );
    }

    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      organizationId,
      { userId, role },
    );
    if (!teamScope.unrestricted) {
      const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);
      conditions.push(
        or(
          leadAssign ?? sql`false`,
          and(
            inArray(leadEnquiries.status, ['sourcing', 'sourced']),
            eq(tasks.assignedToId, userId),
          ),
        )!,
      );
    }

    const rows = await this.databaseService.db
      .select({
        id: leadEnquiries.id,
        leadId: leadEnquiries.leadId,
        conversationId: leads.conversationId,
        leadName: leads.name,
        leadPhone: leads.phone,
        leadAssignedUserId: leads.assignedUserId,
        requestedName: leadEnquiries.requestedName,
        quantity: leadEnquiries.quantity,
        unit: leadEnquiries.unit,
        timeline: leadEnquiries.timeline,
        status: leadEnquiries.status,
        source: leadEnquiries.source,
        reviewDecision: leadEnquiries.reviewDecision,
        suggestedProductId: leadEnquiries.suggestedProductId,
        productId: leadEnquiries.productId,
        sourcingTaskId: leadEnquiries.sourcingTaskId,
        marketQuote: leadEnquiries.marketQuote,
        referencePhotos: leadEnquiries.referencePhotos,
        reviewedAt: leadEnquiries.reviewedAt,
        createdAt: leadEnquiries.createdAt,
        updatedAt: leadEnquiries.updatedAt,
        assignedToId: tasks.assignedToId,
        assigneeName: users.name,
        dueAt: tasks.dueAt,
        taskStatus: tasks.status,
        taskPriority: tasks.priority,
      })
      .from(leadEnquiries)
      .innerJoin(leads, eq(leadEnquiries.leadId, leads.id))
      .leftJoin(tasks, eq(leadEnquiries.sourcingTaskId, tasks.id))
      .leftJoin(users, eq(tasks.assignedToId, users.id))
      .where(and(...conditions))
      .orderBy(desc(leadEnquiries.createdAt))
      .limit(500);

    return rows;
  }
}
