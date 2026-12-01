import { AssistantEmployeesService } from './assistant-employees.service.js';
import { ADMIN, BOSS, FakeEmployeesStore, OUTSIDER, PALAK, RAVI, fakeContext, fakeDatabase, fakeRedis, nextOrg } from './assistant-employees.fixture.js';

function setup() {
  const org = nextOrg();
  const store = new FakeEmployeesStore();
  const context = fakeContext();
  const redis = fakeRedis();
  const service = new AssistantEmployeesService(fakeDatabase() as any, store as any, context as any, redis as any);
  const as = (userId: string, role: string) => ({ organizationId: org, userId, role });
  return { org, store, context, redis, service, owner: as(BOSS, 'owner'), admin: as(ADMIN, 'admin'), palak: as(PALAK, 'agent'), outsider: as(OUTSIDER, 'agent'), manager: as(RAVI, 'manager') };
}

describe('AssistantEmployeesService', () => {
  it('lets only the owner or an admin hire, list, change and remove', async () => {
    const t = setup();
    await expect(t.service.create(t.palak, { template: 'blank', name: 'X' })).rejects.toThrow('Only the owner or an admin');
    await expect(t.service.create(t.manager, { template: 'blank', name: 'X' })).rejects.toThrow('Only the owner or an admin');
    await expect(t.service.list(t.palak)).rejects.toThrow();
    const made = await t.service.create(t.owner, { template: 'sales_supervisor' });
    await expect(t.service.update(t.palak, made.id, { name: 'Y' })).rejects.toThrow();
    await expect(t.service.remove(t.manager, made.id)).rejects.toThrow();
    expect((await t.service.list(t.admin)).employees).toHaveLength(1);
  });

  it('hires from a template: reports to the creator, customer contact off, default budget', async () => {
    const t = setup();
    const e = await t.service.create(t.owner, { template: 'sales_supervisor', watches: { userIds: [PALAK], teamIds: [] } });
    expect(e).toMatchObject({ name: 'Riya', title: 'Sales Supervisor', customerContact: false, dailyBudgetUsd: 0.2, status: 'active', template: 'sales_supervisor' });
    expect(e.reportsTo).toEqual([{ userId: BOSS, name: 'Ankit' }]);
    expect(e.watched).toEqual([{ userId: PALAK, name: 'Palak' }]);
    expect(e.duties.map((d) => d.kind)).toEqual(['check_in', 'audit', 'report']);
    expect(e.tools).toEqual({ read: true, pack: null });
    expect(t.store.employees[0].customerContact).toBe(false);
  });

  it('refuses people who are not members', async () => {
    const t = setup();
    await expect(t.service.create(t.owner, { reportsTo: ['99999999-9999-4999-8999-999999999999'] })).rejects.toThrow('Reports to');
    await expect(t.service.create(t.owner, { watches: { userIds: ['99999999-9999-4999-8999-999999999999'] } })).rejects.toThrow('Looks after');
  });

  it('a partial update changes only what was sent', async () => {
    const t = setup();
    const e = await t.service.create(t.owner, { template: 'followup_desk', watches: { userIds: [PALAK] } });
    const next = await t.service.update(t.owner, e.id, { dailyBudgetUsd: 0.5 });
    expect(next.dailyBudgetUsd).toBe(0.5);
    expect(next.job).toBe(e.job);
    expect(next.duties).toEqual(e.duties);
    expect(next.watches.userIds).toEqual([PALAK]);
    await expect(t.service.update(t.owner, e.id, { reportsTo: [] })).rejects.toThrow('at least one person');
    expect((await t.service.setStatus(t.owner, e.id, 'paused')).status).toBe('paused');
  });

  it('shows on the AI team only of the people it reports to or looks after', async () => {
    const t = setup();
    const e = await t.service.create(t.owner, { template: 'blank', name: 'Riya', watches: { userIds: [PALAK] } });
    await t.store.addMessage({ organizationId: t.org, employeeId: e.id, userId: PALAK, role: 'assistant', kind: 'check_in', text: 'What is blocking you?' });
    expect((await t.service.team(t.owner)).employees).toMatchObject([{ id: e.id, relation: 'boss', unread: 0 }]);
    expect((await t.service.team(t.palak)).employees).toMatchObject([{ id: e.id, relation: 'member', unread: 1, lastText: 'What is blocking you?' }]);
    expect((await t.service.team(t.outsider)).employees).toEqual([]);
    expect((await t.service.team(t.admin)).employees).toEqual([]);
  });

  it('opens a thread only for its people; a boss may read a watched member\'s thread, never the other way', async () => {
    const t = setup();
    const e = await t.service.create(t.owner, { template: 'blank', name: 'Riya', watches: { userIds: [PALAK] } });
    await t.store.addMessage({ organizationId: t.org, employeeId: e.id, userId: PALAK, role: 'assistant', kind: 'check_in', text: 'Hi Palak' });
    await t.store.addMessage({ organizationId: t.org, employeeId: e.id, userId: BOSS, role: 'assistant', kind: 'report', text: 'Report for the boss' });

    const own = await t.service.thread(t.palak, e.id);
    expect(own.messages.map((m) => m.text)).toEqual(['Hi Palak']);
    expect(own).toMatchObject({ readOnly: false, canApprove: false });
    // Opening it marks it read.
    expect((await t.service.team(t.palak)).employees[0].unread).toBe(0);

    await expect(t.service.thread(t.outsider, e.id)).rejects.toThrow('does not work with you');
    await expect(t.service.thread(t.admin, e.id)).rejects.toThrow('does not work with you');
    await expect(t.service.thread(t.palak, e.id, { withUserId: BOSS })).rejects.toThrow();

    const peek = await t.service.thread(t.owner, e.id, { withUserId: PALAK });
    expect(peek.messages.map((m) => m.text)).toEqual(['Hi Palak']);
    expect(peek.readOnly).toBe(true);
    await expect(t.service.thread(t.owner, e.id, { withUserId: OUTSIDER })).rejects.toThrow();
  });

  it('gives reports only to the people it reports to', async () => {
    const t = setup();
    const e = await t.service.create(t.owner, { template: 'blank', name: 'Riya', watches: { userIds: [PALAK] } });
    const run = await t.store.startRun({ organizationId: t.org, employeeId: e.id, dutyId: 'r', dutyKind: 'report', trigger: 'schedule' });
    await t.store.finishRun(run.id, { status: 'done', costUsd: 0.01, outcome: { text: 'Palak has 2 overdue.' } });
    expect((await t.service.reports(t.owner)).reports).toMatchObject([{ employeeId: e.id, text: 'Palak has 2 overdue.' }]);
    expect((await t.service.reports(t.admin)).reports).toEqual([]);
    await expect(t.service.reports(t.palak, { employeeId: e.id })).rejects.toThrow('does not report to you');
    // An admin who manages it sees that a report exists, not what it says.
    expect((await t.service.get(t.admin, e.id)).lastReport).toBeNull();
    expect((await t.service.get(t.owner, e.id)).lastReport).toBe('Palak has 2 overdue.');
  });

  describe('tool pack save paths', () => {
    it('saves a valid pack on create and on update', async () => {
      const t = setup();
      const e = await t.service.create(t.owner, { template: 'blank', name: 'Auditor', toolPack: 'bot_quality' });
      expect(e.tools.pack).toBe('bot_quality');
      const next = await t.service.update(t.owner, e.id, { toolPack: 'quality_auditor' });
      expect(next.tools.pack).toBe('quality_auditor');
      expect(t.store.employees[0].tools).toMatchObject({ pack: 'quality_auditor' });
    });

    it('an update that does not mention the pack keeps it (also a tools-only edit)', async () => {
      const t = setup();
      const e = await t.service.create(t.owner, { template: 'blank', name: 'Auditor', toolPack: 'bot_quality' });
      expect((await t.service.update(t.owner, e.id, { dailyBudgetUsd: 0.5 })).tools.pack).toBe('bot_quality');
      const next = await t.service.update(t.owner, e.id, { tools: { suggest: false, act: true } });
      expect(next.tools).toEqual({ read: true, pack: 'bot_quality' });
    });

    it('takes the pack from tools.pack, as the views show it (the round trip used to save null)', async () => {
      const t = setup();
      const e = await t.service.create(t.owner, { template: 'blank', name: 'Auditor' });
      expect(e.tools.pack).toBeNull();
      const next = await t.service.update(t.owner, e.id, { tools: { ...e.tools, pack: 'bot_quality' } });
      expect(next.tools.pack).toBe('bot_quality');
      const made = await t.service.create(t.owner, { template: 'blank', name: 'Fixer', tools: { suggest: true, act: false, pack: 'bot_quality' } });
      expect(made.tools.pack).toBe('bot_quality');
    });

    it('"" or null clears the pack (by template)', async () => {
      const t = setup();
      const e = await t.service.create(t.owner, { template: 'blank', name: 'Auditor', toolPack: 'bot_quality' });
      expect((await t.service.update(t.owner, e.id, { toolPack: '' })).tools.pack).toBeNull();
      await t.service.update(t.owner, e.id, { toolPack: 'bot_quality' });
      expect((await t.service.update(t.owner, e.id, { toolPack: null })).tools.pack).toBeNull();
    });

    it('refuses an unknown pack with the valid list and keeps the saved one', async () => {
      const t = setup();
      const e = await t.service.create(t.owner, { template: 'blank', name: 'Auditor', toolPack: 'bot_quality' });
      await expect(t.service.update(t.owner, e.id, { toolPack: 'bot-quality' })).rejects.toThrow(
        'Unknown toolPack: "bot-quality". Valid packs: sales_supervisor, followup_desk, quality_auditor, order_desk, blank, bot_quality',
      );
      await expect(t.service.update(t.owner, e.id, { tools: { suggest: true, pack: 'audit' } })).rejects.toThrow('Unknown tools.pack: "audit"');
      await expect(t.service.update(t.owner, e.id, { toolPack: 'bot_quality', tools: { pack: 'blank' } })).rejects.toThrow('differ');
      await expect(t.service.create(t.owner, { template: 'blank', name: 'X', toolPack: 'nope' })).rejects.toThrow('Valid packs:');
      expect((await t.service.get(t.owner, e.id)).tools.pack).toBe('bot_quality');
    });
  });
});
