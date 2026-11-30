import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import { textRef } from '../contracts.js';
import { JournalService } from './journal.service.js';

/** Checks once an hour whether the day's check is due; one worker runs it (Redis lock). */
const TICK_MS = 60 * 60 * 1000;
const DAY_LOCK = (day: string) => `aiemp:journal-verify:${day}`;
/** A break is written to the journal (and so to the diary) once per employee and seq. */
const REPORTED = (employeeId: string, seq: number) =>
  `aiemp:journal-break:${employeeId}:${seq}`;

/**
 * Nightly journal chain check (plan §4 "Journal"): recomputes every employee's chain in orgs with
 * AI Employees v2 on. A break is appended as a `chain_break` row (`diary.chain_break {seq}`), which
 * the diary shows. Off with DISABLE_BACKGROUND_WORKERS.
 */
@Injectable()
export class JournalVerifyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JournalVerifyService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly journal: JournalService,
    private readonly flag: AiEmployeesV2FlagService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(
      () =>
        void this.tick().catch((err) =>
          this.logger.warn(`Journal verify failed: ${String(err)}`),
        ),
      TICK_MS,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs the check once per UTC day, after 20:30 UTC (02:00 IST). */
  async tick(now = new Date()): Promise<number> {
    if (
      now.getUTCHours() < 20 ||
      (now.getUTCHours() === 20 && now.getUTCMinutes() < 30)
    )
      return 0;
    const day = now.toISOString().slice(0, 10);
    const claimed = await this.redis
      .setIfNotExists(DAY_LOCK(day), String(process.pid), 36 * 3600)
      .catch(() => false);
    if (!claimed) return 0;
    return this.verifyAll();
  }

  /** Every (org, employee) chain in orgs with the flag on. Returns the number of breaks found. */
  async verifyAll(): Promise<number> {
    const pairs = (await this.database.db.execute(
      sql`SELECT DISTINCT organization_id, employee_id FROM ai_employee_journal`,
    )) as unknown as Array<{ organization_id: string; employee_id: string }>;
    const flagByOrg = new Map<string, boolean>();
    let breaks = 0;
    for (const { organization_id: org, employee_id: employeeId } of pairs) {
      if (!flagByOrg.has(org)) flagByOrg.set(org, await this.flag.isOn(org));
      if (!flagByOrg.get(org)) continue;
      const broken = await this.journal
        .verifyChain(org, employeeId)
        .catch(() => null);
      if (!broken) continue;
      breaks++;
      this.logger.error(
        `AI employee ${employeeId} journal chain broken at seq ${broken.seq} (${broken.problem})`,
      );
      const first = await this.redis
        .setIfNotExists(REPORTED(employeeId, broken.seq), '1', 30 * 24 * 3600)
        .catch(() => false);
      if (!first) continue;
      await this.journal
        .write({
          organizationId: org,
          employeeId,
          kind: 'chain_break',
          actorKind: 'system',
          result: textRef('diary.chain_break', { seq: broken.seq }),
          after: { problem: broken.problem },
        })
        .catch((err) =>
          this.logger.warn(`Could not journal the chain break: ${String(err)}`),
        );
    }
    return breaks;
  }
}
