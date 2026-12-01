import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import {
  loadLatestLeadTasks,
  loadNextLeadFollowups,
} from '../utils/inbox-latest-task.util.js';

// An isolated local PostgreSQL cluster; no configured app DB or live data is touched.
const bin = process.env.PG_TEST_BIN || '/opt/homebrew/bin';
const pgDescribe = existsSync(join(bin, 'initdb')) ? describe : describe.skip;
// macOS: without a valid locale the postmaster exits at startup ("became multithreaded").
const pgEnv = { ...process.env, LC_ALL: 'C' };

pgDescribe('inbox card latest task (PostgreSQL)', () => {
  jest.setTimeout(30_000);
  let dir: string;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  const org = '00000000-0000-4000-8000-000000000001';
  const otherOrg = '00000000-0000-4000-8000-000000000009';
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const [leadA, leadB, leadC, leadD] = [101, 102, 103, 104].map(id);
  const [convA, convB, convC, convD] = [201, 202, 203, 204].map(id);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'inbox-task-pg-'));
    execFileSync(
      join(bin, 'initdb'),
      [
        '-D',
        join(dir, 'data'),
        '-A',
        'trust',
        '-U',
        'inbox_test',
        '--no-locale',
      ],
      { stdio: 'ignore', env: pgEnv },
    );
    execFileSync(
      join(bin, 'pg_ctl'),
      [
        '-D',
        join(dir, 'data'),
        '-l',
        join(dir, 'postgres.log'),
        '-o',
        `-k ${dir} -p 55744 -h ''`,
        '-w',
        'start',
      ],
      { stdio: 'ignore', env: pgEnv },
    );
    client = postgres({
      host: dir,
      port: 55744,
      username: 'inbox_test',
      database: 'postgres',
      max: 2,
    });
    await client.unsafe(`
      CREATE TYPE task_status AS ENUM ('todo','in_progress','done','blocked','skipped','on_hold');
      CREATE TABLE tasks(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        lead_id uuid,
        status task_status NOT NULL DEFAULT 'todo',
        created_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz,
        due_at timestamptz,
        deleted_at timestamptz
      );
      CREATE INDEX tasks_lead_idx ON tasks(lead_id);
      CREATE TYPE followup_status AS ENUM ('scheduled','sent','responded','completed','snoozed','cancelled');
      CREATE TABLE lead_followups(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL,
        lead_id uuid NOT NULL,
        status followup_status NOT NULL DEFAULT 'scheduled',
        subject text NOT NULL,
        due_at timestamptz NOT NULL
      );
      CREATE INDEX followups_lead_idx ON lead_followups(lead_id);`);
    db = drizzle(client);
  });

  afterAll(async () => {
    if (client) await client.end();
    if (dir) {
      try {
        execFileSync(
          join(bin, 'pg_ctl'),
          ['-D', join(dir, 'data'), '-m', 'fast', '-w', 'stop'],
          { stdio: 'ignore', env: pgEnv },
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  beforeEach(async () => {
    await client`TRUNCATE tasks, lead_followups`;
  });

  const add = (
    lead: string,
    status: string,
    createdAt: string,
    extra: { completedAt?: string; org?: string; deleted?: boolean } = {},
  ) => client`
    INSERT INTO tasks (organization_id, lead_id, status, created_at, completed_at, deleted_at)
    VALUES (${extra.org ?? org}, ${lead}, ${status}::task_status, ${createdAt},
      ${extra.completedAt ?? null}, ${extra.deleted ? createdAt : null})
    RETURNING id`;

  it('loads the whole page in one query and prefers open work over a newer closed task', async () => {
    const [olderOpen] = await add(leadA, 'todo', '2026-10-20T10:00:00Z');
    await add(leadA, 'done', '2026-10-26T10:00:00Z', {
      completedAt: '2026-10-26T11:00:00Z',
    });
    await add(leadB, 'done', '2026-10-24T10:00:00Z', {
      completedAt: '2026-10-24T12:00:00Z',
    });
    const [newestDone] = await add(leadB, 'done', '2026-10-25T10:00:00Z', {
      completedAt: '2026-10-25T09:30:00Z',
    });

    const execute = jest.fn((q: any) => db.execute(q));
    const map = await loadLatestLeadTasks({ execute }, org, [
      { conversationId: convA, leadId: leadA },
      { conversationId: convB, leadId: leadB },
      { conversationId: convC, leadId: leadC },
      { conversationId: convD, leadId: null },
    ]);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(map[convA]).toEqual({
      id: olderOpen.id,
      status: 'todo',
      createdAt: '2026-10-20T10:00:00.000Z',
      completedAt: null,
      dueAt: null,
    });
    expect(map[convB]).toMatchObject({
      id: newestDone.id,
      status: 'done',
      completedAt: '2026-10-25T09:30:00.000Z',
    });
    expect(map[convC]).toBeUndefined();
    expect(map[convD]).toBeUndefined();
  });

  it('ignores deleted tasks and other organisations', async () => {
    await add(leadA, 'todo', '2026-10-26T10:00:00Z', { deleted: true });
    await add(leadA, 'todo', '2026-10-26T10:00:00Z', { org: otherOrg });
    const [kept] = await add(leadA, 'skipped', '2026-10-21T10:00:00Z');
    await add(leadD, 'in_progress', '2026-10-26T10:00:00Z', { org: otherOrg });

    const map = await loadLatestLeadTasks(db as any, org, [
      { conversationId: convA, leadId: leadA },
      { conversationId: convD, leadId: leadD },
    ]);

    expect(map[convA]).toMatchObject({ id: kept.id, status: 'skipped' });
    expect(map[convD]).toBeUndefined();
  });

  it('runs no query when no chat on the page has a lead', async () => {
    const execute = jest.fn();
    await expect(
      loadLatestLeadTasks({ execute }, org, [
        { conversationId: convA, leadId: undefined },
      ]),
    ).resolves.toEqual({});
    expect(execute).not.toHaveBeenCalled();
  });

  const addFollowup = (
    lead: string,
    status: string,
    dueAt: string,
    o = org,
  ) => client`
    INSERT INTO lead_followups (organization_id, lead_id, status, subject, due_at)
    VALUES (${o}, ${lead}, ${status}::followup_status, ${'Call back ' + dueAt}, ${dueAt})
    RETURNING id`;

  it('picks the earliest upcoming follow-up per chat in one query', async () => {
    await addFollowup(leadA, 'scheduled', '2026-10-30T10:00:00Z');
    const [soonest] = await addFollowup(
      leadA,
      'snoozed',
      '2026-10-28T09:00:00Z',
    );
    await addFollowup(leadA, 'completed', '2026-10-27T09:00:00Z');
    await addFollowup(leadB, 'cancelled', '2026-10-28T09:00:00Z');
    await addFollowup(leadC, 'scheduled', '2026-10-28T09:00:00Z', otherOrg);

    const execute = jest.fn((q: any) => db.execute(q));
    const map = await loadNextLeadFollowups({ execute }, org, [
      { conversationId: convA, leadId: leadA },
      { conversationId: convB, leadId: leadB },
      { conversationId: convC, leadId: leadC },
    ]);

    expect(execute).toHaveBeenCalledTimes(1);
    expect(map[convA]).toEqual({
      id: soonest.id,
      status: 'snoozed',
      dueAt: '2026-10-28T09:00:00.000Z',
      subject: 'Call back 2026-10-28T09:00:00Z',
    });
    expect(map[convB]).toBeUndefined();
    expect(map[convC]).toBeUndefined();
  });
});
