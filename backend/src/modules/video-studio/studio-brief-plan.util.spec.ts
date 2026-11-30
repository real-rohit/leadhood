import {
  briefDaySeed,
  briefPlanDueDate,
  briefPlanModeFor,
  briefPlanNextRunAt,
  briefSubjectKey,
  briefSubjectSource,
  canManageBriefPlan,
  dailySourceOf,
  defaultBriefPlan,
  pickBriefSubjects,
  readBriefPlans,
  validateBriefPlanInput,
  type BriefSubject,
} from './studio-brief-plan.util.js';
import { validateSettingsPatch } from './studio-settings.util.js';
import {
  studioFactsText,
  studioScriptUserPrompt,
  type StudioScriptFacts,
} from './studio-script.util.js';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TEAM = '33333333-3333-4333-8333-333333333333';
const PLAN = '44444444-4444-4444-8444-444444444444';
const P1 = '55555555-5555-4555-8555-555555555551';
const P2 = '55555555-5555-4555-8555-555555555552';
const P3 = '55555555-5555-4555-8555-555555555553';
const TZ = 'Asia/Kolkata';

const base = () => defaultBriefPlan({ id: PLAN, createdBy: ME });

describe('brief plan defaults and validation', () => {
  it('starts with the spec defaults, for the creator only', () => {
    const p = base();
    expect(p).toMatchObject({
      enabled: true,
      time: '08:00',
      days: [0, 1, 2, 3, 4, 5, 6],
      count: 2,
      mode: 'on_camera',
      notify: true,
      tone: null,
      language: 'en',
      targetSeconds: 45,
      aspect: '9:16',
      recipients: { userIds: [ME], teamIds: [], workGroupIds: [] },
      createdBy: ME,
    });
    expect(validateBriefPlanInput({}, p).errors).toEqual([]);
  });

  it('takes valid keys, normalises time and days, and keeps keys not sent', () => {
    const v = validateBriefPlanInput(
      {
        name: '  Showroom   team daily ',
        time: '7:05',
        days: [5, 1, 1, 3],
        count: 5,
        mode: 'mixed',
        instructions: ' Short hook in Hinglish. ',
        tone: 'energetic',
        language: 'hinglish',
        focus: { useIdeas: true, productIds: [P1, P1] },
      },
      base(),
    );
    expect(v.errors).toEqual([]);
    expect(v.plan).toMatchObject({
      name: 'Showroom team daily',
      time: '07:05',
      days: [1, 3, 5],
      count: 5,
      mode: 'mixed',
      instructions: 'Short hook in Hinglish.',
      tone: 'energetic',
      language: 'hinglish',
      targetSeconds: 45,
      focus: {
        productIds: [P1],
        categoryIds: [],
        offerIds: [],
        useIdeas: true,
        useNewStock: false,
      },
    });
  });

  it('lists every bad key in plain English', () => {
    const v = validateBriefPlanInput(
      {
        name: '',
        time: '25:00',
        days: [],
        count: 6,
        mode: 'cartoon',
        instructions: 'x'.repeat(2001),
        tone: 'loud',
        language: 'fr',
        targetSeconds: 10,
        aspect: '4:3',
        enabled: 'yes',
        recipients: { userIds: ['nope'] },
        focus: { useIdeas: 1 },
        colour: 'red',
      },
      base(),
    );
    expect(v.errors).toEqual(
      expect.arrayContaining([
        'colour is not a brief plan setting.',
        'name cannot be empty.',
        'time must be HH:mm (24-hour), e.g. 08:00.',
        expect.stringMatching(/^days must be/),
        'count must be a whole number from 1 to 5.',
        expect.stringMatching(/^mode must be one of/),
        'instructions can be up to 2000 characters.',
        expect.stringMatching(/^tone must be one of/),
        expect.stringMatching(/^language must be one of/),
        'targetSeconds must be a whole number from 15 to 120.',
        expect.stringMatching(/^aspect must be one of/),
        'enabled must be true or false.',
        'recipients.userIds must hold valid ids (uuid).',
        'focus.useIdeas must be true or false.',
      ]),
    );
  });

  it('needs at least one recipient, and null tone is the brand tone', () => {
    const v = validateBriefPlanInput(
      { recipients: { userIds: [] }, tone: null },
      base(),
    );
    expect(v.errors).toEqual([
      'Pick at least one member, team or work group for the plan.',
    ]);
    expect(v.plan.tone).toBeNull();
  });

  it('reads saved plans safely: bad keys fall back, plans without an id are dropped', () => {
    const plans = readBriefPlans([
      {
        id: PLAN,
        name: 'Ok',
        count: 9,
        time: 'soon',
        days: [2],
        recipients: { userIds: [ME] },
      },
      { name: 'No id' },
      { id: PLAN, name: 'Duplicate' },
      'junk',
    ]);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({
      id: PLAN,
      name: 'Ok',
      count: 2,
      time: '08:00',
      days: [2],
      recipients: { userIds: [ME], teamIds: [], workGroupIds: [] },
    });
    expect(readBriefPlans(null)).toEqual([]);
  });

  it('refuses brief plans through the Studio settings change', () => {
    const out = validateSettingsPatch({ briefPlans: [], targetSeconds: 30 });
    expect(out.errors[0]).toMatch(/briefPlans/);
    expect(out.patch).toEqual({ targetSeconds: 30 });
  });
});

