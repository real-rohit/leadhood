import { buildAppPreview } from '../../shared/mobile/mobile-app-preview.js';
import { resolveAppConfig } from '../../shared/policies/member-app-config.js';
import { sectionsForPages } from '../../shared/policies/member-pages.js';
import {
  changedKeys,
  configKeysIn,
  configToUpdate,
  memberConfigOf,
  parseMemberConfig,
  withoutTemplateSkips,
  pickConfig,
} from './member-config.util.js';

describe('member config', () => {
  it('reads a member: unset app keys are null, gate from the column', () => {
    expect(
      memberConfigOf({
        allowedNavSections: ['tasks'],
        permissions: ['manage_products', 'nonsense'],
        skipDeviceHealthGate: true,
        settings: { app: { dailyTarget: false }, taskEngineLanguage: 'hindi' },
      }),
    ).toEqual({
      allowedNavSections: ['tasks'],
      grantedPermissions: ['manage_products'],
      healthGate: false,
      captureCalls: null,
      canChangeCallSync: null,
      dailyTarget: false,
      onboardingTour: null,
      landingPage: null,
      drawer: null,
      tabs: null,
      tasksKinds: null,
      tasksScope: null,
      tasksStartTab: null,
      tasksStartSegment: null,
      tasksGroupBy: null,
      tasksFilters: null,
      tasksTools: null,
      inboxCard: null,
      tasksCard: null,
      aiAgent: null,
      aiAgentPanel: null,
      aiAgentCallAssist: null,
      aiAgentGhostReply: null,
      aiAgentSendDirect: null,
      aiAgentNudgesPerDay: null,
      aiAgentCoaching: null,
      aiAgentVoice: null,
      aiAgentMotion: null,
      aiAgentSounds: null,
      aiAgentQuiet: null,
      aiAgentSkipPrepUntil: null,
      aiAgentSchedules: null,
      aiAgentBrief: null,
      workLanguage: 'hindi',
    });
  });

  it('keeps card parts in catalogue order and refuses unknown ones', () => {
    expect(
      parseMemberConfig({ inboxCard: ['tags', 'stage'], tasksCard: { fms: ['assignee', 'priority'] } }),
    ).toEqual({
      inboxCard: ['stage', 'tags'],
      tasksCard: { fms: ['priority', 'assignee'] },
    });
    expect(() => parseMemberConfig({ inboxCard: ['moon'] })).toThrow();
    // Lead parts do not exist on FMS cards.
    expect(() => parseMemberConfig({ tasksCard: { fms: ['phone'] } })).toThrow();
    expect(() => parseMemberConfig({ tasksCard: { moon: [] } })).toThrow();
    expect(() => parseMemberConfig({ tasksCard: { moon: null } })).toThrow();
    // null on a kind = that kind back to every part.
    expect(parseMemberConfig({ tasksCard: { agent: null, fms: ['remarks'] } })).toEqual({
      tasksCard: { agent: null, fms: ['remarks'] },
    });
  });

  it('compares per-kind card lists by content', () => {
    expect(
      changedKeys({ tasksCard: { fms: ['priority'] } }, { tasksCard: { fms: ['priority'] } }),
    ).toEqual([]);
    expect(
      changedKeys({ tasksCard: { fms: ['priority'] } }, { tasksCard: { fms: [] } }),
    ).toEqual(['tasksCard']);
    expect(changedKeys({ tasksCard: {} }, { tasksCard: { fms: null } })).toEqual([]);
  });

  it('refuses unknown keys and bad values', () => {
    expect(() => parseMemberConfig({ role: 'owner' })).toThrow();
    expect(() => parseMemberConfig({ landingPage: 'moon' })).toThrow();
    expect(() => parseMemberConfig({ workLanguage: 'klingon' })).toThrow();
    expect(() => parseMemberConfig({ allowedNavSections: ['nope'] })).toThrow();
    expect(parseMemberConfig({ captureCalls: null, healthGate: false })).toEqual({
      captureCalls: null,
      healthGate: false,
    });
  });

  it('turns a config into the member update and back into its keys', () => {
    const dto = configToUpdate({
      healthGate: false,
      captureCalls: false,
      dailyTarget: null,
      workLanguage: 'hinglish',
    });
    expect(dto).toEqual({
      skipDeviceHealthGate: true,
      app: { captureCalls: false, dailyTarget: null },
      workLanguage: 'hinglish',
    });
    expect(configKeysIn(dto)).toEqual([
      'healthGate',
      'captureCalls',
      'dailyTarget',
      'workLanguage',
    ]);
  });

  it('only differing keys are written (sections compared as sets)', () => {
    const current = memberConfigOf({
      allowedNavSections: ['tasks', 'operations'],
      permissions: [],
      skipDeviceHealthGate: false,
      settings: {},
    });
    expect(
      changedKeys(current, {
        allowedNavSections: ['operations', 'tasks'],
        healthGate: true,
        captureCalls: false,
      }),
    ).toEqual(['captureCalls']);
    expect(pickConfig({ captureCalls: false, dailyTarget: true }, ['dailyTarget'])).toEqual({
      dailyTarget: true,
    });
  });
});

