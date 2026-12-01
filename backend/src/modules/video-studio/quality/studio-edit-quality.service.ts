import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { aiCallContext } from '../../ai/services/ai-call-context.js';
import {
  defaultEditQualityConfig,
  editQualityModels,
  effectiveEditQuality,
  normalizeEditQualityConfig,
  publicEditQualities,
  STUDIO_EDIT_QUALITY_SETTING_KEY,
  type StudioEditQualityConfig,
} from './studio-edit-quality.util.js';

const CACHE_MS = 60_000;

/**
 * Edit quality (studio-edit-quality.util.ts): the Super Admin config, read from platform_settings
 * and kept for a minute, and the AI call context that makes a project's AI work use the models of
 * its quality.
 */
@Injectable()
export class StudioEditQualityService {
  private readonly logger = new Logger(StudioEditQualityService.name);
  private cache: { value: StudioEditQualityConfig; at: number } | null = null;

  constructor(private readonly database: DatabaseService) {}

  async config(): Promise<StudioEditQualityConfig> {
    const c = this.cache;
    if (c && Date.now() - c.at < CACHE_MS) return c.value;
    let value = defaultEditQualityConfig();
    try {
      const [row] = await this.database.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, STUDIO_EDIT_QUALITY_SETTING_KEY))
        .limit(1);
      if (row?.value) value = normalizeEditQualityConfig(row.value);
    } catch (err) {
      this.logger.warn(`edit quality read failed: ${(err as Error)?.message || err}`);
    }
    this.cache = { value, at: Date.now() };
    return value;
  }

  async publicView() {
    return publicEditQualities(await this.config());
  }

  async save(input: unknown, userId: string | null): Promise<StudioEditQualityConfig> {
    let value: StudioEditQualityConfig;
    try {
      value = normalizeEditQualityConfig(input, true);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    await this.database.db
      .insert(platformSettings)
      .values({ key: STUDIO_EDIT_QUALITY_SETTING_KEY, value: value as unknown as Record<string, unknown>, updatedBy: userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: value as unknown as Record<string, unknown>, updatedBy: userId, updatedAt: new Date() },
      });
    this.cache = { value, at: Date.now() };
    return value;
  }

  /** Runs `fn` with the text / picture models of the project's quality on every AI call it makes. */
  async inQuality<T>(projectSettings: unknown, fn: () => Promise<T>): Promise<T> {
    const tier = effectiveEditQuality(await this.config(), projectSettings);
    const parent = aiCallContext.getStore();
    return aiCallContext.run({ ...(parent ?? {}), studioModels: editQualityModels(tier) }, fn);
  }
}
