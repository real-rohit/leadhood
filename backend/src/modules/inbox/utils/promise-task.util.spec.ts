import {
  decidePromiseCheck,
  detectSendPromise,
  isPromiseDelivery,
  promiseTaskTitle,
} from './promise-task.util.js';

const HOURS = { start: '09:30', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] };
const TZ = 'Asia/Kolkata';
/** 31 Oct 2026 16:00 IST */
const PROMISE_AT = new Date('2026-10-31T10:30:00Z');

describe('promise task (31 Oct 2026)', () => {
  it.each([
    'Abhi bhejta hoon sir',
    'bhej raha hoon',
    'photo bhejta hu',
    'Rate bhejta hoon',
    'Sending now',
    'I will send you the photos',
    'will send shortly',
    '5 min mein',
    'thodi der mein bhejta hoon',
    'send kar dunga',
    'ok sir details share kar deta hu',
    'अभी भेजता हूं',
    'photo bhej diya, baaki abhi bhejta hoon',
    '5 min mein rate bhejta hoon',
  ])('"%s" is a promise', (text) => {
    expect(detectSendPromise(text)).toBeTruthy();
  });

  it.each([
    'Namaste ji, kaise ho?',
    'Rate 85 per sqft hai',
    'Kya main photo bhej du?',
    'aapne bheja tha kya',
    // Already sent, not a promise.
    'photo bhej diya hai',
    'photos send kar diye',
    'rate send kiya tha',
    'maine photo bhej di',
    'video bhej chuka hoon',
    'photo share kar di',
    'भेज दिया है',
    // Asking the customer to send.
    'photo bhej do please',
    'aap photo bhej dijiye',
    'location bhejo',
    // Another day: not due within business minutes today.
    'kal tak bhej dunga',
    // A visit or a call, not something to send.
    '10 min mein aa jaunga',
    '5 min mein call karta hoon',
    '',
  ])('"%s" is not a promise', (text) => {
    expect(detectSendPromise(text)).toBeNull();
  });

  it('long promise text is trimmed for the title', () => {
    const t = detectSendPromise(`abhi bhejta hoon ${'x'.repeat(200)}`)!;
    expect(t.length).toBeLessThanOrEqual(80);
  });

  describe('isPromiseDelivery', () => {
    it('media keeps the promise', () => {
      expect(isPromiseDelivery('[Image]', { mediaType: 'image' })).toBe(true);
      expect(isPromiseDelivery('', { mediaType: 'video' })).toBe(true);
      expect(isPromiseDelivery('catalogue', { mediaType: 'document', mediaUrl: 'https://x/y.pdf' })).toBe(true);
    });
    it('a price keeps the promise', () => {
      expect(isPromiseDelivery('Alaska white ₹ 120/sqft')).toBe(true);
      expect(isPromiseDelivery('rate 95 rs')).toBe(true);
      expect(isPromiseDelivery('Rate: 85 per sqft')).toBe(true);
      expect(isPromiseDelivery('150/- final')).toBe(true);
    });
    it('a plain text reply or a failed send does not', () => {
      expect(isPromiseDelivery('ok sir 5 min')).toBe(false);
      expect(isPromiseDelivery('Rate bhejta hoon')).toBe(false);
      expect(isPromiseDelivery('', { mediaType: 'image', deliveryStatus: 'failed' })).toBe(false);
    });
  });

  describe('decidePromiseCheck', () => {
    const base = { minutes: 60, promiseAt: PROMISE_AT, hours: HOURS, timezone: TZ, delivered: false, stoppedByLabel: false };

    it('waits until 60 business minutes have passed', () => {
      const d = decidePromiseCheck({ ...base, now: new Date(PROMISE_AT.getTime() + 30 * 60_000) });
      expect(d.action).toBe('wait');
      if (d.action === 'wait') expect(Math.round(d.waitMs / 60_000)).toBe(30);
    });

    it('creates after 60 business minutes with nothing sent', () => {
      expect(decidePromiseCheck({ ...base, now: new Date(PROMISE_AT.getTime() + 61 * 60_000) })).toEqual({ action: 'create' });
    });

    it('counts business minutes only: a 19:30 promise is due next morning', () => {
      const late = new Date('2026-10-31T14:00:00Z'); // 19:30 IST
      const d = decidePromiseCheck({ ...base, promiseAt: late, now: new Date('2026-10-31T15:00:00Z') }); // 20:30 IST
      expect(d.action).toBe('wait');
      if (d.action === 'wait') {
        // 30 business minutes left, from 09:30 IST next day.
        const due = new Date(Date.parse('2026-10-31T15:00:00Z') + d.waitMs);
        expect(due.toISOString()).toBe('2026-11-01T04:30:00.000Z');
      }
    });

    it('skips when media / price was sent, or the chat has a stop label', () => {
      const now = new Date(PROMISE_AT.getTime() + 90 * 60_000);
      expect(decidePromiseCheck({ ...base, now, delivered: true })).toEqual({ action: 'skip', reason: 'delivered' });
      expect(decidePromiseCheck({ ...base, now, stoppedByLabel: true })).toEqual({ action: 'skip', reason: 'stop_label' });
    });
  });

  it('title names the time and the promise', () => {
    expect(promiseTaskTitle(PROMISE_AT, 'abhi bhejta hoon', TZ)).toBe(
      "You promised 'abhi bhejta hoon' at 4:00 PM — nothing sent yet",
    );
  });
});
