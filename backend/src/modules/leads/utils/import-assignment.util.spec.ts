import {
  pickImportAssignee,
  pickLeastOpenAssignee,
  pickRoundRobinAssignee,
  resolveImportAssignmentPlan,
} from './import-assignment.util.js';

describe('resolveImportAssignmentPlan', () => {
  it('does not honor DTO assignees when agent id is missing', () => {
    expect(
      resolveImportAssignmentPlan({
        assignmentMode: 'auto',
        assignedUserId: 'other',
        assigneeUserIds: ['a', 'b'],
        isAgent: true,
      }),
    ).toEqual({ mode: 'single', assigneeIds: [] });
  });

  it('forces agents onto themselves', () => {
    expect(
      resolveImportAssignmentPlan({
        assignmentMode: 'unassigned',
        assignedUserId: 'other',
        isAgent: true,
        agentUserId: 'agent-1',
      }),
    ).toEqual({ mode: 'single', assigneeIds: ['agent-1'] });
  });

  it('treats empty assignee as unassigned (no inherit)', () => {
    expect(
      resolveImportAssignmentPlan({
        isAgent: false,
      }),
    ).toEqual({ mode: 'unassigned', assigneeIds: [] });
  });

  it('treats assignedUserId without mode as single', () => {
    expect(
      resolveImportAssignmentPlan({
        assignedUserId: 'u-1',
        isAgent: false,
      }),
    ).toEqual({ mode: 'single', assigneeIds: ['u-1'] });
  });

  it('uses auto pool when mode is auto', () => {
    expect(
      resolveImportAssignmentPlan({
        assignmentMode: 'auto',
        assigneeUserIds: ['b', 'a', 'a'],
        isAgent: false,
      }),
    ).toEqual({ mode: 'auto', assigneeIds: ['a', 'b'] });
  });
});

describe('pickRoundRobinAssignee', () => {
  it('is deterministic across a batch', () => {
    const ids = ['b', 'a'];
    const picked = [0, 1, 2, 3].map((i) => pickRoundRobinAssignee(ids, i));
    expect(picked).toEqual(['a', 'b', 'a', 'b']);
  });
});

describe('pickLeastOpenAssignee', () => {
  it('gives the next lead to the lighter agent', () => {
    const counts = { a: 4, b: 1 };
    expect(pickLeastOpenAssignee(['a', 'b'], counts)).toBe('b');
    expect(counts.b).toBe(2);
    expect(pickLeastOpenAssignee(['a', 'b'], counts)).toBe('b');
    expect(counts.b).toBe(3);
  });
});

describe('pickImportAssignee', () => {
  it('returns null for unassigned', () => {
    expect(
      pickImportAssignee({
        mode: 'unassigned',
        assigneeIds: ['a'],
        strategy: 'round_robin',
        createdOffset: 0,
        openCounts: {},
      }),
    ).toBeNull();
  });

  it('returns the single assignee', () => {
    expect(
      pickImportAssignee({
        mode: 'single',
        assigneeIds: ['only'],
        strategy: 'round_robin',
        createdOffset: 9,
        openCounts: {},
      }),
    ).toBe('only');
  });
});
