import {
  captionFor,
  captionModeFor,
  cleanProductName,
  isSpokenVideo,
  newStockCaption,
  newStockDetails,
  normalizeStatusDays,
  normalizeStatusTimes,
  pickHeygenVideo,
  upcomingPlanSlots,
} from './whatsapp-status.util.js';

describe('whatsapp status util', () => {
  it('sorts, dedupes and checks times', () => {
    expect(normalizeStatusTimes(['19:30', '10:00', '10:00'])).toEqual([
      '10:00',
      '19:30',
    ]);
    expect(() => normalizeStatusTimes(['25:00'])).toThrow(/HH:mm/);
    expect(() => normalizeStatusTimes(['10:00', '10:20'])).toThrow(
      /30 minutes/,
    );
    expect(() => normalizeStatusTimes('10:00')).toThrow(/list/);
    const many = Array.from(
      { length: 13 },
      (_, i) => `${String(i + 8).padStart(2, '0')}:00`,
    );
    expect(() => normalizeStatusTimes(many)).toThrow(/At most 12/);
  });

  it('checks days', () => {
    expect(normalizeStatusDays([6, 1, 1])).toEqual([1, 6]);
    expect(() => normalizeStatusDays([7])).toThrow(/0 \(Sunday\)/);
  });

  it('makes today+tomorrow slots in the plan zone, only ahead of now', () => {
    // 2026-11-04 (Wednesday) 09:00 IST = 03:30 UTC
    const now = new Date('2026-11-04T03:30:00Z');
    const slots = upcomingPlanSlots(
      { times: ['08:00', '10:00', '19:30'], days: [0, 1, 2, 3, 4, 5, 6] },
      'Asia/Kolkata',
      now,
    );
    expect(slots.map((s) => s.slotKey)).toEqual([
      '2026-11-04 10:00',
      '2026-11-04 19:30',
      '2026-11-05 08:00',
      '2026-11-05 10:00',
      '2026-11-05 19:30',
    ]);
    expect(slots[0].at.toISOString()).toBe('2026-11-04T04:30:00.000Z');
  });

  it('skips days not in the plan', () => {
    const now = new Date('2026-11-04T03:30:00Z'); // Wednesday in IST
    const slots = upcomingPlanSlots(
      { times: ['10:00'], days: [4] },
      'Asia/Kolkata',
      now,
    ); // Thursday only
    expect(slots.map((s) => s.slotKey)).toEqual(['2026-11-05 10:00']);
  });

  it('builds captions by mode', () => {
    const m = { name: 'Makrana White', description: '  Fresh lot, 18 mm  ' };
    expect(captionFor('none', m)).toBeUndefined();
    expect(captionFor('name', m)).toBe('Makrana White');
    expect(captionFor('description', m)).toBe('Fresh lot, 18 mm');
    expect(
      captionFor('description', { name: 'Only name', description: '' }),
    ).toBe('Only name');
  });
});

describe('pickHeygenVideo (original + captioned copy = one video)', () => {
  const now = new Date('2026-11-03T12:00:00Z');
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  const orig = { id: 'orig', createdAt: ago(60) };
  const copyMat = { id: 'copy', createdAt: ago(55) };
  const done = {
    materialId: 'copy',
    sourceMaterialId: 'orig',
    status: 'done' as const,
    createdAt: ago(58),
  };

  it('posts the original when there is no captioned copy', () => {
    expect(pickHeygenVideo([orig], [], new Set(), now)).toBe('orig');
  });

  it('prefers the copy and never posts both', () => {
    expect(pickHeygenVideo([orig, copyMat], [done], new Set(), now)).toBe(
      'copy',
    );
  });

  it('counts the pair as one: posted either way means done', () => {
    expect(
      pickHeygenVideo([orig, copyMat], [done], new Set(['orig']), now),
    ).toBeNull();
    expect(
      pickHeygenVideo([orig, copyMat], [done], new Set(['copy']), now),
    ).toBeNull();
  });

  it('waits for a copy that is being made when the original is under 15 minutes old', () => {
    const young = { id: 'orig', createdAt: ago(5) };
    const making = {
      materialId: null,
      sourceMaterialId: 'orig',
      status: 'rendering' as const,
      createdAt: ago(4),
    };
    expect(pickHeygenVideo([young], [making], new Set(), now)).toBeNull();
    // An older video is still posted past the wait.
    expect(
      pickHeygenVideo(
        [{ id: 'orig', createdAt: ago(30) }],
        [making],
        new Set(),
        now,
      ),
    ).toBe('orig');
  });

  it('posts the original when the caption job failed', () => {
    const failed = {
      materialId: null,
      sourceMaterialId: 'orig',
      status: 'failed' as const,
      createdAt: ago(40),
    };
    expect(
      pickHeygenVideo(
        [{ id: 'orig', createdAt: ago(5) }],
        [failed],
        new Set(),
        now,
      ),
    ).toBe('orig');
  });

  it('skips a waiting video but takes the next ready one (oldest first)', () => {
    const young = { id: 'young', createdAt: ago(5) };
    const making = {
      materialId: null,
      sourceMaterialId: 'young',
      status: 'queued' as const,
      createdAt: ago(4),
    };
    const old = { id: 'old', createdAt: ago(300) };
    expect(pickHeygenVideo([old, young], [making], new Set(), now)).toBe('old');
    expect(
      pickHeygenVideo([young, old], [making], new Set(['old']), now),
    ).toBeNull();
  });

  it('a copy made later from an older video is posted on its own', () => {
    const lateCopy = {
      materialId: 'copy',
      sourceMaterialId: 'old-original',
      status: 'done' as const,
      createdAt: ago(10),
    };
    expect(pickHeygenVideo([copyMat], [lateCopy], new Set(), now)).toBe('copy');
    expect(
      pickHeygenVideo([copyMat], [lateCopy], new Set(['old-original']), now),
    ).toBeNull();
  });
});

