import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioSkills } from '../../../core/database/schema/video_studio.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { STUDIO_OPS, studioAiDryRun } from '../studio.types.js';
import { canEditStudioSettings, resolveSettings } from '../studio-settings.util.js';
import { libraryPlanOf, studioLibraryLimits } from '../studio-library.util.js';
import { VideoStudioService, type StudioActor } from '../video-studio.service.js';
import {
  SKILL_LIMITS,
  STARTER_SKILL_PREFIX,
  type StudioSkillDraft,
  type StudioSkillLearnedRule,
  type StudioSkillView,
} from './studio-skill.types.js';
import {
  DEFAULT_ZIP_LIMITS,
  SkillZipError,
  isZip,
  readSkillZip,
} from './studio-skill-zip.util.js';
import {
  cleanSkillDraft,
  skillDraftFromText,
  skillDraftFromZip,
  slugify,
} from './studio-skill-parse.util.js';
import { starterSkill, starterSkills } from './studio-skill-starters.js';

type SkillRow = typeof studioSkills.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    instructions: { type: 'string' },
    outputSteps: { type: 'array', items: { type: 'string' } },
    promptTemplates: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
        required: ['title', 'body'],
      },
    },
    brandRules: { type: 'array', items: { type: 'string' } },
    qaChecklist: { type: 'array', items: { type: 'string' } },
    varietyRules: { type: 'array', items: { type: 'string' } },
  },
  required: ['name', 'description', 'instructions', 'outputSteps', 'promptTemplates', 'brandRules', 'qaChecklist', 'varietyRules'],
};

export interface SkillParseResult {
  draft: StudioSkillDraft;
  notes: string[];
}

/**
 * Video skills per org (docs/video-studio/skills-references-review.md §1): starters, uploads
 * (zip / SKILL.md / text, parsed for review first), the form, an AI draft, and rules saved from
 * review comments. Images live in R2 under studio/<org>/skills/.
 */
