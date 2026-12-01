import {
  applyImageVerdict,
  AWAITING_MEDIA,
  buildInboundImagePrompt,
  cleanIgnoreWords,
  DEFAULT_IGNORE_WORDS,
  resolveIgnoreWords,
  decidePausedReplyTask,
  greetingBurstItem,
  isLowSignalCustomerMessage,
  isPlainAcknowledgement,
  isQuestionOrConfirmAsk,
  hasQuickReplyButton,
  mediaInfoFromMetadata,
  resolveAckTaskOnlyAfterQuestion,
  ACK_WITHOUT_QUESTION,
} from './paused-reply-gate.util.js';

const STOP = ['Type: Junk', 'Invalid Number', 'Not Interested', 'Type: Vendor', 'Supplier', 'VENDOR_PROMOTION'];
const THUMB = 'data:image/jpeg;base64,/9j/AAAA';

describe('isLowSignalCustomerMessage (text)', () => {
  it.each([
    '🙏',
    '🙏🏻😍',
    '👍🏻🙏🏻',
    'Good morning',
    'Good morning ji',
    'Thank you sir',
    'Jai Shri Ram',
    'Radhe Radhe 🙏',
    'Happy Diwali to all',
    'जय श्री राम',
    '',
    null,
  ])('low signal: %p', (msg) => {
    expect(isLowSignalCustomerMessage(msg)).toBe(true);
  });

  it.each([
    'Marble required',
    'P white',
    'Granite',
    'Square feet mein kya size Hai yah Jo aapane bheja Hai',
    'rate?',
    'ye chahiye',
    '5000 sqft',
    'Polish slabs',
    'Okay so what about your order do you still want it?',
    'kal 11 baje call karna',
    // answers to a person's question on a paused chat
    'Ok',
    'ok ji',
    'Yes',
    'No',
    'Haan ji',
    'ji',
    'Done',
    'ठीक है',
    'हाँ जी',
  ])('real message: %p', (msg) => {
    expect(isLowSignalCustomerMessage(msg)).toBe(false);
  });
});

describe('decidePausedReplyTask — text', () => {
  it('"Haan ji" answer → urgent task', () => {
    expect(decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: 'Haan ji' })).toEqual({
      create: true,
      priority: 'urgent',
    });
  });

  it('real text on a paused chat → urgent task', () => {
    expect(
      decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: 'Marble required' }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it('emoji → no task', () => {
    expect(decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: '🙏' }).create).toBe(false);
  });

  it.each(['Type: Junk', 'invalid number', 'Not Interested', 'Type: Vendor', 'VENDOR_PROMOTION'])(
    'stop label %p → no task even for real text',
    (label) => {
      const d = decidePausedReplyTask({
        chatLabels: ['inbox-lead', label],
        stopLabels: STOP,
        lastCustomerMessage: 'Okay so what about your order do you still want it?',
      });
      expect(d.create).toBe(false);
    },
  );

  it('supplier type set to low → low task even on a "Type: Vendor" chat', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: ['Type: Vendor'],
        stopLabels: STOP,
        lastCustomerMessage: 'Burdur beige ka rate bhej raha hoon',
        typeReplyTask: 'low',
      }),
    ).toEqual({ create: true, priority: 'low', reason: 'customer_type_low' });
  });

  it('type set to normal → urgent task even on a stop-labelled chat', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: ['Supplier'],
        stopLabels: STOP,
        lastCustomerMessage: 'New stock aaya hai',
        typeReplyTask: 'normal',
      }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it('type set to off → never a task', () => {
    expect(
      decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: 'Marble required', typeReplyTask: 'off' }),
    ).toEqual({ create: false, reason: 'customer_type_off' });
  });

  it('type set to low still skips a greeting', () => {
    expect(
      decidePausedReplyTask({ chatLabels: ['Type: Vendor'], stopLabels: STOP, lastCustomerMessage: 'Good morning', typeReplyTask: 'low' })
        .create,
    ).toBe(false);
  });

  it('auto (default) keeps the stop label rule', () => {
    expect(
      decidePausedReplyTask({ chatLabels: ['Type: Vendor'], stopLabels: STOP, lastCustomerMessage: 'rate list', typeReplyTask: 'auto' }),
    ).toEqual({ create: false, reason: 'stop_label:Type: Vendor' });
  });

  it('customer type set to ignore → no task', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        pauseReason: 'Customer type is set to ignore — the AI does not reply to this type.',
        lastCustomerMessage: 'Marble required',
      }),
    ).toEqual({ create: false, reason: 'customer_type_ignored' });
  });

  it('no customer message at all (backfill on a template-only chat) → no task', () => {
    expect(
      decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: undefined }).create,
    ).toBe(false);
  });
});

