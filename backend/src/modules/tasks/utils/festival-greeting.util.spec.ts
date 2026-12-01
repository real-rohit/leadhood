import {
  greetingBurstItem,
  isFestivalGreetingText,
} from './paused-reply-gate.util.js';
import {
  decideStaleReminder,
  lowSignalReason,
  NO_TASK_LOW_SIGNAL,
} from './stale-reminder-priority.util.js';

// Prod 2026-11-10 (Stone eXpert, lead "Dholpur Vrandaven"): a forwarded Diwali card with this
// caption opened a "Silent — no reply 25h" task and the AI answered it with stock photos.
const DIWALI_SHLOKA_CARD = `शुभम् करोति कल्याणम,
अरोग्यम धन संपदा,
शत्रु-बुद्धि विनाशायः,
दीपःज्योति नमोस्तुते !

आपको एवं आपके परिवार को दीपावली की हार्दिक शुभकामनाएं!
दीपोत्सव के इस पावन पर्व पर माँ लक्ष्मी आपको सुख, शांति, सफलता, समृद्धि, सौहार्द एवं स्वस्थ्य दीर्घायु जीवन व अपार खुशियां प्रदान करे।।🙏🪔🪔
*Shree Vrindawan Stone Industries Sarmathura*

अनिल जिन्दल`;

describe('isFestivalGreetingText (2026-11-10)', () => {
  it.each([
    DIWALI_SHLOKA_CARD,
    'Happy Diwali to you and your family from Sharma Marble House',
    'Wishing you a very Happy Dhanteras! Team Gupta Traders',
    'Diwali ki hardik shubhkamnaye 🪔',
    'Shubh Deepawali',
    'Eid Mubarak bhai jaan',
    'आपको धनतेरस की हार्दिक शुभकामनाएं',
    'सुप्रभात 🙏 जय श्री कृष्ण',
  ])('a wish: %s', (text) => {
    expect(isFestivalGreetingText(text)).toBe(true);
  });

  it.each([
    'Happy Diwali sir, Italian marble ka rate kya hai?',
    'Happy Diwali! 2500 sqft white granite chahiye',
    'Diwali ke baad order final karenge',
    'Shubh Deepawali. Please send the quotation for Alaska Gold',
    'दीपावली के बाद मार्बल का रेट भेजना',
    'Flooring',
    'Kitchen ya Stairs',
    'Price',
    '',
    null,
  ])('not a wish: %s', (text) => {
    expect(isFestivalGreetingText(text)).toBe(false);
  });
});

describe('lowSignalReason — wishes and greeting cards', () => {
  it('a long festival caption under a photo is a festival greeting', () => {
    expect(
      lowSignalReason({
        content: DIWALI_SHLOKA_CARD,
        metadata: { mediaType: 'image' },
      }),
    ).toBe('festival_greeting');
  });

  it('a photo the vision check called a greeting card is a greeting image', () => {
    expect(
      lowSignalReason({
        content: '[Image]',
        metadata: {
          mediaType: 'image',
          pausedReplyImageCheck: 'greeting_or_forward',
        },
      }),
    ).toBe('greeting_image');
    expect(
      lowSignalReason({
        content: '[Image]',
        metadata: { mediaType: 'image', greetingImage: true },
      }),
    ).toBe('greeting_image');
  });

  it('a template button answer is still a real message', () => {
    expect(
      lowSignalReason({
        content: 'Kitchen ya Stairs',
        metadata: { parentMessageId: 'x' },
      }),
    ).toBeNull();
    expect(lowSignalReason({ content: 'Flooring', metadata: {} })).toBeNull();
  });

  it('wishes and greeting cards are in the no-task set; acknowledgements are not', () => {
    expect(NO_TASK_LOW_SIGNAL.has('festival_greeting')).toBe(true);
    expect(NO_TASK_LOW_SIGNAL.has('greeting_image')).toBe(true);
    // "ok" after our "visit kal 11 baje?" is a YES — it must still reach an agent.
    expect(NO_TASK_LOW_SIGNAL.has('acknowledgement')).toBe(false);
  });
});

describe('decideStaleReminder — festival wish gets no task', () => {
  it('skips a chat whose last customer message is a Diwali card caption', () => {
    const d = decideStaleReminder({
      chatLabels: [],
      stopLabels: [],
      lastCustomerMessage: {
        content: DIWALI_SHLOKA_CARD,
        metadata: { mediaType: 'image' },
      },
      answeredAfterCustomer: true,
    });
    expect(d).toEqual({ create: false, reason: 'festival_greeting' });
  });
});

describe('greetingBurstItem — festival caption goes to the vision check', () => {
  it('a card with a wish caption is looked at, not treated as a real message', () => {
    expect(
      greetingBurstItem(DIWALI_SHLOKA_CARD, {
        mediaType: 'image',
        storageKey: 'inbound/x.jpg',
      } as any),
    ).toBe('look');
  });

  it('a photo with a real caption is still real', () => {
    expect(
      greetingBurstItem('Happy Diwali, is slab ka rate?', {
        mediaType: 'image',
        storageKey: 'inbound/x.jpg',
      } as any),
    ).toBe('real');
  });
});
