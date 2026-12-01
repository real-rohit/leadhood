import { Test, TestingModule } from '@nestjs/testing';
import { ValidateService, groundValidateVerdict, countDraftQuestions, draftFiguresAreAuthorized } from './validate.service.js';
import { AiCoreService } from '../ai-core.service.js';

describe('ValidateService', () => {
  let service: ValidateService;
  let aiCore: any;

  beforeEach(async () => {
    aiCore = { generateStructured: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [ValidateService, { provide: AiCoreService, useValue: aiCore }],
    }).compile();
    service = module.get<ValidateService>(ValidateService);
  });

  it('short-circuits to compliant when there are no active rules (no LLM call)', async () => {
    const result = await service.validateReply('org-1', 'Sure, here is the price.', 'what is the price', []);
    expect(result).toEqual({ compliant: true });
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('short-circuits to compliant for a blank reply (no LLM call)', async () => {
    const result = await service.validateReply('org-1', '   ', 'hello', [
      { ruleName: 'Tone', content: 'Always be polite' },
    ]);
    expect(result).toEqual({ compliant: true });
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('calls generateStructured with effortLevel "low" (cheap model) and returns its result', async () => {
    aiCore.generateStructured.mockResolvedValue({
      compliant: false,
      violatedRule: 'No unconfirmed promises',
      reason: 'Promised same-day delivery without confirming stock',
    });

    const result = await service.validateReply(
      'org-1',
      "We'll deliver it today for sure!",
      'when can you deliver',
      [{ ruleName: 'No unconfirmed promises', content: 'Never promise delivery dates without confirming stock' }],
    );

    expect(result).toEqual({
      compliant: false,
      violatedRule: 'No unconfirmed promises',
      reason: 'Promised same-day delivery without confirming stock',
    });
    expect(aiCore.generateStructured).toHaveBeenCalledWith(
      'org-1',
      'validate_reply',
      expect.any(String),
      expect.any(Object),
      undefined,
      'low',
    );
  });

  it('spec #1: gives the judge the verified country line, never asks it to read the phone', async () => {
    aiCore.generateStructured.mockResolvedValue({ compliant: true });
    await service.validateReply(
      'org-1',
      'Fiorito Beige ka rate ₹185/sqft hai.',
      'Fiorito Beige ka rate?',
      [{ ruleName: 'Language Mirror', content: 'Reply in the same language the customer is writing in.' }],
      {
        customerCountry:
          'Customer country: India (system verified, domestic customer — do not re-derive from phone number)',
      },
    );
    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    expect(prompt.startsWith('Customer country: India (system verified')).toBe(true);
    expect(prompt).toContain('never work it out from a phone number');
    expect(prompt).not.toMatch(/918118861668/);
  });

  it('tells the judge the customer type, hedged when provisional, and nothing without a type', async () => {
    aiCore.generateStructured.mockResolvedValue({ compliant: true });
    await service.validateReply('org-1', 'Dealer rate ₹150.', 'rate?', [{ ruleName: 'Tone', content: 'Be polite' }], {
      customerType: { label: 'Dealer', mode: 'sell', provisional: false },
    });
    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    expect(prompt).toContain('Customer type: "Dealer", mode sell.');
    expect(prompt).toContain('A rule written for a different customer type does not apply');
    expect(prompt).not.toContain('likely, not confirmed');

    aiCore.generateStructured.mockClear();
    await service.validateReply('org-1', 'Dealer rate ₹150.', 'rate?', [{ ruleName: 'Tone', content: 'Be polite' }], {
      customerType: { label: 'Dealer', mode: 'sell', provisional: true },
    });
    expect(aiCore.generateStructured.mock.calls[0][2]).toContain('Customer type: "Dealer" (likely, not confirmed), mode sell.');

    aiCore.generateStructured.mockClear();
    await service.validateReply('org-1', 'Hello ji', 'hi', [{ ruleName: 'Tone', content: 'Be polite' }], { customerType: null });
    expect(aiCore.generateStructured.mock.calls[0][2]).not.toContain('Customer type:');
  });

  it('adds no country text when the country is unknown', async () => {
    aiCore.generateStructured.mockResolvedValue({ compliant: true });
    await service.validateReply('org-1', 'Hello ji', 'hi', [{ ruleName: 'Tone', content: 'Be polite' }]);
    expect(aiCore.generateStructured.mock.calls[0][2]).not.toContain('Customer country');
  });

  it('returns compliant + judgeError when the LLM call throws (live path holds the reply)', async () => {
    aiCore.generateStructured.mockRejectedValue(new Error('provider timeout'));

    const result = await service.validateReply('org-1', 'Sure, here is the info.', 'tell me more', [
      { ruleName: 'Tone', content: 'Always be polite' },
    ]);

    expect(result).toEqual({ compliant: true, judgeError: 'provider timeout' });
  });

  it('discards a block whose claimed-missing text is actually in the draft (§10aa Durgesh case)', async () => {
    aiCore.generateStructured.mockResolvedValue({
      compliant: false,
      violatedRule: 'No Generic Address Words',
      reason: "failed to address them as 'Durgesh'",
      missing: 'Durgesh',
    });

    const result = await service.validateReply(
      'org-1',
      'Durgesh, could you please share the name or a photo of the stone you are looking for?',
      'is this stone available? i need in Jaipur. Durgesh  Khatri, Designer.',
      [{ ruleName: 'No Generic Address Words', content: 'Address the customer by name' }],
    );

    expect(result).toEqual({ compliant: true });
  });
});

describe('groundValidateVerdict', () => {
  it('drops a block whose own reason clears the draft (no evidence, nothing missing)', () => {
    const v = {
      compliant: false,
      violatedRule: 'Banned Words',
      reason: 'Draft uses no banned word; checking carefully: draft contains none of quality, guarantee.',
    };
    expect(groundValidateVerdict(v, 'Ji, Alaska White ka rate 171 per sqft hai.')).toEqual({ compliant: true });
    expect(
      groundValidateVerdict({ ...v, reason: 'Draft quotes an exact rate before giving a range.' }, 'Rate 171 hai.'),
    ).toEqual({ ...v, reason: 'Draft quotes an exact rate before giving a range.' });
  });


  const block = (extra: Record<string, string>) => ({
    compliant: false,
    violatedRule: 'Rule',
    reason: 'why',
    ...extra,
  });

  it('discards a block quoting text that is not in the draft (§10u "kya...?" case)', () => {
    const draft =
      'Galala aur Sunny Gold ke liye main team se live stock check karwa leti hoon. Waise aapko ye kis area ke liye chahiye?';
    expect(groundValidateVerdict(block({ evidence: 'kya live stock check karwa leti hoon' }), draft)).toEqual({
      compliant: true,
    });
  });

  it('keeps a block whose evidence really is in the draft (case/whitespace/quote-insensitive)', () => {
    const v = block({ evidence: '“Dear  Customer”' });
    expect(groundValidateVerdict(v, 'Dear customer, we have it in stock.')).toBe(v);
  });

  it('keeps "..."-elided evidence only when every fragment is present', () => {
    const draft = 'For which area, and which city do you need it?';
    const real = block({ evidence: 'which area...which city' });
    expect(groundValidateVerdict(real, draft)).toBe(real);
    expect(groundValidateVerdict(block({ evidence: 'which area...which budget' }), draft)).toEqual({
      compliant: true,
    });
  });

  it('keeps a real omission (missing text absent from the draft)', () => {
    const v = block({ missing: 'Durgesh' });
    expect(groundValidateVerdict(v, 'Could you share a photo of the stone?')).toBe(v);
  });

  it('keeps an uncited block as-is (nothing to disprove)', () => {
    const v = block({});
    expect(groundValidateVerdict(v, 'anything')).toBe(v);
  });

  it('passes compliant verdicts through untouched', () => {
    expect(groundValidateVerdict({ compliant: true }, 'x')).toEqual({ compliant: true });
  });

  describe('name-omission claims with caller context (§10ae)', () => {
    let service: ValidateService;
    let aiCore: any;
    beforeEach(async () => {
      aiCore = { generateStructured: jest.fn() };
      const module: TestingModule = await Test.createTestingModule({
        providers: [ValidateService, { provide: AiCoreService, useValue: aiCore }],
      }).compile();
      service = module.get<ValidateService>(ValidateService);
    });
    const tiles =
      'Tiles ka look limited hota hai aur 8-10 saal mein wear ho jata hai, par natural marble/granite lifetime chalta hai. Dekhna chahoge?';

    it('discards a generic "missing: Name" claim when the name is unknown (real 3.1-flash-lite tiles case)', () => {
      const v = block({ missing: 'Name', violatedRule: 'No Generic Address Words' } as any);
      expect(groundValidateVerdict(v, tiles, { customerName: null })).toEqual({ compliant: true });
    });

    it('discards an uncited "fails to address by name" claim when the name is unknown', () => {
      const v = {
        compliant: false,
        violatedRule: 'No Generic Address Words',
        reason: "The draft fails to address the customer by name as required, even though the name is not yet known.",
      };
      expect(groundValidateVerdict(v, 'Rate se pehle quality aur lot dekh lo.', { customerName: '' })).toEqual({
        compliant: true,
      });
    });

    it('keeps the claim when the name IS known and the draft lacks it', () => {
      const v = block({ missing: "customer's name" });
      expect(groundValidateVerdict(v, 'Could you share a photo of the stone?', { customerName: 'Durgesh Khatri' })).toBe(v);
    });

    it('discards the claim when the known first name is in the draft', () => {
      const v = block({ missing: '[Name] ji' });
      expect(
        groundValidateVerdict(v, 'Durgesh ji, ek photo bhej dijiye.', { customerName: 'Durgesh Khatri' }),
      ).toEqual({ compliant: true });
    });

    it('keeps a cited generic-address violation ("sir") even when the name is unknown', () => {
      const v = block({ evidence: 'Hello sir', reason: 'uses sir instead of a name' });
      expect(groundValidateVerdict(v, 'Hello sir, which stone do you need?', { customerName: null })).toBe(v);
    });

    it('keeps the "Hello Jasper red" block — a real, cited violation (3.1-flash-lite case)', () => {
      const v = block({ evidence: 'Hello Jasper red', reason: "uses the product 'Jasper red' as a name" });
      expect(groundValidateVerdict(v, 'Hello Jasper red! Which area is it for?', { customerName: null })).toBe(v);
    });

    it('without context, name claims behave exactly as before', () => {
      const v = block({ missing: 'Name' });
      expect(groundValidateVerdict(v, tiles)).toBe(v);
    });

    it('validateReply forwards the context to the grounding check', async () => {
      aiCore.generateStructured.mockResolvedValue({
        compliant: false,
        violatedRule: 'No Generic Address Words',
        reason: "fails to include the customer's name",
        missing: 'Name',
      });
      const result = await service.validateReply(
        'org-1',
        tiles,
        'Kya aapke pass tiles b h',
        [{ ruleName: 'No Generic Address Words', content: 'Use the name once known; none if unknown' }],
        { customerName: null },
      );
      expect(result).toEqual({ compliant: true });
    });
  });
});

describe('one-question claims (§10aj)', () => {
  const claim = (reason = 'The draft violates the Strict One Question Per Message rule by combining two questions into one sentence.') => ({
    compliant: false,
    violatedRule: 'Strict One Question Per Message - No Combining',
    reason,
    evidence: '',
  });

  it('discards the real 3.1-flash-lite Durgesh false positive (statement + ONE question)', () => {
    const draft =
      'Durgesh, we have these premium options available for your project in Jaipur, and I can certainly help you with the selection. Are you looking for marble or granite for your current design project?';
    expect(countDraftQuestions(draft)).toBe(1);
    expect(groundValidateVerdict(claim(), draft)).toEqual({ compliant: true });
  });

  it('discards the "statement about rate + one question" false positive', () => {
    const draft =
      'Rate se pehle quality aur lot dekh lo, agar pasand aaye to main best possible rate nikalwa dungi. Waise aapka target rate kya chal raha hai?';
    expect(countDraftQuestions(draft)).toBe(1);
    expect(groundValidateVerdict(claim('combining a statement about quality/rate with a question'), draft)).toEqual({
      compliant: true,
    });
  });

  it.each([
    // The org rule's own WRONG examples — one "?" but two questions.
    'Are you looking for marble or granite, and for which area — flooring, kitchen or staircase?',
    'What is your name and what do you need?',
    'How many sqft and which city?',
    // Two "?" sentences.
    'Which stone do you like? And how many sqft do you need?',
    // Hinglish joined question and Hinglish question without "?".
    'Aapko marble chahiye aur kitna sqft chahiye?',
    'Aapka naam kya hai. Kaunsa stone pasand aaya?',
  ])('keeps the block for a real multi-question draft: %s', (draft) => {
    expect(countDraftQuestions(draft)).toBeGreaterThanOrEqual(2);
    const v = claim();
    expect(groundValidateVerdict(v, draft)).toBe(v);
  });

  it('counts a single choice question ("marble or granite?") as one', () => {
    expect(countDraftQuestions('Are you looking for marble or granite?')).toBe(1);
  });

  it('leaves non-question rules alone', () => {
    const v = { compliant: false, violatedRule: 'EXPERT TONE RULE', reason: 'too long, exceeds 1-2 lines', evidence: '' };
    expect(groundValidateVerdict(v, 'Short statement. One question?')).toBe(v);
  });
});

describe('fabrication claims vs authorized offer facts (§10ak)', () => {
  const facts = '[ACTIVE OFFER] Breccia: 114 × 45 in, 16 mm, 105 slabs. Regular ₹295/sqft, offer ₹245/sqft.';
  const claim = { compliant: false, violatedRule: 'Never Fabricate Data', reason: 'The draft invents a price not from the product database.', evidence: '' };

  it('discards the claim when every figure in the draft is in the offer', () => {
    const draft = 'Breccia ka regular rate ₹295 per sqft hai, aur offer ₹245 hai — 105 slabs available.';
    expect(groundValidateVerdict(claim, draft, { authorizedFacts: facts, customerMessage: 'rate?' })).toEqual({ compliant: true });
  });

  it('keeps the claim when the draft quotes a figure the offer does not have', () => {
    const draft = 'Breccia offer ₹199 per sqft hai.';
    expect(groundValidateVerdict(claim, draft, { authorizedFacts: facts, customerMessage: 'rate?' })).toBe(claim);
  });

  it('keeps the claim when there is no active offer', () => {
    expect(groundValidateVerdict(claim, 'Rate ₹295 hai.', { customerMessage: 'rate?' })).toBe(claim);
  });

  it('needs at least one figure to vouch for (a figure-free draft proves nothing)', () => {
    expect(draftFiguresAreAuthorized('Breccia available hai.', [facts])).toBe(false);
  });

  it('passes the offer into the judge prompt as authorized facts', async () => {
    const aiCore = { generateStructured: jest.fn().mockResolvedValue({ compliant: true }) };
    const svc = new ValidateService(aiCore as any);
    await svc.validateReply('org', 'Rate ₹295 hai.', 'rate?', [{ ruleName: 'Never Fabricate Data', content: 'x' }], { authorizedFacts: facts });
    expect(aiCore.generateStructured.mock.calls[0][2]).toContain('AUTHORIZED BUSINESS FACTS');
    expect(aiCore.generateStructured.mock.calls[0][2]).toContain('offer ₹245/sqft');
  });
});

describe('offer precedence over general rules (§10al)', () => {
  const facts = '[ACTIVE OFFER] Breccia: Do NOT ask customer name, city, company or any qualification. Regular ₹295/sqft, offer ₹245/sqft.';
  const ruleNames = ['Always Push Visit or Video Call', 'No Generic Address Words', 'Single Question Initial Engagement', 'Never Fabricate Data'];
  const ctx = { authorizedFacts: facts, customerMessage: 'Best price kya hai?', ruleNames };
  const correction = 'Breccia Italian Marble ka regular market price ₹295 per sqft hai, lekin immediate booking ke liye hum aapko special offer mein ₹245 per sqft mein de sakte hain. 😊';

  it('passes the real Breccia correction blocked for a missing next step (general-rule omission)', () => {
    const v = {
      compliant: false,
      violatedRule: 'Always Push Visit or Video Call',
      reason: "The draft fails to include a mandatory next step (factory visit or video call) as required by the 'Always Push Visit or Video Call' rule.",
      missing: 'a next step (factory visit or video call offer)',
      evidence: '',
    };
    expect(groundValidateVerdict(v, correction, ctx)).toEqual({ compliant: true });
  });

  it('passes a known-name omission during an offer reply', () => {
    const v = { compliant: false, violatedRule: 'No Generic Address Words', reason: "fails to address the customer as 'Ravi'", missing: 'Ravi', evidence: '' };
    expect(groundValidateVerdict(v, correction, { ...ctx, customerName: 'Ravi Kumar' })).toEqual({ compliant: true });
  });

  it('still blocks the real first draft that broke the brief itself (asked the name, cited)', () => {
    const v = {
      compliant: false,
      violatedRule: 'LANE A — TEMPLATE FAQ PROCESS (HARD)',
      reason: "explicitly forbids asking for the customer's name",
      missing: '',
      evidence: 'Aapka naam kya hai, taaki main aapke liye stock hold karwa sakun?',
    };
    const draft = `${correction} Aapka naam kya hai, taaki main aapke liye stock hold karwa sakun?`;
    expect(groundValidateVerdict(v, draft, ctx)).toBe(v);
  });

  it('still blocks an omission the OFFER requires (rule not among the general rules)', () => {
    const v = { compliant: false, violatedRule: 'Breccia offer brief', reason: 'fails to mention both prices', missing: '₹295', evidence: '' };
    expect(groundValidateVerdict(v, 'Offer ₹245 hai.', ctx)).toBe(v);
  });

  it('still blocks something a general rule forbids the draft to SAY', () => {
    const v = { compliant: false, violatedRule: 'No Generic Address Words', reason: 'uses sir', missing: '', evidence: 'Hello sir' };
    expect(groundValidateVerdict(v, 'Hello sir, offer ₹245 hai.', ctx)).toBe(v);
  });

  it('does nothing without an active offer', () => {
    const v = { compliant: false, violatedRule: 'Always Push Visit or Video Call', reason: 'fails to include a next step', missing: 'next step', evidence: '' };
    expect(groundValidateVerdict(v, 'Offer ₹245 hai.', { customerMessage: 'rate?', ruleNames })).toBe(v);
  });

  it('tells the judge offer instructions override conflicting rules', async () => {
    const aiCore = { generateStructured: jest.fn().mockResolvedValue({ compliant: true }) };
    await new ValidateService(aiCore as any).validateReply('org', correction, 'rate?', [{ ruleName: 'Always Push Visit or Video Call', content: 'x' }], { authorizedFacts: facts });
    expect(aiCore.generateStructured.mock.calls[0][2]).toContain('OVERRIDE conflicting general rules');
  });
});

describe('Hindi vs Hinglish language claims (§10an)', () => {
  const claim = {
    compliant: false,
    violatedRule: 'Language Mirror',
    reason: 'The draft reply violates the Language Mirror rule by responding in Hinglish to a message written in Hindi.',
    evidence: '',
  };

  it('discards the real false positive (both Roman script)', () => {
    expect(
      groundValidateVerdict(claim, 'Namaste! Main Palak, Stone Expert se. Aapka naam jaan sakti hoon? 😊', {
        customerMessage: 'Hello, mujhe ghar ke liye marble chahiye',
      }),
    ).toEqual({ compliant: true });
  });

  it('keeps a real script mismatch (Devanagari customer, Roman draft)', () => {
    expect(
      groundValidateVerdict(claim, 'Aapka naam jaan sakti hoon?', { customerMessage: 'मुझे मार्बल चाहिए' }),
    ).toBe(claim);
  });

  it('leaves English-vs-Hinglish claims alone (same script, undecidable from characters)', () => {
    const v = { ...claim, reason: 'responds in Hinglish to an English message' };
    expect(groundValidateVerdict(v, 'Aapka naam kya hai?', { customerMessage: 'What is the price?' })).toBe(v);
  });
});

describe('price fabrication claims when figures are code-verified (§10ao)', () => {
  const claim = {
    compliant: false,
    violatedRule: 'Never Fabricate Data',
    reason: "The draft violates the 'Never Fabricate Data' rule by inventing a transport cost of ₹55,000 without using real data from product tools.",
    evidence: '',
  };
  const draft = '4000 sqft ka approx 16 ton material banega, truck suitable rahega. Mumbai tak approx transport ₹55,000 lagega.';

  it('discards the real false block on a correct playbook rate', () => {
    expect(groundValidateVerdict(claim, draft, { moneyFiguresVerified: true, customerMessage: 'Mumbai freight?' })).toEqual({ compliant: true });
  });
  it('keeps it when the figures were not verified', () => {
    expect(groundValidateVerdict(claim, draft, { customerMessage: 'Mumbai freight?' })).toBe(claim);
  });
  it('keeps a fabrication claim about a product (no price in it)', () => {
    const v = { ...claim, reason: "Claims 'Morwad' white marble is in stock without product data" };
    expect(groundValidateVerdict(v, 'Humare paas Morwad marble hai.', { moneyFiguresVerified: true, customerMessage: 'white marble?' })).toBe(v);
  });
});

describe('Validate — known info is not invented (§10bd)', () => {
  const known =
    '[WHAT WE ALREADY KNOW]\nSummary so far: Customer Rahul Verma from Jaipur wants Breccia marble for 2000 sqft.';
  const nameClaim = {
    compliant: false,
    violatedRule: 'No Generic Address Words',
    reason: 'Uses a name while Customer Name is Unknown',
    evidence: 'Rahul ji',
  };

  it('clears a block whose cited words come from the summary', () => {
    expect(
      groundValidateVerdict(nameClaim, 'Rahul ji, ye list rate hai.', { knownContext: known }),
    ).toEqual({ compliant: true });
  });

  it('keeps it when the cited name is not known anywhere', () => {
    const v = { ...nameClaim, evidence: 'Suresh ji' };
    expect(groundValidateVerdict(v, 'Suresh ji, ye list rate hai.', { knownContext: known })).toBe(v);
  });

  it('keeps long citations even if every word happens to occur in the summary', () => {
    const v = { ...nameClaim, evidence: 'Rahul Verma wants Breccia marble' };
    expect(
      groundValidateVerdict(v, 'Rahul Verma wants Breccia marble', { knownContext: known }),
    ).toBe(v);
  });
});
