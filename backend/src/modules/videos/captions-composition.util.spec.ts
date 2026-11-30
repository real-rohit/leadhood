import { buildCaptionsComposition, type CaptionsCompositionInput } from './captions-composition.util.js';
import { videoSize, VIDEO_ASPECTS } from './video-plan.util.js';
import type { CaptionWord } from './captions-align.util.js';

const words: CaptionWord[] = [
  { text: 'Namaste,', start: 0.2, end: 0.6 },
  { text: 'yeh', start: 0.6, end: 0.9 },
  { text: 'tile', start: 0.9, end: 1.3 },
  { text: 'sirf', start: 1.3, end: 1.6 },
  { text: '₹500', start: 1.6, end: 2.1 },
  { text: 'hai.', start: 2.1, end: 2.5 },
];

const base = (over: Partial<CaptionsCompositionInput> = {}): CaptionsCompositionInput => ({
  words,
  style: 'bold_pop',
  position: 'bottom',
  width: 1080,
  height: 1920,
  fps: 30,
  durationSeconds: 3,
  brand: { accent: '#f2a541' },
  logo: { show: false, corner: 'top_right' },
  gsap: { src: 'gsap.min.js' },
  ...over,
});

describe('buildCaptionsComposition', () => {
  it('escapes every word', () => {
    const evil: CaptionWord[] = [
      { text: '<script>alert(1)</script>', start: 0.1, end: 0.5 },
      { text: `"quote" & 'x'`, start: 0.5, end: 0.9 },
    ];
    const { html } = buildCaptionsComposition(base({ words: evil }));
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;quote&quot; &amp; &#39;x&#39;');
  });

  it('rejects a bad accent colour and uses the default', () => {
    const { html } = buildCaptionsComposition(base({ brand: { accent: 'red;}</style><script>x' } }));
    expect(html).not.toContain('</style><script>x');
    expect(html).toContain('#f2a541');
  });

  it('writes one clip per chunk and clip times stay inside the video', () => {
    const out = buildCaptionsComposition(base());
    const clips = [...out.html.matchAll(/class="clip pos[^"]*" id="c\d+" data-start="([\d.]+)" data-duration="([\d.]+)"/g)];
    expect(clips).toHaveLength(out.chunks.length);
    expect(clips.length).toBeGreaterThan(0);
    for (const [, s, d] of clips) expect(Number(s) + Number(d)).toBeLessThanOrEqual(out.durationSeconds + 0.001);
  });

  it.each(VIDEO_ASPECTS)('uses the frame size of %s', (aspect) => {
    const { width, height } = videoSize(aspect);
    const { html } = buildCaptionsComposition(base({ width, height }));
    expect(html).toContain(`data-width="${width}" data-height="${height}"`);
    expect(html).toContain(`width: ${width}px; height: ${height}px`);
  });

  it('is transparent and has no remote URLs', () => {
    const { html } = buildCaptionsComposition(base({ logo: { show: true, corner: 'top_left' }, brand: { accent: '#f2a541', logoSrc: 'data:image/png;base64,AAAA' } }));
    expect(html).toContain('background: transparent');
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).toContain('src="gsap.min.js"');
    expect(html).toContain('data-composition-id="main"');
    expect(html).toContain('window.__timelines["main"]');
  });

  it('draws the logo only when on, a logo exists, and it is a data URL', () => {
    const logoSrc = 'data:image/png;base64,AAAA';
    expect(buildCaptionsComposition(base({ logo: { show: true, corner: 'top_right' }, brand: { accent: '#f2a541', logoSrc } })).html).toContain('class="wm"');
    expect(buildCaptionsComposition(base({ logo: { show: false, corner: 'top_right' }, brand: { accent: '#f2a541', logoSrc } })).html).not.toContain('class="wm"');
    expect(buildCaptionsComposition(base({ logo: { show: true, corner: 'top_right' } })).html).not.toContain('class="wm"');
    expect(buildCaptionsComposition(base({ logo: { show: true, corner: 'top_right' }, brand: { accent: '#f2a541', logoSrc: 'https://x.test/l.png' } })).html).not.toContain('class="wm"');
  });

  it('puts the logo in the chosen corner', () => {
    const logoSrc = 'data:image/png;base64,AAAA';
    const left = buildCaptionsComposition(base({ logo: { show: true, corner: 'top_left' }, brand: { accent: '#f2a541', logoSrc } })).html;
    expect(left).toMatch(/\.wm \{[^}]*left: \d+px/);
    const right = buildCaptionsComposition(base({ logo: { show: true, corner: 'top_right' }, brand: { accent: '#f2a541', logoSrc } })).html;
    expect(right).toMatch(/\.wm \{[^}]*right: \d+px/);
  });

  it('positions captions bottom (above the safe area) or middle', () => {
    expect(buildCaptionsComposition(base()).html).toContain('.pos.bottom { bottom: 360px');
    expect(buildCaptionsComposition(base({ position: 'middle' })).html).toContain('class="clip pos middle"');
  });

  it('animates per style', () => {
    expect(buildCaptionsComposition(base({ style: 'bold_pop' })).html).toContain('back.out(2)');
    expect(buildCaptionsComposition(base({ style: 'clean_line' })).html).toContain('opacity: 1, duration: 0.12');
    expect(buildCaptionsComposition(base({ style: 'karaoke' })).html).toContain('backgroundColor: "#f2a541"');
  });

  it('keeps the font at least 5.5% of the width on 9:16', () => {
    for (const style of ['bold_pop', 'clean_line', 'karaoke'] as const) {
      const { html } = buildCaptionsComposition(base({ style }));
      const px = Number(/font-size: (\d+)px/.exec(html)![1]);
      expect(px).toBeGreaterThanOrEqual(1080 * 0.055);
    }
  });

  it('lets clean line wrap a too-long word instead of overflowing the frame', () => {
    const long: CaptionWord[] = [{ text: 'Supercalifragilisticexpialidociousandmore', start: 0.1, end: 1 }];
    const { html } = buildCaptionsComposition(base({ style: 'clean_line', words: long }));
    expect(html).not.toMatch(/nowrap/);
    expect(html).toContain('overflow-wrap: anywhere');
  });

  it('works with no words (logo only)', () => {
    const out = buildCaptionsComposition(base({ words: [] }));
    expect(out.chunks).toEqual([]);
    expect(out.html).toContain('data-composition-id="main"');
  });
});
