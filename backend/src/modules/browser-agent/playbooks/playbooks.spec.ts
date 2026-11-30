import { MCP_TOOLS } from '../../mcp/mcp-tools.catalog.js';
import { PLAYBOOK_KEY_ENUM } from '../../mcp/mcp-playbooks.tools.js';
import { TIER_OVERRIDES } from '../../ai-employees/policy/tier-overrides.js';
import { PLAYBOOKS, playbookByKey } from './index.js';
import {
  CHECK_TOOLS,
  computeProgress,
  desktopGoal,
  nextMoveFor,
  stepInput,
  validatePlaybook,
} from './playbook-engine.util.js';

const TOOL_NAMES = new Set(MCP_TOOLS.map((t) => t.name));

describe('setup helper playbooks', () => {
  it.each(PLAYBOOKS.map((p) => [p.key, p] as const))(
    '%s is valid',
    (_key, p) => {
      expect(validatePlaybook(p, TOOL_NAMES)).toEqual([]);
    },
  );

  it('the MCP key enum lists every playbook', () => {
    expect([...PLAYBOOK_KEY_ENUM].sort()).toEqual(
      PLAYBOOKS.map((p) => p.key).sort(),
    );
  });

  it('check tools are reads (T0) and the playbook tools have tier rows', () => {
    for (const tool of CHECK_TOOLS) {
      expect(TOOL_NAMES.has(tool)).toBe(true);
      const def = MCP_TOOLS.find((t) => t.name === tool)!;
      expect(def.annotations?.readOnlyHint).toBe(true);
    }
    for (const t of [
      'list_browser_playbooks',
      'get_browser_playbook',
      'start_browser_playbook',
      'do_browser_playbook_step',
      'stop_browser_playbook',
    ]) {
      expect(TIER_OVERRIDES[t]).toBeDefined();
    }
    expect(TIER_OVERRIDES.list_browser_playbooks.tier).toBe(0);
  });

  it('every humanOnly step is a hand-over', () => {
    for (const p of PLAYBOOKS)
      for (const s of p.steps)
        if (s.humanOnly) expect(nextMoveFor(s)).toBe('hand_over');
  });

  it('team steps that invite, set pages or upgrade are owner holds', () => {
    const team = playbookByKey('team_members')!;
    for (const id of ['invite', 'pages', 'plan_upgrade']) {
      expect(team.steps.find((s) => s.id === id)!.action!.ownerHold).toBe(true);
    }
  });

  it('own Meta app asks on every browser step; guide-only playbooks never click', () => {
    const own = playbookByKey('meta_own_app')!;
    for (const s of own.steps.filter((x) => x.kind === 'browser'))
      expect(s.approveEach).toBe(true);
    for (const p of PLAYBOOKS.filter((x) => x.guideOnly)) {
      expect(p.surface).toBe('desktop');
      expect(p.steps.some((s) => s.approveEach)).toBe(false);
      expect(desktopGoal(p)).toMatch(/never click or type/);
    }
  });

  it('phone-first playbooks need no browser step', () => {
    for (const key of [
      'evolution_qr',
      'gemini_key',
      'team_members',
      'meta_embedded',
      'ig_fb_page',
      'youtube',
    ]) {
      const p = playbookByKey(key)!;
      expect(p.surface).toBe('phone');
      expect(p.steps.some((s) => s.kind === 'browser')).toBe(false);
    }
  });

  it('desktop goals fit request_browser_task (≤500 chars) and name the playbook', () => {
    for (const p of PLAYBOOKS.filter((x) => x.surface === 'desktop')) {
      const g = desktopGoal(p);
      expect(g.length).toBeLessThanOrEqual(500);
      expect(g).toContain(`[setup:${p.key}]`);
    }
  });

  it('the Gemini key step sends the typed key to update_ai_model_settings', () => {
    const step = playbookByKey('gemini_key')!.steps.find(
      (s) => s.id === 'paste_key',
    )!;
    const ctx = { collected: {}, input: { apiKey: 'AIzaTEST123' } };
    const [call] = step.action!.calls(ctx);
    expect(call.tool).toBe('update_ai_model_settings');
    expect(call.args(ctx)).toEqual({ providerKeys: { gemini: 'AIzaTEST123' } });
    expect(call.label(ctx)).not.toContain('AIza');
  });

  it('the WhatsApp QR step asks for a pairing code when a number is typed', () => {
    const step = playbookByKey('evolution_qr')!.steps.find(
      (s) => s.id === 'scan_qr',
    )!;
    expect(step.show!.args({ collected: {}, input: {} })).toBeNull();
    expect(
      step.show!.args({
        collected: { instanceId: 'i1' },
        input: { number: '+91 98765 43210' },
      }),
    ).toEqual({
      instanceId: 'i1',
      number: '919876543210',
    });
  });
});

describe('playbook engine', () => {
  const p = playbookByKey('evolution_qr')!;

  it('resumes after the last check that passed', () => {
    expect(
      computeProgress(p, { add_number: false, scan_qr: false }, {}, false),
    ).toMatchObject({
      currentStepId: 'add_number',
      done: false,
    });
    expect(
      computeProgress(p, { add_number: true, scan_qr: false }, {}, false)
        .currentStepId,
    ).toBe('scan_qr');
    // A later pass counts the earlier steps done (another device finished them).
    const r = computeProgress(p, { add_number: null, scan_qr: true }, {}, true);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done']);
    expect(r.done).toBe(true);
  });

  it('is not done while the final check fails, even with every step marked', () => {
    const g = playbookByKey('gemini_key')!;
    const r = computeProgress(
      g,
      { paste_key: false },
      { open_ai_studio: 'done' },
      false,
    );
    expect(r.currentStepId).toBe('paste_key');
    expect(r.done).toBe(false);
  });

  it('optional steps can be skipped; required ones cannot be marked skipped', () => {
    const team = playbookByKey('team_members')!;
    const r = computeProgress(
      team,
      {},
      { plan_upgrade: 'skipped', pay: 'skipped', invite: 'skipped' },
      false,
    );
    expect(r.steps.find((s) => s.id === 'plan_upgrade')!.status).toBe(
      'skipped',
    );
    expect(r.currentStepId).toBe('invite');
  });

  it('never takes a secret from an AI caller', () => {
    const step = playbookByKey('claude_key')!.steps.find(
      (s) => s.id === 'save_key',
    )!;
    expect(stepInput(step, { apiKey: 'sk-ant-xyz' }, false)).toEqual({
      input: {},
      refusedSecrets: ['apiKey'],
    });
    expect(stepInput(step, { apiKey: 'sk-ant-xyz' }, true)).toEqual({
      input: { apiKey: 'sk-ant-xyz' },
      refusedSecrets: [],
    });
  });

  it('keeps only declared fields', () => {
    const step = playbookByKey('evolution_qr')!.steps[0];
    expect(
      stepInput(step, { name: 'Sales 1', other: 'x' }, false).input,
    ).toEqual({ name: 'Sales 1' });
  });
});
