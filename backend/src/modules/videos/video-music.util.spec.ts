import { allowedMusicUrl, musicMixArgs, pickTrack, readMusic } from './video-music.service.js';

describe('video music', () => {
  const m = readMusic({
    tracks: [
      { id: 'a', name: 'A', key: 'k1', looks: ['marble_luxe'], seconds: 60 },
      { id: 'b', name: 'B', key: 'k2', looks: [], seconds: 60 },
    ],
  });

  it('is on by default with a sane volume and hides nothing it should keep', () => {
    expect(m.enabled).toBe(true);
    expect(m.volume).toBe(0.6);
    expect(readMusic({ volume: 3 }).volume).toBe(0.6);
    expect(readMusic({ enabled: false }).enabled).toBe(false);
  });

  it('picks a track for the look, round-robin, any-look tracks included', () => {
    expect(pickTrack(m, 'marble_luxe')!.track.id).toBe('a');
    expect(pickTrack({ ...m, next: 1 }, 'marble_luxe')!.track.id).toBe('b');
    expect(pickTrack(m, 'bold_pop')!.track.id).toBe('b');
    expect(pickTrack(readMusic({}), 'bold_pop')).toBeNull();
  });

  it('loops, fades and keeps the video stream as it is', () => {
    const a = musicMixArgs('v.mp4', 'm.mp3', 'o.mp4', 20, 0.5, true);
    expect(a).toEqual(expect.arrayContaining(['-stream_loop', '-1', '-c:v', 'copy', '-t', '20.00']));
    expect(a.join(' ')).toContain('afade=t=out:st=18.50:d=1.5');
    expect(a.join(' ')).toContain('normalize=0');
    expect(musicMixArgs('v.mp4', 'm.mp3', 'o.mp4', 20, 0.5, false).join(' ')).not.toContain('amix');
  });

  it('only fetches library audio from the libraries themselves', () => {
    expect(allowedMusicUrl('https://cdn.freesound.org/previews/512/512340_5332360-hq.mp3')).toBe(true);
    expect(allowedMusicUrl('https://upload.wikimedia.org/x.ogg')).toBe(true);
    expect(allowedMusicUrl('http://cdn.freesound.org/x.mp3')).toBe(false);
    expect(allowedMusicUrl('https://169.254.169.254/latest')).toBe(false);
    expect(allowedMusicUrl('https://evilfreesound.org/x.mp3')).toBe(false);
  });
});

import { logoCardCss } from './video-plan.util.js';

describe('logo card', () => {
  it('is no card at 100% transparency (the default) and the colour at its opacity otherwise', () => {
    expect(logoCardCss('#ffffff', 100)).toBeNull();
    expect(logoCardCss(null, undefined)).toBeNull();
    expect(logoCardCss('#ffffff', 10)).toBe('rgba(255,255,255,0.90)');
    expect(logoCardCss('#000000', 50)).toBe('rgba(0,0,0,0.50)');
    expect(logoCardCss('red', 0)).toBe('rgba(255,255,255,1.00)');
  });
});