describe('app preview', () => {
  // AI Agent off here: these check page landing (agent on = 'agent' landing, see member-app-config.ai-agent.spec).
  const preview = (role: string, nav: string[] | null, settings: object = { app: { aiAgent: false } }) =>
    buildAppPreview({
      role,
      grantedPermissions: [],
      app: resolveAppConfig({ role, allowedNavSections: nav, settings }),
    });

  it('a sales agent: inbox first, call permissions, gate, daily target', () => {
    const p = preview('agent', ['inbox', 'calls', 'tasks', 'leads']);
    expect(p.landing.id).toBe('inbox');
    expect(p.tabs.map((t) => t.id)).toEqual(['inbox', 'calls', 'tasks']);
    expect(p.permissionsAsked).toContain('Phone & call log');
    expect(p.firstOpen.map((s) => s.id)).toContain('health-gate');
    expect(p.everyDay.map((s) => s.id)).toContain('daily-target');
  });

  it('calls off: no call permissions, no gate, no recording tour step', () => {
    const p = preview('agent', ['inbox', 'tasks'], { app: { captureCalls: false } });
    expect(p.permissionsAsked).toEqual(['Notifications']);
    expect(p.firstOpen.map((s) => s.id)).not.toContain('health-gate');
    expect(p.firstOpen.find((s) => s.id === 'tour')?.detail).not.toContain(
      'Call recordings',
    );
    expect(p.everyDay.find((s) => s.id === 'calls')?.title).toBe('Calls not captured');
  });

  it('own tasks only (FMS) opens on Tasks with no bottom tabs', () => {
    const p = preview('agent', ['operations', 'my-work', 'products']);
    expect(p.landing.id).toBe('tasks');
    expect(p.tabs).toEqual([]);
    expect(p.drawer.map((d) => d.id)).toEqual(['tasks', 'forms', 'products', 'notifications']);
  });

  it('the owner can choose the landing page if the member may open it', () => {
    expect(
      preview('agent', ['inbox', 'tasks'], { app: { landingPage: 'tasks' } }).landing.id,
    ).toBe('tasks');
    expect(
      preview('agent', ['inbox'], { app: { landingPage: 'leads' } }).landing.id,
    ).toBe('inbox');
  });
});

