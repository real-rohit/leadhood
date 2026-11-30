import {
  bannedTermsFromRules,
  findBannedTerms,
  findUnkeepablePromise,
  followupRulesPromptBlock,
} from '../utils/followup-rule-guard.util.js';
import {
  FollowupRuleGuardService,
  cleanRewrite,
} from '../followup-rule-guard.service.js';

// The org's live rule (17 Oct 2026), shortened.
const BANNED_RULE = {
  ruleName: 'Banned Words - Quality, Guarantee, Chemical Free, Chunna, Ongole',
  content:
    'Never write these words in any customer reply, in any form or language: "quality" — including "high-quality", "best quality", "premium quality" (say "7 step inspection" or "jaanch" instead, or just drop the word); "guarantee" / "guaranteed" / "100% strong"; "chemical free" / "chemical-free"; "chunna" / "chunne" / "chuno" (say "select" instead); "Ongole". Brand name for customers is "Stone Expert" (IndiaMART leads may use "Shree Ram Stones").',
};
const OTHER_RULE = {
  ruleName: 'Language Mirror',
  content: 'Reply in the language the customer uses. Say "ji" politely.',
};

describe('bannedTermsFromRules', () => {
  const terms = bannedTermsFromRules([BANNED_RULE, OTHER_RULE]);

  it('reads the list from the rule name and the quoted forms from its text', () => {
    expect(terms).toEqual(
      expect.arrayContaining([
        'Quality',
        'Guarantee',
        'Chemical Free',
        'Chunna',
        'Ongole',
        'guaranteed',
        'chemical-free',
        'chunne',
        'chuno',
      ]),
    );
  });

  it('never bans the replacements the rule suggests, or words from other rules', () => {
    const lower = terms.map((t) => t.toLowerCase());
    for (const ok of [
      '7 step inspection',
      'jaanch',
      'select',
      'stone expert',
      'shree ram stones',
      'ji',
    ]) {
      expect(lower).not.toContain(ok);
    }
  });

  it('an org without a banned-words rule bans nothing', () => {
    expect(bannedTermsFromRules([OTHER_RULE])).toEqual([]);
  });
});

describe('findBannedTerms', () => {
  const terms = bannedTermsFromRules([BANNED_RULE]);

  it('catches the URBAN STONES nurture bridge text (17 Oct)', () => {
    expect(
      findBannedTerms(
        'Hi — we have similar high-quality slabs in stock, want photos?',
        terms,
      ),
    ).toContain('Quality');
  });

  it('catches other forms and languages, whole words only', () => {
    expect(findBannedTerms('100% guaranteed finish', terms)).toContain(
      'guaranteed',
    );
    expect(findBannedTerms('Ye chemical-free hai', terms)).toEqual(
      expect.arrayContaining(['Chemical Free']),
    );
    expect(findBannedTerms('Aap slab chuno', terms)).toContain('chuno');
    expect(findBannedTerms('Qualified team, Ongoleish', terms)).toEqual([]);
  });
});

describe('findUnkeepablePromise', () => {
  it('catches the Safety net promise to Bhupesh (17 Oct)', () => {
    expect(
      findUnkeepablePromise(
        'I will update you if I find a suitable connection.',
      ),
    ).toMatch(/I will update/i);
  });

  it('catches English and Hinglish promises of a later action', () => {
    for (const t of [
      "We'll let you know once new lots arrive.",
      'We will call you tomorrow.',
      'Naya stock aate hi bata denge.',
      'Main aapko update kar dunga.',
      'As soon as we get the rates, I will share them.',
    ]) {
      expect(findUnkeepablePromise(t)).not.toBeNull();
    }
  });

  it('leaves questions and plain check-ins alone', () => {
    for (const t of [
      'Hi! Just checking in — did you have any questions I can help with?',
      'Kya main aapko photos bhej doon?',
      'Kya aapko call kar dein?',
      "I'll share photos if you tell me the size?",
      'Alaska Gold ke naye lots aaye hain, dekhna chahenge?',
    ]) {
      expect(findUnkeepablePromise(t)).toBeNull();
    }
  });
});

describe('followupRulesPromptBlock', () => {
  it('names the banned words and forbids promises', () => {
    const block = followupRulesPromptBlock(['Quality', 'Ongole']);
    expect(block).toContain('Quality, Ongole');
    expect(block).toMatch(/never promise/i);
  });
});

describe('FollowupRuleGuardService.enforce', () => {
  const make = (rewrite: string | Error) => {
    const s: any = Object.create(FollowupRuleGuardService.prototype);
    s.logger = { log: jest.fn(), warn: jest.fn() };
    s.bannedTerms = jest
      .fn()
      .mockResolvedValue(bannedTermsFromRules([BANNED_RULE]));
    s.aiCore = {
      generateText:
        rewrite instanceof Error
          ? jest.fn().mockRejectedValue(rewrite)
          : jest.fn().mockResolvedValue({ text: rewrite }),
    };
    return s;
  };
  const base = {
    organizationId: 'org',
    fallback: 'Hi! Just checking in?',
    context: 't',
  };

  it('a clean text is sent as-is, without an AI call', async () => {
    const s = make('unused');
    const r = await s.enforce({
      ...base,
      text: 'Naye lots aaye hain, dekhna chahenge?',
    });
    expect(r).toEqual(
      expect.objectContaining({
        outcome: 'ok',
        text: 'Naye lots aaye hain, dekhna chahenge?',
      }),
    );
    expect(s.aiCore.generateText).not.toHaveBeenCalled();
  });

  it('a banned word is rewritten once', async () => {
    const s = make('"Similar slabs are in stock, want photos?"');
    const r = await s.enforce({
      ...base,
      text: 'Similar high-quality slabs are in stock, want photos?',
    });
    expect(r.outcome).toBe('rewritten');
    expect(r.text).toBe('Similar slabs are in stock, want photos?');
    expect(r.issues.bannedTerms).toContain('Quality');
  });

  it('a rewrite that still breaks the rules, or fails, sends the fallback', async () => {
    const bad = make('Best quality slabs, I will update you.');
    expect(
      (await bad.enforce({ ...base, text: 'I will update you soon.' })).text,
    ).toBe(base.fallback);
    const down = make(new Error('provider down'));
    const r = await down.enforce({ ...base, text: 'I will update you soon.' });
    expect(r).toEqual(
      expect.objectContaining({ outcome: 'fallback', text: base.fallback }),
    );
  });
});

describe('cleanRewrite', () => {
  it('strips quotes and a {"message"} wrapper', () => {
    expect(cleanRewrite('"Hello ji"')).toBe('Hello ji');
    expect(cleanRewrite('{"message":"Hello ji","images":[]}')).toBe('Hello ji');
    expect(cleanRewrite('')).toBeNull();
  });
});
