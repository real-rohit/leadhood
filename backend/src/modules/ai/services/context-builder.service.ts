import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  testimonials,
  caseStudies,
  competitorBattlecards,
} from '../../../core/database/schema/knowledge_sources.js';
import { aiBehaviorRules, type RuleAudience } from '../../../core/database/schema/ai_training.js';
import {
  businessProfiles,
  pricingRules,
  escalationRules,
  negotiationRules,
  objectionPlaybooks,
} from '../../../core/database/schema/business_rules.js';
import { eq, and, isNotNull, sql } from 'drizzle-orm';
import { AiCoreService } from './ai-core.service.js';
import { isPriceAskEscalationRuleText } from '../utils/ai-price-ask.util.js';

export interface V3GlobalContext {
  businessProfile: {
    name: string;
    industry: string;
    description?: string;
    targetAudience?: string;
    companyName?: string;
  };
  /**
   * The org's single AI identity — name/persona/tone/prompt. Used to live per-`ai_agent_profiles`
   * row (one org could run several); single-agent architecture (2026-09-24) moved it onto the
   * existing (previously unused) `business_profiles.agentIdentityName` / `.agentPersona` /
   * `.toneOfVoice` / `.advancedPrompt` columns — no new settings bucket needed since the org's
   * business profile is already fetched here. See
   * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s.
   */
  agentIdentity?: {
    name?: string;
    persona?: string;
    toneOfVoice?: string;
    advancedPrompt?: string;
  };
  knowledge: {
    reviews: any[];
    projects: any[];
    faqs: any[];
  };
  behaviorRules: {
    ruleName: string;
    content: string;
    category: string;
    tags?: string[];
    isGlobal?: boolean;
    isCoreRule?: boolean;
    /** all | domestic | international (ai_behavior_rules.audience). */
    audience?: RuleAudience;
    /** Customer type slugs the rule applies to; [] = every type (ai_behavior_rules.customer_types). */
    customerTypes?: string[];
    embedding?: number[] | null;
  }[];
  /**
   * The embedding already computed for `queryText` (customer message), exposed so downstream
   * additive steps (RetrieveService's semantic rule matching — §10k) can reuse it instead of paying
   * for a second embedding call on the same text. Null if queryText was empty or embedding failed.
   */
  queryEmbedding?: number[] | null;
  pricingRules: any[];
  escalationRules: any[];
  negotiationRules: any | null;
  objectionPlaybooks: any[];
}

