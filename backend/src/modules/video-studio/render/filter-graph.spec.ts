import {
  buildArollPieces,
  buildRenderPlan,
  layoutAroll,
  slideX,
  timelineDurationMs,
  zoompanExprs,
  type MediaInfo,
} from './filter-graph.js';
import { mediaInfoFromProbe, parseProgressChunk } from './ffmpeg-runner.js';
import { renderSize, smartCrop } from './smart-crop.js';
import {
  parseTimeline,
  timelineMediaKeys,
  type TimelineV1,
} from './timeline.types.js';

const take: MediaInfo = {
  path: '/w/take.mp4',
  width: 1920,
  height: 1080,
  durationMs: 20_000,
  isImage: false,
  hasVideo: true,
  hasAudio: true,
};
const photo: MediaInfo = {
  path: '/w/photo.jpg',
  width: 1200,
  height: 1200,
  durationMs: null,
  isImage: true,
  hasVideo: true,
  hasAudio: false,
};
const clip: MediaInfo = {
  ...take,
  path: '/w/clip.mp4',
  durationMs: 3000,
  hasAudio: false,
};
const music: MediaInfo = {
  path: '/w/music.mp3',
  width: 0,
  height: 0,
  durationMs: 60_000,
  isImage: false,
  hasVideo: false,
  hasAudio: true,
};
const logo: MediaInfo = {
  ...photo,
  path: '/w/logo.png',
  width: 400,
  height: 200,
};
const media: Record<string, MediaInfo> = {
  'org/take1.mp4': take,
  'org/photo.jpg': photo,
  'org/clip.mp4': clip,
  'org/music.mp3': music,
  'org/logo.png': logo,
  'org/veo.mp4': {
    ...take,
    path: '/w/veo.mp4',
    durationMs: 8000,
    hasAudio: true,
  },
};

function timeline(over: Partial<TimelineV1> = {}): TimelineV1 {
  return parseTimeline({
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'warm', intensity: 1 },
    audio: { denoise: false, targetLufs: -14 },
    aroll: [
      {
        id: 'a1',
        takeKey: 'org/take1.mp4',
        srcInMs: 1000,
        srcOutMs: 4000,
        atMs: 0,
      },
      {
        id: 'a2',
        takeKey: 'org/take1.mp4',
        srcInMs: 6000,
        srcOutMs: 8000,
        atMs: 3000,
      },
    ],
    broll: [],
    overlays: [],
    ...over,
  });
}

const plan = (t: TimelineV1, quality: 'preview' | 'final' = 'preview') =>
  buildRenderPlan({ timeline: t, quality, media, output: 'out.mp4' });

describe('timeline schema', () => {
  it('accepts a valid timeline and lists its media keys', () => {
    const t = timeline({
      audio: {
        denoise: true,
        targetLufs: -14,
        music: { trackKey: 'org/music.mp3', volume: 0.3, duck: true },
      },
      overlays: [
        {
          kind: 'logo',
          atMs: 0,
          durMs: 1000,
          props: { mediaKey: 'org/logo.png' },
        },
      ],
    });
    expect(timelineMediaKeys(t).sort()).toEqual([
      'org/logo.png',
      'org/music.mp3',
      'org/take1.mp4',
    ]);
  });

  it('rejects bad input with a readable message', () => {
    expect(() => parseTimeline({ version: 2 })).toThrow(/Invalid timeline/);
    expect(() =>
      timeline({
        aroll: [
          { id: 'x', takeKey: 'k', srcInMs: 500, srcOutMs: 100, atMs: 0 },
        ],
      }),
    ).toThrow(/srcOutMs/);
  });

  it('rejects paths and URLs as media keys', () => {
    for (const takeKey of [
      '/etc/passwd',
      '../secret.mp4',
      'https://x.com/a.mp4',
      'a/../../b',
    ])
      expect(() =>
        timeline({
          aroll: [{ id: 'x', takeKey, srcInMs: 0, srcOutMs: 100, atMs: 0 }],
        }),
      ).toThrow(/storage key/);
  });

  it('needs at least one A-roll or B-roll', () => {
    expect(() => timeline({ aroll: [] })).toThrow(/at least one/);
  });
});

