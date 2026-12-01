import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  studioReferences,
  studioSkillVariety,
  studioSkills,
} from '../../core/database/schema/video_studio.js';
import { cleanSkillDraft } from './skills/studio-skill-parse.util.js';
import { EXPLAINER_SKILL_ID, starterSkill } from './skills/studio-skill-starters.js';
import type { StudioSkillLearnedRule, StudioSkillView } from './skills/studio-skill.types.js';
import type { StyleProfile } from './references/studio-style-profile.util.js';
import {
  buildGuidance,
  type StudioGuidance,
  type StudioVarietyPicks,
} from './studio-guidance.util.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PROJECT_SKILLS = 3;
export const MAX_PROJECT_REFERENCES = 3;

export interface StudioBriefPicks {
  skillIds?: string[] | null;
  referenceIds?: string[] | null;
  /** What the person asked for this video in their own words (the app's "Anything to add?"). */
  instructions?: string | null;
}

/**
 * The project's picked skills, or the explainer recipe when none is picked: every
 * organisation's videos follow it by default (owner, 2026-11-20), with that organisation's brand.
 */
export function skillIdsOrDefault(ids: readonly unknown[] | null | undefined): string[] {
  const picked = (ids ?? []).map(String).filter((x) => x.trim() !== '');
  return picked.length ? picked : [EXPLAINER_SKILL_ID];
}

/**
 * Loads a project's picked skills, reference style profiles and the skills' variety memory, and
 * turns them into the guidance every AI step gets. Only reads; depends on the database alone, so
 * any studio service can use it without a module cycle.
 */
@Injectable()
export class StudioGuidanceService {
  private readonly logger = new Logger(StudioGuidanceService.name);

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async skills(orgId: string, ids: string[]): Promise<StudioSkillView[]> {
    const want = [...new Set(ids)].slice(0, MAX_PROJECT_SKILLS);
    const own = want.filter((id) => UUID.test(id));
    const rows = own.length
      ? await this.db
          .select()
          .from(studioSkills)
          .where(and(eq(studioSkills.organizationId, orgId), inArray(studioSkills.id, own), isNull(studioSkills.deletedAt)))
      : [];
    const byId = new Map<string, StudioSkillView>();
    for (const r of rows) {
      byId.set(r.id, {
        ...cleanSkillDraft(r),
        slug: r.slug,
        id: r.id,
        starter: false,
        learnedRules: ((r.learnedRules ?? []) as StudioSkillLearnedRule[]).filter((x) => x && typeof x.text === 'string'),
        createdBy: r.createdBy ?? null,
        createdAt: null,
        updatedAt: null,
      });
    }
    for (const id of want) {
      const s = starterSkill(id);
      if (s) byId.set(id, s);
    }
    return want.map((id) => byId.get(id)).filter((x): x is StudioSkillView => !!x);
  }

  async references(orgId: string, ids: string[]) {
    const own = [...new Set(ids)].filter((id) => UUID.test(id)).slice(0, MAX_PROJECT_REFERENCES);
    if (!own.length) return [];
    const rows = await this.db
      .select({ id: studioReferences.id, title: studioReferences.title, status: studioReferences.status, profile: studioReferences.profile })
      .from(studioReferences)
      .where(and(eq(studioReferences.organizationId, orgId), inArray(studioReferences.id, own), isNull(studioReferences.deletedAt)));
    return rows
      .filter((r) => r.status === 'ready' && r.profile)
      .map((r) => ({ id: r.id, title: r.title, profile: r.profile as StyleProfile }));
  }

  async variety(orgId: string, skillIds: string[]): Promise<Record<string, StudioVarietyPicks[]>> {
    if (!skillIds.length) return {};
    const rows = await this.db
      .select({ skillKey: studioSkillVariety.skillKey, picks: studioSkillVariety.picks })
      .from(studioSkillVariety)
      .where(and(eq(studioSkillVariety.organizationId, orgId), inArray(studioSkillVariety.skillKey, skillIds)))
      .orderBy(desc(studioSkillVariety.createdAt))
      .limit(60);
    const out: Record<string, StudioVarietyPicks[]> = {};
    for (const r of rows) (out[r.skillKey] ??= []).length < 5 && out[r.skillKey].push(r.picks as StudioVarietyPicks);
    return out;
  }

  /** The guidance for a project's picks. Never throws: a broken pick just gives less guidance. */
  async forPicks(orgId: string, picks: StudioBriefPicks | null | undefined): Promise<StudioGuidance & { skills: StudioSkillView[] }> {
    try {
      const skills = await this.skills(orgId, skillIdsOrDefault(picks?.skillIds));
      const references = await this.references(orgId, (picks?.referenceIds ?? []).map(String));
      const variety = await this.variety(orgId, skills.map((s) => s.id));
      return { ...buildGuidance({ skills, references, variety, instructions: picks?.instructions ?? null }), skills };
    } catch (err) {
      this.logger.warn(`Studio guidance not loaded for org ${orgId}: ${(err as Error).message}`);
      return { ...buildGuidance({ skills: [], references: [] }), skills: [] };
    }
  }

  async recordVariety(
    orgId: string,
    skillIds: string[],
    projectId: string,
    versionId: string | null,
    picks: StudioVarietyPicks,
  ): Promise<void> {
    if (!skillIds.length) return;
    await this.db.insert(studioSkillVariety).values(
      skillIds.slice(0, MAX_PROJECT_SKILLS).map((skillKey) => ({
        organizationId: orgId,
        skillKey: skillKey.slice(0, 100),
        projectId,
        versionId,
        picks,
      })),
    );
  }
}
