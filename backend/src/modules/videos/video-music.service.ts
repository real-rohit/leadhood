import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  videoDesignSettings,
  type VideoMusicSettings,
  type VideoMusicTrack,
} from '../../core/database/schema/video_design_settings.js';
import { VIDEO_LOOKS } from './video-plan.util.js';

const MAX_TRACKS = 30;
const MAX_BYTES = 15 * 1024 * 1024;
const AUDIO_TYPES: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
};

export function readMusic(raw: unknown): Required<VideoMusicSettings> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as VideoMusicSettings;
  const v = Number(r.volume);
  return {
    // On by default once there is a track to use.
    enabled: r.enabled !== false,
    volume: Number.isFinite(v) && v >= 0.05 && v <= 1 ? Math.round(v * 100) / 100 : 0.6,
    tracks: Array.isArray(r.tracks) ? r.tracks.filter((t) => t && typeof t.key === 'string') : [],
    next: Number.isInteger(r.next) ? Number(r.next) : 0,
    freesoundKey: typeof r.freesoundKey === 'string' && r.freesoundKey.trim() ? r.freesoundKey.trim() : null,
  };
}

/** One search result from the free music libraries (CC0 / public domain only). */
export interface MusicResult {
  source: 'openverse' | 'freesound';
  id: string;
  title: string;
  creator: string | null;
  license: string;
  seconds: number | null;
  previewUrl: string;
  pageUrl: string | null;
}

/** Ready-made searches: one mood per look, used by "Add starter tracks" and the mood chips. */
export const MUSIC_MOODS: { id: string; query: string; looks: string[] }[] = [
  { id: 'elegant', query: 'elegant piano', looks: ['marble_luxe'] },
  { id: 'upbeat', query: 'upbeat background music', looks: ['bold_pop'] },
  { id: 'corporate', query: 'corporate background music', looks: ['clean_white', 'my_brand'] },
  { id: 'warm', query: 'acoustic guitar', looks: ['earth_stone'] },
  { id: 'cinematic', query: 'cinematic ambient music', looks: ['showroom_night'] },
  { id: 'indian', query: 'indian sitar', looks: [] },
];

/** Library audio we fetch: https on the libraries' own hosts only (never an arbitrary URL). */
export function allowedMusicUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' &&
      /(^|\.)(freesound\.org|wikimedia\.org|ccmixter\.org|jamendo\.com|openverse\.org)$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

/** GET that follows at most 3 redirects, each of them checked against the library hosts (no SSRF). */
async function fetchAllowed(url: string): Promise<Response | null> {
  let current = url;
  for (let i = 0; i < 4; i++) {
    if (!allowedMusicUrl(current)) return null;
    const res = await fetch(current, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) return null;
      current = new URL(next, current).toString();
      continue;
    }
    return res;
  }
  return null;
}

/** Background-music length: long enough to loop cleanly, short enough to be music, not a podcast. */
const MIN_SECONDS = 15;
const MAX_SECONDS = 360;
const UA = 'Leadhood/1.0 (+https://ventaiq.ai)';

/** Tracks that suit the look (or any look), in round-robin order. Pure; exported for tests. */
export function pickTrack(music: Required<VideoMusicSettings>, look: string | null): { track: VideoMusicTrack; next: number } | null {
  const fits = music.tracks.filter((t) => !t.looks?.length || (look && t.looks.includes(look)));
  const pool = fits.length ? fits : music.tracks;
  if (!pool.length) return null;
  const i = music.next % pool.length;
  return { track: pool[i], next: music.next + 1 };
}

/** ffmpeg args: the track under the video, looped to its length, faded in and out. */
export function musicMixArgs(videoFile: string, musicFile: string, outFile: string, seconds: number, volume: number, hasAudio: boolean) {
  const fadeOut = Math.max(0, seconds - 1.5).toFixed(2);
  const music = `[1:a]volume=${volume},afade=t=in:st=0:d=1,afade=t=out:st=${fadeOut}:d=1.5[m]`;
  const filter = hasAudio ? `${music};[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]` : music.replace('[m]', '[a]');
  return [
    '-y',
    '-i', videoFile,
    '-stream_loop', '-1',
    '-i', musicFile,
    '-filter_complex', filter,
    '-map', '0:v',
    '-map', '[a]',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-t', seconds.toFixed(2),
    '-movflags', '+faststart',
    outFile,
  ];
}

