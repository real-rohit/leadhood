import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { saveBusinessProfile } from '../../../shared/utils/business-profile.util.js';
import { MemoryStoreService } from '../../memory/memory-store.service.js';
import { MemorySettingsService } from '../../memory/memory-settings.service.js';
import { OnboardingService } from '../onboarding.service.js';
import { OnboardingAgentService } from './onboarding-agent.service.js';
import type { McpActor } from '../../mcp/mcp-tool.util.js';

// Needs a DB with migrations up to 0365 (ONBOARDING_TEST_DATABASE_URL, or MEMORY_TEST_DATABASE_URL;
// e.g. the local one on :5433). Writes only its own test orgs and removes them at the end.
const url =
  process.env.ONBOARDING_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('onboarding agent (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const onboarding = new OnboardingService(database);
  const store = new MemoryStoreService(database);
  const memorySettings = new MemorySettingsService(database);
  let aiReplies: string[] = [];
  const ai = {
    generateForService: jest.fn(async () => ({
      text: aiReplies.shift() ?? '{}',
    })),
  };
  const agent = new OnboardingAgentService(
    database,
    onboarding,
    store,
    memorySettings,
    { get: () => ai } as any,
  );

  // Stand-in for McpExecutorService.call → update_business_identity (merge, only given fields).
  const toolCalls: { name: string; args: Record<string, unknown> }[] = [];
  agent.setToolCaller(async (a, name, args) => {
    toolCalls.push({ name, args });
    const [cur] = await db
      .select()
      .from(schema.businessProfiles)
      .where(eq(schema.businessProfiles.organizationId, a.organizationId));
    await saveBusinessProfile(db, a.organizationId, {
      ...(cur ?? {}),
      ...(args as any),
      companyName: (args.companyName as string) ?? cur?.companyName,
    });
    return { structuredContent: {} };
  });

  const org = randomUUID();
  const off = randomUUID();
  const owner = randomUUID();
  const agentUser = randomUUID();
  const actor = (
    role = 'owner',
    userId = owner,
    organizationId = org,
  ): McpActor => ({
    organizationId,
    userId,
    role,
    grantedPermissions: [],
    scopes: ['*'],
    apiKeyId: '',
    clientType: 'dashboard',
    kind: 'human',
  });

  beforeAll(async () => {
    const settings = {
      enabledModules: { agentLedOnboarding: true, agentMemoryV2: true },
      memory: { mode: 'shadow' },
      timezone: 'Asia/Kolkata',
      aiSettings: { providerKeys: { gemini: 'test-key-not-real' } },
      onboarding: { dismissedSteps: ['whatsapp_connected'] },
      keepMe: 'untouched',
    };
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${org}, ${'ob-agent-' + org}, ${JSON.stringify(settings)}::jsonb),
      (${off}, ${'ob-agent-' + off}, ${JSON.stringify({ enabledModules: { agentLedOnboarding: false } })}::jsonb)`;
    await saveBusinessProfile(db, org, { companyName: 'Stone Expert' });
    clearOrgModulesCache(org);
    clearOrgModulesCache(off);
  });

  afterAll(async () => {
    await client`DELETE FROM memory_facts WHERE organization_id IN (${org}, ${off})`;
    await client`DELETE FROM onboarding_sessions WHERE organization_id IN (${org}, ${off})`;
    await client`DELETE FROM business_profiles WHERE organization_id IN (${org}, ${off})`;
    await client`DELETE FROM organizations WHERE id IN (${org}, ${off})`;
    await client.end();
  });

  it('is off when an org switches the agentLedOnboarding module off (on by default)', async () => {
    await expect(agent.getSession(actor('owner', owner, off))).rejects.toThrow(
      'off for this organization',
    );
  });

  it('opens a session on the first open step, with editable fields and saved values', async () => {
    const v = await agent.getSession(actor());
    expect(v.currentStep).toBe('mcp_connected');
    expect(v.reply?.key).toBe('webOnboarding.agent.line.welcome');
    const company = v.steps.find((s) => s.id === 'company_profile')!;
    expect(company.done).toBe(true);
    expect(company.fields).toEqual([
      { key: 'companyName', label: 'Company name', value: 'Stone Expert' },
      { key: 'timezone', label: 'Timezone', value: 'Asia/Kolkata' },
    ]);
    // The required steps are done: the read stamps completedAt once (AI credits and the login
    // summary depend on it) and keeps every other setting as it was.
    const [o] =
      await client`SELECT settings FROM organizations WHERE id = ${org}`;
    const stamp = o.settings.onboarding.completedAt;
    expect(typeof stamp).toBe('string');
    expect(o.settings.enabledModules.agentLedOnboarding).toBe(true);
    await agent.getSession(actor());
    const [again] =
      await client`SELECT settings FROM organizations WHERE id = ${org}`;
    expect(again.settings.onboarding.completedAt).toBe(stamp);
  });

  it('a new answer saves straight away as the person, logs it and writes a trusted org fact', async () => {
    aiReplies = [
      '{"intent":"answer","step":"business_identity","patches":[{"step":"business_identity","field":"industry","value":"Marble and granite"}],"confidence":0.93}',
    ];
    const v = await agent.turn(actor(), {
      text: 'hum marble aur granite bechte hain',
      channel: 'web',
    });
    expect(toolCalls.at(-1)).toEqual({
      name: 'update_business_identity',
      args: { industry: 'Marble and granite' },
    });
    expect(v.changes[0]).toMatchObject({
      step: 'business_identity',
      field: 'industry',
      before: null,
      after: 'Marble and granite',
      undone: false,
    });
    expect(v.transcript.map((t) => t.role)).toEqual(['agent', 'user', 'agent']);
    const facts = await store.listLive(org, [{ kind: 'org', id: org }]);
    expect(
      facts.map((f) => [f.slotKey, f.text, f.trusted, f.provenance]),
    ).toEqual([
      [
        'onboarding.business_identity.industry',
        'Industry: Marble and granite',
        true,
        'owner',
      ],
    ]);
    // The write finished the required steps: completedAt is stamped (atomically, other keys kept).
    const [o] =
      await client`SELECT settings FROM organizations WHERE id = ${org}`;
    expect(typeof o.settings.onboarding.completedAt).toBe('string');
    expect(o.settings.keepMe).toBe('untouched');
    expect(o.settings.onboarding.dismissedSteps).toEqual([
      'whatsapp_connected',
    ]);
  });

  it('a change to a saved value waits for a yes, then writes; undo puts it back', async () => {
    aiReplies = [
      '{"intent":"edit_field","patches":[{"step":"company_profile","field":"companyName","value":"Shree Ram Stone"}],"confidence":0.9}',
    ];
    const ask = await agent.turn(actor(), {
      text: 'company ka naam Shree Ram Stone karo',
      channel: 'app',
    });
    expect(ask.pendingConfirm).toEqual({
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: 'Shree Ram Stone',
    });
    const callsBefore = toolCalls.length;
    expect(
      ask.steps.find((s) => s.id === 'company_profile')!.fields[0].value,
    ).toBe('Stone Expert');

    const yes = await agent.turn(actor(), {
      action: { type: 'confirm' },
      channel: 'app',
    });
    expect(toolCalls.length).toBe(callsBefore + 1);
    expect(yes.pendingConfirm).toBeNull();
    expect(
      yes.steps.find((s) => s.id === 'company_profile')!.fields[0].value,
    ).toBe('Shree Ram Stone');
    expect(yes.changes[0]).toMatchObject({
      field: 'companyName',
      before: 'Stone Expert',
      after: 'Shree Ram Stone',
    });

    const undo = await agent.turn(actor(), {
      action: { type: 'undo' },
      channel: 'web',
    });
    expect(undo.reply?.key).toBe('webOnboarding.agent.line.undone');
    expect(
      undo.steps.find((s) => s.id === 'company_profile')!.fields[0].value,
    ).toBe('Stone Expert');
    expect(undo.changes[0].undone).toBe(true);
    const [slot] = await store
      .listLive(org, [{ kind: 'org', id: org }])
      .then((f) =>
        f.filter((x) => x.slotKey === 'onboarding.company_profile.companyname'),
      );
    expect(slot.text).toBe('Company name: Stone Expert');
  });

  it('go back only moves the step; keys in chat never reach the model or the transcript', async () => {
    const back = await agent.turn(actor(), {
      action: { type: 'goto_step', step: 'company_profile' },
      channel: 'web',
    });
    expect(back.currentStep).toBe('company_profile');
    const calls = ai.generateForService.mock.calls.length;
    const secret = await agent.turn(actor(), {
      text: 'my gemini key is AIzaSyA1234567890abcdefghijklmnop',
      channel: 'web',
    });
    expect(ai.generateForService.mock.calls.length).toBe(calls);
    expect(secret.currentStep).toBe('ai_key');
    expect(JSON.stringify(secret.transcript)).not.toContain('AIzaSy');
  });

  it('a member cannot write setup answers or dismiss org steps', async () => {
    const v = await agent.answer(actor('agent', agentUser), {
      step: 'business_identity',
      field: 'industry',
      value: 'Tiles',
    });
    expect(v.reply?.key).toBe('webOnboarding.agent.line.ownerOnly');
    await expect(
      onboarding.completeStep(agentUser, org, 'agent', 'business_identity'),
    ).rejects.toThrow('owner or admin');
  });

  it('skip dismisses the step; reopen undoes the dismiss without touching other settings', async () => {
    const v = await agent.turn(actor(), {
      action: { type: 'skip', step: 'pipeline' },
      channel: 'web',
    });
    expect(v.steps.find((s) => s.id === 'pipeline')!.done).toBe(true);
    const back = await onboarding.reopenStep(owner, org, 'owner', 'pipeline');
    expect(back.steps.find((s) => s.id === 'pipeline')!.done).toBe(false);
    const [o] =
      await client`SELECT settings FROM organizations WHERE id = ${org}`;
    expect(o.settings.onboarding.dismissedSteps).toEqual([
      'whatsapp_connected',
    ]);
    expect(o.settings.keepMe).toBe('untouched');
  });

  it('keeps one session per person per org', async () => {
    const rows = await db
      .select()
      .from(schema.onboardingSessions)
      .where(
        and(
          eq(schema.onboardingSessions.organizationId, org),
          eq(schema.onboardingSessions.userId, owner),
        ),
      );
    expect(rows).toHaveLength(1);
  });
});
