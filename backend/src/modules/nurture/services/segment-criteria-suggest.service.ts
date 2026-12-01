import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { leads, leadStates, nurtureSegments } from '../../../core/database/schema/index.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { aiMistakes } from '../../../core/database/schema/ai_training.js';
import { buildLeadProfile, displayProfileValue } from '../../leads/utils/lead-profile.util.js';
import { FACT_KEYS } from './nurture-classifier.service.js';
import {
  CRITERIA_SUGGEST_SCHEMA,
  CRITERIA_SUGGEST_SYSTEM_PROMPT,
  buildCriteriaSuggestPrompt,
  cleanCriteriaDraft,
  pickNegativeSamples,
  type CriteriaChatSample,
  type CriteriaDraft,
} from '../utils/segment-criteria-suggest.util.js';

export const MIN_CONFIRMED_LEADS = 3;
const MAX_POSITIVES = 12;
const MAX_NEGATIVES = 6;
const LINES_PER_LEAD = 6;
const LINE_CHARS = 300;

export interface CriteriaSuggestion extends CriteriaDraft {
  basedOnLeads: number;
  negativeLeads: number;
  needsMoreData: boolean;
}

/**
 * Drafts recognition criteria (key signals, example quotes, distinguishes-from) for one customer
 * type from the chats of leads staff confirmed as that type, contrasted with leads confirmed as
 * other types. Returns a draft only: nothing is saved until the owner edits and saves it.
 */
@Injectable()
export class SegmentCriteriaSuggestService {
  private readonly logger = new Logger(SegmentCriteriaSuggestService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
  ) {}

