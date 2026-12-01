import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';

/** Raw webhook payloads are only replayed within 24h; keep three months for debugging. */
const WEBHOOK_LOG_DAYS = 90;
/** AI call rows stay for cost history; the saved prompt/response text goes after this. */
const AI_PROMPT_TEXT_DAYS = 90;
/** Rows per statement, so no delete/update holds locks on a busy table for long. */
const BATCH = 5000;
/** Stop after this many batches per run; the next run continues. */
const MAX_BATCHES = 200;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class LogRetentionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(LogRetentionService.name);
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly db: DatabaseService) {}

  onApplicationBootstrap(): void {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.DISABLE_LOG_RETENTION === 'true'
    ) {
      this.logger.log('Log retention disabled via env');
      return;
    }
    // Not at boot: deploys already load the box.
    this.intervalHandle = setInterval(() => {
      void this.runRetention();
    }, INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async runRetention(): Promise<{ webhookLogs: number; aiPrompts: number }> {
    if (this.running) return { webhookLogs: 0, aiPrompts: 0 };
    this.running = true;
    try {
      const webhookLogs = await this.inBatches(
        () => sql`
          DELETE FROM whatsapp_webhook_logs
          WHERE id IN (
            SELECT id FROM whatsapp_webhook_logs
            WHERE created_at < now() - make_interval(days => ${WEBHOOK_LOG_DAYS})
            LIMIT ${BATCH}
          )`,
      );
      const aiPrompts = await this.inBatches(
        () => sql`
          UPDATE ai_usage_logs
          SET metadata = metadata - 'prompt' - 'response'
          WHERE id IN (
            SELECT id FROM ai_usage_logs
            WHERE created_at < now() - make_interval(days => ${AI_PROMPT_TEXT_DAYS})
              AND (metadata ? 'prompt' OR metadata ? 'response')
            LIMIT ${BATCH}
          )`,
      );
      if (webhookLogs || aiPrompts) {
        this.logger.log(
          `Log retention: ${webhookLogs} webhook logs deleted, ${aiPrompts} AI prompt texts cleared`,
        );
      }
      return { webhookLogs, aiPrompts };
    } catch (err: any) {
      this.logger.warn(`Log retention failed: ${err?.message || err}`);
      return { webhookLogs: 0, aiPrompts: 0 };
    } finally {
      this.running = false;
    }
  }

  private async inBatches(statement: () => ReturnType<typeof sql>) {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const result: any = await this.db.db.execute(statement());
      const n = Number(result?.count ?? result?.rowCount ?? 0);
      total += n;
      if (n < BATCH) break;
    }
    return total;
  }
}
