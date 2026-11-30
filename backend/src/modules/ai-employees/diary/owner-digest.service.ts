import { Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeRuns } from '../../../core/database/schema/ai_employees.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { addDaysToKey, loadOrgTimezone, zonedDateKey, zonedParts } from '../../../shared/utils/org-timezone.util.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import { textRef } from '../contracts.js';
import { EnginePortsRegistry } from '../engine/engine-ports.js';
import { DiaryService, type DiaryDay } from './diary.service.js';

/** The digest goes out at this org-local hour (or the first reaper tick after it). */
export const OWNER_DIGEST_HOUR = 9;

export interface DigestLine {
  employeeId: string;
  name: string;
  problems: number;
  held: number;
  done: number;
  spentInr: number;
}

/** Pure: one org's yesterday from each employee's diary (system-written), problems first. */
export function digestOf(days: Array<{ employeeId: string; name: string; day: DiaryDay }>): { lines: DigestLine[]; totals: Omit<DigestLine, 'employeeId' | 'name'> } {
  const lines = days
    .map(({ employeeId, name, day }) => ({ employeeId, name, problems: day.counts.problems, held: day.counts.held, done: day.counts.done, spentInr: day.spentInr }))
    .sort((a, z) => z.problems - a.problems || z.held - a.held || a.name.localeCompare(z.name));
  const totals = lines.reduce((t, l) => ({ problems: t.problems + l.problems, held: t.held + l.held, done: t.done + l.done, spentInr: Math.round((t.spentInr + l.spentInr) * 100) / 100 }), { problems: 0, held: 0, done: 0, spentInr: 0 });
  return { lines, totals };
}

/**
 * The owner's daily AI-team digest (plan §2 "Diary"): built by the system from each v2 employee's
 * diary of yesterday (journal, runs, holds, usage rows), never from what the AI says. One push to
 * each owner at 09:00 org time, and one `daily_digest` run row per employee for the Diary tab.
 */
@Injectable()
export class OwnerDigestService {
  private readonly logger = new Logger(OwnerDigestService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly diary: DiaryService,
    private readonly flag: AiEmployeesV2FlagService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly ports?: EnginePortsRegistry,
  ) {}

  private async rows(q: ReturnType<typeof sql>) {
    return (await this.database.db.execute(q)) as unknown as Array<Record<string, unknown>>;
  }

  /** Builds (and with `send`, pushes) one org's digest for the org-local day `date` (default yesterday). */
  async build(organizationId: string, opts: { date?: string; send?: boolean } = {}) {
    const tz = await loadOrgTimezone(this.database.db, organizationId);
    const date = opts.date ?? addDaysToKey(zonedDateKey(new Date(), tz), -1);
    const employees = await this.rows(sql`
      SELECT id, name FROM ai_employees
      WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND archived_at IS NULL
        AND phase IN ('shadow', 'live') AND COALESCE(template, '') <> 'browser_panel'
      ORDER BY created_at`);
    const days = [];
    for (const e of employees) days.push({ employeeId: String(e.id), name: typeof e.name === 'string' ? e.name : '', day: await this.diary.forDay(organizationId, String(e.id), date) });
    const digest = digestOf(days);
    if (opts.send && digest.lines.length) {
      for (const l of digest.lines) {
        await this.database.db.insert(aiEmployeeRuns).values({ organizationId, employeeId: l.employeeId, dutyKind: 'daily_digest', trigger: 'schedule', status: 'done', finishedAt: new Date(), outcome: { summary: `${date}: ${l.problems} problems, ${l.held} waiting, ${l.done} done`, date, ...l } as never });
      }
      const owners = await this.rows(sql`SELECT user_id FROM organization_memberships WHERE organization_id = ${organizationId} AND role = 'owner'`);
      const text = textRef('push.daily_digest', { employees: digest.lines.length, problems: digest.totals.problems, held: digest.totals.held, done: digest.totals.done, spentInr: digest.totals.spentInr, date });
      for (const o of owners) await this.ports?.get()?.push({ organizationId, userId: String(o.user_id), text }).catch(() => undefined);
    }
    return { date, ...digest };
  }

  /** Reaper: every org with v2 on and v2 employees, once per org day, after 09:00 there. */
  async sendDue(now = new Date()): Promise<number> {
    const orgs = await this.rows(sql`
      SELECT DISTINCT organization_id FROM ai_employees
      WHERE deleted_at IS NULL AND archived_at IS NULL AND phase IN ('shadow', 'live') AND COALESCE(template, '') <> 'browser_panel'`);
    let n = 0;
    for (const o of orgs) {
      const org = String(o.organization_id);
      try {
        if (!(await this.flag.isOn(org))) continue;
        const tz = await loadOrgTimezone(this.database.db, org);
        if (zonedParts(now, tz).hour < OWNER_DIGEST_HOUR) continue;
        // Postgres is the truth (a flushed Redis never sends twice): yesterday's rows exist = sent.
        const day = addDaysToKey(zonedDateKey(now, tz), -1);
        const sent = await this.rows(sql`SELECT 1 FROM ai_employee_runs WHERE organization_id = ${org} AND duty_kind = 'daily_digest' AND outcome ->> 'date' = ${day} LIMIT 1`);
        if (sent.length) continue;
        const key = `aiemp:v2:digest:${org}:${zonedDateKey(now, tz)}`;
        const first = (await this.redis?.setIfNotExists(key, '1', 36 * 3600).catch(() => false)) ?? false;
        if (!first) continue;
        await this.build(org, { send: true });
        n++;
      } catch (err) {
        this.logger.warn(`owner digest for ${org} failed: ${String(err)}`);
      }
    }
    return n;
  }
}
