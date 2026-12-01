import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../../shared/utils/org-modules-gate.util.js';
import { BrainV3SettingsService } from '../brain-v3-settings.service.js';
import { BrainV3SetupService } from './brain-v3-setup.service.js';
import { BRIEFING_HEADINGS, type SectionCall } from './setup-generator.util.js';
import { loadSetup, planSetupLoad, undoSetup } from './setup-loader.util.js';

// Needs a local DB with the learning tables (migration 0452): BRAIN_V3_TEST_DATABASE_URL (e.g. :5433).
// Writes only its own two test orgs and deletes them at the end. No model call (fake section caller).
const url = process.env.BRAIN_V3_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('new AI setup (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new BrainV3SettingsService(database);
  const A = randomUUID();
  const B = randomUUID();
  const owner = { userId: null as any, role: 'owner', kind: 'person' as const };

  const caller = async (call: SectionCall) => {
    const data: Record<string, any> = {
      facts: { facts: [{ key: 'business.name', value: 'Test Bakery', sources: ['profile.companyName'], needs_owner_check: false }] },
      handbook: { topics: [{ topic: 'orders', title: 'Orders', body: 'Take the cake size, the date and the message to write on it.', sources: ['profile.description'] }] },
      limits: { limits: [] },
      briefing: {
        sections: BRIEFING_HEADINGS.sales.map((h) => ({ title: h, text: `${h}: you are the assistant of Test Bakery. Answer first and keep it short. `.repeat(4) })),
      },
    };
    return { data: data[call.section] ?? {}, costUsd: 0, model: 'fake' };
  };

  beforeAll(async () => {
    for (const [id, name] of [[A, 'Test Bakery'], [B, 'Other Shop']]) {
      await client`insert into organizations (id, slug, settings) values (${id}, ${'f5-test-' + id.slice(0, 8)}, '{}'::jsonb)`;
      await client`insert into business_profiles (organization_id, company_name, description, ai_purpose)
        values (${id}, ${name}, ${'We bake custom cakes to order in our shop.'}, 'sales')`;
    }
    const [u] = await client`select id from users limit 1`;
    owner.userId = u?.id ?? null;
  });

  afterAll(async () => {
    for (const id of [A, B]) {
      await client`delete from agent_versions where organization_id = ${id}`;
      await client`delete from business_profiles where organization_id = ${id}`;
      await client`delete from brain_v3_setup_backups where organization_id = ${id}`.catch(() => {});
      await client`delete from organizations where id = ${id}`;
      clearOrgModulesCache(id);
    }
    await client.end();
  });

  it('draft → edit → go live (shadow); the other workspace sees nothing', async () => {
    const svc = new BrainV3SetupService(database, {} as any, settings);
    const s1 = await svc.draft(A, owner, { caller });
    expect(s1.draft).toBeTruthy();
    expect(s1.draft!.facts.map((f: any) => f.key)).toEqual(['business.name']);
    const edited = await svc.editDraft(A, owner, { briefing: `${s1.draft!.briefing}\n\nEdited by the owner.` });
    expect(edited.draft!.briefing).toContain('Edited by the owner.');

    const other = await svc.status(B);
    expect(other.draft).toBeNull();
    await expect(svc.editDraft(B, owner, { briefing: 'x'.repeat(300) })).rejects.toThrow(/no draft/);
    // B's actor cannot approve A's draft through B.
    await expect(svc.goLive(B, owner, { mode: 'shadow', rolloutPercent: 100 })).rejects.toThrow(/no approved setup/);

    const live = await svc.goLive(A, owner, { mode: 'shadow', rolloutPercent: 40 });
    expect(live.approved?.versionId).toBeTruthy();
    expect(live.settings.mode).toBe('shadow');
    expect(live.settings.rolloutPercent).toBe(40);
    const [org] = await client`select settings from organizations where id = ${A}`;
    expect(org.settings.chatBrainV3Brain.briefing).toContain('Edited by the owner.');
    expect(org.settings.chatBrainV3Setup.status).toBe('approved');
    const versions = await client`select status from agent_versions where organization_id = ${A}`;
    expect(versions.map((v: any) => v.status)).toEqual(['live']);

    // A second draft cannot replace the live version without `replace`.
    await svc.draft(A, owner, { caller });
    await expect(svc.approve(A, owner)).rejects.toThrow(/already has a live AI version/);
    const swapped = await svc.approve(A, owner, { replace: true });
    expect(swapped.replaced).toBe(live.approved!.versionId);
  });

  it('only a person approves', async () => {
    const svc = new BrainV3SetupService(database, {} as any, settings);
    await expect(svc.goLive(A, { userId: owner.userId, role: 'owner', kind: 'ai' }, { mode: 'live', rolloutPercent: 10 })).rejects.toThrow(/Only a person/);
  });

  it('loader: backup row, refuses a live version, replaces, undo restores, undo of another workspace refused', async () => {
    const plan = planSetupLoad(
      {
        briefing: { organization_id: B, text: 'You are the assistant of Other Shop. '.repeat(10) },
        handbook: { topics: [{ topic: 'hours', title: 'Hours', body: 'Open every day.' }] },
        businessFacts: { facts: [{ key: 'a', value: 'b' }] },
        hardLimits: { limits: [{ rule: 'Never invent a price.' }] },
        teamContacts: { contacts: [{ name: 'Shop', phone: '+910000011111' }] },
      },
      B,
    );
    const first = await loadSetup(client, B, plan);
    const [b1] = await client`select settings_brain, live_version_id from brain_v3_setup_backups where id = ${first.backupId}`;
    expect(b1.settings_brain).toBeNull();
    expect(b1.live_version_id).toBeNull();
    await expect(loadSetup(client, B, plan)).rejects.toThrow(/already has a live AI version/);
    const second = await loadSetup(client, B, plan, { replace: true });
    expect(second.replaced).toBe(first.versionId);

    await expect(undoSetup(client, A, second.backupId)).rejects.toThrow(/No such backup/);
    await undoSetup(client, B, second.backupId);
    const rows = await client`select id, status from agent_versions where organization_id = ${B} order by version_no`;
    expect(rows.map((r: any) => r.status)).toEqual(['live', 'retired']);
    const [org] = await client`select settings from organizations where id = ${B}`;
    expect(org.settings.chatBrainV3Brain.versionId).toBe(`f5-setup:${first.versionId}`);
    await expect(undoSetup(client, B, second.backupId)).rejects.toThrow(/already undone/);
  });
});
