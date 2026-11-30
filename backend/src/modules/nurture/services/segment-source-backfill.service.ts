import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leadActivities, leads, type LeadNurtureMeta } from '../../../core/database/schema/leads.js';
import { nurtureSegments } from '../../../core/database/schema/nurture.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import { segmentPlaybooks } from '../../../core/database/schema/business_rules.js';
import { vendorProfiles } from '../../../core/database/schema/vendors.js';
import { isVendorCustomerType } from '../../vendors/vendor-guard.js';
import { resolvePhoneBasedSegment } from '../../ai/services/orchestration-v2/resolve-phone-based-segment.util.js';
import { humanLabelToSegmentSlug } from '../utils/segment-decision.util.js';
import { nurtureMetaMergeSql } from '../utils/nurture-meta-merge.util.js';

export type BackfillVia = 'activity' | 'vendor_profile' | 'label' | 'phone';

export interface SegmentSourceBackfillResult {
  dryRun: boolean;
  marker: string;
  scanned: number;
  human: number;
  phone: number;
  skipped: number;
  byVia: Record<BackfillVia, number>;
  samples: Array<{ leadId: string; name: string | null; segment: string; via: BackfillVia; source: 'human' | 'phone' }>;
}

const MAX_LIMIT = 5000;
const SAMPLE_MAX = 20;

/**
 * One-off owner / admin action, not a migration: leads typed before `segment_source` existed carry
 * NULL (treated as AI-set), so the lock that protects staff decisions covers none of them. This
 * infers the source where it can be proven — the newest lead_type_change activity a person made
 * that set the current type, a vendor profile on a vendor type, a chat label / lead tag naming the
 * type, or a phone rule matching it — stamps each row with a marker, and can undo by that marker.
 */
@Injectable()
export class SegmentSourceBackfillService {
  private readonly logger = new Logger(SegmentSourceBackfillService.name);

  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  static defaultMarker(now = new Date()): string {
    return `segsrc-${now.toISOString().slice(0, 10).replace(/-/g, '')}`;
  }

