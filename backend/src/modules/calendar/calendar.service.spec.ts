import { Test, TestingModule } from '@nestjs/testing';
import { CalendarService } from './calendar.service.js';
import { DatabaseService } from '../../core/database/database.service.js';

describe('CalendarService', () => {
  let service: CalendarService;
  let db: any;

  function chainFor(rows: any[]) {
    const chain: any = {};
    chain.from = jest.fn().mockReturnValue(chain);
    chain.innerJoin = jest.fn().mockReturnValue(chain);
    chain.leftJoin = jest.fn().mockReturnValue(chain);
    chain.where = jest.fn().mockResolvedValue(rows);
    return chain;
  }

  beforeEach(async () => {
    db = {
      db: {
        select: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [CalendarService, { provide: DatabaseService, useValue: db }],
    }).compile();

    service = module.get<CalendarService>(CalendarService);
  });

  it('merges follow-ups and tasks into one sorted list', async () => {
    const followupRows = [
      {
        id: 'fu-1',
        title: 'Customer-requested follow-up',
        dueAt: new Date('2026-09-25T10:00:00Z'),
        status: 'scheduled',
        leadId: 'lead-1',
        leadName: 'Lead One',
      },
    ];
    const taskRows = [
      {
        id: 'task-1',
        title: 'Cold: Lead Two — 5 follow-ups, no reply',
        dueAt: new Date('2026-09-24T10:00:00Z'),
        status: 'todo',
        leadId: 'lead-2',
        leadName: 'Lead Two',
      },
    ];

    db.db.select
      .mockReturnValueOnce(chainFor(followupRows))
      .mockReturnValueOnce(chainFor(taskRows));

    const events = await service.getEvents(
      'org-1',
      new Date('2026-09-23T00:00:00Z'),
      new Date('2026-09-30T00:00:00Z'),
    );

    expect(events).toHaveLength(2);
    // Sorted by dueAt ascending — task-1 (09-24) before fu-1 (09-25)
    expect(events[0]).toEqual(
      expect.objectContaining({ id: 'task-1', type: 'task', leadName: 'Lead Two' }),
    );
    expect(events[1]).toEqual(
      expect.objectContaining({ id: 'fu-1', type: 'followup', leadName: 'Lead One' }),
    );
  });

  it('returns an empty list when nothing is scheduled in range', async () => {
    db.db.select.mockReturnValueOnce(chainFor([])).mockReturnValueOnce(chainFor([]));

    const events = await service.getEvents(
      'org-1',
      new Date('2026-09-23T00:00:00Z'),
      new Date('2026-09-30T00:00:00Z'),
    );

    expect(events).toEqual([]);
  });
});
