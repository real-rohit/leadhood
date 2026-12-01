import { FollowupLifecycleService } from '../followup-lifecycle.service.js';
import { SESSION_KEEPER_LAST_CHANCE_SUBJECT } from '../utils/followup-dispatch.util.js';
import { DEFAULT_FOLLOWUP_NUDGE } from '../followup-message-generator.service.js';

describe('FollowupLifecycleService.ensureSessionKeeperKickoff', () => {
  function buildService(overrides: Record<string, any> = {}) {
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).resolveMessagingPolicy = jest
      .fn()
      .mockResolvedValue({ decision: 'AUTO_FOLLOWUP_FAST' });
    (service as any).channelSettingsService = {
      findOne: jest.fn().mockResolvedValue({
        sessionKeeperEnabled: true,
        sessionKeeperGapMinutes: 90,
        playbookEnabled: true,
      }),
    };
    (service as any).followupsService = {
      hasPendingFollowup: jest.fn().mockResolvedValue(false),
      createAiInitiatedFollowup: jest.fn().mockResolvedValue({ id: 'fu-1' }),
    };
    (service as any).messageGenerator = {
      generatePlannedMessage: jest.fn().mockResolvedValue('Checking in 😊'),
    };
    (service as any).resolveKickoffGapMinutes = jest
      .fn()
      .mockResolvedValue(120); // playbook 2h
    Object.assign(service as any, overrides);
    return service;
  }

  it('schedules first nudge using playbook silence gap from last customer', async () => {
    const lastCustomerAt = new Date(Date.now() - 10 * 60 * 1000); // 10m ago
    const createFu = jest.fn().mockResolvedValue({ id: 'fu-1' });

    const service = buildService({
      followupsService: {
        hasPendingFollowup: jest.fn().mockResolvedValue(false),
        createAiInitiatedFollowup: createFu,
      },
      db: {
        db: {
          select: jest
            .fn()
            // last customer message
            .mockReturnValueOnce({
              from: () => ({
                where: () => ({
                  orderBy: () => ({
                    limit: () =>
                      Promise.resolve([{ createdAt: lastCustomerAt }]),
                  }),
                }),
              }),
            })
            // lead stage / memory
            .mockReturnValueOnce({
              from: () => ({
                leftJoin: () => ({
                  where: () => ({
                    limit: () =>
                      Promise.resolve([
                        { aiMemory: {}, stageName: 'New Lead' },
                      ]),
                  }),
                }),
              }),
            }),
        },
      },
    });

    const result = await service.ensureSessionKeeperKickoff(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(result.scheduled).toBe(true);
    expect(createFu).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Session Keeper Nudge',
        plannedMessage: 'Checking in 😊',
      }),
    );
    const dueAt: Date = createFu.mock.calls[0][0].dueAt;
    const minsUntilDue = (dueAt.getTime() - Date.now()) / 60_000;
    // ~110m remaining of the 2h playbook gate (±5)
    expect(minsUntilDue).toBeGreaterThan(100);
    expect(minsUntilDue).toBeLessThan(125);
  });

  it('no-ops when a follow-up is already scheduled', async () => {
    const service = buildService({
      followupsService: {
        hasPendingFollowup: jest.fn().mockResolvedValue(true),
        createAiInitiatedFollowup: jest.fn(),
      },
    });

    const result = await service.ensureSessionKeeperKickoff(
      'org-1',
      'lead-1',
      'conv-1',
    );
    expect(result).toEqual({
      scheduled: false,
      reason: 'already_scheduled',
    });
  });

  it('uses last-chance subject near window end', async () => {
    const lastCustomerAt = new Date(Date.now() - 23 * 60 * 60 * 1000);
    const createFu = jest.fn().mockResolvedValue({ id: 'fu-lc' });

    const service = buildService({
      resolveKickoffGapMinutes: jest.fn().mockResolvedValue(90),
      followupsService: {
        hasPendingFollowup: jest.fn().mockResolvedValue(false),
        createAiInitiatedFollowup: createFu,
      },
      db: {
        db: {
          select: jest
            .fn()
            .mockReturnValueOnce({
              from: () => ({
                where: () => ({
                  orderBy: () => ({
                    limit: () =>
                      Promise.resolve([{ createdAt: lastCustomerAt }]),
                  }),
                }),
              }),
            })
            .mockReturnValueOnce({
              from: () => ({
                leftJoin: () => ({
                  where: () => ({
                    limit: () =>
                      Promise.resolve([
                        { aiMemory: {}, stageName: 'Open' },
                      ]),
                  }),
                }),
              }),
            }),
        },
      },
    });

    const result = await service.ensureSessionKeeperKickoff(
      'org-1',
      'lead-1',
      'conv-1',
    );

    expect(result.scheduled).toBe(true);
    expect(createFu.mock.calls[0][0].subject).toBe(
      SESSION_KEEPER_LAST_CHANCE_SUBJECT,
    );
  });
});

