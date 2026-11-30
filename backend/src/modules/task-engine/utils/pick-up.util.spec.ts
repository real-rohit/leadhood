import { canPickUp, isStepDoer, normalizePickUp, readPickUp } from './pick-up.util.js';

describe('pick-up step', () => {
  const keys = ['gantry', 'dressing', 'cutting'];

  it('reads only a setting that is on and names a step', () => {
    expect(readPickUp({ pickUp: null })).toBeNull();
    expect(readPickUp({ pickUp: { on: true, fromStepKeys: [], userIds: [], roles: [] } })).toBeNull();
    expect(
      readPickUp({ pickUp: { on: true, fromStepKeys: ['gantry'], userIds: [], roles: [] } })?.fromStepKeys,
    ).toEqual(['gantry']);
  });

  it('cleans input: own step dropped, unknown step refused', () => {
    expect(normalizePickUp({ fromStepKeys: ['gantry', 'dressing', 'gantry'] }, keys, 'dressing')).toEqual({
      on: true,
      fromStepKeys: ['gantry'],
      userIds: [],
      roles: [],
    });
    expect(() => normalizePickUp({ fromStepKeys: ['yard'] }, keys, 'dressing')).toThrow('yard');
    expect(normalizePickUp({ on: false }, keys, 'dressing')).toBeNull();
  });

  it('step doers pick when nobody is chosen; managers always', () => {
    const p = normalizePickUp({ fromStepKeys: ['gantry'] }, keys, 'dressing')!;
    const step = { assigneeUserIds: ['sonu'], doerRules: [] };
    expect(canPickUp(p, step, { userId: 'sonu', role: 'agent' })).toBe(true);
    expect(canPickUp(p, step, { userId: 'ganesh', role: 'agent' })).toBe(false);
    expect(canPickUp(p, step, { userId: 'boss', role: 'admin' })).toBe(true);
    const chosen = { ...p, userIds: ['ganesh'] };
    expect(canPickUp(chosen, step, { userId: 'ganesh', role: 'agent' })).toBe(true);
    expect(canPickUp(chosen, step, { userId: 'sonu', role: 'agent' })).toBe(false);
  });

  it('a step with no people is everyone\'s', () => {
    expect(isStepDoer({ assigneeUserIds: [], doerRules: [] }, 'x')).toBe(true);
    expect(isStepDoer({ assigneeUserIds: [], doerRules: [{ userId: 'a', when: [] }] }, 'a')).toBe(true);
  });
});
