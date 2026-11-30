import {
  STUDIO_RENDER_FPS,
  arollSegmentArgs,
  composeArgs,
  concatArgs,
  concatListFile,
  coverCropFilter,
  escapeFilterPath,
  ffSeconds,
  isRenderMediaKeyOfOrg,
  isStillMedia,
  mediaKeyExtension,
  parseFfmpegProgress,
  renderMediaFileName,
  renderOutputSize,
  wrapText,
  type FallbackComposeInput,
} from './studio-render.util';

const valueAfter = (args: string[], flag: string, from = 0) =>
  args[args.indexOf(flag, from) + 1];
const inputs = (args: string[]) =>
  args.flatMap((a, i) => (a === '-i' ? [args[i + 1]] : []));

const compose = (
  over: Partial<FallbackComposeInput> = {},
): FallbackComposeInput => ({
  baseFile: '/tmp/w/base.mp4',
  talkMs: 20_000,
  width: 1080,
  height: 1920,
  quality: 'final',
  broll: [],
  logo: null,
  endCard: null,
  audio: { denoise: false, targetLufs: -14 },
  music: null,
  outPath: '/tmp/w/out.mp4',
  ...over,
});

describe('renderOutputSize', () => {
  it('gives 1080p for the final render', () => {
    expect(renderOutputSize('9:16', 'final')).toEqual({
      width: 1080,
      height: 1920,
    });
    expect(renderOutputSize('1:1', 'final')).toEqual({
      width: 1080,
      height: 1080,
    });
    expect(renderOutputSize('16:9', 'final')).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it('gives an even 480p frame for the preview', () => {
    expect(renderOutputSize('9:16', 'preview')).toEqual({
      width: 480,
      height: 854,
    });
    expect(renderOutputSize('1:1', 'preview')).toEqual({
      width: 480,
      height: 480,
    });
    expect(renderOutputSize('16:9', 'preview')).toEqual({
      width: 854,
      height: 480,
    });
  });

  it('rejects an unknown aspect', () => {
    expect(() => renderOutputSize('4:5' as never, 'final')).toThrow(
      'Unknown aspect',
    );
  });
});

describe('media keys', () => {
  it('allows only the org own studio and products files', () => {
    expect(isRenderMediaKeyOfOrg('studio/o1/p1/takes/t1.mp4', 'o1')).toBe(true);
    expect(isRenderMediaKeyOfOrg('products/o1/marketing/a.jpg', 'o1')).toBe(
      true,
    );
    expect(isRenderMediaKeyOfOrg('/products/o1/music/m.mp3', 'o1')).toBe(true);
    expect(isRenderMediaKeyOfOrg('studio/o2/p1/takes/t1.mp4', 'o1')).toBe(
      false,
    );
    expect(isRenderMediaKeyOfOrg('studio/o1/../o2/t1.mp4', 'o1')).toBe(false);
    expect(isRenderMediaKeyOfOrg('inbound/o1/x.jpg', 'o1')).toBe(false);
    expect(isRenderMediaKeyOfOrg('https://x.test/studio/o1/a.mp4', 'o1')).toBe(
      false,
    );
    expect(isRenderMediaKeyOfOrg('', 'o1')).toBe(false);
    expect(isRenderMediaKeyOfOrg(null, 'o1')).toBe(false);
    expect(isRenderMediaKeyOfOrg('studio//x.mp4', '')).toBe(false);
  });

  it('keeps only a plain extension in local file names', () => {
    expect(mediaKeyExtension('studio/o1/p/takes/Take 1.MP4')).toBe('mp4');
    expect(mediaKeyExtension('studio/o1/p/takes/take')).toBe('');
    expect(mediaKeyExtension('studio/o1/p/a.b/c.we$rd')).toBe('');
    expect(renderMediaFileName('studio/o1/p/takes/../x y.webm', 3)).toBe(
      'media-3.webm',
    );
    expect(renderMediaFileName('studio/o1/p/takes/take', 0)).toBe('media-0');
  });

  it('tells stills from clips', () => {
    expect(isStillMedia('/tmp/media-1.jpg')).toBe(true);
    expect(isStillMedia('/tmp/media-1.webp', 'product_video')).toBe(true);
    expect(isStillMedia('/tmp/media-1.mp4', 'product_photo')).toBe(false);
    expect(isStillMedia('/tmp/media-1', 'ai_image')).toBe(true);
    expect(isStillMedia('/tmp/media-1', 'ai_video')).toBe(false);
    expect(isStillMedia('/tmp/media-1')).toBe(false);
  });
});

describe('small helpers', () => {
  it('formats milliseconds as seconds', () => {
    expect(ffSeconds(1500)).toBe('1.500');
    expect(ffSeconds(33.4)).toBe('0.033');
    expect(ffSeconds(-5)).toBe('0.000');
  });

  it('escapes filter paths', () => {
    expect(escapeFilterPath('/tmp/a/end-card-0.txt')).toBe(
      '/tmp/a/end-card-0.txt',
    );
    expect(escapeFilterPath('C:\\tmp\\a.txt')).toBe('C\\:\\\\tmp\\\\a.txt');
  });

  it('wraps text on words', () => {
    expect(wrapText('  Visit   our showroom today ', 12)).toBe(
      'Visit our\nshowroom\ntoday',
    );
    expect(wrapText('Supercalifragilistic word', 5)).toBe(
      'Supercalifragilistic\nword',
    );
    expect(wrapText('', 10)).toBe('');
  });

  it('crops around the face when there is a face box', () => {
    expect(coverCropFilter(1080, 1920)).toBe(
      'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920',
    );
    const withFace = coverCropFilter(1080, 1920, {
      x: 0.6,
      y: 0.2,
      w: 0.2,
      h: 0.2,
    });
    expect(withFace).toContain("'max(0,min(iw-1080,0.7000*iw-1080/2))'");
    expect(withFace).toContain("'max(0,min(ih-1920,0.3000*ih-1920*0.42))'");
  });
});

describe('arollSegmentArgs', () => {
  const base = {
    file: '/tmp/m/media-0.mp4',
    srcInMs: 2000,
    srcOutMs: 6500,
    hasVideo: true,
    hasAudio: true,
    width: 1080,
    height: 1920,
    outPath: '/tmp/w/segment-0.mp4',
  };

  it('seeks on the input and encodes to the output frame', () => {
    const args = arollSegmentArgs(base);
    expect(args.slice(0, 7)).toEqual([
      '-y',
      '-ss',
      '2.000',
      '-t',
      '4.500',
      '-i',
      base.file,
    ]);
    expect(inputs(args)).toEqual([base.file]);
    expect(valueAfter(args, '-vf')).toBe(
      `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${STUDIO_RENDER_FPS},format=yuv420p`,
    );
    expect(args).toEqual(
      expect.arrayContaining(['-map', '0:v:0', '0:a:0', 'libx264', 'aac']),
    );
    expect(args[args.length - 1]).toBe(base.outPath);
  });

  it('adds silence for a clip without sound', () => {
    const args = arollSegmentArgs({ ...base, hasAudio: false });
    expect(inputs(args)).toEqual([base.file, 'anullsrc=r=48000:cl=stereo']);
    expect(args).toEqual(expect.arrayContaining(['0:v:0', '1:a:0']));
  });

  it('uses a black picture for a voice-only file', () => {
    const args = arollSegmentArgs({ ...base, hasVideo: false });
    expect(inputs(args)).toEqual([base.file, 'color=c=black:s=1080x1920:r=30']);
    expect(args).toEqual(expect.arrayContaining(['1:v:0', '0:a:0']));
    expect(valueAfter(args, '-vf')).toBe('setsar=1,format=yuv420p');
  });

  it('never asks for a zero-length cut', () => {
    const args = arollSegmentArgs({ ...base, srcInMs: 1000, srcOutMs: 1000 });
    expect(valueAfter(args, '-t')).toBe('0.001');
  });
});

describe('concat', () => {
  it('writes the list file and copies streams', () => {
    expect(concatListFile(['/tmp/w/segment-0.mp4', "/tmp/w/it's.mp4"])).toBe(
      "file '/tmp/w/segment-0.mp4'\nfile '/tmp/w/it'\\''s.mp4'\n",
    );
    const args = concatArgs('/tmp/w/segments.txt', '/tmp/w/base.mp4');
    expect(args).toEqual(
      expect.arrayContaining(['-f', 'concat', '-safe', '0', '-c', 'copy']),
    );
    expect(args[args.length - 1]).toBe('/tmp/w/base.mp4');
  });
});

describe('composeArgs', () => {
  it('renders the plain talking track with a levelled voice', () => {
    const args = composeArgs(compose());
    const graph = valueAfter(args, '-filter_complex');
    expect(inputs(args)).toEqual(['/tmp/w/base.mp4']);
    expect(graph).toContain('[0:v]null[v0]');
    expect(graph).toContain('loudnorm=I=-14:TP=-1.5:LRA=11');
    expect(graph).not.toContain('afftdn');
    expect(graph).not.toContain('apad');
    expect(args).toEqual(expect.arrayContaining(['-map', '[v0]', '[voice]']));
    expect(valueAfter(args, '-crf')).toBe('22');
    expect(valueAfter(args, '-t')).toBe('20.000');
    expect(args[args.length - 1]).toBe('/tmp/w/out.mp4');
  });

  it('uses a lighter encode for the preview and clamps loudness', () => {
    const args = composeArgs(
      compose({
        quality: 'preview',
        audio: { denoise: true, targetLufs: -60 },
      }),
    );
    const graph = valueAfter(args, '-filter_complex');
    expect(valueAfter(args, '-crf')).toBe('28');
    expect(valueAfter(args, '-b:a')).toBe('96k');
    expect(graph).toContain('afftdn=nf=-25');
    expect(graph).toContain('loudnorm=I=-24');
  });

  it('overlays B-roll in time order with a fade and a time window', () => {
    const args = composeArgs(
      compose({
        broll: [
          {
            file: '/m/clip.mp4',
            isImage: false,
            atMs: 9000,
            durMs: 3000,
            layout: 'pip',
            transition: 'cut',
          },
          {
            file: '/m/photo.jpg',
            isImage: true,
            atMs: 2000,
            durMs: 3000,
            layout: 'full',
            transition: 'fade',
          },
        ],
      }),
    );
    const graph = valueAfter(args, '-filter_complex');
    expect(inputs(args)).toEqual([
      '/tmp/w/base.mp4',
      '/m/photo.jpg',
      '/m/clip.mp4',
    ]);
    // The still is looped for its own length only.
    const photoAt = args.indexOf('/m/photo.jpg');
    expect(args.slice(photoAt - 7, photoAt)).toEqual([
      '-loop',
      '1',
      '-framerate',
      '30',
      '-t',
      '3.000',
      '-i',
    ]);
    expect(graph).toContain(
      '[1:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30,format=yuva420p,fade=t=in:st=0:d=0.300:alpha=1,fade=t=out:st=2.700:d=0.300:alpha=1,setpts=PTS-STARTPTS+2.000/TB[b0]',
    );
    expect(graph).toContain(
      "[v0][b0]overlay=x=0:y=0:eof_action=pass:enable='between(t,2.000,5.000)'[vb0]",
    );
    expect(graph).toContain(
      '[2:v]scale=432:-2,setsar=1,fps=30,format=yuva420p,setpts=PTS-STARTPTS+9.000/TB[b1]',
    );
    expect(graph).toContain(
      "[vb0][b1]overlay=x=W-w-44:y=H-h-460:eof_action=pass:enable='between(t,9.000,12.000)'[vb1]",
    );
    expect(args).toEqual(expect.arrayContaining(['[vb1]']));
  });

  it('drops B-roll after the talking track and trims one that runs over', () => {
    const args = composeArgs(
      compose({
        talkMs: 10_000,
        broll: [
          {
            file: '/m/late.jpg',
            isImage: true,
            atMs: 10_000,
            durMs: 2000,
            layout: 'full',
            transition: 'fade',
          },
          {
            file: '/m/over.jpg',
            isImage: true,
            atMs: 9000,
            durMs: 4000,
            layout: 'full',
            transition: 'fade',
          },
        ],
      }),
    );
    expect(inputs(args)).toEqual(['/tmp/w/base.mp4', '/m/over.jpg']);
    expect(valueAfter(args, '-filter_complex')).toContain(
      "enable='between(t,9.000,10.000)'",
    );
  });

  it('adds the end card, its text and padded sound', () => {
    const args = composeArgs(
      compose({
        endCard: {
          durMs: 3000,
          lines: [
            { textFile: '/tmp/w/end-card-0.txt', sizePct: 5 },
            { textFile: '/tmp/w/end-card-1.txt', sizePct: 3 },
          ],
          fontFile: '/fonts/Noto.ttf',
        },
      }),
    );
    const graph = valueAfter(args, '-filter_complex');
    expect(graph).toContain(
      '[0:v]tpad=stop_mode=add:stop_duration=3.000:color=0x14161A[v0]',
    );
    expect(graph).toContain(
      "drawtext=fontfile='/fonts/Noto.ttf':textfile='/tmp/w/end-card-0.txt':fontcolor=white:fontsize=96:line_spacing=24:x=(w-text_w)/2:y=768:enable='between(t,20.000,23.000)'",
    );
    expect(graph).toContain("textfile='/tmp/w/end-card-1.txt'");
    expect(graph).toContain('apad=pad_dur=3.000');
    expect(valueAfter(args, '-t')).toBe('23.000');
    expect(args).toEqual(expect.arrayContaining(['[vtext]']));
  });

  it('keeps the end card without text when there are no lines', () => {
    const graph = valueAfter(
      composeArgs(compose({ endCard: { durMs: 2000, lines: [] } })),
      '-filter_complex',
    );
    expect(graph).toContain('tpad=stop_mode=add:stop_duration=2.000');
    expect(graph).not.toContain('drawtext');
  });

  it('places the logo in its corner for its time window', () => {
    const args = composeArgs(
      compose({
        logo: {
          file: '/m/logo.png',
          corner: 'bottom_left',
          atMs: 0,
          durMs: 99_000,
        },
      }),
    );
    const graph = valueAfter(args, '-filter_complex');
    expect(inputs(args)).toEqual(['/tmp/w/base.mp4', '/m/logo.png']);
    expect(graph).toContain('[1:v]scale=194:-2,format=rgba[lg]');
    expect(graph).toContain(
      "[v0][lg]overlay=x=44:y=H-h-44:eof_action=pass:enable='between(t,0.000,20.000)'[vlogo]",
    );
  });

  it('mixes ducked music under the voice', () => {
    const args = composeArgs(
      compose({ music: { file: '/m/track.mp3', volume: 0.18, duck: true } }),
    );
    const graph = valueAfter(args, '-filter_complex');
    const musicAt = args.indexOf('/m/track.mp3');
    expect(args.slice(musicAt - 5, musicAt)).toEqual([
      '-stream_loop',
      '-1',
      '-t',
      '20.000',
      '-i',
    ]);
    expect(graph).toContain(
      '[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=0.180,afade=t=out:st=18.500:d=1.500[mus]',
    );
    expect(graph).toContain('[mus][sc]sidechaincompress=');
    expect(graph).toContain('[vo][mduck]amix=inputs=2:duration=first');
    expect(args).toEqual(expect.arrayContaining(['[aout]']));
  });

  it('mixes music without ducking, and leaves silent music out', () => {
    const plain = valueAfter(
      composeArgs(
        compose({ music: { file: '/m/track.mp3', volume: 2, duck: false } }),
      ),
      '-filter_complex',
    );
    expect(plain).toContain('volume=1.000');
    expect(plain).toContain('[voice][mus]amix=inputs=2:duration=first');
    expect(plain).not.toContain('sidechaincompress');
    const off = composeArgs(
      compose({ music: { file: '/m/track.mp3', volume: 0, duck: true } }),
    );
    expect(inputs(off)).toEqual(['/tmp/w/base.mp4']);
    expect(off).toEqual(expect.arrayContaining(['[voice]']));
  });

  it('numbers the inputs in order: B-roll, logo, music', () => {
    const args = composeArgs(
      compose({
        broll: [
          {
            file: '/m/photo.jpg',
            isImage: true,
            atMs: 2000,
            durMs: 2000,
            layout: 'full',
            transition: 'fade',
          },
        ],
        logo: {
          file: '/m/logo.png',
          corner: 'top_right',
          atMs: 0,
          durMs: 20_000,
        },
        music: { file: '/m/track.mp3', volume: 0.2, duck: false },
      }),
    );
    const graph = valueAfter(args, '-filter_complex');
    expect(inputs(args)).toEqual([
      '/tmp/w/base.mp4',
      '/m/photo.jpg',
      '/m/logo.png',
      '/m/track.mp3',
    ]);
    expect(graph).toContain('[2:v]scale=194:-2,format=rgba[lg]');
    expect(graph).toContain('[vb0][lg]overlay=x=W-w-44:y=44');
    expect(graph).toContain('[3:a]aresample=48000');
  });
});

describe('parseFfmpegProgress', () => {
  it('reads the newest position', () => {
    const text =
      'frame=10\nout_time_us=5000000\nprogress=continue\nout_time_us=10000000\n';
    expect(parseFfmpegProgress(text, 20_000)).toBe(50);
    expect(parseFfmpegProgress('out_time_ms=30000000\n', 20_000)).toBe(100);
  });

  it('returns null when there is nothing to read', () => {
    expect(
      parseFfmpegProgress('frame=10\nprogress=continue\n', 20_000),
    ).toBeNull();
    expect(parseFfmpegProgress('out_time_us=5000000\n', 0)).toBeNull();
    expect(parseFfmpegProgress('out_time_us=N/A\n', 20_000)).toBeNull();
  });
});