describe('pages: side menu, tabs, landing', () => {
  const resolve = (role: string, nav: string[] | null, app: object = {}) =>
    resolveAppConfig({ role, allowedNavSections: nav, settings: { app: { aiAgent: false, ...app } } });

  it('members set up before pages keep their old menu and tabs', () => {
    const r = resolve('agent', ['inbox', 'calls', 'tasks', 'leads']);
    expect(r.pagesChosen).toBe(false);
    expect(r.tabs).toEqual(['inbox', 'calls', 'tasks']);
    expect(r.drawer).toEqual(
      expect.arrayContaining(['inbox', 'calls', 'call-recordings', 'leads', 'tasks', 'notifications']),
    );
    expect(r.drawer).not.toContain('products');
    expect(r.landingPage).toBe('inbox');
  });

  it('chosen pages are exactly what shows; nothing chosen = empty menu, no bar', () => {
    const r = resolve('agent', null, { drawer: [], tabs: [] });
    expect(r.drawer).toEqual([]);
    expect(r.tabs).toEqual([]);
    expect(r.landingPage).toBe('none');
  });

  it('tabs keep the owner order; one tab or a non-tab page is refused', () => {
    expect(resolve('agent', null, { drawer: [], tabs: ['tasks', 'inbox'] }).tabs).toEqual([
      'tasks',
      'inbox',
    ]);
    expect(() => parseMemberConfig({ tabs: ['inbox'] })).toThrow();
    expect(() => parseMemberConfig({ tabs: ['inbox', 'leads'] })).toThrow();
    expect(() => parseMemberConfig({ drawer: ['moon'] })).toThrow();
  });

  it('landing must be one of their phone pages, else the first tab / menu item', () => {
    expect(
      resolve('agent', null, { drawer: ['products'], tabs: ['tasks', 'inbox'], landingPage: 'products' })
        .landingPage,
    ).toBe('products');
    expect(
      resolve('agent', null, { drawer: ['products'], tabs: ['tasks', 'inbox'], landingPage: 'leads' })
        .landingPage,
    ).toBe('tasks');
    // A web-only page can never be the phone landing page.
    expect(resolve('agent', null, { drawer: ['calendar', 'products'], tabs: [] }).landingPage).toBe(
      'products',
    );
  });

  it('a dashboard given to them (shown in the app) is always in the menu', () => {
    const app = { drawer: ['tasks'], tabs: [], landingPage: 'custom-dashboards' };
    const given = resolveAppConfig({
      role: 'agent',
      allowedNavSections: ['my-work', 'custom-dashboards'],
      settings: { app },
      sharedDashboards: { any: true, inApp: true },
    });
    expect(given.drawer).toEqual(['tasks', 'custom-dashboards']);
    expect(given.landingPage).toBe('custom-dashboards');
    const webOnly = resolveAppConfig({
      role: 'agent',
      allowedNavSections: ['my-work', 'custom-dashboards'],
      settings: { app },
      sharedDashboards: { any: true, inApp: false },
    });
    expect(webOnly.drawer).toEqual(['tasks']);
    expect(webOnly.landingPage).toBe('tasks');
  });

  it('access comes from the pages and the Tasks settings', () => {
    expect(
      sectionsForPages({
        drawer: ['leads', 'call-report', 'calendar'],
        tabs: ['inbox', 'tasks'],
        tasksKinds: ['agent', 'delegation'],
        tasksScope: 'own',
      }).sort(),
    ).toEqual(['calendar', 'calls', 'inbox', 'leads', 'tasks']);
    // FMS worker: own work, FMS kinds → my-work + operations (old apps understand it).
    expect(
      sectionsForPages({
        drawer: ['products'],
        tabs: [],
        tasksKinds: ['fms', 'checklist', 'help_slip'],
        tasksScope: 'own',
      }).sort(),
    ).toEqual(['products']);
    expect(
      sectionsForPages({
        drawer: ['tasks'],
        tabs: [],
        tasksKinds: ['fms', 'help_slip'],
        tasksScope: 'own',
      }).sort(),
    ).toEqual(['my-work', 'operations']);
    // Never empty (an empty list means everything).
    expect(
      sectionsForPages({ drawer: [], tabs: [], tasksKinds: ['agent'], tasksScope: 'team' }),
    ).toEqual(['notifications']);
  });

  it('a template with pages does not also write the old section list', () => {
    expect(
      configToUpdate({ allowedNavSections: ['inbox'], drawer: ['leads'], tabs: [] }),
    ).toEqual({ app: { drawer: ['leads'], tabs: [] } });
  });
});

