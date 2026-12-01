import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { JournalService } from './journal.service.js';

// Needs a DB with migration 0306 (AI_EMPLOYEES_TEST_DATABASE_URL, e.g. the local one on :5433).
// The journal has no foreign keys, so the rows use made-up ids and are removed at the end.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
// Real database round trips: the default 5 s is too short on a busy laptop or CI runner.
jest.setTimeout(60_000);

describeDb('AI employee journal (database)', () => {
  const client = postgres(url || '', { max: 6 });
  const db = drizzle(client, { schema });
  const journal = new JournalService({ db } as any);
  const org = randomUUID();
  const emp = randomUUID();
  const emp2 = randomUUID();

  const entry = (n: number, employeeId = emp) => ({
    organizationId: org,
    employeeId,
    kind: 'write' as const,
    actorKind: 'ai_employee' as const,
    actorUserId: randomUUID(),
    tool: 'add_lead_note',
    tier: 1 as const,
    argsHash: `h${n}`,
    after: { n, at: new Date(), nested: { z: 1, a: [1, 2] } },
  });

  afterAll(async () => {
    await client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await client`DELETE FROM ai_employee_read_log WHERE organization_id = ${org}`;
    await client.end();
  });

  it('chains rows per employee and verifies', async () => {
    const a = await journal.write(entry(1));
    const b = await journal.write(entry(2));
    await journal.write(entry(1, emp2));
    expect(a && b && b.seq > a.seq).toBe(true);
    const [row] =
      await client`SELECT prev_hash FROM ai_employee_journal WHERE id = ${b!.id}`;
    expect(row.prev_hash).toBe(a!.hash);
    expect(await journal.verifyChain(org, emp)).toBeNull();
    expect(await journal.verifyChain(org, emp2)).toBeNull();
  });

  it('keeps one chain under concurrent writers (advisory lock)', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => journal.write(entry(10 + i))),
    );
    expect(await journal.verifyChain(org, emp)).toBeNull();
    const rows =
      await client`SELECT prev_hash FROM ai_employee_journal WHERE employee_id = ${emp}`;
    const prevs = rows.map((r) => r.prev_hash);
    expect(new Set(prevs).size).toBe(prevs.length);
  });

  it('is append-only: UPDATE and DELETE fail without the maintenance switch', async () => {
    await expect(
      client`UPDATE ai_employee_journal SET tool = 'x' WHERE employee_id = ${emp}`,
    ).rejects.toThrow(/append-only/);
    await expect(
      client`DELETE FROM ai_employee_journal WHERE employee_id = ${emp}`,
    ).rejects.toThrow(/append-only/);
  });

  it('detects tampering done with the switch on, and tolerates a DPDP erasure', async () => {
    const victim = await journal.write(entry(50, emp2));
    await journal.write(entry(51, emp2));
    await client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`UPDATE ai_employee_journal SET after = NULL, erased_at = now() WHERE id = ${victim!.id}`;
    });
    expect(await journal.verifyChain(org, emp2)).toBeNull();
    await client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`UPDATE ai_employee_journal SET erased_at = NULL, tool = 'delete_lead' WHERE id = ${victim!.id}`;
    });
    expect(await journal.verifyChain(org, emp2)).toEqual({
      seq: victim!.seq,
      problem: 'digest',
    });
  });

  it("keeps a browser call's device and site inside after._browser", async () => {
    const ref = await journal.write({
      ...entry(60),
      browser: { deviceId: 'd1', origin: 'https://seller.indiamart.com' },
    });
    const [row] =
      await client`SELECT after FROM ai_employee_journal WHERE id = ${ref!.id}`;
    expect(row.after._browser).toEqual({
      deviceId: 'd1',
      origin: 'https://seller.indiamart.com',
    });
    expect(row.after.n).toBe(60);
  });

  it('logs reads apart from the chain', async () => {
    await journal.logRead({
      organizationId: org,
      employeeId: emp,
      tool: 'search_leads',
      rowCount: 3,
    });
    const [row] =
      await client`SELECT tool, row_count FROM ai_employee_read_log WHERE organization_id = ${org}`;
    expect(row).toMatchObject({ tool: 'search_leads', row_count: 3 });
  });
});
