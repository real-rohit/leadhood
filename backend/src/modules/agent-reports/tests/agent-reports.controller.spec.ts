import { Test, TestingModule } from '@nestjs/testing';
import { AgentReportsController } from '../agent-reports.controller.js';
import { AgentReportsService } from '../agent-reports.service.js';
import { AgentReportsDetailsService } from '../agent-reports-details.service.js';
import { PhoneCallEventsService } from '../phone-call-events.service.js';
import { CallReportAlertsService } from '../call-report-alerts.service.js';
import { CallReconciliationService } from '../call-reconciliation.service.js';
import { LeadAssignmentReportService } from '../lead-assignment-report.service.js';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { Reflector } from '@nestjs/core';

describe('AgentReportsController', () => {
  let controller: AgentReportsController;
  let service: any;
  let module: TestingModule;

  beforeEach(async () => {
    service = {
      getSummary: jest.fn(),
      getAgentLogs: jest.fn(),
      SYSTEM_AGENT_ID: '__system__',
    };

    module = await Test.createTestingModule({
      controllers: [AgentReportsController],
      providers: [
        { provide: AgentReportsService, useValue: service },
        { provide: AgentReportsDetailsService, useValue: { getActivityDetails: jest.fn() } },
        {
          provide: PhoneCallEventsService,
          useValue: {
            upsert: jest.fn(),
            enqueue: jest.fn(),
            summarizeCounts: jest.fn(),
            linkCallLogsToCrm: jest.fn().mockResolvedValue(undefined),
            linkCallLogsForDashboard: jest.fn().mockResolvedValue(undefined),
            flagImpossibleTimestampClusters: jest.fn().mockResolvedValue(undefined),
            flagImpossibleTimestampClustersForDashboard: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: DatabaseService, useValue: {} },
        {
          provide: CallReportAlertsService,
          useValue: { notifyNewReport: jest.fn() },
        },
        {
          provide: CallReconciliationService,
          useValue: { computeDrift: jest.fn(), runForDay: jest.fn() },
        },
        {
          provide: LeadAssignmentReportService,
          useValue: { getLeadAssignments: jest.fn() },
        },
        Reflector,
      ],
    }).compile();

    controller = module.get<AgentReportsController>(AgentReportsController);
  });

  it('scopes pending lead call logs to the authenticated agent', async () => {
    service.getCallsList = jest.fn().mockResolvedValue({ items: [], pagination: { total: 0 } });
    await controller.getCallsList({ organizationId: 'org', user: { id: 'agent-1', role: 'agent' }, membership: { role: 'agent' } } as any, {
      from: '2026-10-09T00:00:00Z', to: '2026-10-10T00:00:00Z',
      leadId: '56050691-6c61-481a-aed1-9d1112757e0a',
      conversationId: '5c6ed2b1-8551-4a48-963f-2b68ebe156e3',
    });
    expect(service.getCallsList).toHaveBeenCalledWith('org', expect.any(Date), expect.any(Date), expect.objectContaining({
      agentId: 'agent-1', leadId: '56050691-6c61-481a-aed1-9d1112757e0a',
      conversationId: '5c6ed2b1-8551-4a48-963f-2b68ebe156e3', hasRecording: undefined,
    }));
  });

  it('chat-scoped call polling skips the org-wide link and cluster passes', async () => {
    service.getCallsList = jest.fn().mockResolvedValue({ items: [], pagination: { total: 0 } });
    const events = module.get(PhoneCallEventsService) as any;
    const req = { organizationId: 'org', user: { id: 'owner-1', role: 'owner' }, membership: { role: 'owner' } } as any;
    await controller.getCallsList(req, {
      from: '2026-10-09T00:00:00Z', to: '2026-10-10T00:00:00Z',
      conversationId: '5c6ed2b1-8551-4a48-963f-2b68ebe156e3',
    });
    expect(events.linkCallLogsForDashboard).not.toHaveBeenCalled();
    expect(events.flagImpossibleTimestampClustersForDashboard).not.toHaveBeenCalled();
    await controller.getCallsList(req, { from: '2026-10-09T00:00:00Z', to: '2026-10-10T00:00:00Z' });
    expect(events.linkCallLogsForDashboard).toHaveBeenCalledTimes(1);
  });

  it('lead filtering does not permit reading another agent journal', async () => {
    await expect(controller.getCallsList({ organizationId: 'org', user: { id: 'agent-1', role: 'agent' }, membership: { role: 'agent' } } as any, {
      from: '2026-10-09T00:00:00Z', to: '2026-10-10T00:00:00Z',
      leadId: '56050691-6c61-481a-aed1-9d1112757e0a', agentId: 'agent-2',
    })).rejects.toThrow(ForbiddenException);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('validateDateRange', () => {
    it('should throw BadRequestException for invalid from date', () => {
      expect(() => {
        (controller as any).validateDateRange('invalid-date', '2026-07-07');
      }).toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid to date', () => {
      expect(() => {
        (controller as any).validateDateRange('2026-07-07', 'invalid-date');
      }).toThrow(BadRequestException);
    });

    it('should throw BadRequestException if from date is after to date', () => {
      expect(() => {
        (controller as any).validateDateRange('2026-07-08', '2026-07-07');
      }).toThrow(BadRequestException);
    });

    it('should throw BadRequestException if range is greater than 90 days', () => {
      expect(() => {
        (controller as any).validateDateRange('2026-01-01', '2026-05-01');
      }).toThrow(BadRequestException);
    });

    it('should pass and return parsed dates for valid range <= 90 days', () => {
      const { fromDate, toDate } = (controller as any).validateDateRange(
        '2026-07-01',
        '2026-07-07',
      );
      expect(fromDate).toBeInstanceOf(Date);
      expect(toDate).toBeInstanceOf(Date);
      expect(fromDate.toISOString()).toContain('2026-07-01');
      expect(toDate.toISOString()).toContain('2026-07-07');
    });
  });

  describe('getAgentLogs', () => {
    it('should throw BadRequestException for invalid agent id', async () => {
      const req = {
        organizationId: 'org-1',
        membership: { role: 'manager' },
        user: { id: 'user-1', role: 'manager' },
      } as any;
      await expect(
        controller.getAgentLogs(req, 'not-a-valid-id', {
          from: '2026-07-01',
          to: '2026-07-07',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow system agent id', async () => {
      service.getAgentLogs.mockResolvedValue({ items: [] });
      const req = {
        organizationId: 'org-1',
        membership: { role: 'manager' },
        user: { id: 'user-1', role: 'manager' },
      } as any;
      await controller.getAgentLogs(req, '__system__', {
        from: '2026-07-01',
        to: '2026-07-07',
      });
      expect(service.getAgentLogs).toHaveBeenCalled();
    });

    it('should allow an agent to view their own logs', async () => {
      service.getAgentLogs.mockResolvedValue({ items: [] });
      const agentId = '11111111-1111-4111-8111-111111111111';
      const req = {
        organizationId: 'org-1',
        membership: { role: 'agent' },
        user: { id: agentId, role: 'agent' },
      } as any;
      await controller.getAgentLogs(req, agentId, {
        from: '2026-07-01',
        to: '2026-07-07',
      });
      expect(service.getAgentLogs).toHaveBeenCalled();
    });

    it('should forbid an agent from viewing another agent logs', async () => {
      const req = {
        organizationId: 'org-1',
        membership: { role: 'agent' },
        user: { id: '11111111-1111-4111-8111-111111111111', role: 'agent' },
      } as any;
      await expect(
        controller.getAgentLogs(req, '22222222-2222-4222-8222-222222222222', {
          from: '2026-07-01',
          to: '2026-07-07',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getSummary', () => {
    it('should force agentId to self when agent omits it', async () => {
      service.getSummary.mockResolvedValue({});
      const agentId = '11111111-1111-4111-8111-111111111111';
      const req = {
        organizationId: 'org-1',
        membership: { role: 'agent' },
        user: { id: agentId, role: 'agent' },
      } as any;
      await controller.getSummary(req, {
        from: '2026-07-01',
        to: '2026-07-07',
      });
      expect(service.getSummary).toHaveBeenCalledWith(
        'org-1',
        expect.any(Date),
        expect.any(Date),
        agentId,
        undefined,
      );
    });
  });

  describe('getCallsSummary', () => {
    it('should force agentId to self when agent omits it', async () => {
      service.getCallsSummary = jest.fn().mockResolvedValue({ totals: {} });
      const agentId = '11111111-1111-4111-8111-111111111111';
      const req = {
        organizationId: 'org-1',
        membership: { role: 'agent' },
        user: { id: agentId, role: 'agent' },
      } as any;
      await controller.getCallsSummary(req, {
        from: '2026-07-01',
        to: '2026-07-07',
      });
      expect(service.getCallsSummary).toHaveBeenCalledWith(
        'org-1',
        expect.any(Date),
        expect.any(Date),
        agentId,
        undefined,
        null,
      );
    });

    it('should forbid an agent from requesting another agentId', async () => {
      service.getCallsSummary = jest.fn();
      const req = {
        organizationId: 'org-1',
        membership: { role: 'agent' },
        user: { id: '11111111-1111-4111-8111-111111111111', role: 'agent' },
      } as any;
      await expect(
        controller.getCallsSummary(req, {
          from: '2026-07-01',
          to: '2026-07-07',
          agentId: '22222222-2222-4222-8222-222222222222',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(service.getCallsSummary).not.toHaveBeenCalled();
    });
  });
});
