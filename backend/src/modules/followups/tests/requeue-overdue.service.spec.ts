import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { FollowupsService } from '../followups.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { FollowupCampaignsService } from '../followup-campaigns.service.js';

describe('FollowupsService.requeueOverdueScheduledFollowups (3N P0.1)', () => {
  let service: FollowupsService;
  let db: any;
  let followupsQueue: any;
  let updateSets: any[];

  beforeEach(async () => {
    updateSets = [];

    const queryBuilder: any = {
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([]),
      set: jest.fn().mockImplementation((values) => {
        updateSets.push(values);
        return queryBuilder;
      }),
      returning: jest.fn().mockReturnThis(),
      then: jest.fn().mockImplementation((resolve) => resolve([])),
    };

    db = {
      db: {
        execute: jest.fn(),
        update: jest.fn().mockReturnValue(queryBuilder),
        select: jest.fn().mockReturnValue(queryBuilder),
      },
    };

    followupsQueue = {
      getJob: jest.fn().mockResolvedValue(null),
      add: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FollowupsService,
        { provide: DatabaseService, useValue: db },
        { provide: getQueueToken('followups'), useValue: followupsQueue },
        {
          provide: InboxService,
          useValue: { syncStaleReminderToDueAt: jest.fn() },
        },
        {
          provide: EscalationTaskService,
          useValue: { ensureScheduledFollowupTask: jest.fn() },
        },
        {
          provide: FollowupCampaignsService,
          useValue: { trimAndRefillInstanceQuota: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(FollowupsService);
    jest.spyOn(service, 'refreshNfdCache').mockResolvedValue(undefined);
  });

  it('requeues eligible overdue FUs and keeps status scheduled', async () => {
    db.db.execute.mockResolvedValue([
      {
        followupId: 'fu-1',
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        dueAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        leadDeletedAt: null,
        blockedAt: null,
        conversationDeletedAt: null,
        stageName: 'qualified',
      },
    ]);

    const result = await service.requeueOverdueScheduledFollowups({
      perRunCap: 10,
    });

    expect(result).toEqual({ scanned: 1, requeued: 1, cancelled: 0 });
    expect(followupsQueue.add).toHaveBeenCalledWith(
      'process-delayed-followup',
      expect.objectContaining({
        followupId: 'fu-1',
        leadId: 'lead-1',
        organizationId: 'org-1',
      }),
      expect.objectContaining({ jobId: 'followup-fu-1' }),
    );
    expect(updateSets.some((s) => s.status === 'cancelled')).toBe(false);
    expect(updateSets.some((s) => s.dueAt instanceof Date)).toBe(true);
    expect(service.refreshNfdCache).toHaveBeenCalledWith('lead-1');
  });

  it('cancels only ineligible leads (won/lost/blocked/deleted)', async () => {
    db.db.execute.mockResolvedValue([
      {
        followupId: 'fu-2',
        organizationId: 'org-1',
        leadId: 'lead-2',
        conversationId: 'conv-2',
        dueAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        leadDeletedAt: null,
        blockedAt: null,
        conversationDeletedAt: null,
        stageName: 'won',
      },
    ]);

    const result = await service.requeueOverdueScheduledFollowups();

    expect(result).toEqual({ scanned: 1, requeued: 0, cancelled: 1 });
    expect(followupsQueue.add).not.toHaveBeenCalled();
    expect(updateSets.some((s) => s.status === 'cancelled')).toBe(true);
    expect(service.refreshNfdCache).toHaveBeenCalledWith('lead-2');
  });
});