describe('brief plan permissions', () => {
  it('lets a member manage only a plan whose only recipient is themself', () => {
    const mine = base();
    expect(canManageBriefPlan(mine, { userId: ME, role: 'agent' })).toBe(true);
    expect(canManageBriefPlan(mine, { userId: OTHER, role: 'agent' })).toBe(
      false,
    );
    const team = {
      recipients: { userIds: [ME], teamIds: [TEAM], workGroupIds: [] },
    };
    expect(canManageBriefPlan(team, { userId: ME, role: 'manager' })).toBe(
      false,
    );
    expect(canManageBriefPlan(team, { userId: OTHER, role: 'admin' })).toBe(
      true,
    );
    expect(canManageBriefPlan(team, { userId: OTHER, role: 'owner' })).toBe(
      true,
    );
  });
});

describe('brief plan schedule (org time zone)', () => {
  // 2026-11-11 is a Wednesday (3). 02:00 UTC = 07:30 IST, 02:31 UTC = 08:01 IST.
  const plan = { enabled: true, days: [3], time: '08:00' };

  it('is due once the org-local time has passed on an allowed day', () => {
    expect(briefPlanDueDate(plan, new Date('2026-11-11T02:00:00Z'), TZ)).toBe(
      null,
    );
    expect(briefPlanDueDate(plan, new Date('2026-11-11T02:31:00Z'), TZ)).toBe(
      '2026-11-11',
    );
    expect(briefPlanDueDate(plan, new Date('2026-11-11T17:00:00Z'), TZ)).toBe(
      '2026-11-11',
    );
  });

  it('uses the local day, not the UTC day', () => {
    // 2026-11-11T19:00Z is already Thursday 00:30 in India: not a plan day.
    expect(
      briefPlanDueDate(plan, new Date('2026-11-11T19:00:00Z'), TZ),
    ).toBeNull();
    // In New York it is still Wednesday 14:00 there.
    expect(
      briefPlanDueDate(
        plan,
        new Date('2026-11-11T19:00:00Z'),
        'America/New_York',
      ),
    ).toBe('2026-11-11');
  });

  it('is never due when off or on another day', () => {
    const now = new Date('2026-11-11T05:00:00Z');
    expect(briefPlanDueDate({ ...plan, enabled: false }, now, TZ)).toBeNull();
    expect(briefPlanDueDate({ ...plan, days: [1, 2] }, now, TZ)).toBeNull();
  });

  it('shows the next run', () => {
    expect(
      briefPlanNextRunAt(
        plan,
        new Date('2026-11-11T02:00:00Z'),
        TZ,
      )?.toISOString(),
    ).toBe('2026-11-11T02:30:00.000Z');
    expect(
      briefPlanNextRunAt(
        plan,
        new Date('2026-11-11T03:00:00Z'),
        TZ,
      )?.toISOString(),
    ).toBe('2026-11-18T02:30:00.000Z');
    expect(
      briefPlanNextRunAt({ ...plan, enabled: false }, new Date(), TZ),
    ).toBeNull();
  });

  it('alternates mixed and falls back to on camera when faceless is off', () => {
    expect([0, 1, 2].map((i) => briefPlanModeFor('mixed', i, true))).toEqual([
      'on_camera',
      'faceless',
      'on_camera',
    ]);
    expect(briefPlanModeFor('mixed', 1, false)).toBe('on_camera');
    expect(briefPlanModeFor('faceless', 0, false)).toBe('on_camera');
    expect(briefPlanModeFor('avatar', 3, true)).toBe('avatar');
  });

  it('reads source.daily only when it is well formed', () => {
    expect(
      dailySourceOf({ daily: { planId: PLAN, date: '2026-11-11' } }),
    ).toEqual({ planId: PLAN, date: '2026-11-11' });
    expect(
      dailySourceOf({ daily: { planId: 'x', date: '2026-11-11' } }),
    ).toBeNull();
    expect(dailySourceOf({ daily: '2026-11-11' })).toBeNull();
    expect(dailySourceOf(null)).toBeNull();
  });
});

