import {
  cleanCapture,
  createdReplyText,
  dueFromParts,
  isChatter,
  isUndoMessage,
  newCategories,
  pickCategory,
} from './group-task-capture.util.js';
import { GroupTaskCaptureService } from './group-task-capture.service.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';

const PALAK = '6a1d0099-4845-4afa-9285-923fdf6f7e7c';
const SAURABH = '9af5fb50-d44d-48d8-81da-cbcae2c43703';
const ANKIT = '538e4c2d-82e8-402d-8a27-79571c50c9b4';
const members = [
  { id: PALAK, name: 'Palak' },
  { id: SAURABH, name: 'saurabh' },
  { id: ANKIT, name: 'Ankit Singhal' },
];
const TZ = 'Asia/Kolkata';
const NOW = new Date('2026-10-17T02:30:00Z'); // 08:00 IST
const ctx = {
  members,
  defaultAssigneeUserId: PALAK,
  senderUserId: ANKIT,
  categories: ['office task', 'Payment'],
  openTaskIds: ['task-1'],
  defaultTime: '18:00',
  timeZone: TZ,
  now: NOW,
};

describe('group create_task: config', () => {
  it('keeps create_task and a valid default assignee', () => {
    const c = resolveGroupActionConfig({
      type: 'create_task',
      defaultAssigneeUserId: PALAK,
    });
    expect(c.type).toBe('create_task');
    expect(c.defaultAssigneeUserId).toBe(PALAK);
  });
  it('drops a default assignee that is not an id', () => {
    expect(
      resolveGroupActionConfig({
        type: 'create_task',
        defaultAssigneeUserId: 'Palak',
      }).defaultAssigneeUserId,
    ).toBeNull();
  });
});

describe('group create_task: reading', () => {
  it('assigns the named person, the default person when nobody is named', () => {
    const read = cleanCapture(
      {
        kind: 'new_tasks',
        tasks: [
          {
            title: 'Saurabh payment follow-up Suresh ji',
            assigneeUserId: SAURABH,
            category: 'payment',
            dueDate: '',
            dueTime: '',
          },
          {
            title: '10 account khulwane hain',
            assigneeUserId: '',
            category: 'Account',
            dueDate: '2026-10-18',
            dueTime: '',
          },
        ],
      },
      ctx,
    );
    expect(read.kind).toBe('new_tasks');
    if (read.kind !== 'new_tasks') return;
    expect(read.tasks[0]).toMatchObject({
      assigneeUserId: SAURABH,
      defaulted: false,
      category: 'Payment',
      dueAt: null,
    });
    expect(read.tasks[1]).toMatchObject({
      assigneeUserId: PALAK,
      defaulted: true,
      category: 'Account',
    });
    // kal = 18 Oct, default time 18:00 IST
    expect(read.tasks[1].dueAt?.toISOString()).toBe('2026-10-18T12:30:00.000Z');
    expect(newCategories(read.tasks, ctx.categories)).toEqual(['Account']);
  });

  it('never trusts an assignee id that is not in the team', () => {
    const read = cleanCapture(
      {
        kind: 'new_tasks',
        tasks: [{ title: 'Demo ID banwao', assigneeUserId: 'not-a-member' }],
      },
      ctx,
    );
    expect(read.kind === 'new_tasks' && read.tasks[0].assigneeUserId).toBe(
      PALAK,
    );
  });

  it('falls back to the sender when the group has no default person', () => {
    const read = cleanCapture(
      { kind: 'new_tasks', tasks: [{ title: 'Bank jaana hai' }] },
      { ...ctx, defaultAssigneeUserId: null },
    );
    expect(read.kind === 'new_tasks' && read.tasks[0].assigneeUserId).toBe(
      ANKIT,
    );
  });

  it('reads a blocker only on a known open task', () => {
    expect(
      cleanCapture(
        {
          kind: 'blocker',
          blocker: {
            taskId: 'task-1',
            problem: 'Customer KYC nahi kar raha',
            needsApproval: false,
          },
        },
        ctx,
      ),
    ).toMatchObject({ kind: 'blocker', taskId: 'task-1' });
    expect(
      cleanCapture(
        {
          kind: 'blocker',
          blocker: { taskId: 'made-up', problem: 'Approval chahiye trial ka' },
        },
        ctx,
      ),
    ).toMatchObject({ kind: 'blocker', taskId: null });
  });

  it('treats anything else as nothing', () => {
    expect(cleanCapture({ kind: 'none' }, ctx)).toEqual({ kind: 'none' });
    expect(
      cleanCapture({ kind: 'new_tasks', tasks: [{ title: 'x' }] }, ctx),
    ).toEqual({ kind: 'none' });
    expect(cleanCapture(null, ctx)).toEqual({ kind: 'none' });
  });

  it('caps a message at 10 tasks', () => {
    const tasks = Array.from({ length: 14 }, (_, i) => ({
      title: `Kaam number ${i + 1}`,
    }));
    const read = cleanCapture({ kind: 'new_tasks', tasks }, ctx);
    expect(read.kind === 'new_tasks' && read.tasks.length).toBe(10);
  });
});

