import { runInBotLang } from '../block-bot/group-bot-lang.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import { approverAllowed } from './bot-review-actions.service.js';
import { threadWhoOf } from './bot-review-image.service.js';
import { botReviewAllowed } from './bot-review.util.js';
import { bubbleHeight, escapeHtml, knewLines, threadHtml, threadImagePages, threadPages, threadWindowStart, type ThreadMsg } from './bot-review-thread.util.js';

const at = (min: number) => new Date(Date.UTC(2026, 10, 24, 5, 0) + min * 60_000).toISOString();
const msg = (id: string, min: number, who: ThreadMsg['who'], text: string, extra: Partial<ThreadMsg> = {}): ThreadMsg => ({ id, at: at(min), who, text, ...extra });
const input = (messages: ThreadMsg[], extra: Record<string, unknown> = {}) => ({ customer: 'Ravi +919800000001', channel: 'WhatsApp', inboundNumber: '+919900000000', messages, earlierHidden: 0, ...extra });

describe('bot review chat picture: which messages', () => {
  it('starts at the first customer message of the episode, at least the last 12, never more than the cap', () => {
    const old = Array.from({ length: 10 }, (_, i) => ({ at: at(i), who: 'customer' as const }));
    // 4 days later a new episode of 20 messages (the business wrote first).
    const fresh = [{ at: at(6000), who: 'old_ai' as const }, ...Array.from({ length: 19 }, (_, i) => ({ at: at(6001 + i), who: (i % 2 ? 'new_ai' : 'customer') as any }))];
    const all = [...old, ...fresh];
    expect(threadWindowStart(all, { cap: 30 })).toBe(11); // the episode's first customer message
    expect(threadWindowStart(all, { cap: 6 })).toBe(all.length - 6); // the cap wins
    const short = [...old, { at: at(6000), who: 'customer' as const }, { at: at(6001), who: 'new_ai' as const }];
    expect(threadWindowStart(short, { cap: 20 })).toBe(0); // a short episode still shows 12
    expect(threadWindowStart([], { cap: 20 })).toBe(0);
  });

  it('two pictures at most, oldest part first, the reviewed reply on the last; the rest counted as not shown', () => {
    const long = Array.from({ length: 40 }, (_, i) => msg(`m${i}`, i, i % 2 ? 'new_ai' : 'customer', 'tiles for the whole house, kitchen and two bathrooms please. '.repeat(3), { reviewed: i === 39 }));
    const { pages, dropped } = threadPages(long);
    expect(pages).toHaveLength(2);
    expect(pages[1].at(-1)!.id).toBe('m39');
    expect(dropped).toBeGreaterThan(0);
    expect(pages.flat().map((m) => m.id)).toEqual(long.slice(dropped).map((m) => m.id));
    const r = runInBotLang('english', () => threadImagePages(input(long, { earlierHidden: 3 })));
    expect(r.html).toHaveLength(2);
    expect(r.html[0]).toContain(`${3 + dropped} earlier messages not shown`);
    expect(r.html[0]).toContain('part 1 of 2');
    expect(r.html[1]).not.toContain('earlier messages not shown');
    // A very long single message is wrapped (estimated taller), never cut.
    expect(bubbleHeight(msg('x', 0, 'customer', 'a'.repeat(2000)))).toBeGreaterThan(bubbleHeight(msg('y', 0, 'customer', 'short')) * 10);
    expect(threadHtml(input([msg('x', 0, 'customer', 'a'.repeat(2000))]), [msg('x', 0, 'customer', 'a'.repeat(2000))])).toContain('a'.repeat(2000));
  });
});

