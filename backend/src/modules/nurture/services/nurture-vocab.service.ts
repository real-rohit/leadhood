import { Injectable, Logger, BadRequestException, Inject, forwardRef } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  nurtureSegments,
  nurtureIntents,
  nurtureEngagementStatuses,
} from '../../../core/database/schema/nurture.js';
import { eq, and, asc } from 'drizzle-orm';
import { NurturePlaybookService } from './nurture-playbook.service.js';
import { seedStarterNurtureVocab } from '../starter-templates/seed-starter-nurture.util.js';

@Injectable()
export class NurtureVocabService {
  private readonly logger = new Logger(NurtureVocabService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => NurturePlaybookService))
    private readonly playbookService: NurturePlaybookService,
  ) {}

  // ================= Segments CRUD =================
  async findAllSegments(organizationId: string) {
    return this.db.db
      .select()
      .from(nurtureSegments)
      .where(eq(nurtureSegments.organizationId, organizationId))
      .orderBy(asc(nurtureSegments.sortOrder));
  }

  async createSegment(organizationId: string, data: { slug: string; label: string; description?: string; sortOrder?: number; isActive?: boolean }) {
    const [inserted] = await this.db.db
      .insert(nurtureSegments)
      .values({
        organizationId,
        slug: data.slug.toLowerCase().trim(),
        label: data.label,
        description: data.description,
        sortOrder: data.sortOrder ?? 0,
        isActive: data.isActive ?? true,
      })
      .returning();

    try {
      await this.playbookService.ensurePlaybookForSegment(organizationId, {
        id: inserted.id,
        slug: inserted.slug,
        label: inserted.label,
      });
    } catch (err: any) {
      this.logger.warn(
        `Auto-playbook for new segment ${inserted.slug} failed: ${err?.message}`,
      );
    }

    return inserted;
  }

  async updateSegment(organizationId: string, id: string, data: { label?: string; description?: string; sortOrder?: number; isActive?: boolean }) {
    const [updated] = await this.db.db
      .update(nurtureSegments)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(and(eq(nurtureSegments.id, id), eq(nurtureSegments.organizationId, organizationId)))
      .returning();
    return updated;
  }

  async deleteSegment(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(nurtureSegments)
      .where(and(eq(nurtureSegments.id, id), eq(nurtureSegments.organizationId, organizationId)))
      .returning();
    return deleted;
  }

  // ================= Intents CRUD =================
  async findAllIntents(organizationId: string) {
    return this.db.db
      .select()
      .from(nurtureIntents)
      .where(eq(nurtureIntents.organizationId, organizationId))
      .orderBy(asc(nurtureIntents.sortOrder));
  }

  async createIntent(organizationId: string, data: { slug: string; label: string; description?: string; sortOrder?: number; isActive?: boolean }) {
    const [inserted] = await this.db.db
      .insert(nurtureIntents)
      .values({
        organizationId,
        slug: data.slug.toLowerCase().trim(),
        label: data.label,
        description: data.description,
        sortOrder: data.sortOrder ?? 0,
        isActive: data.isActive ?? true,
      })
      .returning();
    return inserted;
  }

  async updateIntent(organizationId: string, id: string, data: { label?: string; description?: string; sortOrder?: number; isActive?: boolean }) {
    const [updated] = await this.db.db
      .update(nurtureIntents)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(and(eq(nurtureIntents.id, id), eq(nurtureIntents.organizationId, organizationId)))
      .returning();
    return updated;
  }

  async deleteIntent(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(nurtureIntents)
      .where(and(eq(nurtureIntents.id, id), eq(nurtureIntents.organizationId, organizationId)))
      .returning();
    return deleted;
  }

  // ================= Engagement Statuses CRUD =================
  async findAllEngagementStatuses(organizationId: string) {
    return this.db.db
      .select()
      .from(nurtureEngagementStatuses)
      .where(eq(nurtureEngagementStatuses.organizationId, organizationId))
      .orderBy(asc(nurtureEngagementStatuses.sortOrder));
  }

  async createEngagementStatus(organizationId: string, data: { slug: string; label: string; description?: string; isTerminal?: boolean; sortOrder?: number; isActive?: boolean }) {
    const [inserted] = await this.db.db
      .insert(nurtureEngagementStatuses)
      .values({
        organizationId,
        slug: data.slug.toLowerCase().trim(),
        label: data.label,
        description: data.description,
        isTerminal: data.isTerminal ?? false,
        sortOrder: data.sortOrder ?? 0,
        isActive: data.isActive ?? true,
      })
      .returning();
    return inserted;
  }

  async updateEngagementStatus(organizationId: string, id: string, data: { label?: string; description?: string; isTerminal?: boolean; sortOrder?: number; isActive?: boolean }) {
    const [updated] = await this.db.db
      .update(nurtureEngagementStatuses)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(and(eq(nurtureEngagementStatuses.id, id), eq(nurtureEngagementStatuses.organizationId, organizationId)))
      .returning();
    return updated;
  }

  async deleteEngagementStatus(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(nurtureEngagementStatuses)
      .where(and(eq(nurtureEngagementStatuses.id, id), eq(nurtureEngagementStatuses.organizationId, organizationId)))
      .returning();
    return deleted;
  }

  // ================= Starter Templates Import =================
  async importStarterTemplate(organizationId: string, templateId: string) {
    if (templateId !== 'generic_retail' && templateId !== 'generic_b2b') {
      throw new BadRequestException(`Invalid template ID: ${templateId}`);
    }

    await this.db.db.transaction(async (tx) => {
      await seedStarterNurtureVocab(tx, organizationId, {
        templateId,
        replace: true,
      });
    });

    try {
      await this.playbookService.ensurePlaybooksForAllSegments(organizationId);
    } catch (err: any) {
      this.logger.warn(
        `Auto-playbooks after starter import failed: ${err?.message}`,
      );
    }

    return { success: true };
  }
}
