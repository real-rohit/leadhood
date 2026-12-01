import { ForbiddenException } from '@nestjs/common';
import { PlaybookRunsService, personActor } from './playbook-runs.service.js';
import type { McpActor } from '../../mcp/mcp-tool.util.js';

/* eslint-disable @typescript-eslint/require-await */
/** One-table fake of the drizzle calls the service makes (every select returns the stored run). */
function fakeDb() {
  const rows: any[] = [];
  const chain = (result: () => any) => {
    const c: any = {};
    for (const m of [
      'from',
      'where',
      'limit',
      'orderBy',
      'values',
      'onConflictDoNothing',
      'set',
      'returning',
    ])
      c[m] = (...args: any[]) => {
        if (m === 'values') c._values = args[0];
        if (m === 'set') c._set = args[0];
        return c;
      };
    c.then = (ok: any, bad: any) =>
      Promise.resolve()
        .then(() => result.call(c))
        .then(ok, bad);
    return c;
  };
  const db = {
    select: () => chain(() => (rows.length ? [rows[0]] : [])),
    insert: () => {
      const c = chain(function (this: any) {
        if (!rows.length) {
          rows.push({
            id: 'run1',
            status: 'active',
            currentStep: null,
            startedVia: 'web',
            createdAt: new Date('2026-11-10T00:00:00Z'),
            updatedAt: new Date(),
            finishedAt: null,
            ...c._values,
          });
        }
        return [];
      });
      return c;
    },
    update: () => {
      const c = chain(function (this: any) {
        Object.assign(rows[0], c._set);
        return [rows[0]];
      });
      return c;
    },
  };
  return { rows, database: { db } as any };
}

const ORG = 'org1';
const owner = personActor({
  organizationId: ORG,
  userId: 'u-owner',
  role: 'owner',
});
const aiActor: McpActor = {
  organizationId: ORG,
  userId: 'u-owner',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'k1',
  clientType: 'assistant',
  kind: 'assistant',
};

function make(results: Record<string, any> = {}) {
  const { rows, database } = fakeDb();
  const calls: Array<{ kind: string; tool: string; args: any }> = [];
  let holdNo = 0;
  const holds = {
    create: jest.fn(async (..._req: unknown[]) => ({
      holdId: `h${++holdNo}`,
      approverIds: ['u-owner'],
      expiresAt: new Date(),
    })),
    get: jest.fn(async (id: string) => ({
      id,
      status: 'approved',
      decidedBy: 'u-owner',
      tool: 'invite_team_member',
      args: { email: 'amit@example.com', role: 'agent' },
      editedArgs: null,
    })),
    markExecuted: jest.fn(async () => true),
    decide: jest.fn(),
  };
  const runEngine = { ensurePanelEmployee: jest.fn(async () => 'emp-panel') };
  const flag = { isOn: jest.fn(async () => true) };
  const svc = new PlaybookRunsService(
    database,
    holds as any,
    runEngine as any,
    flag as any,
  );
  svc.setToolCaller(async (actor, tool, args) => {
    calls.push({ kind: String(actor.kind), tool, args });
    const r = results[tool];
    const data = typeof r === 'function' ? r(args) : (r ?? {});
    return { structuredContent: data };
  });
  return { svc, rows, calls, holds, runEngine };
}

