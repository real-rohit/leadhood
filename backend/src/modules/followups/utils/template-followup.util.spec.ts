import { pickTemplateFollowup } from './template-followup.util.js';

const NOW = new Date('2026-10-20T10:00:00Z');
const HOUR = 60 * 60 * 1000;
const quoteA = { id: 'a', name: 'quote_a', purpose: 'quote_reminder' };
const quoteB = { id: 'b', name: 'quote_b', purpose: 'quote_reminder' };
const enquiry = { id: 'e', name: 'enquiry', purpose: 'enquiry_followup' };

const base = {
  candidates: [enquiry, quoteA, quoteB],
  purposes: ['quote_reminder', 'enquiry_followup', 'general_checkin'],
  sentSinceReply: 0,
  lastSentAt: null,
  lastSentTemplateId: null,
  maxPerSilence: 2,
  gapHours: 48,
  now: NOW,
};

describe('pickTemplateFollowup', () => {
  it('sends the best-purpose template', () => {
    expect(pickTemplateFollowup(base)).toEqual({ action: 'send', template: quoteA });
  });

  it('rotates away from the template sent last time', () => {
    expect(
      pickTemplateFollowup({ ...base, sentSinceReply: 1, lastSentAt: new Date(NOW.getTime() - 50 * HOUR), lastSentTemplateId: 'a' }),
    ).toEqual({ action: 'send', template: quoteB });
  });

  it('falls back to a generic purpose', () => {
    expect(pickTemplateFollowup({ ...base, candidates: [enquiry] })).toEqual({ action: 'send', template: enquiry });
  });

  it('waits for the gap between two template follow-ups', () => {
    const lastSentAt = new Date(NOW.getTime() - 10 * HOUR);
    expect(pickTemplateFollowup({ ...base, sentSinceReply: 1, lastSentAt })).toEqual({
      action: 'defer',
      until: new Date(lastSentAt.getTime() + 48 * HOUR),
      reason: 'template gap 48h',
    });
  });

  it('stops at the per-silence limit', () => {
    expect(pickTemplateFollowup({ ...base, sentSinceReply: 2 }).action).toBe('skip');
    expect(pickTemplateFollowup({ ...base, maxPerSilence: 0 }).action).toBe('skip');
  });

  it('skips when no template fits', () => {
    expect(pickTemplateFollowup({ ...base, candidates: [] })).toEqual({
      action: 'skip',
      reason: 'no approved template for this follow-up',
    });
  });

  // Audit 2026-11-10 (SASI DHARAN, Lavanya Kanwar): fu_requirement_check_img went out every 48h.
  const reqCheck = {
    id: 'r',
    name: 'fu_requirement_check_img',
    purpose: 'enquiry_followup',
    buttons: [
      { text: 'Flooring', type: 'QUICK_REPLY' },
      { text: 'Kitchen ya Stairs', type: 'QUICK_REPLY' },
    ],
  };

  it('does not resend a template sent in the last 7 days', () => {
    expect(
      pickTemplateFollowup({ ...base, candidates: [reqCheck], recentTemplateIds: ['r'] }),
    ).toEqual({ action: 'skip', reason: 'same template sent in the last 7 days' });
  });

  it('moves to another purpose when the best one was sent this week', () => {
    expect(
      pickTemplateFollowup({ ...base, candidates: [quoteA, enquiry], recentTemplateIds: ['a'] }),
    ).toEqual({ action: 'send', template: enquiry });
  });

  it('skips a template the customer already answered (reply or a button text)', () => {
    expect(pickTemplateFollowup({ ...base, candidates: [reqCheck], answeredTemplateIds: ['r'] })).toEqual({
      action: 'skip',
      reason: 'customer already answered this question',
    });
    // Answered the sister template (same buttons) → this one is answered too.
    expect(
      pickTemplateFollowup({ ...base, candidates: [reqCheck], answeredButtonTexts: [' flooring '] }).action,
    ).toBe('skip');
    expect(
      pickTemplateFollowup({ ...base, candidates: [reqCheck], answeredButtonTexts: ['Black'] }).action,
    ).toBe('send');
  });
});
