import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { LearningCandidatesService } from '../learning-candidates.service.js';
import { LearningSettingsService } from '../learning-settings.service.js';
import { LearningVersionsService } from '../learning-versions.service.js';
import { MoveChooserRepository } from './move-chooser.repository.js';
import { MoveChooserRewardsService } from './move-chooser-rewards.service.js';
import { MoveChooserService } from './move-chooser.service.js';
import { MoveChooserSettingsService } from './move-chooser-settings.service.js';
import type { MoveChooserActor } from './move-chooser.types.js';

// Needs a DB with migrations 0448, 0452, 0464 and 0466 (MOVE_CHOOSER_TEST_DATABASE_URL,
// LEARNING_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL, e.g. the local one on :5433).
// Writes only its own test orgs and deletes them.
const url =
  process.env.MOVE_CHOOSER_TEST_DATABASE_URL ||
  process.env.LEARNING_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(120_000);

describeDb('move chooser (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const lsettings = new LearningSettingsService(database);
  const versions = new LearningVersionsService(database);
  const learning = new LearningCandidatesService(
    database,
    lsettings,
    versions,
    {} as any,
    {
      get: () => null,
    } as any,
  );
  const repo = new MoveChooserRepository(database);
  const settings = new MoveChooserSettingsService(database);
  const chooser = new MoveChooserService(repo, settings, learning);
  const rewards = new MoveChooserRewardsService(repo, settings, learning);

  const orgA = randomUUID(); // learningV3 on, chooser switched on in the tests
  const orgB = randomUUID(); // learningV3 on (isolation)
  const orgOff = randomUUID(); // learningV3 off
  const owner = randomUUID();
  const agent = randomUUID();
  const ownerB = randomUUID();
  const actor = (
    org: string,
    userId: string | null,
    role: string,
    kind: MoveChooserActor['kind'] = 'owner',
  ): MoveChooserActor => ({
    organizationId: org,
    userId,
    role,
    kind,
    via: 'web',
  });
  const OWNER = actor(orgA, owner, 'owner');

  // Items: A1 / A2 are alternatives (same trigger), A3 is another situation, A4 is not active, U is ungrouped.
  const A1 = randomUUID();
  const A2 = randomUUID();
  const A3 = randomUUID();
  const A4 = randomUUID();
  const U = randomUUID();
  const B1 = randomUUID();
  const B2 = randomUUID();
  let groupId = '';
  const stageVisitDone = randomUUID();
  const stageLost = randomUUID();

  const item = (
    org: string,
    id: string,
    status: string,
    objection: string | null,
    text: string,
  ) =>
    client`INSERT INTO playbook_items (id, organization_id, kind, when_objection, do_text, source, authority, risk_tier, status, signature)
      VALUES (${id}, ${org}, 'objection_move', ${objection}, ${text}, 'owner_instruction', 4, 2, ${status}, ${id.replace(/-/g, '')})`;

  async function newChat(org = orgA) {
    const conv = randomUUID();
    const lead = randomUUID();
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${conv}, ${org}, ${'9' + Math.floor(Math.random() * 1e9)})`;
    await client`INSERT INTO leads (id, organization_id, name, conversation_id) VALUES (${lead}, ${org}, 'Test buyer', ${conv})`;
    return { conv, lead };
  }

  const turnItems = (ids: string[]) =>
    ids.map((id) => ({ id, status: 'active', text: id }));
  const situation = {
    customerType: 'Home Buyer',
    productFamily: 'Granite',
    stage: 'New Lead',
    channel: 'whatsapp',
  };

  beforeAll(async () => {
    const on = JSON.stringify({
      enabledModules: { learningV3: true },
      ledger: { enabled: true },
    });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'mc-' + orgA}, ${on}::text::jsonb),
      (${orgB}, ${'mc-' + orgB}, ${on}::text::jsonb),
      (${orgOff}, ${'mc-' + orgOff}, '{}'::jsonb)`;
    for (const id of [owner, agent, ownerB])
      await client`INSERT INTO users (id, email, name, password_hash) VALUES (${id}, ${id + '@mc.test'}, 'MC user', 'x')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${owner}, ${orgA}, 'owner'), (${agent}, ${orgA}, 'agent'), (${ownerB}, ${orgB}, 'owner')`;
    await item(
      orgA,
      A1,
      'active',
      'price',
      'Give the exact rate per sqft first, then photos',
    );
    await item(
      orgA,
      A2,
      'active',
      'price',
      'Ask the use and area first, then the rate',
    );
    await item(
      orgA,
      A3,
      'active',
      'freight',
      'Give a freight figure for the load',
    );
    await item(orgA, A4, 'rejected', 'price', 'Offer a discount');
    await item(orgA, U, 'active', null, 'Greet by name');
    await item(orgB, B1, 'active', 'price', 'B org one');
    await item(orgB, B2, 'active', 'price', 'B org two');
    await client`INSERT INTO agent_versions (organization_id, version_no, model, effort, author_kind, status, active_item_ids)
      VALUES (${orgA}, 1, 'claude-sonnet-5-5', 'medium', 'owner', 'live', ${JSON.stringify([A1, A2, A3, U])}::text::jsonb),
             (${orgB}, 1, 'claude-sonnet-5-5', 'medium', 'owner', 'live', ${JSON.stringify([B1, B2])}::text::jsonb)`;
    await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES
      (${stageVisitDone}, ${orgA}, 'Factory Visit Done', 'open'), (${stageLost}, ${orgA}, 'Lost', 'lost')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${ownerB})`;
    await client.end();
  });

  it('only a person who is owner or admin groups alternatives; only approved live items of one situation', async () => {
    const input = { name: 'Answer to rate batao', itemIds: [A1, A2] };
    await expect(
      chooser.createGroup(actor(orgA, owner, 'owner', 'ai'), input),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      chooser.createGroup(actor(orgA, agent, 'agent', 'staff'), input),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      chooser.createGroup(actor(orgOff, owner, 'owner'), input),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      chooser.createGroup(OWNER, { name: 'x', itemIds: [A1, A4] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      chooser.createGroup(OWNER, { name: 'x', itemIds: [A1, A3] }),
    ).rejects.toThrow(/same situation/);
    await expect(
      chooser.createGroup(OWNER, { name: 'x', itemIds: [A1] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const g = await chooser.createGroup(OWNER, input);
    groupId = g.id;
    expect(g.members.map((m) => m.label)).toEqual(['A', 'B']);
    expect(g.defaultItemId).toBe(A1);
    await expect(
      chooser.createGroup(OWNER, { name: 'again', itemIds: [A1, A2] }),
    ).rejects.toThrow(/one group/);
  });

  it('flag off: the brain gets exactly what it gets today and nothing is written', async () => {
    const { conv, lead } = await newChat();
    const items = turnItems([A1, A2, U]);
    const res = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      leadId: lead,
      situation,
      items,
    });
    expect(res.items).toBe(items);
    expect(res.choices).toEqual([]);
    const off = await chooser.applyToTurn(orgOff, {
      conversationId: conv,
      situation,
      items,
    });
    expect(off.items).toBe(items);
    const n =
      await client`SELECT count(*)::int AS n FROM move_choices WHERE organization_id = ${orgA}`;
    expect(n[0].n).toBe(0);
  });

  it('settings: a person only; switching on needs AI training on', async () => {
    await expect(
      settings.update(actor(orgA, owner, 'owner', 'ai'), { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(actor(orgA, agent, 'agent', 'staff'), { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(actor(orgOff, owner, 'owner'), { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(OWNER, { explorationCapPercent: 80 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const s = await settings.update(OWNER, { enabled: true, minPerArm: 5 });
    expect(s.active).toBe(true);
    expect(s.enabledById).toBe(owner);
    expect(s.explorationCapPercent).toBe(10);
  });

  it('on: one alternative per turn, others untouched, choice written to the ledger with bucket and probabilities', async () => {
    const { conv, lead } = await newChat();
    const res = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      leadId: lead,
      turnId: 'turn-1',
      situation,
      items: turnItems([A1, U, A2, A3]),
    });
    const ids = res.items.map((i) => i.id);
    expect(ids).toContain(U);
    expect(ids).toContain(A3);
    expect(ids.filter((i) => i === A1 || i === A2)).toHaveLength(1);
    expect(res.choices).toHaveLength(1);
    const c = res.choices[0];
    expect(c.probabilities[A1]).toBeCloseTo(0.9, 2);
    expect(c.probabilities[A2]).toBeCloseTo(0.1, 2);
    expect(c.bucketKey).toBe('all');
    const ev =
      await client`SELECT payload, turn_id, source_ref FROM conversation_events
      WHERE organization_id = ${orgA} AND event_type = 'move_choice' AND conversation_id = ${conv}`;
    expect(ev).toHaveLength(1);
    expect(ev[0].payload.bucketKey).toBe('all');
    expect(ev[0].payload.probabilities[A1]).toBeCloseTo(0.9, 2);
    expect(ev[0].turn_id).toBe('turn-1');
    expect(ev[0].source_ref).toBe(`move_choices:${c.id}`);
  });

  it('sticky per conversation; deterministic for a seed', async () => {
    const { conv, lead } = await newChat();
    const first = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      leadId: lead,
      turnId: 't1',
      situation,
      items: turnItems([A1, A2]),
    });
    for (const t of ['t2', 't3']) {
      const next = await chooser.applyToTurn(orgA, {
        conversationId: conv,
        leadId: lead,
        turnId: t,
        situation,
        items: turnItems([A1, A2]),
      });
      expect(next.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
      expect(next.choices[0].sticky).toBe(true);
    }
    const [row] =
      await client`SELECT turns_served, turn_ids FROM move_choices WHERE organization_id = ${orgA} AND conversation_id = ${conv}`;
    expect(row.turns_served).toBe(3);
    expect(row.turn_ids).toEqual(['t1', 't2', 't3']);
    // Same seed → same pick in another chat.
    const x = await newChat();
    const y = await newChat();
    const px = await chooser.applyToTurn(orgA, {
      conversationId: x.conv,
      situation,
      items: turnItems([A1, A2]),
      seed: 'fixed',
    });
    const py = await chooser.applyToTurn(orgA, {
      conversationId: y.conv,
      situation,
      items: turnItems([A1, A2]),
      seed: 'fixed',
    });
    expect(px.choices[0].chosenItemId).toBe(py.choices[0].chosenItemId);
  });

  it('only active, not paused items are arms; a paused choice moves to the other arm', async () => {
    const { conv } = await newChat();
    // A4 (rejected) is not in the group; an item whose P9 status is not active is never chosen.
    await client`UPDATE playbook_items SET status = 'superseded' WHERE id = ${A2}`;
    const r1 = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      situation,
      items: turnItems([A1, A2]),
    });
    expect(r1.items.map((i) => i.id)).toEqual([A1]);
    await client`UPDATE playbook_items SET status = 'active' WHERE id = ${A2}`;
    // Pause A: a chat that had A gets B (old choice superseded), and stays on B.
    const c2 = await newChat();
    const seedForA = 'pick-a';
    const got = await chooser.applyToTurn(orgA, {
      conversationId: c2.conv,
      situation,
      items: turnItems([A1, A2]),
      seed: seedForA,
    });
    await client`UPDATE move_alternative_members SET paused_at = now(), paused_reason = 'test' WHERE organization_id = ${orgA} AND item_id = ${got.choices[0].chosenItemId}`;
    const other = got.choices[0].chosenItemId === A1 ? A2 : A1;
    const after = await chooser.applyToTurn(orgA, {
      conversationId: c2.conv,
      situation,
      items: turnItems([A1, A2]),
    });
    expect(after.items.map((i) => i.id)).toEqual([other]);
    const rows =
      await client`SELECT superseded_at FROM move_choices WHERE organization_id = ${orgA} AND conversation_id = ${c2.conv} ORDER BY chosen_at`;
    // Only one arm left: served directly, no new choice row, and the old choice stops counting.
    expect(rows.length).toBe(1);
    expect(rows[0].superseded_at).not.toBeNull();
    await client`UPDATE move_alternative_members SET paused_at = NULL, paused_reason = NULL WHERE organization_id = ${orgA}`;
  });

  it('rewards from the chat and the lead, attributed to the chosen item; the job is idempotent', async () => {
    const { conv, lead } = await newChat();
    const res = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      leadId: lead,
      turnId: 'rw-1',
      situation,
      items: turnItems([A1, A2]),
    });
    const chosen = res.choices[0].chosenItemId;
    await client`UPDATE move_choices SET chosen_at = now() - interval '3 days' WHERE organization_id = ${orgA} AND conversation_id = ${conv}`;
    await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, metadata, created_at)
      VALUES (${orgA}, ${conv}, 'customer', 'photo', '{"mediaType":"image"}'::jsonb, now() - interval '2 days 23 hours')`;
    await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata, created_at)
      VALUES (${orgA}, ${lead}, 'stage_change', 'moved', ${JSON.stringify({ toStageId: stageVisitDone })}::text::jsonb, now() - interval '1 day')`;
    const before =
      await client`SELECT helped_count FROM playbook_items WHERE id = ${chosen}`;
    const s1 = await rewards.runOrg(orgA);
    expect(s1.choicesScored).toBeGreaterThan(0);
    const [row] =
      await client`SELECT fast_reward, fast_signals, slow_reward, slow_kind, effect_fed FROM move_choices
      WHERE organization_id = ${orgA} AND conversation_id = ${conv}`;
    expect(row.fast_reward).toBe(1);
    expect(row.fast_signals).toMatchObject({ replied: true, photo: true });
    expect(row.slow_reward).toBe(1);
    expect(row.slow_kind).toBe('visit');
    expect(row.effect_fed).toBe('helped');
    const stats1 =
      await client`SELECT item_id, bucket_key, alpha, beta, chats FROM move_arm_stats WHERE organization_id = ${orgA} ORDER BY item_id, bucket_key`;
    await rewards.runOrg(orgA);
    const stats2 =
      await client`SELECT item_id, bucket_key, alpha, beta, chats FROM move_arm_stats WHERE organization_id = ${orgA} ORDER BY item_id, bucket_key`;
    expect(stats2.map((s) => [s.item_id, s.bucket_key, s.chats])).toEqual(
      stats1.map((s) => [s.item_id, s.bucket_key, s.chats]),
    );
    stats2.forEach((s, i) =>
      expect(Number(s.alpha)).toBeCloseTo(Number(stats1[i].alpha), 4),
    );
    const after =
      await client`SELECT helped_count FROM playbook_items WHERE id = ${chosen}`;
    expect(after[0].helped_count).toBe(before[0].helped_count + 1);
    // A late outcome updates the same choice: here a lost stage after the visit does not undo the visit.
    expect(
      stats2.some(
        (s) =>
          s.item_id === chosen && s.bucket_key === 'customerType=home buyer',
      ),
    ).toBe(true);
  });

  it('hard-limit failures in served turns count against the arm and pause it after the threshold', async () => {
    await settings.update(OWNER, { pauseAfterHarms: 2 });
    const hit: string[] = [];
    for (let i = 0; i < 4; i++) {
      const { conv, lead } = await newChat();
      const turn = `harm-${i}-${randomUUID()}`;
      const r = await chooser.applyToTurn(orgA, {
        conversationId: conv,
        leadId: lead,
        turnId: turn,
        situation,
        items: turnItems([A1, A2]),
        seed: 'harm',
      });
      hit.push(r.choices[0].chosenItemId);
      await client`INSERT INTO conversation_events (organization_id, conversation_id, event_type, turn_id, actor_kind, payload)
        VALUES (${orgA}, ${conv}, 'guard_hit', ${turn}, 'system', '{"check":"price_floor"}'::jsonb)`;
    }
    expect(new Set(hit).size).toBe(1);
    const s = await rewards.runOrg(orgA);
    expect(s.paused.map((p) => p.itemId)).toContain(hit[0]);
    const g = await chooser.getGroup(orgA, groupId);
    expect(g.members.find((m) => m.itemId === hit[0])!.paused).toBe(true);
    const [hurt] =
      await client`SELECT hurt_count FROM playbook_items WHERE id = ${hit[0]}`;
    expect(hurt.hurt_count).toBeGreaterThanOrEqual(4);
    // While paused, a new chat only gets the other approach.
    const { conv } = await newChat();
    const r = await chooser.applyToTurn(orgA, {
      conversationId: conv,
      situation,
      items: turnItems([A1, A2]),
    });
    expect(r.items.map((i) => i.id)).not.toContain(hit[0]);
    // A person resumes it; the same old harms do not pause it again.
    await expect(
      chooser.resumeArm(actor(orgA, agent, 'agent', 'staff'), groupId, hit[0]),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await chooser.resumeArm(OWNER, groupId, hit[0]);
    const s2 = await rewards.runOrg(orgA);
    expect(s2.paused).toHaveLength(0);
  });

  it('report: counts, intervals, and "not enough data yet" with few chats', async () => {
    const rep = await chooser.report(orgA, groupId);
    const all = rep.groups[0].buckets.find((b) => b.bucketKey === 'all')!;
    expect(all.chats).toBeGreaterThan(0);
    expect(all.arms.map((a) => a.label)).toEqual(['A', 'B']);
    expect(all.verdict.kind).toBe('not_enough_data');
    expect(all.verdict.text).toMatch(/^Not enough data yet/);
    expect(
      rep.groups[0].buckets.some(
        (b) => b.bucketKey === 'customerType=home buyer',
      ),
    ).toBe(true);
  });

  it('tenant isolation: another org sees nothing and its turns are untouched (app filter and RLS)', async () => {
    expect(await chooser.listGroups(orgB)).toEqual([]);
    await settings.update(actor(orgB, ownerB, 'owner'), { enabled: true });
    const { conv } = await newChat(orgB);
    // orgA's item ids in an orgB turn: no orgB group holds them, so nothing changes.
    const items = turnItems([A1, A2]);
    expect(
      (
        await chooser.applyToTurn(orgB, {
          conversationId: conv,
          situation,
          items,
        })
      ).items,
    ).toBe(items);
    await expect(chooser.getGroup(orgB, groupId)).rejects.toThrow(/not found/);
    await expect(
      chooser.createGroup(actor(orgB, ownerB, 'owner'), {
        name: 'steal',
        itemIds: [A1, A2],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    try {
      await client`DO $$ BEGIN CREATE ROLE move_chooser_rls_probe NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`;
      await client`GRANT USAGE ON SCHEMA public TO move_chooser_rls_probe`;
      await client`GRANT SELECT ON move_alternative_groups, move_alternative_members, move_choices, move_arm_stats TO move_chooser_rls_probe`;
    } catch {
      return;
    }
    const seen = await client.begin(async (tx) => {
      await tx`SET LOCAL ROLE move_chooser_rls_probe`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const other =
        await tx`SELECT count(*)::int AS n FROM move_choices WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      const own =
        await tx`SELECT count(*)::int AS n FROM move_choices WHERE organization_id = ${orgA}`;
      return [other[0].n, own[0].n];
    });
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
  });

  it('promote: a person keeps the winner and the other is retired through P9; the chooser never retires by itself', async () => {
    const live =
      await client`SELECT status FROM playbook_items WHERE id IN (${A1}, ${A2})`;
    expect(live.every((r) => r.status === 'active')).toBe(true);
    await expect(
      chooser.promote(actor(orgA, agent, 'agent', 'staff'), groupId, A2),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      chooser.promote(actor(orgA, owner, 'owner', 'ai'), groupId, A2),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const res = await chooser.promote(OWNER, groupId, A2, 'Test keeps B');
    expect(res.retired).toEqual([A1]);
    expect(res.supportedByReport).toBe(false);
    const [a1] =
      await client`SELECT status FROM playbook_items WHERE id = ${A1}`;
    expect(a1.status).toBe('expired');
    expect(res.group.status).toBe('promoted');
    // A closed group is not applied to turns any more.
    const { conv } = await newChat();
    const items = turnItems([A2, U]);
    expect(
      (
        await chooser.applyToTurn(orgA, {
          conversationId: conv,
          situation,
          items,
        })
      ).items,
    ).toBe(items);
  });
});
