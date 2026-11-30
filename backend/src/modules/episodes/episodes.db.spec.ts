import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import type { EpisodeViewer } from './contracts.js';
import { CustomersLikeYouService } from './customers-like-you.service.js';
import { EpisodeBuilderService } from './episode-builder.service.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { EpisodesSchedulerService } from './episodes-scheduler.service.js';
import { EpisodesService } from './episodes.service.js';
import { MorningListService } from './morning-list.service.js';
import { QuietPrepService } from './quiet-prep.service.js';

// Needs a DB with migrations 0448, 0451 and 0458 (EPISODES_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL,
// e.g. the local one on :5433). Writes only its own test orgs and removes them at the end (cascade).
const url =
  process.env.EPISODES_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

const DAY = 86_400_000;
const ago = (days: number, mins = 0) =>
  new Date(Date.now() - days * DAY + mins * 60_000);

describeDb(
  'episodes, quiet prep, customers like you, morning list (database)',
  () => {
    const client = postgres(url || '', { max: 4, onnotice: () => {} });
    const db = drizzle(client, { schema });
    const database = { db } as any;

    // Fake model: an episode write-up or a quiet-chat preparation, depending on the operation.
    const calls: string[] = [];
    const ai = {
      generateForService: jest.fn(async (_org: string, op: string) => {
        calls.push(op);
        if (op === 'episode_quiet_prep') {
          return {
            text: '{"questions":[{"question":"What is the rate?","answer":"180 per sqft as quoted","refs":["R1"]},{"question":"Can you send to Patna?","answer":"Yes, Rs 15,000","refs":[]}],"nextMove":{"move":"send the beige lot","why":"liked beige"},"followUpInHours":20,"followUpWhy":"replies in the evening"}',
            model: 'claude-haiku-5-5',
            usage: { promptTokens: 800, completionTokens: 150 },
          };
        }
        return {
          text: '{"customerType":"builder","productFamily":"Makrana marble","city":"Delhi","use":"flooring","budgetBand":"mid","objections":["price"],"moves":[{"actor":"ai","move":"asked use"},{"actor":"staff","move":"quoted price"}],"chose":["Makrana White"],"quality":{"answered":true,"repeated":false,"grounded":true,"score":80,"note":"ok"},"summary":"Builder in Jaipur wanted Makrana for flooring and bought after a price talk."}',
          model: 'claude-haiku-5-5',
          usage: { promptTokens: 1000, completionTokens: 200 },
        };
      }),
      generateEmbedding: jest.fn(async () =>
        new Array(3072).fill(0).map((_, i) => (i === 3 ? 1 : 0)),
      ),
    };
    const buyerMind = {
      get: jest.fn(async () => ({
        state: { fields: { need: { value: 'beige marble' } }, rejected: {} },
        version: 1,
        computedAt: null,
        model: null,
        sourceLastMessageAt: new Date().toISOString(),
      })),
      runForLead: jest.fn(async () => ({ status: 'unchanged' })),
      chat: jest.fn(async () => ({
        lines: [
          {
            id: 'x',
            at: ago(0, -60).toISOString(),
            who: 'customer',
            text: 'rate for beige?',
          },
        ],
        lastAt: ago(0, -60),
      })),
    };
    const customerFile = {
      getForPrompt: jest.fn(async () => ({
        text: '<customer_file>Wants beige</customer_file>',
      })),
    };
    const deals = {
      forLead: jest.fn(async () => ({
        items: [],
        summary: '',
        strict: {
          lastPrices: [
            {
              productKey: 'p1',
              productName: 'Beige',
              amount: 180,
              unit: 'sqft',
              currency: 'INR',
              at: ago(1).toISOString(),
              validUntil: null,
            },
          ],
          openPromises: [],
          maxDiscountGiven: null,
        },
      })),
    };
    const moduleRef = {
      get: (cls: any) =>
        ({
          AiCoreService: ai,
          BuyerMindService: buyerMind,
          CustomerFileService: customerFile,
          DealMemoryService: deals,
        })[cls?.name as string],
    } as any;

    const settings = new EpisodeSettingsService(database);
    const builder = new EpisodeBuilderService(database, settings, moduleRef);
    const likeYou = new CustomersLikeYouService(database, settings);
    const quiet = new QuietPrepService(database, settings, likeYou, moduleRef);
    const morning = new MorningListService(database, settings);
    const episodes = new EpisodesService(database, settings, builder, likeYou);

    const orgA = randomUUID(); // module on
    const orgB = randomUUID(); // another tenant, module on
    const orgC = randomUUID(); // module off
    const owner = randomUUID();
    const agent = randomUUID();
    const agent2 = randomUUID();
    const [lead1, lead2, lead3, lead4, leadB, leadC] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    const [conv1, conv2, conv3, convB, convC] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    const wonStageA = randomUUID();
    const ownerA: EpisodeViewer = {
      organizationId: orgA,
      userId: owner,
      role: 'owner',
    };
    const agentA: EpisodeViewer = {
      organizationId: orgA,
      userId: agent,
      role: 'agent',
    };
    const agent2A: EpisodeViewer = {
      organizationId: orgA,
      userId: agent2,
      role: 'agent',
    };
    const on = {
      enabledModules: { episodesV3: true },
      timezone: 'Asia/Kolkata',
      episodes: { minSample: 3, quietMinutes: 30 },
    };
    const off = { enabledModules: {}, timezone: 'Asia/Kolkata' };

    const addMsgs = async (
      org: string,
      conv: string,
      rows: [string, Date, string][],
    ) => {
      for (const [sender, at, text] of rows) {
        await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at) VALUES (${org}, ${conv}, ${sender}, ${text}, ${at.toISOString()}::timestamptz)`;
      }
    };

    beforeAll(async () => {
      await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${owner}, ${'ep-o-' + owner + '@test.local'}, 'x', 'EP Owner'),
      (${agent}, ${'ep-a-' + agent + '@test.local'}, 'x', 'EP Agent'),
      (${agent2}, ${'ep-b-' + agent2 + '@test.local'}, 'x', 'EP Agent Two')`;
      await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'ep-' + orgA}, ${JSON.stringify(on)}::jsonb),
      (${orgB}, ${'ep-' + orgB}, ${JSON.stringify(on)}::jsonb),
      (${orgC}, ${'ep-' + orgC}, ${JSON.stringify(off)}::jsonb)`;
      await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES (${wonStageA}, ${orgA}, 'Won', 'won')`;
      await client`INSERT INTO leads (id, organization_id, name, assigned_user_id, customer_data) VALUES
      (${lead1}, ${orgA}, 'Won buyer', ${agent}, ${JSON.stringify({ city: 'Jaipur', APPLICATION_AREA: 'flooring' })}::jsonb),
      (${lead2}, ${orgA}, 'Quiet buyer', ${agent2}, '{}'::jsonb),
      (${lead3}, ${orgA}, 'Open lead with call-back', ${agent}, ${JSON.stringify({ city: 'Jaipur', APPLICATION_AREA: 'flooring' })}::jsonb),
      (${lead4}, ${orgA}, 'Open lead with proforma', ${agent2}, '{}'::jsonb),
      (${leadB}, ${orgB}, 'Other tenant', NULL, ${JSON.stringify({ city: 'Jaipur', APPLICATION_AREA: 'flooring' })}::jsonb),
      (${leadC}, ${orgC}, 'Module off', NULL, '{}'::jsonb)`;
      await client`INSERT INTO conversations (id, organization_id, customer_phone, active_lead_id, last_message_at) VALUES
      (${conv1}, ${orgA}, '919100000001', ${lead1}, ${ago(37).toISOString()}::timestamptz),
      (${conv2}, ${orgA}, '919100000002', ${lead2}, ${ago(20).toISOString()}::timestamptz),
      (${conv3}, ${orgA}, '919100000003', ${lead3}, ${ago(0, -60).toISOString()}::timestamptz),
      (${convB}, ${orgB}, '919100000004', ${leadB}, ${ago(20).toISOString()}::timestamptz),
      (${convC}, ${orgC}, '919100000005', ${leadC}, ${ago(20).toISOString()}::timestamptz)`;
      await client`UPDATE leads SET conversation_id = ${conv1} WHERE id = ${lead1}`;
      await client`UPDATE leads SET conversation_id = ${conv3} WHERE id = ${lead3}`;
      await addMsgs(orgA, conv1, [
        ['customer', ago(40), 'Need Makrana for flooring'],
        ['ai', ago(40, 1), 'Sure, how many sqft?'],
        ['customer', ago(39), '2000 sqft, rate?'],
        ['user', ago(38), '180 per sqft'],
      ]);
      // Won one day after the last message: an outcome close.
      await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata, created_at) VALUES
      (${orgA}, ${lead1}, 'stage_change', 'Moved to Won', ${JSON.stringify({ toStageId: wonStageA })}::jsonb, ${ago(37).toISOString()}::timestamptz)`;
      await client`INSERT INTO proforma_invoices (organization_id, lead_id, kind, status, data, accepted_at, created_at) VALUES
      (${orgA}, ${lead1}, 'proforma', 'accepted', ${JSON.stringify({ items: [{ id: 'i1', description: 'Makrana White', qty: 2000, unit: 'sqft', rate: 180 }] })}::jsonb, ${ago(37, 5).toISOString()}::timestamptz, ${ago(38).toISOString()}::timestamptz)`;
      await addMsgs(orgA, conv2, [
        ['customer', ago(25), 'Price of granite?'],
        ['ai', ago(25, 1), 'Which colour?'],
      ]);
      await addMsgs(orgA, conv3, [
        ['customer', ago(0, -60), 'rate for beige?'],
      ]);
      await addMsgs(orgB, convB, [
        ['customer', ago(25), 'Hi'],
        ['ai', ago(25, 1), 'Hello'],
      ]);
      await addMsgs(orgC, convC, [
        ['customer', ago(25), 'Hi'],
        ['ai', ago(25, 1), 'Hello'],
      ]);
      // Morning reasons: a call-back due today (lead3, agent) and a proforma validity ending (lead4, agent2).
      await client`INSERT INTO lead_followups (organization_id, lead_id, subject, due_at, status) VALUES
      (${orgA}, ${lead3}, 'Call back about the beige lot', ${new Date(Date.now() + 30 * 60_000).toISOString()}::timestamptz, 'scheduled')`;
      await client`INSERT INTO proforma_invoices (organization_id, lead_id, kind, status, number, data, valid_until) VALUES
      (${orgA}, ${lead4}, 'proforma', 'sent', 'PI-77', '{"items":[]}'::jsonb, (now() + interval '1 day')::date)`;
      clearOrgModulesCache();
    });

    afterAll(async () => {
      await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgC})`;
      await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${agent2})`;
      await client.end();
    });

    it('dry run counts and estimates without a model call or a write', async () => {
      const r = await builder.run(orgA, { dryRun: true, since: ago(60) });
      expect(r.estimate?.stretches).toBe(2);
      expect(r.estimate?.costUsd).toBeGreaterThan(0);
      expect(calls).toHaveLength(0);
      const [{ n }] =
        await client`SELECT count(*)::int n FROM episodes WHERE organization_id = ${orgA}`;
      expect(n).toBe(0);
    });

    it('builds one episode per closed stretch, with links, ledger-less outcomes and proforma choices', async () => {
      const r = await builder.run(orgA, { since: ago(60) });
      expect(r.built).toBe(2);
      const rows =
        await client`SELECT * FROM episodes WHERE organization_id = ${orgA} ORDER BY ended_at`;
      const won = rows.find((e: any) => e.lead_id === lead1)!;
      expect(won.outcome).toBe('won');
      expect(won.close_reason).toBe('outcome');
      expect(won.who_handled).toBe('both');
      // The lead record (Jaipur) wins over the chat's guess (Delhi).
      expect(won.situation.city).toBe('Jaipur');
      expect(won.situation.from.city).toBe('lead');
      expect(won.chose).toMatchObject({
        productNames: ['Makrana White'],
        from: 'proforma',
      });
      expect(won.segment_key).toBe('jaipur|flooring|mid|builder');
      const quietOne = rows.find((e: any) => e.lead_id === lead2)!;
      expect(quietOne.outcome).toBe('no_response');
      const links =
        await client`SELECT kind, value FROM episode_links WHERE episode_id = ${won.id} ORDER BY kind`;
      expect(links.map((l: any) => `${l.kind}:${l.value}`)).toEqual(
        expect.arrayContaining([
          'city:jaipur',
          'use:flooring',
          'outcome:won',
          'objection:price',
          'customer_type:builder',
        ]),
      );
    });

    it('is idempotent: a second run builds nothing and calls no model', async () => {
      const before = calls.length;
      const r = await builder.run(orgA, { since: ago(60) });
      expect(r.built).toBe(0);
      expect(calls.length).toBe(before);
      const [{ n }] =
        await client`SELECT count(*)::int n FROM episodes WHERE organization_id = ${orgA}`;
      expect(n).toBe(2);
    });

    it('flag off: the builder, the quiet job, customers like you and the morning list do nothing', async () => {
      const before = calls.length;
      expect((await builder.run(orgC, { since: ago(60) })).built).toBe(0);
      expect((await quiet.runForLead(orgC, leadC)).status).toBe('off');
      expect((await quiet.getForPrompt(orgC, leadC)).empty).toBe('off');
      expect((await likeYou.find(orgC, { city: 'jaipur' })).enough).toBe(false);
      expect((await morning.build(orgC)).leads).toBe(0);
      expect(calls.length).toBe(before);
      const sched = new EpisodesSchedulerService(
        database,
        {} as any,
        settings,
        builder,
        quiet,
        morning,
      );
      const ids = (await sched.enabledOrgs()).map((o) => o.id);
      expect(ids).toContain(orgA);
      expect(ids).not.toContain(orgC);
      await expect(
        episodes.buildNow(
          { organizationId: orgC, userId: owner, role: 'owner' },
          {},
        ),
      ).rejects.toThrow();
    });

    it('customers like you: minimum sample, distinct buyers, other tenants never counted', async () => {
      // One real won buyer so far: below the minimum of 3.
      const one = await likeYou.find(orgA, { city: 'Jaipur', use: 'flooring' });
      expect(one).toMatchObject({ enough: false, sample: 1, wording: null });
      // Two more won Jaipur flooring buyers in A, and many in B (must not count).
      const addWon = async (org: string, leadId: string, chose: string[]) => {
        const [e] =
          await client`INSERT INTO episodes (organization_id, lead_id, conversation_id, first_message_id, last_message_id, started_at, ended_at, close_reason, who_handled, outcome, chose)
        VALUES (${org}, ${leadId}, ${org === orgA ? conv2 : convB}, ${randomUUID()}, ${randomUUID()}, now() - interval '50 days', now() - interval '49 days', 'outcome', 'ai', 'won', ${JSON.stringify({ productNames: chose, from: 'chat' })}::jsonb)
        RETURNING id`;
        await client`INSERT INTO episode_links (organization_id, episode_id, kind, value) VALUES (${org}, ${e.id}, 'city', 'jaipur'), (${org}, ${e.id}, 'use', 'flooring'), (${org}, ${e.id}, 'outcome', 'won')`;
      };
      const extraLeads = [randomUUID(), randomUUID()];
      for (const l of extraLeads)
        await client`INSERT INTO leads (id, organization_id, name) VALUES (${l}, ${orgA}, 'won x')`;
      await addWon(orgA, extraLeads[0], ['Makrana White']);
      await addWon(orgA, extraLeads[1], ['Kishangarh Beige']);
      // The same buyer twice counts once.
      await addWon(orgA, extraLeads[1], ['Kishangarh Beige']);
      for (let i = 0; i < 4; i++)
        await addWon(orgB, leadB, ['Other tenant stone']);
      const r = await likeYou.find(orgA, {
        city: 'Jaipur',
        use: 'flooring',
        budgetBand: 'premium',
      });
      expect(r.enough).toBe(true);
      expect(r.sample).toBe(3);
      // No premium-budget buyer: the field was dropped and is reported.
      expect(r.dropped).toEqual(['budgetBand']);
      expect(r.choices.map((c) => c.label)).not.toContain('Other tenant stone');
      expect(r.wording).toBe(
        'We closed 3 deals with buyers from Jaipur for flooring; 2 of the 3 whose choice we know chose Makrana White.',
      );
      // The lead itself is left out of its own count.
      const self = await likeYou.forLead(orgA, lead1);
      expect(self.sample).toBe(2);
      expect(self.enough).toBe(false);
    });

    it('lead episodes follow the lead page visibility rule', async () => {
      expect((await episodes.forLead(agentA, lead1)).items).toHaveLength(1);
      expect((await episodes.forLead(ownerA, lead1)).items[0].outcome).toBe(
        'won',
      );
      await expect(episodes.forLead(agent2A, lead1)).rejects.toThrow(
        'You do not have access to this lead',
      );
      await expect(
        episodes.forLead(
          { organizationId: orgB, userId: owner, role: 'owner' },
          lead1,
        ),
      ).rejects.toThrow('Lead not found');
    });

    it('quiet prep: due, one call, grounded answers only, never sends; stale after a new message', async () => {
      const due = await quiet.due(orgA);
      expect(due.map((d) => d.leadId)).toEqual([lead3]);
      const before = calls.length;
      const r = await quiet.runForLead(orgA, lead3, {
        lastMessageAt: due[0].lastMessageAt,
      });
      expect(r.status).toBe('ready');
      expect(calls.length).toBe(before + 1);
      const v = await quiet.view(agentA, lead3);
      expect(v.questions[0]).toMatchObject({
        answer: '180 per sqft as quoted',
        needsTeam: false,
      });
      // The freight answer cited nothing: dropped, for the team.
      expect(v.questions[1]).toMatchObject({ answer: null, needsTeam: true });
      expect(v.followUpAt).not.toBeNull();
      const p = await quiet.getForPrompt(orgA, lead3);
      expect(p.text).toContain('<prepared_while_quiet>');
      // Not due again until the chat moves.
      expect(await quiet.due(orgA)).toHaveLength(0);
      await expect(quiet.view(agent2A, lead3)).rejects.toThrow();
      await client`UPDATE conversations SET last_message_at = now() WHERE id = ${conv3}`;
      expect((await quiet.getForPrompt(orgA, lead3)).empty).toBe('stale');
      await client`UPDATE conversations SET last_message_at = ${ago(0, -60).toISOString()}::timestamptz WHERE id = ${conv3}`;
    });

    it('morning list: real reasons, scoped by lead visibility, marking needs access', async () => {
      const r = await morning.build(orgA);
      expect(r.leads).toBeGreaterThanOrEqual(2);
      const all = await morning.list(ownerA);
      const byLead = Object.fromEntries(all.items.map((i) => [i.leadId, i]));
      expect(byLead[lead3].reasons.map((x) => x.kind)).toContain(
        'callback_due',
      );
      expect(
        byLead[lead3].reasons.find((x) => x.kind === 'callback_due')?.detail,
      ).toBe('Call back about the beige lot');
      expect(byLead[lead4].reasons[0]).toMatchObject({
        kind: 'validity_ending',
        detail: 'PI-77',
      });
      expect(byLead[lead1]).toBeUndefined(); // won leads are not nudged
      expect(
        (await morning.list(agentA)).items.map((i) => i.leadId),
      ).not.toContain(lead4);
      expect((await morning.list(agent2A)).items.map((i) => i.leadId)).toEqual([
        lead4,
      ]);
      await expect(
        morning.mark(agentA, byLead[lead4].id, 'done'),
      ).rejects.toThrow();
      await morning.mark(agent2A, byLead[lead4].id, 'done');
      // A rebuild keeps the done status.
      await morning.build(orgA);
      const after = await morning.list(ownerA, { status: 'all' });
      expect(after.items.find((i) => i.leadId === lead4)?.status).toBe('done');
      expect(
        (
          await morning.list({
            organizationId: orgB,
            userId: owner,
            role: 'owner',
          })
        ).items,
      ).toHaveLength(0);
    });

    it('row-level security: a non-superuser session sees only its own org', async () => {
      const role = 'episodes_rls_test';
      await client.unsafe(
        `DO $$ BEGIN CREATE ROLE ${role} NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      await client.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await client.unsafe(
        `GRANT SELECT ON episodes, episode_links, lead_quiet_preps, morning_actions TO ${role}`,
      );
      const counts = await client.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await tx`select set_config('app.current_org_id', ${orgA}, true)`;
        const [a] =
          await tx`SELECT count(*)::int n FROM episodes WHERE organization_id = ${orgA}`;
        const [b] =
          await tx`SELECT count(*)::int n FROM episodes WHERE organization_id = ${orgB}`;
        const [m] =
          await tx`SELECT count(*)::int n FROM morning_actions WHERE organization_id = ${orgB}`;
        return { a: a.n, b: b.n, m: m.n };
      });
      expect(counts.a).toBeGreaterThan(0);
      expect(counts.b).toBe(0);
      expect(counts.m).toBe(0);
    });
  },
);
