import {
  CATALOG_SEARCH_REQUIRED_RETRY_PROMPT,
  capOutboundImagesOnePerProduct,
  findPromptScaffoldLeak,
  looksLikeInternalReasoningLeak,
  collectProductImagesForOutbound,
  isProductUnavailableEscalationReason,
  messageDeniesCatalogAvailability,
  normalizeAiReplyText,
  shouldAutoAttachSearchImages,
  shouldForceCatalogSearchRetry,
  stripJsonStructureLeakFromMessage,
} from './normalize-ai-reply.util.js';

describe('normalizeAiReplyText', () => {
  it('parses clean JSON with top-level images', () => {
    const raw = JSON.stringify({
      message: 'Yeh dekhiye Alaska White.',
      images: [
        {
          url: 'https://easystone.co.in/a.jpg',
          caption: 'Alaska White',
        },
      ],
      documents: [],
      resolvedObjections: [],
    });

    const result = normalizeAiReplyText(raw);
    expect(result.message).toBe('Yeh dekhiye Alaska White.');
    expect(result.images).toHaveLength(1);
    expect(result.images[0].url).toContain('easystone');
    expect(result.recovered).toBe(false);
  });

  it('recovers prose + trailing JSON dual-format (Ankit playground case)', () => {
    const prose = `Ankit ji, theek hai, aapko Alaska Granite hi chahiye. Yeh dekhiye kuch options:

Alaska White (Block 458) - ₹227/sqft.

Aapko inmein se kaunsa pasand aa raha hai, Ankit ji?`;
    const trailing = JSON.stringify({
      message: prose,
      images: [
        {
          url: 'https://easystone.co.in//public/uploads/169883907671.jpg',
          caption: 'Alaska White (Block 458)',
        },
        {
          url: 'https://easystone.co.in//public/uploads/170555543097.jpg',
          caption: 'Alaska Gold (Block 5/714 A)',
        },
      ],
      resolvedObjections: [],
    });
    const raw = `${prose}\n${trailing}`;

    const result = normalizeAiReplyText(raw);
    expect(result.message).toContain('Alaska Granite hi chahiye');
    expect(result.message).not.toContain('"images"');
    expect(result.message).not.toContain('easystone.co.in');
    expect(result.images).toHaveLength(2);
    expect(result.recovered).toBe(true);
  });

  it('hoists images when nested JSON is inside message field', () => {
    const human =
      'जी, लाइट कलर में हमारे पास इटालियन मार्बल में कुछ अच्छे ऑप्शंस हैं।\n\nयह देखिए, लाइट एम्परडोर मार्बल:';
    const nested = JSON.stringify({
      message: human.replace(/\n\n/g, ' '),
      images: [
        {
          url: 'https://easystone.co.in//public/uploads/171707484492.jpg',
          caption: 'Light Emperador Italian Marble',
        },
      ],
      resolvedObjections: [],
    });
    const outer = JSON.stringify({
      message: `${human}\n${nested}`,
      images: [],
      documents: [],
    });

    const result = normalizeAiReplyText(outer);
    expect(result.message).toContain('लाइट एम्परडोर');
    expect(result.message).not.toContain('"images"');
    expect(result.images).toHaveLength(1);
    expect(result.recovered).toBe(true);
  });

  it('strips Maguram-style images/documents leak inside message', () => {
    const raw =
      '{"message":"Hiii Shravan Choudhary ji,\\n\\nAapka business kis type ka hai — jaise contractor, builder, ya dealer?\\",\\"images\\":[],\\"documents\\":[]}","images":[],"documents":[]}';

    const result = normalizeAiReplyText(raw);
    expect(result.message).toBe(
      'Hiii Shravan Choudhary ji,\n\nAapka business kis type ka hai — jaise contractor, builder, ya dealer?',
    );
    expect(result.message).not.toContain('images');
    expect(result.recovered).toBe(true);
  });

  it('returns plain prose when there is no JSON', () => {
    const result = normalizeAiReplyText('Hi Ankit, marble chahiye ya granite?');
    expect(result.message).toBe('Hi Ankit, marble chahiye ya granite?');
    expect(result.images).toEqual([]);
    expect(result.recovered).toBe(false);
  });
});

