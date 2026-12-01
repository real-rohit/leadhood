import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { AiSpendCapExceededError } from '../../ai/utils/ai-spend-cap.util.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { AiAgentService } from '../../ai/services/ai-agent.service.js';
import { AssistantMemoryService } from '../../assistant/assistant-memory.service.js';
import { MemoryService as EmployeeMemoryService } from '../../ai-employees/memory/memory.service.js';
import { ErasureService } from '../../ai-employees/erasure/erasure.service.js';
import { MemoryStoreService } from '../memory-store.service.js';
import { MemorySettingsService } from '../memory-settings.service.js';
import { MemoryRecallService } from '../recall/memory-recall.service.js';
import { MemoryWriteService } from '../ingest/memory-write.service.js';
import { MemoryIngestService } from '../ingest/memory-ingest.service.js';
import { MemoryBridge } from './memory-bridge.js';
import { LEGACY_TABLES } from './legacy-map.js';

// WS4 + WS8: the adapters against a real database (MEMORY_TEST_DATABASE_URL, migrations 0360–0365,
// pgvector). Three orgs: memory v2 off, shadow and live. Writes only its own orgs and removes them.
const url = process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('memory v2 adapters (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;

  const offOrg = randomUUID();
  const shadowOrg = randomUUID();
  const liveOrg = randomUUID();
  const user = randomUUID();
  const owner = randomUUID();
  const visibleLead = randomUUID();
  const hiddenLead = randomUUID();

  // Memory services (real), the AI and the embedder (fakes: no key, no network).
  const store = new MemoryStoreService(database);
  const settings = new MemorySettingsService(database);
  const embedder = { embed: jest.fn(async () => null) };
  let aiReplies: (string | Error)[] = [];
  const ai = {
    generateForService: jest.fn(async () => {
      const next = aiReplies.shift();
      if (next instanceof Error) throw next;
      return { text: next ?? '{"facts":[]}' };
    }),
  };
  const registry = new Map<unknown, unknown>();
  const moduleRef = {
    get: (cls: unknown) => {
      if (!registry.has(cls)) throw new Error('not in graph');
      return registry.get(cls);
    },
  } as any;
  const writer = new MemoryWriteService(store, embedder as any, moduleRef);
  const recall = new MemoryRecallService(store, embedder as any);
  const ingest = new MemoryIngestService(database, settings, writer);
  registry.set(MemoryStoreService, store);
  registry.set(MemorySettingsService, settings);
  registry.set(MemoryRecallService, recall);
  registry.set(MemoryIngestService, ingest);
  registry.set(MemoryWriteService, writer);
  registry.set(AiCoreService, ai);

  // AI Agent memory with fake collaborators (the member sees only `visibleLead`).
  const redis = {
    get: async () => null,
    set: async () => 'OK',
    getClient: () => ({ incr: async () => 1 }),
  };
  const context = {
    languageOf: async () => 'english',
    userNames: async () => new Map<string, string>(),
    member: async () => ({ role: 'agent' }),
    leadOwners: async (_org: string, ids: string[]) => new Map(ids.filter((id) => id === visibleLead).map((id) => [id, user])),
    members: async () => [
      { userId: user, role: 'agent', name: 'Agent' },
      { userId: owner, role: 'owner', name: 'Owner' },
    ],
    teams: async () => [],
  };
  const directives = { directiveLeadIds: async () => [] };
  const leads = { addNote: async () => undefined };
  const assistant = new AssistantMemoryService(database, ai as any, redis as any, context as any, directives as any, leads as any, moduleRef);
  // Owner viewer: sees every lead (director), so lead visibility does not depend on team scope SQL.
  const asOwnerOf = (organizationId: string) => ({ organizationId, userId: owner, role: 'owner' });
  const member = (organizationId: string) => ({ organizationId, userId: user, role: 'owner' });

  const employees = new EmployeeMemoryService(database, moduleRef);
  const employeeIds: Record<string, string> = {};

  const factsOf = (org: string) => client`SELECT * FROM memory_facts WHERE organization_id = ${org} ORDER BY created_at`;

  beforeAll(async () => {
    const on = (mode: string) =>
      JSON.stringify({ enabledModules: { agentMemoryV2: true }, memory: { mode, backfilledAt: new Date().toISOString() } });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${offOrg}, ${'mem-off-' + offOrg}, ${JSON.stringify({ enabledModules: { agentMemoryV2: false } })}::jsonb),
      (${shadowOrg}, ${'mem-sh-' + shadowOrg}, ${on('shadow')}::jsonb),
      (${liveOrg}, ${'mem-live-' + liveOrg}, ${on('live')}::jsonb)`;
    for (const org of [offOrg, shadowOrg, liveOrg]) {
      const [e] = await client`INSERT INTO ai_employees (organization_id, name, created_by) VALUES (${org}, 'Riya', ${owner}) RETURNING id`;
      employeeIds[org] = e.id;
    }
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${offOrg}, ${shadowOrg}, ${liveOrg})`;
    await client.end();
  });

  describe('flag off: nothing changes at all', () => {
    it('AI Agent writes, reads and marks only the old store', async () => {
      const r = await assistant.remember(member(offOrg), 'Sends quotes before noon', { kind: 'habit' });
      await assistant.noteMemberTurn(member(offOrg));
      const prompt = await assistant.forPromptNumbered(member(offOrg), { query: 'quotes' });
      expect(prompt.text).toContain('Sends quotes before noon');
      expect(Object.values(prompt.map)).toEqual([r.id]);
      await assistant.markUsed(offOrg, [r.id!]);
      const [item] = await client`SELECT used_count FROM assistant_memory_items WHERE id = ${r.id!}`;
      expect(item.used_count).toBe(1);
      expect(await factsOf(offOrg)).toHaveLength(0);
      expect(await client`SELECT 1 FROM memory_ingest_cursors WHERE organization_id = ${offOrg}`).toHaveLength(0);
    });

    it('AI Employees and the reply AI write nothing to memory v2', async () => {
      await employees.add({ organizationId: offOrg, employeeId: employeeIds[offOrg], layer: 'job', text: 'Call new leads within 1 hour', provenance: 'owner', by: { kind: 'human', userId: owner } });
      expect(await employees.forPrompt(offOrg, employeeIds[offOrg])).toContain('Call new leads within 1 hour');
      const reply = Object.create(AiAgentService.prototype) as any;
      reply.memoryV2 = new MemoryBridge(moduleRef);
      expect(await reply.replyMemoryNotes(offOrg, visibleLead, 'price')).toBe('');
      expect(await factsOf(offOrg)).toHaveLength(0);
    });
  });

  describe('shadow: mirror writes, prompts still read the old stores', () => {
    let itemId = '';

    it('remember mirrors with provenance from the source and a lead link', async () => {
      const r = await assistant.remember(member(shadowOrg), 'Customer wants Makrana white for the hall', { kind: 'customer', leadId: visibleLead });
      itemId = r.id!;
      const [f] = await factsOf(shadowOrg);
      expect(f).toMatchObject({ scope_kind: 'member', scope_id: user, provenance: 'staff', trusted: true, mem_type: 'semantic' });
      expect(f.source_refs).toEqual(expect.arrayContaining([{ kind: 'legacy', table: LEGACY_TABLES.assistant, id: itemId }]));
      const links = await client`SELECT entity_kind, entity_id FROM memory_links WHERE from_fact = ${f.id}`;
      expect(links).toEqual([{ entity_kind: 'lead', entity_id: visibleLead }]);
    });

    it('an owner adding on the Brain page is an owner fact; edit, delete and restore follow', async () => {
      const added = await assistant.add(asOwnerOf(shadowOrg) as any, user, { text: 'Never offer more than 5% discount', kind: 'rule' });
      const fact = await store.findByLegacy(shadowOrg, LEGACY_TABLES.assistant, added.id);
      expect(fact).toMatchObject({ provenance: 'owner', trusted: true, pinned: true, memType: 'procedural' });

      await assistant.update(asOwnerOf(shadowOrg) as any, user, itemId, { text: 'Customer wants Makrana white for the hall and stairs' });
      expect((await store.findByLegacy(shadowOrg, LEGACY_TABLES.assistant, itemId))!.text).toBe('Customer wants Makrana white for the hall and stairs');

      await assistant.remove(asOwnerOf(shadowOrg) as any, user, itemId);
      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.assistant, itemId)).toBeNull();
      await assistant.restore(asOwnerOf(shadowOrg) as any, user, itemId);
      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.assistant, itemId)).not.toBeNull();
    });

    it('the prompt is the old one; used marks reach both stores; a turn marks the scope dirty', async () => {
      const prompt = await assistant.forPromptNumbered(member(shadowOrg), { query: 'Makrana' });
      expect(prompt.text).toContain('Things to remember');
      expect(Object.values(prompt.map)).toContain(itemId);
      await assistant.markUsed(shadowOrg, [itemId]);
      expect((await store.findByLegacy(shadowOrg, LEGACY_TABLES.assistant, itemId))!.usedCount).toBe(1);
      await assistant.noteMemberTurn(member(shadowOrg));
      const [c] = await client`SELECT scope_kind, source, pending_count FROM memory_ingest_cursors WHERE organization_id = ${shadowOrg}`;
      expect(c).toMatchObject({ scope_kind: 'member', source: 'assistant_messages', pending_count: 1 });
    });

    it('AI Employees: owner job is trusted, the lead layer never is, Trust this makes an owner fact', async () => {
      const emp = employeeIds[shadowOrg];
      const by = { kind: 'human' as const, userId: owner };
      const job = await employees.add({ organizationId: shadowOrg, employeeId: emp, layer: 'job', text: 'Follow up quotes after 2 days', provenance: 'owner', by });
      const lead = await employees.add({ organizationId: shadowOrg, employeeId: emp, layer: 'lead', subjectId: visibleLead, text: 'Owner says this buyer pays on time', provenance: 'owner', by });
      const person = await employees.add({ organizationId: shadowOrg, employeeId: emp, layer: 'person', text: 'Ramesh handles Jaipur', provenance: 'self', by: { kind: 'employee' as any } });

      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.employee, job.id)).toMatchObject({ scope: { kind: 'employee', id: emp }, provenance: 'owner', trusted: true, memType: 'procedural' });
      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.employee, lead.id)).toMatchObject({ scope: { kind: 'lead', id: visibleLead }, trusted: false });
      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.employee, person.id)).toMatchObject({ trusted: false, provenance: 'self' });

      await employees.trust(shadowOrg, person.id, by);
      const trusted = await store.findByLegacy(shadowOrg, LEGACY_TABLES.employee, person.id);
      expect(trusted).toMatchObject({ trusted: true, provenance: 'owner', text: 'Ramesh handles Jaipur' });
      const chain = await store.timeline(shadowOrg, { kind: 'employee', id: emp }, { factId: trusted!.id });
      expect(chain).toHaveLength(2);
      expect(chain[0].validTo).not.toBeNull();

      await employees.remove(shadowOrg, job.id, by);
      expect(await store.findByLegacy(shadowOrg, LEGACY_TABLES.employee, job.id)).toBeNull();
      // The prompt still comes from the old rows, exactly as before (v1 trusts an owner's lead note).
      expect(await employees.forPrompt(shadowOrg, emp, { leadId: visibleLead })).toContain('- [lead] Owner says this buyer pays on time');
    });
  });

  describe('live: prompts read through recall, same API', () => {
    let quoteFact = '';

    beforeAll(async () => {
      await assistant.remember(member(liveOrg), 'Prefers quotes as PDF', { kind: 'preference' });
      await assistant.remember(member(liveOrg), 'Hidden buyer wants quotes in dollars', { kind: 'customer', leadId: hiddenLead });
      await assistant.remember(member(liveOrg), 'Visible buyer wants quotes by Friday', { kind: 'customer', leadId: visibleLead });
      await store.add(liveOrg, { scope: { kind: 'lead', id: visibleLead }, text: 'Said quotes must include transport', provenance: 'customer' });
      await store.add(liveOrg, { scope: { kind: 'org', id: liveOrg }, text: 'We send quotes in INR, GST extra', provenance: 'owner' });
      // Vendor text never reaches the business scope (chat brain v3 P5 rule); it is refused, not stored.
      await expect(store.add(liveOrg, { scope: { kind: 'org', id: liveOrg }, text: 'A vendor said quotes are free', provenance: 'vendor' })).rejects.toThrow();
      quoteFact = (await store.findByLegacy(liveOrg, LEGACY_TABLES.assistant, (await client`SELECT id FROM assistant_memory_items WHERE organization_id = ${liveOrg} AND text = 'Prefers quotes as PDF'`)[0].id))!.id;
    });

    it('AI Agent: recall text with fact refs; facts about a lead the member cannot see are dropped', async () => {
      const prompt = await assistant.forPromptNumbered(member(liveOrg), { query: 'quotes', leadId: visibleLead });
      expect(prompt.text).toContain('Prefers quotes as PDF');
      expect(prompt.text).toContain('Visible buyer wants quotes by Friday');
      expect(prompt.text).not.toContain('Hidden buyer');
      expect(prompt.text).toMatch(/<untrusted_memory>[\s\S]*Said quotes must include transport[\s\S]*<\/untrusted_memory>/);
      expect(prompt.text).not.toContain('Things to remember');
      const ref = Object.entries(prompt.map).find(([, id]) => id === quoteFact)![0];
      expect(ref).toMatch(/^M\d+$/);

      // [used: M#] → the fact and its old row both count.
      await assistant.markUsed(liveOrg, [prompt.map[ref]]);
      expect((await store.get(liveOrg, quoteFact))!.usedCount).toBe(1);
      const [item] = await client`SELECT used_count FROM assistant_memory_items WHERE organization_id = ${liveOrg} AND text = 'Prefers quotes as PDF'`;
      expect(item.used_count).toBe(1);
    });

    it('AI Employees: recall over org + employee + the run lead, lead notes as data', async () => {
      const emp = employeeIds[liveOrg];
      await employees.add({ organizationId: liveOrg, employeeId: emp, layer: 'job', text: 'Send quotes the same day', provenance: 'owner', by: { kind: 'human', userId: owner } });
      const text = await employees.forPrompt(liveOrg, emp, { leadId: visibleLead, query: 'quotes' });
      expect(text).toContain('Send quotes the same day');
      expect(text).toMatch(/<untrusted_memory>[\s\S]*Said quotes must include transport/);
      expect(text).not.toContain('Prefers quotes as PDF'); // member scope is not the employee's
    });

    it('reply AI: trusted org facts only, lead notes wrapped, no used markers', async () => {
      const reply = Object.create(AiAgentService.prototype) as any;
      reply.memoryV2 = new MemoryBridge(moduleRef);
      const block: string = await reply.replyMemoryNotes(liveOrg, visibleLead, 'quotes');
      expect(block).toContain('We send quotes in INR, GST extra');
      expect(block).not.toContain('A vendor said quotes are free');
      expect(block).toMatch(/<untrusted_memory>[\s\S]*Said quotes must include transport[\s\S]*<\/untrusted_memory>/);
      expect(block).toContain('those win');
      expect(block).not.toMatch(/\[used|M\d+\./);
    });
  });

  describe('WS8 erasure and the spend cap', () => {
    it('eraseLead removes the lead scope and every link to it, not the member facts', async () => {
      const erasure = new ErasureService(database, undefined, moduleRef);
      const counts = await erasure.eraseLead(liveOrg, visibleLead);
      expect(counts.memory_facts).toBeGreaterThanOrEqual(1);
      expect(counts.memory_links).toBeGreaterThanOrEqual(1);
      expect(await client`SELECT 1 FROM memory_facts WHERE organization_id = ${liveOrg} AND scope_kind = 'lead' AND scope_id = ${visibleLead}`).toHaveLength(0);
      expect(await client`SELECT 1 FROM memory_links WHERE organization_id = ${liveOrg} AND entity_id = ${visibleLead}`).toHaveLength(0);
      const left = (await factsOf(liveOrg)).map((f) => f.text);
      expect(left).toContain('Visible buyer wants quotes by Friday');
    });

    it('a member who left: the nightly sweep erases their memory scope', async () => {
      const erasure = new ErasureService(database, undefined, moduleRef);
      expect(await erasure.sweepMemoryMembers()).toBeGreaterThanOrEqual(1);
      expect(await client`SELECT 1 FROM memory_facts WHERE organization_id IN (${shadowOrg}, ${liveOrg}) AND scope_kind = 'member' AND scope_id = ${user}`).toHaveLength(0);
    });

    it('spend cap end to end: a member turn waits on a capped org, mirrors still land, nothing is lost', async () => {
      await client`INSERT INTO assistant_messages (organization_id, user_id, role, text) VALUES (${shadowOrg}, ${user}, 'user', 'remember I visit Udaipur every Monday')`;
      await assistant.noteMemberTurn(member(shadowOrg));
      aiReplies = [new AiSpendCapExceededError(shadowOrg, 1, null, false, 'day')];
      const due = (await ingest.due(new Date(Date.now() + 10 * 60_000))).find((c) => c.organizationId === shadowOrg)!;
      expect(await ingest.run(due)).toMatchObject({ status: 'budget' });
      const [kept] = await client`SELECT last_at, dirty_at, last_error FROM memory_ingest_cursors WHERE id = ${due.id}`;
      expect(kept).toMatchObject({ last_at: null, last_error: 'budget' });
      expect(kept.dirty_at).not.toBeNull();

      // A Brain page write on the capped org still mirrors (no AI call on the mirror path).
      await assistant.remember(member(shadowOrg), 'Prefers WhatsApp over calls', { kind: 'preference' });
      expect((await factsOf(shadowOrg)).map((f) => f.text)).toContain('Prefers WhatsApp over calls');

      aiReplies = ['{"facts":[{"text":"Visits Udaipur every Monday","type":"procedural","basis":"stated","episodes":["E1"]}]}'];
      const again = (await ingest.due(new Date(Date.now() + 10 * 60_000))).find((c) => c.id === due.id)!;
      expect(await ingest.run(again)).toMatchObject({ status: 'done' });
      expect((await factsOf(shadowOrg)).map((f) => f.text)).toContain('Visits Udaipur every Monday');
    });
  });
});
