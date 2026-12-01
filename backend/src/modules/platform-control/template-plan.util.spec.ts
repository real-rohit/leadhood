import {
  bestObject,
  detectOverrides,
  extractCreatedId,
  findRecord,
  nextApplied,
  planPush,
  sameValue,
  sanitizePayload,
} from './template-plan.util.js';
import { templateArea, templateAreaTools, templateAreas } from './template-areas.js';
import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';

describe('platform template areas', () => {
  it('every area tool is a real MCP tool', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    const missing = templateAreaTools().filter((t) => !names.has(t));
    expect(missing).toEqual([]);
  });

  it('every area has template fields and items know their id argument', () => {
    for (const a of templateAreas()) {
      expect(a.fields.length).toBeGreaterThan(0);
      if (a.kind === 'item') {
        expect(a.create).toBeTruthy();
        expect(a.updateIdArg).toBeTruthy();
        expect(a.get || a.list).toBeTruthy();
      } else {
        expect(a.get).toBeTruthy();
      }
    }
  });

  it('AI employees: role, duties, schedule and look are template fields; people are not', () => {
    const a = templateArea('ai_employee')!;
    expect(a.updateIdArg).toBe('employeeId');
    expect(a.fields).toEqual(expect.arrayContaining(['name', 'title', 'job', 'duties', 'tools', 'avatar', 'preset']));
    expect(a.fields).not.toContain('reportsTo');
    expect(a.fields).not.toContain('watches');
    expect(a.fields).not.toContain('employeeId');
    expect(a.fields).not.toContain('confirm');
  });

  it('keeps only area fields', () => {
    const a = templateArea('ai_employee')!;
    expect(sanitizePayload(a, { name: 'Riya', reportsTo: ['u1'], junk: 1, job: undefined })).toEqual({ name: 'Riya' });
  });
});

describe('template push planning', () => {
  const v1 = { name: 'Riya', job: 'Check follow-ups', dailyBudgetUsd: 0.2 };
  const v2 = { name: 'Riya', job: 'Check follow-ups and calls', dailyBudgetUsd: 0.5 };

  it('first push of an item creates it with the whole payload', () => {
    const plan = planPush({ kind: 'item', payload: v1, hasTarget: false });
    expect(plan.op).toBe('create');
    expect(plan.args).toEqual(v1);
    expect(plan.changes.sort()).toEqual(Object.keys(v1).sort());
  });

  it('a settings area always updates', () => {
    const plan = planPush({ kind: 'settings', payload: { a: 1 }, hasTarget: true, current: { a: 0 } });
    expect(plan.op).toBe('update');
    expect(plan.changes).toEqual(['a']);
  });

  it('linked update keeps the fields the tenant changed (overrides)', () => {
    const current = { ...v1, dailyBudgetUsd: 1 }; // tenant raised the budget
    const plan = planPush({ kind: 'item', payload: v2, hasTarget: true, applied: v1, current });
    expect(plan.kept).toEqual(['dailyBudgetUsd']);
    expect(plan.args).toEqual({ name: 'Riya', job: 'Check follow-ups and calls' });
    expect(plan.changes).toEqual(['job']);
    // The override stays detectable on the next update.
    const applied = nextApplied(plan, v1);
    expect(applied.dailyBudgetUsd).toBe(0.2);
    expect(detectOverrides(applied, { ...current, job: v2.job })).toEqual(['dailyBudgetUsd']);
  });

  it('force (copy re-push / reset) overwrites the tenant change', () => {
    const plan = planPush({ kind: 'item', payload: v2, hasTarget: true, applied: v1, current: { ...v1, dailyBudgetUsd: 1 }, force: true });
    expect(plan.kept).toEqual([]);
    expect(plan.args).toEqual(v2);
  });

  it('roll back to v1 from v2 changes back what the template wrote', () => {
    const plan = planPush({ kind: 'item', payload: v1, hasTarget: true, applied: v2, current: v2 });
    expect(plan.kept).toEqual([]);
    expect(plan.changes.sort()).toEqual(['dailyBudgetUsd', 'job']);
  });

  it('a field the org does not report back is not counted as an override', () => {
    expect(detectOverrides({ a: 1, b: 2 }, { a: 1 })).toEqual([]);
  });

  it('compares objects regardless of key order', () => {
    expect(sameValue({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 })).toBe(true);
  });

  it('finds records and created ids in tool results', () => {
    const data = { employees: [{ id: 'e1', name: 'A' }, { id: 'e2', name: 'B' }] };
    expect(findRecord(data, 'e2')).toEqual({ id: 'e2', name: 'B' });
    expect(extractCreatedId({ employee: { id: 'e9' } })).toBe('e9');
    expect(extractCreatedId({ id: 'x' })).toBe('x');
    expect(bestObject({ ok: true, settings: { a: 1, b: 2 } }, ['a', 'b'])).toEqual({ a: 1, b: 2 });
  });
});
