import { SignupWatchService } from './signup-watch.service';
import { SignupDailySummaryService } from './signup-daily-summary.service';
import { DEFAULT_SIGNUP_WATCH, type SignupWatchSettings } from './signup-onboarding.util';

/**
 * A drizzle stand-in: every select / update / insert chain resolves to the next queued result
 * (selects) or records the call (writes). Enough to drive refreshLead without a database.
 */
function fakeDb(selects: unknown[][]) {
  const queue = [...selects];
  const writes: Array<{ kind: string; values?: any; set?: any }> = [];
  const chain = (result: () => unknown, rec?: { kind: string; values?: any; set?: any }) => {
    const c: any = {};
    for (const m of ['from', 'where', 'limit', 'orderBy', 'returning', 'onConflictDoUpdate']) {
      c[m] = jest.fn(() => c);
    }
    c.values = jest.fn((v: any) => {
      if (rec) rec.values = v;
      return c;
    });
    c.set = jest.fn((v: any) => {
      if (rec) rec.set = v;
      return c;
    });
    c.then = (ok: any, bad: any) => Promise.resolve(result()).then(ok, bad);
    return c;
  };
  const db: any = {
    select: jest.fn(() => chain(() => queue.shift() ?? [])),
    update: jest.fn(() => {
      const rec = { kind: 'update' };
      writes.push(rec);
      return chain(() => undefined, rec);
    }),
    insert: jest.fn(() => {
      const rec = { kind: 'insert' };
      writes.push(rec);
      return chain(() => [{ id: 'task-new' }], rec);
    }),
    transaction: jest.fn(async (fn: any) => fn(db)),
  };
  return { db, writes, queue };
}

const SALES = '00000000-0000-4000-8000-000000000001';
const SIGNUP = '00000000-0000-4000-8000-000000000002';
const TELE = '00000000-0000-4000-8000-0000000000aa';
const CUTOVER = '2026-11-18T00:00:00.000Z';
const NOW = new Date('2026-11-19T12:00:00.000Z');

const steps = (whatsapp: boolean) => [
  { id: 'company_profile', title: 'Company profile', done: true, required: true },
  { id: 'whatsapp_connected', title: 'Connect WhatsApp', done: whatsapp, required: true },
];

function setup(opts: {
  signedUpAt: string;
  settings?: Partial<SignupWatchSettings>;
  briefDone?: boolean;
  whatsapp?: boolean;
  products?: number;
  subscription?: Record<string, unknown>;
  assignedUserId?: string | null;
  prevOnboarding?: Record<string, unknown> | null;
}) {
  const settings = { ...DEFAULT_SIGNUP_WATCH, stepRulesFrom: CUTOVER, ...opts.settings };
  const lead = {
    id: 'lead-1',
    name: 'Ravi',
    company: 'Shree Marbles',
    assignedUserId: opts.assignedUserId ?? null,
    customerData: {
      signupOrgId: SIGNUP,
      signedUpAt: opts.signedUpAt,
      ...(opts.prevOnboarding !== undefined && opts.prevOnboarding !== null && { onboarding: opts.prevOnboarding }),
    },
    createdAt: opts.signedUpAt,
  };
  const org = {
    settings: {
      subscription: opts.subscription ?? { status: 'trial', plan: 'trial' },
      signupBrief: { required: true, ...(opts.briefDone && { submittedAt: '2026-11-19T00:00:00Z' }) },
    },
    deletedAt: null,
  };
  const { db, writes, queue } = fakeDb([[lead], [org], [{ userId: 'owner-signup', lastActiveAt: null }], [{ n: opts.products ?? 0 }]]);
  const funnel = {
    getSettings: jest.fn(async () => ({ organizationId: SALES, organizationName: 'Leadhood', signupWatch: settings })),
    ensureStepRulesFrom: jest.fn(async () => CUTOVER),
  };
  const onboarding = { getStatus: jest.fn(async () => ({ steps: steps(Boolean(opts.whatsapp)) })) };
  const notifications = { createNotification: jest.fn(async () => undefined) };
  const realtime = { emitToOrganization: jest.fn() };
  const redis = { setIfNotExists: jest.fn(async () => true), del: jest.fn(async () => undefined) };
  const svc = new SignupWatchService(
    { db } as any,
    funnel as any,
    onboarding as any,
    redis as any,
    notifications as any,
    realtime as any,
  );
  const spies = {
    findOpenTask: jest.spyOn(svc as any, 'findOpenTask').mockResolvedValue(null),
    closeTask: jest.spyOn(svc as any, 'closeTask').mockResolvedValue(undefined),
    openStepTask: jest.spyOn(svc as any, 'openStepTask').mockResolvedValue('task-1'),
    openTask: jest.spyOn(svc as any, 'openTask').mockResolvedValue('old-task'),
  };
  const savedSnapshot = () => {
    const up = writes.find((w) => w.kind === 'update');
    const raw = up?.set?.customerData;
    // jsonb_set(…, ${JSON.stringify(next)}::jsonb): the snapshot is the JSON param of the SQL chunk.
    const chunk = (raw?.queryChunks ?? []).find((c: unknown) => typeof c === 'string' && c.startsWith('{"stepsDone"'));
    return chunk ? JSON.parse(chunk) : null;
  };
  return { svc, db, writes, queue, funnel, spies, savedSnapshot };
}

