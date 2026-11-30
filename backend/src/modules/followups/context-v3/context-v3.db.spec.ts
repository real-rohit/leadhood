import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { FollowupsV3SettingsService } from './followups-v3-settings.service.js';
import { LeadKnowledgeService } from './lead-knowledge.service.js';
import { LostReasonService, type V3Viewer } from './lost-reason.service.js';
import { WinbackService, isWinbackFollowup } from './winback.service.js';
import { HandoverContextService } from '../../escalations/handover-context/handover-context.service.js';

// Needs a DB with migration 0467 (FOLLOWUPS_V3_TEST_DATABASE_URL, e.g. the local one on :5433). Writes only
// its own test orgs and removes them at the end (cascade). No model call, no message is sent.
const url = process.env.FOLLOWUPS_V3_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

const DAY = 86_400_000;
const ago = (days: number, mins = 0) =>
  new Date(Date.now() - days * DAY + mins * 60_000);

describeDb('P14 lost reasons, win-back, hand-over (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;

  const modelCalls: string[] = [];
  const ai = {
    generateStructured: jest.fn(async (_o: string, op: string) => {
      modelCalls.push(op);
      return {
        reason: 'not_stocked',
        detail: 'Wanted Silvia beige, we had none',
        wanted: 'silvia beige',
        confidence: 'high',
      };
    }),
  } as any;
  const moduleRef = {
    get: () => {
      throw new Error('not in this test');
    },
  } as any;
  const settings = new FollowupsV3SettingsService(database);
  const knowledge = new LeadKnowledgeService(database, moduleRef);
  const lost = new LostReasonService(database, settings, knowledge, ai);
  const drafts: string[] = [];
  const drafter = {
    draftForLead: jest.fn(
      async (_o: string, leadId: string, _c: string, opts: any) => {
        drafts.push(leadId);
        return {
          ok: true,
          draft: {
            message: `Aapke liye achhi khabar: ${opts.trueReason}`,
            reasonGiven: opts.trueReason,
            language: 'hinglish',
            model: 'fake',
            costUsd: 0.01,
            hits: [],
            attempts: 1,
          },
        };
      },
    ),
  } as any;
  const followups = { deferFollowup: jest.fn(async () => undefined) } as any;
  const winback = new WinbackService(
    database,
    settings,
    drafter,
    moduleRef,
    followups,
  );
  const notes: string[] = [];
  const sent: string[] = [];
  const inbox = {
    addNote: jest.fn(
      async (_o: string, _u: string, _c: string, text: string) => {
        notes.push(text);
      },
    ),
    holdingMessageBlockedReason: jest.fn(async () => null),
    sendMessage: jest.fn(
      async (_o: string, _u: string, _c: string, text: string) => {
        sent.push(text);
      },
    ),
  } as any;
  const pushes: string[] = [];
  const notifications = {
    createNotification: jest.fn(
      async (_o: string, _u: string, title: string) => {
        pushes.push(title);
      },
    ),
  } as any;
  const handover = new HandoverContextService(
    database,
    settings,
    knowledge,
    moduleRef,
    inbox,
    notifications,
  );

  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgOff = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  const agent2 = randomUUID();
  const lostStage = { A: randomUUID(), B: randomUUID(), off: randomUUID() };
  const L = {
    price: randomUUID(),
    stock: randomUUID(),
    price2: randomUUID(),
    B: randomUUID(),
    off: randomUUID(),
    open: randomUUID(),
  };
  const C = {
    price: randomUUID(),
    stock: randomUUID(),
    price2: randomUUID(),
    B: randomUUID(),
    off: randomUUID(),
    open: randomUUID(),
  };
  const P = { beige: randomUUID(), beige2: randomUUID(), silvia: randomUUID() };
  const task = randomUUID();
  const ownerA: V3Viewer = {
    organizationId: orgA,
    userId: owner,
    role: 'owner',
  };
  const agentA: V3Viewer = {
    organizationId: orgA,
    userId: agent,
    role: 'agent',
  };
  const agent2A: V3Viewer = {
    organizationId: orgA,
    userId: agent2,
    role: 'agent',
  };
  const ownerB: V3Viewer = {
    organizationId: orgB,
    userId: owner,
    role: 'owner',
  };
  const on = {
    timezone: 'Asia/Kolkata',
    followupsV3: { enabled: true, winBack: true, winBackDailyCap: 20 },
  };

  beforeAll(async () => {
    await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${owner}, ${'p14-o-' + owner + '@test.local'}, 'x', 'P14 Owner'),
      (${agent}, ${'p14-a-' + agent + '@test.local'}, 'x', 'P14 Agent'),
      (${agent2}, ${'p14-b-' + agent2 + '@test.local'}, 'x', 'P14 Agent Two')`;
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'p14-' + orgA}, ${JSON.stringify(on)}::jsonb),
      (${orgB}, ${'p14-' + orgB}, ${JSON.stringify(on)}::jsonb),
      (${orgOff}, ${'p14-' + orgOff}, '{"timezone":"Asia/Kolkata"}'::jsonb)`;
    await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES
      (${lostStage.A}, ${orgA}, 'Lost', 'lost'), (${lostStage.B}, ${orgB}, 'Lost', 'lost'), (${lostStage.off}, ${orgOff}, 'Lost', 'lost')`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, created_at) VALUES
      (${P.beige}, ${orgA}, 'product', 'Burberry Beige', ${'bb-' + P.beige}, 300, 'unit', ${ago(200).toISOString()}::timestamptz),
      (${P.beige2}, ${orgA}, 'product', 'Botticino', ${'bt-' + P.beige2}, 400, 'unit', ${ago(200).toISOString()}::timestamptz)`;
    const leadRows: [string, string, string, string | null, string][] = [
      [L.price, orgA, 'Rishav Thakur', agent, lostStage.A],
      [L.stock, orgA, 'Mr_Rishav_Thakur_027', agent2, lostStage.A],
      [L.price2, orgA, 'Second Buyer', agent, lostStage.A],
      [L.B, orgB, 'Other tenant', null, lostStage.B],
      [L.off, orgOff, 'Off org', null, lostStage.off],
      [L.open, orgA, 'Open lead', agent, lostStage.A],
    ];
    for (const [id, org, name, who, stage] of leadRows) {
      await client`INSERT INTO leads (id, organization_id, name, assigned_user_id, stage_id) VALUES (${id}, ${org}, ${name}, ${who}, ${stage})`;
    }
    const convRows: [string, string, string][] = [
      [C.price, orgA, L.price],
      [C.stock, orgA, L.stock],
      [C.price2, orgA, L.price2],
      [C.B, orgB, L.B],
      [C.off, orgOff, L.off],
      [C.open, orgA, L.open],
    ];
    let n = 0;
    for (const [id, org, lead] of convRows) {
      await client`INSERT INTO conversations (id, organization_id, customer_phone, active_lead_id, last_message_at) VALUES (${id}, ${org}, ${'91910000' + String(100 + n++)}, ${lead}, now())`;
      await client`UPDATE leads SET conversation_id = ${id} WHERE id = ${lead}`;
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at) VALUES
        (${org}, ${id}, 'ai', 'Material kis kaam ke liye chahiye?', ${ago(5, 2).toISOString()}::timestamptz),
        (${org}, ${id}, 'customer', 'flooring ke liye, rate zyada hai bhai', ${ago(5, 3).toISOString()}::timestamptz)`;
    }
    await client`INSERT INTO lead_products (organization_id, lead_id, product_id) VALUES (${orgA}, ${L.price}, ${P.beige}), (${orgA}, ${L.price2}, ${P.beige2})`;
    // Staff notes written when the leads were marked lost.
    for (const [org, lead, note] of [
      [orgA, L.price, 'Customer said rate zyada laga'],
      [orgA, L.stock, 'Customer went another way'],
      [orgA, L.price2, 'price high'],
      [orgB, L.B, 'price high'],
      [orgOff, L.off, 'price high'],
    ] as const) {
      await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, created_at) VALUES (${org}, ${lead}, 'stage_change', ${note}, ${ago(1).toISOString()}::timestamptz)`;
    }
    await client`INSERT INTO tasks (id, organization_id, title, description, lead_id, assigned_to_id) VALUES (${task}, ${orgA}, 'Reply to customer', 'Customer is waiting', ${L.open}, ${agent})`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${agent2})`;
    await client.end();
  });

  it('setting off = nothing runs (sweep, scan, hand-over)', async () => {
    expect(await lost.sweep(orgOff)).toBe(0);
    expect((await winback.scan(orgOff)).proposed).toBe(0);
    expect(
      await handover.onHandoff({
        organizationId: orgOff,
        conversationId: C.off,
        leadId: L.off,
        assignedUserId: null,
        reason: 'x',
        category: null,
        source: 'bot',
        taskId: null,
      }),
    ).toBe('off');
    expect(notes).toHaveLength(0);
  });

  it('classifies newly lost leads: code first, one model call only when the note does not say', async () => {
    expect(await lost.sweep(orgA)).toBeGreaterThanOrEqual(3);
    const list = await lost.list(ownerA);
    const byLead = Object.fromEntries(
      list.items.map((i: any) => [i.leadId, i]),
    );
    expect(byLead[L.price].reason).toBe('price_too_high');
    expect(byLead[L.price].source).toBe('ai');
    expect(byLead[L.stock].reason).toBe('not_stocked');
    expect(byLead[L.stock].snapshot.wanted).toBe('silvia beige');
    // The two leads whose staff note says nothing usable (L.stock, L.open); the rest by code.
    expect(modelCalls.filter((m) => m === 'lost_reason_classify')).toHaveLength(
      2,
    );
    // Snapshot holds the price at the loss.
    expect(byLead[L.price].snapshot.products[0]).toMatchObject({
      id: P.beige,
      price: 300,
    });
  });

  it('tenant isolation: another org never sees or changes these rows', async () => {
    await lost.sweep(orgB);
    const listB = await lost.list(ownerB);
    expect(listB.items.map((i: any) => i.leadId)).toEqual([L.B]);
    await expect(lost.set(ownerB, L.price, 'other', 'x')).rejects.toThrow(
      'Lead not found',
    );
    const listA = await lost.list(ownerA);
    expect(listA.items.map((i: any) => i.leadId)).not.toContain(L.B);
  });

  it('agents see and confirm only their own leads; a staff answer is kept', async () => {
    const mine = await lost.list(agentA);
    expect(
      mine.items.every((i: any) =>
        [L.price, L.price2, L.open].includes(i.leadId),
      ),
    ).toBe(true);
    await expect(lost.set(agentA, L.stock, 'price_too_high')).rejects.toThrow(
      'This lead is not yours',
    );
    await expect(lost.set(agentA, L.price, 'other')).rejects.toThrow(
      'Say what the other reason is',
    );
    const r = await lost.set(agentA, L.price, 'price_too_high', 'Wanted 250');
    expect(r).toMatchObject({ source: 'staff', confirmed: true });
    expect(await lost.classify(orgA, L.price)).toBe(false);
  });

  it('win-back needs a real change: no drop, no proposal', async () => {
    const r = await winback.scan(orgA, { dryRun: true });
    expect(r.candidates).toHaveLength(0);
  });

  it('price drop → one proposal per lead, capped per day, dry run spends nothing', async () => {
    await client`UPDATE products SET base_price = 270 WHERE id = ${P.beige}`;
    await client`UPDATE products SET base_price = 350 WHERE id = ${P.beige2}`;
    const dry = await winback.scan(orgA, { dryRun: true });
    expect(dry.candidates.map((c: any) => c.leadId).sort()).toEqual(
      [L.price, L.price2].sort(),
    );
    expect(drafts).toHaveLength(0);
    await settings.update(orgA, 'owner', { winBackDailyCap: 1 });
    const first = await winback.scan(orgA);
    expect(first.proposed).toBe(1);
    const again = await winback.scan(orgA);
    expect(again.proposed).toBe(0); // cap reached
    await settings.update(orgA, 'owner', { winBackDailyCap: 20 });
    const more = await winback.scan(orgA);
    expect(more.proposed).toBe(1);
    const third = await winback.scan(orgA);
    expect(third.proposed).toBe(0); // one open proposal per lead
    const list = await winback.list(ownerA, { status: 'proposed' });
    expect(list.items).toHaveLength(2);
    expect(
      list.items.find((i: any) => i.leadId === L.price)?.reasonText,
    ).toMatch(/₹300 to ₹270/);
  });

  it('approve in bulk → follow-up rows marked win-back, within the daily cap; agents only their own', async () => {
    const list = await winback.list(ownerA, { status: 'proposed' });
    const ids = list.items.map((i: any) => i.id);
    await expect(winback.decide(agent2A, ids, 'approve')).rejects.toThrow(
      'You can decide only on your own leads',
    );
    await settings.update(orgA, 'owner', { winBackDailyCap: 1 });
    const out = await winback.decide(ownerA, ids, 'approve');
    expect(out).toMatchObject({ approved: 2, queued: 1, waitingForCap: 1 });
    const rows =
      await client`SELECT subject, ai_rationale, status FROM lead_followups WHERE organization_id = ${orgA} AND ai_rationale LIKE 'winback:%'`;
    expect(rows).toHaveLength(1);
    expect(isWinbackFollowup({ aiRationale: rows[0].ai_rationale })).toBe(true);
    expect(followups.deferFollowup).toHaveBeenCalledTimes(1);
    await settings.update(orgA, 'owner', { winBackDailyCap: 20 });
  });

  it('hand-over carries the summary into the note, the task and the notification, once', async () => {
    const e = {
      organizationId: orgA,
      conversationId: C.open,
      leadId: L.open,
      assignedUserId: agent,
      reason: 'AI Escalated: wants a lower price',
      category: 'handoff',
      source: 'bot' as const,
      taskId: task,
    };
    expect(await handover.onHandoff({ ...e, source: 'manual' })).toBe('not_ai');
    expect(await handover.onHandoff(e)).toBe('done');
    expect(notes[0]).toMatch(/^Hand-over summary \(AI\)\nWants: .*flooring/);
    expect(notes[0]).toMatch(/Already known: do not ask the customer again/);
    const [t] =
      await client`SELECT description, metadata FROM tasks WHERE id = ${task}`;
    expect(t.description).toMatch(/^Hand-over summary \(AI\)/);
    expect(t.metadata.handoverSummary.lines).toHaveLength(3);
    expect(pushes[0]).toMatch(/handed to you, with a summary/);
    expect(await handover.onHandoff(e)).toBe('duplicate');
  });

  it('holding line: in the customer language, never when one was already sent or the window is closed', async () => {
    const k0 = (await knowledge.load(orgA, L.open))!;
    expect(k0.language).toBe('hinglish');
    const k = { ...k0, lastCustomerAt: new Date() };
    expect(await handover.sendHoldingLine(orgA, C.open, k)).toBe('sent');
    expect(JSON.parse(sent[0]).message).toMatch(/^Dhanyavaad ji/);
    expect(await handover.sendHoldingLine(orgA, C.open, k)).toBe('duplicate');
    inbox.holdingMessageBlockedReason.mockResolvedValueOnce(
      'already sent in the last 24 hours',
    );
    expect(await handover.sendHoldingLine(orgA, C.open, k)).toBe(
      'already sent in the last 24 hours',
    );
    expect(
      await handover.sendHoldingLine(orgA, C.open, {
        ...k,
        lastCustomerAt: ago(2),
      }),
    ).toBe('window closed');
  });

  it('known slots come from the chat, and a handle is never the name', async () => {
    const k = (await knowledge.load(orgA, L.stock))!;
    expect(k.known.use).toMatch(/flooring/);
    expect(k.customerName).toBeNull();
    expect(k.rawName).toBe('Mr_Rishav_Thakur_027');
  });
});
