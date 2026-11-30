import { normalizeEmailBlocks, safeEmailHref, siteBlocksToEmailBlocks } from './email-blocks.util.js';
import { fillMergeFields, firstNameOf, mergeDataFor, usedMergeFields } from './merge-fields.util.js';
import { collectLinks, readinessProblems, renderEmail } from './email-render.util.js';
import {
  batchAllowance,
  classifyRecipient,
  clampRate,
  isMachineOpen,
  isPermanentFailure,
  isRecipientToken,
  listUnsubscribeHeaders,
  newRecipientToken,
  parseContactsCsv,
  trackingUrls,
} from './email-delivery.util.js';
import { aiDraftToContent } from './email-ai.util.js';

const footer = { businessName: 'Stone Expert', postalAddress: 'RIICO Area, Kishangarh 305801' };

describe('email blocks', () => {
  it('keeps known blocks, drops unsafe links, images and unknown types', () => {
    const blocks = normalizeEmailBlocks([
      { type: 'heading', text: 'Hello' },
      { type: 'button', label: 'Go', href: 'javascript:alert(1)' },
      { type: 'button', label: 'Shop', href: 'https://shop.example.com' },
      { type: 'image', imageUrl: 'http://insecure.example.com/a.jpg' },
      { type: 'script', body: 'x' },
      { type: 'text', body: '' },
      { type: 'spacer', size: 500 },
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'button', 'spacer']);
    expect(blocks[2].size).toBe(80);
  });

  it('allows mailto, tel and merge-field links', () => {
    expect(safeEmailHref('mailto:a@b.com')).toBe('mailto:a@b.com');
    expect(safeEmailHref('{{unsubscribe_url}}')).toBe('{{unsubscribe_url}}');
    expect(safeEmailHref('/relative')).toBeUndefined();
  });

  it('turns site page blocks into email blocks', () => {
    const out = siteBlocksToEmailBlocks(
      [
        { type: 'hero', heading: 'Italian marble', primaryCta: { label: 'Call', action: 'call' } },
        { type: 'cta', heading: 'Visit us', text: 'Open daily', cta: { label: 'Map', action: 'link', href: 'https://maps.example.com' } },
        { type: 'gallery', materialIds: [] },
      ],
      'https://stone.example.com',
    );
    expect(out.map((b) => b.type)).toEqual(['hero', 'heading', 'text', 'button']);
    expect((out[0].cta as any).href).toBe('https://stone.example.com/');
  });
});

describe('merge fields', () => {
  it('fills fields, falls back, escapes in html mode', () => {
    const data = { first_name: 'Asha', company: '<b>X</b>' };
    expect(fillMergeFields('Hi {{first_name}}, {{ missing | there }}!', data)).toBe('Hi Asha, there!');
    expect(fillMergeFields('{{company}}', data, { html: true })).toBe('&lt;b&gt;X&lt;/b&gt;');
    expect(usedMergeFields('{{a}} {{A}} {{b|x}}')).toEqual(['a', 'b']);
  });

  it('first name skips phone-number names', () => {
    expect(firstNameOf('Ravi Kumar')).toBe('Ravi');
    expect(firstNameOf('+91 98765 43210')).toBe('');
  });

  it('CSV columns become snake_case fields', () => {
    const d = mergeDataFor({ name: 'Ravi K', email: 'r@x.com', fields: { 'City Name': 'Jaipur' } });
    expect(d).toMatchObject({ first_name: 'Ravi', city_name: 'Jaipur', email: 'r@x.com' });
  });
});

describe('renderEmail', () => {
  const blocks = normalizeEmailBlocks([
    { type: 'heading', text: 'Hi {{first_name|there}}' },
    { type: 'text', body: 'See [our lot](https://stone.example.com/lot) **today**.\n\nThanks' },
    { type: 'button', label: 'Book visit', href: 'https://stone.example.com/book' },
    { type: 'button', label: 'Stop', href: '{{unsubscribe_url}}' },
  ]);

  it('collects links in order, without the unsubscribe link', () => {
    expect(collectLinks(blocks)).toEqual(['https://stone.example.com/lot', 'https://stone.example.com/book']);
  });

  it('renders merge fields, footer address and unsubscribe link', () => {
    const out = renderEmail({ subject: 'News for {{first_name}}', blocks, footer, merge: { first_name: 'Asha', unsubscribe_url: 'https://app/u/t' } });
    expect(out.subject).toBe('News for Asha');
    expect(out.html).toContain('Hi Asha');
    expect(out.html).toContain('<strong>today</strong>');
    expect(out.html).toContain('RIICO Area, Kishangarh');
    expect(out.html).toContain('href="https://app/u/t"');
    expect(out.html).not.toContain('{{');
    expect(out.text).toContain('Unsubscribe: https://app/u/t');
    expect(out.text).toContain('our lot (https://stone.example.com/lot)');
  });

  it('rewrites links to tracked click URLs and adds the open pixel', () => {
    const out = renderEmail({
      subject: 's',
      blocks,
      footer,
      merge: { unsubscribe_url: 'https://app/u/t' },
      track: { clickUrl: (i) => `https://api/c/T/${i}`, openPixelUrl: 'https://api/o/T.gif' },
    });
    expect(out.html).toContain('href="https://api/c/T/0"');
    expect(out.html).toContain('href="https://api/c/T/1"');
    expect(out.html).toContain('https://api/o/T.gif');
    // Unsubscribe is never tracked.
    expect(out.html).toContain('href="https://app/u/t"');
    expect(out.html).not.toContain('href="https://stone.example.com/book"');
  });

  it('escapes block text', () => {
    const out = renderEmail({ subject: 's', blocks: normalizeEmailBlocks([{ type: 'text', body: '<script>x</script>' }]), footer, merge: {} });
    expect(out.html).not.toContain('<script>');
  });

  it('readiness lists what is missing', () => {
    expect(readinessProblems({ subject: '', blocks: [], audienceId: null, fromAddressId: null, postalAddress: '', businessName: 'X' })).toEqual([
      'no_subject',
      'no_content',
      'no_audience',
      'no_from_address',
      'no_postal_address',
    ]);
  });
});

