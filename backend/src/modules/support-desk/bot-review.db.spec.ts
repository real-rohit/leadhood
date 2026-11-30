import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import type { Understood } from '../learning/contracts.js';
import { LearningCandidatesService } from '../learning/learning-candidates.service.js';
import { LearningSettingsService } from '../learning/learning-settings.service.js';
import { LearningVersionsService } from '../learning/learning-versions.service.js';
import { BotReviewActionsService, type ReviewMember } from './bot-review-actions.service.js';
import { BotReviewImageService } from './bot-review-image.service.js';
import type { BotReviewRef } from './bot-review.util.js';

// Needs a DB with migrations 0450c (brain_v3_turns), 0452 (learning) and 0478 (bot_review_verdicts):
// BOT_REVIEW_TEST_DATABASE_URL or LEARNING_TEST_DATABASE_URL (e.g. the local one on :5433). Writes
// only its own test orgs / users and deletes them at the end. No WhatsApp: Evolution is a fake.
const url = process.env.BOT_REVIEW_TEST_DATABASE_URL || process.env.LEARNING_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('bot review v2 actions (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const classifier = {
    classify: async (_org: string, input: any): Promise<Understood> => ({
      learningClass: 'style',
      kind: 'style',
      when: {},
      doText: `Lesson: ${String(input.text).split('Right answer from the team: ')[1] ?? input.text}`.slice(0, 300),
      conflictsWith: [],
      summary: 'x',
    }),
  } as any;
  const noModules = { get: () => { throw new Error('not in this test'); } } as any;
  const settings = new LearningSettingsService(database);
  const versions = new LearningVersionsService(database);
  const candidates = new LearningCandidatesService(database, settings, versions, classifier, noModules);
  const paused: any[] = [];
  const ledger: any[] = [];
  const moduleRef = { get: () => null } as any;
  const store = new Map<string, string>();
  const redis = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => void store.set(k, v),
    del: async (k: string) => void store.delete(k),
    setIfNotExists: async (k: string, v: string) => (store.has(k) ? false : (store.set(k, v), true)),
  } as any;
  const sent: string[] = [];
  let n = 0;
  const evolution = { sendText: async (_i: string, _g: string, text: string) => (sent.push(text), { key: { id: `WA${++n}` } }) } as any;
  const actions = new BotReviewActionsService(database, redis, evolution, moduleRef).use({
    LearningCandidatesService: candidates,
    LearningVersionsService: versions,
    LearningSettingsService: settings,
    InboxService: { pauseAi: async (...a: any[]) => paused.push(a) },
    LedgerService: { append: async (e: any) => ledger.push(e) },
  });

  const orgA = randomUUID(); // learningV3 on
  const orgB = randomUUID(); // learningV3 on (isolation)
  const orgOff = randomUUID(); // learningV3 off
  const owner = randomUUID();
  const agent = randomUUID();
  const convA = randomUUID();
  const custMsg = randomUUID();
  const aiMsg = randomUUID();
  const turnA = randomUUID();
  const groupId = randomUUID();
  const group = { id: groupId, group_jid: '1203@g.us', provider_instance_id: 'inst' };
  const OWNER: ReviewMember = { id: owner, name: 'Owner', role: 'owner' };
  const AGENT: ReviewMember = { id: agent, name: 'Agent', role: 'agent' };
  const src = (text: string) => ({ messageId: randomUUID(), participantJid: '91980@s.whatsapp.net', phone: '919800000001', name: 'X', text });
  const ref = (org = orgA): BotReviewRef => ({
    tenantOrgId: org,
    conversationId: convA,
    messageId: aiMsg,
    customer: 'Ravi',
    customerText: 'white marble rate?',
    reply: 'Spain White ₹145/sqft',
    photos: [],
    engine: 'v3',
    turnRowId: turnA,
    customerMessageId: custMsg,
  });
  const act = (o: Partial<Parameters<BotReviewActionsService['handle']>[0]>) =>
    actions.handle({ group, tenantOrg: orgA, ref: ref(), source: src('x'), member: AGENT, action: 'wrong', rest: '', via: 'text', ...o });

  beforeAll(async () => {
    const on = JSON.stringify({ enabledModules: { learningV3: true } });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'br-' + orgA}, ${on}::text::jsonb), (${orgB}, ${'br-' + orgB}, ${on}::text::jsonb), (${orgOff}, ${'br-' + orgOff}, '{}'::jsonb)`;
    for (const [id, name] of [[owner, 'BR Owner'], [agent, 'BR Agent']])
      await client`INSERT INTO users (id, email, name, password_hash) VALUES (${id}, ${id + '@br.test'}, ${name}, 'x')`;
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${convA}, ${orgA}, ${'+91' + Date.now()})`;
    await client`INSERT INTO messages (id, organization_id, conversation_id, sender_type, content) VALUES
      (${custMsg}, ${orgA}, ${convA}, 'customer', 'white marble rate?'), (${aiMsg}, ${orgA}, ${convA}, 'user', 'Spain White ₹145/sqft')`;
    await client`INSERT INTO brain_v3_turns (id, organization_id, conversation_id, mode, status, customer_message_id, reply_message_id, turn_id)
      VALUES (${turnA}, ${orgA}, ${convA}, 'live', 'sent', ${custMsg}, ${aiMsg}, 'turn-a')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent})`;
    await client.end();
  });

  it('wrong + right answer → a candidate proposed by the staff member, with the evidence', async () => {
    const r = await act({ rest: 'Spain White is ₹125/sqft for 18 mm' });
    expect(r.outcome).toBe('created');
    const [c] = await client`SELECT proposer_kind, proposer_id, status, source FROM learning_candidates WHERE id = ${r.candidateId!}`;
    expect(c).toMatchObject({ proposer_kind: 'staff', proposer_id: agent, status: 'pending_approval', source: 'corrected_reply' });
    const ev = await client`SELECT evidence_kind, evidence_id FROM evidence_links WHERE organization_id = ${orgA} AND subject_id = ${r.candidateId!}`;
    const kinds = ev.map((e: any) => `${e.evidence_kind}:${e.evidence_id}`);
    expect(kinds).toEqual(expect.arrayContaining([`message:${aiMsg}`, `message:${custMsg}`, `conversation:${convA}`, `brain_v3_turn:${turnA}`]));
    expect(kinds.some((k: string) => k.startsWith('bot_review_verdict:'))).toBe(true);
    const [v] = await client`SELECT verdict, engine, outcome, candidate_id, right_answer FROM bot_review_verdicts WHERE organization_id = ${orgA} AND candidate_id = ${r.candidateId!}`;
    expect(v).toMatchObject({ verdict: 'wrong', engine: 'v3', outcome: 'created', right_answer: 'Spain White is ₹125/sqft for 18 mm' });
    expect(sent.at(-1)).toContain('Saved as a lesson for the new AI');
    expect(ledger.some((e) => e.type === 'owner_correction' && e.payload.verdict === 'wrong')).toBe(true);
  });

  it('the proposer cannot approve; the owner can; undo goes back', async () => {
    const r = await act({ rest: 'Ask the city before the freight' });
    const own = await actions.decide({ group, tenantOrg: orgA, source: src('yes'), member: AGENT, candidateId: r.candidateId!, decision: 'approve' });
    expect(own.outcome).toBe('refused');
    expect(own.error).toMatch(/someone else/);
    const first = await actions.decide({ group, tenantOrg: orgA, source: src('haan'), member: OWNER, candidateId: r.candidateId!, decision: 'approve' });
    expect(first.outcome).toBe('approved');
    // A second lesson on top, then undo it from the group.
    const r2 = await act({ rest: 'Offer the catalogue link after two photos' });
    const second = await actions.decide({ group, tenantOrg: orgA, source: src('yes'), member: OWNER, candidateId: r2.candidateId!, decision: 'approve' });
    expect(second.outcome).toBe('approved');
    const verKey = [...store.keys()].filter((k) => k.startsWith(`sd:review:ver:${groupId}:`)).at(-1)!;
    const undo = await actions.decide({ group, tenantOrg: orgA, source: src('undo'), member: OWNER, versionRef: JSON.parse(store.get(verKey)!), decision: 'undo' });
    expect(undo).toMatchObject({ outcome: 'rolled_back', versionNo: first.versionNo });
  });

  it('correct: a signal; from the owner also a good example to approve', async () => {
    expect((await act({ action: 'correct' })).outcome).toBe('saved');
    expect((await act({ action: 'correct', member: OWNER })).outcome).toBe('example_created');
    expect(ledger.filter((e) => e.type === 'owner_correction' && e.payload.verdict === 'correct')).toHaveLength(2);
  });

  it('give to a person: pauses the chat with a hand-over task, like v3 does', async () => {
    expect((await act({ action: 'person', rest: 'call him' })).outcome).toBe('handover');
    expect(paused.at(-1)).toEqual([orgA, null, convA, expect.stringContaining('call him'), 'paused_by_system', { escalationCategory: 'handoff', createHumanTask: true }]);
  });

  it('wrong without the answer asks for it; learning off saves the verdict only; not a member: nothing', async () => {
    expect((await act({ rest: '' })).outcome).toBe('asked_right_answer');
    expect(await actions.waitingRightAnswer(groupId, '919800000001')).toMatchObject({ expect: 'right_answer', turnRowId: turnA });
    const off = await actions.handle({ group, tenantOrg: orgOff, ref: ref(orgOff), source: src('2 x'), member: AGENT, action: 'wrong', rest: 'x', via: 'text' });
    expect(off.outcome).toBe('learning_off');
    expect((await act({ member: null, rest: 'x' })).outcome).toBe('not_member');
    expect((await actions.handle({ group, tenantOrg: orgB, ref: ref(orgA), source: src('1'), member: AGENT, action: 'correct', rest: '', via: 'text' })).outcome).toBe('wrong_workspace');
  });

  it('tenant isolation: counts per workspace, and row-level security on the verdicts', async () => {
    const day = (d: number) => new Date(Date.now() + d * 86400_000);
    const a = await actions.verdictCounts(orgA, day(-1), day(1));
    expect(a.correct).toBe(2);
    expect(a.wrong).toBeGreaterThanOrEqual(3);
    expect(a.person).toBe(1);
    expect(a.wrongReasons.length).toBeGreaterThanOrEqual(3);
    expect(await actions.verdictCounts(orgB, day(-1), day(1))).toEqual({ correct: 0, wrong: 0, person: 0, wrongReasons: [] });
    try {
      await client`DO $$ BEGIN CREATE ROLE bot_review_rls_probe NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`;
      await client`GRANT USAGE ON SCHEMA public TO bot_review_rls_probe`;
      await client`GRANT SELECT ON bot_review_verdicts TO bot_review_rls_probe`;
    } catch {
      return; // no rights to make a role: the org filter checks above still ran
    }
    const seen = await client.begin(async (tx) => {
      await tx`SET LOCAL ROLE bot_review_rls_probe`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const other = await tx`SELECT count(*)::int AS n FROM bot_review_verdicts WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      const own = await tx`SELECT count(*)::int AS n FROM bot_review_verdicts WHERE organization_id = ${orgA}`;
      return [other[0].n, own[0].n];
    });
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
  });

  it('chat picture data: only this chat of this workspace, no internal notes, reviewed reply marked', async () => {
    const images = new BotReviewImageService(database, { readObject: async () => null } as any);
    const note = randomUUID();
    await client`INSERT INTO messages (id, organization_id, conversation_id, sender_type, content, is_internal) VALUES (${note}, ${orgA}, ${convA}, 'user', 'INTERNAL: owner says give 5% max', true)`;
    const req = { conversationId: convA, customer: 'Ravi', channel: 'WhatsApp', reviewedMessageId: aiMsg, reviewedAt: new Date(Date.now() + 1000).toISOString(), cap: 20 };
    const t = await images.buildThread({ ...req, organizationId: orgA });
    expect(t).not.toBeNull();
    expect(t!.messages.map((m) => m.id)).toEqual(expect.arrayContaining([custMsg, aiMsg]));
    expect(t!.messages.some((m) => m.id === note || m.text.includes('INTERNAL'))).toBe(false);
    expect(t!.messages.find((m) => m.id === aiMsg)?.reviewed).toBe(true);
    // Another workspace asking for this chat gets nothing.
    expect(await images.buildThread({ ...req, organizationId: orgB })).toBeNull();
  });
});
