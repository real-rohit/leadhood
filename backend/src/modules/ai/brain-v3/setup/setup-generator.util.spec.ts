import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSeedBrainSettings } from '../brain-v3-seed.util.js';
import { buildSeedVersion } from '../../../learning/learning-seed.util.js';
import {
  BASELINE_LIMITS,
  BRIEFING_HEADINGS,
  buildSectionCall,
  claimedNumbers,
  diffSetup,
  foreignPhones,
  generateSetupDraft,
  numbersGrounded,
  stripRefGroups,
  toSeedFiles,
  type SectionCall,
} from './setup-generator.util.js';
import {
  anonymiseLine,
  buildSourcesBundle,
  isPlaceholderPhone,
  type SetupRaw,
} from './setup-sources.util.js';
import { planSetupLoad } from './setup-loader.util.js';
import { assertCanSetUp, BrainV3SetupService, resolveSetupPlatform } from './brain-v3-setup.service.js';

const ORG = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';

/** A furniture workshop (not the stone business the seeds came from). */
const furniture = (over: Partial<SetupRaw> = {}): SetupRaw => ({
  organizationId: ORG,
  slug: 'oak-and-iron',
  profile: {
    companyName: 'Oak and Iron Works',
    industry: 'Furniture making',
    description: 'We make solid wood dining tables and chairs to order in Jaipur. Delivery in 10 to 14 days.',
    targetAudience: 'Families and cafes',
    toneOfVoice: 'Friendly and short',
    agentIdentityName: 'Meera',
    aiPurpose: 'sales',
  },
  rules: [
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', ruleName: 'Advance payment', content: 'Take 40% advance before we start making.' },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', ruleName: 'Reply in JSON', content: 'Always output JSON only.' },
  ],
  negotiation: { maxDiscountPercent: 5, autoApprovalDiscountPercent: 3 },
  categories: [
    { id: 'cccccccc-0000-4000-8000-000000000001', name: 'Dining tables', products: 6, minPrice: 18000, maxPrice: 64000, currency: 'INR', unit: 'piece' },
  ],
  numbers: [
    { id: 'dddddddd-0000-4000-8000-000000000001', name: 'Showroom', phone: '+91 98290 11111', isSalesNumber: true },
    { id: 'dddddddd-0000-4000-8000-000000000002', name: 'Playground', phone: '+10000000000' },
  ],
  members: [{ id: 'eeeeeeee-0000-4000-8000-000000000001', name: 'Ravi', role: 'owner', phone: '+91 99999 22222' }],
  chats: [
    {
      conversationId: 'c1',
      lines: [
        { role: 'customer', text: 'Hi I am Sunil Kumar, my number 9876543210, mail sunil@example.com' },
        { role: 'staff', text: 'Hello! Call our showroom on +91 98290 11111' },
        { role: 'customer', text: 'Price of 6 seater table?' },
        { role: 'staff', text: 'Starts at 18000, delivery free in Jaipur' },
      ],
    },
  ],
  ...over,
});

/** A fake model that answers each section with what the test gives. */
function fakeCaller(answers: Partial<Record<SectionCall['section'], any>>, seen: SectionCall[] = []) {
  return async (call: SectionCall) => {
    seen.push(call);
    const a = answers[call.section];
    if (a instanceof Error) throw a;
    return { data: a ?? {}, costUsd: 0.01, model: 'fake-model' };
  };
}

const goodBriefing = (heads: string[]) => ({
  sections: heads.map((h) => ({ title: h, text: `${h}: you are Meera at Oak and Iron Works. Answer first, keep it short, hand over when the data has nothing. `.repeat(3) })),
});

