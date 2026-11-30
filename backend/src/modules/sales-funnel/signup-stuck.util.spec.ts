import { DEFAULT_SIGNUP_WATCH, buildSnapshot, parseSignupWatch, signupWatchPatch, type LiveState } from './signup-onboarding.util';
import {
  dailySummaryCounts,
  dailySummaryText,
  istYesterday,
  stepTaskPlan,
  stepTaskText,
  stuckStepFor,
  usesStepRules,
} from './signup-stuck.util';

const T0 = new Date('2026-11-20T04:30:00.000Z'); // 10:00 India time
const hours = (h: number) => new Date(T0.getTime() + h * 3_600_000);

const steps = (done: string[]) =>
  [
    { id: 'company_profile', title: 'Company profile', required: true },
    { id: 'whatsapp_connected', title: 'Connect WhatsApp', required: true },
    { id: 'products', title: 'Products', required: false },
  ].map((s) => ({ ...s, done: done.includes(s.id) }));

const live = (over: Partial<LiveState> & { done?: string[] } = {}): LiveState => ({
  steps: steps(over.done ?? []),
  productCount: 0,
  subscriptionStatus: 'trial',
  trialEndsAt: null, // trial starts on the first WhatsApp connect
  paid: false,
  ownerLastActiveAt: null,
  signedUpAt: T0.toISOString(),
  popupRequired: true,
  popupDone: false,
  ...over,
});
const snap = (over: Partial<LiveState> & { done?: string[] } = {}, at = T0) => buildSnapshot(null, live(over), at);
const S = DEFAULT_SIGNUP_WATCH;

describe('sign-up step rules', () => {
  it('pop-up not finished: task after 2 hours, not before', () => {
    expect(stuckStepFor(snap(), S, hours(1.9))).toBeNull();
    expect(stuckStepFor(snap(), S, hours(2))).toBe('popup');
  });

  it('pop-up only counts when it was asked at sign-up', () => {
    expect(stuckStepFor(snap({ popupRequired: false }), S, hours(3))).toBeNull();
  });

  it('WhatsApp not connected: task after 24 hours', () => {
    const s = snap({ popupDone: true });
    expect(stuckStepFor(s, S, hours(23))).toBeNull();
    expect(stuckStepFor(s, S, hours(24))).toBe('whatsapp');
  });

  it('no products: task after 48 hours', () => {
    const s = snap({ popupDone: true, done: ['whatsapp_connected'], trialEndsAt: hours(24 * 7).toISOString() });
    expect(stuckStepFor(s, S, hours(47))).toBeNull();
    expect(stuckStepFor(s, S, hours(48))).toBe('products');
    expect(stuckStepFor({ ...s, productCount: 3 }, S, hours(48))).toBeNull();
  });

  it('trial ends in 2 days and not paid wins; nothing once it has ended', () => {
    const s = snap({ popupDone: true, done: ['whatsapp_connected'], trialEndsAt: hours(100).toISOString() });
    expect(stuckStepFor(s, S, hours(51))).toBe('products');
    expect(stuckStepFor(s, S, hours(52))).toBe('trial_end');
    expect(stuckStepFor(s, S, hours(101))).toBeNull();
  });

  it('the earliest unfinished step is where the owner is stuck', () => {
    expect(stuckStepFor(snap(), S, hours(50))).toBe('popup');
  });

  it('paid, locked or switched off: no task', () => {
    expect(stuckStepFor(snap({ paid: true }), S, hours(50))).toBeNull();
    expect(stuckStepFor(snap({ subscriptionStatus: 'active' }), S, hours(50))).toBeNull();
    expect(stuckStepFor(snap({ subscriptionStatus: 'pending_payment' }), S, hours(50))).toBeNull();
    expect(stuckStepFor(snap(), { ...S, stuckTaskEnabled: false }, hours(50))).toBeNull();
  });

  it('thresholds come from the platform setting', () => {
    const custom = parseSignupWatch({ stepPopupHours: 5, stepWhatsappHours: 6 });
    expect(stuckStepFor(snap(), custom, hours(4))).toBeNull();
    expect(stuckStepFor(snap(), custom, hours(5))).toBe('popup');
    expect(stuckStepFor(snap({ popupDone: true }), custom, hours(6))).toBe('whatsapp');
  });

  it('only sign-ups from the cut-over use the step rules (existing sign-ups untouched)', () => {
    const from = hours(0).toISOString();
    expect(usesStepRules(hours(1).toISOString(), from)).toBe(true);
    expect(usesStepRules(hours(-1).toISOString(), from)).toBe(false);
    expect(usesStepRules(hours(1).toISOString(), null)).toBe(false);
    expect(usesStepRules(null, from)).toBe(false);
  });
});

