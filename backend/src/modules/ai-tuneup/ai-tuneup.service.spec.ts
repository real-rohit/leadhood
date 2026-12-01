import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AiTuneupService } from './ai-tuneup.service.js';
import type { TuneupActor } from './ai-tuneup.types.js';
import { memoryDb } from './test-utils/memory-db.js';
import type { Responder } from './test-utils/fake-db.js';

const ORG = 'a0000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-04T10:00:00.000Z'); // Wednesday, week of Monday 2026-11-02 (IST)

const owner: TuneupActor = { userId: 'u-owner', role: 'owner', via: 'web' };
const admin: TuneupActor = { userId: 'u-admin', role: 'admin', via: 'web' };
const manager: TuneupActor = { userId: 'u-mgr', role: 'manager', via: 'web' };
const superAdminAsOwner: TuneupActor = { userId: 'u-super', role: 'owner', via: 'web' }; // guard fallback
const agent: TuneupActor = { userId: null, role: 'owner', via: 'mcp', apiKeyId: 'key-1' };

const MEMBERS = ['u-owner', 'u-admin', 'u-mgr', 'u1', 'u2', 'u3'].map((userId) => ({ organizationId: ORG, userId, role: 'agent', blockedAt: null }));

function build(opts: { settings?: Record<string, unknown>; responders?: Responder[]; memberships?: Array<Record<string, unknown>> } = {}) {
  const db = memoryDb({
    org: { id: ORG, name: 'Stone eXpert', settings: { timezone: 'Asia/Kolkata', ...(opts.settings || {}) } },
    responders: opts.responders ?? [],
    memberships: opts.memberships ?? MEMBERS,
  });
  const health = {
    usageColumns: jest.fn(async () => new Set<string>()),
    tiles: jest.fn(async () => []),
  } as any;
  const aiCore = {
    getSpendCapStatus: jest.fn(async () => ({ dailySpendCapUsd: 5, spentTodayUsd: 1.25, pausedAt: null })),
    getMonitoringStats: jest.fn(async () => ({ totalCost: 0, promptTokens: 0, cachedTokens: 0, breakdown: [] })),
    getRuleImprovementSettings: jest.fn(async () => ({ maxCoreRules: 25 })),
    estimateCredits: jest.fn(async (usd: number) => usd * 264),
  } as any;
  const service = new AiTuneupService({ db } as any, health, aiCore);
  return { service, db, health, aiCore };
}

/** provider_errors has waiting chats → stays pending (needs a decision). */
const WAITING: Responder = { match: /FROM conversations/, rows: [{ waiting: 2, oldest: NOW.toISOString() }] };

