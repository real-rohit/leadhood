import { AssistantEmployeesV2Service } from './assistant-employees-v2.service.js';
import { PRESET_GRANTS } from '../ai-employees/grants/presets.js';
import { TOOL_PACKS, toolPackFor } from '../ai-employees/engine/tool-packs.js';
import { toolTier } from '../ai-employees/policy/tiers.js';
import { normalizeEmployeeInput } from './assistant-employees.util.js';
import {
  runWithMcpCallContext,
  mcpCallContextFor,
  withHumanAction,
} from '../mcp/mcp-call-context.js';
import { isAiCaller, requirePersonDecision } from '../mcp/mcp-tool.util.js';

const OWNER = {
  organizationId: 'org',
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'owner',
};
const ADMIN = {
  organizationId: 'org',
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'admin',
};
const EMP = '33333333-3333-4333-8333-333333333333';

/** A v2 service whose database answers by SQL text; every statement is kept for assertions. */
function setup(opts: { flagOn?: boolean; phase?: string } = {}) {
  const seen: string[] = [];
  let phase = opts.phase ?? 'shadow';
  const execute = jest.fn(async (q: any) => {
    const text = JSON.stringify(q?.queryChunks ?? q);
    seen.push(text);
    if (
      text.includes("phase = 'shadow'") &&
      text.includes('UPDATE ai_employees')
    ) {
      phase = 'shadow';
      return [];
    }
    if (text.includes('SELECT preset, phase'))
      return [
        {
          preset: 'watcher',
          phase,
          shadow_until: null,
          sponsor_user_id: null,
          stopped_at: null,
        },
      ];
    if (text.includes('organization_memberships')) return [{ ok: 1 }];
    return [];
  });
  const employees = {
    create: jest.fn(async (_v: unknown, raw: Record<string, unknown>) => ({
      id: EMP,
      name: typeof raw.name === 'string' ? raw.name : 'New',
    })),
    mustGet: jest.fn(async () => ({ id: EMP })),
  };
  const flag = { isOn: jest.fn(async () => opts.flagOn ?? true) };
  const journal = { write: jest.fn(async () => ({})) };
  const svc = new AssistantEmployeesV2Service(
    { db: { execute } } as any,
    employees as any,
    {} as any,
    flag as any,
    {} as any,
    journal as any,
    {} as any,
    {} as any,
  );
  const grantInserts = () =>
    seen.filter((s) => s.includes('INSERT INTO ai_employee_grants'));
  return { svc, seen, employees, journal, grantInserts };
}

describe('AI employees: v2 by default', () => {
  it('a new employee (MCP / REST / agent chat) starts in shadow with the creator as sponsor and the watcher preset', async () => {
    const t = setup({ flagOn: true });
    await t.svc.createEmployee(ADMIN, {
      name: 'Bot Auditor',
      template: 'quality_auditor',
    });
    expect(t.employees.create).toHaveBeenCalledWith(
      ADMIN,
      expect.objectContaining({
        name: 'Bot Auditor',
        template: 'quality_auditor',
      }),
    );
    const update = t.seen.find((s) => s.includes("phase = 'shadow'"))!;
    expect(update).toContain('watcher');
    expect(update).toContain(ADMIN.userId);
    expect(t.grantInserts()).toHaveLength(PRESET_GRANTS.watcher.length);
    expect(t.journal.write).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'phase_change',
        after: expect.objectContaining({ phase: 'shadow', preset: 'watcher' }),
      }),
    );
  });

  it('takes the preset asked for (bot_quality)', async () => {
    const t = setup({ flagOn: true });
    await t.svc.createEmployee(OWNER, {
      name: 'Bot Fixer',
      preset: 'bot_quality',
    });
    expect(t.seen.find((s) => s.includes("phase = 'shadow'"))).toContain(
      'bot_quality',
    );
    expect(t.grantInserts()).toHaveLength(PRESET_GRANTS.bot_quality.length);
  });

  it('with the org switch off nothing is hired (there is no old create to fall back to)', async () => {
    const t = setup({ flagOn: false });
    await expect(t.svc.createEmployee(OWNER, { name: 'Old style' })).rejects.toThrow();
    expect(t.employees.create).not.toHaveBeenCalled();
    expect(t.seen.some((s) => s.includes("phase = 'shadow'"))).toBe(false);
  });

  it('only the owner may make someone else the sponsor (the sponsor id is who the employee acts as)', async () => {
    const t = setup({ flagOn: true });
    await expect(
      t.svc.createEmployee(ADMIN, { name: 'x', sponsorUserId: OWNER.userId }),
    ).rejects.toThrow('Only the owner can make someone else the sponsor');
    expect(t.employees.create).not.toHaveBeenCalled();
  });

  it('refuses Act like me on a plain create', async () => {
    const t = setup({ flagOn: true });
    await expect(
      t.svc.createEmployee(OWNER, { name: 'x', preset: 'act_like_me' }),
    ).rejects.toThrow();
  });
});

