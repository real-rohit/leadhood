import { FollowupCampaignsService, labelFollowupChannelInstance, normalizeMaxFollowupsPerLead } from '../followup-campaigns.service.js';
import { BadRequestException } from '@nestjs/common';

describe('FollowupCampaignsService', () => {
  function makeService(overrides: Record<string, any> = {}) {
    const service = Object.create(
      FollowupCampaignsService.prototype,
    ) as FollowupCampaignsService;
    (service as any).logger = { log: jest.fn(), warn: jest.fn() };
    Object.assign(service as any, {
      campaignTouchCounts: jest.fn().mockResolvedValue(new Map()),
    }, overrides);
    return service;
  }

  it('clamps follow-ups per lead to 1–20', () => {
    expect(normalizeMaxFollowupsPerLead(undefined)).toBe(1);
    expect(normalizeMaxFollowupsPerLead(0)).toBe(1);
    expect(normalizeMaxFollowupsPerLead(3)).toBe(3);
    expect(normalizeMaxFollowupsPerLead(99)).toBe(20);
  });

  it('rejects product source without products', () => {
    const service = makeService();
    expect(() =>
      (service as any).assertProductSelection('products', [], null),
    ).toThrow(BadRequestException);
  });

  it('rejects category source without categoryId', () => {
    const service = makeService();
    expect(() =>
      (service as any).assertProductSelection('category', [], null),
    ).toThrow(BadRequestException);
  });

  it('picks the higher-priority matching campaign', async () => {
    const low = {
      id: 'c-low',
      organizationId: 'org-1',
      isActive: true,
      priority: 1,
      leadQuery: {},
      filterSpec: null,
    };
    const high = {
      id: 'c-high',
      organizationId: 'org-1',
      isActive: true,
      priority: 10,
      leadQuery: {},
      filterSpec: null,
    };
    const leadMatchesCampaign = jest
      .fn()
      .mockImplementation(async (_org: string, _lead: string, campaign: any) =>
        campaign.id === 'c-high' || campaign.id === 'c-low',
      );
    const service = makeService({
      leadMatchesCampaign,
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                orderBy: () => Promise.resolve([high, low]),
                limit: () => Promise.resolve([]),
              }),
            }),
          }),
        },
      },
    });

    const resolved = await service.resolveCampaignForLead('org-1', 'lead-1');
    expect(resolved?.id).toBe('c-high');
    expect(leadMatchesCampaign).toHaveBeenCalled();
  });

  it('kickoff skips leads without a conversation', async () => {
    const ensureLeadHasFollowup = jest.fn();
    const service = makeService({
      get: jest.fn().mockResolvedValue({
        id: 'c1',
        isActive: true,
        leadQuery: {},
        filterSpec: null,
      }),
      leadsService: {
        listIds: jest.fn().mockResolvedValue({
          ids: ['lead-1'],
          total: 1,
        }),
      },
      orderLeadsForFairCoverage: jest.fn(async (_o: string, _c: string, ids: string[]) => ids),
      createKickoffQuotaTracker: jest.fn().mockResolvedValue({
        hasRoom: async () => true,
        commit: async () => {},
      }),
      followupLifecycle: { ensureLeadHasFollowup },
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ conversationId: null }]),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.kickoff('org-1', 'c1');
    expect(result.scheduled).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.reasons.no_conversation).toBe(1);
    expect(ensureLeadHasFollowup).not.toHaveBeenCalled();
  });

  it('kickoff records already_scheduled skips', async () => {
    const ensureLeadHasFollowup = jest.fn().mockResolvedValue({
      scheduled: false,
      reason: 'already_scheduled',
    });
    const service = makeService({
      get: jest.fn().mockResolvedValue({
        id: 'c1',
        isActive: true,
        leadQuery: {},
        filterSpec: null,
      }),
      leadsService: {
        listIds: jest.fn().mockResolvedValue({
          ids: ['lead-1'],
          total: 1,
        }),
      },
      orderLeadsForFairCoverage: jest.fn(async (_o: string, _c: string, ids: string[]) => ids),
      createKickoffQuotaTracker: jest.fn().mockResolvedValue({
        hasRoom: async () => true,
        commit: async () => {},
      }),
      followupLifecycle: { ensureLeadHasFollowup },
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ conversationId: 'conv-1' }]),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.kickoff('org-1', 'c1');
    expect(result.scheduled).toBe(0);
    expect(result.reasons.already_scheduled).toBe(1);
    expect(ensureLeadHasFollowup).toHaveBeenCalledWith(
      'org-1',
      'lead-1',
      'conv-1',
      expect.objectContaining({
        campaignId: 'c1',
        skipCampaignResolve: true,
        skipPlannedMessageLlm: true,
      }),
    );
  });

  it('list attaches sent/reply stats and kickoff flag', async () => {
    const campaign = {
      id: 'c1',
      name: 'Immediate',
      isActive: true,
      priority: 0,
      leadQuery: {},
      filterSpec: null,
    };
    const service = makeService({
      kickoffInFlight: new Set(['c1']),
      previewQuery: jest.fn().mockResolvedValue({ total: 203 }),
      db: {
        db: {
          select: jest
            .fn()
            .mockReturnValueOnce({
              from: () => ({
                where: () => ({
                  orderBy: () => Promise.resolve([campaign]),
                }),
              }),
            })
            .mockReturnValueOnce({
              from: () => ({
                where: () => ({
                  groupBy: () =>
                    Promise.resolve([
                      {
                        campaignId: 'c1',
                        scheduled: 12,
                        sent: 40,
                        failed: 2,
                        replied: 7,
                      },
                    ]),
                }),
              }),
            })
            .mockReturnValueOnce({
              from: () => ({
                leftJoin: () => ({
                  leftJoin: () => ({
                    leftJoin: () => ({
                      where: () => ({
                        groupBy: () =>
                          Promise.resolve([
                            {
                              campaignId: 'c1',
                              instanceId: 'wa-1',
                              waName: 'Ankit',
                              igName: null,
                              messengerName: null,
                              leads: 8,
                              queued: 5,
                              sent: 3,
                              failed: 0,
                            },
                          ]),
                      }),
                    }),
                  }),
                }),
              }),
            })
            .mockReturnValueOnce({
              from: () => ({
                where: () => ({
                  groupBy: () =>
                    Promise.resolve([
                      {
                        campaignId: 'c1',
                        followupsSent: 1,
                        leads: 1,
                      },
                      {
                        campaignId: 'c1',
                        followupsSent: 2,
                        leads: 1,
                      },
                    ]),
                }),
              }),
            }),
        },
      },
    });

    const listed = await service.list('org-1');
    expect(listed).toEqual([
      expect.objectContaining({
        id: 'c1',
        matching: 203,
        kickoffInProgress: true,
        stats: { scheduled: 12, sent: 40, failed: 2, replied: 7 },
        byInstance: [
          expect.objectContaining({
            instanceName: 'Ankit',
            leads: 8,
          }),
        ],
        byRound: [
          { followupsSent: 1, leads: 1 },
          { followupsSent: 2, leads: 1 },
        ],
      }),
    ]);
  });

  it('labels Instagram and Messenger instances', () => {
    expect(labelFollowupChannelInstance({ waName: 'Priyanka' })).toBe('Priyanka');
    expect(
      labelFollowupChannelInstance({
        waName: 'Official API',
        waProvider: 'doubletick',
      }),
    ).toBe('Official API · Double Tick');
    expect(
      labelFollowupChannelInstance({
        waName: 'Double Tick',
        waProvider: 'doubletick',
      }),
    ).toBe('Double Tick');
    expect(labelFollowupChannelInstance({ igName: 'Stone IG' })).toBe('IG: Stone IG');
    expect(
      labelFollowupChannelInstance({ messengerName: 'Stone Page' }),
    ).toBe('Messenger: Stone Page');
    expect(labelFollowupChannelInstance({})).toBe('Other channel');
  });

  it('kickoff skips further leads once instance quota is full', async () => {
    const ensureLeadHasFollowup = jest.fn().mockResolvedValue({
      scheduled: true,
      reason: 'coverage',
    });
    const hasRoom = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const service = makeService({
      get: jest.fn().mockResolvedValue({
        id: 'c1',
        isActive: true,
        leadQuery: {},
        filterSpec: null,
      }),
      leadsService: {
        listIds: jest.fn().mockResolvedValue({
          ids: ['lead-1', 'lead-2'],
          total: 2,
        }),
      },
      orderLeadsForFairCoverage: jest.fn(async (_o: string, _c: string, ids: string[]) => ids),
      createKickoffQuotaTracker: jest.fn().mockResolvedValue({
        hasRoom,
        commit: async () => {},
      }),
      followupLifecycle: { ensureLeadHasFollowup },
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ conversationId: 'conv-1' }]),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.kickoff('org-1', 'c1');
    expect(result.scheduled).toBe(1);
    expect(result.reasons.quota_full).toBe(1);
    expect(ensureLeadHasFollowup).toHaveBeenCalledTimes(1);
  });

  it('kickoff skips leads that already reached the campaign follow-up cap', async () => {
    const ensureLeadHasFollowup = jest.fn();
    const service = makeService({
      get: jest.fn().mockResolvedValue({
        id: 'c1',
        isActive: true,
        leadQuery: {},
        filterSpec: null,
        maxFollowupsPerLead: 2,
      }),
      campaignTouchCounts: jest.fn().mockResolvedValue(new Map([['lead-1', 2]])),
      leadsService: {
        listIds: jest.fn().mockResolvedValue({
          ids: ['lead-1'],
          total: 1,
        }),
      },
      orderLeadsForFairCoverage: jest.fn(async (_o: string, _c: string, ids: string[]) => ids),
      createKickoffQuotaTracker: jest.fn().mockResolvedValue({
        hasRoom: async () => true,
        commit: async () => {},
      }),
      followupLifecycle: { ensureLeadHasFollowup },
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ conversationId: 'conv-1' }]),
              }),
            }),
          }),
        },
      },
    });

    const result = await service.kickoff('org-1', 'c1');
    expect(result.scheduled).toBe(0);
    expect(result.reasons.campaign_max_reached).toBe(1);
    expect(ensureLeadHasFollowup).not.toHaveBeenCalled();
  });

  it('cancels non-campaign auto follow-ups when switching to campaign_only', async () => {
    const cancelNonCampaignAutoFollowups = jest.fn().mockResolvedValue(12);
    const service = makeService({
      cancelNonCampaignAutoFollowups,
      db: {
        db: {
          select: jest.fn().mockReturnValue({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ settings: { aiSettings: {} } }]),
              }),
            }),
          }),
          update: jest.fn().mockReturnValue({
            set: () => ({
              where: () => Promise.resolve(),
            }),
          }),
        },
      },
    });

    const result = await service.updateAudience('org-1', 'campaign_only');
    expect(result).toEqual({ followupAudience: 'campaign_only', cancelled: 12 });
    expect(cancelNonCampaignAutoFollowups).toHaveBeenCalledWith('org-1');
  });
});