describe('stripJsonStructureLeakFromMessage', () => {
  it('strips documents object leak variant', () => {
    expect(
      stripJsonStructureLeakFromMessage(
        'Hello ji?","images":[],"documents":{}}',
      ),
    ).toBe('Hello ji?');
  });

  it('strips nested duplicate {"message": JSON glued into message', () => {
    expect(
      stripJsonStructureLeakFromMessage(
        'Hello! Similar options for you. May I know your name?\n{"message":"Hello! Similar options for you. May I know your name?',
      ),
    ).toBe('Hello! Similar options for you. May I know your name?');
  });
});

describe('normalizeAiReplyText nested + invalid escapes', () => {
  it('parses payload with invalid \\\' escapes and strips nested message JSON', () => {
    const raw =
      '{"message":"Hello! I see you\'ve shared an image. May I know your name?\\n{\\"message\\":\\"Hello! I\\\\\'m Palak. May I know your name?","images":[{"url":"https://easystone.co.in/a.jpg","caption":"Cosmos"}],"documents":[]}';
    const result = normalizeAiReplyText(raw);
    expect(result.message).toContain('shared an image');
    expect(result.message).not.toContain('{"message"');
    expect(result.images.length).toBeGreaterThanOrEqual(1);
    expect(result.recovered).toBe(true);
  });
});

describe('collectProductImagesForOutbound', () => {
  it('takes one primary photo per product (not every angle)', () => {
    const images = collectProductImagesForOutbound(
      [
        {
          name: 'Alaska Granite - Block 682',
          images: [
            'https://easystone.co.in/a.jpg',
            'https://easystone.co.in/b.jpg',
          ],
        },
        {
          name: 'Other',
          images: ['https://easystone.co.in/c.jpg'],
        },
      ],
      5,
    );
    expect(images).toHaveLength(2);
    expect(images[0]).toEqual({
      url: 'https://easystone.co.in/a.jpg',
      caption: 'Alaska Granite - Block 682',
    });
    expect(images[1].url).toContain('c.jpg');
  });

  it('falls back to video only when product has no photo', () => {
    const media = collectProductImagesForOutbound(
      [
        {
          name: 'Alaska',
          images: [],
          videos: ['https://cdn.example.com/a.mp4'],
        },
        {
          name: 'WithPhoto',
          images: ['https://cdn.example.com/b.jpg'],
          videos: ['https://cdn.example.com/b.mp4'],
        },
      ],
      5,
    );
    expect(media).toEqual([
      { url: 'https://cdn.example.com/a.mp4', caption: 'Alaska' },
      { url: 'https://cdn.example.com/b.jpg', caption: 'WithPhoto' },
    ]);
  });

  it('caps at max products with one photo each', () => {
    const images = collectProductImagesForOutbound(
      [
        {
          name: 'A',
          images: ['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg'],
        },
        {
          name: 'B',
          images: ['https://x/4.jpg', 'https://x/5.jpg', 'https://x/6.jpg'],
        },
        {
          name: 'C',
          images: ['https://x/7.jpg'],
        },
        {
          name: 'D',
          images: ['https://x/8.jpg'],
        },
      ],
      3,
    );
    expect(images).toHaveLength(3);
    expect(images.map((i) => i.url)).toEqual([
      'https://x/1.jpg',
      'https://x/4.jpg',
      'https://x/7.jpg',
    ]);
  });
});