describe('decidePausedReplyTask — media (caption first, then the picture)', () => {
  it('photo with a real caption → task, no image check', () => {
    const d = decidePausedReplyTask({
      chatLabels: [],
      stopLabels: STOP,
      lastCustomerMessage: 'ye wala chahiye 2000 sqft',
      media: { mediaType: 'image', imageRef: THUMB },
    });
    expect(d).toEqual({ create: true, priority: 'urgent' });
  });

  it('photo with no caption → task pending an image check', () => {
    const d = decidePausedReplyTask({
      chatLabels: [],
      stopLabels: STOP,
      lastCustomerMessage: '[Image]',
      media: { mediaType: 'image', imageRef: THUMB },
    });
    expect(d).toEqual({ create: true, priority: 'urgent', needsImageCheck: true });
  });

  it('photo with a greeting caption ("Good morning") still gets looked at', () => {
    const d = decidePausedReplyTask({
      chatLabels: [],
      stopLabels: STOP,
      lastCustomerMessage: 'Good morning',
      media: { mediaType: 'image', imageRef: THUMB },
    });
    expect(d).toMatchObject({ create: true, needsImageCheck: true });
  });

  it('video with a thumbnail → image check on the thumbnail', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: '[Video]',
        media: { mediaType: 'video', imageRef: THUMB },
      }),
    ).toMatchObject({ create: true, needsImageCheck: true });
  });

  it('stored image (after download) → image check from storage', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: '[Image]',
        media: { mediaType: 'image', storageKey: 'inbound/org/conv/x.jpg' },
      }),
    ).toMatchObject({ create: true, needsImageCheck: true });
  });

  it('photo still downloading → wait for the download, then decide', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: '[Image]',
        media: { mediaType: 'image', pending: true },
      }),
    ).toEqual({ create: false, reason: AWAITING_MEDIA });
  });

  it('photo that cannot be looked at (download failed) → task, never dropped', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: '[Image]',
        media: { mediaType: 'image', pending: false },
      }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it.each(['audio', 'document'])('%s with no caption → task (voice note, BOQ, drawing)', (mediaType) => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: `[${mediaType}]`,
        media: { mediaType },
      }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it('sticker → no task', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: '[sticker]',
        media: { mediaType: 'sticker' },
      }).create,
    ).toBe(false);
  });

  it('stop-labelled supplier photo → no task, no image check', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: ['Supplier'],
        stopLabels: STOP,
        lastCustomerMessage: '[Image]',
        media: { mediaType: 'image', imageRef: THUMB },
      }),
    ).toEqual({ create: false, reason: 'stop_label:Supplier' });
  });
});

describe('applyImageVerdict', () => {
  const asked = { create: true as const, priority: 'urgent' as const };

  it('good-morning / god / festival card → no task (Pariyaram Sunil, 27 Oct)', () => {
    expect(applyImageVerdict(asked, 'greeting_or_forward')).toEqual({ create: false, reason: 'greeting_image' });
  });

  it('marble / site photo → task', () => {
    expect(applyImageVerdict(asked, 'work_related')).toMatchObject({ create: true, priority: 'urgent' });
  });

  it('check failed (null) → task', () => {
    expect(applyImageVerdict(asked, null)).toMatchObject({ create: true });
  });

  it('"other" → task (when unsure, a person looks)', () => {
    expect(applyImageVerdict(asked, 'other')).toMatchObject({ create: true });
  });
});

