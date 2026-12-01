import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { digestOf } from '../diary/owner-digest.service.js';
import { demotionDue, promotionDue, PromotionService } from './promotion.service.js';

describe('promotion and demotion rules (plan §3)', () => {
  it('offers at ≥ 20 decided holds with ≥ 90 % approved without edits; demotes at 3 strikes', () => {
    expect(promotionDue({ decided: 19, approvedUnedited: 19 })).toBe(false);
    expect(promotionDue({ decided: 20, approvedUnedited: 18 })).toBe(true);
    expect(promotionDue({ decided: 20, approvedUnedited: 17 })).toBe(false);
    expect(demotionDue(2)).toBe(false);
    expect(demotionDue(3)).toBe(true);
  });
  it('the owner digest puts the employee with problems first and adds up', () => {
    const day = (problems: number, held: number, done: number, spentInr: number) => ({ counts: { problems, held, done }, spentInr }) as never;
    const d = digestOf([
      { employeeId: 'a', name: 'Asha', day: day(0, 1, 5, 2.5) },
      { employeeId: 'b', name: 'Riya', day: day(2, 0, 1, 1.25) },
    ]);
    expect(d.lines.map((l) => l.name)).toEqual(['Riya', 'Asha']);
    expect(d.totals).toEqual({ problems: 2, held: 1, done: 6, spentInr: 3.75 });
  });
});

const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(30_000);

describeDb('promotions (database)', () => {
  const sql = postgres(url || '', { max: 2 });
  const journal = { write: jest.fn(async () => null) };
  const ports = { get: () => ({ push: jest.fn(async () => undefined) }) };
  const redisKv = new Map<string, string>();
  const redis = { setIfNotExists: async (k: string, v: string) => (redisKv.has(k) ? false : (redisKv.set(k, v), true)) };
  const svc = new PromotionService({ db: drizzle(sql, { schema }) } as any, redis as any, journal as any, ports as any);
  const org = randomUUID();
  const owner = randomUUID();
  const employeeId = randomUUID();

  beforeAll(async () => {
    await sql`INSERT INTO organizations (id, slug) VALUES (${org}, ${'promo-test-' + org})`;
    await sql`INSERT INTO users (id, email, password_hash, name) VALUES (${owner}, ${`p-${owner}@test.invalid`}, 'x', 'Owner')`;
    await sql`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${owner}, ${org}, 'owner')`;
    await sql`INSERT INTO ai_employees (id, organization_id, name, created_by, phase) VALUES (${employeeId}, ${org}, 'Riya', ${owner}, 'live')`;
    await sql`INSERT INTO ai_employee_grants (organization_id, employee_id, tier, tool, mode) VALUES (${org}, ${employeeId}, 1, NULL, 'ask')`;
    for (let i = 0; i < 20; i++) {
      await sql`INSERT INTO ai_employee_holds (organization_id, employee_id, tool, tier, args, args_hash, status, expires_at, decided_at)
                VALUES (${org}, ${employeeId}, 'add_lead_note', 1, '{}'::jsonb, 'h', ${i < 19 ? 'executed' : 'rejected'}, now() + interval '1 day', now())`;
    }
  });
  afterAll(async () => {
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await sql`DELETE FROM users WHERE id = ${owner}`;
    await sql.end();
  });

  it('offers Auto once; the owner accepts → a promotion grant', async () => {
    expect(await svc.scanPromotions()).toBeGreaterThanOrEqual(1);
    const offers = await svc.listPromotions(org, employeeId);
    expect(offers).toHaveLength(1);
    expect(offers[0].outcome).toMatchObject({ tool: 'add_lead_note', tier: 1, toMode: 'auto', approved: 19, total: 20, status: 'open' });
    await svc.scanPromotions();
    expect(await svc.listPromotions(org, employeeId)).toHaveLength(1);
    await expect(svc.decidePromotion(org, String(offers[0].id), true, { kind: 'assistant' as never, userId: owner, isOwner: true })).rejects.toThrow('Only the owner');
    expect(await svc.decidePromotion(org, String(offers[0].id), true, { kind: 'human', userId: owner, isOwner: true })).toMatchObject({ status: 'accepted' });
    const [g] = await sql`SELECT mode, source FROM ai_employee_grants WHERE employee_id = ${employeeId} AND tool = 'add_lead_note'`;
    expect(g).toEqual({ mode: 'auto', source: 'promotion' });
    await expect(svc.decidePromotion(org, String(offers[0].id), true, { kind: 'human', userId: owner, isOwner: true })).rejects.toThrow('already');
  });

  it('three rejects in a week demote the tool one mode (once a week)', async () => {
    await sql`INSERT INTO ai_employee_holds (organization_id, employee_id, tool, tier, args, args_hash, status, expires_at, decided_at)
              SELECT ${org}, ${employeeId}, 'create_task', 1, '{}'::jsonb, 'h', 'rejected', now() + interval '1 day', now() FROM generate_series(1, 3)`;
    expect(await svc.scanDemotions()).toBeGreaterThanOrEqual(1);
    const [g] = await sql`SELECT mode, source FROM ai_employee_grants WHERE employee_id = ${employeeId} AND tool = 'create_task' ORDER BY created_at DESC LIMIT 1`;
    expect(g).toEqual({ mode: 'suggest', source: 'promotion' });
    expect(journal.write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'grant_change', tool: 'create_task', after: expect.objectContaining({ demoted: { from: 'ask', to: 'suggest' } }) }));
    const before = (await sql`SELECT count(*)::int AS n FROM ai_employee_grants WHERE employee_id = ${employeeId} AND tool = 'create_task'`)[0].n;
    await svc.scanDemotions();
    expect((await sql`SELECT count(*)::int AS n FROM ai_employee_grants WHERE employee_id = ${employeeId} AND tool = 'create_task'`)[0].n).toBe(before);
  });
});
