/**
 * The stage: one canvas, a background, an avatar renderer and a take. It draws any frame on demand,
 * plays the take with sound for the preview, and records it to a video file with MediaRecorder
 * (canvas.captureStream + WebAudio). The audio clock drives the frames, so lips stay on the sound.
 */
import type { AvatarPerformance, Aspect } from '../core/types';
import { frameAt } from '../core/performance';
import { presenterLayout, type PresenterLayout } from '../core/layout';
import type { AvatarRenderer } from '../renderers/types';
import { BackgroundPainter, type AvatarBackground } from '../renderers/background';

export interface TakeResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

/** First container/codec this browser can record (WebM on Chrome/Firefox/Android, MP4 on Safari). */
export function pickRecorderMime(): string {
  const options = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  return options.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

export class AvatarStage {
  private ctx: CanvasRenderingContext2D;
  private bgPainter = new BackgroundPainter();
  private layout: PresenterLayout;
  private raf = 0;
  private audioCtx: AudioContext | null = null;
  private audioBuffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private stopPlayback: (() => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private renderer: AvatarRenderer,
    private background: AvatarBackground,
    private aspect: Aspect,
    private perf: AvatarPerformance | null = null,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.layout = presenterLayout(aspect, canvas.width, canvas.height);
  }

  get faceBox() {
    return this.layout.faceBox;
  }

  get performance() {
    return this.perf;
  }

  async setBackground(bg: AvatarBackground) {
    await this.bgPainter.preload(bg);
    this.background = bg;
  }

  setRenderer(r: AvatarRenderer) {
    this.renderer = r;
  }

  /** Canvas must already have the new pixel size. */
  setAspect(aspect: Aspect) {
    this.aspect = aspect;
    this.layout = presenterLayout(aspect, this.canvas.width, this.canvas.height);
  }

  async setTake(perf: AvatarPerformance, audio: Blob | null) {
    this.perf = perf;
    this.audioBuffer = null;
    if (audio) {
      const ctx = this.ensureAudio();
      this.audioBuffer = await ctx.decodeAudioData(await audio.arrayBuffer());
    }
  }

  /** Decoded mono samples of the take's audio (for the energy-envelope fallback). */
  get audioSamples(): { samples: Float32Array; sampleRate: number } | null {
    if (!this.audioBuffer) return null;
    return { samples: this.audioBuffer.getChannelData(0), sampleRate: this.audioBuffer.sampleRate };
  }

  private ensureAudio(): AudioContext {
    if (!this.audioCtx) this.audioCtx = new AudioContext();
    return this.audioCtx;
  }

  /** Draws the frame at `tMs` (or an idle frame with no take). Pure apart from the canvas. */
  drawAt(tMs: number) {
    const { width, height } = this.canvas;
    this.bgPainter.draw(this.ctx, this.background, width, height);
    const perf = this.perf ?? { durationMs: 1, visemes: [], blinks: [], gestures: [], words: [], seed: 1 };
    this.renderer.draw(this.ctx, frameAt(perf, tMs), this.layout);
  }

  /** Idle loop (breathing, blinking) while nothing plays. */
  startIdle() {
    this.stop();
    const t0 = performance.now();
    const tick = () => {
      this.drawAt(this.perf ? 0 : performance.now() - t0);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.stopPlayback?.();
    this.stopPlayback = null;
  }

  /** Plays the take with sound. `dest` also receives the sound (used by the recorder). */
  play(onEnd?: () => void, dest?: AudioNode, onTime?: (ms: number) => void): void {
    this.stop();
    const perf = this.perf;
    if (!perf) return;
    const ctx = this.ensureAudio();
    void ctx.resume();
    let src: AudioBufferSourceNode | null = null;
    if (this.audioBuffer) {
      src = ctx.createBufferSource();
      src.buffer = this.audioBuffer;
      src.connect(dest ?? ctx.destination);
      if (dest) src.connect(ctx.destination);
    }
    const start = ctx.currentTime + 0.05;
    src?.start(start);
    this.source = src;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(this.raf);
      try {
        this.source?.stop();
      } catch {
        // already stopped
      }
      this.source = null;
      onEnd?.();
    };
    this.stopPlayback = finish;
    const tick = () => {
      const t = Math.max(0, (ctx.currentTime - start) * 1000);
      this.drawAt(t);
      onTime?.(t);
      if (t >= perf.durationMs) {
        finish();
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Records the take in real time. Resolves with the video file. */
  record(onProgress?: (fraction: number) => void): Promise<TakeResult> {
    const perf = this.perf;
    if (!perf) return Promise.reject(new Error('No take to record.'));
    const mimeType = pickRecorderMime();
    if (!mimeType) return Promise.reject(new Error('This browser cannot record video.'));
    const ctx = this.ensureAudio();
    const dest = ctx.createMediaStreamDestination();
    const video = this.canvas.captureStream(30);
    const stream = new MediaStream([...video.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 128_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    return new Promise((resolve, reject) => {
      rec.onerror = () => reject(new Error('Recording failed.'));
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        resolve({ blob: new Blob(chunks, { type: mimeType.split(';')[0] }), mimeType, durationMs: perf.durationMs });
      };
      this.drawAt(0);
      rec.start(250);
      this.play(
        () => setTimeout(() => rec.state !== 'inactive' && rec.stop(), 120),
        dest,
        (t) => onProgress?.(Math.min(1, t / perf.durationMs)),
      );
    });
  }

  dispose() {
    this.stop();
    this.renderer.dispose();
    void this.audioCtx?.close();
    this.audioCtx = null;
  }
}