describe('delivery helpers', () => {
  it('throttles per org per minute', () => {
    expect(batchAllowance(60, 0)).toBe(50);
    expect(batchAllowance(60, 55)).toBe(5);
    expect(batchAllowance(10, 20)).toBe(0);
    expect(clampRate(100000)).toBe(600);
    expect(clampRate('x')).toBe(60);
  });

  it('tokens are url-safe and checked', () => {
    const t = newRecipientToken();
    expect(isRecipientToken(t)).toBe(true);
    expect(isRecipientToken('../etc')).toBe(false);
    const urls = trackingUrls(t, { API_PUBLIC_URL: 'https://api.example.com', FRONTEND_URL: 'https://app.example.com' } as any);
    expect(urls.clickUrl(2)).toBe(`https://api.example.com/api/public/email/c/${t}/2`);
    expect(urls.unsubscribePageUrl).toBe(`https://app.example.com/unsubscribe/${t}`);
  });

  it('List-Unsubscribe headers for one-click', () => {
    const h = listUnsubscribeHeaders('https://api/u/T', 'unsub@x.com');
    expect(h['List-Unsubscribe']).toBe('<https://api/u/T>, <mailto:unsub@x.com?subject=unsubscribe>');
    expect(h['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('classifies recipients: invalid, duplicate, unsubscribed, suppressed, consent', () => {
    const seen = new Set<string>();
    const base = { seen, unsubscribed: new Set(['u@x.com']), suppressed: new Set(['b@x.com']), subscribed: new Set(['ok@x.com']) };
    const c = (rawEmail: string | null, consentMode: 'opt_out' | 'opt_in_only' = 'opt_out') => classifyRecipient({ ...base, rawEmail, consentMode }).skip;
    expect(c(null)).toBe('no_email');
    expect(c('not-an-email')).toBe('invalid_email');
    expect(c('A@X.com')).toBeNull();
    expect(c('a@x.com')).toBe('duplicate');
    expect(c('u@x.com')).toBe('unsubscribed');
    expect(c('b@x.com')).toBe('suppressed');
    expect(c('new@x.com', 'opt_in_only')).toBe('no_consent');
    expect(c('ok@x.com', 'opt_in_only')).toBeNull();
  });

  it('parses CSV with quotes, semicolons, names and extra fields', () => {
    const csv = 'First Name;Last Name;E-mail;City\n"Ravi";"Kumar";ravi@x.com;"Jaipur; RJ"\nbad;row;nope;x\nRavi;K;RAVI@x.com;y';
    const out = parseContactsCsv(csv);
    expect(out.contacts).toEqual([{ email: 'ravi@x.com', name: 'Ravi Kumar', fields: { first_name: 'Ravi', last_name: 'Kumar', city: 'Jaipur; RJ' } }]);
    expect(out.invalid).toBe(1);
    expect(out.duplicates).toBe(1);
    expect(parseContactsCsv('name,phone\na,1').error).toBe('no_email_column');
  });

  it('spots hard bounces and machine opens', () => {
    expect(isPermanentFailure({ error: '550 5.1.1 user unknown' })).toBe(true);
    expect(isPermanentFailure({ error: 'timeout' })).toBe(false);
    expect(isMachineOpen('Mozilla/5.0 (compatible; Barracuda)')).toBe(true);
    expect(isMachineOpen('Mozilla/5.0 (iPhone)')).toBe(false);
  });
});

describe('AI draft → content', () => {
  it('builds blocks, keeps only https buttons, lists fill-ins', () => {
    const out = aiDraftToContent(
      {
        subject: 'New lot\nis here',
        preheader: 'Fresh Italian marble',
        headline: 'New Italian marble lot',
        sections: [
          { heading: 'What came in', body: 'Hello {{first_name|there}},\n\nPrices from [price].', buttonLabel: 'See photos', buttonUrl: 'https://stone.example.com' },
          { heading: '', body: 'Visit us.', buttonLabel: 'Book', buttonUrl: '[link]' },
        ],
        fillIns: ['[price]'],
      },
      ['8f9b2c3e-1a2b-4c5d-8e9f-0a1b2c3d4e5f'],
    );
    expect(out.subject).toBe('New lot is here');
    expect(out.blocks.map((b) => b.type)).toEqual(['heading', 'heading', 'text', 'button', 'text', 'products']);
    expect(out.fillIns).toEqual(['[price]', 'Link for the "Book" button']);
  });
});
