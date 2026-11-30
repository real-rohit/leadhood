import {
  mergeTasksCard,
  parseAppSettings,
  parseTasksCardPatch,
  resolveAppConfig,
} from '../member-app-config.js';

const fmsNav = ['operations', 'my-work', 'tasks'];

describe('resolveAppConfig — nothing set keeps the old rules', () => {
  it('agent: calls captured, cannot switch, gate and daily target on', () => {
    expect(resolveAppConfig({ role: 'agent' })).toMatchObject({
      captureCalls: true,
      canChangeCallSync: false,
      healthGate: true,
      dailyTarget: true,
      onboardingTour: true,
      // AI Agent is on by default, so the phone opens on it.
      landingPage: 'agent',
      workLanguage: null,
      pagesChosen: false,
    });
  });

  it('no Inbox or Calls (FMS, products…): no calls, no gate, no daily target', () => {
    for (const nav of [fmsNav, ['operations', 'tasks', 'categories', 'products']]) {
      const c = resolveAppConfig({ role: 'agent', allowedNavSections: nav });
      expect([c.captureCalls, c.healthGate, c.dailyTarget]).toEqual([false, false, false]);
    }
  });

  it('Inbox or Calls (or every section): calls and daily target on', () => {
    for (const nav of [['inbox', 'my-work'], ['calls', 'tasks'], null]) {
      const c = resolveAppConfig({ role: 'agent', allowedNavSections: nav });
      expect([c.captureCalls, c.dailyTarget]).toEqual([true, true]);
    }
  });

  it('owner off, manager on, both may switch; no daily target', () => {
    const owner = resolveAppConfig({ role: 'owner' });
    const manager = resolveAppConfig({ role: 'manager' });
    expect([owner.captureCalls, owner.canChangeCallSync]).toEqual([false, true]);
    expect([manager.captureCalls, manager.canChangeCallSync]).toEqual([true, true]);
    expect(owner.dailyTarget || manager.dailyTarget).toBe(false);
    expect(owner.healthGate || manager.healthGate).toBe(false);
  });

  it('skipped gate stays skipped', () => {
    expect(
      resolveAppConfig({ role: 'agent', skipDeviceHealthGate: true }).healthGate,
    ).toBe(false);
  });

  it('own language choice comes through', () => {
    expect(
      resolveAppConfig({ role: 'agent', settings: { taskEngineLanguage: 'hindi' } })
        .workLanguage,
    ).toBe('hindi');
  });
});

describe('resolveAppConfig — the owner switches', () => {
  it('captureCalls off: no capture, no switch, no gate', () => {
    const c = resolveAppConfig({
      role: 'agent',
      settings: { app: { captureCalls: false } },
    });
    expect(c).toMatchObject({
      captureCalls: false,
      canChangeCallSync: false,
      healthGate: false,
    });
  });

  it('captureCalls off beats the member own choice', () => {
    expect(
      resolveAppConfig({
        role: 'manager',
        settings: { callSyncEnabled: true, app: { captureCalls: false } },
      }).captureCalls,
    ).toBe(false);
  });

  it('agent allowed to switch: own choice wins, default from the owner', () => {
    const app = { captureCalls: true, canChangeCallSync: true };
    expect(resolveAppConfig({ role: 'agent', settings: { app } }).captureCalls).toBe(true);
    expect(
      resolveAppConfig({ role: 'agent', settings: { app, callSyncEnabled: false } })
        .captureCalls,
    ).toBe(false);
  });

  it('an FMS member can still be made to capture calls', () => {
    const c = resolveAppConfig({
      role: 'agent',
      allowedNavSections: fmsNav,
      settings: { app: { captureCalls: true } },
    });
    expect(c.captureCalls).toBe(true);
    expect(c.healthGate).toBe(true);
  });

  it('daily target, tour and landing page follow the owner', () => {
    const c = resolveAppConfig({
      role: 'agent',
      settings: {
        app: { dailyTarget: false, onboardingTour: false, landingPage: 'tasks' },
      },
    });
    expect([c.dailyTarget, c.onboardingTour, c.landingPage]).toEqual([
      false,
      false,
      'tasks',
    ]);
  });
});

describe('parseAppSettings', () => {
  it('drops unknown keys and wrong types', () => {
    expect(
      parseAppSettings({
        captureCalls: 'no',
        dailyTarget: false,
        landingPage: 'moon',
        extra: 1,
      }),
    ).toEqual({ dailyTarget: false });
  });
});

describe('tasksCard changes', () => {
  it('changes only the kinds sent; null puts a kind back to every part', () => {
    const change = parseTasksCardPatch({ fms: ['remarks'], agent: null });
    expect(change).toEqual({ fms: ['remarks'], agent: null });
    expect(
      mergeTasksCard({ agent: ['phone'], delegation: ['priority'] }, change!),
    ).toEqual({ delegation: ['priority'], fms: ['remarks'] });
    expect(mergeTasksCard({ agent: ['phone'] }, { agent: null })).toBeUndefined();
  });

  it('refuses parts a kind does not have and unknown kinds', () => {
    expect(parseTasksCardPatch({ fms: ['phone'] })).toBeNull();
    expect(parseTasksCardPatch({ moon: null })).toBeNull();
    expect(parseTasksCardPatch([])).toBeNull();
  });
});
