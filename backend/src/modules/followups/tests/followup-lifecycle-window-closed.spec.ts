import { FollowupLifecycleService } from '../followup-lifecycle.service.js';

describe('FollowupLifecycleService.routeToWindowClosedEscalation', () => {
  function makeSelectChain(rows: unknown[]) {
    const chain: any = {
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue(rows),
    };
    return chain;
  }

  it('cancels followups, schedules ~24h retry FU, and does not pause AI', async () => {
    const cancelPendingScheduledFollowups = jest
      .fn()
      .mockResolvedValue(undefined);
    const createAiInitiatedFollowup = jest
      .fn()
      .mockResolvedValue({ id: 'fu-1' });
    const generatePlannedMessage = jest
      .fn()
      .mockResolvedValue('Checking in again soon.');
    const insert = jest.fn().mockResolvedValue(undefined);
    const updateSet = jest.fn().mockReturnValue({
      where: jest.fn().mockResolvedValue(undefined),
    });

    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn() };
    (service as any).cancelPendingScheduledFollowups =
      cancelPendingScheduledFollowups;
    (service as any).followupsService = { createAiInitiatedFollowup };
    (service as any).messageGenerator = { generatePlannedMessage };
    (service as any).db = {
      db: {
        select: jest.fn().mockReturnValue(makeSelectChain([])),
        insert: () => ({ values: insert }),
        update: () => ({ set: updateSet }),
      },
    };

    await service.routeToWindowClosedEscalation(
      'lead-1',
      'org-1',
      'conv-1',
      '24hr DoubleTick window closed — needs template or human',
    );

    expect(cancelPendingScheduledFollowups).toHaveBeenCalledWith(
      'lead-1',
      'org-1',
    );
    expect(createAiInitiatedFollowup).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        leadId: 'lead-1',
        conversationId: 'conv-1',
        subject: 'Window closed — retry follow-up',
        dueAt: expect.any(Date),
      }),
    );
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        nurtureDeliveryState: 'window_blocked',
      }),
    );
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'other',
        metadata: expect.objectContaining({
          aiPaused: false,
          escalationCategory: 'window_closed',
          nurtureDeliveryState: 'window_blocked',
        }),
      }),
    );
  });

  it('preserves future human-initiated NFD instead of replacing with 24h retry', async () => {
    const humanDue = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const cancelPendingScheduledFollowups = jest
      .fn()
      .mockResolvedValue(undefined);
    const createAiInitiatedFollowup = jest.fn();
    const insert = jest.fn().mockResolvedValue(undefined);
    const updateSet = jest.fn().mockReturnValue({
      where: jest.fn().mockResolvedValue(undefined),
    });

    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn() };
    (service as any).cancelPendingScheduledFollowups =
      cancelPendingScheduledFollowups;
    (service as any).followupsService = { createAiInitiatedFollowup };
    (service as any).messageGenerator = {
      generatePlannedMessage: jest.fn(),
    };
    (service as any).db = {
      db: {
        select: jest.fn().mockReturnValue(
          makeSelectChain([
            {
              id: 'human-fu-1',
              dueAt: humanDue,
              subject: 'Next month visit',
            },
          ]),
        ),
        insert: () => ({ values: insert }),
        update: () => ({ set: updateSet }),
      },
    };

    await service.routeToWindowClosedEscalation(
      'lead-1',
      'org-1',
      'conv-1',
      'Evolution bridge instance is DISCONNECTED',
    );

    expect(cancelPendingScheduledFollowups).toHaveBeenCalledWith(
      'lead-1',
      'org-1',
      { preserveHumanInitiated: true },
    );
    expect(createAiInitiatedFollowup).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          preservedFollowupId: 'human-fu-1',
          nfdDueAt: humanDue.toISOString(),
        }),
      }),
    );
  });
});