describe('group create_task: helpers', () => {
  it('matches categories loosely; only seed categories may be new', () => {
    expect(pickCategory('payments', ['Payment'])).toEqual({
      label: 'Payment',
      isNew: false,
    });
    expect(pickCategory('payment related', ['Payment'])).toEqual({
      label: 'Payment',
      isNew: false,
    });
    expect(pickCategory('dispatching', ['Payment'])).toEqual({
      label: 'Dispatch',
      isNew: true,
    });
    // A free-text label from the AI does not grow the org's list, and never lands on "Payment".
    expect(pickCategory('Marble Cutting Work', ['Payment'])).toEqual({
      label: 'Office',
      isNew: true,
    });
    expect(pickCategory('Random Stuff', ['office task', 'Payment'])).toEqual({
      label: 'office task',
      isNew: false,
    });
    expect(pickCategory('', ['office task', 'Payment'])).toEqual({
      label: 'office task',
      isNew: false,
    });
  });

  it('ignores due dates already past and bad dates', () => {
    expect(dueFromParts('2026-10-10', '', '18:00', TZ, NOW)).toBeNull();
    expect(dueFromParts('kal', '', '18:00', TZ, NOW)).toBeNull();
    expect(
      dueFromParts('2026-10-17', '10:30', '18:00', TZ, NOW)?.toISOString(),
    ).toBe('2026-10-17T05:00:00.000Z');
  });

  it('knows chatter and undo', () => {
    for (const t of ['ok', 'Ok 👍', 'thik hai', '👍', 'Perfect', 'Test'])
      expect(isChatter(t)).toBe(true);
    expect(isChatter('Saurabh ko bolo payment le aaye')).toBe(false);
    expect(isUndoMessage('undo')).toBe(true);
    expect(isUndoMessage('undo kar ke dobara bhejna')).toBe(false);
  });

  it('writes one group reply', () => {
    const text = createdReplyText(
      [
        {
          title: 'Demo ID',
          assigneeName: 'Palak',
          category: 'Office',
          dueAt: null,
        },
        {
          title: 'Payment lo',
          assigneeName: 'saurabh',
          category: 'Payment',
          dueAt: new Date('2026-10-18T12:30:00Z'),
        },
      ],
      TZ,
    );
    expect(text).toContain('✅ 2 tasks created:');
    expect(text).toContain('1. Palak – Demo ID (Office)');
    expect(text).toMatch(/2\. saurabh – Payment lo \(Payment\) · 18 Oct/);
    expect(text).toContain('"undo"');
  });
});

