jest.mock('../ai/services/ai-core.service.js', () => ({ AiCoreService: class AiCoreService {} }));
jest.mock('../leads/leads.service.js', () => ({ LeadsService: class LeadsService {} }));
jest.mock('../leads/filter/lead-filter-presets.service.js', () => ({ LeadFilterPresetsService: class LeadFilterPresetsService {} }));
jest.mock('../ai/services/segment-playbooks/customer-type-mode.query.js', () => ({ withNonSellSegmentsExcluded: async () => undefined }));
jest.mock('./assistant-watch.service.js', () => ({ AssistantWatchService: class AssistantWatchService {} }));
jest.mock('../../shared/utils/org-timezone.util.js', () => ({
  ...jest.requireActual('../../shared/utils/org-timezone.util.js'),
  loadOrgTimezone: async () => 'Asia/Kolkata',
}));

import { resolveBrief, type MemberBrief } from '../../shared/policies/member-brief.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AssistantBriefService, answerLines, BRIEF_ASK_OP } from './assistant-brief.service.js';
import { AssistantBudgetExceededError } from './assistant-budget.service.js';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OWNER = U(1);
const MANAGER = U(2);
const AGENT = U(3);
const OTHER = U(4);
const PRESET = '11111111-1111-4111-8111-111111111111';

function setup(saved: Record<string, MemberBrief | undefined> = {}) {
  const store: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(saved).map(([id, b]) => [id, b ? { aiAgentBrief: b } : {}]));
  let selectFor = '';
  const rowsOf = (table: string) => (table === 'presets' ? [{ id: PRESET, filterSpec: { filters: [{ field: 'city' }], logic: 'AND' } }] : [{ settings: { app: store[selectFor] ?? {} } }]);
  // The service reads one membership row (`.where().limit(1)`) or the org's saved filters (`.where()`).
  const db = {
    select: (cols: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          const table = 'filterSpec' in cols || ('id' in cols && !('settings' in cols)) ? 'presets' : 'members';
          const rows = rowsOf(table);
          return Object.assign(Promise.resolve(rows), { limit: async () => rows });
        },
      }),
    }),
    execute: jest.fn(async () => [] as unknown[]),
    update: () => ({ set: (v: any) => ({ where: async () => void (db.lastSet = v) }) }),
    lastSet: null as any,
  };
  const members = [
    { userId: OWNER, name: 'Owner', role: 'owner', aiAgent: true, blocked: false, reportsToUserId: null },
    { userId: MANAGER, name: 'Manager', role: 'manager', aiAgent: true, blocked: false, reportsToUserId: null },
    { userId: AGENT, name: 'Asha', role: 'agent', aiAgent: true, blocked: false, reportsToUserId: MANAGER },
    { userId: OTHER, name: 'Other', role: 'agent', aiAgent: true, blocked: false, reportsToUserId: null },
  ];
  const context = {
    members: jest.fn(async () => members),
    teams: jest.fn(async () => []),
    leadCards: jest.fn(async (_o: string, ids: string[]) => ids.map((id) => ({ id, name: id, displayName: `Lead ${id}` }))),
  };
  const watch = { getSettings: jest.fn(async () => ({ startHour: 9 })) };
  const cache = new Map<string, string>();
  const redis = { get: jest.fn(async (k: string) => cache.get(k) ?? null), set: jest.fn(async (k: string, v: string) => void cache.set(k, v)) };
  const updateMember = jest.fn(async (_org: string, _role: string, _by: string, userId: string, dto: any) => {
    if (dto.app.aiAgentBrief === null) delete store[userId]?.aiAgentBrief;
    else store[userId] = { ...(store[userId] ?? {}), aiAgentBrief: dto.app.aiAgentBrief };
  });
  const generateForService = jest.fn(async () => ({ text: '- **Sharma** asked for a quote\n2. Mehta visits tomorrow' }));
  const moduleRef = {
    get: (token: unknown) => (token === AiCoreService ? { generateForService } : null),
  };
  const leads = { listIds: jest.fn(async () => ({ ids: [U(11), U(12)], total: 12 })) };
  const presets = {
    list: jest.fn(async () => [{ id: PRESET, name: 'Gujarat builders' }]),
    getFilterSpecFromPreset: (p: any) => ({ filters: p.filterSpec.filters, logic: 'AND' }),
  };
  const budget = { assertAllowed: jest.fn(async () => undefined) };
  const service = new AssistantBriefService({ db } as any, context as any, watch as any, redis as any, moduleRef as any, leads as any, presets as any, budget as any);
  // OrganizationsService is loaded lazily in the service (dynamic import): handed in here.
  jest.spyOn(service as any, 'memberWriter').mockResolvedValue({ updateMember });
  const as = (userId: string, role: string) => ({ organizationId: 'org', userId, role });
  const target = (userId: string) => {
    selectFor = userId;
  };
  return { service, db, store, updateMember, generateForService, leads, budget, redis, context, as, target };
}