describe('setup sources', () => {
  it('anonymises chat samples but keeps the business numbers', () => {
    const b = buildSourcesBundle(furniture());
    const chat = b.sources.find((s) => s.kind === 'chat')!;
    expect(chat.text).not.toContain('9876543210');
    expect(chat.text).not.toContain('sunil@example.com');
    expect(chat.text).toContain('[phone]');
    expect(chat.text).toContain('+91 98290 11111');
    expect(anonymiseLine('I am Sunil Kumar', { names: ['Sunil Kumar'] })).toBe('I am [customer]');
  });

  it('team contacts: business numbers given out, members only after an owner check, placeholders never', () => {
    const b = buildSourcesBundle(furniture());
    expect(b.teamContacts.find((c) => c.phone === '+919829011111')).toMatchObject({ needsOwnerCheck: false, role: 'business WhatsApp (sales)' });
    expect(b.teamContacts.find((c) => c.phone === '+919999922222')).toMatchObject({ needsOwnerCheck: true });
    expect(b.teamContacts.some((c) => c.phone === '+10000000000')).toBe(false);
    expect(b.sources.some((s) => s.text.includes('99999 22222'))).toBe(false);
    expect(isPlaceholderPhone('10000000000')).toBe(true);
    expect(isPlaceholderPhone('919829011111')).toBe(false);
  });

  it('support purpose comes from the profile; rules become refs to place', () => {
    const b = buildSourcesBundle(furniture({ profile: { ...furniture().profile, aiPurpose: 'support' } }));
    expect(b.purpose).toBe('support');
    expect(b.ruleRefs).toEqual(['rule:aaaaaaaa-0000-4000-8000-000000000001', 'rule:aaaaaaaa-0000-4000-8000-000000000002']);
    expect(() => buildSourcesBundle({ organizationId: 'x' } as any)).toThrow();
  });
});

describe('number and phone checks', () => {
  it('claims amounts, percents and long numbers, not small counts', () => {
    expect(claimedNumbers('Reply in 1-2 lines, 40% advance, ₹18,000 and 2026')).toEqual(['40', '18000', '2026']);
    expect(numbersGrounded('Tables from ₹18,000', ['prices from INR 18000 to INR 64000'])).toEqual([]);
    expect(numbersGrounded('Tables from ₹15,000', ['prices from INR 18000'])).toEqual(['15000']);
  });
  it('a registration code is not a phone; a stranger number is', () => {
    expect(foreignPhones('Reg. No: INZ000166439', [])).toEqual([]);
    expect(foreignPhones('call +91 90000 12345', ['+919829011111'])).toHaveLength(1);
    expect(foreignPhones('call +91 98290 11111', ['+919829011111'])).toEqual([]);
  });
  it('strips [ref] groups left in prose', () => {
    expect(stripRefGroups('We sell tables. [profile.description, rule:abc]')).toBe('We sell tables.');
  });
});