describe('SignupWatchService step rules', () => {
  it('pop-up not finished after 2 hours opens a pop-up task', async () => {
    const t = setup({ signedUpAt: '2026-11-19T09:30:00.000Z' });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.openStepTask).toHaveBeenCalledWith(SALES, expect.objectContaining({ id: 'lead-1' }), 'popup', expect.anything(), expect.anything(), NOW);
    expect(t.spies.openTask).not.toHaveBeenCalled();
  });

  it('nothing before the threshold', async () => {
    const t = setup({ signedUpAt: '2026-11-19T10:30:00.000Z' });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.openStepTask).not.toHaveBeenCalled();
  });

  it('WhatsApp not connected after 24 hours', async () => {
    const t = setup({ signedUpAt: '2026-11-18T11:00:00.000Z', briefDone: true });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.openStepTask.mock.calls[0][2]).toBe('whatsapp');
  });

  it('no products after 48 hours', async () => {
    const t = setup({
      signedUpAt: '2026-11-18T00:00:00.000Z',
      briefDone: true,
      whatsapp: true,
      subscription: { status: 'trial', trialEndsAt: '2026-11-25T00:00:00.000Z' },
    });
    await t.svc.refreshLead(SALES, 'lead-1', new Date('2026-11-20T00:30:00.000Z'));
    expect(t.spies.openStepTask.mock.calls[0][2]).toBe('products');
  });

  it('trial ends in 2 days and not paid', async () => {
    const t = setup({
      signedUpAt: '2026-11-18T00:00:00.000Z',
      briefDone: true,
      whatsapp: true,
      products: 5,
      subscription: { status: 'trial', trialEndsAt: '2026-11-21T00:00:00.000Z' },
    });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.openStepTask.mock.calls[0][2]).toBe('trial_end');
  });

  it('dedupe: the same step already open opens nothing', async () => {
    const t = setup({ signedUpAt: '2026-11-19T09:30:00.000Z' });
    t.spies.findOpenTask.mockResolvedValue({ id: 'task-1', step: 'popup' });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.openStepTask).not.toHaveBeenCalled();
    expect(t.spies.closeTask).not.toHaveBeenCalled();
  });

  it('step changed: closes the old task and opens the next, and remembers both', async () => {
    const t = setup({
      signedUpAt: '2026-11-18T11:00:00.000Z',
      briefDone: true,
      prevOnboarding: { stepsDone: 1, stuckStep: 'popup', stepTasks: { popup: { at: 'x', taskId: 'task-1', trialEndsAt: null } } },
    });
    t.spies.findOpenTask.mockResolvedValue({ id: 'task-1', step: 'popup' });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.closeTask).toHaveBeenCalledWith(SALES, 'lead-1', 'task-1', 'whatsapp');
    expect(t.spies.openStepTask.mock.calls[0][2]).toBe('whatsapp');
    const saved = t.savedSnapshot();
    expect(saved.stuckStep).toBe('whatsapp');
    expect(Object.keys(saved.stepTasks).sort()).toEqual(['popup', 'whatsapp']);
  });

  it('paid sign-up: open task closed, nothing new', async () => {
    const t = setup({ signedUpAt: '2026-11-18T00:00:00.000Z', subscription: { status: 'active', paidUntil: '2026-12-30T00:00:00Z' } });
    t.spies.findOpenTask.mockResolvedValue({ id: 'task-1', step: 'whatsapp' });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.closeTask).toHaveBeenCalledWith(SALES, 'lead-1', 'task-1', null);
    expect(t.spies.openStepTask).not.toHaveBeenCalled();
  });

  it('sign-ups before the cut-over keep the older rules (no step tasks)', async () => {
    const t = setup({ signedUpAt: '2026-11-10T00:00:00.000Z', subscription: { status: 'trial', trialEndsAt: '2026-11-30T00:00:00Z' } });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.spies.findOpenTask).not.toHaveBeenCalled();
    expect(t.spies.openStepTask).not.toHaveBeenCalled();
    expect(t.savedSnapshot().stepRules).toBe(false);
  });

  it('first run sets the cut-over', async () => {
    const t = setup({ signedUpAt: '2026-11-19T09:30:00.000Z', settings: { stepRulesFrom: null } });
    await t.svc.refreshLead(SALES, 'lead-1', NOW);
    expect(t.funnel.ensureStepRulesFrom).toHaveBeenCalledWith(NOW);
  });
});