describe('AssistantBriefService access', () => {
  it('owner opens anyone with the whole setup; a manager only their team; an agent only their own', async () => {
    const t = setup();
    t.target(AGENT);
    expect((await t.service.get(t.as(OWNER, 'owner'), AGENT)).access).toBe('full');
    expect((await t.service.get(t.as(MANAGER, 'manager'), AGENT)).access).toBe('full');
    await expect(t.service.get(t.as(MANAGER, 'manager'), OTHER)).rejects.toThrow('your own team');
    await expect(t.service.get(t.as(AGENT, 'agent'), OTHER)).rejects.toThrow('your own Morning Brief');
    const own = await t.service.get(t.as(AGENT, 'agent'), AGENT);
    expect(own.access).toBe('view');
    expect(own.saved).toBe(false);
    expect(own.presets).toBeUndefined();
    // Team / week review are for people who lead a team: not in an agent's own list.
    expect(own.brief.sections.map((s) => s.id)).not.toContain('team');
    expect(own.brief.sections.every((s) => s.locked)).toBe(true);
  });

  it('an agent cannot change their brief until the owner allows it, then only built-in order / visibility', async () => {
    const t = setup({ [AGENT]: { note: 'Focus', custom: [{ id: 'a', title: 'A', kind: 'text', text: 'x' }], sections: [{ id: 'pulse', on: false }] } });
    t.target(AGENT);
    await expect(t.service.update(t.as(AGENT, 'agent'), AGENT, { sections: [{ id: 'plan', on: false }] })).rejects.toThrow('Only the owner or an admin');
    t.store[AGENT].aiAgentBrief = { ...(t.store[AGENT].aiAgentBrief as MemberBrief), memberCanEdit: true };
    await expect(t.service.update(t.as(AGENT, 'agent'), AGENT, { note: 'Mine' })).rejects.toThrow('only the order and visibility');
    await t.service.update(t.as(AGENT, 'agent'), AGENT, { sections: [{ id: 'plan', on: false }, { id: 'custom:a', on: false }, { id: 'top3', on: true }] });
    // Written on their own membership only: the owner's part is untouched, their order is `mine`.
    expect(t.updateMember).not.toHaveBeenCalled();
    const saved = t.db.lastSet;
    expect(saved).toBeTruthy();
    t.store[AGENT].aiAgentBrief = { ...(t.store[AGENT].aiAgentBrief as MemberBrief), mine: [{ id: 'plan', on: false }, { id: 'top3', on: true }] };
    const view = await t.service.get(t.as(AGENT, 'agent'), AGENT);
    expect(view.access).toBe('own');
    expect(view.brief.sections[0]).toMatchObject({ id: 'plan', on: false, locked: false });
    expect(view.brief.sections.find((s) => s.id === 'custom:a')).toMatchObject({ locked: true, on: true, title: 'A' });
    expect(view.brief.sections.find((s) => s.id === 'pulse')).toMatchObject({ locked: true, on: false });
    expect(view.brief.note).toBe('Focus');
    // The owner's editor shows the owner's order, not the member's.
    const ownerView = await t.service.get(t.as(OWNER, 'owner'), AGENT);
    expect(ownerView.brief.sections[0].id).toBe('top3');
  });
});