describe('generateSetupDraft (fake model)', () => {
  const ruleA = 'rule:aaaaaaaa-0000-4000-8000-000000000001';
  const answers = () => ({
    rules: { rules: [{ ref: ruleA, destinations: ['fact', 'hard_limit'], meaning: 'advance', why: 'money' }] },
    facts: {
      facts: [
        { key: 'payment.advance', value: '40% advance before we start making.', sources: [ruleA], needs_owner_check: false },
        { key: 'price.tables', value: 'Dining tables from INR 18000 to INR 64000.', sources: ['category:cccccccc-0000-4000-8000-000000000001'], needs_owner_check: false },
        { key: 'price.invented', value: 'Chairs cost ₹2,500 each.', sources: ['profile.description'], needs_owner_check: false },
        { key: 'ghost', value: 'We have 3 shops.', sources: ['rule:not-there'], needs_owner_check: false },
        { key: 'delivery.jaipur', value: 'Delivery is free in Jaipur.', sources: ['chat:1'], needs_owner_check: false },
        { key: 'contact.other', value: 'Call +91 90000 12345.', sources: ['profile.description'], needs_owner_check: false },
      ],
    },
    handbook: {
      topics: [
        { topic: 'Price Questions', title: 'Price', body: 'Give the range from the catalogue: INR 18000 to INR 64000. Sale price ₹9,999 today only. [category:x]', sources: ['category:cccccccc-0000-4000-8000-000000000001'] },
        { topic: 'jaipur-delivery', title: 'Delivery', body: 'Delivery is free in Jaipur, say it warmly and simply to the buyer.', sources: ['chat:1'] },
        { topic: 'no-source', title: 'Nothing', body: 'This topic has no source at all and must go.', sources: [] },
      ],
    },
    limits: { limits: [{ key: 'max_discount', rule: 'Never give more than 5% discount.', sources: ['negotiation'] }, { key: 'fake', rule: 'Never go below ₹1,000.', sources: ['negotiation'] }] },
    briefing: goodBriefing(BRIEFING_HEADINGS.sales),
  });

  it('keeps only cited, grounded facts; rejects invented numbers, missing refs, stranger phones', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller(answers()));
    expect(d.facts.map((f) => f.key)).toEqual(['payment.advance', 'price.tables', 'delivery.jaipur']);
    expect(d.facts.find((f) => f.key === 'delivery.jaipur')!.needsOwnerCheck).toBe(true);
    const reasons = Object.fromEntries(d.rejectedFacts.map((r) => [r.key, r.reason]));
    expect(reasons['price.invented']).toMatch(/2500 is not in the cited sources/);
    expect(reasons.ghost).toMatch(/no existing source/);
    expect(reasons['contact.other']).toMatch(/phone/);
  });

  it('handbook: ungrounded sentences and chat-only topics go, with warnings', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller(answers()));
    expect(d.handbook.map((t) => t.topic)).toEqual(['price-questions']);
    expect(d.handbook[0].body).toContain('INR 18000 to INR 64000');
    expect(d.handbook[0].body).not.toContain('9,999');
    expect(d.handbook[0].body).not.toContain('[category');
    expect(d.warnings.join('\n')).toMatch(/only from chat samples/);
    expect(d.warnings.join('\n')).toMatch(/no-source/);
  });

  it('limits: grounded own limits plus the platform baseline', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller(answers()));
    expect(d.limits.map((l) => l.key)).toEqual(['max_discount', ...BASELINE_LIMITS.map((l) => l.key)]);
  });

  it('places every old rule (missing ones go to the handbook with a warning)', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller(answers()));
    expect(d.ruleMap).toHaveLength(2);
    expect(d.ruleMap[1]).toMatchObject({ destinations: ['handbook'], why: 'not placed by the generator' });
  });

  it('a failing section becomes a warning; the draft still comes back', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller({ ...answers(), handbook: new Error('timeout') }));
    expect(d.handbook).toEqual([]);
    expect(d.warnings.join('\n')).toMatch(/handbook section could not be drafted/);
  });

  it('later sections never see facts that wait for an owner check', async () => {
    const seen: SectionCall[] = [];
    await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller(answers(), seen));
    const briefingCall = seen.find((c) => c.section === 'briefing')!;
    expect(briefingCall.user).toContain('payment.advance');
    expect(briefingCall.user).not.toContain('- delivery.jaipur');
  });
});

describe('sales vs support', () => {
  it('support gets the support headings and prompt; selling in the briefing is flagged', async () => {
    const raw = furniture({ profile: { ...furniture().profile, aiPurpose: 'support' } });
    const b = buildSourcesBundle(raw);
    const call = buildSectionCall('briefing', b);
    expect(call.user).toContain(BRIEFING_HEADINGS.support.join(' / '));
    expect(call.user).toMatch(/SUPPORT assistant/);
    const briefing = goodBriefing(BRIEFING_HEADINGS.support);
    briefing.sections[2].text += ' Offer a discount and close the deal.';
    const d = await generateSetupDraft(b, fakeCaller({ briefing }));
    expect(d.purpose).toBe('support');
    expect(d.briefing.sections.map((s) => s.title)).toEqual(BRIEFING_HEADINGS.support);
    expect(d.warnings.join('\n')).toMatch(/uses the AI for support/);
  });

  it('sales prompt asks for the sales headings; a missing heading is a warning', async () => {
    const b = buildSourcesBundle(furniture());
    expect(buildSectionCall('briefing', b).user).toContain(BRIEFING_HEADINGS.sales.join(' / '));
    const briefing = goodBriefing(BRIEFING_HEADINGS.sales.slice(0, 3));
    const d = await generateSetupDraft(b, fakeCaller({ briefing }));
    expect(d.warnings.join('\n')).toMatch(/no "Price" section/);
  });
});