describe('captionFor on a captioned HeyGen copy', () => {
  it('shows the title without the "(captions)" file suffix', () => {
    expect(captionFor('name', { name: 'New lot (captions)' })).toBe('New lot');
    expect(captionFor('name', { name: 'New lot' })).toBe('New lot');
  });

  it('cleans product names for captions', () => {
    expect(cleanProductName('Statuario (Italian Marble - Block 8/1677)')).toBe(
      'Statuario',
    );
    expect(
      cleanProductName('Monalisa white (Alaska granite - Block 9/2465 A)'),
    ).toBe('Monalisa white');
    expect(cleanProductName('Butterfly Onyx')).toBe('Butterfly Onyx');
    expect(cleanProductName('(Block 12)')).toBe('(Block 12)');
  });

  it('reads thickness and slab count from the description', () => {
    expect(
      newStockDetails('Color: White\nThickness: 18 mm\nTotal Slabs: 56'),
    ).toBe('18 mm | 56 slabs');
    expect(
      newStockDetails(
        'Slab type: Gangsaw\nThickness: 2 cm\nTotal slabs (pics): 51',
      ),
    ).toBe('2 cm | 51 slabs');
    expect(
      newStockDetails(
        'Thickness: 18\nTotal Slabs: 32\nPrice: Price on Request',
      ),
    ).toBe('18 mm | 32 slabs');
    expect(newStockDetails('Color: N/A\nThickness: N/A')).toBe('');
    expect(newStockDetails(null)).toBe('');
  });

  it('builds the new-stock caption', () => {
    const product = {
      name: 'Lasa White (Italian Marble - Block Ks 41/62)',
      category: 'Italian marble',
      details: '16 mm | 56 slabs',
    };
    expect(newStockCaption(null, product)).toBe(
      'New stock: Lasa White – Italian marble | 16 mm | 56 slabs | Reply "RATE" for the price',
    );
    expect(
      newStockCaption('🔥 {name} – {category} | {details} | Call now', product),
    ).toBe('🔥 Lasa White – Italian marble | 16 mm | 56 slabs | Call now');
    // Empty placeholders leave no stray separators.
    expect(
      newStockCaption('🔥 {name} – {category} | {details} | Call now', {
        name: 'Lasa White',
      }),
    ).toBe('🔥 Lasa White | Call now');
    expect(newStockCaption(null, { name: 'Lasa White' })).toBe(
      'New stock: Lasa White | Reply "RATE" for the price',
    );
  });
});

describe('spoken videos (HeyGen avatar + studio)', () => {
  it('knows a HeyGen and a studio video by their library tag', () => {
    expect(isSpokenVideo(['heygen', 'avatar-video', '9:16'])).toBe(true);
    expect(isSpokenVideo(['9:16', 'video', 'studio'])).toBe(true);
    expect(isSpokenVideo(['new-stock', '9:16'])).toBe(false);
    expect(isSpokenVideo(null)).toBe(false);
  });

  it('captions them with the title instead of the description', () => {
    expect(captionModeFor('description', ['studio'])).toBe('name');
    expect(captionModeFor('description', ['heygen'])).toBe('name');
    expect(captionModeFor('description', ['new-stock'])).toBe('description');
    expect(captionModeFor('none', ['studio'])).toBe('none');
    expect(captionModeFor('name', ['studio'])).toBe('name');
    expect(captionModeFor(undefined, ['studio'])).toBeUndefined();
  });

  it('shows a studio video title without the aspect suffix', () => {
    expect(captionFor('name', { name: 'Italian marble arrivals (9:16)' })).toBe(
      'Italian marble arrivals',
    );
    expect(captionFor('name', { name: 'Showroom tour (16:9)' })).toBe(
      'Showroom tour',
    );
    expect(captionFor('name', { name: 'Slab 9:16 test' })).toBe(
      'Slab 9:16 test',
    );
  });
});
