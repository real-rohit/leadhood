import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { conversationEvents } from '../../core/database/schema/orchestration_events.js';
import { LedgerSettingsService } from './ledger-settings.service.js';

const TICK_MS = 24 * 60 * 60_000;

export interface LedgerArchiveReport {
  organizationId: string;
  retentionMonths: number;
  cutoff: string;
  /** Events older than the cutoff (they would be archived). */
  due: number;
  /** Always 0 for now: the stub moves nothing. */
  archived: number;
  dryRun: true;
}

/**
 * Ledger retention (settings.ledger.retentionMonths, default 24) — STUB.
 *
 * Off by default (settings.ledger.archiveEnabled). When switched on it only counts the events past the
 * retention cutoff and logs them; it never deletes. The real job (copy to R2, then delete under
 * SET LOCAL app.ledger_maint = 'on') is parked in the chat brain v3 tracker until the owner answers how
 * long raw chat evidence is kept.
 */
@Injectable()
export class LedgerArchiveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LedgerArchiveService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: LedgerSettingsService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.runAll(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Dry run for one org: how many events are past retention. */
  async report(organizationId: string): Promise<LedgerArchiveReport> {
    const s = await this.settings.get(organizationId);
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - s.retentionMonths);
    const [row] = await this.database.db
      .select({ n: sql<number>`count(*)::int` })
      .from(conversationEvents)
      .where(
        and(
          eq(conversationEvents.organizationId, organizationId),
          lt(conversationEvents.createdAt, cutoff),
        ),
      );
    return {
      organizationId,
      retentionMonths: s.retentionMonths,
      cutoff: cutoff.toISOString(),
      due: Number(row?.n ?? 0),
      archived: 0,
      dryRun: true,
    };
  }

  /** The daily tick: orgs that switched the archive on get a dry-run report in the log. */
  async runAll(): Promise<LedgerArchiveReport[]> {
    const out: LedgerArchiveReport[] = [];
    try {
      const orgs = await this.database.db
        .select({ id: organizations.id })
        .from(organizations)
        .where(
          sql`${organizations.settings}->'ledger'->>'archiveEnabled' = 'true'`,
        );
      for (const o of orgs) {
        const r = await this.report(o.id);
        out.push(r);
        if (r.due)
          this.logger.log(
            `ledger archive (dry run) org ${o.id}: ${r.due} event(s) older than ${r.cutoff}`,
          );
      }
    } catch (err) {
      this.logger.warn(
        `ledger archive tick failed: ${String((err as Error)?.message || err)}`,
      );
    }
    return out;
  }
}