describe('AssistantBriefService.update (owner)', () => {
  it('merges lists by id, keeps what was not sent, and saves through the member update path', async () => {
    const t = setup({ [AGENT]: { note: 'Old', time: '08:00', sections: [{ id: 'pulse', on: false }], custom: [{ id: 'a', title: 'A', kind: 'text', text: 'x' }] } });
    t.target(AGENT);
    await t.service.update(t.as(OWNER, 'owner'), AGENT, {
      sections: [{ id: 'plan', on: true, size: 5 }],
      custom: [{ title: 'Gujarat builders', kind: 'leads', presetId: PRESET }, { id: 'a', title: 'A2' }],
      note: undefined,
      days: ['mon', 'sat'],
    });
    const [org, role, by, userId, dto] = t.updateMember.mock.calls[0];
    expect([org, role, by, userId]).toEqual(['org', 'owner', OWNER, AGENT]);
    expect(dto.app.aiAgentBrief).toEqual({
      note: 'Old',
      time: '08:00',
      days: ['mon', 'sat'],
      sections: [{ id: 'pulse', on: false }, { id: 'plan', on: true, size: 5 }],
      custom: [
        { id: 'a', title: 'A2', kind: 'text', text: 'x' },
        { id: 'gujarat-builders', title: 'Gujarat builders', kind: 'leads', presetId: PRESET },
      ],
    });
  });

  it('listRemove deletes, listReplace sets the whole order, null puts a field back, reset removes the setup', async () => {
    const t = setup({ [AGENT]: { note: 'Old', time: '08:00', sections: [{ id: 'pulse', on: false }, { id: 'dontLose', on: false }], custom: [{ id: 'a', title: 'A', kind: 'text', text: 'x' }] } });
    t.target(AGENT);
    await t.service.update(t.as(OWNER, 'owner'), AGENT, { listRemove: { custom: ['a'], sections: ['dontLose'] }, time: null });
    expect(t.updateMember.mock.calls[0][4].app.aiAgentBrief).toEqual({ note: 'Old', sections: [{ id: 'pulse', on: false }] });
    await t.service.update(t.as(OWNER, 'owner'), AGENT, { sections: [{ id: 'recap', on: true }, { id: 'top3', on: true }], listReplace: ['sections'] });
    expect(t.updateMember.mock.calls[1][4].app.aiAgentBrief.sections).toEqual([{ id: 'recap', on: true }, { id: 'top3', on: true }]);
    await t.service.update(t.as(OWNER, 'owner'), AGENT, { reset: true });
    expect(t.updateMember.mock.calls[2][4].app.aiAgentBrief).toBeNull();
    await expect(t.service.update(t.as(OWNER, 'owner'), AGENT, {})).rejects.toThrow('Nothing to change');
  });

  it('refuses a bad setup: more than 5 owner sections, an incomplete one, a filter of another org, a wrong time', async () => {
    const t = setup();
    t.target(AGENT);
    const five = Array.from({ length: 6 }, (_, i) => ({ title: `Note ${i}`, kind: 'text', text: 'x' }));
    await expect(t.service.update(t.as(OWNER, 'owner'), AGENT, { custom: five })).rejects.toThrow('At most 5');
    await expect(t.service.update(t.as(OWNER, 'owner'), AGENT, { custom: [{ title: 'Ask', kind: 'ask' }] })).rejects.toThrow('not complete');
    await expect(t.service.update(t.as(OWNER, 'owner'), AGENT, { custom: [{ title: 'L', kind: 'leads', presetId: '22222222-2222-4222-8222-222222222222' }] })).rejects.toThrow('Saved filter not found');
    await expect(t.service.update(t.as(OWNER, 'owner'), AGENT, { time: '9am' })).rejects.toThrow('HH:MM');
    expect(t.updateMember).not.toHaveBeenCalled();
  });

  it('a manager sets it for their team with their own role; an owner on their own brief acts as on PATCH members/me', async () => {
    const t = setup();
    t.target(AGENT);
    await t.service.update(t.as(MANAGER, 'manager'), AGENT, { note: 'Call builders first' });
    expect(t.updateMember.mock.calls[0].slice(1, 4)).toEqual(['manager', MANAGER, AGENT]);
    await expect(t.service.update(t.as(MANAGER, 'manager'), OTHER, { note: 'x' })).rejects.toThrow('your own team');
    t.target(OWNER);
    await t.service.update(t.as(OWNER, 'admin'), OWNER, { length: 'short' });
    expect(t.updateMember.mock.calls[1].slice(1, 4)).toEqual(['owner', OWNER, OWNER]);
  });

  it('copies another member\'s setup (Copy to…) without their own order', async () => {
    const t = setup({ [OTHER]: { note: 'Shared', length: 'short', memberCanEdit: true, mine: [{ id: 'plan', on: false }] } });
    // Reads go: target (AGENT, nothing saved) then the source.
    let n = 0;
    const real = (t.service as any).stored.bind(t.service);
    jest.spyOn(t.service as any, 'stored').mockImplementation(async (...args: unknown[]) => {
      t.target(n++ === 1 ? OTHER : AGENT);
      return real(...args);
    });
    await t.service.update(t.as(OWNER, 'owner'), AGENT, { copyFromUserId: OTHER });
    expect(t.updateMember.mock.calls[0][4].app.aiAgentBrief).toEqual({ note: 'Shared', length: 'short', memberCanEdit: true });
  });
});

