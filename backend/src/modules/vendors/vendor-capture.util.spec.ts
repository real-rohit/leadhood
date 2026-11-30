import {
  capturedOfferingNotes,
  normalizeCapturedPhone,
} from './vendor-capture.util.js';

describe('normalizeCapturedPhone', () => {
  it.each([
    ['+212642649243', 'Morocco', '+212642649243'],
    ['+84-906270168', 'Viet Nam', '+84906270168'],
    ['0030-2510 611 679', 'Greece', '+302510611679'],
    ['90-2524000045', 'Turkey', '+902524000045'],
    ['0086-18030089880', 'China', '+8618030089880'],
    ['+90 5441480640', 'Turkey', '+905441480640'],
    ['91-9602257224', 'India', '+919602257224'],
    ['9116354235', 'India', '+919116354235'],
    ['0532 123 45 67', 'Turkey', '+905321234567'],
    ['216-94107536', 'Tunisia', '+21694107536'],
  ])('%s (%s) → %s', (raw, country, want) => {
    expect(normalizeCapturedPhone(raw, country)).toBe(want);
  });

  it('rejects junk', () => {
    expect(normalizeCapturedPhone('', 'India')).toBeNull();
    expect(normalizeCapturedPhone('call us', 'India')).toBeNull();
    expect(normalizeCapturedPhone('12345', null)).toBeNull();
  });

  it('keeps an unknown country number as given', () => {
    expect(normalizeCapturedPhone('+47 123 45 678', 'Norway')).toBe(
      '+4712345678',
    );
  });
});

describe('capturedOfferingNotes', () => {
  it('keeps the full price text, min order and link', () => {
    expect(
      capturedOfferingNotes(
        {
          name: 'Sky Black',
          price: '$250 - $260 / Tons',
          minOrder: '20 Tons',
          url: 'https://x/p',
        },
        'StoneContact',
      ),
    ).toBe(
      'Listed price: $250 - $260 / Tons · Min order: 20 Tons · StoneContact: https://x/p',
    );
    expect(capturedOfferingNotes({ name: 'X' }, 'StoneContact')).toBeNull();
  });
});