describe('AI employees: probation', () => {
  it('make live and extend probation work on any employee (only shadow and live exist)', async () => {
    const t = setup({ phase: 'shadow' });
    await t.svc.extendProbation(OWNER, EMP).catch(() => undefined);
    expect(t.seen.some((s) => s.includes("phase = 'shadow'") && s.includes('GREATEST'))).toBe(true);
    await t.svc.makeLive(OWNER, EMP).catch(() => undefined);
    expect(t.seen.some((s) => s.includes("phase = 'live'"))).toBe(true);
    expect('upgradeToV2' in t.svc).toBe(false);
  });
});

describe('bot_quality preset and pack', () => {
  it('preset: T0 auto, T1 auto, T2 suggest, nothing at T3+', () => {
    const rows = PRESET_GRANTS.bot_quality;
    expect(rows.map((r) => [r.tier, r.mode])).toEqual([
      [0, 'auto'],
      [1, 'auto'],
      [2, 'suggest'],
    ]);
  });

  it('pack: no customer tool, every tool T0–T2, rule decisions absent', () => {
    const pack = TOOL_PACKS.bot_quality;
    for (const tool of pack)
      expect([tool, (toolTier(tool) ?? 9) <= 2]).toEqual([tool, true]);
    for (const tool of [
      'approve_ai_rule_review',
      'reject_ai_rule_review',
      'rollback_ai_rule_review',
      'send_message',
    ])
      expect(pack).not.toContain(tool);
    expect(pack).toEqual(
      expect.arrayContaining([
        'list_ai_reply_samples',
        'log_ai_mistake',
        'create_ai_rule_review',
        'get_rule_effect',
      ]),
    );
  });

  it('the pack is picked per employee (tools.pack) before the template', () => {
    expect(
      toolPackFor({
        template: 'quality_auditor',
        tools: { pack: 'bot_quality' },
      }),
    ).toBe(TOOL_PACKS.bot_quality);
    expect(
      toolPackFor({ template: 'blank', tools: { pack: 'nonsense' } }),
    ).toBe(TOOL_PACKS.blank);
    expect(toolPackFor({ template: 'quality_auditor' })).toBe(
      TOOL_PACKS.quality_auditor,
    );
  });

  it('setup input keeps watches.aiBotChats and validates toolPack', () => {
    expect(
      normalizeEmployeeInput({
        watches: { userIds: [], teamIds: [], aiBotChats: true },
        toolPack: 'bot_quality',
      }),
    ).toEqual({
      watches: { userIds: [], teamIds: [], aiBotChats: true },
      toolPack: 'bot_quality',
    });
    expect(normalizeEmployeeInput({ toolPack: '' })).toEqual({
      toolPack: null,
    });
    expect(() => normalizeEmployeeInput({ toolPack: 'browser_panel' })).toThrow(
      'Unknown toolPack: "browser_panel". Valid packs: sales_supervisor, followup_desk, quality_auditor, order_desk, blank, bot_quality',
    );
  });
});

describe('AI actors cannot decide AI rules', () => {
  const aiActor = (kind: 'assistant' | 'webmcp' | 'ai_employee') => ({
    organizationId: 'org',
    userId: OWNER.userId,
    role: 'owner',
    scopes: ['*'],
    kind,
  });

  it('refuses approve / reject / rollback from an AI kind', () => {
    for (const kind of ['assistant', 'webmcp', 'ai_employee'] as const)
      runWithMcpCallContext(
        mcpCallContextFor(aiActor(kind) as any, 'approve_ai_rule_review'),
        () => {
          expect(isAiCaller()).toBe(true);
          expect(() => requirePersonDecision('approve_ai_rule_review')).toThrow(
            "is the owner's decision",
          );
        },
      );
  });

  it("lets a person, the owner's MCP key, or a recorded human tap through", () => {
    for (const kind of ['human', 'mcp_key'] as const)
      runWithMcpCallContext(
        mcpCallContextFor(
          { ...aiActor('assistant'), kind } as any,
          'approve_ai_rule_review',
        ),
        () =>
          expect(() =>
            requirePersonDecision('approve_ai_rule_review'),
          ).not.toThrow(),
      );
    withHumanAction(OWNER.userId, () =>
      runWithMcpCallContext(
        mcpCallContextFor(aiActor('webmcp') as any, 'approve_ai_rule_review'),
        () =>
          expect(() =>
            requirePersonDecision('approve_ai_rule_review'),
          ).not.toThrow(),
      ),
    );
  });
});
