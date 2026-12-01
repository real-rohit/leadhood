import {
  assigneesNeedWrite,
  isThreadOwnedTask,
  resolvePassiveMessageAssignee,
  resolveSyncedAssignee,
  shouldApplyInstanceOwner,
} from './assignee-sync.util.js';

describe('isThreadOwnedTask', () => {
  it('syncs escalation and human follow-up tasks', () => {
    expect(
      isThreadOwnedTask({
        taskType: 'escalation_follow_up',
        source: 'startup_backfill',
      }),
    ).toBe(true);
    expect(
      isThreadOwnedTask({
        taskType: 'human_owned_follow_up',
        source: 'passive_activity',
      }),
    ).toBe(true);
  });

  it('leaves owner-created office tasks on their own assignee', () => {
    expect(
      isThreadOwnedTask({
        taskType: 'human_owned_follow_up',
        source: 'owner_created',
      }),
    ).toBe(false);
  });

  it('ignores sourcing and other buckets', () => {
    expect(isThreadOwnedTask({ taskType: 'sourcing_request' })).toBe(false);
    expect(isThreadOwnedTask({ taskType: null })).toBe(false);
  });
});

describe('resolveSyncedAssignee', () => {
  it('prefers conversation assignee', () => {
    expect(resolveSyncedAssignee('conv', 'lead', 'owner')).toBe('conv');
  });

  it('falls back to lead then owner', () => {
    expect(resolveSyncedAssignee(null, 'lead', 'owner')).toBe('lead');
    expect(resolveSyncedAssignee(null, null, 'owner')).toBe('owner');
    expect(resolveSyncedAssignee(null, null, null)).toBeNull();
  });
});

describe('shouldApplyInstanceOwner', () => {
  it('applies owner on inbound and outbound when unassigned or owned by someone else', () => {
    expect(
      shouldApplyInstanceOwner({
        fromMe: true,
        ownerId: 'priyanka',
        currentAssigneeId: null,
      }),
    ).toBe(true);
    expect(
      shouldApplyInstanceOwner({
        fromMe: true,
        ownerId: 'priyanka',
        currentAssigneeId: 'chotu',
      }),
    ).toBe(true);
    expect(
      shouldApplyInstanceOwner({
        fromMe: false,
        ownerId: 'priyanka',
        currentAssigneeId: null,
      }),
    ).toBe(true);
    expect(
      shouldApplyInstanceOwner({
        fromMe: false,
        ownerId: 'priyanka',
        currentAssigneeId: 'chotu',
      }),
    ).toBe(true);
  });

  it('no-op when already owner, inbound or outbound', () => {
    expect(
      shouldApplyInstanceOwner({
        fromMe: true,
        ownerId: 'priyanka',
        currentAssigneeId: 'priyanka',
      }),
    ).toBe(false);
    expect(
      shouldApplyInstanceOwner({
        fromMe: false,
        ownerId: 'priyanka',
        currentAssigneeId: 'priyanka',
      }),
    ).toBe(false);
  });

  it('no-op when instance has no owner', () => {
    expect(
      shouldApplyInstanceOwner({
        fromMe: false,
        ownerId: null,
        currentAssigneeId: null,
      }),
    ).toBe(false);
  });
});

describe('assigneesNeedWrite', () => {
  it('copies conversation assignee onto an unassigned lead', () => {
    expect(
      assigneesNeedWrite({
        conversationAssignedUserId: 'priyanka',
        leadAssignedUserId: null,
        target: 'priyanka',
      }),
    ).toEqual({ writeLead: true, writeConversation: false });
  });

  it('copies lead assignee onto an unassigned conversation', () => {
    expect(
      assigneesNeedWrite({
        conversationAssignedUserId: null,
        leadAssignedUserId: 'chotu',
        target: 'chotu',
      }),
    ).toEqual({ writeLead: false, writeConversation: true });
  });

  it('heals drift toward the target even when both sides are set', () => {
    expect(
      assigneesNeedWrite({
        conversationAssignedUserId: 'priyanka',
        leadAssignedUserId: 'chotu',
        target: 'priyanka',
      }),
    ).toEqual({ writeLead: true, writeConversation: false });
  });

  it('no-ops when already aligned', () => {
    expect(
      assigneesNeedWrite({
        conversationAssignedUserId: 'priyanka',
        leadAssignedUserId: 'priyanka',
        target: 'priyanka',
      }),
    ).toEqual({ writeLead: false, writeConversation: false });
  });
});

describe('resolvePassiveMessageAssignee', () => {
  it('outbound handoff to owner even when already assigned', () => {
    expect(
      resolvePassiveMessageAssignee({
        fromMe: true,
        ownerId: 'priyanka',
        conversationAssignedUserId: 'chotu',
        leadAssignedUserId: 'chotu',
      }),
    ).toEqual({
      assignee: 'priyanka',
      previousAssignee: 'chotu',
      handoff: true,
    });
  });

  it('inbound also hands off to owner when someone else is assigned', () => {
    expect(
      resolvePassiveMessageAssignee({
        fromMe: false,
        ownerId: 'priyanka',
        conversationAssignedUserId: 'chotu',
        leadAssignedUserId: 'chotu',
      }),
    ).toEqual({
      assignee: 'priyanka',
      previousAssignee: 'chotu',
      handoff: true,
    });
  });

  it('fills owner on inbound when unassigned', () => {
    expect(
      resolvePassiveMessageAssignee({
        fromMe: false,
        ownerId: 'priyanka',
        conversationAssignedUserId: null,
        leadAssignedUserId: null,
      }),
    ).toEqual({
      assignee: 'priyanka',
      previousAssignee: null,
      handoff: false,
    });
  });
});