describe('one open task per sign-up', () => {
  const base = { stepTasks: {}, trialEndsAt: null };

  it('opens the first task', () => {
    expect(stepTaskPlan('popup', null, base)).toEqual({ close: null, open: 'popup' });
  });

  it('no duplicate while the same step is open', () => {
    expect(stepTaskPlan('popup', { id: 't1', step: 'popup' }, base)).toEqual({ close: null, open: null });
  });

  it('step changed: closes the old task and opens the next', () => {
    expect(stepTaskPlan('whatsapp', { id: 't1', step: 'popup' }, base)).toEqual({ close: 't1', open: 'whatsapp' });
  });

  it('not stuck any more (step done or paid): closes the open task', () => {
    expect(stepTaskPlan(null, { id: 't1', step: 'products' }, base)).toEqual({ close: 't1', open: null });
  });

  it('a step gets one task: not reopened after the agent closed it', () => {
    const s = { stepTasks: { whatsapp: { at: 'x', taskId: 't1', trialEndsAt: null } }, trialEndsAt: null };
    expect(stepTaskPlan('whatsapp', null, s)).toEqual({ close: null, open: null });
  });

  it('trial step again only when the trial end moved', () => {
    const s = { stepTasks: { trial_end: { at: 'x', taskId: 't1', trialEndsAt: 'A' } }, trialEndsAt: 'A' };
    expect(stepTaskPlan('trial_end', null, s).open).toBeNull();
    expect(stepTaskPlan('trial_end', null, { ...s, trialEndsAt: 'B' }).open).toBe('trial_end');
  });

  it('leaves an older-rules task alone', () => {
    expect(stepTaskPlan('popup', { id: 'old', step: null }, base)).toEqual({ close: null, open: null });
  });
});

describe('task text', () => {
  it('says where the owner is stuck and what to say (English)', () => {
    const t = stepTaskText('whatsapp', 'Shree Marbles', snap({ popupDone: true }), 'english', hours(26));
    expect(t.title).toBe('Shree Marbles: WhatsApp not connected — call and get the QR scanned');
    expect(t.description).toContain('Signed up 1 day ago and WhatsApp is still not connected.');
    expect(t.description).toContain('What to say on the call: "Open Leadhood on your computer');
    expect(t.description).toContain('Pop-up done · WhatsApp not connected · Products: 0');
  });

  it('Hinglish from the task language', () => {
    const t = stepTaskText('products', 'Shree Marbles', snap({ popupDone: true, done: ['whatsapp_connected'] }), 'hinglish', hours(50));
    expect(t.title).toBe('Shree Marbles: Products 0 — catalogue PDF mangwao');
    expect(t.description).toContain('Call par kya bolna hai');
  });

  it('trial text names the end date and time left', () => {
    const s = snap({ popupDone: true, done: ['whatsapp_connected'], trialEndsAt: hours(30).toISOString() });
    const t = stepTaskText('trial_end', 'Shree Marbles', s, 'english', T0);
    expect(t.title).toBe('Shree Marbles: trial ends in 1 day — call to choose a plan');
    expect(t.description).toMatch(/ends on 21 Nov/);
  });
});

