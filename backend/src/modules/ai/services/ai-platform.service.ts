import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import {
  AI_PLATFORM_SETTING_KEY,
  DEFAULT_AI_PLATFORM,
  parseAiPlatformSettings,
  type AiPlatformSettings,
} from '../utils/ai-platform.util.js';
import {
  AI_CREDITS_SETTING_KEY,
  DEFAULT_AI_CREDITS,
  loadAiCreditsSettings,
  type AiCreditsSettings,
} from '../utils/ai-credits.util.js';

const REFRESH_MS = 60 * 1000;

/**
 * Platform AI settings + credits settings (platform_settings rows aiPlatform / aiCredits), kept in
 * memory and re-read every minute so every AI call can read them without a query. A save reloads
 * at once on the replica that saved; other replicas catch up within a minute.
 */
@Injectable()
export class AiPlatformService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiPlatformService.name);
  private timer?: ReturnType<typeof setInterval>;
  private platformValue: AiPlatformSettings = DEFAULT_AI_PLATFORM;
  private creditsValue: AiCreditsSettings = DEFAULT_AI_CREDITS;
  private loadedAt = 0;

  constructor(private readonly database: DatabaseService) {}

  async onModuleInit() {
    await this.reload();
    this.timer = setInterval(() => void this.reload(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads both rows. A failed read keeps what is loaded. */
  async reload(): Promise<void> {
    try {
      const rows = await this.database.db
        .select({ key: platformSettings.key, value: platformSettings.value })
        .from(platformSettings)
        .where(inArray(platformSettings.key, [AI_PLATFORM_SETTING_KEY, AI_CREDITS_SETTING_KEY]));
      const byKey = new Map(rows.map((r) => [r.key, r.value]));
      this.platformValue = parseAiPlatformSettings(byKey.get(AI_PLATFORM_SETTING_KEY));
      this.creditsValue = loadAiCreditsSettings(byKey.get(AI_CREDITS_SETTING_KEY));
      this.loadedAt = Date.now();
    } catch (err: any) {
      this.logger.warn(`Could not load AI platform settings: ${err?.message ?? err}`);
    }
  }

  private async fresh() {
    // Tests and scripts that never ran onModuleInit still get the saved values.
    if (!this.loadedAt) await this.reload();
  }

  async platform(): Promise<AiPlatformSettings> {
    await this.fresh();
    return this.platformValue;
  }

  async credits(): Promise<AiCreditsSettings> {
    await this.fresh();
    return this.creditsValue;
  }

  /** Raw saved value (includes key strings: server-side only). */
  async savedRaw(key: typeof AI_PLATFORM_SETTING_KEY | typeof AI_CREDITS_SETTING_KEY): Promise<unknown> {
    const [row] = await this.database.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, key))
      .limit(1);
    return row?.value ?? null;
  }

  async save(
    key: typeof AI_PLATFORM_SETTING_KEY | typeof AI_CREDITS_SETTING_KEY,
    value: Record<string, unknown>,
    userId: string | null,
  ): Promise<void> {
    await this.database.db
      .insert(platformSettings)
      .values({ key, value, updatedBy: userId })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
    await this.reload();
  }
}