describe('GroupTaskCaptureService', () => {
  const job = {
    organizationId: 'org',
    instanceDbId: 'inst',
    providerInstanceId: 'prov',
    groupJid: '120363403200922146@g.us',
    participantJid: '52931193778352@lid',
    participantPhone: '',
    messageId: 'MSG1',
    fromMe: false,
    type: 'audio' as const,
    content: '',
    rawMessage: {},
    actionType: 'create_task' as const,
  };

  const make = () => {
    const s: any = Object.create(GroupTaskCaptureService.prototype);
    s.logger = { warn: jest.fn(), error: jest.fn() };
    s.redis = {
      setIfNotExists: jest.fn().mockResolvedValue(true),
      set: jest.fn(),
      get: jest.fn(),
      del: jest.fn().mockResolvedValue(1),
    };
    s.db = { db: { execute: jest.fn().mockResolvedValue([]) } };
    s.aiCore = { generateStructured: jest.fn() };
    s.delegations = {
      createFromGroup: jest
        .fn()
        .mockResolvedValue({ created: [{ id: 't1', title: 'Demo ID' }] }),
      cancel: jest.fn().mockResolvedValue({ ok: true }),
    };
    s.helpSlips = {
      raise: jest.fn().mockResolvedValue({ ok: true, helpSlipId: 'slip1' }),
    };
    s.teSettings = {
      get: jest
        .fn()
        .mockResolvedValue({ delegation: { defaultTime: '18:00' } }),
    };
    s.groupIdFor = jest.fn().mockResolvedValue('group1');
    s.orgTimeZone = jest.fn().mockResolvedValue('Asia/Kolkata');
    s.groupConfig = jest.fn().mockResolvedValue(
      resolveGroupActionConfig({
        type: 'create_task',
        defaultAssigneeUserId: PALAK,
      }),
    );
    s.userByPhone = jest
      .fn()
      .mockResolvedValue({ id: ANKIT, name: 'Ankit Singhal', role: 'owner' });
    s.members = jest.fn().mockResolvedValue(members);
    s.categories = jest.fn().mockResolvedValue(['office task', 'Payment']);
    s.addCategories = jest.fn();
    s.openGroupTasks = jest.fn().mockResolvedValue([]);
    s.taskIdsForMessage = jest.fn().mockResolvedValue([]);
    s.reply = jest.fn().mockResolvedValue('BOTMSG');
    s.logRun = jest.fn();
    return s;
  };

  it('turns a voice note into a task for the default person and replies once', async () => {
    const s = make();
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'new_tasks',
      tasks: [
        {
          title: 'Rohit se demo ID banwa ke Rajendra sir ko do',
          details: 'Harshit ko bolna',
          assigneeUserId: PALAK,
          category: 'Office',
          dueDate: '',
          dueTime: '',
        },
      ],
      blocker: {},
    });
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Palak, Rohit se demo ID banwa do, task mein likho',
      voice: true,
    });
    expect(s.delegations.createFromGroup).toHaveBeenCalledWith(
      'org',
      ANKIT,
      expect.objectContaining({
        whatsapp: true,
        source: {
          groupId: 'group1',
          messageId: 'MSG1',
          senderName: 'Ankit Singhal',
          alsoTellUserIds: [],
        },
        tasks: [
          expect.objectContaining({
            assigneeUserId: PALAK,
            category: 'office task',
          }),
        ],
      }),
    );
    // 'Office' is the org's own 'office task' — no new category.
    expect(s.addCategories).not.toHaveBeenCalled();
    expect(s.reply).toHaveBeenCalledTimes(1);
    expect(s.reply.mock.calls[0][1]).toContain('Palak – Rohit se demo ID');
    expect(s.redis.set).toHaveBeenCalledWith(
      expect.stringContaining('group-task:undo:org:'),
      expect.stringContaining('"taskIds":["t1"]'),
      600,
    );
    expect(s.logRun).toHaveBeenCalledWith(
      expect.any(String),
      job,
      'group1',
      'Ankit Singhal',
      expect.anything(),
      'saved',
      expect.objectContaining({ taskIds: ['t1'], botMessageIds: ['BOTMSG'] }),
    );
  });

  it('reads a message only once', async () => {
    const s = make();
    s.redis.setIfNotExists.mockResolvedValue(false);
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Saurabh ko payment ke liye bolo',
      voice: false,
    });
    expect(s.aiCore.generateStructured).not.toHaveBeenCalled();
    expect(s.delegations.createFromGroup).not.toHaveBeenCalled();
  });

  it('skips chatter without calling the AI', async () => {
    const s = make();
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Ok 👍',
      voice: false,
    });
    expect(s.aiCore.generateStructured).not.toHaveBeenCalled();
    expect(s.reply).not.toHaveBeenCalled();
  });

  it('raises a help slip to the giver when the doer is stuck, retrying as "pata nahi"', async () => {
    const s = make();
    s.userByPhone.mockResolvedValue({
      id: PALAK,
      name: 'Palak',
      role: 'admin',
    });
    s.openGroupTasks.mockResolvedValue([
      {
        id: 'task-1',
        title: '10 account khulwane',
        assigneeName: 'Palak',
        createdAt: new Date(),
      },
    ]);
    s.taskRow = jest.fn().mockResolvedValue({
      id: 'task-1',
      title: '10 account khulwane',
      assignedToId: PALAK,
      createdById: ANKIT,
      createdByName: 'Ankit Singhal',
    });
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'blocker',
      tasks: [],
      blocker: {
        taskId: 'task-1',
        problem: 'SIM KYC nahi ho rahi',
        needsApproval: false,
        solutions: [],
      },
    });
    s.helpSlips.raise
      .mockRejectedValueOnce(
        Object.assign(new Error('need 3'), { key: 'helpSlip.nSolutions' }),
      )
      .mockResolvedValueOnce({ ok: true, helpSlipId: 'slip1' });
    await s.handle(job, {
      senderKey: '9257046210',
      text: 'Sir KYC nahi ho rahi, isliye account nahi khule',
      voice: true,
    });
    expect(s.helpSlips.raise).toHaveBeenLastCalledWith(
      'org',
      PALAK,
      'admin',
      'task-1',
      expect.objectContaining({ noIdea: true, routeToUserId: ANKIT }),
    );
    expect(s.reply.mock.calls[0][1]).toContain('Help Slip raised');
    expect(s.delegations.createFromGroup).not.toHaveBeenCalled();
  });

  it('undo cancels the last tasks of that sender', async () => {
    const s = make();
    s.redis.get.mockResolvedValue(
      JSON.stringify({
        runId: 'r1',
        giverUserId: ANKIT,
        giverRole: 'owner',
        taskIds: ['t1', 't2'],
      }),
    );
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'undo',
      voice: false,
    });
    expect(s.delegations.cancel).toHaveBeenCalledTimes(2);
    expect(s.reply.mock.calls[0][1]).toContain('Removed 2 task(s)');
  });

  it('frees the message for a retry when saving fails', async () => {
    const s = make();
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'new_tasks',
      tasks: [{ title: 'Payment lo', assigneeUserId: SAURABH }],
      blocker: {},
    });
    s.delegations.createFromGroup.mockRejectedValue(new Error('db down'));
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Saurabh payment lo',
      voice: false,
    });
    expect(s.redis.del).toHaveBeenCalledWith('group-task:claim:org:MSG1');
    expect(s.reply.mock.calls[0][1]).toContain("Couldn't make the task");
  });

  it('a name that matches nobody gets no task and is reported, the rest are made', async () => {
    const s = make();
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'new_tasks',
      tasks: [
        {
          title: 'Suresh ji se payment lo',
          details: '',
          assigneeUserId: '',
          assigneeSaid: 'Sourabh',
          category: 'Payment',
          dueDate: '',
          dueTime: '',
        },
        {
          title: 'GST file karo',
          details: '',
          assigneeUserId: PALAK,
          assigneeSaid: 'Palak',
          category: 'Account',
          dueDate: '',
          dueTime: '',
        },
      ],
      blocker: {},
    });
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Sourabh payment lo, Palak GST',
      voice: false,
    });
    const made = s.delegations.createFromGroup.mock.calls[0][2].tasks;
    expect(made).toHaveLength(1);
    expect(made[0]).toEqual(
      expect.objectContaining({ assigneeUserId: PALAK, category: 'Account' }),
    );
    expect(s.addCategories).toHaveBeenCalledWith('org', ['Account']);
    expect(s.reply.mock.calls[0][1]).toContain(
      'Sourabh not found in the team list',
    );
  });

  it('only unknown names: no task at all, just the note', async () => {
    const s = make();
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'new_tasks',
      tasks: [
        {
          title: 'Payment lo',
          details: '',
          assigneeUserId: '',
          assigneeSaid: 'Sourabh',
          category: '',
          dueDate: '',
          dueTime: '',
        },
      ],
      blocker: {},
    });
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Sourabh payment lo',
      voice: false,
    });
    expect(s.delegations.createFromGroup).not.toHaveBeenCalled();
    expect(s.reply).toHaveBeenCalledTimes(1);
    expect(s.reply.mock.calls[0][1]).toContain(
      'Sourabh not found in the team list',
    );
  });

  it('once the tasks exist, a failing reply / undo save never says "nahi bana" or frees the claim', async () => {
    const s = make();
    s.aiCore.generateStructured.mockResolvedValue({
      kind: 'new_tasks',
      tasks: [
        {
          title: 'Demo ID banwao',
          details: '',
          assigneeUserId: PALAK,
          assigneeSaid: 'Palak',
          category: 'Office',
          dueDate: '',
          dueTime: '',
        },
      ],
      blocker: {},
    });
    s.redis.set.mockRejectedValue(new Error('redis down'));
    s.addCategories.mockRejectedValue(new Error('db down'));
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Palak demo ID',
      voice: false,
    });
    expect(s.delegations.createFromGroup).toHaveBeenCalledTimes(1);
    expect(s.redis.del).not.toHaveBeenCalled();
    expect(s.reply).toHaveBeenCalledTimes(1);
    expect(s.reply.mock.calls[0][1]).toContain('✅');
    expect(s.logRun).toHaveBeenCalledWith(
      expect.any(String),
      job,
      'group1',
      'Ankit Singhal',
      expect.anything(),
      'saved',
      expect.objectContaining({ taskIds: ['t1'] }),
    );
  });

  it('a lookup failing before any task frees the claim and says so', async () => {
    const s = make();
    s.groupIdFor.mockRejectedValue(new Error('db down'));
    await s.handle(job, {
      senderKey: '9571510000',
      text: 'Palak demo ID',
      voice: false,
    });
    expect(s.aiCore.generateStructured).not.toHaveBeenCalled();
    expect(s.redis.del).toHaveBeenCalledWith('group-task:claim:org:MSG1');
    expect(s.reply.mock.calls[0][1]).toContain("Couldn't make the task");
  });
});