describe('settings', () => {
  it('defaults and limits', () => {
    expect(parseSignupWatch(undefined)).toMatchObject({
      stepPopupHours: 2,
      stepWhatsappHours: 24,
      stepProductsHours: 48,
      stepTrialEndHours: 48,
      defaultTelecallerUserId: null,
      dailySummaryEnabled: true,
      dailySummaryHour: 9,
      stepRulesFrom: null,
    });
    expect(parseSignupWatch({ stepPopupHours: 0, dailySummaryHour: 30, defaultTelecallerUserId: 'nope' })).toMatchObject({
      stepPopupHours: 1,
      dailySummaryHour: 23,
      defaultTelecallerUserId: null,
    });
  });

  it('a patch can clear the telecaller but never sets the cut-over', () => {
    expect(signupWatchPatch({ defaultTelecallerUserId: null })).toEqual({ defaultTelecallerUserId: null });
    expect(signupWatchPatch({ stepRulesFrom: '2026-01-01T00:00:00Z', dailySummaryEnabled: false })).toEqual({
      dailySummaryEnabled: false,
    });
  });
});

describe('daily summary', () => {
  it('yesterday in India time', () => {
    const y = istYesterday(new Date('2026-11-21T03:30:00.000Z')); // 09:00 IST on 21 Nov
    expect(y.key).toBe('2026-11-20');
    expect(y.start.toISOString()).toBe('2026-11-19T18:30:00.000Z');
    expect(y.end.toISOString()).toBe('2026-11-20T18:30:00.000Z');
  });

  it('counts yesterday’s sign-ups and stuck sign-ups by step', () => {
    const { start, end } = istYesterday(new Date('2026-11-21T03:30:00.000Z'));
    const c = dailySummaryCounts(
      [
        { signedUpAt: '2026-11-20T05:00:00Z', createdAt: null, onboarding: { popupDone: true, whatsappConnected: true, productCount: 4 } },
        { signedUpAt: '2026-11-20T10:00:00Z', createdAt: null, onboarding: { popupDone: true, stuckStep: 'whatsapp' } },
        { signedUpAt: null, createdAt: '2026-11-20T17:00:00Z', onboarding: { stuckStep: 'popup' } },
        { signedUpAt: '2026-11-19T10:00:00Z', createdAt: null, onboarding: { stuckStep: 'products', whatsappConnected: true } },
        { signedUpAt: '2026-11-15T10:00:00Z', createdAt: null, onboarding: { stuckStep: 'trial_end' } },
        { signedUpAt: '2026-11-15T10:00:00Z', createdAt: null, onboarding: { stuckStep: 'trial_end', paid: true } },
        { signedUpAt: '2026-11-20T19:00:00Z', createdAt: null, onboarding: null }, // today
      ],
      start,
      end,
    );
    expect(c).toEqual({
      newSignups: 3,
      popupDone: 2,
      whatsappConnected: 1,
      productsAdded: 1,
      stuck: { popup: 1, whatsapp: 1, products: 1, trial_end: 1 },
    });
  });

  it('summary text', () => {
    const text = dailySummaryText(
      { newSignups: 3, popupDone: 2, whatsappConnected: 1, productsAdded: 1, stuck: { popup: 1, whatsapp: 1, products: 0, trial_end: 2 } },
      '2026-11-20',
      'english',
    );
    expect(text).toBe(
      [
        '*Leadhood sign-ups — 20 Nov 2026*',
        'New sign-ups: 3\nFinished the pop-up: 2\nWhatsApp connected: 1\nProducts added: 1',
        'Stuck now:\n• Pop-up not finished: 1\n• WhatsApp not connected: 1\n• No products: 0\n• Trial ending, not paid: 2',
      ].join('\n\n'),
    );
    const none = dailySummaryText(
      { newSignups: 0, popupDone: 0, whatsappConnected: 0, productsAdded: 0, stuck: { popup: 0, whatsapp: 0, products: 0, trial_end: 0 } },
      '2026-11-20',
      'hinglish',
    );
    expect(none).toContain('Naye sign-ups: 0');
    expect(none).toContain('Abhi koi atka hua nahi hai.');
  });
});
