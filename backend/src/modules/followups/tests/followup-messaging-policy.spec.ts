import { FollowupLifecycleService } from '../followup-lifecycle.service.js';

jest.mock('../../ai/utils/channel-detection.util.js', () => ({
  detectChannel: jest.fn(),
}));

import { detectChannel } from '../../ai/utils/channel-detection.util.js';

const HOUR = 60 * 60 * 1000;

function buildService(opts: {
  channel: string;
  selectQueue: unknown[][];
  settings?: Record<string, unknown>;
}) {
  (detectChannel as jest.Mock).mockResolvedValue(opts.channel);
  const queue = [...opts.selectQueue];
  const chain: any = {};
  chain.from = jest.fn().mockReturnValue(chain);
  chain.where = jest.fn().mockReturnValue(chain);
  chain.orderBy = jest.fn().mockReturnValue(chain);
  chain.limit = jest
    .fn()
    .mockImplementation(() => Promise.resolve(queue.shift() || []));
  const channelSettingsService = {
    findOne: jest.fn().mockResolvedValue({
      sessionKeeperEnabled: true,
      sessionKeeperMaxTouches: 3,
      windowClosedAction: 'escalate_human',
      ...opts.settings,
    }),
  };
  const service = new FollowupLifecycleService(
    { db: { select: jest.fn().mockReturnValue(chain) } } as any,
    {} as any,
    channelSettingsService as any,
    {} as any,
    {} as any,
  );
  return service;
}

const lead = (aiMemory: Record<string, unknown> = {}) => [
  { organizationId: 'org-1', aiMemory },
];

describe('FollowupLifecycleService.resolveMessagingPolicy — 24h window channels', () => {
  afterEach(() => jest.clearAllMocks());

  describe.each(['instagram', 'messenger'])('%s', (channel) => {
    const label = channel === 'instagram' ? 'Instagram' : 'Messenger';

    it('window open + session keeper budget left → AUTO_FOLLOWUP_FAST', async () => {
      const service = buildService({
        channel,
        selectQueue: [
          lead({ session_keeper_touch_count: 1 }),
          [{ createdAt: new Date(Date.now() - 2 * HOUR) }],
        ],
      });
      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
      expect(policy).toEqual({
        decision: 'AUTO_FOLLOWUP_FAST',
        reason: 'Session Keeper active (touch 2/3)',
      });
    });

    it('window open + last-chance already sent → AUTO_FOLLOWUP_PLAYBOOK', async () => {
      const service = buildService({
        channel,
        selectQueue: [
          lead({ session_keeper_last_chance_sent: true }),
          [{ createdAt: new Date(Date.now() - 2 * HOUR) }],
        ],
      });
      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
      expect(policy.decision).toBe('AUTO_FOLLOWUP_PLAYBOOK');
    });

    it('window closed + escalate_human → ESCALATE_HUMAN', async () => {
      const service = buildService({
        channel,
        selectQueue: [lead(), [{ createdAt: new Date(Date.now() - 30 * HOUR) }]],
      });
      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
      expect(policy).toEqual({
        decision: 'ESCALATE_HUMAN',
        reason: `24hr ${label} window closed — escalates to human`,
      });
    });

    it('no customer message ever → treated as closed window', async () => {
      const service = buildService({
        channel,
        selectQueue: [lead(), []],
        settings: { windowClosedAction: 'wait_for_customer' },
      });
      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
      expect(policy).toEqual({
        decision: 'SNOOZE_UNTIL_WINDOW',
        reason: `${label} window closed, snoozing.`,
      });
    });

    it.each([
      // No templates on Instagram / Messenger — wait for the customer.
      ['template', 'SNOOZE_UNTIL_WINDOW'],
      ['continue_on_evolution', 'CONTINUE_ON_EVOLUTION'],
    ])('window closed + %s → %s', async (action, decision) => {
      const service = buildService({
        channel,
        selectQueue: [lead(), [{ createdAt: new Date(Date.now() - 30 * HOUR) }]],
        settings: { windowClosedAction: action },
      });
      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
      expect(policy.decision).toBe(decision);
      expect(policy.reason).toContain(label);
    });
  });

  it('DoubleTick window closed + template → TEMPLATE', async () => {
    const service = buildService({
      channel: 'whatsapp',
      selectQueue: [
        lead(),
        [{ metadata: { providerInstanceId: 'dt-1' } }],
        [{ provider: 'doubletick' }],
        [{ createdAt: new Date(Date.now() - 30 * HOUR) }],
      ],
      settings: { windowClosedAction: 'template' },
    });
    const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
    expect(policy.decision).toBe('TEMPLATE');
    expect(policy.reason).toContain('DoubleTick');
  });

  it('Evolution WhatsApp has no window → AUTO_FOLLOWUP_PLAYBOOK', async () => {
    const service = buildService({
      channel: 'whatsapp',
      selectQueue: [
        lead(),
        [{ metadata: { providerInstanceId: 'evo-1' } }],
        [{ provider: 'evolution' }],
      ],
    });
    const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');
    expect(policy.decision).toBe('AUTO_FOLLOWUP_PLAYBOOK');
  });
});
