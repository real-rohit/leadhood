import {
  DEFAULT_PRODUCT_MEDIA,
  allowedMediaKinds,
  buildGenerationPrompt,
  captionForSentPhoto,
  cleanMediaTags,
  resolveProductMediaSettings,
} from './product-media-settings.util';
import { isPrivateAddress } from './remote-media-fetch.util';

describe('resolveProductMediaSettings', () => {
  it('defaults to no photo types (each org adds its own) and the sample-visualisation disclosure', () => {
    const s = resolveProductMediaSettings(undefined);
    expect(s).toEqual(DEFAULT_PRODUCT_MEDIA);
    expect(s.kinds).toEqual([]);
    expect(s.aiGeneratedDisclosure).toBe('caption_and_message');
  });

  it('cleans kinds: slug keys, no duplicates, never the built-in product type', () => {
    const s = resolveProductMediaSettings({
      kinds: [
        { label: 'Room Setting', scenes: ['Living Room', 'living room', ''] },
        { key: 'room setting', label: 'dup' },
        { key: 'product', label: 'Product' },
        { key: '', label: '' },
        'junk',
      ],
    });
    expect(s.kinds).toEqual([
      {
        key: 'room_setting',
        label: 'Room Setting',
        description: '',
        scenes: ['living room'],
        aiCanSend: true,
      },
    ]);
    expect([...allowedMediaKinds(s)]).toEqual(['product', 'room_setting']);
  });

  it('an empty list means no extra types; bad values fall back', () => {
    const s = resolveProductMediaSettings({
      kinds: [],
      aiGeneratedDisclosure: 'loud',
      maxPhotosPerReply: 99,
    });
    expect(s.kinds).toEqual([]);
    expect(s.aiGeneratedDisclosure).toBe('caption_and_message');
    expect(s.maxPhotosPerReply).toBe(4);
  });

});

describe('captionForSentPhoto', () => {
  const s = resolveProductMediaSettings({
    aiGeneratedLabel: 'Sample visualisation',
  });
  it('labels AI-made photos once', () => {
    expect(captionForSentPhoto('Statuario — kitchen', true, s)).toBe(
      'Statuario — kitchen (Sample visualisation)',
    );
    expect(
      captionForSentPhoto('Sample visualisation of Statuario', true, s),
    ).toBe('Sample visualisation of Statuario');
    expect(captionForSentPhoto('', true, s)).toBe('Sample visualisation');
  });
  it('leaves real photos and the off setting alone', () => {
    expect(captionForSentPhoto('Statuario — kitchen', false, s)).toBe(
      'Statuario — kitchen',
    );
    const off = resolveProductMediaSettings({ aiGeneratedDisclosure: 'off' });
    expect(captionForSentPhoto('Statuario — kitchen', true, off)).toBe(
      'Statuario — kitchen',
    );
  });
});

describe('cleanMediaTags', () => {
  it('lower-cases, trims and de-duplicates', () => {
    expect(
      cleanMediaTags([' Kitchen ', 'kitchen', 'Bath  Room', 3, null]),
    ).toEqual(['kitchen', 'bath room']);
    expect(cleanMediaTags('kitchen')).toEqual([]);
  });
});

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::ffff:10.0.0.1',
    'fd00::1',
    'fe80::1',
    'not-an-ip',
  ])('blocks %s', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '93.127.167.73', '2606:4700::1111'])('allows %s', (ip) =>
    expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe('buildGenerationPrompt', () => {
  const kind = { label: 'Installed photos', description: 'The fitting installed in a finished washroom.' };
  it('is built from the product and the org photo type, nothing industry-specific', () => {
    const p = buildGenerationPrompt({
      productName: 'Wall-hung WC',
      categoryName: 'Sanitaryware',
      description: 'Rimless, white gloss',
      kind,
      scene: 'hotel washroom',
    });
    expect(p).toContain('Wall-hung WC (Sanitaryware)');
    expect(p).toContain('Photo type: Installed photos — The fitting installed in a finished washroom.');
    expect(p).toContain('Setting: hotel washroom.');
    expect(p).toContain('Keep the product exactly as in the attached photo');
    expect(p).not.toMatch(/kitchen|marble|stone/i);
  });
  it('lets the AI pick the setting when no scene is given, and adds style / instructions only when set', () => {
    const p = buildGenerationPrompt({ productName: 'Chair', kind: { label: 'Room setting', description: '' } });
    expect(p).toContain('choose the most typical real-world place');
    expect(p).not.toContain('Style:');
    expect(p).not.toContain('Extra instructions:');
    const q = buildGenerationPrompt({ productName: 'Chair', kind, style: 'warm light', instructions: 'top view' });
    expect(q).toContain('Style: warm light');
    expect(q).toContain('Extra instructions: top view');
  });
});