describe('SignupWatchService assignee', () => {
  const lead = (assignedUserId: string | null) => ({ id: 'l', name: null, company: null, assignedUserId, customerData: {} });
  const svcWith = (selects: unknown[][]) => {
    const { db } = fakeDb(selects);
    return new SignupWatchService({ db } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  };

  it("the sign-up lead's agent first", async () => {
    const svc = svcWith([]);
    await expect(svc.pickAssignee(SALES, lead('agent-1'), { ...DEFAULT_SIGNUP_WATCH, defaultTelecallerUserId: TELE })).resolves.toBe('agent-1');
  });

  it('else the default telecaller', async () => {
    const svc = svcWith([[{ userId: TELE }]]);
    await expect(svc.pickAssignee(SALES, lead(null), { ...DEFAULT_SIGNUP_WATCH, defaultTelecallerUserId: TELE })).resolves.toBe(TELE);
  });

  it('a telecaller who left (or is blocked) falls back to the owner', async () => {
    const svc = svcWith([[], [{ userId: 'owner-1' }]]);
    await expect(svc.pickAssignee(SALES, lead(null), { ...DEFAULT_SIGNUP_WATCH, defaultTelecallerUserId: TELE })).resolves.toBe('owner-1');
  });

  it('no telecaller set: the workspace owner (as before)', async () => {
    const svc = svcWith([[{ userId: 'owner-1' }]]);
    await expect(svc.pickAssignee(SALES, lead(null), DEFAULT_SIGNUP_WATCH)).resolves.toBe('owner-1');
  });
});

describe('SignupDailySummaryService', () => {
  const at9 = new Date('2026-11-20T03:35:00.000Z'); // 09:05 India time
  const make = (over: Partial<SignupWatchSettings> = {}, claimed = true) => {
    const { db } = fakeDb([
      [
        { signedUpAt: '2026-11-19T05:00:00Z', createdAt: '2026-11-19T05:00:00Z', onboarding: { popupDone: true, whatsappConnected: true, productCount: 2 } },
        { signedUpAt: '2026-11-19T08:00:00Z', createdAt: '2026-11-19T08:00:00Z', onboarding: { stuckStep: 'popup' } },
      ],
      [{ providerInstanceId: 'ops-1', provider: 'evolution', metadata: {} }],
      [{ userId: 'owner-1' }],
      [{ id: 'owner-1', profile: { whatsappNumber: '919999999999' } }],
    ]);
    const funnel = { getSettings: jest.fn(async () => ({ organizationId: SALES, signupWatch: { ...DEFAULT_SIGNUP_WATCH, ...over } })) };
    const watch = { taskLanguage: jest.fn(async () => 'english') };
    const redis = { setIfNotExists: jest.fn(async () => claimed) };
    const queue = { add: jest.fn(async () => undefined) };
    const svc = new SignupDailySummaryService({ db } as any, redis as any, funnel as any, watch as any, queue as any);
    return { svc, queue, redis };
  };

  it('sends once at 9 am India time from the notifier number to the owner', async () => {
    const t = make();
    await expect(t.svc.tick(at9)).resolves.toBe(1);
    expect(t.redis.setIfNotExists).toHaveBeenCalledWith('signup-watch:daily-summary:2026-11-19', expect.any(String), 36 * 3600);
    const job = (t.queue.add.mock.calls[0] as any[])[1];
    expect(job).toMatchObject({ isAgentNotification: true, providerInstanceId: 'ops-1', to: '919999999999', type: 'text' });
    expect(job.text).toContain('New sign-ups: 2\nFinished the pop-up: 1\nWhatsApp connected: 1\nProducts added: 1');
    expect(job.text).toContain('• Pop-up not finished: 1');
  });

  it('another instance already sent today: nothing', async () => {
    const t = make({}, false);
    await expect(t.svc.tick(at9)).resolves.toBe(0);
    expect(t.queue.add).not.toHaveBeenCalled();
  });

  it('outside the hour, or switched off: nothing', async () => {
    await expect(make().svc.tick(new Date('2026-11-20T05:00:00.000Z'))).resolves.toBe(0);
    const off = make({ dailySummaryEnabled: false });
    await expect(off.svc.tick(at9)).resolves.toBe(0);
    expect(off.redis.setIfNotExists).not.toHaveBeenCalled();
  });

  it('no timer under DISABLE_BACKGROUND_WORKERS', () => {
    const prev = process.env.DISABLE_BACKGROUND_WORKERS;
    const prevEnv = process.env.NODE_ENV;
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    process.env.NODE_ENV = 'development';
    const spy = jest.spyOn(global, 'setInterval');
    make().svc.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    process.env.DISABLE_BACKGROUND_WORKERS = prev;
    process.env.NODE_ENV = prevEnv;
  });
});
