import {
  APP_SETTING_KEYS,
  MANAGER_APP_KEYS,
  SELF_APP_KEYS,
  SERVER_ONLY_APP_KEYS,
  TEMPLATE_SKIP_APP_KEYS,
  liveQuiet,
  parseAppSettings,
  resolveAppConfig,
  selfQuietProblem,
} from '../member-app-config.js';

describe('member app config — AI Agent keys (spec §3.11, addendum B2/C)', () => {
  it('defaults: agent on, panel follows aiAgent, send-direct off, call assist + ghost on, motion full', () => {
    const unset = resolveAppConfig({ role: 'agent', settings: {} });
    expect(unset).toMatchObject({
      aiAgent: true,
      aiAgentPanel: true,
      landingPage: 'agent',
      aiAgentCallAssist: true,
      aiAgentGhostReply: true,
      aiAgentSendDirect: false,
      aiAgentNudgesPerDay: null,
      aiAgentCoaching: false,
      aiAgentVoice: true,
      aiAgentMotion: 'full',
      aiAgentSounds: true,
      aiAgentQuiet: {},
      aiAgentSkipPrepUntil: null,
      aiAgentSchedules: {},
    });
    const off = resolveAppConfig({ role: 'agent', settings: { app: { aiAgent: false } } });
    expect([off.aiAgent, off.aiAgentPanel, off.landingPage]).toEqual([false, false, 'inbox']);
    const chosen = resolveAppConfig({ role: 'agent', settings: { app: { landingPage: 'tasks' } } });
    expect([chosen.aiAgent, chosen.landingPage]).toEqual([true, 'tasks']);
    const panelOff = resolveAppConfig({ role: 'agent', settings: { app: { aiAgent: true, aiAgentPanel: false } } });
    expect(panelOff.aiAgentPanel).toBe(false);
  });

  it('parseAppSettings validates every key and drops bad values', () => {
    const app = parseAppSettings({
      aiAgentSendDirect: true,
      aiAgentNudgesPerDay: 6,
      aiAgentMotion: 'less',
      aiAgentQuiet: { going_cold: { until: '2026-11-10T00:00:00Z' } },
      aiAgentSkipPrepUntil: 'not a date',
      aiAgentSchedules: { edition: { on: false }, 'nudge.going_cold': { on: false, until: '2026-11-10T00:00:00Z' } },
    });
    expect(app.aiAgentSendDirect).toBe(true);
    expect(app.aiAgentNudgesPerDay).toBeUndefined();
    expect(app.aiAgentMotion).toBe('less');
    expect(app.aiAgentQuiet).toEqual({ going_cold: { until: '2026-11-10T00:00:00.000Z' } });
    expect(app.aiAgentSkipPrepUntil).toBeUndefined();
    expect(app.aiAgentSchedules).toEqual({ edition: { on: false }, 'nudge.going_cold': { on: false, until: '2026-11-10T00:00:00.000Z' } });
    expect(parseAppSettings({ aiAgentSchedules: { bogus: { on: true } } }).aiAgentSchedules).toBeUndefined();
    expect(parseAppSettings({ aiAgentNudgesPerDay: 0 }).aiAgentNudgesPerDay).toBe(0);
  });

  it('aiAgentMeta is server-only: kept by parseAppSettings, never a request key', () => {
    const app = parseAppSettings({ aiAgentMeta: { aiAgentSendDirect: { byUserId: 'u1', at: '2026-11-03T00:00:00Z' }, junk: 1 } });
    expect(app.aiAgentMeta).toEqual({ aiAgentSendDirect: { byUserId: 'u1', at: '2026-11-03T00:00:00Z' } });
    expect((APP_SETTING_KEYS as readonly string[]).includes('aiAgentMeta')).toBe(false);
    expect(SERVER_ONLY_APP_KEYS).toEqual(['aiAgentMeta']);
  });

  it('key groups: self, manager and template-skip lists are request keys', () => {
    for (const k of [...SELF_APP_KEYS, ...MANAGER_APP_KEYS, ...TEMPLATE_SKIP_APP_KEYS]) {
      expect((APP_SETTING_KEYS as readonly string[]).includes(k)).toBe(true);
    }
    expect(SELF_APP_KEYS).not.toContain('aiAgentSchedules');
    expect(SELF_APP_KEYS).not.toContain('aiAgentSendDirect');
  });

  it('self quiet: at most 7 days ahead', () => {
    const now = Date.parse('2026-11-03T00:00:00Z');
    expect(selfQuietProblem({ going_cold: { until: '2026-11-09T23:00:00Z' } }, now)).toBeNull();
    expect(selfQuietProblem({ going_cold: { until: '2026-11-20T00:00:00Z' } }, now)).toMatch(/7 days/);
    expect(selfQuietProblem({ going_cold: 'x' }, now)).toMatch(/Invalid/);
    expect(selfQuietProblem(null, now)).toBeNull();
  });

  it('liveQuiet drops expired entries', () => {
    const now = Date.parse('2026-11-03T00:00:00Z');
    expect(liveQuiet({ a_kind: { until: '2026-11-01T00:00:00Z' }, b_kind: { until: '2026-11-05T00:00:00Z' } }, now)).toEqual({
      b_kind: { until: '2026-11-05T00:00:00Z' },
    });
  });
});