describe('group create_task: unknown names', () => {
  it('"main" / "team" are not names — the default person gets it', () => {
    const read = cleanCapture(
      {
        kind: 'new_tasks',
        tasks: [
          {
            title: 'Stock check karna',
            assigneeUserId: '',
            assigneeSaid: 'team',
            category: '',
          },
          {
            title: 'Bank jana hai',
            assigneeUserId: '',
            assigneeSaid: 'main',
            category: '',
          },
        ],
      },
      ctx,
    );
    expect(
      read.kind === 'new_tasks' && read.tasks.map((t) => t.assigneeUserId),
    ).toEqual([PALAK, PALAK]);
    expect(read.kind === 'new_tasks' && read.unmatchedNames).toEqual([]);
  });

  it('an unknown name is reported once, never given to the default person', () => {
    const read = cleanCapture(
      {
        kind: 'new_tasks',
        tasks: [
          {
            title: 'Payment lo',
            assigneeUserId: '',
            assigneeSaid: 'Sourabh',
            category: '',
          },
          {
            title: 'Bill bhejo',
            assigneeUserId: '',
            assigneeSaid: 'sourabh',
            category: '',
          },
        ],
      },
      ctx,
    );
    expect(read).toEqual({
      kind: 'new_tasks',
      tasks: [],
      unmatchedNames: ['Sourabh'],
    });
  });
});
