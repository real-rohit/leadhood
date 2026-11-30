import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CAPTION_STYLES,
  assColor,
  assEscape,
  assTime,
  buildAss,
  pageWords,
  resolveCaptionStyle,
} from './ass-subtitles.js';
import { LOOK_IDS, LOOKS, lutCube, lutFileName, resolveLook } from './looks.js';

const words = (list: [string, number, number][]) =>
  list.map(([text, startMs, endMs]) => ({ text, startMs, endMs }));

describe('ASS captions', () => {
  it('formats colours and times', () => {
    expect(assColor('#FFD60A')).toBe('&H000AD6FF');
    expect(assColor('2563eb', 0x60)).toBe('&H60EB6325');
    expect(assColor('nope')).toBe('&H00FFFFFF');
    expect(assTime(0)).toBe('0:00:00.00');
    expect(assTime(61_234)).toBe('0:01:01.23');
    expect(assTime(3_600_000)).toBe('1:00:00.00');
  });

  it('escapes override blocks and line breaks', () => {
    expect(assEscape('a{\\b1}b\nc')).toBe('a(⧵b1)b\\Nc');
  });

  it('groups words into short lines: max words, long pauses, sentence ends', () => {
    const style = CAPTION_STYLES.bold_pop; // 3 words
    const pages = pageWords(
      words([
        ['one', 0, 200],
        ['two', 250, 400],
        ['three', 450, 600],
        ['four', 650, 800],
        ['five.', 850, 1000],
        ['six', 1050, 1200],
        ['seven', 2500, 2700],
      ]),
      style,
    );
    expect(pages.map((p) => p.words.map((w) => w.text))).toEqual([
      ['one', 'two', 'three'],
      ['four', 'five.'],
      ['six'],
      ['seven'],
    ]);
  });

  it('writes one event per word with the spoken word highlighted', () => {
    const ass = buildAss({
      aspect: '9:16',
      totalMs: 5000,
      captions: {
        styleId: 'bold_pop',
        words: words([
          ['Hello', 0, 400],
          ['world', 500, 900],
        ]),
      },
      overlays: [],
    })!;
    expect(ass).toContain('PlayResX: 1080');
    expect(ass).toContain('PlayResY: 1920');
    const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(events).toHaveLength(2);
    // Word 1 shows until word 2 starts; uppercase + highlight colour + pop scale.
    expect(events[0]).toContain('0:00:00.00,0:00:00.50,Caption');
    expect(events[0]).toContain('{\\c&H000AD6FF\\fscx112\\fscy112}HELLO');
    expect(events[0]).toMatch(/HELLO\{.*\} WORLD$/);
    // Last word is held 250 ms.
    expect(events[1]).toContain('0:00:00.50,0:00:01.15');
  });

  it('never runs captions past the end of the video', () => {
    const ass = buildAss({
      aspect: '1:1',
      totalMs: 1000,
      captions: {
        styleId: 'minimal',
        words: words([
          ['late', 900, 1400],
          ['gone', 1500, 1800],
        ]),
      },
      overlays: [],
    })!;
    const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain('0:00:00.90,0:00:01.00');
  });

  it('clean_box style uses an opaque box', () => {
    const ass = buildAss({
      aspect: '16:9',
      totalMs: 2000,
      captions: { styleId: 'Clean Box', words: words([['hi', 0, 300]]) },
      overlays: [],
    })!;
    const style = ass.split('\n').find((l) => l.startsWith('Style: Caption'))!;
    expect(style.split(',')[15]).toBe('3');
  });

  it('unknown style falls back to bold_pop', () => {
    expect(resolveCaptionStyle('whatever').id).toBe('bold_pop');
    expect(resolveCaptionStyle('NEON').id).toBe('neon');
  });

  it('renders lower third, free text and CTA texts; nothing → null', () => {
    const ass = buildAss({
      aspect: '9:16',
      totalMs: 10_000,
      overlays: [
        {
          kind: 'lower_third',
          atMs: 0,
          durMs: 3000,
          props: { title: 'Asha Patel', subtitle: 'Sales head' },
        },
        {
          kind: 'text',
          atMs: 3000,
          durMs: 2000,
          props: { text: '50% off', position: 'center', color: '#FF0000' },
        },
        {
          kind: 'cta',
          atMs: 8000,
          durMs: 2000,
          props: {
            title: 'Order now',
            subtitle: 'ventaiq.com',
            button: 'WhatsApp us',
          },
        },
        { kind: 'logo', atMs: 0, durMs: 1000, props: {} },
      ],
    })!;
    expect(ass).toContain(',LowerTitle,,0,0,0,,');
    expect(ass).toContain('Asha Patel');
    expect(ass).toContain('Sales head');
    expect(ass).toContain('\\c&H000000FF}50% off');
    expect(ass).toContain('Order now');
    expect(ass).toContain(',CtaButton,');
    expect(
      buildAss({ aspect: '9:16', totalMs: 1000, overlays: [] }),
    ).toBeNull();
  });
});

describe('looks + LUTs', () => {
  it('resolves names loosely', () => {
    expect(resolveLook('Clean Bright')?.id).toBe('clean_bright');
    expect(resolveLook('CINEMATIC')?.id).toBe('cinematic');
    expect(resolveLook('none')).toBeNull();
  });

  it('writes valid 17³ cubes with values in range', () => {
    const cube = lutCube(LOOKS.cinematic);
    const lines = cube.trim().split('\n');
    expect(lines).toContain('LUT_3D_SIZE 17');
    const data = lines.filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l));
    expect(data).toHaveLength(17 ** 3);
    for (const v of data.flatMap((l) => l.split(' ').map(Number))) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('keeps the grades gentle: mid grey stays near mid grey', () => {
    for (const id of LOOK_IDS) {
      const [r, g, b] = LOOKS[id].transform(0.5, 0.5, 0.5);
      for (const v of [r, g, b]) expect(Math.abs(v - 0.5)).toBeLessThan(0.12);
    }
  });

  it('shipped .cube files match the generator', () => {
    for (const id of LOOK_IDS) {
      const shipped = readFileSync(
        join(__dirname, 'luts', lutFileName(id)),
        'utf8',
      );
      expect(shipped).toBe(lutCube(LOOKS[id]));
    }
  });
});