describe('render size + smart crop', () => {
  it('gives 1080p finals and 480p previews', () => {
    expect(renderSize('9:16', 'final')).toEqual({ width: 1080, height: 1920 });
    expect(renderSize('16:9', 'final')).toEqual({ width: 1920, height: 1080 });
    expect(renderSize('1:1', 'final')).toEqual({ width: 1080, height: 1080 });
    expect(renderSize('9:16', 'preview')).toEqual({ width: 480, height: 854 });
    expect(renderSize('16:9', 'preview')).toEqual({ width: 854, height: 480 });
  });

  it('centre-crops a landscape take to 9:16 without a face box', () => {
    expect(smartCrop(1920, 1080, '9:16')).toEqual({
      w: 608,
      h: 1080,
      x: 656,
      y: 0,
    });
  });

  it('follows the face (normalized box) and clamps to the frame', () => {
    const right = smartCrop(1920, 1080, '9:16', {
      x: 0.7,
      y: 0.2,
      w: 0.1,
      h: 0.2,
    });
    expect(right.x).toBe(1136); // face centre (0.7 + 0.05) * 1920 = 1440, minus half the crop (304)
    const edge = smartCrop(1920, 1080, '9:16', {
      x: 0.95,
      y: 0.2,
      w: 0.05,
      h: 0.2,
    });
    expect(edge.x + edge.w).toBeLessThanOrEqual(1920);
    expect(edge.x).toBe(1920 - 608);
  });

  it('accepts a face box in pixels', () => {
    const c = smartCrop(1920, 1080, '9:16', { x: 100, y: 100, w: 200, h: 300 });
    expect(c.x).toBe(0);
  });

  it('crops height on a portrait take going to 16:9 and keeps headroom over the face', () => {
    const c = smartCrop(1080, 1920, '16:9', { x: 0.4, y: 0.3, w: 0.2, h: 0.1 });
    expect(c.w).toBe(1080);
    expect(c.h).toBe(608);
    // Face centre at 672 px sits 40% down the crop.
    expect(c.y).toBe(Math.floor((672 - 608 * 0.4) / 2) * 2);
  });

  it('crop sizes stay even (yuv420p)', () => {
    const c = smartCrop(1279, 721, '1:1', { x: 0.33, y: 0.33, w: 0.1, h: 0.1 });
    for (const v of [c.w, c.h, c.x, c.y]) expect(v % 2).toBe(0);
  });
});

describe('A-roll layout', () => {
  it('places clips back to back and adds black fillers for gaps and the tail', () => {
    const t = timeline({
      aroll: [
        {
          id: 'a2',
          takeKey: 'org/take1.mp4',
          srcInMs: 0,
          srcOutMs: 1000,
          atMs: 2000,
        },
        {
          id: 'a1',
          takeKey: 'org/take1.mp4',
          srcInMs: 0,
          srcOutMs: 1000,
          atMs: 0,
        },
      ],
      broll: [
        {
          id: 'b',
          kind: 'stock',
          mediaKey: 'org/clip.mp4',
          atMs: 2500,
          durMs: 1500,
          layout: 'full',
          transition: 'cut',
        },
      ],
    });
    const total = timelineDurationMs(t);
    expect(total).toBe(4000);
    const segs = layoutAroll(t, media, total, []);
    expect(segs.map((s) => [s.kind, s.atMs, s.durMs])).toEqual([
      ['clip', 0, 1000],
      ['filler', 1000, 1000],
      ['clip', 2000, 1000],
      ['filler', 3000, 1000],
    ]);
  });

  it('trims an overlapping clip and warns', () => {
    const warnings: string[] = [];
    const t = timeline({
      aroll: [
        {
          id: 'a1',
          takeKey: 'org/take1.mp4',
          srcInMs: 0,
          srcOutMs: 3000,
          atMs: 0,
        },
        {
          id: 'a2',
          takeKey: 'org/take1.mp4',
          srcInMs: 0,
          srcOutMs: 1000,
          atMs: 2000,
        },
      ],
    });
    const segs = layoutAroll(t, media, timelineDurationMs(t), warnings);
    expect(segs[0].durMs).toBe(2000);
    expect(warnings[0]).toMatch(/overlaps/);
  });

  it('clamps srcOut to the take length', () => {
    const t = timeline({
      aroll: [
        {
          id: 'a1',
          takeKey: 'org/take1.mp4',
          srcInMs: 19_000,
          srcOutMs: 25_000,
          atMs: 0,
        },
      ],
    });
    const segs = layoutAroll(t, media, 6000, []);
    expect(segs[0]).toMatchObject({ kind: 'clip', durMs: 1000 });
  });

  it('fails clearly when a take is missing', () => {
    const t = timeline({
      aroll: [
        {
          id: 'a1',
          takeKey: 'org/missing.mp4',
          srcInMs: 0,
          srcOutMs: 1000,
          atMs: 0,
        },
      ],
    });
    expect(() => plan(t)).toThrow(/Take not found/);
  });
});

