import { Test, TestingModule } from '@nestjs/testing';
import { ColdLeadScannerService } from '../cold-lead-scanner.service.js';
import { AutoLostScannerService } from '../auto-lost-scanner.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { FollowupsService } from '../followups.service.js';
import { FollowupLifecycleService } from '../followup-lifecycle.service.js';
import { ConfigService } from '@nestjs/config';
import { FollowupMessageGeneratorService } from '../followup-message-generator.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';

describe('Scanners', () => {
  let coldLeadScanner: ColdLeadScannerService;
  let autoLostScanner: AutoLostScannerService;
  let db: any;
  let followupsService: any;
  let lifecycleService: any;
  let configService: any;
  let messageGenerator: any;
  let escalationTasks: any;

  beforeEach(async () => {
    const chain: any = {};
    chain.from = jest.fn().mockImplementation(() => chain);
    chain.where = jest.fn().mockImplementation(() => chain);
    chain.leftJoin = jest.fn().mockImplementation(() => chain);
    chain.limit = jest.fn().mockResolvedValue([
      {
        id: 'org-1',
        name: 'Test Org',
        settings: { timezone: 'Asia/Kolkata' },
        aiMode: 'active',
      },
    ]);
    chain.then = (onFulfilled: any) => {
      return Promise.resolve([
        {
          id: 'org-1',
          name: 'Test Org',
          settings: { timezone: 'Asia/Kolkata' },
          aiMode: 'active',
        },
      ]).then(onFulfilled);
    };

    db = {
      db: {
        select: jest.fn().mockReturnValue(chain),
        execute: jest.fn().mockResolvedValue([]),
      },
    };

    followupsService = {
      createAiInitiatedFollowup: jest.fn(),
      requeueOverdueScheduledFollowups: jest.fn().mockResolvedValue({
        scanned: 0,
        requeued: 0,
        cancelled: 0,
      }),
    };

    lifecycleService = {
      markLeadLostNoResponse: jest.fn(),
      markLeadFutureNoResponse: jest.fn(),
      resolveMessagingPolicy: jest.fn().mockResolvedValue({
        decision: 'AUTO_FOLLOWUP_PLAYBOOK',
      }),
    };

    messageGenerator = {
      generatePlannedMessage: jest
        .fn()
        .mockResolvedValue(
          'Hi there, just checking in on your marble enquiry! 😊',
        ),
    };

    configService = {
      get: jest.fn().mockImplementation((key: string) => {
        if (key === 'FOLLOWUP_SAFETY_NET_ENABLED') return 'true';
        if (key === 'FOLLOWUP_SAFETY_NET_DAILY_CAP') return 50;
        if (key === 'FOLLOWUP_AUTO_LOST_ENABLED') return 'true';
        return undefined;
      }),
    };

    escalationTasks = {
      onAutoFollowupExhausted: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ColdLeadScannerService,
        AutoLostScannerService,
        { provide: DatabaseService, useValue: db },
        { provide: FollowupsService, useValue: followupsService },
        { provide: FollowupLifecycleService, useValue: lifecycleService },
        {
          provide: FollowupMessageGeneratorService,
          useValue: messageGenerator,
        },
        { provide: ConfigService, useValue: configService },
        { provide: EscalationTaskService, useValue: escalationTasks },
      ],
    }).compile();

    coldLeadScanner = module.get<ColdLeadScannerService>(
      ColdLeadScannerService,
    );
    autoLostScanner = module.get<AutoLostScannerService>(
      AutoLostScannerService,
    );
  });

  it('should be defined', () => {
    expect(coldLeadScanner).toBeDefined();
    expect(autoLostScanner).toBeDefined();
  });

  describe('ColdLeadScannerService', () => {
    it('should requeue overdue scheduled FUs instead of cancel-healing on scanColdLeads', async () => {
      followupsService.requeueOverdueScheduledFollowups.mockResolvedValue({
        scanned: 3,
        requeued: 2,
        cancelled: 1,
      });
      db.db.execute.mockResolvedValue([]);

      await coldLeadScanner.scanColdLeads({ forceRun: true });

      expect(
        followupsService.requeueOverdueScheduledFollowups,
      ).toHaveBeenCalledWith({
        overdueMinutes: 60,
        perRunCap: 200,
      });
      // Must NOT run the old cancel-heal SQL
      const executeSql = String(db.db.execute.mock.calls[0]?.[0] ?? '');
      expect(executeSql).not.toContain('Auto-healed');
    });

    it('should query database for cold leads when scanColdLeads runs', async () => {
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-1',
          conversationId: 'conv-1',
          leadName: 'Lead One',
          customerMsgCount: 1,
          followupCount: 0,
        },
      ]);

      const result = await coldLeadScanner.scanColdLeadsForOrg(
        'org-1',
        'Test Org',
        { dryRun: false },
      );

      expect(db.db.execute).toHaveBeenCalled();
      expect(followupsService.createAiInitiatedFollowup).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 'org-1',
          leadId: 'lead-1',
          conversationId: 'conv-1',
          subject: 'Safety net: status check',
          plannedMessage:
            'Hi there, just checking in on your marble enquiry! 😊',
        }),
      );
      expect(messageGenerator.generatePlannedMessage).toHaveBeenCalledWith(
        'org-1',
        'lead-1',
        'conv-1',
      );
      expect(result.scheduledCount).toBe(1);
    });

    it('schedules a template follow-up when the official window is closed and templates are on', async () => {
      lifecycleService.resolveMessagingPolicy.mockResolvedValue({
        decision: 'TEMPLATE',
      });
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-1',
          conversationId: 'conv-1',
          leadName: 'Lead One',
          customerMsgCount: 1,
          followupCount: 1,
          templateTriedSinceReply: false,
        },
        {
          // A template was already tried and skipped since the customer wrote: do not repeat daily.
          leadId: 'lead-2',
          conversationId: 'conv-2',
          leadName: 'Lead Two',
          customerMsgCount: 1,
          followupCount: 1,
          templateTriedSinceReply: true,
        },
      ]);

      const result = await coldLeadScanner.scanColdLeadsForOrg(
        'org-1',
        'Test Org',
        { dryRun: false },
      );

      expect(followupsService.createAiInitiatedFollowup).toHaveBeenCalledTimes(
        1,
      );
      expect(followupsService.createAiInitiatedFollowup).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: 'lead-1',
          subject: 'Safety net: template follow-up',
          plannedMessage: null,
        }),
      );
      // The worker sends the approved template — no AI draft is generated.
      expect(messageGenerator.generatePlannedMessage).not.toHaveBeenCalled();
      expect(result.scheduledCount).toBe(1);
    });

    it('only marks the lead window_blocked when the window is closed and the org waits for the customer', async () => {
      lifecycleService.resolveMessagingPolicy.mockResolvedValue({
        decision: 'SNOOZE_UNTIL_WINDOW',
      });
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-1',
          conversationId: 'conv-1',
          leadName: 'Lead One',
          customerMsgCount: 1,
          followupCount: 1,
          templateTriedSinceReply: false,
        },
      ]);
      db.db.update = jest.fn().mockReturnValue({
        set: jest
          .fn()
          .mockReturnValue({ where: jest.fn().mockResolvedValue([]) }),
      });

      const result = await coldLeadScanner.scanColdLeadsForOrg(
        'org-1',
        'Test Org',
        { dryRun: false },
      );

      expect(followupsService.createAiInitiatedFollowup).not.toHaveBeenCalled();
      expect(db.db.update).toHaveBeenCalled();
      expect(result.scheduledCount).toBe(0);
    });

    it('should respect dryRun flag', async () => {
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-1',
          conversationId: 'conv-1',
          leadName: 'Lead One',
          customerMsgCount: 1,
          followupCount: 0,
        },
      ]);

      const result = await coldLeadScanner.scanColdLeadsForOrg(
        'org-1',
        'Test Org',
        { dryRun: true },
      );

      expect(db.db.execute).toHaveBeenCalled();
      expect(followupsService.createAiInitiatedFollowup).not.toHaveBeenCalled();
      expect(result.scheduledCount).toBe(0);
      expect(result.matchedCount).toBe(1);
    });
  });

  describe('AutoLostScannerService', () => {
    it('should query and park at-risk leads to Future', async () => {
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-2',
          conversationId: 'conv-2',
          leadName: 'Lead Two',
          assignedUserId: 'user-9',
          customerMsgCount: 2,
          followupCount: 5,
        },
      ]);

      const result = await autoLostScanner.scanAutoLostForOrg(
        'org-1',
        'Test Org',
        { dryRun: false },
      );

      expect(db.db.execute).toHaveBeenCalled();
      expect(lifecycleService.markLeadFutureNoResponse).toHaveBeenCalledWith(
        'lead-2',
        'org-1',
        'conv-2',
      );
      expect(result.closedCount).toBe(1);
    });

    it('should also open a human task so the lead is not silently ghosted', async () => {
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-2',
          conversationId: 'conv-2',
          leadName: 'Lead Two',
          assignedUserId: 'user-9',
          customerMsgCount: 2,
          followupCount: 5,
        },
      ]);

      await autoLostScanner.scanAutoLostForOrg('org-1', 'Test Org', {
        dryRun: false,
      });

      expect(escalationTasks.onAutoFollowupExhausted).toHaveBeenCalledWith({
        organizationId: 'org-1',
        leadId: 'lead-2',
        conversationId: 'conv-2',
        assignedUserId: 'user-9',
        leadName: 'Lead Two',
        followupCount: 5,
      });
    });

    it('should still park the lead and count it even if opening the human task fails', async () => {
      db.db.execute.mockResolvedValue([
        {
          leadId: 'lead-3',
          conversationId: 'conv-3',
          leadName: 'Lead Three',
          assignedUserId: null,
          customerMsgCount: 1,
          followupCount: 6,
        },
      ]);
      escalationTasks.onAutoFollowupExhausted.mockRejectedValueOnce(
        new Error('brief generation failed'),
      );

      const result = await autoLostScanner.scanAutoLostForOrg(
        'org-1',
        'Test Org',
        { dryRun: false },
      );

      expect(lifecycleService.markLeadFutureNoResponse).toHaveBeenCalledWith(
        'lead-3',
        'org-1',
        'conv-3',
      );
      expect(result.closedCount).toBe(1);
    });
  });
});
