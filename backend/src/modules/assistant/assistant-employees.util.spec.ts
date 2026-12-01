import {
  EMPLOYEE_OP,
  EMPLOYEE_TEMPLATES,
  EMPLOYEE_TEMPLATE_KEYS,
  normalizeDuties,
  normalizeEmployeeInput,
  resolveWatched,
} from './assistant-employees.util.js';
import { ASSISTANT_OP_PREFIX } from './assistant-budget.service.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const T1 = '33333333-3333-4333-8333-333333333333';

describe('AI employee setup', () => {
  it('keeps only the keys that were sent', () => {
    expect(normalizeEmployeeInput({ title: ' Supervisor ' })).toEqual({ title: 'Supervisor' });
    expect(normalizeEmployeeInput({})).toEqual({});
  });

  it('never accepts customer contact', () => {
    expect(normalizeEmployeeInput({ customerContact: true, name: 'Riya' })).toEqual({ name: 'Riya' });
  });

  it('cleans people, tool pack, avatar and budget; the old suggest / act switches are not read', () => {
    const out = normalizeEmployeeInput({
      reportsTo: [U1, U1, 'nope'],
      watches: { userIds: [U2, 'x'], teamIds: [T1] },
      tools: { suggest: true, act: true, pack: 'bot_quality' },
      avatar: { icon: 'unknown', color: 'success' },
      dailyBudgetUsd: 99,
    });
    expect(out.reportsTo).toEqual([U1]);
    expect(out.watches).toEqual({ userIds: [U2], teamIds: [T1] });
    expect(out).not.toHaveProperty('tools');
    expect(out.toolPack).toBe('bot_quality');
    expect(out.avatar).toEqual({ icon: 'robot', color: 'success' });
    expect(out.dailyBudgetUsd).toBe(5);
  });

  it('rejects a bad name, budget, status and duty', () => {
    expect(() => normalizeEmployeeInput({ name: '  ' })).toThrow('Name is required');
    expect(() => normalizeEmployeeInput({ dailyBudgetUsd: -1 })).toThrow();
    expect(() => normalizeEmployeeInput({ status: 'gone' })).toThrow();
    expect(() => normalizeDuties([{ kind: 'spam', at: '10:00' }])).toThrow();
    expect(() => normalizeDuties([{ kind: 'audit', at: '25:00' }])).toThrow('HH:MM');
    expect(() => normalizeDuties([{ kind: 'task', at: '10:00' }])).toThrow('job text');
  });

  it('gives duties ids, default days and drops text from non-task duties', () => {
    const duties = normalizeDuties([
      { kind: 'check_in', at: '10:30', text: 'ignored' },
      { kind: 'task', at: '18:00', days: ['Monday', 'fri', 'zzz'], on: false, text: 'Sweep handoffs' },
    ]);
    expect(duties[0]).toEqual({ id: 'check_in-1', kind: 'check_in', at: '10:30', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], on: true, text: null });
    expect(duties[1]).toMatchObject({ kind: 'task', days: ['mon', 'fri'], on: false, text: 'Sweep handoffs' });
  });

  it('has the hire templates (four base + the superpower roles), all without customer contact tools', () => {
    expect([...EMPLOYEE_TEMPLATE_KEYS]).toEqual(['sales_supervisor', 'followup_desk', 'quality_auditor', 'blank', 'collections_desk', 'lead_intake', 'purchase_desk', 'reputation_desk']);
    for (const key of EMPLOYEE_TEMPLATE_KEYS) expect(() => normalizeDuties(EMPLOYEE_TEMPLATES[key].duties)).not.toThrow();
    for (const key of EMPLOYEE_TEMPLATE_KEYS) expect(EMPLOYEE_TEMPLATES[key]).not.toHaveProperty('tools');
  });

  it('resolves watched members from people and teams, without blocked or gone members', () => {
    const members = [{ userId: U1 }, { userId: U2, blocked: true }, { userId: T1 }];
    expect(resolveWatched({ userIds: [U1, U2, 'gone'], teamIds: ['team'] }, members, [{ id: 'team', memberUserIds: [T1, U1] }])).toEqual([U1, T1]);
    expect(resolveWatched(null, members, [])).toEqual([]);
  });
});

describe('AI employee budget', () => {
  it('logs model calls under the AI Agent budget prefix', () => {
    expect(EMPLOYEE_OP.startsWith(ASSISTANT_OP_PREFIX)).toBe(true);
  });
});