describe('mediaInfoFromMetadata', () => {
  it('image: prefers its stable URL, keeps storage key and pending flag', () => {
    expect(
      mediaInfoFromMetadata({
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/a.jpg',
        thumbnailDataUrl: THUMB,
        storageKey: 'inbound/a.jpg',
        mediaIngestPending: false,
      }),
    ).toEqual({ mediaType: 'image', imageRef: 'https://cdn.example.com/a.jpg', storageKey: 'inbound/a.jpg', pending: false });
  });

  it('video: only the thumbnail is a picture', () => {
    expect(
      mediaInfoFromMetadata({ mediaType: 'video', mediaUrl: 'https://cdn.example.com/v.mp4', thumbnailDataUrl: THUMB, storageKey: 'v.mp4' }),
    ).toEqual({ mediaType: 'video', imageRef: THUMB, storageKey: null, pending: false });
  });

  it('text message → undefined', () => {
    expect(mediaInfoFromMetadata({ messageId: 'x' })).toBeUndefined();
  });
});

describe('buildInboundImagePrompt', () => {
  it('uses the business profile, no industry words of its own', () => {
    const prompt = buildInboundImagePrompt({
      companyName: 'Aqua Bath',
      industry: 'Sanitary ware',
      description: 'Basins, taps, showers and bathroom fittings',
    });
    expect(prompt).toContain('Aqua Bath');
    expect(prompt).toContain('industry: Sanitary ware');
    expect(prompt).toContain('Basins, taps, showers');
    expect(prompt).not.toMatch(/marble|granite|stone|tiles|slab/i);
  });

  it('no profile → still a usable generic prompt', () => {
    const prompt = buildInboundImagePrompt(null);
    expect(prompt).toContain('A customer of a business sent this photo');
    expect(prompt).toContain('greeting_or_forward');
    expect(prompt).not.toMatch(/industry:|What the business does/);
  });

  it('long description is cut', () => {
    expect(buildInboundImagePrompt({ description: 'x'.repeat(5000) }).length).toBeLessThan(2000);
  });
});

describe('org ignore words', () => {
  it('org that adds "ok" → "Ok" makes no task', () => {
    const ignoreWords = resolveIgnoreWords([...DEFAULT_IGNORE_WORDS, 'ok']);
    expect(
      decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: 'Ok', ignoreWords }).create,
    ).toBe(false);
  });

  it('org that removed the greetings → "Good morning" makes a task', () => {
    expect(
      decidePausedReplyTask({
        chatLabels: [],
        stopLabels: STOP,
        lastCustomerMessage: 'Good morning',
        ignoreWords: ['jai', 'shri', 'ram'],
      }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it('empty saved list → only emoji is ignored', () => {
    const ignoreWords = resolveIgnoreWords([]);
    expect(decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: '🙏', ignoreWords }).create).toBe(false);
    expect(
      decidePausedReplyTask({ chatLabels: [], stopLabels: STOP, lastCustomerMessage: 'Good morning', ignoreWords }).create,
    ).toBe(true);
  });

  it('never saved → default list', () => {
    expect(resolveIgnoreWords(undefined)).toEqual([...DEFAULT_IGNORE_WORDS]);
  });

  it('cleans: lowercase, one word per entry, no duplicates', () => {
    expect(cleanIgnoreWords(['Good Morning', 'good', ' Jai-Shri ', '', 5, 'शुभ'])).toEqual([
      'good',
      'morning',
      'jai',
      'shri',
      'शुभ',
    ]);
  });
});