describe('AiTuneupService', () => {
  it('ensureCurrentRun is idempotent under two concurrent calls: one run, six tasks, anchor pinned, week 1', async () => {
    const { service, db } = build();
    const [a, b] = await Promise.all([service.ensureCurrentRun(ORG, NOW), service.ensureCurrentRun(ORG, NOW)]);
    expect(db.store.runs).toHaveLength(1);
    expect(db.store.tasks).toHaveLength(6);
    expect(a.run.id).toBe(b.run.id);
    expect(a.run.weekStart).toBe('2026-11-02');
    expect(a.run.weekNo).toBe(1);
    expect(a.tasks.map((t: any) => t.key)).toEqual(['label_mistakes', 'pending_rule_reviews', 'provider_errors', 'money_and_cache', 'offers_and_models', 'catalogue_gaps']);
    expect(db.store.orgs[0].settings.aiTuneup.anchorWeekStart).toBe('2026-11-02');
    // Second week after the anchor rotates to week 2.
    const next = await service.ensureCurrentRun(ORG, new Date('2026-11-11T10:00:00.000Z'));
    expect(next.run.weekNo).toBe(2);
    expect(next.tasks.map((t: any) => t.key).slice(3)).toEqual(['judge_precision', 'new_mistake_cluster', 'prompt_hygiene']);
  });

  it('getCurrent runs stale non-nightly checks, auto-closes nothing_to_do, never aggregates for nightly tasks', async () => {
    const { service, db } = build({ responders: [WAITING] });
    const payload = (await service.getCurrent(ORG, manager, {}, NOW)) as Exclude<Awaited<ReturnType<AiTuneupService['getCurrent']>>, { preview: boolean }>;
    const byKey = Object.fromEntries(payload.tasks.map((t) => [t.key, t]));
    expect(byKey.label_mistakes.status).toBe('nothing_to_do');
    expect(byKey.label_mistakes.doneBy).toBe('system');
    expect(byKey.provider_errors.status).toBe('pending');
    expect(byKey.money_and_cache.nightly).toBe(true);
    expect(byKey.money_and_cache.findings.summary?.[0]).toMatch(/computed once a night/);
    expect(db.calls.some((c: string) => /ai_usage_logs/.test(c))).toBe(false);
    expect(payload.canAct).toBe(false);
    expect(payload.guide).toMatch(/AI TUNE-UP/);
    expect(payload.prompt).toMatch(/Stone eXpert \(week 1 of 4: Money & cache\)/);
    expect(payload.weekEnd).toBe('2026-11-08');
    // Findings younger than 10 minutes are not recomputed on the next open.
    const calls = db.calls.length;
    await service.getCurrent(ORG, manager, {}, new Date(NOW.getTime() + 60_000));
    expect(db.calls.length).toBe(calls + 0 + 1); // only the mcp_api_keys "connected" probe
    await service.getCurrent(ORG, manager, { refresh: true }, new Date(NOW.getTime() + 60_000));
    expect(db.calls.length).toBeGreaterThan(calls + 1);
  });

  it('managers may read but not act; owner, admin and super admin (as owner) may act', async () => {
    const { service } = build({ responders: [WAITING] });
    await service.getCurrent(ORG, manager, {}, NOW);
    await expect(service.refreshTask(ORG, 'provider_errors', manager, NOW)).rejects.toThrow(ForbiddenException);
    await expect(service.decide(ORG, 'provider_errors', { choiceKey: 'leave' }, manager, NOW)).rejects.toThrow('Only an owner or admin can run the AI Tune-up');
    await expect(service.skip(ORG, 'provider_errors', 'later', manager, NOW)).rejects.toThrow(ForbiddenException);
    await expect(service.updateSettings(ORG, manager, { hour: 10 })).rejects.toThrow(ForbiddenException);
    await expect(service.refreshTask(ORG, 'provider_errors', admin, NOW)).resolves.toMatchObject({ task: { status: 'in_progress' } });
    await expect(service.refreshTask(ORG, 'provider_errors', superAdminAsOwner, NOW)).resolves.toBeTruthy();
    await expect(service.refreshTask(ORG, 'provider_errors', owner, NOW)).resolves.toMatchObject({
      spendCapHeadroom: { dailyCapUsd: 5, spentTodayUsd: 1.25, remainingUsd: 3.75 },
      mcpTools: expect.arrayContaining([{ name: 'resume_ai_provider_waiting', write: true }]),
    });
  });

  it('complete refuses without a decision when ownerPart is set, validates choice keys, then closes', async () => {
    const { service } = build({ responders: [WAITING] });
    await service.getCurrent(ORG, owner, {}, NOW);
    await expect(service.complete(ORG, 'provider_errors', { summary: 'done' }, owner, NOW)).rejects.toThrow(
      "Record the owner's decision first (decide_ai_tuneup_task)",
    );
    await expect(service.decide(ORG, 'provider_errors', { choiceKey: 'approve' }, owner, NOW)).rejects.toThrow(BadRequestException);
    await expect(service.decide(ORG, 'provider_errors', { choiceKey: 'resume_ai', items: [{ id: 'x', choiceKey: 'resume_ai' }] }, owner, NOW)).rejects.toThrow(
      /one choice, not per-item/,
    );
    const decided = await service.decide(ORG, 'provider_errors', { choiceKey: 'resume_ai', note: 'go' }, owner, NOW);
    expect(decided.status).toBe('in_progress');
    expect(decided.decision).toMatchObject({ choiceKey: 'resume_ai', note: 'go', byUserId: 'u-owner', via: 'web' });
    const done = await service.complete(ORG, 'provider_errors', { summary: 'Resumed 2 chats' }, owner, NOW);
    expect(done.status).toBe('done');
    expect(done.doneBy).toBe('user');
    expect(done.result).toMatchObject({ summary: 'Resumed 2 chats', mcpCalls: [] });
    await expect(service.complete(ORG, 'nope', {}, owner, NOW)).rejects.toThrow(/Unknown Tune-up task/);
    await expect(service.complete(ORG, 'judge_precision', {}, owner, NOW)).rejects.toThrow(/not on this week/);
  });

  it('per-item decisions respect maxItems and per-item choice keys', async () => {
    const { service } = build({
      responders: [{ match: /AS unlabelled/, rows: [{ unlabelled: 20 }] }],
    });
    await service.getCurrent(ORG, owner, {}, NOW);
    const tooMany = Array.from({ length: 16 }, (_, i) => ({ id: `m${i}`, choiceKey: 'confirmed' }));
    await expect(service.decide(ORG, 'label_mistakes', { choiceKey: 'confirmed', items: tooMany }, owner, NOW)).rejects.toThrow(/At most 15 items/);
    await expect(service.decide(ORG, 'label_mistakes', { choiceKey: 'confirmed', items: [{ id: 'm1', choiceKey: 'wont_fix' }] }, owner, NOW)).rejects.toThrow(
      /choiceKey must be one of: confirmed, false_positive, unsure/,
    );
    const ok = await service.decide(ORG, 'label_mistakes', { choiceKey: 'confirmed', items: [{ id: 'm1', choiceKey: 'confirmed' }, { id: 'm2', choiceKey: 'false_positive' }] }, owner, NOW);
    expect(ok.decision?.items).toEqual([{ id: 'm1', choiceKey: 'confirmed' }, { id: 'm2', choiceKey: 'false_positive' }]);
  });

  it('an MCP agent: run counts agentRuns, complete fills mcpCalls from the audit log and ignores agent-supplied lists', async () => {
    const audit: Responder = {
      match: /FROM mcp_audit_logs/,
      rows: [{ tool_name: 'list_ai_provider_waiting', count: 1 }, { tool_name: 'resume_ai_provider_waiting', count: 2 }],
    };
    const { service, db } = build({ responders: [WAITING, audit] });
    await service.getCurrent(ORG, agent, {}, NOW);
    const started = new Date(NOW.getTime() + 5 * 60_000);
    await service.refreshTask(ORG, 'provider_errors', agent, started);
    expect(db.store.runs[0].agentRuns).toBe(1);
    expect(db.store.tasks.find((t: any) => t.key === 'provider_errors').runStartedAt).toEqual(started);
    await service.decide(ORG, 'provider_errors', { choiceKey: 'resume_ai' }, agent, started);
    const done = await service.complete(ORG, 'provider_errors', { summary: 'ok', mcpCalls: [{ tool: 'delete_lead', count: 9 }] } as any, agent, started);
    expect(done.doneBy).toBe('agent');
    expect(done.result?.mcpCalls).toEqual([
      { tool: 'list_ai_provider_waiting', count: 1 },
      { tool: 'resume_ai_provider_waiting', count: 2 },
    ]);
    const auditCall = db.calls.find((c: string) => /FROM mcp_audit_logs/.test(c));
    expect(auditCall).toMatch(/api_key_id = \?/);
  });

  it('skip closes the task; the run closes when every task is done / skipped / nothing_to_do', async () => {
    const { service, db } = build({ responders: [WAITING] });
    const payload = await service.getCurrent(ORG, owner, {}, NOW);
    const open = payload.tasks.filter((t) => t.status === 'pending');
    for (const t of open) await service.skip(ORG, t.key, 'not this week', owner, NOW);
    expect(db.store.runs[0].status).toBe('done');
    expect(db.store.runs[0].completedAt).toEqual(NOW);
    const h = await service.history(ORG, 4);
    expect(h.runs[0]).toMatchObject({ weekNo: 1, weekLabel: 'Money & cache', skipped: open.length, nothingToDo: 6 - open.length, open: 0 });
  });

  it('updateSettings keeps unset fields and replaces the recipient list', async () => {
    const { service } = build({ settings: { aiTuneup: { hour: 8, weekday: 2, recipients: ['u1', 'u2'] } } });
    expect(await service.getSettings(ORG)).toMatchObject({ enabled: true, hour: 8, weekday: 2, recipients: ['u1', 'u2'], whatsapp: false, reminder: true });
    const next = await service.updateSettings(ORG, owner, { whatsapp: true, recipients: ['u3'], hour: undefined });
    expect(next).toMatchObject({ enabled: true, hour: 8, weekday: 2, recipients: ['u3'], whatsapp: true, reminder: true });
    const back = await service.updateSettings(ORG, owner, { recipients: 'owners_admins', enabled: false, anchorWeekStart: '2026-10-26' });
    expect(back).toMatchObject({ recipients: 'owners_admins', enabled: false, hour: 8, anchorWeekStart: '2026-10-26' });
  });

  it('updateSettings refuses recipients who are not (non-blocked) members of this org', async () => {
    const { service } = build({
      memberships: [...MEMBERS, { organizationId: ORG, userId: 'u-blocked', role: 'agent', blockedAt: new Date() }, { organizationId: 'other-org', userId: 'u-other', role: 'owner', blockedAt: null }],
    });
    await expect(service.updateSettings(ORG, owner, { recipients: ['u1', 'u-other'] })).rejects.toThrow(/not a member of this workspace: u-other/);
    await expect(service.updateSettings(ORG, owner, { recipients: ['u-blocked'] })).rejects.toThrow(BadRequestException);
    expect((await service.getSettings(ORG)).recipients).toBe('owners_admins');
    expect(await service.memberUserIds(ORG, ['u1', 'u-other', 'u-blocked', ''])).toEqual(new Set(['u1']));
    await expect(service.updateSettings(ORG, owner, { recipients: ['u1', 'u2'] })).resolves.toMatchObject({ recipients: ['u1', 'u2'] });
  });

  it('label_mistakes completes after labels without a stored decision; decisionNeeded=false tasks complete too', async () => {
    const { service } = build({
      responders: [
        { match: /AS unlabelled/, rows: [{ unlabelled: 20 }] },
        { match: /reviewed_at >= \?/, rows: [{ done: 3 }] },
        { match: /FROM template_offers/, rows: [{ id: 'o1', title: 'Diwali', template_name: 'diwali', valid_until: '2026-10-01' }] },
      ],
    });
    await service.getCurrent(ORG, owner, {}, NOW);
    // Labels are saved row by row through PATCH /ai/mistakes/:id, never through decide().
    const done = await service.complete(ORG, 'label_mistakes', { summary: '3 labelled' }, owner, NOW);
    expect(done.status).toBe('done');
    // A per-item task with items and no decision still needs one.
    await expect(service.complete(ORG, 'offers_and_models', { summary: 'x' }, owner, NOW)).rejects.toThrow(/Record the owner's decision first/);
    // money_and_cache: no snapshot → the cap question does not apply → closes without a decision.
    const money = (await service.getCurrent(ORG, owner, {}, NOW)) as Exclude<Awaited<ReturnType<AiTuneupService['getCurrent']>>, { preview: boolean }>;
    expect(money.tasks.find((t) => t.key === 'money_and_cache')?.findings.decisionNeeded).toBe(false);
    await expect(service.complete(ORG, 'money_and_cache', { summary: 'read' }, owner, NOW)).resolves.toMatchObject({ status: 'done' });
  });

  it('preview returns another week without persisting anything', async () => {
    const { service, db } = build();
    const p = await service.getCurrent(ORG, manager, { week: 3 }, NOW);
    expect(p).toMatchObject({ preview: true, weekNo: 3, weekLabel: 'Conversations' });
    expect((p as any).tasks.map((t: any) => t.key)).toEqual(['label_mistakes', 'pending_rule_reviews', 'provider_errors', 'handoff_health', 'language_register', 'followup_effect']);
    expect(db.store.runs).toHaveLength(0);
  });
});
