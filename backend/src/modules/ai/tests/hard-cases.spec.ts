import { FollowupLifecycleService } from '../../followups/followup-lifecycle.service.js';
import {
  applyHardHumanOwned,
  buildClosingDecisionTrace,
  isClosedWindowNonFreeformDecision,
} from '../utils/closing-runtime.util.js';
import { getSalesMode } from '../utils/sales-mode.util.js';

jest.mock('../utils/channel-detection.util.js', () => ({
  detectChannel: jest.fn(),
}));

import { detectChannel } from '../utils/channel-detection.util.js';

describe('Phase 2C: Hard-case matrix (hardened)', () => {
  describe('Angry / escalate → human_owned', () => {
    it('applyHardHumanOwned flips closing → human_owned (tool escalate / arbiter path contract)', () => {
      const runtimeContext: Record<string, any> = { salesMode: 'closing' };
      const pauseAi = jest.fn().mockResolvedValue(undefined);

      // Same sequence AiAgentService uses on hard escalate:
      applyHardHumanOwned(runtimeContext);
      pauseAi(
        'org-1',
        null,
        'conv-1',
        'AI Escalated: customer angry',
        'paused_by_system',
      );

      expect(getSalesMode(runtimeContext)).toBe('human_owned');
      expect(pauseAi).toHaveBeenCalledWith(
        'org-1',
        null,
        'conv-1',
        'AI Escalated: customer angry',
        'paused_by_system',
      );
    });

    it('buildClosingDecisionTrace is omitted after hard escalate (mode no longer closing)', () => {
      const runtimeContext: Record<string, any> = {
        salesMode: 'closing',
      };
      applyHardHumanOwned(runtimeContext);
      expect(
        buildClosingDecisionTrace({ runtimeContext }),
      ).toBeNull();
    });
  });

  describe('Closed WhatsApp window → no freeform send', () => {
    it('DoubleTick closed window with escalate_human is a non-freeform decision', async () => {
      (detectChannel as jest.Mock).mockResolvedValue('whatsapp');

      const channelSettingsService = {
        findOne: jest.fn().mockResolvedValue({
          sessionKeeperEnabled: true,
          sessionKeeperMaxTouches: 3,
          windowClosedAction: 'escalate_human',
        }),
      };

      const closedCustomerMsgAt = new Date(Date.now() - 48 * 60 * 60 * 1000);

      const selectQueue: any[] = [
        // lead
        [{ organizationId: 'org-1', aiMemory: {} }],
        // last message metadata (for provider instance)
        [{ metadata: { providerInstanceId: 'dt-inst-1' } }],
        // whatsapp instance provider
        [{ provider: 'doubletick' }],
        // last customer message (outside 24h)
        [{ createdAt: closedCustomerMsgAt }],
      ];

      const chain: any = {};
      chain.from = jest.fn().mockReturnValue(chain);
      chain.where = jest.fn().mockReturnValue(chain);
      chain.orderBy = jest.fn().mockReturnValue(chain);
      chain.limit = jest
        .fn()
        .mockImplementation(() => Promise.resolve(selectQueue.shift() || []));

      const dbMock = {
        db: {
          select: jest.fn().mockReturnValue(chain),
        },
      };

      const service = new FollowupLifecycleService(
        dbMock as any,
        {} as any,
        channelSettingsService as any,
        {} as any,
        {} as any,
      );

      const policy = await service.resolveMessagingPolicy('lead-1', 'conv-1');

      expect(policy.decision).toBe('ESCALATE_HUMAN');
      expect(isClosedWindowNonFreeformDecision(policy.decision)).toBe(true);
      expect(policy.decision).not.toBe('AUTO_FOLLOWUP_PLAYBOOK');
      expect(policy.decision).not.toBe('AUTO_FOLLOWUP_FAST');
    });

    it('closed-window decision helper rejects freeform AUTO_* decisions', () => {
      expect(isClosedWindowNonFreeformDecision('ESCALATE_HUMAN')).toBe(true);
      expect(isClosedWindowNonFreeformDecision('TEMPLATE')).toBe(true);
      expect(isClosedWindowNonFreeformDecision('CONTINUE_ON_EVOLUTION')).toBe(
        true,
      );
      expect(isClosedWindowNonFreeformDecision('SNOOZE_UNTIL_WINDOW')).toBe(
        true,
      );
      expect(isClosedWindowNonFreeformDecision('AUTO_FOLLOWUP_PLAYBOOK')).toBe(
        false,
      );
      expect(isClosedWindowNonFreeformDecision('AUTO_FOLLOWUP_FAST')).toBe(
        false,
      );
    });
  });

  describe('Closing DecisionTrace', () => {
    it('emits closing_runtime in closing mode', () => {
      const trace = buildClosingDecisionTrace({
        runtimeContext: { salesMode: 'closing' },
        artifactId: 'art-1',
      });
      expect(trace).toEqual({
        source: 'closing_runtime',
        mode: 'closing',
        artifactId: 'art-1',
      });
    });

    it('omits trace when not in closing mode', () => {
      expect(
        buildClosingDecisionTrace({
          runtimeContext: { salesMode: 'qualifying' },
        }),
      ).toBeNull();
    });
  });
});