describe('A-roll pieces (memory-safe render)', () => {
  it('makes one single-input command per clip and filler, then a stream-copy join', () => {
    const t = timeline({
      aroll: [
        {
          id: 'a1',
          takeKey: 'org/take1.mp4',
          srcInMs: 1000,
          srcOutMs: 4000,
          atMs: 500,
        },
        {
          id: 'a2',
          takeKey: 'org/take1.mp4',
          srcInMs: 6000,
          srcOutMs: 8000,
          atMs: 3500,
        },
      ],
    });
    const p = buildArollPieces({
      timeline: t,
      quality: 'preview',
      media,
      output: 'out.mp4',
    });
    expect(p.pieces.map((x) => x.durMs)).toEqual([500, 3000, 2000]);
    // Filler: no input at all; clips: exactly one input-seeked input.
    expect(p.pieces[0].args.filter((a) => a === '-i')).toHaveLength(0);
    expect(p.pieces[0].args.join(' ')).toContain('color=c=black');
    for (const piece of p.pieces.slice(1)) {
      expect(piece.args.filter((a) => a === '-i')).toHaveLength(1);
      expect(piece.args.join(' ')).toContain('[0:v]setpts=PTS-STARTPTS');
    }
    const i = p.pieces[1].args.indexOf('-i');
    expect(p.pieces[1].args.slice(i - 4, i + 2)).toEqual([
      '-ss',
      '1',
      '-t',
      '3',
      '-i',
      '/w/take.mp4',
    ]);
    expect(p.list).toBe(
      "file 'aroll-0000.mkv'\nfile 'aroll-0001.mkv'\nfile 'aroll-0002.mkv'\n",
    );
    expect(p.concatArgs).toEqual(
      expect.arrayContaining([
        '-f',
        'concat',
        '-i',
        'aroll.txt',
        '-c',
        'copy',
        'aroll.mkv',
      ]),
    );
  });

  it('keeps the main command at one A-roll input however many clips there are', () => {
    const aroll = Array.from({ length: 55 }, (_, k) => ({
      id: `a${k}`,
      takeKey: 'org/take1.mp4',
      srcInMs: k * 100,
      srcOutMs: k * 100 + 300,
      atMs: k * 300,
    }));
    const t = timeline({ aroll });
    expect(
      buildArollPieces({
        timeline: t,
        quality: 'final',
        media,
        output: 'o.mp4',
      }).pieces,
    ).toHaveLength(55);
    const p = buildRenderPlan({
      timeline: t,
      quality: 'final',
      media,
      output: 'o.mp4',
      options: { prebuiltAroll: '/work/aroll.mkv' },
    });
    // The A-roll and the sound mixed by the last pre-step (loudnorm runs there, not here).
    expect(p.args.filter((_, i) => p.args[i - 1] === '-i')).toEqual([
      '/work/aroll.mkv',
      'audio-mix.m4a',
    ]);
    expect(p.filterComplex).not.toContain('concat=');
    expect(p.filterComplex).toContain('[0:v]setpts=PTS-STARTPTS,fps=30');
    expect(p.filterComplex).toContain('[base]');
    expect(p.filterComplex).not.toContain('loudnorm');
    const mix = p.preRenders[p.preRenders.length - 1];
    expect(mix.output).toBe('audio-mix.m4a');
    expect(mix.args.join(' ')).toContain('[voice]');
    expect(mix.args.join(' ')).toContain('loudnorm');
    expect(
      p.args.slice(p.args.indexOf('-map'), p.args.indexOf('-map') + 4),
    ).toEqual(['-map', '[vout]', '-map', '1:a:0']);
  });

  it('gives the sound step only the inputs it mixes (ffmpeg 5.1.9 hangs on unused pictures)', () => {
    const p = buildRenderPlan({
      timeline: timeline({
        audio: {
          denoise: false,
          targetLufs: -14,
          music: { trackKey: 'org/music.mp3', volume: 0.2, duck: true },
        },
        broll: [
          {
            id: 'b1',
            kind: 'ai_image',
            atMs: 0,
            durMs: 2000,
            mediaKey: 'org/photo.jpg',
            layout: 'full',
            transition: 'fade',
          },
        ],
        overlays: [
          {
            kind: 'logo',
            atMs: 0,
            durMs: 5000,
            props: { mediaKey: 'org/logo.png' },
          },
        ],
      }),
      quality: 'preview',
      media,
      output: 'o.mp4',
      options: { prebuiltAroll: '/work/aroll.mkv' },
    });
    const mix = p.preRenders[p.preRenders.length - 1].args;
    expect(mix.filter((_, i) => mix[i - 1] === '-i')).toEqual([
      '/work/aroll.mkv',
      '/w/music.mp3',
    ]);
    const graph = mix[mix.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[0:a]asetpts');
    expect(graph).toContain('[1:a]asetpts');
    expect(graph).not.toMatch(/\[[2-9]:a\]/);
    // The main command still opens the logo.
    expect(p.args).toContain('/w/logo.png');
  });
});

describe('filter graph', () => {
  it('input-seeks each clip and concats with audio', () => {
    const p = plan(timeline());
    expect(p.durationMs).toBe(5000);
    const i = p.args.indexOf('-i');
    expect(p.args.slice(i - 4, i + 2)).toEqual([
      '-ss',
      '1',
      '-t',
      '3',
      '-i',
      '/w/take.mp4',
    ]);
    expect(p.filterComplex).toContain(
      '[av0][aa0][av1][aa1]concat=n=2:v=1:a=1[base][voice]',
    );
    expect(p.filterComplex).toContain('crop=608:1080:656:0,scale=480:854');
    expect(p.args).toEqual(
      expect.arrayContaining(['-map', '[vout]', '[aout]', '-t', '5']),
    );
  });

  it('final quality renders 1080p with a better encode', () => {
    const p = plan(timeline(), 'final');
    expect(p.width).toBe(1080);
    expect(p.height).toBe(1920);
    expect(p.filterComplex).toContain('scale=1080:1920');
    expect(p.args[p.args.indexOf('-crf') + 1]).toBe('20');
    expect(p.args[p.args.indexOf('-preset') + 1]).toBe('medium');
  });

  it('applies the look with lut3d, eq and colorbalance; blends by intensity', () => {
    const full = plan(timeline());
    expect(full.assets.map((a) => a.name)).toContain('look.cube');
    expect(full.filterComplex).toMatch(
      /lut3d=file=look\.cube:interp=tetrahedral,eq=saturation=1\.04,colorbalance=rm=0\.03:bm=-0\.03/,
    );
    expect(full.filterComplex).not.toContain('blend=');

    const half = plan(
      timeline({ look: { preset: 'Clean Bright', intensity: 0.5 } }),
    );
    expect(half.filterComplex).toContain('split=2[lk_o][lk_p]');
    expect(half.filterComplex).toContain(
      'blend=all_mode=normal:all_opacity=0.5',
    );

    const off = plan(timeline({ look: { preset: 'cinematic', intensity: 0 } }));
    expect(off.filterComplex).not.toContain('lut3d');
    expect(off.assets).toHaveLength(0);

    const unknown = plan(
      timeline({ look: { preset: 'vaporwave', intensity: 1 } }),
    );
    expect(unknown.filterComplex).not.toContain('lut3d');
    expect(unknown.warnings.join()).toMatch(/Unknown look/);
  });

  it('overlays a product photo full-frame with Ken Burns and a fade', () => {
    const p = plan(
      timeline({
        broll: [
          {
            id: 'b1',
            kind: 'product_photo',
            mediaKey: 'org/photo.jpg',
            atMs: 1000,
            durMs: 2000,
            layout: 'full',
            transition: 'fade',
          },
        ],
      }),
    );
    const g = p.filterComplex;
    expect(g).toContain("zoompan=z='1+0.15*on/59'");
    expect(g).toContain('d=60:s=480x854:fps=30');
    expect(g).toContain('fade=t=in:st=0:d=0.4:alpha=1');
    expect(g).toContain('fade=t=out:st=1.6:d=0.4:alpha=1');
    expect(g).toContain('setpts=PTS-STARTPTS+1/TB[br0]');
    expect(g).toContain(
      "[base][br0]overlay=x=0:y=0:enable='between(t,1,3)':eof_action=pass[vb0]",
    );
    // The still image is a single-frame input (zoompan makes the frames).
    expect(p.args.slice(p.args.indexOf('/w/photo.jpg') - 1)[0]).toBe('-i');
  });

  it('only product photos get Ken Burns by default', () => {
    const p = plan(
      timeline({
        broll: [
          {
            id: 'b1',
            kind: 'ai_image',
            mediaKey: 'org/photo.jpg',
            atMs: 0,
            durMs: 1000,
            layout: 'full',
            transition: 'cut',
          },
        ],
      }),
    );
    expect(p.filterComplex).toContain("zoompan=z='1'");
  });

  it('loops B-roll video, places PiP in a white frame and slides it', () => {
    const p = plan(
      timeline({
        broll: [
          {
            id: 'b1',
            kind: 'ai_video',
            mediaKey: 'org/clip.mp4',
            atMs: 500,
            durMs: 1500,
            layout: 'pip',
            transition: 'slide',
          },
        ],
      }),
    );
    expect(p.args).toEqual(
      expect.arrayContaining([
        '-stream_loop',
        '-1',
        '-t',
        '1.5',
        '-i',
        '/w/clip.mp4',
      ]),
    );
    expect(p.filterComplex).toMatch(
      /scale=220:276:force_original_aspect_ratio=increase,crop=220:276/,
    );
    expect(p.filterComplex).toContain('pad=228:284:4:4:color=white');
    expect(p.filterComplex).toContain("overlay=x='if(lt(t,0.5+0.4)");
  });

  it('zoom transition on video uses per-frame zoompan', () => {
    const p = plan(
      timeline({
        broll: [
          {
            id: 'b1',
            kind: 'stock',
            mediaKey: 'org/clip.mp4',
            atMs: 0,
            durMs: 1200,
            layout: 'full',
            transition: 'zoom',
          },
        ],
      }),
    );
    expect(p.filterComplex).toMatch(
      /zoompan=z='\(1\)\*if\(lt\(on,12\),1\.15-0\.15\*on\/12,1\)'.*:d=1:/,
    );
  });

  it('skips B-roll with missing media or outside the timeline', () => {
    const p = plan(
      timeline({
        broll: [
          {
            id: 'gone',
            kind: 'stock',
            mediaKey: 'org/none.mp4',
            atMs: 0,
            durMs: 500,
            layout: 'full',
            transition: 'cut',
          },
        ],
      }),
    );
    expect(p.filterComplex).not.toContain('[br0]');
    expect(p.warnings.join()).toMatch(/gone/);
  });

  it('builds denoise, ducking and loudnorm for the audio', () => {
    const p = plan(
      timeline({
        audio: {
          denoise: true,
          targetLufs: -16,
          music: { trackKey: 'org/music.mp3', volume: 0.25, duck: true },
        },
      }),
    );
    const g = p.filterComplex;
    expect(g).toContain('[voice]highpass=f=80,afftdn=');
    expect(g).toContain('volume=0.25');
    expect(g).toContain('[music][voice_sc]sidechaincompress=');
    expect(g).toContain('[voice_mix][music_duck]amix=inputs=2:duration=first');
    expect(g).toContain('[mix]loudnorm=I=-16:TP=-1.5:LRA=11');
  });

  it('mixes the own sound of a B-roll clip only when asked and it has sound', () => {
    const veo = {
      id: 'b1',
      kind: 'ai_video' as const,
      mediaKey: 'org/veo.mp4',
      atMs: 1000,
      durMs: 2000,
      layout: 'full' as const,
      transition: 'cut' as const,
    };
    const loud = plan(
      timeline({ broll: [{ ...veo, audio: 1 }] }),
    ).filterComplex;
    expect(loud).toContain('adelay=1000|1000[bra0]');
    expect(loud).toContain('[voice][bra0]amix=inputs=2:duration=first');
    expect(loud).toContain('[voice_clips]loudnorm=');
    const muted = plan(timeline({ broll: [veo] })).filterComplex;
    expect(muted).not.toContain('[bra0]');
    // A clip without a sound track is never mapped for audio.
    const silent = plan(
      timeline({ broll: [{ ...veo, mediaKey: 'org/clip.mp4', audio: 1 }] }),
    ).filterComplex;
    expect(silent).not.toContain('[bra0]');
  });

  it('uses arnndn when a model file is given', () => {
    const t = timeline({ audio: { denoise: true, targetLufs: -14 } });
    const p = buildRenderPlan({
      timeline: t,
      quality: 'preview',
      media,
      output: 'o.mp4',
      options: { denoiseModel: 'denoise.rnnn' },
    });
    expect(p.filterComplex).toContain('arnndn=m=denoise.rnnn');
  });

  it('mixes music without ducking when duck is off', () => {
    const p = plan(
      timeline({
        audio: {
          denoise: false,
          targetLufs: -14,
          music: { trackKey: 'org/music.mp3', volume: 0.5, duck: false },
        },
      }),
    );
    expect(p.filterComplex).not.toContain('sidechaincompress');
    expect(p.filterComplex).toContain('[voice][music]amix');
  });

  it('adds logo, CTA dim and burned captions', () => {
    const p = plan(
      timeline({
        captions: {
          styleId: 'bold_pop',
          words: [{ text: 'Hello', startMs: 0, endMs: 300 }],
        },
        overlays: [
          {
            kind: 'logo',
            atMs: 0,
            durMs: 5000,
            props: { mediaKey: 'org/logo.png', position: 'bottom_left' },
          },
          {
            kind: 'cta',
            atMs: 4000,
            durMs: 1000,
            props: { title: 'Order now' },
          },
        ],
      }),
    );
    const g = p.filterComplex;
    expect(p.args).toEqual(
      expect.arrayContaining([
        '-loop',
        '1',
        '-framerate',
        '30',
        '-t',
        '5',
        '-i',
        '/w/logo.png',
      ]),
    );
    expect(g).toContain('overlay=x=22:y=H-h-22');
    expect(g).toContain(
      "drawbox=x=0:y=0:w=iw:h=ih:color=black@0.6:t=fill:enable='between(t,4,5)'",
    );
    expect(g).toContain('ass=filename=captions.ass');
    expect(p.assets.map((a) => a.name)).toContain('captions.ass');
    expect(g.trim().endsWith('format=yuv420p[vout]')).toBe(false);
    expect(g).toMatch(/format=yuv420p\[vout\]/);
  });

  it('ignores a logo whose key is unsafe', () => {
    const p = plan(
      timeline({
        overlays: [
          {
            kind: 'logo',
            atMs: 0,
            durMs: 1000,
            props: { mediaKey: '/etc/logo.png' },
          },
        ],
      }),
    );
    expect(p.warnings.join()).toMatch(/Logo/);
  });

  it('extends the video with black for an end card after the last clip', () => {
    const p = plan(
      timeline({
        overlays: [
          { kind: 'cta', atMs: 5000, durMs: 2000, props: { title: 'Bye' } },
        ],
      }),
    );
    expect(p.durationMs).toBe(7000);
    expect(p.filterComplex).toContain('color=c=black:s=480x854:r=30:d=2');
  });
});

describe('helpers', () => {
  it('Ken Burns / pan expressions', () => {
    expect(zoompanExprs('kenburns_out', 31, 0).z).toBe('1.15-0.15*on/30');
    expect(zoompanExprs('pan_right', 31, 0).x).toBe('(iw-iw/zoom)*on/30');
    expect(zoompanExprs('pan_left', 31, 0).x).toBe('(iw-iw/zoom)*(1-on/30)');
  });

  it('slide expression enters from the right and leaves to the left', () => {
    expect(slideX(0, 480, 1000, 3000, 400)).toBe(
      "'if(lt(t,1+0.4),0+(W-0)*(1-(t-1)/0.4),if(gt(t,3-0.4),0-(0+480)*((t-(3-0.4))/0.4),0))'",
    );
  });

  it('parses ffmpeg progress lines', () => {
    expect(
      parseProgressChunk('frame=10\nout_time_us=1500000\nprogress=continue'),
    ).toBe(1500);
    expect(
      parseProgressChunk('out_time_ms=2000000\nout_time_us=2500000\n'),
    ).toBe(2500);
    expect(parseProgressChunk('progress=end')).toBeNull();
  });

  it('reads ffprobe output: rotation, stills, audio-only', () => {
    const portrait = mediaInfoFromProbe('a.mov', {
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          side_data_list: [{ rotation: -90 }],
        },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
      format: { duration: '12.5', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
    });
    expect(portrait).toMatchObject({
      width: 1080,
      height: 1920,
      durationMs: 12500,
      isImage: false,
      hasAudio: true,
    });
    const still = mediaInfoFromProbe('p.jpg', {
      streams: [
        { codec_type: 'video', codec_name: 'mjpeg', width: 800, height: 600 },
      ],
      format: { duration: '0.04', format_name: 'image2' },
    });
    expect(still).toMatchObject({ isImage: true, durationMs: null });
    const song = mediaInfoFromProbe('m.mp3', {
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
      format: { duration: '30', format_name: 'mp3' },
    });
    expect(song).toMatchObject({ hasVideo: false, hasAudio: true });
  });
});

describe('pro editor: transitions, speed, effects, stickers, voice', () => {
  const twoClips = (over: Partial<TimelineV1> = {}) =>
    timeline({ look: { preset: 'none', intensity: 0 }, ...over });

  it('a cut transition becomes one piece around the cut; clips keep their places', () => {
    const t = twoClips({
      transitions: { default: { type: 'crossfade', durMs: 400 } },
    });
    const w: string[] = [];
    const segs = layoutAroll(t, media, timelineDurationMs(t), w);
    expect(segs.map((s) => s.kind)).toEqual(['clip', 'transition', 'clip']);
    const [a, tr, b] = segs;
    expect(a).toMatchObject({ atMs: 0, durMs: 2800, srcMs: 1000 });
    expect(tr).toMatchObject({
      atMs: 2800,
      durMs: 400,
      cutMs: 200,
      srcMs: 3800,
      toSrcMs: 5800,
    });
    expect(b).toMatchObject({ atMs: 3200, durMs: 1800, srcMs: 6200 });
    expect(a.durMs + tr.durMs + b.durMs).toBe(5000);
    const pieces = buildArollPieces({
      timeline: t,
      quality: 'preview',
      media,
      output: 'o.mp4',
    });
    expect(pieces.pieces).toHaveLength(3);
    const trArgs = pieces.pieces[1].args;
    expect(trArgs.filter((x) => x === '-i')).toHaveLength(2);
    const fc = trArgs[trArgs.indexOf('-filter_complex') + 1];
    expect(fc).toContain('xfade=transition=fade:duration=0.4:offset=0');
    expect(fc).toContain('concat=n=2:v=0:a=1');
  });

  it("a clip's own transition wins and `cut` turns the default off", () => {
    const base = twoClips();
    const t = parseTimeline({
      ...base,
      transitions: { default: { type: 'dip_black' } },
      aroll: [
        base.aroll[0],
        { ...base.aroll[1], transitionIn: { type: 'cut' } },
      ],
    });
    expect(
      layoutAroll(t, media, timelineDurationMs(t), []).map((s) => s.kind),
    ).toEqual(['clip', 'clip']);
  });

  it('an incoming clip at the very start of its take holds its first frame', () => {
    const base = twoClips();
    const t = parseTimeline({
      ...base,
      aroll: [
        base.aroll[0],
        {
          ...base.aroll[1],
          srcInMs: 0,
          srcOutMs: 2000,
          transitionIn: { type: 'slide_left', durMs: 600 },
        },
      ],
    });
    const segs = layoutAroll(t, media, timelineDurationMs(t), []);
    expect(segs[1]).toMatchObject({ kind: 'transition', toSrcMs: -300 });
    const fc = buildRenderPlan({
      timeline: t,
      quality: 'preview',
      media,
      output: 'o.mp4',
    }).filterComplex;
    expect(fc).toContain('tpad=start_mode=clone:start_duration=0.3');
    expect(fc).toContain('xfade=transition=slideleft');
  });

  it('speed changes the clip length, the picture and the sound', () => {
    const base = twoClips();
    const t = parseTimeline({
      ...base,
      aroll: [
        { ...base.aroll[0], speed: 2 },
        { ...base.aroll[1], atMs: 1500 },
      ],
    });
    expect(timelineDurationMs(t)).toBe(3500);
    const fc = plan(t).filterComplex;
    expect(fc).toContain('setpts=(PTS-STARTPTS)/2');
    expect(fc).toContain('atempo=2');
    const ins = plan(t).args;
    // Two seconds of output read three seconds of the take.
    expect(ins.join(' ')).toContain('-ss 1 -t 3 -i /w/take.mp4');
  });

  it('clip effects, keyframed zoom and whole-video effects land in the graph', () => {
    const base = twoClips();
    const t = parseTimeline({
      ...base,
      effects: { vignette: 0.5, look: 'warm' },
      aroll: [
        {
          ...base.aroll[0],
          effects: { mono: true, look: 'cinematic' },
          zoom: [
            { tMs: 0, scale: 1 },
            { tMs: 1000, scale: 1.3 },
          ],
        },
        base.aroll[1],
      ],
    });
    const p = plan(t);
    expect(p.filterComplex).toContain('lut3d=file=look-cinematic.cube');
    expect(p.filterComplex).toContain('eq=saturation=0');
    expect(p.filterComplex).toMatch(/zoompan=z='if\(lt\(\(on\/30\+0\),0\),1,/);
    expect(p.filterComplex).toMatch(
      /\[[a-z_0-9]+\]vignette=angle=0\.625,format=yuv420p\[gfx\]/,
    );
    // The whole-video effects never load a second look.
    expect(p.filterComplex.match(/lut3d=file=look-warm/g) ?? []).toHaveLength(
      0,
    );
    expect(p.assets.map((a) => a.name)).toContain('look-cinematic.cube');
    const pieces = buildArollPieces({
      timeline: t,
      quality: 'preview',
      media,
      output: 'o.mp4',
    });
    expect(pieces.assets.map((a) => a.name)).toEqual(['look-cinematic.cube']);
  });

  it('B-roll speed, effects and own PiP box', () => {
    const t = twoClips({
      broll: [
        {
          id: 'b1',
          kind: 'ai_video',
          mediaKey: 'org/clip.mp4',
          atMs: 500,
          durMs: 2000,
          layout: 'pip',
          transition: 'cut',
          speed: 0.5,
          effects: { contrast: 0.4 },
          pip: { x: 0.05, y: 0.6, w: 0.4 },
        },
      ],
    });
    const p = plan(t);
    expect(p.filterComplex).toContain('setpts=(PTS-STARTPTS)/0.5');
    expect(p.filterComplex).toContain('eq=contrast=1.2');
    expect(p.filterComplex).toMatch(
      /overlay=x=24:y=512:enable='between\(t,0\.5,2\.5\)'/,
    );
    expect(p.args.join(' ')).toContain('-itsoffset 0.5 -stream_loop -1 -t 1');
  });

  it('voice enhancement runs before the loudness target', () => {
    const t = twoClips({
      audio: { denoise: true, targetLufs: -14, enhance: { preset: 'podcast' } },
    });
    const fc = plan(t).filterComplex;
    expect(fc).toMatch(
      /\[voice_dn\]highpass=f=75,dynaudnorm=.*acompressor=.*\[voice_fx\]/,
    );
    expect(fc).toContain('[voice_fx]loudnorm=I=-14');
  });

  it('removes noise once: with background-noise removal on, the enhancement skips its own pass', () => {
    const fc = plan(twoClips({ audio: { denoise: true, targetLufs: -14, enhance: { preset: 'clear' } } })).filterComplex;
    expect(fc.match(/afftdn|arnndn/g)).toHaveLength(1);
    const own = plan(twoClips({ audio: { denoise: false, targetLufs: -14, enhance: { preset: 'clear' } } })).filterComplex;
    expect(own).toMatch(/\[voice\]highpass=f=75,afftdn=/);
  });

  it('stickers overlay their picture; shapes are drawn in the ASS script', () => {
    const t = twoClips({
      overlays: [
        {
          kind: 'sticker',
          atMs: 1000,
          durMs: 2000,
          props: { emoji: '🔥', x: 0.8, y: 0.2, size: 0.2, animation: 'pop' },
        },
        {
          kind: 'shape',
          atMs: 0,
          durMs: 1500,
          props: {
            shape: 'circle',
            x: 0.1,
            y: 0.1,
            w: 0.3,
            color: '#FF0000',
            filled: false,
          },
        },
        { kind: 'sticker', atMs: 0, durMs: 1000, props: { emoji: '👍' } },
      ],
    });
    const p = buildRenderPlan({
      timeline: t,
      quality: 'preview',
      media,
      output: 'o.mp4',
      options: { stickerFiles: { 0: 'sticker-0.png' } },
    });
    expect(p.args.join(' ')).toContain(
      '-loop 1 -framerate 30 -t 2 -i sticker-0.png',
    );
    expect(p.filterComplex).toContain("overlay=x='384-w/2':y='171-h/2+");
    expect(p.filterComplex).toContain('(t-1)/0.35');
    expect(p.warnings).toContain('Sticker has no picture; skipped');
    const ass = p.assets.find((a) => a.name === 'captions.ass')
      ?.content as string;
    expect(ass).toMatch(/\\p1\}m 162 0 b /);
    expect(ass).toContain('\\1a&HFF&');
  });

  it('a timeline without the new fields renders exactly as before', () => {
    const t = twoClips();
    const fc = plan(t).filterComplex;
    expect(fc).not.toMatch(/xfade|zoompan|atempo|voice_fx|gfx|dynaudnorm/);
  });
});