describe('bot review chat picture: HTML', () => {
  it('English: labels, times, date separator, reviewed reply, photo chip and thumbnail, no raw HTML from the chat', () => {
    const page = [
      msg('1', 0, 'customer', 'white marble <b>rate</b>? 🙏'),
      msg('2', 1, 'customer', '', { media: { kind: 'image', thumb: 'data:image/jpeg;base64,AAAA' } }),
      msg('3', 2, 'new_ai', 'Spain White is ₹125/sq ft.', { reviewed: true, media: { kind: 'image', label: 'Spain White' } }),
      msg('4', 3, 'staff', 'I will call him', { name: 'Priya' }),
      msg('5', 4, 'customer', '', { media: { kind: 'audio' } }),
    ];
    const html = runInBotLang('english', () => threadHtml(input(page, { knew: knewLines({ customerFile: '- Need: white marble\n- City: Jaipur', handbookTopics: ['pricing'], productsFound: ['Spain White'] }) }), page));
    expect(html).toContain('white marble &lt;b&gt;rate&lt;/b&gt;? 🙏');
    expect(html).not.toContain('<b>rate</b>');
    expect(html).toContain('>Customer<');
    expect(html).toContain('>New AI<');
    expect(html).toContain('>Priya<');
    expect(html).toContain('Reviewed reply');
    expect(html).toContain('📷 Photo: Spain White');
    expect(html).toContain('<img src="data:image/jpeg;base64,AAAA"');
    expect(html).toContain('🎤 Voice note');
    expect(html).toContain('24 Nov 2026');
    expect(html).toContain('10:32'); // IST
    expect(html).toContain('on +919900000000');
    expect(html).toContain('What the AI knew');
    expect(html).toContain('Need: white marble');
    expect(html).toContain('handbook pricing');
    expect(html).toContain('"Noto Sans Devanagari"');
    expect(html).toContain('"Noto Color Emoji"');
    // A thumbnail is only ever a data: image (never a remote link).
    expect(threadHtml(input([]), [msg('6', 0, 'customer', '', { media: { kind: 'image', thumb: 'https://evil.example/x.png' } })])).not.toContain('evil.example');
  });

  it('Hindi and Hinglish labels come from the language entries', () => {
    const page = [msg('1', 0, 'customer', 'मुझे कल अपॉइंटमेंट चाहिए 😣'), msg('2', 1, 'old_ai', 'Ji, 8:30 ka slot hai', { reviewed: true })];
    const hi = runInBotLang('hindi', () => threadHtml(input(page, { knew: ['need: appointment'] }), page));
    expect(hi).toContain('>ग्राहक<');
    expect(hi).toContain('>पुराना AI<');
    expect(hi).toContain('यह जवाब रिव्यू हो रहा है');
    expect(hi).toContain('AI को क्या पता था');
    expect(hi).toContain('मुझे कल अपॉइंटमेंट चाहिए 😣');
    const hl = runInBotLang('hinglish', () => threadHtml(input(page), page));
    expect(hl).toContain('>Purana AI<');
    expect(hl).toContain('Ye reply review ho raha hai');
  });

  it('a business that is not stone (a dental clinic) gets the same picture', () => {
    const page = [msg('1', 0, 'customer', 'Any slot tomorrow for a cleaning?'), msg('2', 1, 'new_ai', 'Yes, 11:00 or 16:30.', { reviewed: true })];
    const html = runInBotLang('english', () => threadHtml({ ...input(page), customer: 'Asha +919811112222', knew: knewLines({ facts: { need: 'teeth cleaning', city: 'Pune', insurance: { value: 'yes' }, notes: { a: 1 } } }) }, page));
    expect(html).toContain('need: teeth cleaning');
    expect(html).toContain('insurance: yes');
    expect(html).not.toContain('notes:');
    expect(escapeHtml(`<'">&`)).toBe('&lt;&#39;&quot;&gt;&amp;');
  });
});

describe('bot review groups (WhatsApp Groups → Actions)', () => {
  it('who wrote a stored message', () => {
    expect(threadWhoOf('customer', {})).toBe('customer');
    expect(threadWhoOf('user', { sentBy: 'system_agent', decisionTrace: { brainV3: true } })).toBe('new_ai');
    expect(threadWhoOf('user', { sentBy: 'system_agent', decisionTrace: { pipeline: 'v2' } })).toBe('old_ai');
    expect(threadWhoOf('user', { sentBy: '11111111-1111-4111-8111-111111111111' })).toBe('staff');
    expect(threadWhoOf('user', { sentBy: 'system' })).toBe('other');
  });

  it('the group action keeps bot_review options, hears everyone, cleans bad values', () => {
    const c = resolveGroupActionConfig({ type: 'bot_review', botReview: { actionFormat: 'poll', perHour: 500, reasons: ['complaint'] } });
    expect(c.type).toBe('bot_review');
    expect(c.listenToAll).toBe(true);
    expect(c.botReview).toMatchObject({ actionFormat: 'poll', perHour: 10, reasons: ['complaint'], screenshot: true });
    expect(resolveGroupActionConfig({ type: 'fill_form', formId: 'f', botReview: { actionFormat: 'poll' } }).botReview).toBeNull();
  });

  it('per-group approvers: empty = the learning core decides; else listed by member or phone', () => {
    expect(approverAllowed(null, 'u1', '919800000001')).toBe(true);
    expect(approverAllowed({ userIds: [], phones: [] }, 'u1', '')).toBe(true);
    expect(approverAllowed({ userIds: ['U1'], phones: [] }, 'u1', '')).toBe(true);
    expect(approverAllowed({ userIds: ['u2'], phones: ['919800000001'] }, 'u1', '9800000001')).toBe(true);
    expect(approverAllowed({ userIds: ['u2'], phones: ['919800000002'] }, 'u1', '9800000001')).toBe(false);
  });

  it('cards per hour follow the group setting', () => {
    expect(botReviewAllowed({ reasons: ['rate'], postedThisHour: 3, chatPostedRecently: false, perHour: 3 })).toBe(false);
    expect(botReviewAllowed({ reasons: ['complaint'], postedThisHour: 5, chatPostedRecently: false, perHour: 3 })).toBe(true);
    expect(botReviewAllowed({ reasons: ['complaint'], postedThisHour: 6, chatPostedRecently: false, perHour: 3 })).toBe(false);
  });
});