describe('greetingBurstItem (AI-active greeting card check)', () => {
  const img = { mediaType: 'image', imageRef: 'https://cdn.example/x.jpg' };

  it('caption-less photo → look at it', () => {
    expect(greetingBurstItem('[Image]', img)).toBe('look');
    expect(greetingBurstItem('', { mediaType: 'image', storageKey: 'inbound/a.jpg' })).toBe('look');
    expect(greetingBurstItem('[Video]', { mediaType: 'video', imageRef: THUMB })).toBe('look');
  });

  it('greeting-word caption is still only a card → look', () => {
    expect(greetingBurstItem('Good morning ji 🙏', img)).toBe('look');
    expect(greetingBurstItem('शुभ प्रभात', img)).toBe('look');
  });

  it('a real caption, any text message, voice note or unlookable media → real', () => {
    expect(greetingBurstItem('ye chahiye rate?', img)).toBe('real');
    expect(greetingBurstItem('Hi', undefined)).toBe('real');
    expect(greetingBurstItem('[Audio]', { mediaType: 'audio' })).toBe('real');
    expect(greetingBurstItem('[Image]', { mediaType: 'image', pending: true })).toBe('real');
  });

  it('sticker → skip', () => {
    expect(greetingBurstItem('[sticker]', { mediaType: 'sticker' })).toBe('skip');
  });
});

describe('buildInboundImagePrompt — reads the text on the card', () => {
  it('tells the model to read greeting text first', () => {
    const p = buildInboundImagePrompt(null);
    expect(p).toContain('Read the text written on the image first');
    expect(p).toContain('शुभ प्रभात');
  });
});

describe('isQuestionOrConfirmAsk', () => {
  it.each([
    'Kal visit karoge?',
    'Rate bhej du? ',
    'OK?',
    'Shall I send the quotation',
    'Should I book the slot for tomorrow',
    'Can you share the site photo',
    'Please confirm the size',
    'Size confirm kar dijiye',
    'Kya aap kal aa sakte ho',
    'Apna address batao',
    'Kab tak final karoge',
    'आप कब आएंगे?',
    'कृपया साइज़ बताइए',
    'क्या आप कल आ सकते हैं',
    'ऑर्डर कन्फर्म कीजिए',
  ])('asks: %p', (text) => {
    expect(isQuestionOrConfirmAsk(text)).toBe(true);
  });

  it.each([
    'Here is the catalogue.',
    'Rate 120 per sqft hai.',
    'Order confirm ho gaya hai',
    'Thank you for visiting',
    'Photo bhej di hai',
    'हमने रेट भेज दिया है',
    '',
    null,
    'Catalogue: https://ventaiq.si/c/abc?id=42',
    'Photos here www.example.com/p?x=1 dekh lijiye',
    'Thank you, can you believe how fast it was delivered.',
  ])('statement: %p', (text) => {
    expect(isQuestionOrConfirmAsk(text)).toBe(false);
  });

  it('a real "?" next to a link still counts', () => {
    expect(isQuestionOrConfirmAsk('Catalogue https://ventaiq.si/c/abc?id=42 — pasand aaya?')).toBe(true);
  });

  it('"can you" before a request verb counts mid-sentence', () => {
    expect(isQuestionOrConfirmAsk('Good morning sir, can you share the site photo')).toBe(true);
  });
});

describe('isPlainAcknowledgement', () => {
  it.each(['ok', 'Okay', 'ji', 'Ha ji', 'haan', 'yes', 'done 👍', 'theek hai', 'Noted', 'ठीक है', 'हाँ जी'])(
    'ack: %p',
    (text) => {
      expect(isPlainAcknowledgement(text)).toBe(true);
    },
  );

  it.each([
    'ok?',
    'ok 5 baje',
    'ok rate bhejo',
    'Marble required',
    '👍',
    '',
    null,
    'baad mein bataunga',
    'dekh lenge',
    'mil gaya',
    'ok mil gaya',
  ])('not ack: %p', (text) => {
    expect(isPlainAcknowledgement(text)).toBe(false);
  });
});

