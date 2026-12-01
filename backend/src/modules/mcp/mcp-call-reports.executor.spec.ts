import { ForbiddenException } from '@nestjs/common';
import { McpCallReportsExecutor } from './mcp-call-reports.executor.js';
import type { McpActor } from './mcp-tool.util.js';

jest.mock('../../core/auth/rbac/scope.util.js', () => ({
  isAgent: (role: string) => role === 'agent',
  resolveTeamDataScope: jest.fn(() =>
    Promise.resolve({
      unrestricted: true,
      assignedUserIds: [],
    }),
  ),
  canAccessAssignedUser: () => true,
}));

const actor = (role: string): McpActor =>
  ({ organizationId: 'org-1', userId: 'user-1', role }) as unknown as McpActor;

describe('McpCallReportsExecutor', () => {
  const phoneCallEvents = {
    listReports: jest.fn(() => Promise.resolve([])),
    resolveReport: jest.fn(() =>
      Promise.resolve({ id: 'r1', status: 'resolved' }),
    ),
  };
  const reconciliation = {
    computeDrift: jest.fn(() => Promise.resolve([{ userId: 'a' }])),
  };
  const leadAssignmentReport = {
    getLeadAssignments: jest.fn(() => Promise.resolve({ rows: [] })),
  };
  const exec = new McpCallReportsExecutor(
    { db: {} } as never,
    phoneCallEvents as never,
    reconciliation as never,
    leadAssignmentReport as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('limits an agent to their own call sync reports', async () => {
    await exec.dispatch(actor('agent'), 'list_call_sync_reports', {
      agentId: 'someone-else',
    });
    expect(phoneCallEvents.listReports).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', userId: 'user-1' }),
    );
  });

  it('refuses resolve and reconciliation for an agent', async () => {
    await expect(
      exec.dispatch(actor('agent'), 'resolve_call_sync_report', {
        reportId: 'r1',
        status: 'resolved',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      exec.dispatch(actor('agent'), 'get_call_reconciliation', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(phoneCallEvents.resolveReport).not.toHaveBeenCalled();
  });

  it('resolves a report for a manager', async () => {
    const row = await exec.dispatch(
      actor('manager'),
      'resolve_call_sync_report',
      {
        reportId: 'r1',
        status: 'dismissed',
        resolutionNote: 'duplicate',
      },
    );
    expect(row).toEqual({ id: 'r1', status: 'resolved' });
    expect(phoneCallEvents.resolveReport).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'r1',
        status: 'dismissed',
        resolvedBy: 'user-1',
        resolutionNote: 'duplicate',
      }),
    );
  });

  it('reads one day of call drift', async () => {
    const out = await exec.dispatch(actor('owner'), 'get_call_reconciliation', {
      date: '2026-11-09',
    });
    expect(out).toEqual({ date: '2026-11-09', agents: [{ userId: 'a' }] });
  });

  it('pins an agent lead assignment report to themself', async () => {
    await expect(
      exec.dispatch(actor('agent'), 'get_lead_assignment_report', {
        from: '2026-11-01',
        to: '2026-11-07',
        agentId: 'someone-else',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor('agent'), 'get_lead_assignment_report', {
      from: '2026-11-01',
      to: '2026-11-07',
    });
    expect(leadAssignmentReport.getLeadAssignments).toHaveBeenCalledWith(
      'org-1',
      expect.any(Date),
      expect.any(Date),
      { assignedUserId: 'user-1', allowedUserIds: undefined },
    );
  });
});
