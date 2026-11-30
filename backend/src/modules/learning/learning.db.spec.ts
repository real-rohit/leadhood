import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { CoachingService } from '../ai/services/coaching.service.js';
import type { LearningActor, Understood } from './contracts.js';
import { LearningCandidatesService } from './learning-candidates.service.js';
import { LearningLegacyService } from './learning-legacy.service.js';
import { LearningProvidersService } from './learning-providers.service.js';
import { LearningSettingsService } from './learning-settings.service.js';
import { LearningVersionsService } from './learning-versions.service.js';

// Needs a DB with migration 0452 (LEARNING_TEST_DATABASE_URL, or MEMORY_TEST_DATABASE_URL, e.g. the local
// one on :5433). Writes only its own test orgs and users and deletes them at the end.
const url =
  process.env.LEARNING_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('learning core (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const noModules = {
    get: () => {
      throw new Error('not in this test');
    },
  } as any;
  const classifierCalls: string[] = [];
  const classifier = {
    classify: async (_org: string, input: any) => {
      classifierCalls.push(input.text);
      return {
        learningClass: 'style',
        kind: 'style',
        when: {},
        doText: input.text,
        conflictsWith: [],
        summary: input.text,
      } as Understood;
    },
  } as any;
  const settings = new LearningSettingsService(database);
  const versions = new LearningVersionsService(database);
  const candidates = new LearningCandidatesService(
    database,
    settings,
    versions,
    classifier,
    noModules,
  );
  const providers = new LearningProvidersService(database);
  const legacy = new LearningLegacyService(database, candidates);

  const orgA = randomUUID(); // learningV3 on, ledger on
  const orgB = randomUUID(); // learningV3 on (isolation)
  const orgOff = randomUUID(); // learningV3 off (default)
  const owner = randomUUID();
  const admin = randomUUID();
  const agent = randomUUID();
  const ownerB = randomUUID();
  const convA = randomUUID();
  const msgA = randomUUID();

  const A = (
    userId: string | null,
    role: string,
    kind: LearningActor['kind'],
  ): LearningActor => ({
    organizationId: orgA,
    userId,
    role,
    kind,
  });
  const OWNER = A(owner, 'owner', 'owner');
  const ADMIN = A(admin, 'admin', 'staff');
  const AGENT = A(agent, 'agent', 'staff');
  const AI = A(owner, 'owner', 'ai');
  const OWNER_B: LearningActor = {
    organizationId: orgB,
    userId: ownerB,
    role: 'owner',
    kind: 'owner',
  };

  const style = (
    doText: string,
    over: Partial<Understood> = {},
  ): Understood => ({
    learningClass: 'style',
    kind: 'style',
    when: {},
    doText,
    conflictsWith: [],
    summary: doText,
    ...over,
  });
  const teach = (
    actor: LearningActor,
    u: Understood,
    extra: Record<string, unknown> = {},
  ) =>
    candidates.teach(actor, {
      inputKind: 'instruction',
      text: u.doText,
      understood: u,
      ...extra,
    } as any) as Promise<any>;

  beforeAll(async () => {
    const on = JSON.stringify({
      enabledModules: { learningV3: true },
      ledger: { enabled: true },
    });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'learn-' + orgA}, ${on}::text::jsonb),
      (${orgB}, ${'learn-' + orgB}, ${JSON.stringify({ enabledModules: { learningV3: true } })}::text::jsonb),
      (${orgOff}, ${'learn-' + orgOff}, '{}'::jsonb)`;
    for (const [id, name] of [
      [owner, 'Learn Owner'],
      [admin, 'Learn Admin'],
      [agent, 'Learn Agent'],
      [ownerB, 'Learn Owner B'],
    ])
      await client`INSERT INTO users (id, email, name, password_hash) VALUES (${id}, ${id + '@learn.test'}, ${name}, 'x')`;
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${convA}, ${orgA}, ${'+91' + Date.now()})`;
    await client`INSERT INTO messages (id, organization_id, conversation_id, sender_type, content) VALUES (${msgA}, ${orgA}, ${convA}, 'ai', 'Dear sir, rate is 120')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${admin}, ${agent}, ${ownerB})`;
    const left =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id IN (${orgA}, ${orgB}, ${orgOff})`;
    expect(left[0].n).toBe(0);
    await client.end();
  });

  it('module off: teaching is refused and the coach writes the old review row as before', async () => {
    await expect(
      candidates.teach(
        { ...OWNER, organizationId: orgOff },
        { inputKind: 'instruction', text: 'x', understood: style('x') },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const offConv = randomUUID();
    const offMsg = randomUUID();
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${offConv}, ${orgOff}, ${'+92' + Date.now()})`;
    await client`INSERT INTO messages (id, organization_id, conversation_id, sender_type, content) VALUES (${offMsg}, ${orgOff}, ${offConv}, 'ai', 'hello')`;
    const aiCore = {
      generateStructured: async () => ({
        ruleType: 'behavior_rule',
        category: 'Tone',
        ruleName: 'Use name',
        proposedRule: 'Use the name, not sir',
        confidence: 80,
        rationale: 'r',
      }),
    } as any;
    const coach = new CoachingService(
      database,
      aiCore,
      { emit: () => true } as any,
      candidates,
    );
    await coach.draftRule(orgOff, offConv, offMsg, 'Do not call people sir');
    const old =
      await client`SELECT count(*)::int AS n FROM ai_learning_reviews WHERE organization_id = ${orgOff}`;
    const fresh =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgOff}`;
    expect(old[0].n).toBe(1);
    expect(fresh[0].n).toBe(0);
  });

  it('module on: the coach goes through the candidate checks, not a direct review insert', async () => {
    const aiCore = {
      generateStructured: async () => ({
        ruleType: 'behavior_rule',
        category: 'Tone',
        ruleName: 'Use name',
        proposedRule: 'Use the customer name, never sir',
        confidence: 80,
        rationale: 'r',
      }),
    } as any;
    const coach = new CoachingService(
      database,
      aiCore,
      { emit: () => true } as any,
      candidates,
    );
    const res: any = await coach.draftRule(
      orgA,
      convA,
      msgA,
      'Do not call people sir',
    );
    expect(res.outcome).toBe('created');
    expect(res.candidate.source).toBe('coaching');
    expect(res.candidate.proposerKind).toBe('ai');
    expect(res.candidate.evidence.map((e: any) => e.kind).sort()).toEqual([
      'conversation',
      'message',
    ]);
    const old =
      await client`SELECT count(*)::int AS n FROM ai_learning_reviews WHERE organization_id = ${orgA}`;
    expect(old[0].n).toBe(0);
    // Same idea again: not queued twice.
    const again: any = await coach.draftRule(
      orgA,
      convA,
      msgA,
      'Do not call people sir',
    );
    expect(again.outcome).toBe('already_pending');
    // An AI proposer can never approve; the admin can (tier 1).
    await expect(
      candidates.approve(AI, res.candidate.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const ok: any = await candidates.approve(ADMIN, res.candidate.id);
    expect(ok.outcome).toBe('approved');
    expect(ok.versionNo).toBe(1);
  });

  it('proposer cannot approve their own change; tier 2 is owner only by default', async () => {
    const mine: any = await teach(
      ADMIN,
      style('Keep replies under three lines'),
    );
    expect(mine.outcome).toBe('created');
    expect(mine.candidate.riskTier).toBe(1);
    await expect(candidates.approve(ADMIN, mine.candidate.id)).rejects.toThrow(
      /someone else/,
    );
    await candidates.approve(OWNER, mine.candidate.id);

    const approach: any = await teach(
      AI,
      style('Ask the city before the price', {
        learningClass: 'approach',
        kind: 'qualification',
      }),
    );
    expect(approach.candidate.riskTier).toBe(2);
    await expect(
      candidates.approve(ADMIN, approach.candidate.id),
    ).rejects.toThrow(/Only the owner/);
    await settings.update(OWNER, { tier2Approvers: 'owner_admin' });
    clearOrgModulesCache();
    const r: any = await candidates.approve(ADMIN, approach.candidate.id);
    expect(r.outcome).toBe('approved');
    await settings.update(OWNER, { tier2Approvers: 'owner' });
    await expect(
      settings.update(ADMIN, { playbookCap: 10 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(OWNER, { crossBusinessLearning: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tier 3 from someone without authority is turned down with a note; from the AI it waits for the owner', async () => {
    const rep: any = await teach(
      AGENT,
      style('Offer 5% to close', { learningClass: 'policy', kind: null }),
    );
    expect(rep.outcome).toBe('blocked_by_authority');
    expect(rep.candidate.status).toBe('rejected');
    expect(rep.candidate.decisions[0].decision).toBe('auto_rejected');
    const ai: any = await teach(
      AI,
      style('Kolkata buyers under 500 sqft rarely convert', {
        learningClass: 'policy',
        kind: null,
      }),
    );
    expect(ai.outcome).toBe('created');
    expect(ai.candidate.whoCanApprove).toBe('owner');
    await expect(
      candidates.approve(ADMIN, ai.candidate.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const done: any = await candidates.approve(OWNER, ai.candidate.id);
    expect(done.outcome).toBe('approved_policy');
  });

  it('a rejected idea does not come back without new evidence', async () => {
    const first: any = await teach(OWNER, style('Always send three lots'), {
      conversationId: convA,
    });
    await candidates.reject(OWNER, first.candidate.id, 'No');
    const again: any = await teach(OWNER, style('always send THREE lots!'), {
      conversationId: convA,
    });
    expect(again.outcome).toBe('already_rejected');
    expect(again.candidate.id).toBe(first.candidate.id);
    const fresh: any = await teach(OWNER, style('Always send three lots'), {
      conversationId: convA,
      evidence: [{ kind: 'message', id: msgA }],
    });
    expect(fresh.outcome).toBe('created');
    expect(fresh.candidate.previousRejectedId).toBe(first.candidate.id);
  });

  it('conflict order: same-level instructions open a question and keep the older one; higher standing wins', async () => {
    const a: any = await teach(
      OWNER,
      style('Greet with Namaste', { kind: 'style' }),
      { approveNow: true },
    );
    expect(a.outcome).toBe('approved');
    const itemA = a.itemId;
    // An admin's instruction (same level as the owner's) that disagrees.
    const b: any = await teach(
      ADMIN,
      style('Greet with Hello', { conflictsWith: [itemA] }),
    );
    const res: any = await candidates.approve(OWNER, b.candidate.id);
    expect(res.outcome).toBe('conflict');
    const live = await candidates.listPlaybook(orgA);
    expect(live.items.some((i) => i.id === itemA)).toBe(true);
    const [conflict] = await candidates.listConflicts(orgA);
    expect(conflict.activeItemId).toBe(itemA);
    // An AI finding against the owner's item: the owner's item wins.
    const c: any = await teach(
      AI,
      style('Greet with Hi there', { conflictsWith: [itemA] }),
    );
    const blocked: any = await candidates.approve(OWNER, c.candidate.id);
    expect(blocked.outcome).toBe('blocked_by_higher_authority');
    expect(blocked.candidate.status).toBe('rejected');
    // Owner answers: use the new one.
    const used: any = await candidates.resolveConflict(
      OWNER,
      conflict.id,
      'use_new',
    );
    expect(used.outcome).toBe('approved');
    expect(used.supersededIds).toEqual([itemA]);
    const after = await candidates.listPlaybook(orgA);
    expect(after.items.some((i) => i.id === itemA)).toBe(false);
    const [row] =
      await client`SELECT status FROM playbook_items WHERE id = ${itemA}`;
    expect(row.status).toBe('superseded');
  });

  it('cap: past the limit one must be retired to add one', async () => {
    const before = await candidates.listPlaybook(orgA);
    await settings.update(OWNER, {
      playbookCap: Math.max(5, before.activeCount),
    });
    clearOrgModulesCache();
    const now = await candidates.listPlaybook(orgA);
    for (let i = now.activeCount; i < now.cap; i++)
      await teach(OWNER, style(`Filler wording rule ${i}`), {
        approveNow: true,
      });
    const full = await candidates.listPlaybook(orgA);
    expect(full.activeCount).toBe(full.cap);
    const extra: any = await teach(OWNER, style('One more wording rule'));
    await expect(candidates.approve(OWNER, extra.candidate.id)).rejects.toThrow(
      /full/,
    );
    const retireId = full.items[full.items.length - 1].id;
    const ok: any = await candidates.approve(OWNER, extra.candidate.id, {
      retireItemId: retireId,
    });
    expect(ok.retiredId).toBe(retireId);
    const after = await candidates.listPlaybook(orgA);
    expect(after.activeCount).toBe(full.cap);
    await settings.update(OWNER, { playbookCap: 40 });
    clearOrgModulesCache();
  });

  it('versions: every approval is a snapshot; rollback moves the live pointer; rollout splits by conversation', async () => {
    const list = await versions.list(orgA);
    expect(list[0].status).toBe('live');
    expect(list.filter((v) => v.status === 'live')).toHaveLength(1);
    const v1 = list[list.length - 1];
    expect(v1.versionNo).toBe(1);
    // Rollback to v1: the provider serves exactly v1's items.
    await expect(versions.rollback(AI, v1.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(versions.rollback(AGENT, v1.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const rb = await versions.rollback(OWNER, v1.id, 'test');
    expect(rb.to.versionNo).toBe(1);
    const cfg = await providers.getConfig(orgA);
    expect(cfg?.versionNo).toBe(1);
    expect(cfg?.activeItemIds).toHaveLength(1);
    await expect(versions.rollback(OWNER, list[0].id)).rejects.toThrow(
      /earlier/,
    );
    // A change at 10%: the rest stays on v1.
    const t: any = await teach(OWNER, style('Use the customer first name'));
    const r: any = await candidates.approve(OWNER, t.candidate.id, {
      rollout: 10,
    });
    const served = new Set<number>();
    for (let i = 0; i < 60; i++)
      served.add(
        (await providers.getConfig(orgA, { conversationId: `conv-${i}` }))!
          .versionNo,
      );
    expect([...served].sort()).toEqual([1, r.versionNo].sort((a, b) => a - b));
    expect((await providers.getConfig(orgA))!.servedAs).toBe('fallback');
    await versions.setRollout(OWNER, 100);
    expect(
      (await providers.getConfig(orgA, { conversationId: 'conv-1' }))!
        .versionNo,
    ).toBe(r.versionNo);
    // Applicable playbook: structured match on the served version.
    const items = await providers.forSituation(orgA, { channel: 'whatsapp' });
    expect(items.length).toBeGreaterThan(0);
    // Logged: audit_logs and the ledger.
    const audit =
      await client`SELECT count(*)::int AS n FROM audit_logs WHERE organization_id = ${orgA} AND action = 'learning.version_rollback'`;
    expect(audit[0].n).toBe(1);
    const ledger =
      await client`SELECT count(*)::int AS n FROM conversation_events WHERE organization_id = ${orgA} AND event_type = 'learning_change'`;
    expect(ledger[0].n).toBeGreaterThan(3);
  });

  it('evaluation link: approvals and versions point at a P0 run of the same org; auto-apply checks it', async () => {
    const run = async (
      org: string,
      status: string,
      score: number | null,
      hard: number,
    ) =>
      (
        await client.begin(async (tx) => {
          await tx`select set_config('app.current_org_id', ${org}, true)`;
          return tx`INSERT INTO evaluations (organization_id, reply_path, golden_version, grader_model, grader_version, budget_usd, status, score, hard_limit_failures)
            VALUES (${org}, 'brain_v3', 'v1', 'claude-sonnet-5-5', 'g1', 5, ${status}, ${score}, ${hard}) RETURNING id`;
        })
      )[0].id as string;
    const good = await run(orgA, 'done', 80, 0);
    const otherOrg = await run(orgB, 'done', 90, 0);
    const t: any = await teach(OWNER, style('Answer the price question first'));
    await expect(
      candidates.approve(OWNER, t.candidate.id, { evaluationId: otherOrg }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const ok: any = await candidates.approve(OWNER, t.candidate.id, {
      evaluationId: good,
    });
    const [v] =
      await client`SELECT evaluation_id, eval_score FROM agent_versions WHERE id = ${ok.versionId}`;
    expect(v.evaluation_id).toBe(good);
    expect(Number(v.eval_score)).toBe(80);
    expect(ok.candidate.decisions.at(-1).evaluationId).toBe(good);

    // Tier 1 auto-apply: off by default; with it on, only a clean run not below the live score passes.
    const auto: any = await teach(AI, style('Sign off with the shop name'));
    expect(
      (await candidates.maybeAutoApply(orgA, auto.candidate.id, good)).reason,
    ).toBe('setting_off');
    await settings.update(OWNER, { tier1AutoApply: true });
    clearOrgModulesCache();
    const failed = await run(orgA, 'done', 95, 2);
    expect(
      (await candidates.maybeAutoApply(orgA, auto.candidate.id, failed)).reason,
    ).toBe('not_passed');
    const worse = await run(orgA, 'done', 70, 0);
    expect(
      (await candidates.maybeAutoApply(orgA, auto.candidate.id, worse)).reason,
    ).toBe('not_passed');
    const better = await run(orgA, 'done', 85, 0);
    const applied: any = await candidates.maybeAutoApply(
      orgA,
      auto.candidate.id,
      better,
    );
    expect(applied.applied).toBe(true);
    const [av] =
      await client`SELECT rollout_percent, evaluation_id FROM agent_versions WHERE id = ${applied.versionId}`;
    expect(av.rollout_percent).toBe(10);
    expect(av.evaluation_id).toBe(better);
    await versions.setRollout(OWNER, 100);
    await settings.update(OWNER, { tier1AutoApply: false });
    clearOrgModulesCache();
  });

  it("snapshots carry the policy store's active version ids (P3)", async () => {
    const policy = randomUUID();
    const pv1 = randomUUID();
    const pv2 = randomUUID();
    await client`INSERT INTO policies (id, organization_id, kind) VALUES (${policy}, ${orgA}, 'discount_limit')`;
    await client`INSERT INTO policy_versions (id, organization_id, policy_id, version, value, author_kind) VALUES
      (${pv1}, ${orgA}, ${policy}, 1, ${JSON.stringify({ percent: 0 })}::text::jsonb, 'system'),
      (${pv2}, ${orgA}, ${policy}, 2, ${JSON.stringify({ percent: 5 })}::text::jsonb, 'system')`;
    await client`UPDATE policies SET active_version_id = ${pv1} WHERE id = ${policy}`;
    const t: any = await teach(
      OWNER,
      style('Mention the factory visit option'),
    );
    const r: any = await candidates.approve(OWNER, t.candidate.id);
    expect((await versions.get(orgA, r.versionId)).policyVersionIds).toEqual([
      pv1,
    ]);
    // The owner moves the limit in the policy store; a refresh snapshot picks up the new version.
    await client`UPDATE policies SET active_version_id = ${pv2} WHERE id = ${policy}`;
    const v = await versions.attachPolicyVersions(
      OWNER,
      null,
      'Discount limit changed',
    );
    expect(v.policyVersionIds).toEqual([pv2]);
    expect((await providers.getConfig(orgA))!.policyVersionIds).toEqual([pv2]);
    await expect(
      versions.attachPolicyVersions(AI, null, 'x'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('tenant isolation: another org sees none of it (app filter and row-level security)', async () => {
    const [anyA] =
      await client`SELECT id FROM learning_candidates WHERE organization_id = ${orgA} LIMIT 1`;
    await expect(candidates.getCandidate(orgB, anyA.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(
      await candidates.listCandidates(orgB, {
        status: ['approved', 'rejected', 'pending_approval'],
      }),
    ).toEqual([]);
    expect((await candidates.listPlaybook(orgB)).items).toEqual([]);
    expect(await providers.getConfig(orgB)).toBeNull();
    await expect(candidates.approve(OWNER_B, anyA.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const [liveA] =
      await client`SELECT id FROM agent_versions WHERE organization_id = ${orgA} AND status = 'live'`;
    await expect(versions.rollback(OWNER_B, liveA.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // RLS as a non-superuser role (superusers bypass RLS in Postgres).
    try {
      await client`DO $$ BEGIN CREATE ROLE learning_rls_probe NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`;
      await client`GRANT USAGE ON SCHEMA public TO learning_rls_probe`;
      await client`GRANT SELECT ON learning_candidates, playbook_items, agent_versions TO learning_rls_probe`;
    } catch {
      return; // no rights to make a role: the app-level checks above still ran
    }
    const seen = await client.begin(async (tx) => {
      await tx`SET LOCAL ROLE learning_rls_probe`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const r =
        await tx`SELECT count(*)::int AS n FROM public.learning_candidates WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      const own =
        await tx`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgA}`;
      return [r[0].n, own[0].n];
    });
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
  });

  it('legacy reviews map read-only, once, keeping old rejections', async () => {
    const r1 = randomUUID();
    const r2 = randomUUID();
    await client`INSERT INTO ai_learning_reviews (id, organization_id, proposed_rule, status) VALUES
      (${r1}, ${orgB}, ${JSON.stringify({ ruleType: 'behavior_rule', category: 'Tone', proposedRule: 'Never use emojis' })}, 'rejected'),
      (${r2}, ${orgB}, 'Ask for the site city first', 'pending')`;
    const before =
      await client`SELECT id, status, updated_at FROM ai_learning_reviews WHERE organization_id = ${orgB} ORDER BY id`;
    await expect(
      legacy.mapReviews({ ...OWNER_B, kind: 'ai' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const dry = await legacy.mapReviews(OWNER_B);
    expect(dry).toMatchObject({ dryRun: true, toMap: 2, created: 0 });
    const real = await legacy.mapReviews(OWNER_B, { dryRun: false });
    expect(real.created).toBe(2);
    const twice = await legacy.mapReviews(OWNER_B, { dryRun: false });
    expect(twice.toMap).toBe(0);
    const after =
      await client`SELECT id, status, updated_at FROM ai_learning_reviews WHERE organization_id = ${orgB} ORDER BY id`;
    expect(after).toEqual(before);
    // The old rejection keeps its signature: teaching it again is refused.
    const again: any = await teach(OWNER_B, style('Never use emojis'));
    expect(again.outcome).toBe('already_rejected');
  });
});