describe('AssistantBriefService.preview', () => {
  it('builds with the edition builder, saves nothing; a draft needs full access', async () => {
    const t = setup({ [AGENT]: { note: 'Saved' } });
    t.target(AGENT);
    const build = jest.fn(async (_v: unknown, _b: MemberBrief | null) => ({ text: 'Good morning', blocks: [] }));
    await expect(t.service.preview(t.as(OWNER, 'owner'), AGENT)).rejects.toThrow('not available');
    t.service.bindPreview(build);
    expect(await t.service.preview(t.as(OWNER, 'owner'), AGENT)).toEqual({ text: 'Good morning', blocks: [], saved: true });
    expect(build.mock.calls[0]).toEqual([{ organizationId: 'org', userId: AGENT, role: 'agent' }, { note: 'Saved' }]);
    await t.service.preview(t.as(OWNER, 'owner'), AGENT, { note: 'Draft', sections: [{ id: 'plan', on: false, locked: false }] });
    expect(build.mock.calls[1][1]).toEqual({ note: 'Draft', sections: [{ id: 'plan', on: false }] });
    await expect(t.service.preview(t.as(AGENT, 'agent'), AGENT, { note: 'Mine' })).rejects.toThrow('Only the owner or an admin');
    expect(t.updateMember).not.toHaveBeenCalled();
    expect(t.db.lastSet).toBeNull();
  });
});

