import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { META_CLOUD_PROVIDER } from '../providers/meta-cloud-env.js';
import { WhatsappTemplatesService } from './whatsapp-templates.service.js';

/** How often every WhatsApp Cloud API number's templates are pulled from Meta. */
export const TEMPLATE_AUTO_SYNC_INTERVAL_MS = 4 * 60 * 60 * 1000;
/** First pass after boot (lets the app settle first). */
const FIRST_RUN_DELAY_MS = 10 * 60 * 1000;

export type TemplateAutoSyncResult = {
  numbers: number;
  synced: number;
  failed: number;
};

/**
 * Keeps the CRM copy of WhatsApp Cloud API templates current without anyone pressing "Sync":
 * every few hours for all Cloud numbers (webhooks only carry status changes, never templates made
 * in Meta's own tools), and once right after a number connects (see WhatsappInstancesService).
 * Off when DISABLE_BACKGROUND_WORKERS=true, like the other timers.
 */
@Injectable()
export class MetaCloudTemplateAutoSyncService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MetaCloudTemplateAutoSyncService.name);
  private timer: NodeJS.Timeout | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly templates: WhatsappTemplatesService,
  ) {}

  onModuleInit(): void {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.firstRun = setTimeout(() => void this.runAll(), FIRST_RUN_DELAY_MS);
    this.firstRun.unref();
    this.timer = setInterval(
      () => void this.runAll(),
      TEMPLATE_AUTO_SYNC_INTERVAL_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }

  /** One pass over every Cloud API number. A second call while one runs is a no-op. */
  async runAll(): Promise<TemplateAutoSyncResult> {
    const result: TemplateAutoSyncResult = { numbers: 0, synced: 0, failed: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      const numbers = await this.db.db
        .select({
          id: whatsappInstances.id,
          organizationId: whatsappInstances.organizationId,
          status: whatsappInstances.status,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.provider, META_CLOUD_PROVIDER));
      for (const n of numbers) {
        // A disconnected number has no working token; it syncs again when it reconnects.
        if (n.status && n.status !== 'CONNECTED') continue;
        result.numbers += 1;
        try {
          const out = await this.templates.sync(n.organizationId, n.id);
          result.synced += out.synced;
        } catch (error) {
          result.failed += 1;
          this.logger.warn(
            `Template sync for WhatsApp number ${n.id} failed: ${(error as Error)?.message || error}`,
          );
        }
      }
      if (result.numbers) {
        this.logger.log(
          `Synced templates for ${result.numbers} Cloud API number(s): ${result.synced} templates, ${result.failed} failed`,
        );
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