  async suggestCriteria(organizationId: string, segmentId: string): Promise<CriteriaSuggestion> {
    const [segment] = await this.db.db
      .select({
        id: nurtureSegments.id,
        slug: nurtureSegments.slug,
        label: nurtureSegments.label,
        description: nurtureSegments.description,
        classificationCriteria: nurtureSegments.classificationCriteria,
      })
      .from(nurtureSegments)
      .where(and(eq(nurtureSegments.id, segmentId), eq(nurtureSegments.organizationId, organizationId)))
      .limit(1);
    if (!segment) throw new NotFoundException('Customer type not found');

    const humanSetAt = sql`${leads.nurtureMeta} #>> '{segment,humanSetAt}'`;
    const positiveRows = await this.db.db
      .select({ id: leads.id, name: leads.name, company: leads.company, phone: leads.phone, conversationId: leads.conversationId, customerData: leads.customerData, aiMemory: leads.aiMemory })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          eq(leads.segmentSource, 'human'),
          eq(leads.segmentId, segmentId),
          isNotNull(leads.conversationId),
        ),
      )
      .orderBy(sql`${humanSetAt} DESC NULLS LAST`, desc(leads.updatedAt))
      .limit(MAX_POSITIVES);

    if (positiveRows.length < MIN_CONFIRMED_LEADS) {
      throw new BadRequestException(
        `Confirm at least ${MIN_CONFIRMED_LEADS} leads of this type first (set the type on the lead page)`,
      );
    }

    // Which types is this one confused with? Staff corrections (ai_mistakes kind 'segment') in
    // either direction name the other slug.
    const mistakeRows = await this.db.db
      .select({ metadata: aiMistakes.metadata })
      .from(aiMistakes)
      .where(and(eq(aiMistakes.organizationId, organizationId), eq(aiMistakes.kind, 'segment')))
      .orderBy(desc(aiMistakes.createdAt))
      .limit(100);
    const confusedWith: string[] = [];
    for (const m of mistakeRows) {
      const meta = (m.metadata || {}) as Record<string, unknown>;
      const human = typeof meta.humanSlug === 'string' ? meta.humanSlug : null;
      const ai = typeof meta.aiSlug === 'string' ? meta.aiSlug : null;
      const other = human === segment.slug ? ai : ai === segment.slug ? human : null;
      if (other && other !== 'none' && other !== segment.slug && !confusedWith.includes(other)) confusedWith.push(other);
    }

    const negativeCandidates = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        company: leads.company,
        phone: leads.phone,
        conversationId: leads.conversationId,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
      })
      .from(leads)
      .innerJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          eq(leads.segmentSource, 'human'),
          isNotNull(leads.segmentId),
          ne(leads.segmentId, segmentId),
          isNotNull(leads.conversationId),
        ),
      )
      .orderBy(sql`${humanSetAt} DESC NULLS LAST`, desc(leads.updatedAt))
      .limit(40);
    const negativeRows = pickNegativeSamples(negativeCandidates, confusedWith, MAX_NEGATIVES);

    const positives = await this.samples(positiveRows.map((r) => ({ ...r, segmentSlug: segment.slug, segmentLabel: segment.label })));
    const negatives = await this.samples(negativeRows);

    const criteria = segment.classificationCriteria || {};
    const prompt = buildCriteriaSuggestPrompt({
      segment: { slug: segment.slug, label: segment.label, description: segment.description ?? null },
      current: {
        keySignals: criteria.keySignals,
        exampleQuotes: criteria.exampleQuotes,
        distinguishesFrom: criteria.distinguishesFrom,
      },
      positives,
      negatives,
    });

    const raw = await this.aiCore.generateStructured<CriteriaDraft>(
      organizationId,
      'segment_criteria_suggest',
      prompt,
      CRITERIA_SUGGEST_SCHEMA as unknown as Record<string, unknown>,
      CRITERIA_SUGGEST_SYSTEM_PROMPT,
      'low',
    );
    const draft = cleanCriteriaDraft(raw, positives);
    this.logger.log(
      `Criteria draft for ${segment.slug}: ${draft.keySignals.length} signals, ${draft.exampleQuotes.length} quotes from ${positives.length}+${negatives.length} leads`,
    );
    return {
      ...draft,
      basedOnLeads: positives.length,
      negativeLeads: negatives.length,
      needsMoreData: positives.length < MIN_CONFIRMED_LEADS,
    };
  }

  private async samples(
    rows: Array<{
      id: string;
      name: string | null;
      company: string | null;
      phone: string | null;
      conversationId: string | null;
      customerData: unknown;
      aiMemory: unknown;
      segmentSlug: string;
      segmentLabel: string;
    }>,
  ): Promise<CriteriaChatSample[]> {
    if (!rows.length) return [];
    const leadIds = rows.map((r) => r.id);
    const convIds = rows.map((r) => r.conversationId).filter((c): c is string => !!c);
    const [stateRows, msgRows] = await Promise.all([
      this.db.db
        .select({ leadId: leadStates.leadId, facts: leadStates.facts, extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(inArray(leadStates.leadId, leadIds)),
      convIds.length
        ? this.db.db
            .select({ conversationId: messages.conversationId, content: messages.content, createdAt: messages.createdAt })
            .from(messages)
            .where(
              and(
                inArray(messages.conversationId, convIds),
                eq(messages.senderType, 'customer'),
                eq(messages.isInternal, false),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(convIds.length * LINES_PER_LEAD * 3)
        : Promise.resolve([] as Array<{ conversationId: string; content: string; createdAt: Date }>),
    ]);
    const stateByLead = new Map(stateRows.map((s) => [s.leadId, s]));
    const linesByConv = new Map<string, string[]>();
    for (const m of msgRows) {
      const list = linesByConv.get(m.conversationId) ?? [];
      if (list.length >= LINES_PER_LEAD) continue;
      const text = String(m.content || '').trim().slice(0, LINE_CHARS);
      if (text) list.push(text);
      linesByConv.set(m.conversationId, list);
    }
    const out: CriteriaChatSample[] = [];
    for (const r of rows) {
      const lines = (r.conversationId ? linesByConv.get(r.conversationId) : null) ?? [];
      if (!lines.length) continue;
      const state = stateByLead.get(r.id);
      const profile = buildLeadProfile({
        facts: (state?.facts as Record<string, unknown>) ?? null,
        extractedData: (state?.extractedData as Record<string, unknown>) ?? null,
        customerData: (r.customerData as Record<string, unknown>) ?? null,
        aiMemory: (r.aiMemory as Record<string, unknown>) ?? null,
        record: { name: r.name, company: r.company, phone: r.phone },
      });
      const facts: string[] = [];
      for (const entry of profile.values()) {
        if (facts.length >= 8) break;
        if (!FACT_KEYS.has(entry.key) && !FACT_KEYS.has(entry.sourceKey)) continue;
        const text = displayProfileValue(entry.value).slice(0, 80);
        if (text) facts.push(`${entry.key}=${text}`);
      }
      out.push({
        leadId: r.id,
        leadName: r.name ?? null,
        segmentSlug: r.segmentSlug,
        segmentLabel: r.segmentLabel,
        customerLines: [...lines].reverse(), // oldest first
        facts,
      });
    }
    return out;
  }
}
