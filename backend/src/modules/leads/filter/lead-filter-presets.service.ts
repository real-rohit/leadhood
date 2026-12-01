import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { savedLeadFilters } from '../../../core/database/schema/leads.js';
import { eq, and, or, desc } from 'drizzle-orm';
import { CanonicalFilterSpec } from './lead-filter.types.js';
import { CreateFilterPresetDto } from '../dto/filter-preset.dto.js';

@Injectable()
export class LeadFilterPresetsService {
  constructor(private readonly dbService: DatabaseService) {}

  async list(organizationId: string, userId: string, role: string) {
    const isManager = ['owner', 'admin', 'manager'].includes(role);

    const conditions = [eq(savedLeadFilters.organizationId, organizationId)];
    if (!isManager) {
      conditions.push(
        or(
          eq(savedLeadFilters.createdById, userId),
          eq(savedLeadFilters.isShared, true),
        )!,
      );
    }

    return this.dbService.db
      .select({
        id: savedLeadFilters.id,
        name: savedLeadFilters.name,
        filterSpec: savedLeadFilters.filterSpec,
        isShared: savedLeadFilters.isShared,
        createdById: savedLeadFilters.createdById,
        createdAt: savedLeadFilters.createdAt,
        updatedAt: savedLeadFilters.updatedAt,
      })
      .from(savedLeadFilters)
      .where(and(...conditions))
      .orderBy(desc(savedLeadFilters.updatedAt));
  }

  async create(
    organizationId: string,
    userId: string,
    role: string,
    dto: CreateFilterPresetDto,
  ) {
    const isShared =
      dto.isShared === true && ['owner', 'admin', 'manager'].includes(role);

    const [preset] = await this.dbService.db
      .insert(savedLeadFilters)
      .values({
        organizationId,
        createdById: userId,
        name: dto.name.trim(),
        filterSpec: dto.filterSpec,
        isShared,
      })
      .returning();

    return preset;
  }

  async remove(
    organizationId: string,
    userId: string,
    role: string,
    presetId: string,
  ) {
    const [preset] = await this.dbService.db
      .select()
      .from(savedLeadFilters)
      .where(
        and(
          eq(savedLeadFilters.id, presetId),
          eq(savedLeadFilters.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!preset) throw new NotFoundException('Filter preset not found');

    const isManager = ['owner', 'admin', 'manager'].includes(role);
    if (!isManager && preset.createdById !== userId) {
      throw new ForbiddenException('You can only delete your own presets');
    }

    await this.dbService.db
      .delete(savedLeadFilters)
      .where(eq(savedLeadFilters.id, presetId));

    return { success: true };
  }

  getFilterSpecFromPreset(preset: {
    filterSpec: unknown;
  }): CanonicalFilterSpec {
    const spec = preset.filterSpec as CanonicalFilterSpec;
    return {
      filters: spec.filters || [],
      logic: spec.logic === 'OR' ? 'OR' : 'AND',
      explanation: spec.explanation,
    };
  }
}