describe('PlaybookRunsService', () => {
  it('a person saves the Gemini key: it reaches the save tool and is never kept on the run', async () => {
    let saved = false;
    const { svc, rows, calls } = make({
      get_ai_model_settings: () => ({ providerKeys: { gemini: { saved } } }),
      update_ai_model_settings: () => {
        saved = true;
        return { ok: true };
      },
    });
    const started: any = await svc.start(owner, 'gemini_key', { via: 'web' });
    expect(started.currentStepId).toBe('open_ai_studio');
    const v: any = await svc.doStep(owner, started.runId, 'paste_key', {
      op: 'run',
      input: { apiKey: 'AIzaSECRET-KEY-123' },
      via: 'web',
    });
    const save = calls.find((c) => c.tool === 'update_ai_model_settings')!;
    expect(save.kind).toBe('human');
    expect(save.args).toEqual({
      providerKeys: { gemini: 'AIzaSECRET-KEY-123' },
    });
    expect(JSON.stringify(rows[0].state)).not.toContain('AIzaSECRET');
    expect(JSON.stringify(v)).not.toContain('AIzaSECRET');
    expect(v.status).toBe('done');
  });

  it('an AI caller cannot hand a key over', async () => {
    const { svc } = make({ get_ai_model_settings: { providerKeys: {} } });
    const started: any = await svc.start(aiActor, 'gemini_key', { via: 'mcp' });
    await expect(
      svc.doStep(aiActor, started.runId, 'paste_key', {
        op: 'run',
        input: { apiKey: 'AIzaX' },
        via: 'mcp',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an AI inviting the team makes owner holds and never calls invite_team_member itself', async () => {
    const { svc, rows, calls, holds } = make({
      list_members: { items: [] },
      get_billing_status: {},
    });
    const started: any = await svc.start(aiActor, 'team_members', {
      via: 'mcp',
    });
    const v: any = await svc.doStep(aiActor, started.runId, 'invite', {
      op: 'run',
      input: {
        members: [
          { email: 'Amit@Example.com', role: 'agent', name: 'Amit' },
          { email: 'bad' },
        ],
      },
      via: 'mcp',
    });
    expect(calls.some((c) => c.tool === 'invite_team_member')).toBe(false);
    expect(holds.create).toHaveBeenCalledTimes(1);
    const req = (holds.create.mock.calls[0] as any[])[0];
    expect(req).toMatchObject({
      tool: 'invite_team_member',
      employeeId: 'emp-panel',
      args: { email: 'amit@example.com', role: 'agent' },
    });
    expect(req.tier).toBeGreaterThanOrEqual(7);
    expect(rows[0].state.holdIds).toEqual(['h1']);
    expect(v.steps.find((s: any) => s.id === 'invite').holds[0]).toMatchObject({
      status: 'pending',
    });
  });

  it('an approved hold runs once, as the owner who approved it', async () => {
    const { svc, rows, calls, holds } = make({
      list_members: { items: [] },
      get_billing_status: {},
      invite_team_member: { inviteUrl: 'http://x/invite/t1' },
    });
    const started: any = await svc.start(aiActor, 'team_members', {
      via: 'mcp',
    });
    await svc.doStep(aiActor, started.runId, 'invite', {
      op: 'run',
      input: { members: [{ email: 'amit@example.com', role: 'agent' }] },
      via: 'mcp',
    });
    await svc.onHoldDecided({
      organizationId: ORG,
      holdId: 'h1',
      runId: null,
      status: 'approved',
    });
    const invite = calls.filter((c) => c.tool === 'invite_team_member');
    expect(invite).toHaveLength(1);
    expect(invite[0].kind).toBe('human');
    expect(rows[0].state.collected.invited).toEqual([
      {
        email: 'amit@example.com',
        role: 'agent',
        inviteUrl: 'http://x/invite/t1',
      },
    ]);
    expect(rows[0].state.holds[0].status).toBe('executed');
    holds.markExecuted.mockResolvedValueOnce(false);
    await svc.onHoldDecided({
      organizationId: ORG,
      holdId: 'h1',
      runId: null,
      status: 'approved',
    });
    expect(calls.filter((c) => c.tool === 'invite_team_member')).toHaveLength(
      1,
    );
  });

  it('the owner pressing invite runs it directly (the tap is the approval)', async () => {
    const { svc, calls, holds } = make({
      list_members: { items: [] },
      get_billing_status: {},
      invite_team_member: { inviteUrl: 'u' },
    });
    const started: any = await svc.start(owner, 'team_members', { via: 'web' });
    await svc.doStep(owner, started.runId, 'invite', {
      op: 'run',
      input: { members: [{ email: 'a@b.co', role: 'manager' }] },
      via: 'web',
    });
    expect(holds.create).not.toHaveBeenCalled();
    expect(calls.find((c) => c.tool === 'invite_team_member')!.args).toEqual({
      email: 'a@b.co',
      role: 'manager',
    });
  });

  it('a human step with a check turns done only when Leadhood sees it', async () => {
    let connected = false;
    const { svc } = make({
      get_whatsapp_connect_status: () => ({ items: [{ id: 'i9', connected }] }),
      create_whatsapp_instance: { instance: { id: 'i9' } },
      get_whatsapp_qr: {
        ready: true,
        image: 'data:image/png;base64,AAA',
        expiresInSeconds: 20,
      },
    });
    const started: any = await svc.start(owner, 'evolution_qr', { via: 'app' });
    // The unlinked number is adopted (no duplicate) and the QR is shown.
    expect(started.currentStepId).toBe('scan_qr');
    expect(started.display).toMatchObject({
      ready: true,
      image: 'data:image/png;base64,AAA',
    });
    const notYet: any = await svc.doStep(owner, started.runId, 'scan_qr', {
      op: 'done',
      via: 'app',
    });
    expect(notYet.lastError).toMatch(/Not done yet/);
    connected = true;
    const done: any = await svc.view(owner, started.runId, { via: 'app' });
    expect(done.status).toBe('done');
  });

  it('a desktop helper without the browser helper says so and still tracks the checks', async () => {
    const { svc } = make({
      get_ai_model_settings: { providerKeys: { claude: { saved: false } } },
    });
    const v: any = await svc.start(owner, 'claude_key', { via: 'web' });
    expect(v.browserTask).toMatchObject({ status: 'unavailable' });
    expect(v.guideOnly).toBe(true);
  });

  it('with Browser hands on for the org, a desktop helper asks for a browser task and shows its status', async () => {
    const { svc, calls } = make({
      get_ai_model_settings: { providerKeys: { claude: { saved: false } } },
      request_browser_task: { taskId: 'task-1', status: 'awaiting_start' },
      get_browser_task: { status: 'awaiting_start' },
    });
    (svc as any).browserHelperOn = async () => true;
    const v: any = await svc.start(owner, 'claude_key', { via: 'web' });
    expect(calls.filter((c) => c.tool === 'request_browser_task')).toHaveLength(1);
    expect(v.browserTask).toMatchObject({ taskId: 'task-1', status: 'awaiting_start' });
    expect((await svc.list(owner)).browserHelperAvailable).toBe(true);
  });

  it('agents may not run setup helpers', async () => {
    const { svc } = make();
    const agent = personActor({
      organizationId: ORG,
      userId: 'u-agent',
      role: 'agent',
    });
    await expect(
      svc.start(agent, 'evolution_qr', { via: 'web' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
