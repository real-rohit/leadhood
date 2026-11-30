import { Test, TestingModule } from '@nestjs/testing';
import { ActionRegistryService } from '../../ai/services/lead-runtime/action-registry.service.js';
import { LeadsService } from '../leads.service.js';
import { LeadStagesService } from '../lead-stages.service.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  LeadsActionRegistrar,
  resolveFutureFollowupDueAt,
} from '../leads-action.registrar.js';

describe('LeadsActionRegistrar', () => {
  let registrar: LeadsActionRegistrar;
  let actionRegistryMock: any;
  let leadsServiceMock: any;
  let followupsServiceMock: any;
  let dbMock: any;

  beforeEach(async () => {
    actionRegistryMock = {
      registerAction: jest.fn(),
    };
    leadsServiceMock = {
      update: jest.fn(),
    };
    followupsServiceMock = {
      createFollowup: jest.fn(),
    };
    dbMock = {
      db: {
        select: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn(),
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadsActionRegistrar,
        { provide: ActionRegistryService, useValue: actionRegistryMock },
        { provide: LeadsService, useValue: leadsServiceMock },
        { provide: LeadStagesService, useValue: {} },
        { provide: FollowupsService, useValue: followupsServiceMock },
        { provide: DatabaseService, useValue: dbMock },
      ],
    }).compile();

    registrar = module.get<LeadsActionRegistrar>(LeadsActionRegistrar);
  });

  function getCaptureExecutor() {
    registrar.onModuleInit();
    const captureOutcomeCall = actionRegistryMock.registerAction.mock.calls.find(
      (call: any) => call[0].actionType === 'CAPTURE_OUTCOME',
    );
    expect(captureOutcomeCall).toBeDefined();
    return captureOutcomeCall[0].executor;
  }

  it('CAPTURE_OUTCOME future outcome sets nurturing and schedules FU if none pending', async () => {
    const executor = getCaptureExecutor();

    dbMock.db.limit
      .mockResolvedValueOnce([
        { runtimeContext: { salesMode: 'closing' }, extractedData: {} },
      ])
      .mockResolvedValueOnce([{ id: 'stage-1' }])
      .mockResolvedValueOnce([{ nfdDueAt: null }])
      .mockResolvedValueOnce([]);

    await executor(
      { outcome: 'future' },
      { organizationId: 'org-1', leadId: 'lead-1' },
    );

    expect(leadsServiceMock.update).toHaveBeenCalledWith('org-1', null, 'lead-1', {
      stageId: 'stage-1',
    });
    expect(dbMock.db.set).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ salesMode: 'nurturing' }),
      }),
    );
    expect(followupsServiceMock.createFollowup).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ leadId: 'lead-1' }),
    );
  });

  it('resolveFutureFollowupDueAt parses "2 months"', () => {
    const due = resolveFutureFollowupDueAt('2 months later');
    const approx = new Date();
    approx.setMonth(approx.getMonth() + 2);
    expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(48 * 3600 * 1000);
  });

  it('CAPTURE_OUTCOME uses extractedData if payload outcome is missing', async () => {
    const executor = getCaptureExecutor();

    dbMock.db.limit
      .mockResolvedValueOnce([
        {
          runtimeContext: { salesMode: 'closing' },
          extractedData: { closing_outcome: 'won' },
        },
      ])
      .mockResolvedValueOnce([{ id: 'stage-won' }]);

    await executor(
      {},
      { organizationId: 'org-1', leadId: 'lead-1' },
    );

    expect(leadsServiceMock.update).toHaveBeenCalledWith('org-1', null, 'lead-1', {
      stageId: 'stage-won',
    });
    expect(dbMock.db.set).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ salesMode: 'human_owned' }),
      }),
    );
  });

  it('CAPTURE_OUTCOME won sets human_owned and does not pause AI', async () => {
    const executor = getCaptureExecutor();

    dbMock.db.limit
      .mockResolvedValueOnce([
        { runtimeContext: { salesMode: 'closing' }, extractedData: {} },
      ])
      .mockResolvedValueOnce([{ id: 'stage-won' }]);

    await executor(
      { outcome: 'won' },
      { organizationId: 'org-1', leadId: 'lead-1' },
    );

    expect(leadsServiceMock.update).toHaveBeenCalledWith('org-1', null, 'lead-1', {
      stageId: 'stage-won',
    });
    expect(dbMock.db.set).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeContext: expect.objectContaining({ salesMode: 'human_owned' }),
      }),
    );
  });

  it('CAPTURE_OUTCOME lost picks the later lost stage', async () => {
    const executor = getCaptureExecutor();

    dbMock.db.limit
      .mockResolvedValueOnce([
        { runtimeContext: { salesMode: 'closing' }, extractedData: {} },
      ])
      .mockResolvedValueOnce([{ id: 'stage-lost' }]);

    await executor({ outcome: 'lost' }, { organizationId: 'org-1', leadId: 'lead-1' });

    expect(dbMock.db.orderBy).toHaveBeenCalled();
    expect(leadsServiceMock.update).toHaveBeenCalledWith('org-1', null, 'lead-1', {
      stageId: 'stage-lost',
    });
  });

  it('CAPTURE_OUTCOME future outcome does not schedule FU if pending', async () => {
    const executor = getCaptureExecutor();

    dbMock.db.limit
      .mockResolvedValueOnce([
        { runtimeContext: { salesMode: 'closing' }, extractedData: {} },
      ])
      .mockResolvedValueOnce([]) // no future stage
      .mockResolvedValueOnce([{ nfdDueAt: null }])
      .mockResolvedValueOnce([{ id: 'fu-1' }]);

    await executor(
      { outcome: 'future' },
      { organizationId: 'org-1', leadId: 'lead-1' },
    );

    expect(followupsServiceMock.createFollowup).not.toHaveBeenCalled();
  });
});