function run(cmd: string, args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err = (err + d).slice(-3000)));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} took too long`));
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} failed (${code}): ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`.slice(0, 300)));
    });
  });
}

async function probe(file: string): Promise<{ seconds: number; hasAudio: boolean; isAudio: boolean }> {
  const json = JSON.parse(
    await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', file], 30_000),
  ) as { streams?: { codec_type?: string }[]; format?: { duration?: string } };
  const types = (json.streams ?? []).map((s) => s.codec_type);
  return { seconds: Number(json.format?.duration) || 0, hasAudio: types.includes('audio'), isAudio: types.includes('audio') };
}

/**
 * Background music for product videos (Video design → Music): the org uploads tracks (free /
 * licensed music it may use), picks which looks each suits, and every new product video gets one
 * mixed in (looped, faded, at the chosen volume). No track or music off = silent as before.
 */
@Injectable()
export class VideoMusicService {
  private readonly logger = new Logger(VideoMusicService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async load(organizationId: string) {
    const [row] = await this.db
      .select({ music: videoDesignSettings.music })
      .from(videoDesignSettings)
      .where(eq(videoDesignSettings.organizationId, organizationId))
      .limit(1);
    return { exists: Boolean(row), music: readMusic(row?.music) };
  }

  private async save(organizationId: string, music: Required<VideoMusicSettings>, userId: string | null) {
    await this.db
      .insert(videoDesignSettings)
      .values({ organizationId, music, updatedBy: userId, updatedAt: new Date() })
      .onConflictDoUpdate({ target: videoDesignSettings.organizationId, set: { music, updatedAt: new Date() } });
  }

  private view(music: Required<VideoMusicSettings>) {
    return {
      enabled: music.enabled,
      volume: music.volume,
      tracks: music.tracks.map((t) => ({ ...t, url: this.storage.getPublicUrl(t.key) })),
      looks: VIDEO_LOOKS,
      moods: MUSIC_MOODS.map((m) => ({ id: m.id, looks: m.looks })),
      // The key itself never leaves the server.
      freesoundConnected: Boolean(music.freesoundKey),
    };
  }

  /**
   * Free music search, CC0 / public domain only: Openverse (no key needed) and, when the org saved
   * a Freesound API key, Freesound's own search too. Results are previews (MP3) to listen to and add.
   */
  async search(organizationId: string, query: string): Promise<MusicResult[]> {
    const q = String(query || '').trim().slice(0, 80) || 'background music';
    const { music } = await this.load(organizationId);
    const out: MusicResult[] = [];
    if (music.freesoundKey) {
      const params = new URLSearchParams({
        query: q,
        filter: `license:"Creative Commons 0" duration:[${MIN_SECONDS} TO ${MAX_SECONDS}]`,
        fields: 'id,name,username,license,duration,previews,url',
        page_size: '20',
        token: music.freesoundKey,
      });
      const res = await fetch(`https://freesound.org/apiv2/search/text/?${params}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      const j: any = res ? await res.json().catch(() => null) : null;
      if (res?.status === 401) throw new BadRequestException('The Freesound API key was refused: check it in Video design → Music');
      for (const r of j?.results ?? []) {
        const preview = r.previews?.['preview-hq-mp3'] || r.previews?.['preview-lq-mp3'];
        if (!preview) continue;
        out.push({
          source: 'freesound',
          id: String(r.id),
          title: String(r.name || '').replace(/\.(wav|mp3|aiff?|flac|ogg)$/i, ''),
          creator: r.username ?? null,
          license: 'cc0',
          seconds: r.duration ? Math.round(r.duration) : null,
          previewUrl: preview,
          pageUrl: r.url ?? null,
        });
      }
    }
    // Freesound answered with enough: skip Openverse (it often challenges server traffic and is slow).
    if (out.length >= 5) return out.slice(0, 30);
    // Openverse without an account: at most 20 per page and a small rate limit, so answers are cached.
    const cacheKey = `video-music:openverse:${q.toLowerCase()}`;
    let j: any = await this.redis?.get(cacheKey).then((v) => (v ? JSON.parse(v) : null)).catch(() => null);
    let status = 200;
    if (!j) {
      const params = new URLSearchParams({ q, license: 'cc0,pdm', page_size: '20', filter_dead: 'true' });
      const res = await fetch(`https://api.openverse.org/v1/audio/?${params}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      status = res?.status ?? 0;
      j = res?.ok ? await res.json().catch(() => null) : null;
      if (j) await this.redis?.set(cacheKey, JSON.stringify(j), 6 * 3600).catch(() => undefined);
    }
    for (const r of j?.results ?? []) {
      const seconds = r.duration ? Math.round(Number(r.duration) / 1000) : null;
      if (seconds != null && (seconds < MIN_SECONDS || seconds > MAX_SECONDS)) continue;
      if (!r.url || !allowedMusicUrl(r.url)) continue;
      if (!['cc0', 'pdm'].includes(String(r.license))) continue;
      if (out.some((x) => x.previewUrl === r.url)) continue;
      out.push({
        source: 'openverse',
        id: String(r.id),
        title: String(r.title || 'Untitled').replace(/\.(wav|mp3|aiff?|flac|ogg)$/i, ''),
        creator: r.creator ?? null,
        license: String(r.license),
        seconds,
        previewUrl: r.url,
        pageUrl: r.foreign_landing_url ?? null,
      });
    }
    if (!out.length && status === 429) {
      throw new BadRequestException('The free music library is busy right now; try again in a minute, or save a Freesound key for a steadier search');
    }
    if (!out.length && !j) throw new BadRequestException('The free music library did not answer; try again in a minute');
    return out.slice(0, 30);
  }

  /** Adds a library track (from search) to the org's music: fetched once, kept in our storage. */
  async importTrack(
    organizationId: string,
    actor: { userId: string | null; role: string },
    input: { previewUrl: string; title: string; creator?: string | null; license?: string; pageUrl?: string | null; source?: string; looks?: string[] },
  ) {
    this.assertApprover(actor.role);
    if (!allowedMusicUrl(input.previewUrl)) throw new BadRequestException('Pick a track from the music search');
    if (!['cc0', 'pdm'].includes(String(input.license || 'cc0'))) throw new BadRequestException('Only CC0 / public-domain tracks can be added');
    const { music } = await this.load(organizationId);
    if (music.tracks.length >= MAX_TRACKS) throw new BadRequestException(`At most ${MAX_TRACKS} tracks`);
    if (music.tracks.some((t) => t.pageUrl && t.pageUrl === input.pageUrl)) throw new BadRequestException('That track is already in your music');
    const res = await fetchAllowed(input.previewUrl);
    if (!res?.ok) throw new BadRequestException('The track could not be fetched; pick another one');
    const length = Number(res.headers.get('content-length') || 0);
    if (length > MAX_BYTES) throw new BadRequestException('That track is too big (over 15 MB)');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_BYTES) throw new BadRequestException('That track is too big (over 15 MB)');
    const mime = (res.headers.get('content-type') || 'audio/mpeg').split(';')[0];
    const ext = AUDIO_TYPES[mime] ?? 'mp3';
    const track = await this.storeTrack(organizationId, buffer, mime.startsWith('audio/') ? mime : 'audio/mpeg', `${input.title || 'track'}.${ext}`, {
      name: input.title,
      source: input.source === 'freesound' ? 'freesound' : 'openverse',
      license: String(input.license || 'cc0'),
      creator: input.creator ?? null,
      pageUrl: input.pageUrl ?? null,
      looks: (input.looks ?? []).filter((l) => (VIDEO_LOOKS as readonly string[]).includes(l)),
    });
    const next = { ...music, tracks: [...music.tracks, track] };
    await this.save(organizationId, next, actor.userId);
    return this.view(next);
  }

  /** One CC0 track per look's mood, so videos get music without any setup. */
  async addStarterTracks(organizationId: string, actor: { userId: string | null; role: string }) {
    this.assertApprover(actor.role);
    const added: string[] = [];
    let lastError: string | null = null;
    const { music: before } = await this.load(organizationId);
    const moods = MUSIC_MOODS.filter((m) => m.looks.length && !before.tracks.some((t) => m.looks.every((l) => t.looks?.includes(l))));
    // Searches run together; adding stays one at a time so the saved list never loses a track.
    const found = await Promise.all(
      moods.map((mood) =>
        this.search(organizationId, mood.query).catch((err) => {
          lastError = (err as Error).message;
          return [] as MusicResult[];
        }),
      ),
    );
    const used = new Set<string>();
    for (const [i, mood] of moods.entries()) {
      const results = found[i].filter((r) => !used.has(r.previewUrl));
      // Prefer 30 s – 3 min: loops well under a 15–60 s product video.
      const pick = results.find((r) => r.seconds != null && r.seconds >= 30 && r.seconds <= 180) ?? results[0];
      if (!pick) continue;
      used.add(pick.previewUrl);
      try {
        await this.importTrack(organizationId, actor, { ...pick, looks: mood.looks });
        added.push(pick.title);
      } catch (err) {
        this.logger.warn(`Starter track for ${mood.id} skipped: ${(err as Error).message}`);
      }
    }
    if (!added.length && lastError) throw new BadRequestException(lastError);
    return { added, ...(await this.get(organizationId)) };
  }

  async setFreesoundKey(organizationId: string, actor: { userId: string | null; role: string }, key: string | null) {
    this.assertApprover(actor.role);
    const clean = (key || '').trim();
    if (clean) {
      const res = await fetch(`https://freesound.org/apiv2/search/text/?query=piano&page_size=1&token=${encodeURIComponent(clean)}`, {
        headers: { 'User-Agent': UA },
      }).catch(() => null);
      if (!res?.ok) throw new BadRequestException('Freesound did not accept that API key');
    }
    const { music } = await this.load(organizationId);
    const next = { ...music, freesoundKey: clean || null };
    await this.save(organizationId, next, actor.userId);
    return this.view(next);
  }

  private async storeTrack(
    organizationId: string,
    buffer: Buffer,
    mime: string,
    fileName: string,
    meta: Omit<VideoMusicTrack, 'id' | 'key' | 'seconds'>,
  ): Promise<VideoMusicTrack> {
    const ext = AUDIO_TYPES[mime] ?? 'mp3';
    const tmp = join(tmpdir(), `music-${randomUUID()}.${ext}`);
    await writeFile(tmp, buffer);
    const info = await probe(tmp).catch(() => null);
    await unlink(tmp).catch(() => undefined);
    if (!info?.isAudio) throw new BadRequestException('That file has no sound we can read');
    const key = this.storage.buildObjectKey('products', organizationId, 'music', this.storage.buildUniqueFileName(fileName.slice(0, 80), mime));
    await this.storage.uploadBuffer(key, buffer, mime);
    return {
      id: randomUUID(),
      key,
      seconds: info.seconds ? Math.round(info.seconds) : null,
      ...meta,
      name: (meta.name || 'Track').replace(/\.[a-z0-9]+$/i, '').slice(0, 80),
    };
  }

  private assertApprover(role: string) {
    if (!['owner', 'admin', 'super_admin'].includes(role)) throw new ForbiddenException('Only an owner or admin can change video music');
  }

  async get(organizationId: string) {
    return this.view((await this.load(organizationId)).music);
  }

  async update(organizationId: string, actor: { userId: string | null; role: string }, patch: { enabled?: boolean; volume?: number; trackLooks?: Record<string, string[]> }) {
    this.assertApprover(actor.role);
    const { music } = await this.load(organizationId);
    const next = readMusic({
      ...music,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(patch.volume !== undefined ? { volume: Number(patch.volume) } : {}),
    });
    if (patch.trackLooks) {
      const allowed = new Set<string>(VIDEO_LOOKS);
      next.tracks = next.tracks.map((t) =>
        patch.trackLooks![t.id] ? { ...t, looks: patch.trackLooks![t.id].filter((l) => allowed.has(l)) } : t,
      );
    }
    await this.save(organizationId, next, actor.userId);
    return this.view(next);
  }

  async addTrack(
    organizationId: string,
    actor: { userId: string | null; role: string },
    input: { fileName: string; mimeType: string; fileData: string; name?: string },
  ) {
    this.assertApprover(actor.role);
    const buffer = Buffer.from(String(input.fileData || '').replace(/^data:[^,]+,/, ''), 'base64');
    const file = { buffer, mimetype: String(input.mimeType || ''), originalname: String(input.fileName || ''), size: buffer.length };
    const name = input.name;
    const ext = AUDIO_TYPES[(file?.mimetype || '').split(';')[0].toLowerCase()];
    if (!file?.buffer || !ext) throw new BadRequestException('Upload an MP3, M4A, AAC, WAV or OGG file');
    if (file.size > MAX_BYTES) throw new BadRequestException('Keep a music file under 15 MB');
    const { music } = await this.load(organizationId);
    if (music.tracks.length >= MAX_TRACKS) throw new BadRequestException(`At most ${MAX_TRACKS} tracks`);
    const track = await this.storeTrack(organizationId, file.buffer, file.mimetype, file.originalname || `track.${ext}`, {
      name: name || file.originalname || 'Track',
      looks: [],
      source: 'upload',
      // The org uploads music it may use (its own or licensed).
      license: 'own',
      creator: null,
      pageUrl: null,
    });
    const next = { ...music, tracks: [...music.tracks, track] };
    await this.save(organizationId, next, actor.userId);
    return this.view(next);
  }

  async removeTrack(organizationId: string, actor: { userId: string | null; role: string }, trackId: string) {
    this.assertApprover(actor.role);
    const { music } = await this.load(organizationId);
    const track = music.tracks.find((t) => t.id === trackId);
    if (!track) throw new NotFoundException('Track not found');
    await this.storage.delete(track.key).catch(() => undefined);
    const next = { ...music, tracks: music.tracks.filter((t) => t.id !== trackId) };
    await this.save(organizationId, next, actor.userId);
    return this.view(next);
  }

  /**
   * Mixes a track into a finished video. Returns the new file, or the original when music is off,
   * there is no track, or mixing fails (a video is never lost over its music).
   */
  async mixInto(organizationId: string, videoFile: string, dir: string, look: string | null): Promise<{ file: string; trackName: string | null }> {
    try {
      const { music } = await this.load(organizationId);
      if (!music.enabled) return { file: videoFile, trackName: null };
      const picked = pickTrack(music, look);
      if (!picked) return { file: videoFile, trackName: null };
      const obj = await this.storage.readObject(picked.track.key);
      if (!obj?.buffer && !obj?.path) return { file: videoFile, trackName: null };
      const musicFile = obj.path ?? join(dir, `music-${picked.track.id}`);
      if (obj.buffer) await writeFile(musicFile, obj.buffer);
      const info = await probe(videoFile);
      // Without a known length the mix could cut the video to nothing: keep it silent instead.
      if (!(info.seconds >= 1)) return { file: videoFile, trackName: null };
      const out = join(dir, 'with-music.mp4');
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...musicMixArgs(videoFile, musicFile, out, info.seconds, music.volume, info.hasAudio)]);
      const mixed = await probe(out).catch(() => null);
      if (!mixed || mixed.seconds < info.seconds - 1) return { file: videoFile, trackName: null };
      // Only the round-robin pointer moves (settings saved meanwhile stay as they are).
      await this.db
        .update(videoDesignSettings)
        .set({ music: sql`jsonb_set(coalesce(${videoDesignSettings.music}, '{}'::jsonb), '{next}', to_jsonb(${picked.next}::int))` })
        .where(eq(videoDesignSettings.organizationId, organizationId))
        .catch(() => undefined);
      return { file: out, trackName: picked.track.name };
    } catch (err) {
      this.logger.warn(`Video music skipped: ${(err as Error).message}`);
      return { file: videoFile, trackName: null };
    }
  }
}
