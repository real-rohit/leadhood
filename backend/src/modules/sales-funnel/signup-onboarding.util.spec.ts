import {
  DEFAULT_SIGNUP_WATCH,
  baselineMilestones,
  buildSnapshot,
  newMilestones,
  parseSignupWatch,
  signupWatchPatch,
  watchTaskReason,
  type LiveState,
  type OnboardingSnapshot,
} from './signup-onboarding.util';

const T0 = new Date('2026-11-12T10:00:00.000Z');
const hours = (h: number) => new Date(T0.getTime() + h * 3_600_000);

const steps = (done: string[]) =>
  [
    { id: 'mcp_connected', title: 'Connect your AI assistant (MCP) — optional', required: false },
    { id: 'company_profile', title: 'Company profile', required: true },
    { id: 'whatsapp_connected', title: 'Connect WhatsApp', required: true },
    { id: 'ai_key', title: 'Add your AI key', required: true },
    { id: 'products', title: 'Products', required: false },
  ].map((s) => ({ ...s, done: done.includes(s.id) }));

const live = (done: string[], over: Partial<LiveState> = {}): LiveState => ({
  steps: steps(done),
  productCount: 0,
  subscriptionStatus: 'trial',
  trialEndsAt: hours(24).toISOString(),
  paid: false,
  ownerLastActiveAt: null,
  signedUpAt: T0.toISOString(),
  ...over,
});

describe('signup onboarding watch', () => {
  it('first snapshot: counts, next required step, baseline, no milestones', () => {
    const s = buildSnapshot(null, live(['company_profile']), T0);
    expect(s).toMatchObject({
      stepsDone: 1,
      stepsTotal: 5,
      requiredDone: 1,
      requiredTotal: 3,
      allRequiredDone: false,
      nextStepId: 'whatsapp_connected',
      whatsappConnected: false,
      aiKeySet: false,
      baselineSteps: 1,
      lastStepAt: T0.toISOString(),
    });
    expect(newMilestones(null, s, DEFAULT_SIGNUP_WATCH, T0)).toEqual([]);
  });

  it('a new step moves lastStepAt and earns first_step + whatsapp once', () => {
    const a = buildSnapshot(null, live(['company_profile']), T0);
    const b = buildSnapshot(a, live(['company_profile', 'whatsapp_connected']), hours(2));
    expect(b.lastStepAt).toBe(hours(2).toISOString());
    expect(newMilestones(a, b, DEFAULT_SIGNUP_WATCH, hours(2))).toEqual(['first_step', 'whatsapp']);
    b.milestones = { first_step: 'x', whatsapp: 'x' };
    const c = buildSnapshot(b, live(['company_profile', 'whatsapp_connected']), hours(3));
    expect(c.lastStepAt).toBe(hours(2).toISOString());
    expect(newMilestones(b, c, DEFAULT_SIGNUP_WATCH, hours(3))).toEqual([]);
  });

  it('all required done → all_done; next step falls to an optional one', () => {
    const a = buildSnapshot(null, live(['company_profile', 'whatsapp_connected']), T0);
    a.milestones = baselineMilestones(a, T0);
    const b = buildSnapshot(a, live(['company_profile', 'whatsapp_connected', 'ai_key']), hours(1));
    expect(b.allRequiredDone).toBe(true);
    expect(b.nextStepId).toBe('mcp_connected');
    expect(newMilestones(a, b, DEFAULT_SIGNUP_WATCH, hours(1))).toEqual(['first_step', 'all_done']);
  });

  it('stuck: no step for stuckHours during a running trial, once per step count', () => {
    const extended = live(['company_profile'], { trialEndsAt: hours(72).toISOString() });
    const s = buildSnapshot(null, extended, T0);
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(23))).toBeNull();
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(25))).toBe('stuck');
    s.tasks.stuck = { at: 'x', taskId: 't', steps: s.stepsDone, trialEndsAt: s.trialEndsAt };
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(30))).toBeNull();
  });

  it('trial ending: under trialEndingHours and unpaid; again only after the trial end moves', () => {
    const s = buildSnapshot(null, live(['company_profile', 'whatsapp_connected', 'ai_key']), T0);
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(17))).toBeNull();
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(19))).toBe('trial_ending');
    expect(newMilestones(s, s, DEFAULT_SIGNUP_WATCH, hours(19))).toContain('trial_ending');
    s.tasks.trial_ending = { at: 'x', taskId: 't', steps: 3, trialEndsAt: s.trialEndsAt };
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(20))).toBeNull();
    s.trialEndsAt = hours(48).toISOString();
    expect(watchTaskReason(s, DEFAULT_SIGNUP_WATCH, hours(43))).toBe('trial_ending');
  });

  it('no task when paid, expired, or the rule is off', () => {
    const paid = buildSnapshot(null, live([], { paid: true }), T0);
    expect(watchTaskReason(paid, DEFAULT_SIGNUP_WATCH, hours(20))).toBeNull();
    const expired = buildSnapshot(null, live([], { subscriptionStatus: 'expired' }), T0);
    expect(watchTaskReason(expired, DEFAULT_SIGNUP_WATCH, hours(20))).toBeNull();
    const s = buildSnapshot(null, live([]), T0);
    expect(watchTaskReason(s, { ...DEFAULT_SIGNUP_WATCH, stuckTaskEnabled: false }, hours(20))).toBeNull();
  });

  it('settings parse with limits; a patch keeps only the fields sent', () => {
    expect(parseSignupWatch(undefined)).toEqual(DEFAULT_SIGNUP_WATCH);
    expect(parseSignupWatch({ stuckHours: 0, trialEndingHours: '500' })).toMatchObject({ stuckHours: 1, trialEndingHours: 72 });
    expect(signupWatchPatch({ stuckTaskEnabled: false })).toEqual({ stuckTaskEnabled: false });
    expect(signupWatchPatch({ stuckHours: 12, other: 1 })).toEqual({ stuckHours: 12 });
  });

  it('carries milestones and tasks forward', () => {
    const prev = { stepsDone: 2, baselineSteps: 1, milestones: { first_step: 'a' }, tasks: { stuck: { at: 'b', taskId: 't', steps: 2, trialEndsAt: null } } } as Partial<OnboardingSnapshot>;
    const s = buildSnapshot(prev, live(['company_profile', 'whatsapp_connected']), T0);
    expect(s.milestones.first_step).toBe('a');
    expect(s.tasks.stuck?.taskId).toBe('t');
    expect(s.baselineSteps).toBe(1);
  });
});