describe('capOutboundImagesOnePerProduct', () => {
  it('keeps first image per caption and max 3', () => {
    const capped = capOutboundImagesOnePerProduct(
      [
        { url: 'https://x/a1.jpg', caption: 'Statuario' },
        { url: 'https://x/a2.jpg', caption: 'Statuario' },
        { url: 'https://x/b1.jpg', caption: 'Patagonia' },
        { url: 'https://x/c1.jpg', caption: 'Cosmos' },
        { url: 'https://x/d1.jpg', caption: 'Other' },
      ],
      3,
    );
    expect(capped).toEqual([
      { url: 'https://x/a1.jpg', caption: 'Statuario' },
      { url: 'https://x/b1.jpg', caption: 'Patagonia' },
      { url: 'https://x/c1.jpg', caption: 'Cosmos' },
    ]);
  });
});

describe('messageDeniesCatalogAvailability', () => {
  it('detects English and Hinglish denials', () => {
    expect(
      messageDeniesCatalogAvailability(
        'System mein naya photo nahi mil raha hai',
      ),
    ).toBe(true);
    expect(
      messageDeniesCatalogAvailability("Couldn't find that product"),
    ).toBe(true);
    expect(
      messageDeniesCatalogAvailability(
        'Agora Beige, Galala ya Sunny Gold nahi hai. Aapko Agora Beige ke baare mein aur jaanna hai?',
      ),
    ).toBe(true);
    expect(
      messageDeniesCatalogAvailability(
        "Hi! Regarding Galala ya Sunny Gold, we don't have that.",
      ),
    ).toBe(true);
    expect(
      messageDeniesCatalogAvailability('Yeh Lasa White hai, photo dekh lo'),
    ).toBe(false);
  });
});

describe('shouldForceCatalogSearchRetry', () => {
  it('forces retry when denial without search', () => {
    expect(
      shouldForceCatalogSearchRetry({
        replyMessage: 'Galala nahi hai',
        searchProductsCalled: false,
        matchMode: null,
      }),
    ).toBe(true);
  });

  it('forces retry when denial after exact/similar hits', () => {
    expect(
      shouldForceCatalogSearchRetry({
        replyMessage: "we don't have that",
        searchProductsCalled: true,
        matchMode: 'exact',
      }),
    ).toBe(true);
    expect(
      shouldForceCatalogSearchRetry({
        replyMessage: 'Photo nahi mil raha',
        searchProductsCalled: true,
        matchMode: 'similar',
      }),
    ).toBe(true);
  });

  it('allows honest empty-search denial', () => {
    expect(
      shouldForceCatalogSearchRetry({
        replyMessage: 'Galala stock mein nahi hai',
        searchProductsCalled: true,
        matchMode: 'empty',
      }),
    ).toBe(false);
  });

  it('ignores non-denial replies', () => {
    expect(
      shouldForceCatalogSearchRetry({
        replyMessage: 'Yeh Baige galala hai, rate 210/sqft',
        searchProductsCalled: false,
        matchMode: null,
      }),
    ).toBe(false);
  });
});

describe('isProductUnavailableEscalationReason', () => {
  it('detects product-missing escalation reasons', () => {
    expect(
      isProductUnavailableEscalationReason('Customer asked for Galala which we do not have'),
    ).toBe(true);
    expect(
      isProductUnavailableEscalationReason('Product not found in catalog'),
    ).toBe(true);
    expect(
      isProductUnavailableEscalationReason('Customer wants to speak to a human'),
    ).toBe(false);
  });
});

