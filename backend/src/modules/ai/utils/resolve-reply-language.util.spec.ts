import {
  inferLanguageFromText,
  isAdPrefillText,
  isShortLatinFragment,
  isLanguageDetectionEscalationReason,
  isKnownReplyLanguage,
  isWeakLanguageSignal,
  resolveReplyLanguage,
} from './resolve-reply-language.util.js';

describe('inferLanguageFromText', () => {
  it('detects Devanagari as hindi', () => {
    expect(inferLanguageFromText('नमस्ते, मार्बल चाहिए')).toBe('hindi');
  });

  it('detects hinglish roman markers', () => {
    expect(inferLanguageFromText('mujhe granite chahiye rate batao')).toBe(
      'hinglish',
    );
    expect(inferLanguageFromText('kya price hai')).toBe('hinglish');
  });

  it('detects clear english', () => {
    expect(inferLanguageFromText('I need marble for my flooring project')).toBe(
      'english',
    );
  });

  it('returns null for weak/placeholder text', () => {
    expect(inferLanguageFromText('[other]')).toBeNull();
    expect(inferLanguageFromText('[Image]')).toBeNull();
    expect(inferLanguageFromText('ok')).toBeNull();
    expect(inferLanguageFromText('👍')).toBeNull();
    expect(isWeakLanguageSignal('[Video]')).toBe(true);
  });
});

describe('resolveReplyLanguage', () => {
  it('keeps known detected languages', () => {
    expect(
      resolveReplyLanguage({ detectedLanguage: 'Hindi', messageText: 'नमस्ते' }),
    ).toMatchObject({ language: 'hindi', source: 'detected', persistLanguage: true });
  });

  it('does not reply english when message is clearly hinglish but LLM said other', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        messageText: 'bhai rate kitna hai marble ka',
      }),
    ).toMatchObject({
      language: 'hinglish',
      source: 'heuristic_message',
      usedFallback: true,
    });
  });

  it('does not reply english when message is hindi but LLM said other', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        messageText: 'मुझे ग्रेनाइट चाहिए',
      }),
    ).toMatchObject({ language: 'hindi', source: 'heuristic_message' });
  });

  it('overrides wrong english detection when text is Devanagari', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        messageText: 'कितना रेट है',
      }),
    ).toMatchObject({ language: 'hindi', source: 'heuristic_message' });
  });

  it('uses last known hinglish for placeholder/other instead of english', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        lastKnownLanguage: 'hinglish',
        messageText: '[Image]',
      }),
    ).toMatchObject({
      language: 'hinglish',
      source: 'last_known',
      persistLanguage: false,
    });
  });

  it('uses history heuristic before defaulting to english', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        messageText: '[other]',
        recentCustomerTexts: ['ok', 'mujhe photo bhejo'],
      }),
    ).toMatchObject({ language: 'hinglish', source: 'heuristic_history' });
  });

  it('falls back to english only as last resort', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        messageText: '[other]',
      }),
    ).toMatchObject({ language: 'english', source: 'default_english' });
  });

  it('rejects other as a known reply language', () => {
    expect(isKnownReplyLanguage('other')).toBe(false);
    expect(isKnownReplyLanguage('english')).toBe(true);
  });
});

