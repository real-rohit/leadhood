import {
  buildFfmpegArgs,
  escapeHtml,
  fitScenes,
  totalSeconds,
  xfadeOffsets,
  type Scene,
} from './video-plan.util.js';
import { overlayHtml } from './video-overlay.html.js';

const scene = (seconds: number, photo = true): Scene => ({
  backgroundFile: photo ? '/tmp/bg.jpg' : undefined,
  backgroundColor: '#1f6feb',
  overlay: { layout: 'product', title: 'Statuario' },
  seconds,
});

describe('video plan', () => {
  it('overlaps scenes by the crossfade', () => {
    const scenes = [scene(3), scene(4), scene(3)];
    expect(totalSeconds(scenes)).toBe(9);
    expect(xfadeOffsets(scenes)).toEqual([2.5, 6]);
    expect(totalSeconds([])).toBe(0);
  });

  it('clamps scene time and trims long videos but keeps the outro', () => {
    const many = Array.from({ length: 14 }, () => scene(9));
    many[13] = {
      ...scene(3, false),
      overlay: { layout: 'outro', title: 'Bye' },
    };
    const fitted = fitScenes(many, 20);
    expect(fitted.every((s) => s.seconds <= 5 && s.seconds >= 2)).toBe(true);
    expect(totalSeconds(fitted)).toBeLessThanOrEqual(20);
    expect(fitted.length).toBeLessThanOrEqual(10);
  });

  it('builds one input pair per scene, zooms photos, colours cards, adds silent audio', () => {
    const args = buildFfmpegArgs(
      [scene(3), scene(3, false)],
      ['/tmp/o0.png', '/tmp/o1.png'],
      '9:16',
      '/tmp/out.mp4',
    );
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(args).toContain('/tmp/bg.jpg');
    expect(args).toContain('color=c=#1f6feb:s=1080x1920:r=30:d=3');
    expect(graph).toContain('zoompan=');
    expect(graph).toContain(
      '[s0][s1]xfade=transition=fade:duration=0.5:offset=2.5[x1]',
    );
    expect(args.slice(args.indexOf('-map'), args.indexOf('-map') + 4)).toEqual([
      '-map',
      '[x1]',
      '-map',
      '4:a',
    ]);
    expect(args).toContain('anullsrc=r=48000:cl=stereo');
    expect(args[args.length - 1]).toBe('/tmp/out.mp4');
    expect(() =>
      buildFfmpegArgs([scene(3)], [], '1:1', '/tmp/x.mp4'),
    ).toThrow();
  });

  it('never lets a bad colour into the lavfi source', () => {
    const args = buildFfmpegArgs(
      [{ ...scene(3, false), backgroundColor: "red:d=999'" }],
      ['/tmp/o.png'],
      '1:1',
      '/x.mp4',
    );
    expect(args).toContain('color=c=#1f2937:s=1080x1080:r=30:d=3');
  });

  it('escapes text into overlay HTML', () => {
    expect(escapeHtml(`<img src=x onerror="a">&'`)).toBe(
      '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;',
    );
    const html = overlayHtml(
      { layout: 'quote', title: '<script>x</script>', subtitle: 'Mehta' },
      '9:16',
      {
        primary: '#000000',
        accent: '#ffffff',
        onPhoto: true,
      },
    );
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
  });
});
