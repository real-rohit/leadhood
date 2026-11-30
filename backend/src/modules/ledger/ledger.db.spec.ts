import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { LedgerService } from './ledger.service.js';
import { LedgerSettingsService } from './ledger-settings.service.js';
import { LedgerListeners } from './ledger.listeners.js';
import {
  appendMistakeToLedger,
  drainLedgerOutbox,
  enqueueLedgerEvent,
} from './ledger-outbox.util.js';

// Needs a DB with migration 0448 (LEDGER_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL, e.g. the local one
// on :5433). Writes only its own test orgs; deleting them at the end also proves the org cascade passes
// the append-only trigger.
const url =
  process.env.LEDGER_TEST_DATABASE_URL || process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('experience ledger (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const ledger = new LedgerService(database);
  const settings = new LedgerSettingsService(database);
  const listeners = new LedgerListeners(ledger, database);

  const orgOn = randomUUID(); // ledger enabled
  const orgOff = randomUUID(); // ledger off (default)
  const leadA = randomUUID();
  const leadB = randomUUID(); // in orgOff
  const convA = randomUUID();
  const owner = { organizationId: orgOn, userId: randomUUID(), role: 'owner' };

  const rowsFor = (org: string) =>
    client`SELECT event_type, payload, actor_kind, source_ref, dedupe_key, hash, lead_id FROM conversation_events WHERE organization_id = ${org} ORDER BY created_at`;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgOn}, ${'ledger-' + orgOn}, ${JSON.stringify({ ledger: { enabled: true } })}::text::jsonb),
      (${orgOff}, ${'ledger-' + orgOff}, '{}'::jsonb)`;
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${convA}, ${orgOn}, ${'+91' + Date.now()})`;
    await client`INSERT INTO leads (id, organization_id, name, conversation_id) VALUES
      (${leadA}, ${orgOn}, 'Ledger A', ${convA}), (${leadB}, ${orgOff}, 'Ledger B', NULL)`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgOn}, ${orgOff})`;
    const left =
      await client`SELECT count(*)::int AS n FROM conversation_events WHERE organization_id IN (${orgOn}, ${orgOff})`;
    expect(left[0].n).toBe(0);
    await client.end();
  });

  it('appends once per dedupe key and leaves the outbox empty', async () => {
    const e = {
      organizationId: orgOn,
      type: 'human_reply' as const,
      leadId: leadA,
      conversationId: convA,
      actorKind: 'staff' as const,
      sourceRef: 'messages:m-1',
      payload: { messageId: 'm-1', chars: 12 },
    };
    await ledger.append(e);
    await ledger.append(e);
    const rows = (await rowsFor(orgOn)).filter(
      (r) => r.event_type === 'human_reply',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toBe('human_reply:messages:m-1');
    expect(rows[0].hash).toMatch(/^[0-9a-f]{64}$/);
    const outbox =
      await client`SELECT count(*)::int AS n FROM ledger_outbox WHERE organization_id = ${orgOn}`;
    expect(outbox[0].n).toBe(0);
  });

  it('blocks UPDATE, DELETE and TRUNCATE on the ledger', async () => {
    await expect(
      client`UPDATE conversation_events SET payload = '{}'::jsonb WHERE organization_id = ${orgOn}`,
    ).rejects.toThrow(/append-only/);
    await expect(
      client`DELETE FROM conversation_events WHERE organization_id = ${orgOn}`,
    ).rejects.toThrow(/append-only/);
    await expect(client`TRUNCATE conversation_events`).rejects.toThrow(
      /append-only/,
    );
  });

  it('a queued event survives a crash before delivery and the drain job delivers it', async () => {
    const id = await enqueueLedgerEvent(db, {
      organizationId: orgOn,
      type: 'outcome',
      leadId: leadA,
      sourceRef: 'proforma_invoices:p-1',
      payload: { kind: 'proforma_sent' },
    });
    expect(id).toBeTruthy();
    // "crash": nothing delivered it. It is in the outbox, not yet in the ledger.
    expect(
      (await rowsFor(orgOn)).some(
        (r) => r.source_ref === 'proforma_invoices:p-1',
      ),
    ).toBe(false);
    const r = await drainLedgerOutbox(db, { minAgeMs: 0 });
    expect(r.delivered).toBeGreaterThanOrEqual(1);
    expect(
      (await rowsFor(orgOn)).filter(
        (x) => x.source_ref === 'proforma_invoices:p-1',
      ),
    ).toHaveLength(1);
  });

  it('an event queued in a transaction that rolls back is never written', async () => {
    await db
      .transaction(async (tx) => {
        await enqueueLedgerEvent(tx, {
          organizationId: orgOn,
          type: 'outcome',
          sourceRef: 'leads:rolled-back',
          payload: {},
        });
        throw new Error('rollback');
      })
      .catch(() => undefined);
    await drainLedgerOutbox(db, { minAgeMs: 0 });
    expect(
      (await rowsFor(orgOn)).some((r) => r.source_ref === 'leads:rolled-back'),
    ).toBe(false);
  });

  it('ledger off: new event types are not written and message events keep their old payload', async () => {
    await ledger.append({
      organizationId: orgOff,
      type: 'human_reply',
      leadId: leadB,
      sourceRef: 'messages:x',
      payload: {},
    });
    await ledger.append({
      organizationId: orgOff,
      type: 'inbound_message',
      actorKind: 'customer',
      payload: { chars: 5 },
      legacyPayload: { content: 'hello', channel: 'whatsapp', contactId: 'c1' },
    });
    const rows = await rowsFor(orgOff);
    expect(rows.map((r) => r.event_type)).toEqual(['inbound_message']);
    expect(rows[0].payload).toEqual({
      content: 'hello',
      channel: 'whatsapp',
      contactId: 'c1',
    });
  });

  it('ledger on: message events hold references, not the text', async () => {
    await ledger.append({
      organizationId: orgOn,
      type: 'inbound_message',
      conversationId: convA,
      actorKind: 'customer',
      payload: { chars: 5 },
      legacyPayload: { content: 'hello' },
    });
    const row = (await rowsFor(orgOn)).find(
      (r) => r.event_type === 'inbound_message',
    );
    expect(row?.payload).toEqual({ chars: 5 });
  });

  it('timeline: org-scoped, includes the chat events, hash checked, filters work', async () => {
    const t = await ledger.timeline(owner, leadA);
    expect(t.ledgerOn).toBe(true);
    const types = t.items.map((i) => i.type);
    expect(types).toEqual(
      expect.arrayContaining(['human_reply', 'outcome', 'inbound_message']),
    );
    expect(t.items.every((i) => i.hashOk === true)).toBe(true);
    const only = await ledger.timeline(owner, leadA, {
      types: ['human_reply'],
    });
    expect(only.items.map((i) => i.type)).toEqual(['human_reply']);
    const byCustomer = await ledger.timeline(owner, leadA, {
      actorKinds: ['customer'],
    });
    expect(byCustomer.items.every((i) => i.actorKind === 'customer')).toBe(
      true,
    );
  });

  it('tenant isolation: another org cannot read the lead; an agent cannot read an unassigned lead', async () => {
    await expect(
      ledger.timeline(
        { organizationId: orgOff, userId: owner.userId, role: 'owner' },
        leadA,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      ledger.timeline(
        { organizationId: orgOn, userId: randomUUID(), role: 'agent' },
        leadA,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('listeners: a team reply becomes human_reply; the AI escalation a handoff', async () => {
    const messageId = randomUUID();
    await listeners.onTeamOutbound({
      organizationId: orgOn,
      conversationId: convA,
      leadId: leadA,
      userId: null,
      messageId,
      content: 'Sending the price now',
      at: new Date().toISOString(),
    });
    await listeners.onHandoff({
      organizationId: orgOn,
      conversationId: convA,
      leadId: leadA,
      assignedUserId: null,
      reason: 'Customer wants a bigger discount',
      category: 'pricing',
      source: 'bot',
      taskId: null,
    });
    const rows = await rowsFor(orgOn);
    const reply = rows.find(
      (r) =>
        r.event_type === 'human_reply' &&
        r.source_ref === `messages:${messageId}`,
    );
    expect(reply?.payload).toMatchObject({ messageId, chars: 21 });
    expect(JSON.stringify(reply?.payload)).not.toContain('Sending the price');
    expect(rows.find((r) => r.event_type === 'handoff')?.actor_kind).toBe('ai');
  });

  it('AI mistakes become guard_hit / owner_correction pointing at the mistake row', async () => {
    const m1 = randomUUID();
    const m2 = randomUUID();
    await appendMistakeToLedger(db, {
      id: m1,
      organizationId: orgOn,
      source: 'validate_block',
    });
    await appendMistakeToLedger(db, {
      id: m2,
      organizationId: orgOn,
      source: 'agent_takeover',
    });
    await appendMistakeToLedger(db, {
      id: randomUUID(),
      organizationId: orgOn,
      source: 'galti_zero',
    });
    const rows = await rowsFor(orgOn);
    expect(
      rows.find((r) => r.source_ref === `ai_mistakes:${m1}`)?.event_type,
    ).toBe('guard_hit');
    expect(
      rows.find((r) => r.source_ref === `ai_mistakes:${m2}`)?.event_type,
    ).toBe('owner_correction');
    expect(
      rows.filter((r) => String(r.source_ref).startsWith('ai_mistakes:')),
    ).toHaveLength(2);
  });

  it('a hard-deleted lead leaves a tombstone and its events lose only the link', async () => {
    await client`DELETE FROM leads WHERE id = ${leadA}`;
    const rows = await rowsFor(orgOn);
    expect(rows.some((r) => r.lead_id === leadA)).toBe(false);
    const tomb = rows.find((r) => r.event_type === 'tombstone');
    expect(tomb?.payload).toEqual({ table: 'leads', id: leadA });
  });

  it('settings: off by default, 24 months, owner / admin only, bounds checked', async () => {
    expect(await settings.get(orgOff)).toEqual({
      enabled: false,
      retentionMonths: 24,
      archiveEnabled: false,
    });
    await expect(
      settings.update(orgOff, 'agent', { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(orgOff, 'owner', { retentionMonths: 3 }),
    ).rejects.toThrow(/6 to 120/);
    const next = await settings.update(orgOff, 'owner', {
      retentionMonths: 36,
    });
    expect(next).toEqual({
      enabled: false,
      retentionMonths: 36,
      archiveEnabled: false,
    });
  });
});