  async run(
    organizationId: string,
    opts: { dryRun?: boolean; limit?: number; marker?: string } = {},
  ): Promise<SegmentSourceBackfillResult> {
    const dryRun = opts.dryRun === true;
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || MAX_LIMIT), 1), MAX_LIMIT);
    const now = new Date();
    const marker = String(opts.marker || SegmentSourceBackfillService.defaultMarker(now)).slice(0, 40);

    const [segments, playbooks, rows] = await Promise.all([
      this.db
        .select({
          id: nurtureSegments.id,
          slug: nurtureSegments.slug,
          label: nurtureSegments.label,
          classificationCriteria: nurtureSegments.classificationCriteria,
        })
        .from(nurtureSegments)
        .where(eq(nurtureSegments.organizationId, organizationId)),
      this.db
        .select({ segmentId: segmentPlaybooks.segmentId, mode: segmentPlaybooks.mode })
        .from(segmentPlaybooks)
        .where(eq(segmentPlaybooks.organizationId, organizationId)),
      this.db
        .select({
          id: leads.id,
          name: leads.name,
          segmentId: leads.segmentId,
          phone: leads.phone,
          tags: leads.tags,
          conversationId: leads.conversationId,
          nurtureMeta: leads.nurtureMeta,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            isNotNull(leads.segmentId),
            isNull(leads.segmentSource),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(limit),
    ]);
    const result: SegmentSourceBackfillResult = {
      dryRun,
      marker,
      scanned: rows.length,
      human: 0,
      phone: 0,
      skipped: 0,
      byVia: { activity: 0, vendor_profile: 0, label: 0, phone: 0 },
      samples: [],
    };
    if (!rows.length) return result;

    const modeBySegment = new Map(playbooks.map((p) => [p.segmentId, p.mode as string | null]));
    const segById = new Map(segments.map((s) => [s.id, s]));
    const segmentsForLabel = segments.map((s) => ({
      slug: s.slug.toLowerCase(),
      label: s.label,
      mode: modeBySegment.get(s.id) ?? null,
      labelAliases: s.classificationCriteria?.labelAliases ?? null,
    }));
    const phoneRules = segments.map((s) => ({ slug: s.slug.toLowerCase(), phoneRule: s.classificationCriteria?.phoneRule }));
    const leadIds = rows.map((r) => r.id);
    const convIds = rows.map((r) => r.conversationId).filter((c): c is string => !!c);

    const [activities, profiles, convRows] = await Promise.all([
      this.db
        .select({
          leadId: leadActivities.leadId,
          performedById: leadActivities.performedById,
          metadata: leadActivities.metadata,
          createdAt: leadActivities.createdAt,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'lead_type_change'),
            inArray(leadActivities.leadId, leadIds),
          ),
        )
        .orderBy(desc(leadActivities.createdAt)),
      this.db
        .select({ leadId: vendorProfiles.leadId })
        .from(vendorProfiles)
        .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.leadId, leadIds))),
      convIds.length
        ? this.db
            .select({ id: conversations.id, labels: conversations.labels })
            .from(conversations)
            .where(inArray(conversations.id, convIds))
        : Promise.resolve([] as Array<{ id: string; labels: string[] | null }>),
    ]);
    // Newest lead_type_change per lead (rows come newest first).
    const newestActivity = new Map<string, (typeof activities)[number]>();
    for (const a of activities) if (!newestActivity.has(a.leadId)) newestActivity.set(a.leadId, a);
    const vendorLeadIds = new Set(profiles.map((p) => p.leadId));
    const labelsByConv = new Map(convRows.map((c) => [c.id, Array.isArray(c.labels) ? c.labels.map(String) : []]));

    for (const row of rows) {
      const seg = row.segmentId ? segById.get(row.segmentId) : undefined;
      if (!seg) {
        result.skipped++;
        continue;
      }
      const slug = seg.slug.toLowerCase();
      let via: BackfillVia | null = null;
      let source: 'human' | 'phone' = 'human';
      let humanSetAt: string | null = null;
      let humanSetBy: string | null = null;

      const act = newestActivity.get(row.id);
      const actMeta = (act?.metadata ?? {}) as Record<string, unknown>;
      const actSetsCurrent =
        !!act &&
        (actMeta.toSegmentId === seg.id ||
          (typeof actMeta.toType === 'string' && actMeta.toType.trim().toLowerCase() === seg.label.trim().toLowerCase()));
      const labels = [
        ...(row.conversationId ? labelsByConv.get(row.conversationId) ?? [] : []),
        ...(Array.isArray(row.tags) ? row.tags.map(String) : []),
      ];
      if (act && actSetsCurrent && act.performedById) {
        // A person set the type that is still on the lead.
        via = 'activity';
        humanSetAt = new Date(act.createdAt).toISOString();
        humanSetBy = act.performedById;
      } else if (act) {
        // The newest logged change was not a person's, or the type moved on since (the AI): a
        // vendor profile / label alone does not prove staff set the current type.
      } else if (
        vendorLeadIds.has(row.id) &&
        isVendorCustomerType({ mode: modeBySegment.get(seg.id) ?? null, label: seg.label, slug: seg.slug })
      ) {
        via = 'vendor_profile';
      } else if (humanLabelToSegmentSlug(labels, segmentsForLabel)?.slug === slug) {
        via = 'label';
      }
      if (!via && resolvePhoneBasedSegment(row.phone, phoneRules) === slug) {
        // Deterministic whoever set it: the phone rule proves the type.
        via = 'phone';
        source = 'phone';
      }
      if (!via) {
        result.skipped++;
        continue;
      }
      result.byVia[via]++;
      if (source === 'human') result.human++;
      else result.phone++;
      if (result.samples.length < SAMPLE_MAX) {
        result.samples.push({ leadId: row.id, name: row.name ?? null, segment: seg.label, via, source });
      }
      if (dryRun) continue;

      const meta = (row.nurtureMeta ?? {}) as LeadNurtureMeta;
      const hadConfidence = typeof meta.segment?.confidence === 'number';
      const segmentPatch: Record<string, unknown> = {
        sourceBackfill: { marker, at: now.toISOString(), via, setConfidence: !hadConfidence },
      };
      if (source === 'human') {
        segmentPatch.humanSetAt = humanSetAt ?? now.toISOString();
        segmentPatch.humanSetBy = humanSetBy;
      }
      if (!hadConfidence) segmentPatch.confidence = 1;
      await this.db
        .update(leads)
        .set({
          segmentSource: source,
          segmentClassificationStatus: null,
          nurtureMeta: nurtureMetaMergeSql({ segment: segmentPatch, segmentRemove: ['candidate', 'conflict'] }),
          updatedAt: now,
        })
        .where(and(eq(leads.id, row.id), eq(leads.organizationId, organizationId), isNull(leads.segmentSource)));
    }
    this.logger.log(
      `Segment source backfill ${dryRun ? '(dry run) ' : ''}org=${organizationId} marker=${marker}: scanned=${result.scanned} human=${result.human} phone=${result.phone} skipped=${result.skipped}`,
    );
    return result;
  }

  /** Reverts every row stamped with the marker: source back to NULL, inferred keys removed. */
  async undo(organizationId: string, marker: string): Promise<{ marker: string; reverted: number }> {
    const m = String(marker || '').trim();
    if (!m) throw new BadRequestException('marker is required');
    const stamped = sql`${leads.nurtureMeta} #>> '{segment,sourceBackfill,marker}' = ${m}`;
    const rows = await this.db
      .update(leads)
      .set({
        segmentSource: null,
        nurtureMeta: nurtureMetaMergeSql({ segmentRemove: ['humanSetAt', 'humanSetBy', 'sourceBackfill', 'confidence'] }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leads.organizationId, organizationId),
          stamped,
          sql`(${leads.nurtureMeta} #>> '{segment,sourceBackfill,setConfidence}') = 'true'`,
        ),
      )
      .returning({ id: leads.id });
    const rows2 = await this.db
      .update(leads)
      .set({
        segmentSource: null,
        nurtureMeta: nurtureMetaMergeSql({ segmentRemove: ['humanSetAt', 'humanSetBy', 'sourceBackfill'] }),
        updatedAt: new Date(),
      })
      .where(and(eq(leads.organizationId, organizationId), stamped))
      .returning({ id: leads.id });
    const reverted = rows.length + rows2.length;
    this.logger.log(`Segment source backfill undone org=${organizationId} marker=${m}: ${reverted} leads`);
    return { marker: m, reverted };
  }
}
