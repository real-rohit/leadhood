import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { studioProjects } from '../../core/database/schema/video_studio.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  CAPTION_SCRIPT_BATCH,
  applyCaptionScript,
  cachedScript,
  captionScriptTarget,
  lexiconAnswers,
  mergeScriptCache,
  parseScriptReply,
  scriptPrompt,
  wordsToConvert,
  type CaptionScriptTarget,
} from './studio-caption-script.util.js';
import { resolveSettings } from './studio-settings.util.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioCaptionScript,
  type TimelineV1,
} from './studio.types.js';

type ProjectRow = typeof studioProjects.$inferSelect;

/** A batch the AI answered wrongly is not asked again for this long (no repeat charges). */
const FAILED_RETRY_MS = 30 * 60_000;

/**
 * Caption writing (settings.captionScript): Hindi / Hinglish captions in Roman letters or in
 * Devanagari. The saved caption words never change; the render (and the editor's preview, via
 * `view`) gets the words in the chosen writing. New words are written once by the AI and cached in
 * timelineMeta.captionScript, so each word is paid for only once.
 */
@Injectable()
export class StudioCaptionScriptService {
  private readonly logger = new Logger(StudioCaptionScriptService.name);
  /** One AI run per project + writing at a time (the preview and a render share it). */
  private readonly inFlight = new Map<string, Promise<Record<string, string>>>();
  /** project:writing:word → when the AI last failed it. */
  private readonly failedAt = new Map<string, number>();

  constructor(
    private readonly database: DatabaseService,
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The writing in force for a project (its own setting, else the org default). */
  scriptOf(orgSettings: Record<string, unknown>, project: ProjectRow): StudioCaptionScript {
    return resolveSettings(orgSettings.videoStudio, project.settings).captionScript ?? 'auto';
  }

  /**
   * The timeline the render draws: caption words in the chosen writing (same words, same times).
   * Any failure gives the timeline as it is (the captions as heard), never a failed render.
   */
  async forRender(
    orgId: string,
    project: ProjectRow,
    orgSettings: Record<string, unknown>,
    timeline: TimelineV1,
  ): Promise<TimelineV1> {
    const words = timeline.captions?.words ?? [];
    if (!words.length || !timeline.captions) return timeline;
    const target = captionScriptTarget(this.scriptOf(orgSettings, project), project.language);
    if (!target) return timeline;
    try {
      const map = await this.wordMap(orgId, project, target, words);
      return {
        ...timeline,
        captions: { ...timeline.captions, words: applyCaptionScript(words, target, map) },
      };
    } catch (err) {
      this.logger.warn(
        `Caption writing not applied for project ${project.id}: ${(err as Error).message}`,
      );
      return timeline;
    }
  }

  /**
   * GET /video-studio/projects/:id/caption-script: the writing in force and, for the editor's
   * preview, each caption word → how it is written (only the words that change).
   */
  async view(orgId: string, projectId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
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
    const script = this.scriptOf((org?.settings ?? {}) as Record<string, unknown>, project);
    const target = captionScriptTarget(script, project.language);
    const words = (project.timeline as TimelineV1 | null)?.captions?.words ?? [];
    if (!target || !words.length) return { script, words: {} as Record<string, string> };
    const map = await this.wordMap(orgId, project, target, words).catch((err) => {
      this.logger.warn(`Caption writing preview failed for ${projectId}: ${(err as Error).message}`);
      return cachedScript(project.timelineMeta, target);
    });
    const shown: Record<string, string> = {};
    for (const w of applyCaptionScript(words, target, map).map((w, i) => [words[i].text, w.text] as const)) {
      if (w[0] !== w[1]) shown[w[0]] = w[1];
    }
    return { script, words: shown };
  }

  /** Word core → written word for these captions: cache + lexicons + the AI for the rest. */
  private wordMap(
    orgId: string,
    project: ProjectRow,
    target: CaptionScriptTarget,
    words: Array<{ text: string }>,
  ): Promise<Record<string, string>> {
    const key = `${project.id}:${target}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const job = this.buildWordMap(orgId, project, target, words).finally(() =>
      this.inFlight.delete(key),
    );
    this.inFlight.set(key, job);
    return job;
  }

  private async buildWordMap(
    orgId: string,
    project: ProjectRow,
    target: CaptionScriptTarget,
    words: Array<{ text: string }>,
  ): Promise<Record<string, string>> {
    const cache = cachedScript(project.timelineMeta, target);
    const missing = wordsToConvert(words, target, cache);
    if (!missing.length) return cache;
    const { known, unknown: all } = lexiconAnswers(missing, target);
    const added: Record<string, string> = { ...known };
    const now = Date.now();
    const failKey = (word: string) => `${project.id}:${target}:${word}`;
    const unknown = all.filter((word) => now - (this.failedAt.get(failKey(word)) ?? 0) > FAILED_RETRY_MS);
    // Dry run / no AI: the lexicons only (the other words stay as heard, nothing is cached for them).
    if (!studioAiDryRun() && this.ai && unknown.length) {
      for (let i = 0; i < unknown.length; i += CAPTION_SCRIPT_BATCH) {
        const batch = unknown.slice(i, i + CAPTION_SCRIPT_BATCH);
        const { prompt, system } = scriptPrompt(batch, target);
        try {
          const res = await this.ai.generateText(
            orgId,
            STUDIO_OPS.captionScript,
            prompt,
            system,
            false,
            'low',
            undefined,
            true,
          );
          const parsed = parseScriptReply(res?.text ?? '', batch, target);
          // A wrong-length reply gives nothing: those words stay as heard and are not asked
          // again for a while (no repeat charge on every preview).
          if (!Object.keys(parsed).length) batch.forEach((word) => this.failedAt.set(failKey(word), now));
          Object.assign(added, parsed);
        } catch (err) {
          batch.forEach((word) => this.failedAt.set(failKey(word), now));
          this.logger.warn(
            `Caption writing AI call failed for project ${project.id}: ${(err as Error).message}`,
          );
          break;
        }
      }
    }
    const next = mergeScriptCache(cache, added);
    if (Object.keys(added).length) await this.saveCache(orgId, project.id, target, next);
    return next;
  }

  /** One writing's cache saved in timelineMeta.captionScript (only that key changes). */
  private async saveCache(
    orgId: string,
    projectId: string,
    target: CaptionScriptTarget,
    map: Record<string, string>,
  ) {
    try {
      await this.db
        .update(studioProjects)
        .set({
          timelineMeta: sql`jsonb_set(
            jsonb_set(coalesce(${studioProjects.timelineMeta}, '{}'::jsonb), '{captionScript}',
              coalesce(${studioProjects.timelineMeta}->'captionScript', '{}'::jsonb)),
            ${`{captionScript,${target}}`}::text[], ${JSON.stringify(map)}::jsonb)`,
        })
        .where(and(eq(studioProjects.id, projectId), eq(studioProjects.organizationId, orgId)));
    } catch (err) {
      this.logger.warn(`Caption writing cache not saved for ${projectId}: ${(err as Error).message}`);
    }
  }
}
