import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import type { LearningActor } from './contracts.js';
import { LearningBriefingEditorService } from './learning-briefing-editor.service.js';
import { LearningCandidatesService } from './learning-candidates.service.js';
import { LearningSettingsService } from './learning-settings.service.js';
import { LearningVersionsService } from './learning-versions.service.js';

// Needs a local DB with the learning tables (LEARNING_TEST_DATABASE_URL or BRAIN_V3_TEST_DATABASE_URL).
// Writes only its own test orgs / users and deletes them at the end. No model call.
const url = process.env.LEARNING_TEST_DATABASE_URL || process.env.BRAIN_V3_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('editing the brain text (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new LearningSettingsService(database);
  const versions = new LearningVersionsService(database);
  const editor = new LearningBriefingEditorService(database, versions, settings, { get: () => null } as any);
  const candidates = new LearningCandidatesService(database, settings, versions, {} as any, { get: () => null } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const owner = randomUUID();
  const admin = randomUUID();
  const OWNER: LearningActor = { organizationId: orgA, userId: owner, role: 'owner', kind: 'owner' };
  const ADMIN: LearningActor = { organizationId: orgA, userId: admin, role: 'admin', kind: 'staff' };
  const AI: LearningActor = { organizationId: orgA, userId: owner, role: 'owner', kind: 'ai' };
  const B: LearningActor = { organizationId: orgB, userId: owner, role: 'owner', kind: 'owner' };
  const briefing = 'You are the assistant of a test bakery. Answer first and keep replies short. '.repeat(4);

  const brainOf = async (org: string) => (await client`select settings from organizations where id = ${org}`)[0].settings.chatBrainV3Brain;

  beforeAll(async () => {
    const s = JSON.stringify({
      enabledModules: { learningV3: true },
      chatBrainV3Brain: {
        briefing,
        handbook: [{ topic: 'orders', title: 'Orders', body: 'Take size, date and message.' }],
        hardPolicySummary: '- Never give a discount.\n- Never share a supplier name.',
        teamContacts: [{ name: 'Shop', phone: '+910000011111' }],
      },
    });
    await client`insert into organizations (id, slug, settings) values (${orgA}, ${'brain-' + orgA}, ${s}::text::jsonb),
      (${orgB}, ${'brain-' + orgB}, ${JSON.stringify({ enabledModules: { learningV3: true } })}::text::jsonb)`;
    for (const [id, name] of [[owner, 'Brain Owner'], [admin, 'Brain Admin']])
      await client`insert into users (id, email, name, password_hash) values (${id}, ${id + '@brain.test'}, ${name}, 'x')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    for (const org of [orgA, orgB]) {
      await client`delete from learning_approvals where organization_id = ${org}`;
      await client`delete from learning_candidates where organization_id = ${org}`;
      await client`delete from agent_versions where organization_id = ${org}`;
      await client`delete from audit_logs where organization_id = ${org}`.catch(() => {});
      await client`delete from organizations where id = ${org}`;
    }
    await client`delete from users where id in (${owner}, ${admin})`;
    await client.end();
  });

  it('first save turns the saved setup into version 1 and the change into version 2 (live), settings follow', async () => {
    const before = await editor.get(OWNER);
    expect(before.source).toBe('settings');
    const r = await editor.save(OWNER, {
      briefing: `${briefing}\nBe warm.`,
      hardPolicySummary: '- Never give a discount.',
      changeSummary: 'Warmer tone, one limit fewer',
      mode: 'live',
    });
    expect(r.versionNo).toBe(2);
    expect(r.warnings.join('\n')).toMatch(/hard limit was removed: "Never share a supplier name."/);
    const brain = await brainOf(orgA);
    expect(brain.briefing).toContain('Be warm.');
    expect(brain.hardPolicySummary).toBe('- Never give a discount.');
    const got = await editor.get(OWNER);
    expect(got.history.map((h: any) => [h.versionNo, h.status, h.authorName])).toEqual([
      [2, 'live', 'Brain Owner'],
      [1, 'retired', null],
    ]);
  });

  it('nothing changed, missing summary and an AI saving live are refused', async () => {
    const live = (await editor.get(OWNER)).live!;
    await expect(editor.save(OWNER, { briefing: live.briefing, changeSummary: 'same text', mode: 'draft' })).rejects.toThrow(/Nothing changed/);
    await expect(editor.save(OWNER, { briefing: `${live.briefing} x`, changeSummary: '', mode: 'draft' })).rejects.toThrow(/what you changed/);
    await expect(editor.save(AI, { briefing: `${live.briefing} x`, changeSummary: 'AI wants live', mode: 'live' })).rejects.toThrow(/Only the owner/);
  });

  it('an admin saves a draft (tier 2 = owner); the pointer does not move; the owner makes it live; rollback restores text and limits', async () => {
    await expect(editor.save(ADMIN, { briefing: `${briefing}\nAdmin edit.`, changeSummary: 'Admin edit', mode: 'live' })).rejects.toThrow(/Only the owner/);
    const d = await editor.save(ADMIN, {
      briefing: `${briefing}\nAdmin edit.`,
      teamContacts: [{ name: 'Shop', phone: '+910000011111' }, { name: 'Kitchen', phone: '+910000022222' }],
      changeSummary: 'Admin edit',
      mode: 'draft',
    });
    expect(d.status).toBe('draft');
    expect((await brainOf(orgA)).briefing).not.toContain('Admin edit.');
    const state = await editor.get(OWNER);
    expect(state.pending?.versionNo).toBe(3);
    expect(state.pending?.diff?.contactsChanged).toBe(true);
    await expect(editor.goLive(ADMIN, d.versionId, 100)).rejects.toThrow(/Only the owner/);
    await editor.goLive(OWNER, d.versionId, 100);
    let brain = await brainOf(orgA);
    expect(brain.briefing).toContain('Admin edit.');
    expect(brain.teamContacts).toHaveLength(2);
    const v2 = state.history.find((h: any) => h.versionNo === 2)!;
    await editor.rollback(OWNER, v2.versionId);
    brain = await brainOf(orgA);
    expect(brain.briefing).not.toContain('Admin edit.');
    expect(brain.teamContacts).toHaveLength(1);
    expect(brain.hardPolicySummary).toBe('- Never give a discount.');
  });

  it('a briefing_edit candidate applies its exact text on approval', async () => {
    const created: any = await candidates.proposeBriefingEdit(AI, {
      target: 'handbook',
      topic: 'orders',
      before: 'size, date and message',
      after: 'size, flavour, date and message',
      reason: 'Customers forget the flavour',
    });
    expect(created.outcome).toBe('created');
    expect(created.candidate.learningClass).toBe('briefing_edit');
    await candidates.approve(OWNER, created.candidate.id);
    const live = (await editor.get(OWNER)).live!;
    expect(live.handbook.find((t: any) => t.topic === 'orders')!.body).toBe('Take size, flavour, date and message.');
    expect((await brainOf(orgA)).handbook[0].body).toBe('Take size, flavour, date and message.');
    const again: any = await candidates.proposeBriefingEdit(AI, { target: 'handbook', topic: 'orders', before: 'size, date and message', after: 'x', reason: 'stale' });
    await expect(candidates.approve(OWNER, again.candidate.id)).rejects.toThrow(/no longer/);
  });

  it('tenant isolation: another workspace sees none of it and cannot roll back to its versions', async () => {
    const other = await editor.get(B);
    expect(other.live).toBeNull();
    expect(other.history).toEqual([]);
    const aVersion = (await editor.get(OWNER)).history[0];
    await expect(editor.rollback(B, aVersion.versionId)).rejects.toThrow(/not found/);
    await expect(editor.save(B, { briefing, changeSummary: 'try this', mode: 'draft' })).rejects.toThrow(/no AI setup/);
  });
});