describe('shouldAutoAttachSearchImages', () => {
  it('attaches only for exact/similar with non-denial reply', () => {
    expect(
      shouldAutoAttachSearchImages({
        matchMode: 'exact',
        replyMessage: 'Yeh Lasa White hai',
        searchImageCount: 2,
        alreadyHasImages: false,
      }),
    ).toBe(true);
    expect(
      shouldAutoAttachSearchImages({
        matchMode: 'similar',
        replyMessage: 'Close options',
        searchImageCount: 1,
        alreadyHasImages: false,
      }),
    ).toBe(true);
  });

  it('never attaches on empty or denial text', () => {
    expect(
      shouldAutoAttachSearchImages({
        matchMode: 'empty',
        replyMessage: 'Checking with team',
        searchImageCount: 3,
        alreadyHasImages: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoAttachSearchImages({
        matchMode: 'exact',
        replyMessage: 'Photo nahi mil raha',
        searchImageCount: 3,
        alreadyHasImages: false,
      }),
    ).toBe(false);
  });
});

describe('prompt scaffold leak (30 Oct 2026 SYSTEM_ALERT incident)', () => {
  const banner = (note: string) =>
    `[SYSTEM_ALERT: Internal CRM Event]\n--------------------------------------------------\nCRITICAL CONTEXT: ${note}\nCRITICAL DIRECTION: Use the above context to answer the user message below. Do not disclose the system note directly to the customer unless requested.\n--------------------------------------------------`;
  const leaked = banner(CATALOG_SEARCH_REQUIRED_RETRY_PROMPT) + banner(CATALOG_SEARCH_REQUIRED_RETRY_PROMPT);

  it('flags the exact message that reached the customer', () => {
    expect(findPromptScaffoldLeak(leaked)).not.toBeNull();
    expect(looksLikeInternalReasoningLeak(leaked)).toBe(true);
  });

  it('blanks a JSON reply whose message is the leaked banner (loop retries instead of sending)', () => {
    const raw = JSON.stringify({
      message: leaked,
      images: [{ url: 'https://x/k-red.jpg', caption: 'K RED GRANITE' }],
      documents: [],
    });
    const out = normalizeAiReplyText(raw);
    expect(out.message).toBe('');
    expect(out.recovered).toBe(true);
  });

  it.each([
    'CATALOG GUARD: You claimed a product is unavailable',
    'CRITICAL CONTEXT: something',
    'Main abhi search_products se dekhti hoon',
    'matchMode empty aaya',
    '[CUSTOMER_MESSAGE] "Rate ?"',
    'I will escalate_to_human now',
  ])('flags scaffold text: %s', (text) => {
    expect(findPromptScaffoldLeak(text)).not.toBeNull();
  });

  it.each([
    'Raghu ji, Golden Beach Granite ka rate team 10 minute mein call karke batayegi. Aapko lagbhag kitna sq ft chahiye?',
    'Imperial Red Granite ₹120/sqft hai. Kya aap factory visit ke liye kal aa sakte hain?',
    'Our factory is in Kishangarh. This is a critical project for us, we will search the best lots for you.',
    'Hum aapke liye system se best match dhoond rahe hain.',
  ])('does not flag a normal customer reply: %s', (text) => {
    expect(findPromptScaffoldLeak(text)).toBeNull();
    expect(looksLikeInternalReasoningLeak(text)).toBe(false);
  });
});

describe('internal text and placeholder guards', () => {
  it('drops a reply that echoes the SYSTEM_ALERT / CATALOG GUARD note', () => {
    const raw = JSON.stringify({
      message:
        '[SYSTEM_ALERT: Internal CRM Event] CRITICAL CONTEXT: CATALOG GUARD: You claimed a product is unavailable…',
      images: [],
    });
    expect(normalizeAiReplyText(raw).message).toBe('');
  });

  it('strips a literal [Name] placeholder but keeps the reply', () => {
    const raw = JSON.stringify({ message: '[Name] ji, Alaska White ₹170/sqft hai.' });
    expect(normalizeAiReplyText(raw).message).toBe('Alaska White ₹170/sqft hai.');
    expect(normalizeAiReplyText('Mr. [Name], the FOB rate is 27.86 USD/sqm.').message).toBe(
      'the FOB rate is 27.86 USD/sqm.',
    );
  });

  it('leaves a normal reply alone', () => {
    const raw = JSON.stringify({ message: 'Rahul ji, kal factory aa sakte hain?' });
    expect(normalizeAiReplyText(raw).message).toBe('Rahul ji, kal factory aa sakte hain?');
  });
});
