import {
  AGENT_REPLY_SOFT_PAUSE_REASON_PREFIX,
  isAgentReplySoftPauseReason,
} from '../../inbox/utils/soft-agent-reply-pause.util.js';

describe('soft-agent-reply-pause.util', () => {
  it('matches agent-reply soft pause reasons', () => {
    expect(
      isAgentReplySoftPauseReason(
        `${AGENT_REPLY_SOFT_PAUSE_REASON_PREFIX} in 30 min`,
      ),
    ).toBe(true);
    expect(
      isAgentReplySoftPauseReason('Agent replied — AI auto-resumes in 15 min'),
    ).toBe(true);
  });

  it('rejects real escalations and manual soft pauses', () => {
    expect(isAgentReplySoftPauseReason(null)).toBe(false);
    expect(isAgentReplySoftPauseReason(undefined)).toBe(false);
    expect(isAgentReplySoftPauseReason('Customer angry')).toBe(false);
    expect(
      isAgentReplySoftPauseReason('Manually paused — AI auto-resumes in 30 min'),
    ).toBe(false);
  });
});
