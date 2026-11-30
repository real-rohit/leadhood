import { TaskLoadService } from './task-load.service.js';

/**
 * Audit R8 fix (prod 2026-11-11: "81 of 40", header 0 done / 2 pending). The cap check, overflow and
 * the card all count one task set in one window: today in the org time zone (from local midnight, or
 * from capSince when the cap was switched on later today) up to now.
 */
const ORG = '00000000-0000-0000-0000-00000000000a';
const IST = { timezone: 'Asia/Kolkata' };
const NOW = new Date('2026-11-11T06:30:00.000Z'); // 12:00 IST
const MIDNIGHT_IST = new Date('2026-11-10T18:30:00.000Z');

function makeService(
  orgSettings: Record<string, unknown>,
  executeRows: unknown[][] = [],
) {
  const execute = jest.fn(async () => executeRows.shift() ?? []);
  const svc = new TaskLoadService({ db: { execute } } as any);
  jest.spyOn(svc as any, 'orgSettings').mockResolvedValue(orgSettings);
  const saveCursor = jest
    .spyOn(svc as any, 'saveCursor')
    .mockResolvedValue(undefined);
  return { svc, execute, saveCursor };
}

const pool = (userId: string, o: Record<string, unknown> = {}) => ({
  userId,
  name: userId,
  role: 'agent',
  blocked: false,
  inPool: true,
  calledToday: true,
  inRoutingRule: false,
  activeRecently: true,
  ...o,
});

describe('TaskLoadService (audit R8)', () => {
  describe('decide: cap check and overflow', () => {
    it('counts the base agent from local midnight in the org time zone up to now', async () => {
      const { svc } = makeService({ ...IST, taskLoad: { dailyCap: 40 } });
      const loadCounts = jest
        .spyOn(svc as any, 'loadCounts')
        .mockResolvedValue(new Map([['a', { assigned: 3, open: 3, done: 0 }]]));
      const d = await svc.decide(ORG, 'a', { now: NOW });
      expect(d).toEqual({ userId: 'a' });
      const [, since, ids, until] = loadCounts.mock.calls[0] as [
        string,
        Date,
        string[],
        Date,
      ];
      expect(since.toISOString()).toBe(MIDNIGHT_IST.toISOString());
      expect(ids).toEqual(['a']);
      expect(until).toBe(NOW);
    });

    it('counts only tasks after capSince when the cap went on later today', async () => {
      const capSince = '2026-11-10T20:22:00.000Z'; // 01:52 IST
      const { svc } = makeService({
        ...IST,
        taskLoad: { dailyCap: 40, capSince },
      });
      const loadCounts = jest
        .spyOn(svc as any, 'loadCounts')
        .mockResolvedValue(new Map());
      await svc.decide(ORG, 'a', { now: NOW });
      expect((loadCounts.mock.calls[0][1] as Date).toISOString()).toBe(
        capSince,
      );
    });

    it('a full agent overflows to the free pool agent with the fewest open tasks; the cursor moves', async () => {
      const { svc, saveCursor } = makeService({
        ...IST,
        taskLoad: { dailyCap: 40 },
      });
      jest.spyOn(svc as any, 'loadCounts').mockResolvedValue(
        new Map([
          ['a', { assigned: 40, open: 30, done: 10 }],
          ['b', { assigned: 12, open: 9, done: 3 }],
          ['c', { assigned: 5, open: 2, done: 3 }],
        ]),
      );
      jest
        .spyOn(svc as any, 'loadPoolMembers')
        .mockResolvedValue([
          pool('a'),
          pool('b'),
          pool('c'),
          pool('owner', { role: 'owner' }),
        ]);
      const d = await svc.decide(ORG, 'a', { now: NOW });
      expect(d).toEqual({ userId: 'c', overflowFrom: 'a' });
      expect(saveCursor).toHaveBeenCalledWith(ORG, 'c');
    });

    it('everyone in the pool full: the task stays with the full agent (a lead never waits)', async () => {
      const { svc, saveCursor } = makeService({
        ...IST,
        taskLoad: { dailyCap: 40 },
      });
      jest.spyOn(svc as any, 'loadCounts').mockResolvedValue(
        new Map([
          ['a', { assigned: 41, open: 41, done: 0 }],
          ['b', { assigned: 40, open: 20, done: 20 }],
        ]),
      );
      jest
        .spyOn(svc as any, 'loadPoolMembers')
        .mockResolvedValue([pool('a'), pool('b')]);
      expect(await svc.decide(ORG, 'a', { now: NOW })).toEqual({ userId: 'a' });
      expect(saveCursor).not.toHaveBeenCalled();
    });

    it('no cap set: never reads counts', async () => {
      const { svc } = makeService({ ...IST });
      const loadCounts = jest.spyOn(svc as any, 'loadCounts');
      expect(await svc.decide(ORG, 'a', { now: NOW })).toEqual({ userId: 'a' });
      expect(loadCounts).not.toHaveBeenCalled();
    });
  });

  describe('getTodayLoad: one task set, one window', () => {
    it('totals add up from the same per-agent counts and every query uses [windowStart, now)', async () => {
      const { svc, execute } = makeService(
        { ...IST, taskLoad: { dailyCap: 40 } },
        [
          [{ type: 'task_overflow', from: 'a', to: 'b', n: 2 }], // moves
          [{ n: 2 }], // unassigned open
        ],
      );
      const loadCounts = jest.spyOn(svc as any, 'loadCounts').mockResolvedValue(
        new Map([
          ['a', { assigned: 41, open: 30, done: 11 }],
          ['b', { assigned: 10, open: 4, done: 6 }],
        ]),
      );
      jest
        .spyOn(svc as any, 'loadPoolMembers')
        .mockResolvedValue([pool('a'), pool('b')]);
      const load = await svc.getTodayLoad(ORG, NOW);

      expect(load.windowStart.toISOString()).toBe(MIDNIGHT_IST.toISOString());
      expect(load.timeZone).toBe('Asia/Kolkata');
      expect((loadCounts.mock.calls[0][1] as Date).toISOString()).toBe(
        MIDNIGHT_IST.toISOString(),
      );
      expect(loadCounts.mock.calls[0][3]).toBe(NOW);
      expect(load.totals).toEqual({
        overflow: 2,
        fallback: 0,
        atCap: 1,
        unassignedOpen: 2,
        given: 41 + 10 + 2,
        done: 11 + 6,
        open: 30 + 4 + 2,
      });
      const a = load.members.find((m) => m.userId === 'a')!;
      expect(a).toMatchObject({
        assignedToday: 41,
        openToday: 30,
        doneToday: 11,
        capFull: true,
        overflowOut: 2,
      });
      // The moves and unassigned queries are bounded by the same window.
      for (const call of execute.mock.calls as unknown as Array<
        [{ queryChunks: unknown[] }]
      >) {
        const params = JSON.stringify(call[0]);
        expect(params).toContain(MIDNIGHT_IST.toISOString());
        expect(params).toContain(NOW.toISOString());
      }
    });
  });
});