describe('FollowupLifecycleService.ensureLeadHasFollowup', () => {
  it('skips blocked conversations', async () => {
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      { stageName: 'Open', conversationId: 'conv-1' },
                    ]),
                }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([{ blockedAt: new Date() }]),
              }),
            }),
          }),
      },
    };

    const result = await service.ensureLeadHasFollowup(
      'org-1',
      'lead-1',
      'conv-1',
    );
    expect(result).toEqual({ scheduled: false, reason: 'blocked' });
  });

  it('skips coverage when auto follow-ups are off on the instance', async () => {
    const generatePlannedMessage = jest.fn();
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).conversationAllowsAutoFollowups = jest
      .fn()
      .mockResolvedValue(false);
    (service as any).messageGenerator = { generatePlannedMessage };
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      { stageName: 'Open', conversationId: 'conv-1' },
                    ]),
                }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ blockedAt: null }]),
              }),
            }),
          }),
      },
    };

    const result = await service.ensureLeadHasFollowup(
      'org-1',
      'lead-1',
      'conv-1',
    );
    expect(result).toEqual({
      scheduled: false,
      reason: 'followups_disabled_on_instance',
    });
    expect(generatePlannedMessage).not.toHaveBeenCalled();
  });

  it('skips coverage when campaign_only and lead matches no campaign', async () => {
    const createFu = jest.fn();
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).conversationAllowsAutoFollowups = jest
      .fn()
      .mockResolvedValue(true);
    (service as any).followupsService = {
      hasPendingFollowup: jest.fn(),
      createAiInitiatedFollowup: createFu,
    };
    (service as any).campaignsService = {
      getAudience: jest.fn().mockResolvedValue({ followupAudience: 'campaign_only' }),
      resolveCampaignForLead: jest.fn().mockResolvedValue(null),
    };
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      { stageName: 'Open', conversationId: 'conv-1' },
                    ]),
                }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ blockedAt: null }]),
              }),
            }),
          }),
      },
    };

    const result = await service.ensureLeadHasFollowup(
      'org-1',
      'lead-1',
      'conv-1',
    );
    expect(result).toEqual({
      scheduled: false,
      reason: 'no_matching_campaign',
    });
    expect(createFu).not.toHaveBeenCalled();
  });

  it('never schedules an AI follow-up for a lead nobody has messaged yet (§10bi, e.g. bulk import)', async () => {
    const createFu = jest.fn();
    const service = Object.create(FollowupLifecycleService.prototype) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).followupsService = { hasPendingFollowup: jest.fn(), createAiInitiatedFollowup: createFu };
    (service as any).conversationAllowsAutoFollowups = jest.fn().mockResolvedValue(true);
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({ limit: () => Promise.resolve([{ stageName: 'Open', conversationId: 'conv-1' }]) }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({ where: () => ({ limit: () => Promise.resolve([{ blockedAt: null }]) }) }),
          })
          .mockReturnValueOnce({
            from: () => ({ where: () => ({ limit: () => Promise.resolve([]) }) }),
          }),
      },
    };
    const result = await service.ensureLeadHasFollowup('org-1', 'lead-1', 'conv-1', { skipCampaignResolve: true });
    expect(result).toEqual({ scheduled: false, reason: 'no_conversation_yet' });
    expect(createFu).not.toHaveBeenCalled();
  });

  it('schedules coverage followup when Session Keeper path is not used', async () => {
    const createFu = jest.fn().mockResolvedValue({ id: 'fu-cov' });
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).resolveMessagingPolicy = jest
      .fn()
      .mockResolvedValue({ decision: 'AUTO_FOLLOWUP_PLAYBOOK' });
    (service as any).resolveKickoffGapMinutes = jest
      .fn()
      .mockResolvedValue(120);
    (service as any).followupsService = {
      hasPendingFollowup: jest.fn().mockResolvedValue(false),
      createAiInitiatedFollowup: createFu,
    };
    (service as any).conversationAllowsAutoFollowups = jest
      .fn()
      .mockResolvedValue(true);
    (service as any).messageGenerator = {
      generatePlannedMessage: jest.fn().mockResolvedValue('Ping 😊'),
    };
    const lastCustomerAt = new Date(Date.now() - 30 * 60 * 1000);
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      { stageName: 'Open', conversationId: 'conv-1' },
                    ]),
                }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ blockedAt: null }]),
              }),
            }),
          })
          // §10bi: the conversation has at least one message
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ id: 'm-1' }]),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: () =>
                    Promise.resolve([{ createdAt: lastCustomerAt }]),
                }),
              }),
            }),
          }),
        update: jest.fn(),
      },
    };

    const result = await service.ensureLeadHasFollowup(
      'org-1',
      'lead-1',
      'conv-1',
    );
    expect(result.scheduled).toBe(true);
    expect(createFu).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Coverage Followup',
        plannedMessage: 'Ping 😊',
      }),
    );
  });

  it('skips planned-message LLM when campaign kickoff asks for it', async () => {
    const createFu = jest.fn().mockResolvedValue({ id: 'fu-cov' });
    const generatePlannedMessage = jest.fn();
    const resolveCampaignForLead = jest.fn();
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    (service as any).resolveMessagingPolicy = jest
      .fn()
      .mockResolvedValue({ decision: 'AUTO_FOLLOWUP_PLAYBOOK' });
    (service as any).resolveKickoffGapMinutes = jest
      .fn()
      .mockResolvedValue(120);
    (service as any).followupsService = {
      hasPendingFollowup: jest.fn().mockResolvedValue(false),
      createAiInitiatedFollowup: createFu,
    };
    (service as any).conversationAllowsAutoFollowups = jest
      .fn()
      .mockResolvedValue(true);
    (service as any).messageGenerator = { generatePlannedMessage };
    (service as any).campaignsService = {
      getAudience: jest.fn(),
      resolveCampaignForLead,
      leadReachedCampaignFollowupMax: jest.fn().mockResolvedValue(false),
      getCampaignSchedule: jest.fn().mockResolvedValue({
        isActive: true,
        maxFollowupsPerLead: 5,
        gapMinutes: 90,
      }),
    };
    const lastCustomerAt = new Date(Date.now() - 30 * 60 * 1000);
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              leftJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      { stageName: 'Open', conversationId: 'conv-1' },
                    ]),
                }),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ blockedAt: null }]),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: () =>
                    Promise.resolve([{ createdAt: lastCustomerAt }]),
                }),
              }),
            }),
          }),
        update: jest.fn(),
      },
    };

    const result = await service.ensureLeadHasFollowup(
      'org-1',
      'lead-1',
      'conv-1',
      {
        campaignId: 'c1',
        skipCampaignResolve: true,
        skipPlannedMessageLlm: true,
      },
    );
    expect(result.scheduled).toBe(true);
    expect(generatePlannedMessage).not.toHaveBeenCalled();
    expect(resolveCampaignForLead).not.toHaveBeenCalled();
    expect(createFu).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: 'c1',
        subject: 'Campaign follow-up',
        plannedMessage: DEFAULT_FOLLOWUP_NUDGE,
      }),
    );
  });
});

describe('FollowupLifecycleService.resolveKickoffGapMinutes', () => {
  it('returns earliest playbook after_silent_hours in minutes', async () => {
    const service = Object.create(
      FollowupLifecycleService.prototype,
    ) as FollowupLifecycleService;
    (service as any).loadFollowupPolicy = jest
      .fn()
      .mockResolvedValue({ cadence: 'interval', intervalMinutes: 90, scheduleHours: [3] });
    (service as any).channelSettingsService = {
      findOne: jest.fn().mockResolvedValue({
        playbookEnabled: true,
        sessionKeeperGapMinutes: 90,
      }),
    };
    (service as any).db = {
      db: {
        select: jest
          .fn()
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ segmentId: 'seg-1' }]),
              }),
            }),
          })
          .mockReturnValueOnce({
            from: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    {
                      steps: [
                        { after_silent_hours: 2 },
                        { after_silent_hours: 24 },
                      ],
                    },
                  ]),
              }),
            }),
          }),
      },
    };

    const mins = await service.resolveKickoffGapMinutes('org-1', 'lead-1');
    expect(mins).toBe(120);
  });
});
