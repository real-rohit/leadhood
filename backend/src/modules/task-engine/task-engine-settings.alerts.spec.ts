import {
  DEFAULT_TASK_ENGINE_SETTINGS,
  TaskEngineSettingsService,
  checkOverridePatch,
} from './task-engine-settings.service.js';

type Row = { id: string; name: string; settings: Record<string, unknown> };

/** A service whose ladder reads these groups / chains, with org alerts as given. */
function service(
  orgAlerts: Partial<typeof DEFAULT_TASK_ENGINE_SETTINGS.alerts>,
  groups: (Row & { parentId: string | null })[],
  chains: (Row & { groupIds: string[]; primaryGroupId: string | null })[],
) {
  let call = 0;
  const db = {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(call++ === 0 ? groups : chains),
      }),
    }),
  };
  const svc = new TaskEngineSettingsService({ db } as any);
  svc.get = async () => ({
    ...DEFAULT_TASK_ENGINE_SETTINGS,
    alerts: { ...DEFAULT_TASK_ENGINE_SETTINGS.alerts, ...orgAlerts },
  });
  return svc;
}

const OFF = { newTask: false, late: false, helpSlip: false };

describe('Alerts per level (org → group → chain), each switch on its own', () => {
  it('org only: no override → org values', async () => {
    const l = await service(
      OFF,
      [],
      [
        {
          id: 'c1',
          name: 'A',
          settings: {},
          groupIds: [],
          primaryGroupId: null,
        },
      ],
    ).ladder('o');
    expect(l.resolve({ templateId: 'c1' }).settings.alerts.newTask).toBe(false);
  });

  it('chain only: org OFF, chain newTask ON → on just for that chain, others keep org', async () => {
    const l = await service(
      OFF,
      [],
      [
        {
          id: 'c1',
          name: 'A',
          settings: { alerts: { newTask: true } },
          groupIds: [],
          primaryGroupId: null,
        },
        {
          id: 'c2',
          name: 'B',
          settings: {},
          groupIds: [],
          primaryGroupId: null,
        },
      ],
    ).ladder('o');
    const a = l.resolve({ templateId: 'c1' });
    expect(a.settings.alerts).toMatchObject({
      newTask: true,
      late: false,
      morningDigestAt: '08:00',
    });
    expect(a.sources['alerts.newTask']).toMatchObject({
      level: 'chain',
      name: 'A',
    });
    expect(a.sources['alerts.late']).toBeUndefined();
    expect(l.resolve({ templateId: 'c2' }).settings.alerts.newTask).toBe(false);
  });

  it('group only: group late ON reaches its chains', async () => {
    const l = await service(
      OFF,
      [
        {
          id: 'g1',
          name: 'G',
          parentId: null,
          settings: { alerts: { late: true } },
        },
      ],
      [
        {
          id: 'c1',
          name: 'A',
          settings: {},
          groupIds: ['g1'],
          primaryGroupId: 'g1',
        },
      ],
    ).ladder('o');
    expect(l.resolve({ templateId: 'c1' }).settings.alerts.late).toBe(true);
  });

  it('chain over group: group ON, chain OFF → off; other switch still from group', async () => {
    const l = await service(
      OFF,
      [
        {
          id: 'g1',
          name: 'G',
          parentId: null,
          settings: { alerts: { late: true, newTask: true } },
        },
      ],
      [
        {
          id: 'c1',
          name: 'A',
          settings: { alerts: { late: false } },
          groupIds: ['g1'],
          primaryGroupId: 'g1',
        },
      ],
    ).ladder('o');
    const r = l.resolve({ templateId: 'c1' });
    expect(r.settings.alerts).toMatchObject({ late: false, newTask: true });
    expect(r.sources['alerts.newTask']).toMatchObject({ level: 'group' });
  });

  it('chain OFF under org ON', async () => {
    const l = await service(
      { newTask: true },
      [],
      [
        {
          id: 'c1',
          name: 'A',
          settings: { alerts: { newTask: false } },
          groupIds: [],
          primaryGroupId: null,
        },
      ],
    ).ladder('o');
    expect(l.resolve({ templateId: 'c1' }).settings.alerts.newTask).toBe(false);
  });
});

describe('checkOverridePatch', () => {
  it('refuses an unknown key by name', () => {
    expect(() => checkOverridePatch({ score: {} })).toThrow(/"score"/);
  });
  it('refuses org-only alert keys', () => {
    expect(() =>
      checkOverridePatch({ alerts: { maxPerUserPerDay: 5 } }),
    ).toThrow(/org level/);
    expect(() =>
      checkOverridePatch({ alerts: { morningDigestAt: '09:00' } }),
    ).toThrow(/org level/);
  });
  it('accepts the switches', () => {
    expect(() =>
      checkOverridePatch({
        alerts: { late: false, exemptFromDailyLimit: true },
      }),
    ).not.toThrow();
  });
});