@Injectable()
export class StudioSkillsService {
  private readonly logger = new Logger(StudioSkillsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async limits(orgId: string) {
    const settings = await this.studio.assertEnabled(orgId);
    const resolved = resolveSettings(settings.videoStudio);
    return studioLibraryLimits(libraryPlanOf(settings), resolved.library);
  }

  async list(orgId: string): Promise<{ skills: StudioSkillView[]; limits: Awaited<ReturnType<StudioSkillsService['limits']>> }> {
    const limits = await this.limits(orgId);
    const rows = await this.db
      .select()
      .from(studioSkills)
      .where(and(eq(studioSkills.organizationId, orgId), isNull(studioSkills.deletedAt)))
      .orderBy(desc(studioSkills.updatedAt));
    return { skills: [...rows.map((r) => this.view(r)), ...starterSkills()], limits };
  }

  async get(orgId: string, id: string): Promise<StudioSkillView> {
    await this.studio.assertEnabled(orgId);
    const starter = starterSkill(id);
    if (starter) return starter;
    return this.view(await this.row(orgId, id));
  }

  /** Skills by id (org's own and starters), unknown ids dropped. For the guidance. */
  async many(orgId: string, ids: string[]): Promise<StudioSkillView[]> {
    const own = ids.filter((id) => UUID.test(id));
    const rows = own.length
      ? await this.db
          .select()
          .from(studioSkills)
          .where(
            and(
              eq(studioSkills.organizationId, orgId),
              inArray(studioSkills.id, own),
              isNull(studioSkills.deletedAt),
            ),
          )
      : [];
    const byId = new Map<string, StudioSkillView>(rows.map((r) => [r.id, this.view(r)]));
    for (const id of ids) {
      const s = starterSkill(id);
      if (s) byId.set(id, s);
    }
    return ids.map((id) => byId.get(id)).filter((s): s is StudioSkillView => !!s);
  }

  // ---------------------------------------------------------------- parse (nothing saved)

  /** Reads an uploaded zip / SKILL.md / text file into a draft for the person to review. */
  async parseUpload(
    orgId: string,
    body: unknown,
    fileName?: string | null,
  ): Promise<SkillParseResult> {
    const limits = await this.limits(orgId);
    const buf = Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
        ? Buffer.from(body, 'utf8')
        : null;
    if (!buf?.length) throw new BadRequestException('Send the skill file (zip, SKILL.md or a text file).');
    const maxBytes = limits.maxSkillZipMb * 1024 * 1024;
    if (buf.length > maxBytes)
      throw new BadRequestException(`The file is larger than ${limits.maxSkillZipMb} MB.`);
    if (!isZip(buf)) {
      if (buf.length > SKILL_LIMITS.textFileBytes)
        throw new BadRequestException('A text skill file can be at most 200 KB. Zip bigger skills.');
      if (buf.includes(0)) throw new BadRequestException('This is not a zip or a text file.');
      return { draft: skillDraftFromText(buf.toString('utf8'), fileName || 'SKILL.md'), notes: [] };
    }
    let zip;
    try {
      zip = readSkillZip(buf, { ...DEFAULT_ZIP_LIMITS, maxZipBytes: maxBytes });
    } catch (err) {
      if (err instanceof SkillZipError) throw new BadRequestException(err.message);
      throw err;
    }
    const token = randomUUID();
    const keys: Record<string, string> = {};
    const notes: string[] = [];
    for (const img of zip.images.slice(0, SKILL_LIMITS.assets)) {
      let data = img.data;
      let mime: string = img.mime;
      let name = img.path.split('/').pop()!.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100);
      if (img.mime === 'image/svg+xml') {
        // An SVG is never stored: it becomes a PNG (no scripts, no outside links survive).
        try {
          const sharp = (await import('sharp')).default;
          data = await sharp(img.data, { limitInputPixels: 4096 * 4096 })
            .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: false })
            .png()
            .toBuffer();
          mime = 'image/png';
          name = name.replace(/\.svg$/i, '.png');
        } catch {
          notes.push(`Skipped ${img.path}: the SVG could not be turned into a picture.`);
          continue;
        }
      }
      const key = `studio/${orgId}/skills/pending/${token}/${name}`;
      await this.storage.uploadBuffer(key, data, mime);
      keys[img.path] = key;
    }
    const parsed = skillDraftFromZip(zip, keys);
    return { draft: parsed.draft, notes: [...notes, ...parsed.notes] };
  }

  /** "Make a skill from a description": one AI call, nothing saved. */
  async draftWithAi(orgId: string, description: string): Promise<SkillParseResult> {
    await this.studio.assertEnabled(orgId);
    const want = String(description ?? '').trim().slice(0, 3000);
    if (want.length < 10) throw new BadRequestException('Describe the kind of video in a sentence or two.');
    if (studioAiDryRun()) {
      return {
        draft: cleanSkillDraft({
          name: want.split(/[.\n]/)[0].slice(0, 80) || 'New skill',
          description: want,
          source: 'ai',
          instructions: `Make this kind of video: ${want}`,
          outputSteps: ['Hook', 'Script with timings', 'Scene plan', 'Caption and hashtags', 'QA checklist'],
          brandRules: ['Use only the real logo and product photos; never let the AI generate a logo, text or numbers.'],
          qaChecklist: ['The hook is in the first 3 seconds.', 'The call to action is clear.'],
          varietyRules: ['Use a different look, caption style and music from the last video.'],
        }),
        notes: ['Dry run: a template draft, no AI call.'],
      };
    }
    const out = await this.ai.generateStructured<Record<string, unknown>>(
      orgId,
      STUDIO_OPS.skillDraft,
      `Write a reusable "video skill" for this kind of short business social video:\n\n${want}\n\nThe skill is used by an AI video planner. Give: a short name, a one-line description, instructions (markdown, under 300 words), the output steps in order, 2-4 prompt templates for AI video scenes with [BRACKET] slots for what changes each time, brand rules, a QA checklist and variety rules.`,
      DRAFT_SCHEMA,
      'You write clear, practical video production playbooks in plain English for small business owners. Never invent facts, prices or brand names. Brand rules always include: use only the real logo, product photos and screenshots; never let AI generate a logo, text, numbers or dashboards.',
    );
    return { draft: cleanSkillDraft({ ...out, source: 'ai' }), notes: [] };
  }

  // ---------------------------------------------------------------- save

  async create(orgId: string, actor: StudioActor, raw: unknown): Promise<StudioSkillView> {
    const limits = await this.limits(orgId);
    const draft = this.checkedDraft(orgId, raw);
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(studioSkills)
      .where(and(eq(studioSkills.organizationId, orgId), isNull(studioSkills.deletedAt)));
    if (n >= limits.maxSkills)
      throw new BadRequestException(
        `Your organization can keep ${limits.maxSkills} skills. Delete one first.`,
      );
    const [row] = await this.db
      .insert(studioSkills)
      .values({
        organizationId: orgId,
        createdBy: actor.userId,
        ...this.columns(draft),
        slug: await this.freeSlug(orgId, draft.slug),
      })
      .returning();
    return this.view(row);
  }

  async update(orgId: string, actor: StudioActor, id: string, raw: unknown): Promise<StudioSkillView> {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    this.assertCanEdit(row, actor);
    const draft = this.checkedDraft(orgId, { ...this.view(row), ...(raw as object) });
    const [saved] = await this.db
      .update(studioSkills)
      .set({
        ...this.columns(draft),
        slug: draft.slug === row.slug ? row.slug : await this.freeSlug(orgId, draft.slug, id),
        source: row.source,
        updatedAt: new Date(),
      })
      .where(eq(studioSkills.id, row.id))
      .returning();
    return this.view(saved);
  }

  async remove(orgId: string, actor: StudioActor, id: string): Promise<{ deleted: true }> {
    await this.studio.assertEnabled(orgId);
    const row = await this.row(orgId, id);
    this.assertCanEdit(row, actor);
    await this.db
      .update(studioSkills)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(studioSkills.id, row.id));
    return { deleted: true };
  }

  /** An editable copy of a starter skill. */
  async copyStarter(orgId: string, actor: StudioActor, starterId: string): Promise<StudioSkillView> {
    const starter = starterSkill(starterId);
    if (!starter) throw new NotFoundException('Starter skill not found');
    return this.create(orgId, actor, { ...starter, source: 'starter' });
  }

  /** "Turn this comment into a rule": a rule the next videos with this skill follow. */
  async addRule(
    orgId: string,
    actor: StudioActor,
    id: string,
    text: string,
    commentId?: string | null,
  ): Promise<StudioSkillView> {
    await this.studio.assertEnabled(orgId);
    if (id.startsWith(STARTER_SKILL_PREFIX))
      throw new BadRequestException('Copy the starter skill to your skills first, then add rules to the copy.');
    const rule = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, SKILL_LIMITS.listItemChars);
    if (rule.length < 3) throw new BadRequestException('Write the rule.');
    const row = await this.row(orgId, id);
    const learned = ((row.learnedRules ?? []) as StudioSkillLearnedRule[]).filter(
      (r) => r.text.toLowerCase() !== rule.toLowerCase(),
    );
    learned.push({
      text: rule,
      commentId: commentId && UUID.test(commentId) ? commentId : null,
      at: new Date().toISOString(),
    });
    const [saved] = await this.db
      .update(studioSkills)
      .set({ learnedRules: learned.slice(-SKILL_LIMITS.listItems), updatedAt: new Date() })
      .where(eq(studioSkills.id, row.id))
      .returning();
    return this.view(saved);
  }

  async assetUrl(orgId: string, id: string, assetId: string): Promise<{ url: string }> {
    const skill = await this.get(orgId, id);
    const asset = skill.assets.find((a) => a.id === assetId);
    if (!asset) throw new NotFoundException('Image not found');
    return { url: await this.studio.orgFileLink(orgId, asset.key) };
  }

  // ---------------------------------------------------------------- helpers

  private checkedDraft(orgId: string, raw: unknown): StudioSkillDraft {
    const draft = cleanSkillDraft(raw);
    const prefix = `studio/${orgId}/skills/`;
    for (const a of draft.assets) {
      if (!a.key.startsWith(prefix) || a.key.includes('..'))
        throw new BadRequestException('A skill image is not one of this organization\'s skill files.');
    }
    return draft;
  }

  private columns(d: StudioSkillDraft) {
    return {
      name: d.name,
      slug: d.slug,
      description: d.description,
      source: d.source,
      instructions: d.instructions,
      outputSteps: d.outputSteps,
      promptTemplates: d.promptTemplates,
      brandRules: d.brandRules,
      qaChecklist: d.qaChecklist,
      varietyRules: d.varietyRules,
      docs: d.docs,
      assets: d.assets,
      autoEdit: d.autoEdit,
    };
  }

  private async freeSlug(orgId: string, wanted: string, exceptId?: string): Promise<string> {
    const base = slugify(wanted);
    const rows = await this.db
      .select({ id: studioSkills.id, slug: studioSkills.slug })
      .from(studioSkills)
      .where(and(eq(studioSkills.organizationId, orgId), isNull(studioSkills.deletedAt)));
    const taken = new Set(rows.filter((r) => r.id !== exceptId).map((r) => r.slug));
    if (!taken.has(base)) return base;
    for (let i = 2; i < 500; i++) {
      const s = `${base.slice(0, 74)}-${i}`;
      if (!taken.has(s)) return s;
    }
    return `${base.slice(0, 60)}-${randomUUID().slice(0, 8)}`;
  }

  private assertCanEdit(row: SkillRow, actor: StudioActor) {
    if (row.createdBy && row.createdBy === actor.userId) return;
    if (canEditStudioSettings(actor.role)) return;
    throw new ForbiddenException('Only the person who added this skill, an owner or an admin can change it.');
  }

  private async row(orgId: string, id: string): Promise<SkillRow> {
    if (!UUID.test(String(id))) throw new NotFoundException('Skill not found');
    const [row] = await this.db
      .select()
      .from(studioSkills)
      .where(and(eq(studioSkills.id, id), eq(studioSkills.organizationId, orgId), isNull(studioSkills.deletedAt)))
      .limit(1);
    if (!row) throw new NotFoundException('Skill not found');
    return row;
  }

  view(row: SkillRow): StudioSkillView {
    const d = cleanSkillDraft(row);
    return {
      ...d,
      slug: row.slug,
      source: d.source,
      id: row.id,
      starter: false,
      learnedRules: ((row.learnedRules ?? []) as StudioSkillLearnedRule[]).filter((r) => r && typeof r.text === 'string'),
      createdBy: row.createdBy ?? null,
      createdAt: row.createdAt?.toISOString?.() ?? null,
      updatedAt: row.updatedAt?.toISOString?.() ?? null,
    };
  }
}