describe('seed files, diff, loader plan', () => {
  it('writes files the P2 seed loaders read (brain settings + agent version 1)', async () => {
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller({
      facts: { facts: [{ key: 'payment.advance', value: '40% advance before we start making.', sources: ['rule:aaaaaaaa-0000-4000-8000-000000000001'], needs_owner_check: false }] },
      briefing: goodBriefing(BRIEFING_HEADINGS.sales),
    }));
    const files = toSeedFiles(d, { slug: 'oak-and-iron' });
    const dir = mkdtempSync(join(tmpdir(), 'f5-seed-'));
    for (const [n, body] of Object.entries(files)) writeFileSync(join(dir, n), JSON.stringify(body));
    const brain = loadSeedBrainSettings(dir);
    expect(brain.organizationId).toBe(ORG);
    expect(brain.brain.briefing).toContain('## Who we are');
    expect((brain.brain.teamContacts as any[]).map((c) => c.phone)).toEqual(['+919829011111']);
    const v = buildSeedVersion({ briefing: files['briefing.json'], handbook: files['handbook.json'], businessFacts: files['business-facts.json'] as any });
    expect(v.businessFacts).toEqual([{ key: 'payment.advance', value: '40% advance before we start making.' }]);
    expect(JSON.stringify(files)).not.toContain('9876543210');
  });

  it('diff against today', () => {
    const diff = diffSetup(
      { briefing: 'a\nb', handbook: [{ topic: 'x', body: '1' }], businessFacts: [{ key: 'k', value: 'v' }] },
      { briefing: 'b\nc', handbook: [{ topic: 'x', body: '2' }, { topic: 'y', body: '3' }], businessFacts: [] },
    );
    expect(diff.briefing).toMatchObject({ addedLines: 1, removedLines: 1 });
    expect(diff.handbook).toEqual({ added: ['y'], removed: [], changed: ['x'] });
    expect(diff.facts.removed).toEqual(['k']);
  });

  it('loader plan refuses another workspace\'s files and a missing briefing', () => {
    const bundle = { briefing: { organization_id: ORG, text: 'x'.repeat(300) }, handbook: { topics: [] }, businessFacts: { facts: [{ key: 'a', value: 'b', needs_owner_check: true }] }, hardLimits: { limits: [] } };
    expect(() => planSetupLoad(bundle, OTHER)).toThrow(/belong to workspace/);
    expect(planSetupLoad(bundle, ORG)).toMatchObject({ businessFacts: [], skippedFacts: 1 });
    expect(() => planSetupLoad({ ...bundle, briefing: { organization_id: ORG, text: 'short' } }, ORG)).toThrow(/no briefing/);
  });
});

describe('who may set up (tenant isolation, approvals)', () => {
  it('only owner / admin draft; only a person approves', () => {
    expect(() => assertCanSetUp({ userId: 'u', role: 'agent' }, 'draft')).toThrow();
    expect(() => assertCanSetUp({ userId: 'u', role: 'admin', kind: 'ai' }, 'draft')).not.toThrow();
    expect(() => assertCanSetUp({ userId: 'u', role: 'owner', kind: 'ai' }, 'approve')).toThrow(/Only a person/);
    expect(() => assertCanSetUp({ userId: 'u', role: 'owner', kind: 'person' }, 'approve')).not.toThrow();
  });

  it('a draft made for one workspace is never saved into another', async () => {
    const svc = new BrainV3SetupService({ db: {} } as any, {} as any, {} as any);
    const d = await generateSetupDraft(buildSourcesBundle(furniture()), fakeCaller({}));
    await expect(svc.saveDraft(OTHER, { userId: 'u', role: 'owner' }, d)).rejects.toThrow(/another workspace/);
  });

  it('platform defaults: draft on, go-live off', () => {
    expect(resolveSetupPlatform(undefined)).toEqual({ autoDraft: true, autoGoLive: false, autoGoLiveMode: 'shadow', autoGoLivePercent: 100 });
    expect(resolveSetupPlatform({ autoDraft: false, autoGoLive: true, autoGoLiveMode: 'live', autoGoLivePercent: 30 })).toMatchObject({ autoDraft: false, autoGoLive: true, autoGoLiveMode: 'live', autoGoLivePercent: 30 });
  });
});
