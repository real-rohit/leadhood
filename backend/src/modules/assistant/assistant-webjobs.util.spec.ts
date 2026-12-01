import { webJobsSummary, type WebJobRun } from './assistant-webjobs.util';

const run = (over: Partial<WebJobRun>): WebJobRun => ({
  scheduleId: 's1',
  scheduleName: 'CPWD daily',
  kind: 'list',
  status: 'done',
  added: 0,
  detailMerged: 0,
  datasetKey: 'cpwd',
  datasetLabel: 'CPWD contractors',
  siteLabel: 'CPWD',
  repair: null,
  error: null,
  createdAt: '2026-11-10T01:00:00Z',
  ...over,
});

describe('webJobsSummary (Morning Brief web jobs)', () => {
  it('new rows per schedule, nothing new, missed, waiting', () => {
    const s = webJobsSummary(
      [
        run({ added: 12, createdAt: '2026-11-10T02:00:00Z' }),
        run({ added: 3, createdAt: '2026-11-09T20:00:00Z' }),
        run({ scheduleId: 's2', scheduleName: 'Builders', status: 'done' }),
        run({ scheduleId: 's3', scheduleName: 'MES', status: 'missed' }),
        run({ scheduleId: 's4', scheduleName: 'Railways', status: 'waiting_device' }),
      ],
      [],
      'english',
    );
    expect(s.lines).toEqual(['CPWD daily: 15 new rows in CPWD contractors', 'Builders: ran, nothing new', 'MES: missed, the browser was not online', 'Railways: waiting for the browser']);
    expect(s).toMatchObject({ ran: 3, missed: 1, added: 15, broken: 0 });
  });

  it('a broken reader is said first, once per site, and never cut by the cap', () => {
    const runs = [
      ...Array.from({ length: 5 }, (_, i) => run({ scheduleId: `ok${i}`, scheduleName: `Job ${i}`, added: 1 })),
      run({ scheduleId: 'b1', status: 'broken', siteLabel: 'CPWD' }),
      run({ scheduleId: 'b2', status: 'broken', siteLabel: 'CPWD' }),
      run({ scheduleId: 'b3', status: 'broken', siteLabel: 'MES', repair: { tried: true, fixed: true } }),
    ];
    const s = webJobsSummary(runs, [], 'english', 3);
    expect(s.lines[0]).toBe('CPWD reader needs fixing');
    expect(s.lines[1]).toMatch(/^MES reader needs fixing: a repair is ready/);
    expect(s.lines).toHaveLength(3);
    expect(s.broken).toBe(3);
  });

  it('import offers: only data sets with phones, biggest first, Approve text', () => {
    const s = webJobsSummary(
      [],
      [
        { datasetKey: 'a', datasetLabel: 'A list', count: 4, mapping: { phone: 'mobile' } },
        { datasetKey: 'b', datasetLabel: 'B list', count: 0, mapping: { phone: 'mobile' } },
        { datasetKey: 'c', datasetLabel: 'C list', count: 40, mapping: { phone: 'phone' } },
      ],
      'english',
    );
    expect(s.offers.map((o) => o.datasetKey)).toEqual(['c', 'a']);
    expect(s.offers[0].summary).toBe('Add 40 rows with a phone from C list to leads');
    expect(s.lines).toEqual([]);
  });

  it('a failed run says why; hinglish comes from the i18n entries', () => {
    expect(webJobsSummary([run({ status: 'failed', error: 'the page did not load (503)' })], [], 'english').lines).toEqual(['CPWD daily failed: the page did not load (503)']);
    expect(webJobsSummary([run({ added: 2 })], [], 'hinglish').lines[0]).toBe('CPWD daily: CPWD contractors mein 2 nayi rows');
  });
});
