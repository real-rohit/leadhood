import {
  historyLineText,
  isTeamSentRow,
  MAX_CURRENT_TURN_CHARS,
  MAX_HISTORY_LINE_CHARS,
  MAX_SENT_PHOTO_NAME_CHARS,
  optOutProbeText,
  sentPhotoNames,
} from './history-line.util';

describe('historyLineText (one renderer for every AI reader)', () => {
  it('plain text is unchanged', () => {
    expect(historyLineText({ senderType: 'customer', content: '2000 sqft ka rate?' })).toBe('2000 sqft ka rate?');
    expect(historyLineText({ senderType: 'user', content: 'Sure sir' })).toBe('Sure sir');
  });

  it("an AI reply's JSON becomes its text plus the product names it sent — never a URL", () => {
    const line = historyLineText({
      senderType: 'user',
      content: JSON.stringify({
        message: 'Rate ₹245',
        images: [
          { url: 'https://media.example.com/a.jpg', caption: 'Alaska White' },
          { url: 'https://media.example.com/b.jpg', caption: 'Galala' },
          { url: 'https://media.example.com/c.jpg', caption: 'Alaska White' },
        ],
        documents: [],
      }),
      metadata: { sentBy: 'system_agent' },
    });
    expect(line).toBe('Rate ₹245 [sent photos: Alaska White, Galala]');
    expect(line).not.toContain('http');
  });

  it('photos without captions are counted; documents are counted', () => {
    expect(
      historyLineText({
        senderType: 'user',
        content: JSON.stringify({ message: 'Dekhiye', images: [{ url: 'https://x/a.jpg' }, { url: 'https://x/b.jpg' }] }),
      }),
    ).toBe('Dekhiye [sent 2 photo(s)]');
    expect(
      historyLineText({
        senderType: 'user',
        content: JSON.stringify({ message: 'PI attached', images: [], documents: [{ url: 'https://x/pi.pdf' }] }),
      }),
    ).toBe('PI attached [sent 1 document(s)]');
  });

  it('metadata.sentProductNames wins over captions', () => {
    expect(
      historyLineText({
        senderType: 'user',
        content: JSON.stringify({ message: 'Ye dekhiye', images: [{ url: 'https://x/a.jpg', caption: 'old caption' }] }),
        metadata: { sentProductNames: ['Black Galaxy'] },
      }),
    ).toBe('Ye dekhiye [sent photos: Black Galaxy]');
  });

  it('a broadcast {message, images} row renders the same way', () => {
    expect(
      historyLineText({
        senderType: 'system',
        content: JSON.stringify({ message: 'Diwali offer', images: [{ url: 'https://x/o.jpg', caption: 'Italian Statuario' }] }),
      }),
    ).toBe('Diwali offer [sent photos: Italian Statuario]');
  });

  it('a customer photo shows what the vision check saw', () => {
    expect(
      historyLineText({
        senderType: 'customer',
        content: '[Image]',
        metadata: { mediaType: 'image', pausedReplyImageNote: 'a white marble slab on a site' },
      }),
    ).toBe('[Photo]: a white marble slab on a site');
    expect(historyLineText({ senderType: 'customer', content: '[Image]', metadata: { mediaType: 'image' } })).toBe('[Photo]');
    expect(
      historyLineText({ senderType: 'customer', content: 'ye wala', metadata: { mediaType: 'image' } }),
    ).toBe('[Photo] ye wala');
  });

  it('voice notes: transcript, failure, pending, plain', () => {
    expect(
      historyLineText({ senderType: 'customer', content: '[Audio]', metadata: { mediaType: 'audio', transcript: 'mujhe 2000 sqft chahiye' } }),
    ).toBe('[voice note: "mujhe 2000 sqft chahiye"]');
    expect(
      historyLineText({ senderType: 'customer', content: '[Audio]', metadata: { mediaType: 'audio', transcriptionError: 'timeout' } }),
    ).toBe('[Voice note: could not be transcribed]');
    expect(
      historyLineText({ senderType: 'customer', content: '[Audio]', metadata: { mediaType: 'audio', mediaIngestPending: true } }),
    ).toBe('[Voice note: not transcribed yet]');
    expect(historyLineText({ senderType: 'customer', content: '[Audio]', metadata: {} })).toBe('[Voice note]');
  });

  it('documents, stickers and shared posts are named without a URL', () => {
    expect(
      historyLineText({ senderType: 'customer', content: '[Document]', metadata: { mediaType: 'document', fileName: 'BOQ.pdf' } }),
    ).toBe('[Document: BOQ.pdf]');
    expect(historyLineText({ senderType: 'customer', content: '[Sticker]', metadata: { mediaType: 'sticker' } })).toBe('[Sticker]');
    expect(
      historyLineText({
        senderType: 'customer',
        content: 'dekho ye',
        metadata: { shareUrl: 'https://instagram.com/p/abc' },
      }),
    ).toBe('dekho ye [shared post]');
  });

  it('strips links and clips long text to 600 chars', () => {
    expect(historyLineText({ senderType: 'customer', content: 'see https://example.com/x?y=1 please' })).toBe('see [link] please');
    const long = 'a'.repeat(700);
    const out = historyLineText({ senderType: 'customer', content: long });
    expect(out).toHaveLength(601);
    expect(out.endsWith('…')).toBe(true);
  });

  it("the customer's current turn reaches the model whole, links kept (reply engine passes these opts for the burst)", () => {
    const current = { maxChars: MAX_CURRENT_TURN_CHARS, keepUrls: true };
    const long = `ye wala chahiye https://stone.example/products/alaska-white-18mm ${'500 sqft Alaska flooring, 300 sqft Black Galaxy kitchen, 18 mm, Jaipur 15 Nov; '.repeat(12)}`;
    expect(long.length).toBeGreaterThan(MAX_HISTORY_LINE_CHARS);
    const out = historyLineText({ senderType: 'customer', content: long }, current);
    expect(out).toContain('https://stone.example/products/alaska-white-18mm');
    expect(out.endsWith('…')).toBe(false);
    expect(out.length).toBeGreaterThan(MAX_HISTORY_LINE_CHARS);
    // A voice note's transcript the same way.
    const transcript = 'v'.repeat(900);
    expect(
      historyLineText({ senderType: 'customer', content: '[Audio]', metadata: { mediaType: 'audio', transcript } }, current),
    ).toContain(transcript);
    // Without the opts (older rows) the history line still clips and masks.
    expect(historyLineText({ senderType: 'customer', content: long })).toContain('[link]');
    expect(historyLineText({ senderType: 'customer', content: long })).toHaveLength(MAX_HISTORY_LINE_CHARS + 1);
    expect(MAX_CURRENT_TURN_CHARS).toBeGreaterThanOrEqual(4000);
  });

  it('a marketing material sent with the reply is named', () => {
    expect(
      historyLineText({
        senderType: 'user',
        content: 'Ye hamara catalogue',
        metadata: { decisionTrace: { marketingMaterial: { name: 'Granite Catalogue 2026' } } },
      }),
    ).toBe('Ye hamara catalogue [sent: Granite Catalogue 2026]');
  });
});

