import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { loadOrgTimezone, parseNaiveInZone, zonedDateKey } from '../../../shared/utils/org-timezone.util.js';

/** Plan §3 "Staff caps": per employee, per member, per day. */
export const STAFF_CAPS = { tasks: 15, pings: 10 } as const;
/** Tools that give a member work, and the arg naming that member. */
const TASK_TOOLS: Record<string, string[]> = { create_task: ['assignedToId', 'assignedToUserId', 'assigneeId'] };
const PING_TOOLS: Record<string, string[]> = { remind_overdue: ['userId', 'memberId'], create_followup: ['assignedToId'] };

export function staffTarget(tool: string, args: Record<string, unknown>): { kind: 'tasks' | 'pings'; memberId: string } | null {
  for (const [kind, map] of [['tasks', TASK_TOOLS], ['pings', PING_TOOLS]] as const) {
    const keys = map[tool];
    if (!keys) continue;
    const memberId = keys.map((k) => args[k]).find((v): v is string => typeof v === 'string' && v.length > 0);
    if (memberId) return { kind, memberId };
  }
  return null;
}

/** Counts from the done steps of today (Postgres is the truth, no Redis counter to lose). */
@Injectable()
export class StaffCapsService {
  constructor(private readonly database: DatabaseService) {}

  /** null = within the cap; otherwise which cap this call would pass. */
  async check(organizationId: string, employeeId: string, tool: string, args: Record<string, unknown>): Promise<{ kind: 'tasks' | 'pings'; memberId: string } | null> {
    const target = staffTarget(tool, args);
    if (!target) return null;
    const tz = await loadOrgTimezone(this.database.db, organizationId);
    const from = parseNaiveInZone(`${zonedDateKey(new Date(), tz)}T00:00`, tz) ?? new Date(Date.now() - 86_400_000);
    const tools = Object.entries(target.kind === 'tasks' ? TASK_TOOLS : PING_TOOLS);
    const conds = tools.flatMap(([t, keys]) => keys.map((k) => sql`(tool = ${t} AND args ->> ${k} = ${target.memberId})`));
    const rows = (await this.database.db.execute(sql`
      SELECT count(*)::int AS n FROM ai_employee_run_steps
      WHERE organization_id = ${organizationId} AND employee_id = ${employeeId} AND status = 'done'
        AND claimed_at >= ${from.toISOString()}::timestamptz AND (${sql.join(conds, sql` OR `)})`)) as unknown as Array<{ n: number }>;
    return (Number(rows[0]?.n) || 0) >= STAFF_CAPS[target.kind] ? target : null;
  }
}
