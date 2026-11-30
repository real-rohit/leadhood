import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  testimonials,
  caseStudies,
  competitorBattlecards,
} from '../../core/database/schema/knowledge_sources.js';
import { eq, and, isNotNull } from 'drizzle-orm';
import {
  CreateTestimonialDto,
  UpdateTestimonialDto,
} from './dto/testimonial.dto.js';
import {
  CreateCaseStudyDto,
  UpdateCaseStudyDto,
} from './dto/case-study.dto.js';
import {
  CreateBattlecardDto,
  UpdateBattlecardDto,
} from './dto/battlecard.dto.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';

@Injectable()
export class KnowledgeSourcesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
  ) {}

  // --- Testimonials (Customer Reviews) ---
  async getTestimonials(organizationId: string) {
    return this.db.db
      .select()
      .from(testimonials)
      .where(eq(testimonials.organizationId, organizationId))
      .orderBy(testimonials.createdAt);
  }

  async createTestimonial(organizationId: string, dto: CreateTestimonialDto) {
    let embedding: number[] | null = null;
    try {
      embedding = await this.aiCore.generateEmbedding(
        organizationId,
        `Title: ${dto.title}\nContent: ${dto.content}`,
      );
    } catch (err: any) {
      console.error(
        `[KnowledgeSourcesService] Testimonial embedding generation failed: ${err.message}`,
      );
    }

    const [result] = await this.db.db
      .insert(testimonials)
      .values({
        organizationId,
        ...dto,
        embedding,
      })
      .returning();
    return result;
  }

  async updateTestimonial(
    organizationId: string,
    id: string,
    dto: UpdateTestimonialDto,
  ) {
    let embedding: number[] | null | undefined = undefined;
    if (dto.title !== undefined || dto.content !== undefined) {
      try {
        const [current] = await this.db.db
          .select()
          .from(testimonials)
          .where(
            and(
              eq(testimonials.organizationId, organizationId),
              eq(testimonials.id, id),
            ),
          );
        if (current) {
          const title = dto.title !== undefined ? dto.title : current.title;
          const content =
            dto.content !== undefined ? dto.content : current.content;
          embedding = await this.aiCore.generateEmbedding(
            organizationId,
            `Title: ${title}\nContent: ${content}`,
          );
        }
      } catch (err: any) {
        console.error(
          `[KnowledgeSourcesService] Testimonial embedding update failed: ${err.message}`,
        );
      }
    }

    const [result] = await this.db.db
      .update(testimonials)
      .set({
        ...dto,
        ...(embedding !== undefined ? { embedding } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(testimonials.organizationId, organizationId),
          eq(testimonials.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('Review not found');
    return result;
  }

  async deleteTestimonial(organizationId: string, id: string) {
    const [result] = await this.db.db
      .delete(testimonials)
      .where(
        and(
          eq(testimonials.organizationId, organizationId),
          eq(testimonials.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('Review not found');
    return { success: true };
  }

  // --- Case Studies (Past Work) ---
  async getCaseStudies(organizationId: string) {
    return this.db.db
      .select()
      .from(caseStudies)
      .where(eq(caseStudies.organizationId, organizationId))
      .orderBy(caseStudies.createdAt);
  }

  async createCaseStudy(organizationId: string, dto: CreateCaseStudyDto) {
    let embedding: number[] | null = null;
    try {
      embedding = await this.aiCore.generateEmbedding(
        organizationId,
        `Title: ${dto.title}\nSummary: ${dto.summary}`,
      );
    } catch (err: any) {
      console.error(
        `[KnowledgeSourcesService] Case study embedding generation failed: ${err.message}`,
      );
    }

    const [result] = await this.db.db
      .insert(caseStudies)
      .values({
        organizationId,
        ...dto,
        embedding,
      })
      .returning();
    return result;
  }

  async updateCaseStudy(
    organizationId: string,
    id: string,
    dto: UpdateCaseStudyDto,
  ) {
    let embedding: number[] | null | undefined = undefined;
    if (dto.title !== undefined || dto.summary !== undefined) {
      try {
        const [current] = await this.db.db
          .select()
          .from(caseStudies)
          .where(
            and(
              eq(caseStudies.organizationId, organizationId),
              eq(caseStudies.id, id),
            ),
          );
        if (current) {
          const title = dto.title !== undefined ? dto.title : current.title;
          const summary =
            dto.summary !== undefined ? dto.summary : current.summary;
          embedding = await this.aiCore.generateEmbedding(
            organizationId,
            `Title: ${title}\nSummary: ${summary}`,
          );
        }
      } catch (err: any) {
        console.error(
          `[KnowledgeSourcesService] Case study embedding update failed: ${err.message}`,
        );
      }
    }

    const [result] = await this.db.db
      .update(caseStudies)
      .set({
        ...dto,
        ...(embedding !== undefined ? { embedding } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(caseStudies.organizationId, organizationId),
          eq(caseStudies.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('Project not found');
    return result;
  }

  async deleteCaseStudy(organizationId: string, id: string) {
    const [result] = await this.db.db
      .delete(caseStudies)
      .where(
        and(
          eq(caseStudies.organizationId, organizationId),
          eq(caseStudies.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('Project not found');
    return { success: true };
  }

  // --- Competitor Battlecards (FAQs & Pushbacks) ---
  async getBattlecards(organizationId: string) {
    return this.db.db
      .select()
      .from(competitorBattlecards)
      .where(eq(competitorBattlecards.organizationId, organizationId))
      .orderBy(competitorBattlecards.createdAt);
  }

  async createBattlecard(organizationId: string, dto: CreateBattlecardDto) {
    let embedding: number[] | null = null;
    try {
      const strengths = dto.strengths || [];
      const diffs = dto.differentiators || [];
      embedding = await this.aiCore.generateEmbedding(
        organizationId,
        `Competitor/Topic: ${dto.competitorName}\nQuestions/Concerns: ${strengths.join(', ')}\nAnswers/Solutions: ${diffs.join(', ')}`,
      );
    } catch (err: any) {
      console.error(
        `[KnowledgeSourcesService] Battlecard embedding generation failed: ${err.message}`,
      );
    }

    const [result] = await this.db.db
      .insert(competitorBattlecards)
      .values({
        organizationId,
        ...dto,
        embedding,
      })
      .returning();
    return result;
  }

  async updateBattlecard(
    organizationId: string,
    id: string,
    dto: UpdateBattlecardDto,
  ) {
    let embedding: number[] | null | undefined = undefined;
    if (
      dto.competitorName !== undefined ||
      dto.strengths !== undefined ||
      dto.differentiators !== undefined
    ) {
      try {
        const [current] = await this.db.db
          .select()
          .from(competitorBattlecards)
          .where(
            and(
              eq(competitorBattlecards.organizationId, organizationId),
              eq(competitorBattlecards.id, id),
            ),
          );
        if (current) {
          const compName =
            dto.competitorName !== undefined
              ? dto.competitorName
              : current.competitorName;
          const strengths =
            dto.strengths !== undefined ? dto.strengths : current.strengths;
          const diffs =
            dto.differentiators !== undefined
              ? dto.differentiators
              : current.differentiators;
          embedding = await this.aiCore.generateEmbedding(
            organizationId,
            `Competitor/Topic: ${compName}\nQuestions/Concerns: ${(strengths || []).join(', ')}\nAnswers/Solutions: ${(diffs || []).join(', ')}`,
          );
        }
      } catch (err: any) {
        console.error(
          `[KnowledgeSourcesService] Battlecard embedding update failed: ${err.message}`,
        );
      }
    }

    const [result] = await this.db.db
      .update(competitorBattlecards)
      .set({
        ...dto,
        ...(embedding !== undefined ? { embedding } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(competitorBattlecards.organizationId, organizationId),
          eq(competitorBattlecards.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('FAQ not found');
    return result;
  }

  async deleteBattlecard(organizationId: string, id: string) {
    const [result] = await this.db.db
      .delete(competitorBattlecards)
      .where(
        and(
          eq(competitorBattlecards.organizationId, organizationId),
          eq(competitorBattlecards.id, id),
        ),
      )
      .returning();
    if (!result) throw new NotFoundException('FAQ not found');
    return { success: true };
  }

  // --- Re-embed All ---
  async reembedAll(
    organizationId: string,
  ): Promise<{ updated: number; failed: number }> {
    let updated = 0;
    let failed = 0;

    // Helper: generate and update one record at a time to avoid rate limits
    const embed = async (text: string): Promise<number[] | null> => {
      try {
        return await this.aiCore.generateEmbedding(organizationId, text);
      } catch (err: any) {
        console.error(`[reembedAll] Embedding failed: ${err.message}`);
        failed++;
        return null;
      }
    };

    // -- Testimonials --
    const allTestimonials = await this.db.db
      .select()
      .from(testimonials)
      .where(eq(testimonials.organizationId, organizationId));

    for (const row of allTestimonials) {
      const embedding = await embed(
        `Title: ${row.title}\nContent: ${row.content}`,
      );
      if (embedding) {
        await this.db.db
          .update(testimonials)
          .set({ embedding, updatedAt: new Date() })
          .where(eq(testimonials.id, row.id));
        updated++;
      }
    }

    // -- Case Studies --
    const allCaseStudies = await this.db.db
      .select()
      .from(caseStudies)
      .where(eq(caseStudies.organizationId, organizationId));

    for (const row of allCaseStudies) {
      const embedding = await embed(
        `Title: ${row.title}\nSummary: ${row.summary}`,
      );
      if (embedding) {
        await this.db.db
          .update(caseStudies)
          .set({ embedding, updatedAt: new Date() })
          .where(eq(caseStudies.id, row.id));
        updated++;
      }
    }

    // -- Battlecards / FAQs --
    const allBattlecards = await this.db.db
      .select()
      .from(competitorBattlecards)
      .where(eq(competitorBattlecards.organizationId, organizationId));

    for (const row of allBattlecards) {
      const embedding = await embed(
        `Competitor/Topic: ${row.competitorName}\nQuestions/Concerns: ${(row.strengths || []).join(', ')}\nAnswers/Solutions: ${(row.differentiators || []).join(', ')}`,
      );
      if (embedding) {
        await this.db.db
          .update(competitorBattlecards)
          .set({ embedding, updatedAt: new Date() })
          .where(eq(competitorBattlecards.id, row.id));
        updated++;
      }
    }

    console.log(
      `[reembedAll] org=${organizationId} updated=${updated} failed=${failed}`,
    );
    return { updated, failed };
  }
}
