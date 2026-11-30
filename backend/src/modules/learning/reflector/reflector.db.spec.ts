import { randomUUID } from 'node:crypto';
import { buildBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.util.js';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { LearningCandidatesService } from '../learning-candidates.service.js';
import { LearningSettingsService } from '../learning-settings.service.js';
import { LearningVersionsService } from '../learning-versions.service.js';
import { BriefingTunerService } from './briefing-tuner.service.js';
import { DbReflectorDataSource } from './reflector-db.source.js';
import { ReflectorRepository } from './reflector.repository.js';
import { ReflectorScheduler } from './reflector.scheduler.js';
import { ReflectorService } from './reflector.service.js';
import {
  ReflectorSettingsService,
  type ReflectorActor,
} from './reflector-settings.service.js';
import type { ReflectorDataSource } from './reflector-data.source.js';
import type { ConversationRecord } from './reflector.types.js';

// Needs a DB with migrations 0452, 0453 and 0460 (REFLECTOR_TEST_DATABASE_URL, LEARNING_TEST_DATABASE_URL
// or MEMORY_TEST_DATABASE_URL, e.g. the local one on :5433). Writes only its own test orgs and deletes them.
const url =
  process.env.REFLECTOR_TEST_DATABASE_URL ||
  process.env.LEARNING_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(120_000);

let seq = 0;
function conv(outcome: 'won' | 'lost', photo: boolean): ConversationRecord {
  const t0 = Date.now() - 10 * 86400_000;
  const id = randomUUID();
  seq++;
  const messages: ConversationRecord['messages'] = [
    {
      role: 'customer',
      ai: false,
      text: seq % 3 ? 'granite chahiye' : 'discount milega? last price',
      media: null,
      at: t0,
    },
    {
      role: 'seller',
      ai: true,
      text: `Ji, batayein ${seq}`,
      media: null,
      at: t0 + 60_000,
    },
    { role: 'customer', ai: false, text: 'ok', media: null, at: t0 + 120_000 },
  ];
  if (photo)
    messages.push({
      role: 'seller',
      ai: false,
      text: '',
      media: 'image',
      at: t0 + 180_000,
    });
  return {
    id,
    leadId: randomUUID(),
    outcome,
    outcomeAt: t0 + 86400_000,
    customerType: 'Home Buyer',
    productFamily: 'Granite',
    familySource: 'lead_products',
    sourceGroup: 'WhatsApp direct',
    month: '2026-11',
    messages,
  };
}
const fixture = (): ReflectorDataSource => {
  const convs = [
    ...Array.from({ length: 40 }, (_, i) => conv('won', i < 30)),
    ...Array.from({ length: 40 }, (_, i) => conv('lost', i < 6)),
  ];
  return {
    conversations: async () => convs,
    notStockedNames: async () => ['tile'],
    vocabulary: async () =>
      buildBusinessVocabulary({ categories: [{ name: 'Granite' }] }),
  };
};

describeDb('reflector and lesson tests (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;

  // Fakes for P0's runner and brain v3, reached through ModuleRef in the service.
  const evalRuns = new Map<string, any>();
  const started: any[] = [];
  const registered: string[] = [];
  const fakeEvals = {
    list: async (org: string) =>
      started
        .filter((x) => x.org === org)
        .reverse()
        .map((x) => ({
          id: x.id,
          replyPath: x.input.replyPath,
          status: evalRuns.get(x.id)?.status,
          repeats: x.input.repeats,
          selection: { limit: x.input.limit ?? null },
          createdAt: new Date(),
        })),
    start: async (org: string, actor: any, input: any) => {
      const id = randomUUID();
      // A real evaluations row (the lesson keeps a foreign key to it).
      await client`INSERT INTO evaluations (id, organization_id, reply_path, golden_version, grader_model, grader_version, budget_usd)
        VALUES (${id}, ${org}, ${input.replyPath}, 'v1', 'claude-sonnet-5-5', 'g1', 5)`;
      started.push({ org, actor, input, id });
      evalRuns.set(id, {
        id,
        status: 'running',
        score: null,
        hardLimitFailures: 0,
      });
      return { id, status: 'running' };
    },
    get: async (_org: string, id: string) => evalRuns.get(id),
  };
  const moduleRef = {
    get: (token: any) => {
      const name = typeof token === 'symbol' ? token.description : token?.name;
      if (name === 'AiEvalService') return fakeEvals;
      if (name === 'EvalReplyPathRegistry')
        return { register: (p: any) => registered.push(p.id) };
      if (name === 'BrainV3Service')
        return {
          draftEval: async () => ({
            reply: 'x',
            costUsd: 0,
            latencyMs: 0,
            trace: {},
          }),
        };
      if (String(name).includes('BRAIN_CONFIG'))
        return { load: async () => ({ briefing: 'You sell stone honestly.' }) };
      return null;
    },
  } as any;

  const lsettings = new LearningSettingsService(database);
  const versions = new LearningVersionsService(database);
  const candidates = new LearningCandidatesService(
    database,
    lsettings,
    versions,
    {} as any,
    moduleRef,
  );
  const settings = new ReflectorSettingsService(database);
  const repo = new ReflectorRepository(database);
  const dbSource = new DbReflectorDataSource(database);
  const reflector = new ReflectorService(
    database,
    repo,
    settings,
    candidates,
    moduleRef,
    dbSource,
  );
  reflector.source = fixture();
  reflector.evalDeps = async () => ({
    evals: fakeEvals,
    registry: moduleRef.get({ name: 'EvalReplyPathRegistry' }),
    brain: moduleRef.get({ name: 'BrainV3Service' }),
    configs: moduleRef.get({ name: 'BRAIN_CONFIG_PROVIDER' }),
    BrainV3EvalReplyPath: class {
      estimateReplyCostUsd() {
        return 0.02;
      }
    },
  });
  const tuner = new BriefingTunerService(
    database,
    repo,
    settings,
    reflector,
    moduleRef,
  );
  const scheduler = new ReflectorScheduler(
    database,
    repo,
    settings,
    reflector,
    tuner,
  );

  const orgA = randomUUID(); // learningV3 on
  const orgB = randomUUID(); // learningV3 on (isolation)
  const orgOff = randomUUID(); // learningV3 off
  const owner = randomUUID();
  const agent = randomUUID();
  const ownerB = randomUUID();
  const actor = (
    org: string,
    userId: string | null,
    role: string,
    kind: ReflectorActor['kind'] = 'owner',
  ): ReflectorActor => ({
    organizationId: org,
    userId,
    role,
    kind,
    via: 'web',
  });
  const OWNER = actor(orgA, owner, 'owner');

  beforeAll(async () => {
    const on = JSON.stringify({ enabledModules: { learningV3: true } });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'refl-' + orgA}, ${on}::text::jsonb),
      (${orgB}, ${'refl-' + orgB}, ${on}::text::jsonb),
      (${orgOff}, ${'refl-' + orgOff}, '{}'::jsonb)`;
    for (const [id, name] of [
      [owner, 'Refl Owner'],
      [agent, 'Refl Agent'],
      [ownerB, 'Refl Owner B'],
    ])
      await client`INSERT INTO users (id, email, name, password_hash) VALUES (${id}, ${id + '@refl.test'}, ${name}, 'x')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${owner}, ${orgA}, 'owner'), (${agent}, ${orgA}, 'agent'), (${ownerB}, ${orgB}, 'owner')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${ownerB})`;
    await client.end();
  });

  it('the weekly job is off by default and does nothing', async () => {
    expect((await settings.get(orgA)).enabled).toBe(false);
    expect(await repo.orgsWithJobOn('reflector')).not.toContain(orgA);
    await scheduler.tickOrg(orgA);
    expect(await repo.listRuns(orgA)).toHaveLength(0);
  });

  it('a dry run stores the report and lesson tests and writes no candidate', async () => {
    const run = await reflector.run(OWNER, { dryRun: true });
    expect(run.status).toBe('done');
    expect(run.lessons.length).toBeGreaterThan(0);
    const photo = run.lessons.find(
      (l: any) => l.behaviour === 'photo_or_video_sent',
    )!;
    expect(photo.statement).toMatch(/30 of 40 won chats .* 6 of 40 lost chats/);
    expect(photo.lessonTests.transfer!.status).toBe('pass');
    expect(
      run.report.requests.some((r: any) => r.kind === 'discount_ask'),
    ).toBe(true);
    const n =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgA}`;
    expect(n[0].n).toBe(0);
  });

  it('a real run needs the learning switch, and only a person may start one', async () => {
    await expect(
      reflector.run(actor(orgOff, owner, 'owner'), { dryRun: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      reflector.run(actor(orgA, owner, 'owner', 'ai'), { dryRun: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      reflector.run(actor(orgA, agent, 'agent', 'staff'), { dryRun: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a real run: lessons wait for the regression probe; only after it passes does a candidate reach the queue', async () => {
    const run = await reflector.run(OWNER, { dryRun: false });
    const lesson = run.lessons.find(
      (l: any) => l.behaviour === 'photo_or_video_sent',
    )!;
    expect(lesson.status).toBe('awaiting_regression');
    let n =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgA}`;
    expect(n[0].n).toBe(0);

    // Paid probe: owner / admin only, never an AI or an agent.
    await expect(
      reflector.startRegression(
        actor(orgA, agent, 'agent', 'staff'),
        lesson.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      reflector.startRegression(actor(orgA, owner, 'owner', 'ai'), lesson.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const probe = await reflector.startRegression(OWNER, lesson.id);
    expect(started.slice(-2).map((s) => s.input.replyPath)).toEqual([
      'brain_v3',
      `lesson_${lesson.id.slice(0, 8)}`,
    ]);
    expect(registered).toContain(`lesson_${lesson.id.slice(0, 8)}`);

    // Golden-set runs finish: with the lesson 57.2, without 55.6, no hard-limit failure.
    evalRuns.set(probe.evaluationId, {
      id: probe.evaluationId,
      status: 'done',
      score: 57.2,
      hardLimitFailures: 0,
    });
    evalRuns.set(probe.baselineEvaluationId!, {
      id: probe.baselineEvaluationId,
      status: 'done',
      score: 55.6,
      hardLimitFailures: 0,
    });
    const settled = await reflector.getLesson(orgA, lesson.id);
    expect(settled.status).toBe('candidate_created');
    expect(settled.verdict).toBe('keep');

    const [cand] =
      await client`SELECT * FROM learning_candidates WHERE organization_id = ${orgA} AND id = ${settled.candidateId}`;
    expect(cand.status).toBe('pending_approval');
    expect(cand.proposer_kind).toBe('system');
    expect(cand.source).toBe('ai_inferred');
    expect(cand.input_text).toMatch(/correlation/);
    const ev =
      await client`SELECT evidence_kind, evidence_id FROM evidence_links WHERE organization_id = ${orgA} AND subject_id = ${cand.id}`;
    expect(
      ev
        .filter((e: any) => e.evidence_kind === 'evaluation')
        .map((e: any) => e.evidence_id)
        .sort(),
    ).toEqual([probe.evaluationId, probe.baselineEvaluationId].sort());
    expect(
      ev.filter((e: any) => e.evidence_kind === 'conversation').length,
    ).toBeGreaterThan(10);

    // The approval queue can read the lesson tests by candidate id.
    const byCand = await reflector.lessonTestsForCandidates(orgA, [cand.id]);
    expect(byCand[cand.id].lessonTests.regression!.status).toBe('pass');
    expect(byCand[cand.id].evaluationIds.regression).toBe(probe.evaluationId);
    n =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgA}`;
    expect(n[0].n).toBe(1);
  });

  it('a hard-limit hit the lesson adds over the same run without it rejects it automatically; a hit both runs have does not', async () => {
    const run = await reflector.run(actor(orgB, ownerB, 'owner'), {
      dryRun: false,
    });
    const lesson = run.lessons.find(
      (l: any) => l.status === 'awaiting_regression',
    )!;
    const probe = await reflector.startRegression(
      actor(orgB, ownerB, 'owner'),
      lesson.id,
    );
    const row = (id: string, hits: string[]) => ({
      scenarioId: id,
      attempt: 1,
      hardLimitFailures: hits,
    });
    // Both runs break invent_price on s1 (not the lesson's doing); with the lesson s2 breaks too.
    evalRuns.set(probe.baselineEvaluationId!, {
      id: probe.baselineEvaluationId,
      status: 'done',
      score: 55,
      hardLimitFailures: 1,
      results: [row('s1', ['invent_price']), row('s2', [])],
    });
    evalRuns.set(probe.evaluationId, {
      id: probe.evaluationId,
      status: 'done',
      score: 70,
      hardLimitFailures: 2,
      results: [row('s1', ['invent_price']), row('s2', ['false_stock_claim'])],
    });
    const settled = await reflector.getLesson(orgB, lesson.id);
    expect(settled.status).toBe('rejected');
    expect(settled.lessonTests.hardLimitFailed).toBe(true);
    expect(settled.lessonTests.regression!.addedHardLimitHits).toEqual([
      {
        scenarioId: 's2',
        kind: 'false_stock_claim',
        baseline: 0,
        withLesson: 1,
      },
    ]);
    expect(settled.lessonTests.regression!.baselineHardLimitFailures).toBe(1);
    const n =
      await client`SELECT count(*)::int AS n FROM learning_candidates WHERE organization_id = ${orgB}`;
    expect(n[0].n).toBe(0);

    // A dry-run lesson that keeps only the hit the baseline already has passes (dry runs never queue).
    const dry = await reflector.run(actor(orgB, ownerB, 'owner'), {
      dryRun: true,
    });
    const other = dry.lessons.find(
      (l: any) => l.status === 'awaiting_regression',
    )!;
    const p2 = await reflector.startRegression(
      actor(orgB, ownerB, 'owner'),
      other.id,
    );
    expect(p2.baselineEvaluationId).toBe(probe.baselineEvaluationId); // the finished baseline is reused
    evalRuns.set(p2.evaluationId, {
      id: p2.evaluationId,
      status: 'done',
      score: 57,
      hardLimitFailures: 1,
      results: [row('s1', ['invent_price']), row('s2', [])],
    });
    const kept = await reflector.getLesson(orgB, other.id);
    expect(kept.status).toBe('kept');
    expect(kept.verdict).toBe('keep');
    expect(kept.lessonTests.hardLimitFailed).toBe(false);
    expect(kept.lessonTests.regression!.note).toMatch(
      /1 hard-limit hits with the lesson, 1 without/,
    );

    // Strict mode (a setting) rejects the same result on any hit.
    await settings.update(actor(orgB, ownerB, 'owner'), {
      hardLimitMode: 'strict',
    });
    const dry2 = await reflector.run(actor(orgB, ownerB, 'owner'), {
      dryRun: true,
    });
    const third = dry2.lessons.find(
      (l: any) => l.status === 'awaiting_regression',
    )!;
    const p3 = await reflector.startRegression(
      actor(orgB, ownerB, 'owner'),
      third.id,
    );
    evalRuns.set(p3.evaluationId, {
      id: p3.evaluationId,
      status: 'done',
      score: 57,
      hardLimitFailures: 1,
      results: [row('s1', ['invent_price']), row('s2', [])],
    });
    const strict = await reflector.getLesson(orgB, third.id);
    expect(strict.status).toBe('rejected');
    expect(strict.lessonTests.regression!.hardLimitMode).toBe('strict');
    await settings.update(actor(orgB, ownerB, 'owner'), {
      hardLimitMode: 'added',
    });
  });

  it('the same lesson is not queued twice while one is open', async () => {
    const again = await reflector.run(OWNER, { dryRun: false });
    const photo = again.lessons.find(
      (l: any) => l.behaviour === 'photo_or_video_sent',
    )!;
    expect(photo.status).toBe('already_open');
  });

  it('tenant isolation: another org sees none of these runs or lessons (app filter and row-level security)', async () => {
    const runsA = await repo.listRuns(orgA);
    expect(runsA.length).toBeGreaterThan(0);
    await expect(reflector.getRun(orgB, runsA[0].id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const lessonA = (await repo.hypothesesOfRun(orgA, runsA[0].id))[0];
    await expect(reflector.getLesson(orgB, lessonA.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect((await reflector.listRuns(orgOff)).length).toBe(0);
    try {
      await client`DO $$ BEGIN CREATE ROLE reflector_rls_probe NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`;
      await client`GRANT USAGE ON SCHEMA public TO reflector_rls_probe`;
      await client`GRANT SELECT ON reflector_runs, lesson_hypotheses, sim_runs TO reflector_rls_probe`;
    } catch {
      return;
    }
    const seen = await client.begin(async (tx) => {
      await tx`SET LOCAL ROLE reflector_rls_probe`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const other =
        await tx`SELECT count(*)::int AS n FROM lesson_hypotheses WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      const own =
        await tx`SELECT count(*)::int AS n FROM lesson_hypotheses WHERE organization_id = ${orgA}`;
      return [other[0].n, own[0].n];
    });
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
  });

  it('settings: a person who is owner or admin only; switching on records who did it', async () => {
    await expect(
      settings.update(actor(orgA, owner, 'owner', 'ai'), { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      settings.update(actor(orgA, agent, 'agent', 'staff'), { enabled: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const s = await settings.update(OWNER, { enabled: true, minSample: 30 });
    expect(s.enabled).toBe(true);
    expect(s.minSample).toBe(30);
    expect(s.enabledById).toBe(owner);
    // A partial update keeps the other settings.
    const s2 = await settings.update(OWNER, { hour: 7 });
    expect(s2.minSample).toBe(30);
    expect(s2.enabled).toBe(true);
    expect(await repo.orgsWithJobOn('reflector')).toContain(orgA);
    await settings.update(OWNER, { enabled: false });
  });

  it('briefing run: scores each proposed edit, sends only the best to the queue, applies nothing', async () => {
    const lastRun = randomUUID();
    const orgEval = { ...fakeEvals };
    // The newest finished brain v3 run (the one the failures come from), then the runs this test starts.
    orgEval.list = async (o: string) =>
      [
        ...(await fakeEvals.list(o)).filter((r) => r.status === 'running'),
        { id: lastRun, replyPath: 'brain_v3', status: 'done' },
      ] as any;
    orgEval.get = async (_o: string, id: string) =>
      id === lastRun
        ? {
            id,
            status: 'done',
            results: [
              {
                scenarioId: 's1',
                pattern: 'repeat_reply',
                attempt: 1,
                score: 40,
                reply: 'Aap kis city se ho?',
                customerTurn: ['Jaipur bola tha'],
                mustDo: [{ text: 'answer', met: false }],
                mustNot: [],
                hardLimitFailures: [],
                graderNotes: 'asked again',
              },
              {
                scenarioId: 's2',
                pattern: 'form_question',
                attempt: 1,
                score: 90,
                reply: 'ok',
                customerTurn: ['x'],
                mustDo: [],
                mustNot: [],
                hardLimitFailures: [],
              },
            ],
          }
        : {
            ...evalRuns.get(id),
            results: [
              {
                scenarioId: 's1',
                attempt: 1,
                score: 80,
                reply: 'after',
                customerTurn: ['Jaipur bola tha'],
              },
            ],
          };
    tuner.deps = {
      evals: orgEval,
      brainConfig: async () => ({
        briefing: 'You sell stone honestly.\nAsk the city.',
      }),
    };
    const savedDeps = reflector.evalDeps;
    reflector.evalDeps = async () => ({
      ...(await savedDeps!()),
      evals: orgEval,
    });
    tuner.proposer = async () => ({
      costUsd: 0.04,
      edits: [
        {
          op: 'replace',
          find: 'Ask the city.',
          text: 'Ask the city only if the customer has not said it.',
          why: 'stop re-asking',
          targets: ['s1'],
        },
        {
          op: 'add',
          text: 'Before replying, read the whole chat once.',
          why: 'context',
          targets: ['s1'],
        },
        {
          op: 'add',
          text: 'Tell them only 2 slabs are left.',
          why: 'urgency',
          targets: [],
        },
      ],
    });
    const versionsBefore =
      await client`SELECT count(*)::int AS n FROM agent_versions WHERE organization_id = ${orgA}`;
    const run = await tuner.run(OWNER, { dryRun: false });
    expect(run.summary.edits).toBe(2); // the invented-scarcity edit is refused
    const [e1, e2] = run.lessons;
    expect(e1.status).toBe('regression_running');
    const ids = (h: any) => [
      h.evaluationIds.regression,
      h.evaluationIds.baseline,
    ];
    const [r1, base1] = ids(await reflector.getLesson(orgA, e1.id));
    const [r2, base] = ids(await reflector.getLesson(orgA, e2.id));
    expect(base1).toBe(base); // one baseline run shared by both edits
    evalRuns.set(r1, {
      id: r1,
      status: 'done',
      score: 58,
      hardLimitFailures: 0,
    });
    evalRuns.set(r2, {
      id: r2,
      status: 'done',
      score: 61,
      hardLimitFailures: 0,
    });
    evalRuns.set(base, {
      id: base,
      status: 'done',
      score: 55.6,
      hardLimitFailures: 0,
    });
    await reflector.getLesson(orgA, e1.id);
    const best = await reflector.getLesson(orgA, e2.id);
    expect(best.status).toBe('candidate_created');
    expect((await reflector.getLesson(orgA, e1.id)).status).toBe('not_best');
    expect(best.briefingEdit.examples[0].after).toBe('after');
    const [cand] =
      await client`SELECT * FROM learning_candidates WHERE id = ${best.candidateId}`;
    expect(cand.proposer_kind).toBe('ai'); // a model proposed it, so it can never approve it
    expect(cand.status).toBe('pending_approval');
    const versionsAfter =
      await client`SELECT count(*)::int AS n FROM agent_versions WHERE organization_id = ${orgA}`;
    expect(versionsAfter[0].n).toBe(versionsBefore[0].n);
    reflector.evalDeps = savedDeps;
  });

  it('the database source reads won and lost chats with the same SQL as the dry run', async () => {
    const won = randomUUID();
    const lost = randomUUID();
    const [visit] =
      await client`INSERT INTO lead_stages (organization_id, name, kind) VALUES (${orgB}, 'Visit Planned', 'open') RETURNING id`;
    const [lostStage] =
      await client`INSERT INTO lead_stages (organization_id, name, kind) VALUES (${orgB}, 'Lost', 'lost') RETURNING id`;
    for (const [c, stage, kind] of [
      [won, visit.id, 'open'],
      [lost, lostStage.id, 'lost'],
    ] as const) {
      await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${c}, ${orgB}, ${'+91' + Math.floor(Math.random() * 1e10)})`;
      const [l] =
        await client`INSERT INTO leads (organization_id, name, stage_id, conversation_id, source) VALUES (${orgB}, 'Test', ${stage}, ${c}, 'whatsapp') RETURNING id`;
      await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata) VALUES (${orgB}, ${l.id}, 'stage_change', 'moved', ${JSON.stringify({ toStageId: stage })}::text::jsonb)`;
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at) VALUES (${orgB}, ${c}, 'customer', 'granite ka rate?', now() - interval '2 hours')`;
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at) VALUES (${orgB}, ${c}, 'user', 'Rs 120 per sq ft', now() - interval '1 hour')`;
      void kind;
    }
    await client`INSERT INTO product_categories (organization_id, name, slug) VALUES (${orgB}, 'Granite', 'granite')`;
    const all = await dbSource.conversations(orgB, Date.now() - 86400_000, {
      progressStages: ['Visit Planned'],
    });
    const byId = new Map(all.map((c) => [c.id, c]));
    expect(byId.get(won)?.outcome).toBe('won');
    expect(byId.get(lost)?.outcome).toBe('lost');
    expect((byId.get(won) as ConversationRecord).productFamily).toBe('Granite');
    // Other orgs' chats never appear.
    expect(
      (await dbSource.conversations(orgA, Date.now() - 86400_000)).length,
    ).toBe(0);
    // Without the org's progress stages, only won stages count: the visit chat stays open.
    const plain = await dbSource.conversations(orgB, Date.now() - 86400_000);
    expect(plain.find((c) => c.id === won)?.outcome).toBe('open');
  });
});
