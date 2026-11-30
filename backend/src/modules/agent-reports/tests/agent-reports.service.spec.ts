import { Test, TestingModule } from '@nestjs/testing';
import { AgentReportsService } from '../agent-reports.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { PhoneCallEventsService } from '../phone-call-events.service.js';

describe('AgentReportsService', () => {
  let service: AgentReportsService;
  let db: any;

  beforeEach(async () => {
    db = {
      db: {
        execute: jest.fn().mockResolvedValue({ rows: [] }),
        selectDistinct: jest.fn().mockImplementation(() => ({
          from: jest.fn().mockImplementation(() => ({
            where: jest.fn().mockResolvedValue([]),
          })),
        })),
        select: jest.fn().mockImplementation(() => ({
          from: jest.fn().mockImplementation(() => ({
            innerJoin: jest.fn().mockImplementation(() => ({
              where: jest.fn().mockResolvedValue([]),
            })),
            leftJoin: jest.fn().mockImplementation(() => ({
              where: jest.fn().mockResolvedValue([]),
            })),
            where: jest.fn().mockImplementation(() => ({
              groupBy: jest.fn().mockResolvedValue([]),
            })),
            groupBy: jest.fn().mockResolvedValue([]),
          })),
        })),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentReportsService,
        { provide: DatabaseService, useValue: db },
        {
          provide: PhoneCallEventsService,
          useValue: {
            summarizeCounts: jest.fn().mockResolvedValue({
              nonCrmCallsCount: 0,
              incomingCallsCount: 0,
              outgoingCallsCount: 0,
              byAgent: new Map(),
            }),
            upsert: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AgentReportsService>(AgentReportsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('extractPersonalNote', () => {
    it('should extract note from task metadata', () => {
      const task = {
        id: 'task-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        completedAt: new Date(),
        metadata: { note: 'Direct task metadata note' },
      };
      const note = (service as any).extractPersonalNote(task, [], []);
      expect(note).toBe('Direct task metadata note');
    });

    it('should extract note from matching lead notes', () => {
      const taskTime = new Date('2026-07-07T10:00:00.000Z');
      const task = {
        id: 'task-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        completedAt: taskTime,
        metadata: {},
      };
      const leadNote = {
        leadId: 'lead-1',
        createdById: 'agent-1',
        content: 'Note matching leadId and time',
        createdAt: new Date('2026-07-07T10:00:05.000Z'), // 5 seconds later
      };
      (task as any).assignedToId = 'agent-1';

      const note = (service as any).extractPersonalNote(task, [leadNote], []);
      expect(note).toBe('Note matching leadId and time');
    });

    it('should extract note from system message and strip prefix', () => {
      const taskTime = new Date('2026-07-07T10:00:00.000Z');
      const task = {
        id: 'task-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        completedAt: taskTime,
        metadata: {},
      };
      const msg = {
        conversationId: 'conv-1',
        content: '[AGENT PERSONAL REPLY]: Note from system message',
        createdAt: new Date('2026-07-07T09:59:55.000Z'), // 5 seconds earlier
        addedByAgentId: 'agent-1',
      };
      (task as any).assignedToId = 'agent-1';

      const note = (service as any).extractPersonalNote(task, [], [msg]);
      expect(note).toBe('Note from system message');
    });

    it('should return null if no matching note or metadata exists', () => {
      const task = {
        id: 'task-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        completedAt: new Date(),
        metadata: {},
      };
      const note = (service as any).extractPersonalNote(task, [], []);
      expect(note).toBeNull();
    });
  });

  describe('getSummary', () => {
    const makeWhereOnlySelect = (result: any[]) => ({
      from: jest.fn().mockReturnValue({
        innerJoin: jest.fn().mockReturnValue({
          leftJoin: jest.fn().mockReturnValue({
            where: jest.fn().mockResolvedValue(result),
          }),
          where: jest.fn().mockResolvedValue(result),
        }),
        leftJoin: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue(result),
        }),
        where: jest.fn().mockResolvedValue(result),
      }),
    });

    const makeWhereThenGroupBySelect = (result: any[]) => ({
      from: jest.fn().mockReturnValue({
        innerJoin: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            groupBy: jest.fn().mockResolvedValue(result),
          }),
        }),
        where: jest.fn().mockReturnValue({
          groupBy: jest.fn().mockResolvedValue(result),
        }),
      }),
    });

    it('should preserve metrics for agent not in active members', async () => {
      const unknownAgentId = 'ghost-agent';
      const now = new Date('2026-07-07T10:00:00.000Z');
      const from = new Date('2026-07-01T00:00:00.000Z');
      const to = new Date('2026-07-08T00:00:00.000Z');

      db.db.select = jest
        .fn()
        // active members
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // tasksCompletedInRange
        .mockImplementationOnce(() =>
          makeWhereOnlySelect([
            {
              id: 'task-1',
              assignedToId: unknownAgentId,
              leadId: 'lead-1',
              conversationId: 'conv-1',
              completedReason: 'personal_ack',
              completedAt: now,
              createdAt: new Date('2026-07-07T09:00:00.000Z'),
              dueAt: null,
              metadata: {},
            },
          ]),
        )
        // notes for personal ack
        .mockImplementationOnce(() =>
          makeWhereOnlySelect([
            {
              leadId: 'lead-1',
              createdById: unknownAgentId,
              content: 'Replied from personal WhatsApp',
              createdAt: new Date('2026-07-07T10:00:02.000Z'),
            },
          ]),
        )
        // personal ack conv messages
        .mockImplementationOnce(() => ({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockResolvedValue([]),
            }),
          }),
        }))
        // msgCounts (outbound)
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // inboundMsgCounts
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // reminderRows
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // actCounts
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // actLeadRows
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // msgLeadRows
        .mockImplementationOnce(() => ({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              leftJoin: jest.fn().mockReturnValue({
                where: jest.fn().mockResolvedValue([]),
              }),
            }),
          }),
        }))
        // tasksCreatedInRange
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // openTasks
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // lastActTimes
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // lastMsgTimes
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // unknown users lookup
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // taskRows (applyAdvancedMetrics)
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // assignHistory
        .mockImplementationOnce(() => ({
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              orderBy: jest.fn().mockResolvedValue([]),
            }),
          }),
        }))
        // touchMessages
        .mockImplementationOnce(() => ({
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockResolvedValue([]),
            }),
          }),
        }))
        // activityPeakRows
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // ackTasks
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // replyTasks
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // accountability: stageRows
        .mockImplementationOnce(() => makeWhereOnlySelect([]))
        // accountability: recordingCounts
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]))
        // accountability: internalNoteCounts
        .mockImplementationOnce(() => makeWhereThenGroupBySelect([]));

      const result = await service.getSummary('org-1', from, to);
      const unknown = result.agents.find((a: any) => a.agentId === unknownAgentId);

      expect(unknown).toBeDefined();
      expect(unknown.agentName).toBe('Unknown Agent');
      expect(unknown.personalReplyLoggedCount).toBe(1);
      expect(unknown.personalReplyNoteCount).toBe(1);
      expect(unknown.personalReplyNoNoteCount).toBe(0);
      expect(result.totals.personalReplyLoggedCount).toBe(1);
      expect(result.totals.personalReplyNoteCount).toBe(1);
      expect(unknown.customerTouchesCount).toBe(1);
      expect(unknown.leadsInteractedCount).toBe(1);
      expect(unknown.tasksHumanCompletedCount).toBe(1);
      expect(unknown.tasksQueueClosedCount).toBe(1);
      expect(unknown.tasksAutoClosedCount).toBe(0);
    });
  });

  describe('resolveMessageActorId', () => {
    it('should attribute system sentBy to System bucket', () => {
      const id = (service as any).resolveMessageActorId(
        'user',
        'system_agent',
        'agent-1',
      );
      expect(id).toBe('__system__');
    });

    it('should skip user messages without a real agent sentBy', () => {
      const id = (service as any).resolveMessageActorId('user', null, 'agent-1');
      expect(id).toBeNull();
    });

    it('should credit human outbound to sentBy agent', () => {
      const agentId = '1d1c002f-9679-4929-8e8f-34dad410f52f';
      const id = (service as any).resolveMessageActorId('user', agentId, 'other');
      expect(id).toBe(agentId);
    });
  });
});
