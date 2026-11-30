import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { studioProjects } from '../../core/database/schema/video_studio.js';
import { canEditStudioSettings } from './studio-settings.util.js';
import {
  applyPronunciation,
  cleanDictionary,
  fixCaptionWords,
  mergeDictionaries,
  replaceCaptionWord,
  type CaptionWordLike,
  type StudioDictionaryEntry,
} from './studio-hinglish.util.js';
import type { StudioActor } from './video-studio.service.js';
import type { TimelineV1 } from './studio.types.js';

/** organizations.settings key of an org's brand / pronunciation words. */
export const ORG_DICTIONARY_KEY = 'videoStudioDictionary';
/** platform_settings key of the Super Admin list (used by every org). */
export const PLATFORM_DICTIONARY_KEY = 'videoStudioDictionary';
const CACHE_MS = 60_000;

/**
 * FR-32 brand / pronunciation dictionary: the org's words (Studio settings, owner / admin) and a
 * Super Admin list for every org. Applied to the AI voice's text (how a word is said) and to
 * caption words (how it is written), plus the Hinglish script rule. "Fix a word" changes one
 * project's captions (the next render shows it) and, for an owner / admin, remembers the fix.
 */
@Injectable()
export class StudioDictionaryService {
  private readonly logger = new Logger(StudioDictionaryService.name);
  private platformCache: { at: number; value: StudioDictionaryEntry[] } | null =
    null;

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async orgEntries(orgId: string): Promise<StudioDictionaryEntry[]> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    return cleanDictionary(settings[ORG_DICTIONARY_KEY]);
  }

  async platformEntries(): Promise<StudioDictionaryEntry[]> {
    if (this.platformCache && Date.now() - this.platformCache.at < CACHE_MS)
      return this.platformCache.value;
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, PLATFORM_DICTIONARY_KEY))
      .limit(1);
    const value = cleanDictionary(row?.value);
    this.platformCache = { at: Date.now(), value };
    return value;
  }

  /** The words in force for an org (its own first). A read failure gives no words, never an error. */
  async effective(orgId: string): Promise<StudioDictionaryEntry[]> {
    try {
      return mergeDictionaries(
        await this.orgEntries(orgId),
        await this.platformEntries(),
      );
    } catch (err) {
      this.logger.warn(
        `Studio dictionary not read for org ${orgId}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  /** GET /video-studio/dictionary */
  async view(orgId: string, actor: StudioActor) {
    return {
      entries: await this.orgEntries(orgId),
      platformEntries: await this.platformEntries(),
      canEdit: canEditStudioSettings(actor?.role),
    };
  }

  /** PUT /video-studio/dictionary: the org's whole list (owner / admin). */
  async saveOrg(orgId: string, actor: StudioActor, entries: unknown) {
    if (!canEditStudioSettings(actor?.role)) {
      throw new ForbiddenException(
        'Only an owner or an admin can change the brand words.',
      );
    }
    const clean = cleanDictionary(entries);
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), ${`{${ORG_DICTIONARY_KEY}}`}::text[], ${JSON.stringify({ entries: clean })}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
    return this.view(orgId, actor);
  }

  /** Super Admin: the list for every org. */
  async savePlatform(userId: string | null, entries: unknown) {
    const clean = cleanDictionary(entries);
    const now = new Date();
    await this.db
      .insert(platformSettings)
      .values({
        key: PLATFORM_DICTIONARY_KEY,
        value: { entries: clean },
        updatedBy: userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: { entries: clean }, updatedBy: userId, updatedAt: now },
      });
    this.platformCache = null;
    return { entries: clean };
  }

  /** Text for the AI voice with the org's pronunciations. */
  async spokenText(orgId: string, text: string): Promise<string> {
    const entries = await this.effective(orgId);
    return entries.length ? applyPronunciation(text, entries) : text;
  }

  /** Caption words with the dictionary and the Hinglish script rule. */
  async fixWords<T extends CaptionWordLike>(
    orgId: string,
    words: T[],
    language: unknown,
  ): Promise<T[]> {
    return fixCaptionWords(words, language, await this.effective(orgId));
  }

  /**
   * "Fix a word" (shabd sudharo): every caption word reading `from` becomes `to` in this
   * project's timeline (the next render shows it). An owner / admin's fix is also remembered in
   * the org's words (heard → written), so later captions get it right by themselves.
   */
  async fixCaptionWord(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    input: { from?: unknown; to?: unknown; remember?: unknown },
  ): Promise<{ changed: number; remembered: boolean; timeline: TimelineV1 }> {
    const from =
      typeof input.from === 'string' ? input.from.trim().slice(0, 120) : '';
    const to =
      typeof input.to === 'string'
        ? input.to.replace(/\s+/g, ' ').trim().slice(0, 60)
        : '';
    if (!from || !to)
      throw new BadRequestException(
        'Write the word as it shows and how it should be written.',
      );
    const [project] = await this.db
      .select()
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.id, projectId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw new NotFoundException('Project not found');
    if (project.status === 'rendering' || project.status === 'processing') {
      throw new ConflictException(
        'Wait until this video is ready, then fix the word.',
      );
    }
    const timeline = project.timeline as TimelineV1 | null;
    const words = timeline?.captions?.words ?? [];
    if (!timeline || !words.length) {
      throw new BadRequestException(
        'This video has no captions yet. Run the AI edit first.',
      );
    }
    const { words: next, changed } = replaceCaptionWord(words, from, to);
    if (!changed)
      throw new BadRequestException('That word is not in the captions.');
    const nextTimeline: TimelineV1 = {
      ...timeline,
      captions: { ...timeline.captions!, words: next },
    };
    await this.db
      .update(studioProjects)
      .set({ timeline: nextTimeline, updatedAt: new Date() })
      .where(
        and(
          eq(studioProjects.id, project.id),
          eq(studioProjects.organizationId, orgId),
        ),
      );

    let remembered = false;
    if (input.remember !== false && canEditStudioSettings(actor?.role)) {
      const entries = await this.orgEntries(orgId);
      const at = entries.findIndex(
        (e) => e.word.toLowerCase() === to.toLowerCase(),
      );
      if (at >= 0) {
        const e = entries[at];
        entries[at] = {
          ...e,
          heard: [...new Set([...(e.heard ?? []), from])].slice(0, 12),
        };
      } else {
        entries.push({ word: to, heard: [from] });
      }
      await this.saveOrg(orgId, actor, entries);
      remembered = true;
    }
    return { changed, remembered, timeline: nextTimeline };
  }
}