describe('resolveReplyLanguage — prod cases 2026-11-03', () => {
  it('answers "Flooring" after Hinglish messages in Hinglish (LLM said english)', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        messageText: 'Flooring',
        recentCustomerTexts: ['Flooring', 'Sab ka alag rate hai ya....', 'Kis range me aayega'],
      }),
    ).toMatchObject({ language: 'hinglish', source: 'heuristic_history', persistLanguage: false });
  });

  it('answers "Flooring" to our Hinglish opener in Hinglish when the customer has no history', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        messageText: 'Flooring',
        recentCustomerTexts: ['Flooring'],
        recentBusinessTexts: [
          'Namaste Tejas ji, sahi options bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye?',
        ],
      }),
    ).toMatchObject({ language: 'hinglish', source: 'chat_language' });
  });

  it('detects Hinglish the old word list missed', () => {
    for (const text of ['Kis range me aayega', 'Price bhi bataie', 'Delivery charge kitna lgygaa']) {
      expect({ text, lang: inferLanguageFromText(text) }).toEqual({ text, lang: 'hinglish' });
    }
    expect(
      resolveReplyLanguage({ detectedLanguage: 'english', messageText: 'Price bhi bataie' }),
    ).toMatchObject({ language: 'hinglish', source: 'heuristic_message' });
  });

  it('does not take the ad prefill as the customer language, nor save it', () => {
    expect(isAdPrefillText('Hello! Can I get more info on this?')).toBe(true);
    expect(isAdPrefillText("I'm interested in this")).toBe(true);
    expect(isAdPrefillText('Can I get more info on the Italian marble price for my villa?')).toBe(false);
    expect(inferLanguageFromText('Hello! Can I get more info on this?')).toBeNull();
    const r = resolveReplyLanguage({
      detectedLanguage: 'english',
      messageText: 'Hello! Can I get more info on this?',
      recentCustomerTexts: ['Hello! Can I get more info on this?'],
    });
    expect(r.persistLanguage).toBe(false);
  });

  it('keeps a short reply in the language the customer already typed ("City jagadhri")', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        lastKnownLanguage: 'english',
        messageText: 'City jagadhri\nPincode 135003',
        recentCustomerTexts: ['Pincode 135003', 'City jagadhri', 'Delivery charge kitna lgygaa', '1200'],
      }),
    ).toMatchObject({ language: 'hinglish', source: 'heuristic_history' });
  });

  it('a prefill in history is skipped, not read as English', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'other',
        messageText: '1200',
        recentCustomerTexts: ['1200', 'Hello! Can I get more info on this?'],
        lastKnownLanguage: 'hinglish',
      }),
    ).toMatchObject({ language: 'hinglish', source: 'last_known' });
  });

  it('an English customer still gets English', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        lastKnownLanguage: 'hinglish',
        messageText: 'Please send me the price list for white marble',
      }),
    ).toMatchObject({ language: 'english', source: 'detected', persistLanguage: true });
  });

  it('Roman Hindi is Hinglish even when the LLM says hindi; Devanagari is Hindi', () => {
    expect(
      resolveReplyLanguage({ detectedLanguage: 'hindi', messageText: 'mujhe granite chahiye' }),
    ).toMatchObject({ language: 'hinglish' });
    expect(
      resolveReplyLanguage({ detectedLanguage: 'hinglish', messageText: 'मुझे ग्रेनाइट चाहिए' }),
    ).toMatchObject({ language: 'hindi' });
    expect(
      resolveReplyLanguage({ detectedLanguage: 'hindi', messageText: '1200' }),
    ).toMatchObject({ language: 'hinglish' });
  });

  it('marks short Latin answers as fragments, not proof of English', () => {
    expect(isShortLatinFragment('Flooring')).toBe(true);
    expect(isShortLatinFragment('Toilet Bathroo')).toBe(true);
    expect(isShortLatinFragment('I need marble for my flooring project')).toBe(false);
    expect(isShortLatinFragment('kitna hai')).toBe(false);
  });
});

describe('resolveReplyLanguage — review 2026-11-04', () => {
  // Export buyer typing only fragments; one Hinglish reply of ours must not decide every next turn.
  it('trusts an english label once the customer has sent 3+ Latin fragments', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        messageText: '40ft container',
        recentCustomerTexts: ['40ft container', 'Black galaxy', 'FOB price?'],
        recentBusinessTexts: ['Ji bilkul, aapko kitna quantity chahiye?'],
      }),
    ).toMatchObject({ language: 'english', source: 'detected', persistLanguage: false });
  });

  it('still follows our Hinglish question for the first fragments', () => {
    expect(
      resolveReplyLanguage({
        detectedLanguage: 'english',
        messageText: 'Flooring',
        recentCustomerTexts: ['Flooring', 'Kitchen'],
        recentBusinessTexts: ['Kis kaam ke liye chahiye?'],
      }),
    ).toMatchObject({ language: 'hinglish', source: 'chat_language' });
  });

  it('a name after a self-introduction is not a Hinglish marker ("I am Lena")', () => {
    expect(inferLanguageFromText('Hi, I am Lena, need marble quote')).toBe('english');
    expect(
      resolveReplyLanguage({ detectedLanguage: 'english', messageText: 'Hi, I am Lena, need marble quote' }),
    ).toMatchObject({ language: 'english', source: 'detected' });
    expect(inferLanguageFromText('My name is Mein, send the price list')).toBe('english');
  });

  it('lena / mein stay Hinglish markers in Hinglish text (prod: "Rent decied kr lena", "15 days bad mein")', () => {
    expect(inferLanguageFromText('Rent decied kr lena')).toBe('hinglish');
    expect(inferLanguageFromText('15 days bad mein')).toBe('hinglish');
    expect(inferLanguageFromText('this is bahut accha')).toBe('hinglish');
  });
});

describe('isLanguageDetectionEscalationReason', () => {
  it('matches the known OTHER-language escalation copy', () => {
    expect(
      isLanguageDetectionEscalationReason(
        "Unable to communicate with the customer to collect their name as their messages are consistently classified as an unidentifiable language ('OTHER'), and the system prevents replying in any other language.",
      ),
    ).toBe(true);
  });

  it('does not match real handoff reasons', () => {
    expect(
      isLanguageDetectionEscalationReason(
        'Customer explicitly asked to speak to a human',
      ),
    ).toBe(false);
  });

  it('2026-11-04 prod: Roman Hindi without old markers is not English; English needs English words', () => {
    expect(inferLanguageFromText('Mahenga nai sir ji sasta vala')).toBe('hinglish');
    expect(inferLanguageFromText('Black galaxy slab')).toBeNull();
    expect(inferLanguageFromText('Can you share the price of black galaxy')).toBe('english');
    expect(inferLanguageFromText('ok ji')).toBeNull();
  });
});