describe('brief subjects', () => {
  const product = (id: string, title: string): BriefSubject => ({
    key: briefSubjectKey('product', id),
    kind: 'product',
    title,
    productId: id,
  });
  const offer: BriefSubject = {
    key: briefSubjectKey('offer', P3),
    kind: 'offer',
    title: 'Diwali offer',
    offerId: P3,
  };
  const idea: BriefSubject = {
    key: briefSubjectKey('idea', '  Which Marble for Kitchens? '),
    kind: 'idea',
    title: 'Which marble for kitchens?',
    postIdeaId: 'Which marble for kitchens?',
  };
  const all = [product(P1, 'Statuario'), product(P2, 'Onyx'), offer, idea];

  it('takes turns between products, offers and ideas', () => {
    const picked = pickBriefSubjects(all, [], 3, 0).map((s) => s.kind);
    expect(picked).toEqual(['product', 'offer', 'idea']);
    // Another day starts at another kind.
    expect(pickBriefSubjects(all, [], 1, 1)[0].kind).toBe('offer');
  });

  it("avoids the member's recent subjects while fresh ones exist", () => {
    const recent = [briefSubjectKey('product', P1), offer.key];
    const picked = pickBriefSubjects(all, recent, 2, 0);
    expect(picked.map((s) => s.key)).toEqual([
      briefSubjectKey('product', P2),
      idea.key,
    ]);
  });

  it('reuses the least recent subject when fresh ones run out, then general ones', () => {
    const recent = [
      briefSubjectKey('product', P2),
      briefSubjectKey('product', P1),
    ];
    const picked = pickBriefSubjects(
      [product(P1, 'A'), product(P2, 'B')],
      recent,
      3,
    );
    expect(picked.map((s) => s.key)).toEqual([
      briefSubjectKey('product', P1),
      briefSubjectKey('product', P2),
      'general:1',
    ]);
    expect(pickBriefSubjects([], [], 2).map((s) => s.kind)).toEqual([
      'general',
      'general',
    ]);
    expect(pickBriefSubjects(all, [], 0)).toEqual([]);
  });

  it('keys ideas by their title, ignoring case and spaces', () => {
    expect(idea.key).toBe('idea:which marble for kitchens?');
    expect(briefDaySeed('1970-01-03')).toBe(2);
  });

  it("writes the plan's rules into the script source", () => {
    const plan = {
      id: PLAN,
      instructions: 'End with a WhatsApp CTA.',
      tone: 'calm' as const,
      targetSeconds: 30,
    };
    expect(
      briefSubjectSource(product(P1, 'Statuario'), plan, '2026-11-11'),
    ).toEqual({
      productIds: [P1],
      offerId: null,
      postIdeaId: null,
      topic: 'Statuario',
      brief: null,
      targetSeconds: 30,
      instructions: 'End with a WhatsApp CTA.',
      daily: { planId: PLAN, date: '2026-11-11' },
      subject: `product:${P1}`,
      tone: 'calm',
    });
    const general = briefSubjectSource(
      { key: 'general:1', kind: 'general', title: '' },
      { ...plan, tone: null, instructions: '' },
      '2026-11-11',
    );
    expect(general.brief).toBeTruthy();
    expect(general.tone).toBeUndefined();
    expect(general.instructions).toBeNull();
  });
});

describe('script prompt instructions', () => {
  const facts: StudioScriptFacts = {
    business: { name: 'Stone House' },
    products: [],
    topic: 'Kitchen marble',
    instructions: 'Short hook in Hinglish, end with a WhatsApp CTA.',
  };

  it("puts the person's instructions in the prompt and the known facts", () => {
    const prompt = studioScriptUserPrompt(facts, {
      language: 'en',
      targetSeconds: 30,
      aspect: '9:16',
    });
    expect(prompt).toContain('INSTRUCTIONS FROM THE PERSON');
    expect(prompt).toContain('end with a WhatsApp CTA');
    expect(studioFactsText(facts)).toContain('Short hook in Hinglish');
    const without = studioScriptUserPrompt(
      { ...facts, instructions: null },
      { language: 'en', targetSeconds: 30, aspect: '9:16' },
    );
    expect(without).not.toContain('INSTRUCTIONS FROM THE PERSON');
  });
});
