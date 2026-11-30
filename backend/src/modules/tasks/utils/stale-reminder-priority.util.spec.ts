import { decideStaleReminder, isDirectAsk, isRealAnswer, lowSignalReason } from './stale-reminder-priority.util.js';

const STOP = ['Opted Out', 'Auto-Reply', 'Non-Stone Business'];

const decide = (
  content: string | null,
  opts: { metadata?: Record<string, unknown>; answered?: boolean; labels?: string[] } = {},
) =>
  decideStaleReminder({
    chatLabels: opts.labels || [],
    stopLabels: STOP,
    lastCustomerMessage: content === null && !opts.metadata ? null : { content, metadata: opts.metadata || {} },
    answeredAfterCustomer: opts.answered ?? false,
  });

describe('stale reminder priority (31 Oct 2026)', () => {
  it.each([
    'Rate kya hai?',
    'kitna padega sir',
    'Alaska white ka bhav batao',
    'price please',
    'quotation bhejo',
    'Address bhejo factory ka',
    'location send karo',
    'kal visit karna hai',
    'main kal aa sakta hu?',
    'call karo please',
    'apna number do',
    'रेट क्या है',
  ])('"%s" unanswered → urgent', (text) => {
    expect(decide(text)).toEqual({ create: true, priority: 'urgent', reason: 'ask_unanswered' });
  });

  it('an ask we already answered is medium, not urgent', () => {
    expect(decide('Rate kya hai?', { answered: true })).toMatchObject({ priority: 'medium' });
  });

  it('a photo with a rate caption is an ask', () => {
    expect(decide('iska rate?', { metadata: { mediaType: 'image' } })).toMatchObject({ priority: 'urgent' });
  });

  it.each([
    ['ok', 'acknowledgement'],
    ['Ok ji', 'acknowledgement'],
    ['Yes', 'acknowledgement'],
    ['noted sir', 'acknowledgement'],
    ['theek hai', 'acknowledgement'],
    ['Hello! Can I get more info on this?', 'ctwa_default_text'],
    ["I'm interested in this", 'ctwa_default_text'],
    ['Ravi filled out your form. Full name: Ravi Phone number: 98290 12345', 'meta_form_text'],
  ])('"%s" → low (%s)', (text, reason) => {
    expect(decide(text)).toEqual({ create: true, priority: 'low', reason });
  });

  // Owner rule (2 Nov 2026): a greeting, emoji, sticker or reaction gets no reminder at all.
  it.each([['thanks'], ['👍'], ['Good morning'], ['Jai Shree Ram 🙏']])('"%s" → no task', (text) => {
    expect(decide(text)).toEqual({ create: false, reason: 'greeting_or_emoji' });
  });

  it('image without caption → low; sticker / reaction → no task', () => {
    expect(decide('[Image]', { metadata: { mediaType: 'image' } })).toMatchObject({ priority: 'low', reason: 'media_without_caption' });
    expect(decide('', { metadata: { mediaType: 'sticker' } })).toEqual({ create: false, reason: 'sticker' });
    expect(decide('👍', { metadata: { isReaction: true } })).toEqual({ create: false, reason: 'reaction' });
  });

  it('our own template record → low, even if its text mentions rate', () => {
    expect(
      decide('Namaste ji, Alaska ka rate bhej dein?', { metadata: { templateName: 'fu_shortlist' } }),
    ).toMatchObject({ priority: 'low', reason: 'own_template_record' });
  });

  it('no customer message at all → low', () => {
    expect(decide(null)).toMatchObject({ priority: 'low', reason: 'no_customer_message' });
  });

  it('a real requirement message without an ask → medium (default)', () => {
    expect(decide('Kitchen ke liye white granite chahiye 200 sqft')).toMatchObject({ priority: 'medium' });
    expect(decide('Mujhe bathroom ke liye marble dekhna hai')).toMatchObject({ priority: 'medium', reason: 'default' });
  });

  it('voice note and document are not low', () => {
    expect(decide('[Audio]', { metadata: { mediaType: 'audio' } })).toMatchObject({ priority: 'medium' });
    expect(decide('', { metadata: { mediaType: 'document' } })).toMatchObject({ priority: 'medium' });
  });

  it('stop label → no stale reminder at all (case-insensitive)', () => {
    expect(decide('Rate kya hai?', { labels: ['opted out'] })).toEqual({ create: false, reason: 'stop_label:opted out' });
    expect(decide('ok', { labels: ['Non-Stone Business'] })).toMatchObject({ create: false });
  });

  it('word boundaries: "separate" / "recall" are not asks', () => {
    expect(isDirectAsk('separate bill dena')).toBe(false);
    expect(isDirectAsk('recall later')).toBe(false);
  });

  it('templates and follow-ups do not count as answering the customer', () => {
    expect(isRealAnswer({ templateName: 'fu_requirement_check' })).toBe(false);
    expect(isRealAnswer({ isFollowup: true })).toBe(false);
    expect(isRealAnswer({ isEscalationHolding: true })).toBe(false);
    expect(isRealAnswer({ sentBy: 'f1b4b9a0-0000-4000-8000-000000000001' })).toBe(true);
  });

  it('lowSignalReason leaves real text alone', () => {
    expect(lowSignalReason({ content: 'Size 2x2 chahiye, 500 sqft' })).toBeNull();
  });
});