describe('sentPhotoNames (metadata.sentProductNames)', () => {
  it('stores product names: prices stripped from captions, marketing captions capped, duplicates dropped', () => {
    const names = sentPhotoNames([
      { caption: 'Black Granite - ₹185/sqft' },
      { caption: 'Black Granite - ₹185/sqft' },
      { caption: 'Alaska White' },
      { productName: 'Steel Grey', caption: 'Steel Grey (Block 4) - Rs 160 per sqft' },
      { caption: 'Our Granite Catalogue 2026 — every slab, every lot, with sizes and finishes for your project' },
      { caption: '' },
      null,
    ]);
    expect(names[0]).toBe('Black Granite');
    expect(names[1]).toBe('Alaska White');
    expect(names[2]).toBe('Steel Grey');
    expect(names[3].length).toBe(MAX_SENT_PHOTO_NAME_CHARS);
    expect(names[3].endsWith('…')).toBe(true);
    expect(names).toHaveLength(4);
    expect(names.join(' ')).not.toMatch(/₹|Rs/);
  });
});

describe('optOutProbeText', () => {
  it('unwraps a spoken voice-note transcript so a spoken STOP still opts out', () => {
    expect(optOutProbeText('[voice note: "STOP"]')).toBe('STOP');
    expect(optOutProbeText('hi\n[voice note: "stop messaging me"]')).toBe('hi\nstop messaging me');
  });

  it('leaves plain text and empty input alone', () => {
    expect(optOutProbeText('STOP')).toBe('STOP');
    expect(optOutProbeText(null)).toBe('');
  });
});

describe('isTeamSentRow', () => {
  const uid = '6a1d0099-4845-4afa-9285-923fdf6f7e7c';
  it('is true for a reply a team member typed', () => {
    expect(isTeamSentRow({ senderType: 'user', metadata: { sentBy: uid, channel: 'whatsapp' } })).toBe(true);
  });
  it('is false for the AI, system rows, customers and call recordings', () => {
    expect(isTeamSentRow({ senderType: 'user', metadata: { sentBy: 'system_agent' } })).toBe(false);
    expect(isTeamSentRow({ senderType: 'user', metadata: { sentBy: 'system' } })).toBe(false);
    expect(isTeamSentRow({ senderType: 'user', metadata: {} })).toBe(false);
    expect(isTeamSentRow({ senderType: 'customer', metadata: { sentBy: uid } })).toBe(false);
    expect(isTeamSentRow({ senderType: 'user', metadata: { sentBy: uid, isCallRecording: true } })).toBe(false);
  });
});
