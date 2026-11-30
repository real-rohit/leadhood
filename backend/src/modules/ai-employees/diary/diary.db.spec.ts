import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { DiaryService } from './diary.service.js';

// Needs a migrated local DB with 0306 (AI_EMPLOYEES_TEST_DATABASE_URL). Writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
// Real database round trips: slower than the default 5 s when the whole suite runs in parallel.
jest.setTimeout(30_000);

describeDb('AI employee diary v0 (database)', () => {
  const sql = postgres(url || '', { max: 2 });
  const diary = new DiaryService({ db: drizzle(sql, { schema }) } as any);
  const org = randomUUID();
  const employeeId = randomUUID();
  const boss = randomUUID();
  // 2026-11-09 in Asia/Kolkata (the default org time zone).
  // Test-only: a JSON text param cast to jsonb (parsed by Postgres, stored as an object).
  const J = (v: unknown) => JSON.stringify(v);
  const at = (hhmm: string) =>
    new Date(`2026-11-09T${hhmm}:00+05:30`).toISOString();

  beforeAll(async () => {
    await sql`INSERT INTO organizations (id, slug, settings) VALUES (${org}, ${'diary-test-' + org}, ${J({ timezone: 'Asia/Kolkata' })}::text::jsonb)`;
    await sql`INSERT INTO ai_employees (id, organization_id, name, created_by, daily_budget_usd) VALUES (${employeeId}, ${org}, 'Riya', ${boss}, 0.2)`;
    const run = (
      status: string,
      dutyKind: string,
      outcome: unknown,
      startedAt: string,
      error: string | null = null,
      cost = 0,
    ) =>
      sql`INSERT INTO ai_employee_runs (organization_id, employee_id, duty_id, duty_kind, status, outcome, started_at, error, cost_usd)
          VALUES (${org}, ${employeeId}, ${dutyKind}, ${dutyKind}, ${status}, ${J(outcome)}::text::jsonb, ${startedAt}, ${error}, ${cost})`;
    await run(
      'done',
      'task',
      {
        actions: [
          { tool: 'add_lead_note', summary: 'x', ok: true },
          { tool: 'add_lead_note', summary: 'y', ok: true },
          { tool: 'create_task', summary: 'z', ok: false },
        ],
      },
      at('09:00'),
      null,
      0.004,
    );
    await run('failed', 'audit', {}, at('10:00'), 'model timed out');
    await run(
      'skipped',
      'check_in',
      { stopped: 'skipped_duty', scheduledAt: at('10:30') },
      at('17:00'),
    );
    await run(
      'done',
      'report',
      { lateMinutes: 185, scheduledAt: at('08:00') },
      at('11:05'),
    );
    // The day before and the day after do not show.
    await run('failed', 'audit', {}, '2026-11-08T12:00:00Z', 'yesterday');
    await sql`INSERT INTO ai_employee_holds (organization_id, employee_id, tool, tier, args, args_hash, expires_at, created_at)
              VALUES (${org}, ${employeeId}, 'assign_lead', 2, ${J({})}::text::jsonb, 'h', now() + interval '1 day', ${at('09:30')})`;
    const j = (
      kind: string,
      tool: string | null,
      createdAt: string,
      result: unknown = null,
      undo: unknown = null,
    ) =>
      sql`INSERT INTO ai_employee_journal (organization_id, employee_id, actor_kind, kind, tool, result, undo, row_digest, hash, created_at)
          VALUES (${org}, ${employeeId}, 'ai_employee', ${kind}, ${tool}, ${result ? J(result) : null}::text::jsonb, ${undo ? J(undo) : null}::text::jsonb, 'd', 'h', ${createdAt})`;
    await j('deny', 'send_message', at('12:00'), {
      kind: 'refusal.no_grant',
      params: { tool: 'send_message', tier: 3 },
    });
    await j('write', 'create_task', at('12:30'), null, { tool: 'update_task' });
    await j('unknown_step', 'create_task', at('13:00'));
    await sql`INSERT INTO ai_usage_logs (organization_id, provider, model, operation_type, cost_estimate, employee_id, created_at)
              VALUES (${org}, 'gemini', 'gemini-3.1-flash-lite', 'staff_assistant_employee', '0.010000', ${employeeId}, ${at('09:01')}),
                     (${org}, 'gemini', 'gemini-3.1-flash-lite', 'lead_assist', '0.002000', ${employeeId}, ${at('12:31')})`;
  });

  afterAll(async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await sql.end();
  });

  it('builds the day from runs, holds, the journal and usage rows: problems first, then held, then done', async () => {
    // "Undoable" lasts 7 days: read the fixed test day as of the day after, not as of today.
    const now = jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-11-10T06:00:00Z').getTime());
    const day = await diary.forDay(org, employeeId, '2026-11-09').finally(() => now.mockRestore());
    expect(day.timezone).toBe('Asia/Kolkata');
    expect(day.items.map((i) => [i.section, i.kind])).toEqual([
      ['problems', 'diary.failed'], // create_task failed inside the 09:00 run
      ['problems', 'diary.failed'], // the 10:00 audit
      ['problems', 'diary.late_duty'],
      ['problems', 'diary.unknown_step'],
      ['problems', 'diary.skipped_duty'],
      ['held', 'diary.held'],
      ['held', 'diary.refused'],
      ['done', 'diary.done'],
      ['done', 'diary.done'],
    ]);
    const byKind = (k: string) => day.items.filter((i) => i.kind === k);
    expect(byKind('diary.skipped_duty')[0].params).toEqual({
      dutyKind: 'check_in',
      at: at('10:30'),
    });
    expect(byKind('diary.late_duty')[0].params).toEqual({
      dutyKind: 'report',
      minutesLate: 185,
    });
    expect(byKind('diary.refused')[0].params).toEqual({
      tool: 'send_message',
      reasonKind: 'refusal.no_grant',
    });
    expect(byKind('diary.done')[0].params).toEqual({
      tool: 'add_lead_note',
      count: 2,
    });
    expect(byKind('diary.done')[1]).toMatchObject({
      params: { tool: 'create_task' },
      undoable: true,
    });
    expect(day.counts).toEqual({ problems: 5, held: 2, done: 2 });
    // ₹ from the stamped usage rows (AI inside tools included), not from the run's own claim.
    expect(day.spentUsd).toBeCloseTo(0.012);
    expect(day.spentInr).toBeCloseTo(1.02);
  });

  it('another day is empty', async () => {
    const day = await diary.forDay(org, employeeId, '2026-11-11');
    expect(day.items).toEqual([]);
    expect(day.spentUsd).toBe(0);
  });
});
