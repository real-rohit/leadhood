import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { PersonalTaskRemindersService } from '../personal-task-reminders.service.js';

// An isolated local PostgreSQL cluster; no configured app DB or live data is touched.
const bin = process.env.PG_TEST_BIN || '/opt/homebrew/bin';
const pgDescribe = existsSync(join(bin, 'initdb')) ? describe : describe.skip;
// macOS: without a valid locale the postmaster exits at startup ("became multithreaded").
const pgEnv = { ...process.env, LC_ALL: 'C' };
pgDescribe('server personal reminders (PostgreSQL)', () => {
  jest.setTimeout(30_000);
  let dir: string;
  let client: ReturnType<typeof postgres>;
  let service: PersonalTaskRemindersService;
  let db: ReturnType<typeof drizzle>;
  const fcm = { sendToUser: jest.fn() };
  const realtime = { emitToOrganization: jest.fn(), emitToUser: jest.fn() };
  const org = '00000000-0000-4000-8000-000000000001';
  const user = '00000000-0000-4000-8000-000000000002';
  const other = '00000000-0000-4000-8000-000000000003';
  const dueAt = () => new Date(Date.now() - 5000).toISOString();
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'reminder-pg-'));
    execFileSync(
      join(bin, 'initdb'),
      [
        '-D',
        join(dir, 'data'),
        '-A',
        'trust',
        '-U',
        'reminder_test',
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
        `-k ${dir} -p 55743 -h ''`,
        '-w',
        'start',
      ],
      { stdio: 'ignore', env: pgEnv },
    );
    client = postgres({
      host: dir,
      port: 55743,
      username: 'reminder_test',
      database: 'postgres',
      max: 5,
    });
    await client.unsafe(`CREATE TABLE organizations(id uuid PRIMARY KEY);
      CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE conversations(id uuid PRIMARY KEY, organization_id uuid NOT NULL, assigned_user_id uuid, deleted_at timestamptz);
      CREATE TYPE notification_type AS ENUM ('workflow_alert','lead_assigned','message_received','task_due','ai_spend_cap_exceeded');
      CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
        user_id uuid NOT NULL, title varchar(255) NOT NULL, content varchar(1000) NOT NULL,
        type notification_type NOT NULL, metadata jsonb NOT NULL DEFAULT '{}', read_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);`);
    const migration = readFileSync(
      join(
        process.cwd(),
        'src/core/database/migrations/0141_personal_task_reminders.sql',
      ),
      'utf8',
    );
    await client.unsafe(migration);
    await client.unsafe(migration); // Reapplication is safe.
    await client`INSERT INTO organizations VALUES (${org})`;
    await client`INSERT INTO users VALUES (${user}), (${other})`;
    await client`INSERT INTO conversations VALUES
      ('00000000-0000-4000-8000-000000000004', ${org}, ${user}, null),
      ('00000000-0000-4000-8000-000000000005', ${org}, ${other}, null)`;
    db = drizzle(client);
    service = new PersonalTaskRemindersService(
      { db } as any,
      fcm as any,
      realtime as any,
    );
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
    await client`TRUNCATE personal_task_reminders, notifications`;
    fcm.sendToUser.mockReset().mockResolvedValue({ sent: 1, failed: 0 });
    realtime.emitToOrganization.mockReset();
    realtime.emitToUser.mockReset();
  });
  const save = (key: string, at = dueAt()) =>
    service.create(org, user, 'agent', {
      clientId: key,
      ownerUserId: user,
      title: 'Call supplier',
      dueAt: at,
    });

  it('retries a client migration without duplicating or reviving deleted reminders', async () => {
    const one = await save('legacy-1');
    expect((await save('legacy-1')).id).toBe(one.id);
    expect(await service.list(org, other)).toEqual([]);
    await service.remove(org, other, one.id);
    expect(await service.list(org, user)).toHaveLength(1);
    await service.remove(org, user, one.id);
    expect((await save('legacy-1')).status).toBe('done');
    expect(await service.list(org, user)).toEqual([]);
  });
  it('creates one durable notification and push across replicas/restarts', async () => {
    await save('due-1');
    const restarted = new PersonalTaskRemindersService(
      { db } as any,
      fcm as any,
      realtime as any,
    );
    await Promise.all([service.processDue(), restarted.processDue()]);
    await restarted.processDue();
    expect(await client`SELECT * FROM notifications`).toHaveLength(1);
    expect(fcm.sendToUser).toHaveBeenCalledTimes(1);
    expect(fcm.sendToUser.mock.calls[0][0]).toBe(user);
  });
  it('leaves future/cancelled reminders quiet', async () => {
    await save('future', new Date(Date.now() + 3600000).toISOString());
    const cancelled = await save('cancelled');
    await service.remove(org, user, cancelled.id);
    await service.processDue();
    expect(await client`SELECT * FROM notifications`).toHaveLength(0);
    expect(fcm.sendToUser).not.toHaveBeenCalled();
  });
  it('retries unavailable push without creating duplicate notification rows', async () => {
    fcm.sendToUser.mockResolvedValueOnce({ sent: 0, failed: 1 });
    await save('retry');
    await service.processDue();
    expect(
      (await client`SELECT push_delivered_at FROM personal_task_reminders`)[0]
        .push_delivered_at,
    ).toBeNull();
    await client`UPDATE personal_task_reminders SET next_push_at = now() - interval '1 second'`;
    await service.processDue();
    expect(await client`SELECT * FROM notifications`).toHaveLength(1);
    expect(fcm.sendToUser).toHaveBeenCalledTimes(2);
    expect(
      (await client`SELECT push_delivered_at FROM personal_task_reminders`)[0]
        .push_delivered_at,
    ).not.toBeNull();
  });
  it('rejects account-switch and invalid date before saving', async () => {
    await expect(
      service.create(org, other, 'agent', {
        ownerUserId: user,
        clientId: 'x',
        title: 'x',
        dueAt: dueAt(),
      }),
    ).rejects.toThrow('Account changed');
    await expect(save('invalid', 'not-a-date')).rejects.toThrow(
      'Valid clientId',
    );
    expect(await client`SELECT * FROM personal_task_reminders`).toHaveLength(0);
  });
  it('batches a backlog without dropping due reminders', async () => {
    for (let i = 0; i < 65; i++) await save(`due-${i}`);
    for (let i = 0; i < 4; i++) await service.processDue();
    expect(await client`SELECT * FROM notifications`).toHaveLength(65);
    expect(fcm.sendToUser).toHaveBeenCalledTimes(65);
  });
  it('requires ownership of a linked conversation', async () => {
    const body = {
      clientId: 'linked',
      title: 'Call',
      dueAt: dueAt(),
      conversationId: '00000000-0000-4000-8000-000000000005',
    };
    await expect(service.create(org, user, 'agent', body)).rejects.toThrow(
      'Chat is not accessible',
    );
    const row = await service.create(org, user, 'agent', {
      ...body,
      conversationId: '00000000-0000-4000-8000-000000000004',
    });
    expect(row.conversationId).toBe('00000000-0000-4000-8000-000000000004');
  });
  it('rolls back due status if notification persistence fails, then recovers', async () => {
    await save('rollback');
    await client.unsafe(
      "ALTER TABLE notifications ADD CONSTRAINT reject_test CHECK (content <> 'Call supplier')",
    );
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => {});
    try {
      await service.processDue();
      expect(
        (await client`SELECT notified_at FROM personal_task_reminders`)[0]
          .notified_at,
      ).toBeNull();
      expect(await client`SELECT * FROM notifications`).toHaveLength(0);
      await client.unsafe(
        'ALTER TABLE notifications DROP CONSTRAINT reject_test',
      );
      await service.processDue();
      expect(await client`SELECT * FROM notifications`).toHaveLength(1);
    } finally {
      error.mockRestore();
    }
  });
  it('does not retry push after cancellation', async () => {
    fcm.sendToUser.mockResolvedValueOnce({ sent: 0, failed: 1 });
    const row = await save('cancel-push');
    await service.processDue();
    await service.remove(org, user, row.id);
    await client`UPDATE personal_task_reminders SET next_push_at = now() - interval '1 second'`;
    await service.processDue();
    expect(fcm.sendToUser).toHaveBeenCalledTimes(1);
  });
});