describe('Tasks page settings', () => {
  const tasksOf = (role: string, nav: string[] | null, app: object = {}) =>
    resolveAppConfig({ role, allowedNavSections: nav, settings: { app } }).tasks;

  it('defaults reproduce the old page', () => {
    expect(tasksOf('agent', ['inbox', 'tasks']).kinds).toContain('agent');
    expect(tasksOf('agent', ['inbox', 'tasks']).scope).toBe('own');
    expect(tasksOf('agent', ['operations', 'my-work']).kinds).not.toContain('agent');
    expect(tasksOf('manager', ['tasks', 'leads']).scope).toBe('team');
    expect(tasksOf('manager', ['my-work']).scope).toBe('own');
    expect(tasksOf('agent', ['inbox', 'tasks']).kindsChosen).toBe(false);
  });

  it('filters follow the kinds and the scope', () => {
    const fms = tasksOf('manager', null, { tasksKinds: ['fms'], tasksScope: 'team' });
    expect(fms.filters).toEqual(
      expect.arrayContaining(['priority', 'assignee', 'workGroup', 'step', 'fmsSearch']),
    );
    expect(fms.filters).not.toContain('stage');
    const caller = tasksOf('agent', null, { tasksKinds: ['agent'] });
    expect(caller.filters).toContain('stage');
    expect(caller.filters).not.toContain('assignee');
    expect(caller.filters).not.toContain('workGroup');
    // The owner's own pick, still limited to what fits.
    expect(
      tasksOf('agent', null, { tasksKinds: ['agent'], tasksFilters: ['stage', 'step'] }).filters,
    ).toEqual(['stage']);
  });

  it('agents are always own scope; a start tab must be on the page', () => {
    expect(tasksOf('agent', null, { tasksScope: 'team' }).scope).toBe('own');
    expect(tasksOf('agent', null, { tasksKinds: ['fms'], tasksStartTab: 'agent' }).startTab).toBe(
      null,
    );
    expect(tasksOf('agent', null, { tasksKinds: ['fms'], tasksStartTab: 'fms' }).startTab).toBe(
      'fms',
    );
  });
});

describe('member templates never carry short-lived AI Agent state', () => {
  it('withoutTemplateSkips drops aiAgentQuiet and aiAgentSkipPrepUntil, keeps schedules', () => {
    const config = parseMemberConfig({
      aiAgent: true,
      aiAgentSendDirect: false,
      aiAgentQuiet: { going_cold: { until: '2026-11-10T00:00:00Z' } },
      aiAgentSkipPrepUntil: '2026-11-03T18:00:00Z',
      aiAgentSchedules: { edition: { on: false } },
    });
    expect(withoutTemplateSkips(config)).toEqual({
      aiAgent: true,
      aiAgentSendDirect: false,
      aiAgentSchedules: { edition: { on: false } },
    });
  });

  it('parseMemberConfig refuses the server-only aiAgentMeta', () => {
    expect(() => parseMemberConfig({ aiAgentMeta: {} })).toThrow(/Unknown config keys/);
  });
});

describe('member config: Morning Brief', () => {
  const { changedKeys, withoutTemplateSkips, parseMemberConfig } = jest.requireActual('./member-config.util');

  it('a template carries the brief setup but never the order a member set themself', () => {
    const config = parseMemberConfig({ aiAgentBrief: { note: 'Focus', memberCanEdit: true, mine: [{ id: 'plan', on: false }], sections: [{ id: 'nope', on: true }, { id: 'pulse', on: false }] } });
    expect(config.aiAgentBrief).toEqual({ note: 'Focus', memberCanEdit: true, mine: [{ id: 'plan', on: false }], sections: [{ id: 'pulse', on: false }] });
    expect(withoutTemplateSkips(config).aiAgentBrief).toEqual({ note: 'Focus', memberCanEdit: true, sections: [{ id: 'pulse', on: false }] });
    expect(() => parseMemberConfig({ aiAgentBrief: 'on' })).toThrow('Invalid value for aiAgentBrief');
  });

  it('compares the setup whole (order matters) and ignores the member\'s own order', () => {
    const a = { aiAgentBrief: { sections: [{ id: 'plan', on: true }, { id: 'recap', on: true }], mine: [{ id: 'recap' as const, on: false }] } };
    expect(changedKeys(a, { aiAgentBrief: { sections: [{ id: 'plan', on: true }, { id: 'recap', on: true }] } })).toEqual([]);
    expect(changedKeys(a, { aiAgentBrief: { sections: [{ id: 'recap', on: true }, { id: 'plan', on: true }] } })).toEqual(['aiAgentBrief']);
    expect(changedKeys(a, { aiAgentBrief: null })).toEqual(['aiAgentBrief']);
  });
});
