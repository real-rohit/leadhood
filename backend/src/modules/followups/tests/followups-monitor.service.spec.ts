import { Test, TestingModule } from '@nestjs/testing';
import { FollowupsMonitorService } from '../followups-monitor.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { FollowupsService } from '../followups.service.js';
import { FollowupMessageGeneratorService } from '../followup-message-generator.service.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

describe('FollowupsMonitorService', () => {
  let service: FollowupsMonitorService;
  let db: any;
  let followupsService: any;

  beforeEach(async () => {
    db = {
      db: {
        execute: jest.fn(),
        select: jest.fn().mockReturnValue({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              orderBy: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue([]),
              }),
              limit: jest.fn().mockResolvedValue([]),
            }),
          }),
        }),
      },
    };

    followupsService = {
      createFollowup: jest.fn().mockResolvedValue({ id: 'followup-123' }),
    };

    const messageGenerator = {
      generatePlannedMessage: jest
        .fn()
        .mockResolvedValue('Hi! Following up on your marble enquiry 😊'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FollowupsMonitorService,
        { provide: DatabaseService, useValue: db },
        { provide: FollowupsService, useValue: followupsService },
        {
          provide: FollowupMessageGeneratorService,
          useValue: messageGenerator,
        },
      ],
    }).compile();

    service = module.get<FollowupsMonitorService>(FollowupsMonitorService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getSummary', () => {
    it('should query and return correct counts', async () => {
      db.db.execute
        .mockResolvedValueOnce([{ scheduledToday: 5, overdue: 2 }])
        .mockResolvedValueOnce([
          {
            coldLeads: 10,
            atRiskAutoLost: 1,
            waitingOnAi: 3,
            chainHealthy: 4,
            // Ended chains: one stopped on purpose (Future stage), two that should still run.
            chainReasons: {
              closed_stage: 1,
              number_followups_off: 1,
              unexplained: 1,
            },
          },
        ])
        .mockResolvedValueOnce([
          {
            eligibleOpen: 20,
            eligibleSilentNoPipeline: 5,
            windowBlocked: 1,
            leadsQualified: 3,
            leadsClosedOrJunk: 2,
            fusPending: 7,
            fusDone7d: 4,
            safetyNetCancelledAutoHeal: 0,
          },
        ]);

      const summary = await service.getSummary('org-id', {
        userId: 'user-id',
        role: 'owner',
      });

      expect(summary).toEqual({
        coldLeads: 10,
        scheduledToday: 5,
        overdue: 2,
        atRiskAutoLost: 1,
        waitingOnAi: 3,
        chainHealthy: 4,
        chainBroke: 2,
        chainStopped: 1,
        chainBrokeReasons: {
          number_followups_off: 1,
          window_blocked: 0,
          unexplained: 1,
        },
        chainStoppedReasons: {
          closed_stage: 1,
          stop_label: 0,
          ladder_finished: 0,
          cold_bucket: 0,
          handed_to_agent: 0,
          not_a_customer: 0,
          bot_only: 0,
          campaign_only: 0,
          channel_off: 0,
          template_limit: 0,
          personal_number: 0,
          blocked: 0,
        },
        coldAfterDays: 30,
        eligibleOpen: 20,
        eligibleSilentNoPipeline: 5,
        windowBlocked: 1,
        leadsQualified: 3,
        leadsClosedOrJunk: 2,
        fusPending: 7,
        fusDone7d: 4,
        safetyNetCancelledAutoHeal: 0,
      });
      expect(db.db.execute).toHaveBeenCalledTimes(3);
    });

    it('should query and filter by agent role if request scope is agent', async () => {
      db.db.execute
        .mockResolvedValueOnce([{ scheduledToday: 1, overdue: 0 }])
        .mockResolvedValueOnce([
          {
            coldLeads: 2,
            atRiskAutoLost: 0,
            waitingOnAi: 0,
            chainHealthy: 1,
          },
        ])
        .mockResolvedValueOnce([{}]);

      const summary = await service.getSummary('org-id', {
        userId: 'agent-id',
        role: 'agent',
      });

      expect(summary).toBeDefined();
      expect(summary.chainBroke).toBe(0);
      expect(db.db.execute).toHaveBeenCalledTimes(3);
      // Verify sql text contained agent-id constraint or used raw leadsFilter
    });
  });

  describe('getColdLeads', () => {
    it('should fetch paginated cold leads list', async () => {
      db.db.execute.mockResolvedValueOnce([
        {
          lead_id: 'lead-1',
          conversation_id: 'conv-1',
          lead_name: 'Rahul',
          customer_phone: '12345',
          channel: 'whatsapp',
          stage_name: 'contacted',
          ai_status: 'active',
          silent_hours: 26,
          followup_count: 1,
          completed_cnt: 1,
          active_process_name: 'Process 1',
          last_message_content: 'Hi',
          last_msg_at: new Date().toISOString(),
          last_sender_type: 'user',
          bucket: 'chain_broke',
          chain_reason: 'window_blocked',
          lead_value: 1000,
          total_count: 1,
        },
      ]);

      const result = await service.getColdLeads('org-id', {
        page: 1,
        limit: 10,
      });

      expect(result.items).toHaveLength(1);
      expect(result.items[0].chainReason).toBe('window_blocked');
      expect(result.items[0].leadName).toBe('Rahul');
      expect(result.items[0].bucket).toBe('chain_broke');
      expect(result.filterMeta.total).toBe(1);
    });
  });

  describe('getColdLeadTimeline', () => {
    it('should throw NotFoundException if lead not found', async () => {
      db.db.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            limit: jest.fn().mockResolvedValueOnce([]),
          }),
        }),
      });

      await expect(
        service.getColdLeadTimeline('org-id', 'non-existent'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if agent tries to access unassigned lead', async () => {
      db.db.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            limit: jest
              .fn()
              .mockResolvedValueOnce([
                { id: 'lead-1', assignedUserId: 'other-agent' },
              ]),
          }),
        }),
      });

      await expect(
        service.getColdLeadTimeline('org-id', 'lead-1', {
          userId: 'agent-1',
          role: 'agent',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return compiled timeline of events', async () => {
      // Mock lead select
      db.db.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            limit: jest.fn().mockResolvedValueOnce([
              {
                id: 'lead-1',
                name: 'Rahul',
                assignedUserId: 'agent-1',
                conversationId: 'conv-1',
              },
            ]),
          }),
        }),
      });

      // Mock followups select
      const mockFollowups = [
        {
          status: 'completed',
          outcome: 'Sent first FU',
          subject: 'First FU',
          completedAt: new Date('2026-07-06T10:00:00Z'),
          createdAt: new Date('2026-07-06T10:00:00Z'),
        },
      ];
      // Mock activities select
      const mockActivities = [
        {
          type: 'stage_change',
          description: 'Stage changed to contacted',
          createdAt: new Date('2026-07-06T09:00:00Z'),
        },
      ];
      // Mock messages select
      const mockMessages = [
        {
          senderType: 'customer',
          content: 'I am interested',
          createdAt: new Date('2026-07-06T11:00:00Z'),
          isInternal: false,
        },
      ];

      db.db.select
        .mockReturnValueOnce({
          // leadFollowups call
          from: jest.fn().mockReturnValueOnce({
            where: jest.fn().mockReturnValueOnce({
              orderBy: jest.fn().mockReturnValueOnce({
                limit: jest.fn().mockResolvedValueOnce(mockFollowups),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          // leadActivities call
          from: jest.fn().mockReturnValueOnce({
            where: jest.fn().mockReturnValueOnce({
              orderBy: jest.fn().mockReturnValueOnce({
                limit: jest.fn().mockResolvedValueOnce(mockActivities),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          // messages call
          from: jest.fn().mockReturnValueOnce({
            where: jest.fn().mockReturnValueOnce({
              orderBy: jest.fn().mockReturnValueOnce({
                limit: jest.fn().mockResolvedValueOnce(mockMessages),
              }),
            }),
          }),
        });

      const timeline = await service.getColdLeadTimeline('org-id', 'lead-1', {
        userId: 'agent-1',
        role: 'agent',
      });

      expect(timeline.leadName).toBeDefined();
      expect(timeline.timeline).toHaveLength(3);
      expect(timeline.timeline[0].type).toBe('customer_message'); // latest is customer message at 11:00
      expect(timeline.timeline[1].type).toBe('followup_sent'); // then follow-up completed at 10:00
    });
  });

  describe('forceFollowup', () => {
    it('should call followupsService.createFollowup with immediate date', async () => {
      db.db.select.mockReturnValueOnce({
        from: jest.fn().mockReturnValueOnce({
          where: jest.fn().mockReturnValueOnce({
            limit: jest.fn().mockResolvedValueOnce([
              {
                id: 'lead-1',
                conversationId: 'conv-1',
                aiMemory: {
                  next_action: 'Send pricing details',
                  planned_message: 'Here is pricing.',
                },
                assignedUserId: 'agent-1',
              },
            ]),
          }),
        }),
      });

      await service.forceFollowup(
        'org-id',
        'lead-1',
        {},
        { userId: 'agent-1', role: 'agent' },
      );

      expect(followupsService.createFollowup).toHaveBeenCalledWith(
        'org-id',
        expect.objectContaining({
          leadId: 'lead-1',
          subject: 'Send pricing details',
          plannedMessage: 'Here is pricing.',
          type: 'human_initiated',
        }),
        expect.any(Object),
      );
    });
  });
});
