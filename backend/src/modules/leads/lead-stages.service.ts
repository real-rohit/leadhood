import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { LeadFieldsService } from './lead-fields/lead-fields.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadStages, leads } from '../../core/database/schema/leads.js';
import { eq, and, asc, isNull } from 'drizzle-orm';

import {
  CreateLeadStageDto,
  UpdateLeadStageDto,
} from './dto/lead-stages.dto.js';
import {
  slugifyStageName,
  inferStageKindFromName,
} from './utils/stage-slug.util.js';

@Injectable()
export class LeadStagesService {
  constructor(
    private readonly dbService: DatabaseService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  /** Exit criteria may only name Lead Fields (or their old names) and system signals. */
  private async assertCriteriaKeys(orgId: string, criteria: unknown): Promise<void> {
    if (!this.leadFields || !Array.isArray(criteria)) return;
    await this.leadFields.assertKnownKeys(
      orgId,
      criteria.map((c: any) => String(c?.key || '')).filter(Boolean),
    );
  }

  private get db() {
    return this.dbService.db;
  }

  async findAll(orgId: string) {
    return this.db
      .select()
      .from(leadStages)
      .where(eq(leadStages.organizationId, orgId))
      .orderBy(asc(leadStages.order));
  }

  async stageExists(orgId: string, id: string): Promise<boolean> {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(id)) {
      return false;
    }

    const result = await this.db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(and(eq(leadStages.organizationId, orgId), eq(leadStages.id, id)))
      .limit(1);
    return result.length > 0;
  }

  async create(orgId: string, dto: CreateLeadStageDto) {
    let nextOrder = dto.order;
    if (nextOrder === undefined) {
      const existing = await this.findAll(orgId);
      nextOrder =
        existing.length > 0 ? existing[existing.length - 1].order + 10 : 0;
    }

    await this.assertCriteriaKeys(orgId, dto.exitCriteria);
    const slug = (dto.slug?.trim() || slugifyStageName(dto.name)).slice(0, 255);
    const kind = dto.kind || inferStageKindFromName(dto.name);

    const [newStage] = await this.db
      .insert(leadStages)
      .values({
        organizationId: orgId,
        name: dto.name,
        slug,
        color: dto.color || '#3B82F6',
        order: nextOrder,
        kind,
        ...(dto.exitCriteria !== undefined ? { exitCriteria: dto.exitCriteria } : {}),
        ...(dto.handoffToHuman !== undefined ? { handoffToHuman: dto.handoffToHuman } : {}),
        ...(dto.countsAsQualified !== undefined
          ? { countsAsQualified: dto.countsAsQualified }
          : {}),
        ...(dto.aiInstructions?.trim() ? { aiInstructions: dto.aiInstructions.trim() } : {}),
        ...(dto.autoAdvanceToStageId
          ? { autoAdvanceToStageId: await this.assertAutoAdvanceTarget(orgId, null, dto.autoAdvanceToStageId) }
          : {}),
      })
      .returning();

    return newStage;
  }

  async update(orgId: string, id: string, dto: UpdateLeadStageDto) {
    await this.assertCriteriaKeys(orgId, dto.exitCriteria);
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.color !== undefined) patch.color = dto.color;
    if (dto.order !== undefined) patch.order = dto.order;
    if (dto.kind !== undefined) patch.kind = dto.kind;
    if (dto.exitCriteria !== undefined) patch.exitCriteria = dto.exitCriteria;
    if (dto.handoffToHuman !== undefined) patch.handoffToHuman = dto.handoffToHuman;
    if (dto.countsAsQualified !== undefined)
      patch.countsAsQualified = dto.countsAsQualified;
    if (dto.aiInstructions !== undefined) patch.aiInstructions = dto.aiInstructions?.trim() || null;
    if (dto.autoAdvanceToStageId !== undefined) {
      patch.autoAdvanceToStageId = dto.autoAdvanceToStageId
        ? await this.assertAutoAdvanceTarget(orgId, id, dto.autoAdvanceToStageId)
        : null;
    }
    if (dto.slug !== undefined) {
      patch.slug = dto.slug.trim()
        ? slugifyStageName(dto.slug)
        : slugifyStageName(dto.name || '');
    }

    const [updatedStage] = await this.db
      .update(leadStages)
      .set(patch)
      .where(and(eq(leadStages.id, id), eq(leadStages.organizationId, orgId)))
      .returning();

    if (!updatedStage) {
      throw new NotFoundException('Lead stage not found');
    }

    return updatedStage;
  }

  /** §10bb: the auto-advance target must be another stage of the same org. */
  private async assertAutoAdvanceTarget(orgId: string, stageId: string | null, targetId: string) {
    if (stageId && targetId === stageId) {
      throw new BadRequestException('A stage cannot auto-advance to itself');
    }
    if (!(await this.stageExists(orgId, targetId))) {
      throw new BadRequestException('Auto-advance target stage not found');
    }
    return targetId;
  }

  async reorder(orgId: string, stages: { id: string; order: number }[]) {
    await this.db.transaction(async (tx) => {
      for (const stage of stages) {
        await tx
          .update(leadStages)
          .set({ order: stage.order, updatedAt: new Date() })
          .where(
            and(
              eq(leadStages.id, stage.id),
              eq(leadStages.organizationId, orgId),
            ),
          );
      }
    });

    return this.findAll(orgId);
  }

  async remove(orgId: string, id: string) {
    const activeLeads = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.stageId, id), isNull(leads.deletedAt)))
      .limit(1);

    if (activeLeads.length > 0) {
      throw new BadRequestException(
        'Cannot delete stage because it contains active leads. Please move them first.',
      );
    }

    const [deletedStage] = await this.db
      .delete(leadStages)
      .where(and(eq(leadStages.id, id), eq(leadStages.organizationId, orgId)))
      .returning();

    if (!deletedStage) {
      throw new NotFoundException('Lead stage not found');
    }

    return { success: true, deletedId: id };
  }
}