describe('hasQuickReplyButton', () => {
  it('finds quick replies only', () => {
    expect(hasQuickReplyButton([{ type: 'QUICK_REPLY', text: 'Yes' }])).toBe(true);
    expect(hasQuickReplyButton([{ type: 'quick reply', text: 'Yes' }])).toBe(true);
    expect(hasQuickReplyButton(['Call me'])).toBe(true);
    expect(hasQuickReplyButton([{ type: 'URL', text: 'Catalogue' }])).toBe(false);
    expect(hasQuickReplyButton([])).toBe(false);
    expect(hasQuickReplyButton(undefined)).toBe(false);
  });
});

describe('resolveAckTaskOnlyAfterQuestion', () => {
  it('is on unless switched off', () => {
    expect(resolveAckTaskOnlyAfterQuestion(undefined)).toBe(true);
    expect(resolveAckTaskOnlyAfterQuestion(true)).toBe(true);
    expect(resolveAckTaskOnlyAfterQuestion(false)).toBe(false);
  });
});

describe('decidePausedReplyTask: acknowledgement after question', () => {
  const base = { chatLabels: [], stopLabels: STOP };

  it('ack after our question opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'Ha ji',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Kal visit karoge?' },
      }),
    ).toEqual({ create: true, priority: 'urgent' });
  });

  it('ack after a confirm request (Devanagari) opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ठीक है',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'साइज़ कन्फर्म कीजिए' },
      }).create,
    ).toBe(true);
  });

  it('ack after our statement opens no task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Catalogue bhej diya hai.' },
      }),
    ).toEqual({ create: false, reason: ACK_WITHOUT_QUESTION });
  });

  it('ack with no outbound message at all opens a task (safe side)', () => {
    expect(
      decidePausedReplyTask({ ...base, lastCustomerMessage: 'theek hai', ackTaskOnlyAfterQuestion: true }),
    ).toEqual({ create: true, priority: 'urgent' });
    expect(
      decidePausedReplyTask({ ...base, lastCustomerMessage: 'ok', ackTaskOnlyAfterQuestion: true, lastOutbound: null })
        .create,
    ).toBe(true);
  });

  it('ack after our template / follow-up question opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'yes',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: {
          text: 'Customer received template "visit_reminder":\nShall we book your showroom visit for tomorrow?',
        },
      }).create,
    ).toBe(true);
  });

  it('ack after a template with quick-reply buttons opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Customer received template "new_stock":\nNew Italian marble arrived.', hasQuickReply: true },
      }).create,
    ).toBe(true);
  });

  it('ack after a catalogue link with ?id= opens no task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Catalogue: https://ventaiq.si/c/abc?id=42&ref=wa' },
      }),
    ).toEqual({ create: false, reason: ACK_WITHOUT_QUESTION });
  });

  it('setting off keeps the old rule: ack opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok',
        ackTaskOnlyAfterQuestion: false,
        lastOutbound: { text: 'Catalogue bhej diya hai.' },
      }),
    ).toEqual({ create: true, priority: 'urgent' });
    expect(decidePausedReplyTask({ ...base, lastCustomerMessage: 'ok' }).create).toBe(true);
  });

  it('a real message after a statement still opens a task', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok rate bhejo',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Catalogue bhej diya hai.' },
      }).create,
    ).toBe(true);
  });

  it('a customer "ok?" is a question, not an ack', () => {
    expect(
      decidePausedReplyTask({
        ...base,
        lastCustomerMessage: 'ok?',
        ackTaskOnlyAfterQuestion: true,
        lastOutbound: { text: 'Catalogue bhej diya hai.' },
      }).create,
    ).toBe(true);
  });

  it('a photo with an "ok" caption is judged as media, not as an ack', () => {
    const d = decidePausedReplyTask({
      ...base,
      lastCustomerMessage: 'ok',
      media: { mediaType: 'audio' },
      ackTaskOnlyAfterQuestion: true,
      lastOutbound: { text: 'Catalogue bhej diya hai.' },
    });
    expect(d.create).toBe(true);
  });
});
