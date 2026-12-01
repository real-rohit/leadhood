import {
  shouldCreateHumanCollabTask,
  buildAgentShouldAction,
  isSilenceMutePause,
  planCustomerInboundHandling,
} from '../utils/phase3-collab-task.util.js';

describe('phase3-collab-task.util (3A)', () => {
  describe('shouldCreateHumanCollabTask', () => {
    it('creates tasks for allowlisted categories', () => {
      expect(
        shouldCreateHumanCollabTask({ escalationCategory: 'handoff' }),
      ).toBe(true);
      expect(shouldCreateHumanCollabTask({ escalationCategory: 'angry' })).toBe(
        true,
      );
      expect(
        shouldCreateHumanCollabTask({ escalationCategory: 'max_retries' }),
      ).toBe(true);
      expect(
        shouldCreateHumanCollabTask({ escalationCategory: 'approval' }),
      ).toBe(true);
      expect(
        shouldCreateHumanCollabTask({ escalationCategory: 'window_closed' }),
      ).toBe(true);
    });

    it('skips api_failure and unknown system pauses', () => {
      expect(
        shouldCreateHumanCollabTask({ escalationCategory: 'api_failure' }),
      ).toBe(false);
      expect(
        shouldCreateHumanCollabTask({ aiStatus: 'paused_by_system' }),
      ).toBe(false);
    });

    it('detects auto-lost / window-closed silence mutes', () => {
      expect(isSilenceMutePause({ escalationCategory: 'window_closed' })).toBe(
        true,
      );
      expect(isSilenceMutePause({ aiPauseReason: 'lead_closed_lost' })).toBe(
        true,
      );
      expect(isSilenceMutePause({ escalationCategory: 'handoff' })).toBe(false);
    });

    it('routes inbound so AI or an agent handles it — not both, not neither', () => {
      expect(
        planCustomerInboundHandling({
          aiStatus: 'paused_by_system',
          instanceAiMode: 'active',
          silenceMute: true,
        }),
      ).toEqual({ liftMute: true, notifyAgent: false, runAi: true });

      expect(
        planCustomerInboundHandling({
          aiStatus: 'paused_by_system',
          instanceAiMode: 'active',
          silenceMute: false,
        }),
      ).toEqual({ liftMute: false, notifyAgent: true, runAi: false });

      expect(
        planCustomerInboundHandling({
          aiStatus: 'paused_by_human',
          instanceAiMode: 'passive',
          silenceMute: true,
        }),
      ).toEqual({ liftMute: false, notifyAgent: true, runAi: false });

      expect(
        planCustomerInboundHandling({
          aiStatus: 'active',
          instanceAiMode: 'active',
          silenceMute: false,
        }),
      ).toEqual({ liftMute: false, notifyAgent: false, runAi: true });
    });

    it('respects skipTaskCreation / createHumanTask / human pause', () => {
      expect(
        shouldCreateHumanCollabTask({
          escalationCategory: 'handoff',
          skipTaskCreation: true,
        }),
      ).toBe(false);
      expect(
        shouldCreateHumanCollabTask({
          escalationCategory: 'api_failure',
          createHumanTask: true,
        }),
      ).toBe(true);
      expect(shouldCreateHumanCollabTask({ aiStatus: 'paused_by_human' })).toBe(
        true,
      );
    });
  });

  describe('buildAgentShouldAction', () => {
    it('returns concrete guidance for handoff and closing', () => {
      expect(buildAgentShouldAction({ category: 'handoff' })).toMatch(
        /Take over/i,
      );
      expect(buildAgentShouldAction({ salesMode: 'closing' })).toMatch(
        /close/i,
      );
    });
  });
});