@Injectable()
export class ContextBuilderService {
  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
  ) {}

  /**
   * Fetches global knowledge for the V3 prompt. Completely decoupled from legacy deterministic
   * routing and state calculation.
   *
   * Single-agent architecture (2026-09-24) — this used to also resolve a per-`agentId` persona/
   * tone override and an agent-scoped behavior-rule filter (`ai_agent_profiles`). The org decided to
   * run one consistent agent identity per org instead of multiple profiles per channel/segment —
   * see ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s for the full removal.
   * Persona/tone now lives directly on the org (business profile / behavior rules), not a separate
   * per-agent row, and every active behavior rule applies org-wide — no more per-agent scoping.
   */
  async buildContext(
    organizationId: string,
    queryText?: string,
  ): Promise<V3GlobalContext> {
    // 1. Fetch Business Profile + org-level AI identity (single-agent architecture, §10s)
    const [profile] = await this.db.db
      .select()
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));

    let orgName = 'our company';
    if (profile?.companyName) {
      orgName = profile.companyName;
    }

    const agentIdentity: V3GlobalContext['agentIdentity'] = {
      // Trimmed: prod's migrated name is "Palak " (trailing space) → prompt said "You are Palak ."
      name: profile?.agentIdentityName?.trim() || undefined,
      persona: profile?.agentPersona || undefined,
      toneOfVoice: profile?.toneOfVoice || undefined,
      advancedPrompt: profile?.advancedPrompt || undefined,
    };

    // 2. Generate Embedding if queryText is provided
    let queryEmbedding: number[] | null = null;
    if (queryText && queryText.trim()) {
      try {
        queryEmbedding = await this.aiCore.generateEmbedding(
          organizationId,
          queryText,
        );
      } catch (err: any) {
        console.error(
          `[ContextBuilderService] RAG embedding generation failed: ${err.message}`,
        );
      }
    }

    // 3. Fetch Knowledge Assets (Global to Organization) using pgvector if queryEmbedding exists
    let activeTestimonials: any[] = [];
    let activeProjects: any[] = [];
    let activeFaqs: any[] = [];

    if (
      queryEmbedding &&
      Array.isArray(queryEmbedding) &&
      queryEmbedding.length > 0
    ) {
      const embeddingStr = `[${queryEmbedding.join(',')}]`;

      activeTestimonials = await this.db.db
        .select({ title: testimonials.title, content: testimonials.content })
        .from(testimonials)
        .where(
          and(
            eq(testimonials.organizationId, organizationId),
            eq(testimonials.approved, true),
            isNotNull(testimonials.embedding),
          ),
        )
        .orderBy(sql`${testimonials.embedding} <=> ${embeddingStr}::vector`)
        .limit(2);

      activeProjects = await this.db.db
        .select({ title: caseStudies.title, summary: caseStudies.summary })
        .from(caseStudies)
        .where(
          and(
            eq(caseStudies.organizationId, organizationId),
            eq(caseStudies.approved, true),
            isNotNull(caseStudies.embedding),
          ),
        )
        .orderBy(sql`${caseStudies.embedding} <=> ${embeddingStr}::vector`)
        .limit(2);

      activeFaqs = await this.db.db
        .select({
          competitorName: competitorBattlecards.competitorName,
          strengths: competitorBattlecards.strengths,
          differentiators: competitorBattlecards.differentiators,
        })
        .from(competitorBattlecards)
        .where(
          and(
            eq(competitorBattlecards.organizationId, organizationId),
            eq(competitorBattlecards.approved, true),
            isNotNull(competitorBattlecards.embedding),
          ),
        )
        .orderBy(
          sql`${competitorBattlecards.embedding} <=> ${embeddingStr}::vector`,
        )
        .limit(3);
    } else {
      // Fallback: Fetch default count to prevent bloated prompt context
      activeTestimonials = await this.db.db
        .select({ title: testimonials.title, content: testimonials.content })
        .from(testimonials)
        .where(
          and(
            eq(testimonials.organizationId, organizationId),
            eq(testimonials.approved, true),
          ),
        )
        .limit(2);

      activeProjects = await this.db.db
        .select({ title: caseStudies.title, summary: caseStudies.summary })
        .from(caseStudies)
        .where(
          and(
            eq(caseStudies.organizationId, organizationId),
            eq(caseStudies.approved, true),
          ),
        )
        .limit(2);

      activeFaqs = await this.db.db
        .select({
          competitorName: competitorBattlecards.competitorName,
          strengths: competitorBattlecards.strengths,
          differentiators: competitorBattlecards.differentiators,
        })
        .from(competitorBattlecards)
        .where(
          and(
            eq(competitorBattlecards.organizationId, organizationId),
            eq(competitorBattlecards.approved, true),
          ),
        )
        .limit(3);
    }

    // 4. Fetch Behavior Rules — org-wide, no more per-agent scoping.
    const rawBehaviorRules = await this.db.db
      .select()
      .from(aiBehaviorRules)
      .where(
        and(
          eq(aiBehaviorRules.organizationId, organizationId),
          eq(aiBehaviorRules.isActive, true),
        ),
      );

    // 5. Fetch Additional Business Rules
    const activePricingRules = await this.db.db
      .select()
      .from(pricingRules)
      .where(
        and(
          eq(pricingRules.organizationId, organizationId),
          eq(pricingRules.isActive, true),
        ),
      );

    const activeEscalationRules = (
      await this.db.db
        .select()
        .from(escalationRules)
        .where(
          and(
            eq(escalationRules.organizationId, organizationId),
            eq(escalationRules.isActive, true),
          ),
        )
    ).filter((r) => !isPriceAskEscalationRuleText(r.rule));

    const [activeNegotiationRules] = await this.db.db
      .select()
      .from(negotiationRules)
      .where(eq(negotiationRules.organizationId, organizationId));

    const activeObjectionPlaybooks = await this.db.db
      .select()
      .from(objectionPlaybooks)
      .where(
        and(
          eq(objectionPlaybooks.organizationId, organizationId),
          eq(objectionPlaybooks.isActive, true),
        ),
      );

    return {
      businessProfile: {
        name: orgName,
        industry: profile?.industry || 'generic',
        description: profile?.description || undefined,
        targetAudience: profile?.targetAudience || undefined,
        companyName: profile?.companyName || undefined,
      },
      agentIdentity,
      knowledge: {
        reviews: activeTestimonials,
        projects: activeProjects,
        faqs: activeFaqs,
      },
      behaviorRules: rawBehaviorRules.map((r) => ({
        // id + priority are needed: the reply prompt splits always-on from per-turn rules by id.
        // Without them every per-turn rule was dropped whenever one always-on rule existed.
        id: r.id,
        priority: (r as any).priority ?? null,
        ruleName: r.ruleName,
        content: r.content,
        category: r.category,
        tags: r.tags || [],
        isGlobal: r.isGlobal || false,
        isCoreRule: r.isCoreRule || false,
        audience: r.audience || 'all',
        customerTypes: Array.isArray((r as any).customerTypes) ? (r as any).customerTypes : [],
        embedding: (r as any).embedding || null,
      })),
      queryEmbedding: queryEmbedding || null,
      pricingRules: activePricingRules,
      escalationRules: activeEscalationRules,
      negotiationRules: activeNegotiationRules || null,
      objectionPlaybooks: activeObjectionPlaybooks,
    };
  }
}
