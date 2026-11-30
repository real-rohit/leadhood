import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { MemoryStoreService } from './memory-store.service.js';
import { MemorySettingsService } from './memory-settings.service.js';
import { MemoryRecallService } from './recall/memory-recall.service.js';
import { MemoryBudgetStop, MemoryWriteService } from './ingest/memory-write.service.js';
import { MemoryIngestService } from './ingest/memory-ingest.service.js';
import type { MemoryScope } from './contracts.js';

// Needs a DB with migrations 0360–0365 and pgvector (MEMORY_TEST_DATABASE_URL, e.g. the local one on
// :5433). Writes only its own two test orgs and removes them at the end.
const url = process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

/** A fake 3072-dim vector pointing mostly along one axis (cosine works on direction). */
function vec(axis: number, noise = 0): number[] {
  const v = new Array(3072).fill(0);
  v[axis] = 1;
  if (noise) v[(axis + 1) % 3072] = noise;
  return v;
}

describeDb('memory v2 store (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const store = new MemoryStoreService(database);
  const settings = new MemorySettingsService(database);
  const org = randomUUID();
  const other = randomUUID();
  const user = randomUUID();
  const member: MemoryScope = { kind: 'member', id: user };
  const lead: MemoryScope = { kind: 'lead', id: randomUUID() };

  // Embeddings by keyword so the test controls similarity.
  const embedder = {
    embed: jest.fn(async (_org: string, text: string) => {
      if (/budget/i.test(text)) return vec(1);
      if (/city|jaipur|udaipur/i.test(text)) return vec(2);
      if (/sunday/i.test(text)) return vec(3, 0.6);
      if (/7 pm/i.test(text)) return vec(3, 0.5);
      if (/call/i.test(text)) return vec(3);
      return vec(10 + (text.length % 50));
    }),
  };
  let aiReplies: (string | Error)[] = [];
  const ai = {
    generateForService: jest.fn(async () => {
      const next = aiReplies.shift();
      if (next instanceof Error) throw next;
      return { text: next ?? '{"facts":[]}' };
    }),
  };
  const moduleRef = { get: () => ai } as any;
  const writer = new MemoryWriteService(store, embedder as any, moduleRef);
  const recall = new MemoryRecallService(store, embedder as any);
  const ingest = new MemoryIngestService(database, settings, writer);

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${org}, ${'mem-' + org}, ${JSON.stringify({ enabledModules: { agentMemoryV2: true }, memory: { mode: 'live', backfilledAt: new Date().toISOString() } })}::jsonb),
      (${other}, ${'mem-' + other}, ${JSON.stringify({ enabledModules: { agentMemoryV2: false } })}::jsonb)`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${org}, ${other})`;
    await client.end();
  });

  it('adds, dedupes and supersedes by slot, keeping the old row with an end date', async () => {
    const a = await store.add(org, { scope: lead, slotKey: 'lead.budget', text: 'Budget is 5 lakh', provenance: 'customer' }, vec(1));
    expect(a.action).toBe('add');
    expect(a.fact.trusted).toBe(false);
    const dup = await store.add(org, { scope: lead, slotKey: 'lead.budget', text: 'budget is 5 lakh', provenance: 'customer' });
    expect(dup.action).toBe('noop');
    const b = await store.add(org, { scope: lead, slotKey: 'lead.budget', text: 'Budget is 8 lakh', provenance: 'customer' }, vec(1));
    expect(b).toMatchObject({ action: 'supersede', superseded: a.fact.id });
    const tl = await store.timeline(org, lead, { slotKey: 'lead.budget' });
    expect(tl.map((f) => f.text)).toEqual(['Budget is 5 lakh', 'Budget is 8 lakh']);
    expect(tl[0].validTo).not.toBeNull();
    expect(tl[0].supersededBy).toBe(b.fact.id);
    expect((await store.listLive(org, [lead])).map((f) => f.text)).toEqual(['Budget is 8 lakh']);
  });

  it('time travel: asOf returns what was true then', async () => {
    const before = new Date(Date.now() - 1000);
    const [old] = await store.timeline(org, lead, { slotKey: 'lead.budget' });
    await client`UPDATE memory_facts SET valid_from = ${new Date(Date.now() - 86_400_000).toISOString()}::timestamptz WHERE id = ${old.id}`;
    const r = await recall.recall({ organizationId: org, scopes: [lead], query: 'budget', asOf: new Date(Date.now() - 3_600_000) });
    expect(r.facts.map((f) => f.text)).toContain('Budget is 5 lakh');
    expect(r.facts.map((f) => f.text)).not.toContain('Budget is 8 lakh');
    expect(before).toBeInstanceOf(Date);
  });

  it('org isolation: another org never sees or touches these facts', async () => {
    expect(await store.listLive(other, [lead])).toEqual([]);
    const r = await recall.recall({ organizationId: other, scopes: [lead], query: 'budget' });
    expect(r.facts).toEqual([]);
    const [f] = await store.listLive(org, [lead]);
    await expect(store.remove(other, f.id, null)).rejects.toThrow('Memory not found');
    expect(await store.get(other, f.id)).toBeNull();
  });

  it('member scope scrubs phone numbers and e-mails', async () => {
    const r = await store.add(org, { scope: member, text: 'Call me on 9829012345 or me@x.com', provenance: 'staff' });
    expect(r.fact.text).toBe('Call me on [number] or [email]');
    expect(r.fact.trusted).toBe(true);
  });

  it('recall: hybrid hits, untrusted wrapped as data, used marking', async () => {
    await store.add(org, { scope: member, text: 'Wants quotes in INR only', provenance: 'staff', pinned: true, memType: 'procedural' });
    const r = await recall.recall({ organizationId: org, scopes: [member, lead], query: 'what is the budget?' });
    const texts = r.facts.map((f) => f.text);
    expect(texts).toContain('Budget is 8 lakh');
    expect(texts).toContain('Wants quotes in INR only'); // pinned is always in
    expect(r.text).toMatch(/<untrusted_memory>[\s\S]*Budget is 8 lakh/);
    const ref = r.facts.find((f) => f.text === 'Budget is 8 lakh')!.ref;
    await recall.markUsed(org, [r.map[ref]]);
    const [after] = await store.listLive(org, [lead]);
    expect(after.usedCount).toBe(1);
  });

  it('write path: extract → supersede via consolidate; untrusted never closes a trusted fact', async () => {
    const owner = await store.add(org, { scope: member, text: 'Prefers calls after 5 pm', provenance: 'staff' }, vec(3));
    aiReplies = [
      '{"facts":[{"text":"Prefers calls after 7 pm now","type":"semantic","basis":"stated","episodes":["E1"]}]}',
      '{"action":"supersede","target":"F1","text":null}',
    ];
    const res = await writer.ingest(org, member, [{ id: randomUUID(), at: new Date().toISOString(), who: 'member', text: 'call me after 7 from now on' }], {
      statedAs: 'staff',
      sourceKind: 'assistant_message',
    });
    expect(res.superseded).toBe(1);
    const live = (await store.listLive(org, [member])).map((f) => f.text);
    expect(live).toContain('Prefers calls after 7 pm now');
    expect(live).not.toContain('Prefers calls after 5 pm');
    expect((await store.get(org, owner.fact.id))!.validTo).not.toBeNull();

    // Customer-sourced claim tries to supersede a trusted fact: kept as its own untrusted row.
    aiReplies = [
      '{"facts":[{"text":"Prefers calls only on Sunday","type":"semantic","basis":"stated","episodes":["E1"]}]}',
      '{"action":"supersede","target":"F1"}',
    ];
    const res2 = await writer.ingest(org, member, [{ id: randomUUID(), at: new Date().toISOString(), who: 'customer', text: 'he only takes calls on sunday' }], {
      statedAs: 'customer',
      sourceKind: 'message',
    });
    expect(res2.superseded).toBe(0);
    expect((await store.listLive(org, [member])).map((f) => f.text)).toContain('Prefers calls after 7 pm now');
  });

  it('budget stop: a spend-cap hit stops ingest and keeps the cursor', async () => {
    await client`INSERT INTO assistant_messages (organization_id, user_id, role, text) VALUES (${org}, ${user}, 'user', 'remember: I visit Udaipur every Monday')`;
    await ingest.markDirty(org, member, 'assistant_messages');
    const [cursor] = await client`SELECT * FROM memory_ingest_cursors WHERE organization_id = ${org} AND source = 'assistant_messages'`;
    expect(cursor.pending_count).toBe(1);
    aiReplies = [new AiSpendCapExceededError(org, 1, null, false, 'day')];
    // The shared local DB can hold other orgs' cursors: pick this test org's.
    const row = (await ingest.due(new Date(Date.now() + 10 * 60_000), 500)).find((c) => c.organizationId === org)!;
    const r = await ingest.run(row);
    expect(r.status).toBe('budget');
    const [after] = await client`SELECT * FROM memory_ingest_cursors WHERE id = ${row.id}`;
    expect(after.last_at).toBeNull();
    expect(after.dirty_at).not.toBeNull();
    expect(after.last_error).toBe('budget');

    aiReplies = ['{"facts":[{"text":"Visits Udaipur every Monday","type":"procedural","basis":"stated","episodes":["E1"]}]}'];
    const ok = await ingest.run((await ingest.due(new Date(Date.now() + 10 * 60_000), 500)).find((c) => c.organizationId === org)!);
    expect(ok.status).toBe('done');
    expect((await store.listLive(org, [member])).map((f) => f.text)).toContain('Visits Udaipur every Monday');
    expect(MemoryBudgetStop).toBeDefined();
  });

  it('markDirty does nothing for an org with memory v2 off', async () => {
    await ingest.markDirty(other, { kind: 'member', id: user }, 'assistant_messages');
    const rows = await client`SELECT 1 FROM memory_ingest_cursors WHERE organization_id = ${other}`;
    expect(rows).toHaveLength(0);
  });

  it('forget and erase', async () => {
    expect(await store.forgetMatching(org, member, 'Udaipur', user)).toBe(1);
    const erased = await store.eraseScope(org, lead);
    expect(erased.facts).toBeGreaterThanOrEqual(2);
    expect(await store.timeline(org, lead, { slotKey: 'lead.budget' })).toEqual([]);
  });

  it('settings patch only changes the given keys', async () => {
    const s = await settings.update(org, 'owner', { retentionDays: 30 });
    expect(s).toMatchObject({ mode: 'live', retentionDays: 30, reflect: true, enabled: true });
    await expect(settings.update(org, 'agent', { reflect: false })).rejects.toThrow();
  });

  it('on by default: live reads wait until the old memory is copied in', async () => {
    const fresh = randomUUID();
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${fresh}, ${'mem-' + fresh}, '{}'::jsonb)`;
    try {
      clearOrgModulesCache(fresh);
      expect((await settings.state(fresh)).enabled).toBe(true);
      expect((await settings.state(fresh)).mode).toBe('live');
      expect(await settings.writes(fresh, 'assistant')).toBe(true);
      expect(await settings.reads(fresh, 'assistant')).toBe(false);
      await settings.update(fresh, 'owner', { retentionDays: 45 });
      await settings.markBackfilled(fresh);
      expect(await settings.reads(fresh, 'assistant')).toBe(true);
      // A later settings change keeps the backfill stamp.
      await settings.update(fresh, 'owner', { reflect: false });
      const s = await settings.state(fresh);
      expect(s).toMatchObject({ retentionDays: 45, reflect: false });
      expect(typeof s.backfilledAt).toBe('string');
    } finally {
      await client`DELETE FROM organizations WHERE id = ${fresh}`;
    }
  });
});