describe('AssistantBriefService.customBlocks', () => {
  const ctx = { lang: 'english' as const, day: '2026-11-03', tz: 'Asia/Kolkata', summary: () => 'Top 3 today: "Sharma" (quote waiting 2 d)' };
  const viewer = { organizationId: 'org', userId: AGENT, role: 'agent' };

  it('leads: the saved filter narrowed to the member, count in the title; text: its lines; hidden ones are not computed', async () => {
    const t = setup();
    const r = resolveBrief({
      custom: [
        { id: 'g', title: 'Gujarat builders', kind: 'leads', presetId: PRESET, limit: 2, assigned: false },
        { id: 'c', title: 'Checklist', kind: 'text', text: 'Open the yard\n\nCheck stock' },
        { id: 'h', title: 'Hidden', kind: 'ask', prompt: 'Anything?' },
      ],
      sections: [{ id: 'custom:h', on: false }],
    });
    const out = await t.service.customBlocks(viewer, r, ctx);
    expect(Object.keys(out)).toEqual(['custom:g', 'custom:c']);
    expect(out['custom:g']).toMatchObject({ type: 'leads', title: 'Gujarat builders (12)' });
    // assigned:false is for owner / admin members only: an agent still sees only their own leads.
    expect((t.leads.listIds.mock.calls[0] as any[])[1]).toMatchObject({ assignedUserId: AGENT, filters: JSON.stringify({ filters: [{ field: 'city' }], logic: 'AND' }) });
    expect((t.leads.listIds.mock.calls[0] as any[])[2]).toEqual({ max: 2 });
    expect(out['custom:c']).toEqual({ type: 'recap', title: 'Checklist', done: 0, pending: 0, lines: ['Open the yard', 'Check stock'] });
    expect(t.generateForService).not.toHaveBeenCalled();
  });

  it('tasks: the member\'s open tasks as a plan list, or one line when none match', async () => {
    const t = setup();
    const r = resolveBrief({ custom: [{ id: 'k', title: 'Overdue calls', kind: 'tasks', due: 'overdue', taskKind: 'lead' }] });
    t.db.execute.mockResolvedValueOnce([{ id: 't1', title: 'Call Sharma', lead_id: U(11), lead_name: 'Sharma', due_at: '2026-11-01T05:00:00Z', conversation_id: null, total: 4 }]);
    const out = await t.service.customBlocks(viewer, r, ctx);
    expect(out['custom:k']).toMatchObject({ type: 'plan', title: 'Overdue calls (4)', items: [{ title: 'Call Sharma', taskId: 't1', overdue: true, kind: 'task', time: null }] });
    const none = await t.service.customBlocks(viewer, r, ctx);
    expect(none['custom:k']).toMatchObject({ type: 'recap', lines: ['No tasks match right now'] });
  });

  it('ask: one model call for the member per day (budget checked, answer kept), a line instead when over budget', async () => {
    const t = setup();
    const r = resolveBrief({ custom: [{ id: 'q', title: 'Likely orders', kind: 'ask', prompt: 'Which 3 customers will order?' }] });
    const first = await t.service.customBlocks(viewer, r, ctx);
    expect(first['custom:q']).toEqual({ type: 'recap', title: 'Likely orders', done: 0, pending: 0, lines: ['Sharma asked for a quote', 'Mehta visits tomorrow'] });
    expect(t.budget.assertAllowed).toHaveBeenCalledWith('org', AGENT, BRIEF_ASK_OP);
    const call = t.generateForService.mock.calls[0] as any[];
    expect(call.slice(0, 2)).toEqual(['org', BRIEF_ASK_OP]);
    expect(call[2]).toContain('Which 3 customers will order?');
    expect(call[2]).toContain('Top 3 today');
    expect(call[4]).toMatchObject({ userId: AGENT });
    // The same question again today (Refresh, Preview): the kept answer, no second call.
    await t.service.customBlocks(viewer, r, ctx);
    expect(t.generateForService).toHaveBeenCalledTimes(1);

    const over = setup();
    over.budget.assertAllowed.mockRejectedValueOnce(new AssistantBudgetExceededError('member', 0.5, 0.4));
    const skipped = await over.service.customBlocks(viewer, r, ctx);
    expect(skipped['custom:q']).toMatchObject({ lines: ["Skipped today: today's AI Agent budget is used up."] });
    expect(over.generateForService).not.toHaveBeenCalled();

    const broken = setup();
    broken.generateForService.mockRejectedValueOnce(new Error('timeout'));
    const failed = await broken.service.customBlocks(viewer, r, ctx);
    expect(failed['custom:q']).toMatchObject({ lines: ['Could not write this today. Tap Refresh to try again.'] });
  });

  it('answerLines trims list marks and keeps 5 lines', () => {
    expect(answerLines('1. One\n- Two\n\n• **Three**\n4) Four\nFive\nSix')).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
  });
});
