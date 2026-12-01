/**
 * The presenter clip of an avatar video, made on the server from the project's own narration:
 * a real-looking HeyGen presenter (the org's HeyGen Connected App, lip-synced to the narration
 * audio) or the free Studio cartoon presenter (the stock avatars, rendered headless). Pure helpers:
 * input checks, the job state and reading HeyGen's answers. English errors.
 */
import {
  pickList,
  pickString,
  videoState,
} from '../../heygen-videos/heygen-videos.util.js';
import { isRemoteId } from '../providers/video-provider.util.js';
import { stripSpeechTags } from '../tts/tts.util.js';
import { BACKGROUND_IDS, STOCK_AVATAR_IDS } from './avatar-take.util.js';

export const AVATAR_CLIP_SOURCES = ['heygen', 'studio'] as const;
export type AvatarClipSource = (typeof AVATAR_CLIP_SOURCES)[number];

export type AvatarClipStatus =
  'queued' | 'voicing' | 'rendering' | 'waiting' | 'saving' | 'done' | 'failed';

/** Kept in Redis per project while a clip is made (and for a while after). */
export interface AvatarClipState {
  status: AvatarClipStatus;
  source: AvatarClipSource;
  /** HeyGen avatar look id (source heygen). */
  lookId?: string | null;
  /** Stock presenter id (source studio). */
  stockId?: string | null;
  backgroundId?: string | null;
  /** HeyGen video id once the clip was asked for (never asked twice). */
  heygenVideoId?: string | null;
  /** FR-24: made on Leadhood's platform account (charged in credits), not the org's connection. */
  platform?: boolean;
  /** Made on another org's HeyGen connection (platform-shared): Leadhood pays, so credits are charged. */
  sharedAccount?: boolean;
  /** Name of the credit hold made at start (platform / shared account); freed when the clip fails or is saved. */
  creditHoldId?: string | null;
  /** The narration the clip speaks: its word times and length (used when the clip is saved). */
  words?: Array<{ text: string; startMs: number; endMs: number }>;
  durationMs?: number;
  /** The narration audio stored for HeyGen to download (removed when the clip is saved). */
  audioKey?: string | null;
  polls?: number;
  takeKey?: string | null;
  /** A short test clip (5 or 10 s of the script) to check voice and lips before the full one. */
  testSeconds?: number | null;
  /** The test clip (not a take of the video; the next test replaces it). */
  testKey?: string | null;
  /** More than one avatar: the scenes asked for, then (while made) each scene's part. */
  scenes?: AvatarClipScene[] | null;
  parts?: AvatarClipScenePart[] | null;
  /** The video's shape (scenes are joined at this size). */
  aspect?: '9:16' | '16:9' | '1:1' | null;
  error?: string | null;
  /** A fresh HeyGen consent link when the avatar still needs the consent of the person in it. */
  consentUrl?: string | null;
  startedBy?: string | null;
  startedAt: string;
  updatedAt: string;
}

/** The error HeyGen gives for a private avatar whose person has not agreed yet. */
export const isAvatarConsentError = (msg: string | null | undefined): boolean =>
  /avatar_consent_required|requires consent/i.test(String(msg ?? ''));

/** The avatar group named in a HeyGen consent error, or null. */
export function consentGroupId(msg: string | null | undefined): string | null {
  return String(msg ?? '').match(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] ?? null;
}

export interface AvatarClipInput {
  source: AvatarClipSource;
  lookId: string | null;
  stockId: string | null;
  backgroundId: string;
  confirm: boolean;
  /** 5 or 10 = a short test clip of the script start; null = the full clip. */
  testSeconds: number | null;
  /** More than one avatar: runs of script lines with their presenter (null = one presenter). */
  scenes: AvatarClipScene[] | null;
}

/** One scene of a video with more than one avatar: this many script lines, said by this presenter. */
export interface AvatarClipScene {
  lines: number;
  source: AvatarClipSource;
  lookId: string | null;
  stockId: string | null;
  backgroundId: string;
}

/** A scene while its clip is made: its piece of the narration and where its clip is. */
export interface AvatarClipScenePart extends AvatarClipScene {
  startMs: number;
  endMs: number;
  heygenVideoId?: string | null;
  /** The scene's piece of the narration, stored for HeyGen to download. */
  audioKey?: string | null;
  /** The scene's finished clip in storage. */
  key?: string | null;
}

/** At most this many scenes (each HeyGen scene is its own paid clip). */
export const AVATAR_MAX_SCENES = 20;

/** Lengths a test clip can have (seconds). */
export const AVATAR_TEST_SECONDS = [5, 10] as const;
/** Spoken words per second used to cut the script for a test clip (about 150 a minute). */
const WORDS_PER_SECOND = 2.6;

/** The script cut to its first few seconds of speech (whole words, lines kept in order). */
export function trimScriptForTest<T extends { lines?: Array<{ text: string }> } | null>(script: T, seconds: number): T {
  if (!script?.lines?.length) return script;
  let budget = Math.max(3, Math.round(seconds * WORDS_PER_SECOND));
  const lines: Array<{ text: string }> = [];
  for (const line of script.lines) {
    if (budget <= 0) break;
    const words = stripSpeechTags(String(line.text || '')).split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const kept = words.slice(0, budget);
    budget -= kept.length;
    lines.push({ ...line, text: kept.join(' ') });
  }
  return { ...script, lines } as T;
}

/** HeyGen is asked again every 30 s; after 90 checks (45 min) the clip is given up. */
export const AVATAR_CLIP_POLL_MS = 30_000;
export const AVATAR_CLIP_MAX_POLLS = 90;
/** A clip job not updated for this long was cut off (restart / deploy). */
export const AVATAR_CLIP_STALE_MS = 20 * 60 * 1000;
/** The narration link HeyGen downloads from lives this long. */
export const AVATAR_AUDIO_LINK_SECONDS = 6 * 3600;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Checks the request to make a presenter clip. */
export function parseAvatarClipInput(
  raw: unknown,
): { ok: true; value: AvatarClipInput } | { ok: false; error: string } {
  const src = isObj(raw) ? raw : {};
  const main = parsePresenter(src);
  if (!main.ok) return main;
  const testSeconds =
    src.testSeconds === undefined || src.testSeconds === null ? null : Number(src.testSeconds);
  if (testSeconds !== null && !(AVATAR_TEST_SECONDS as readonly number[]).includes(testSeconds)) {
    return { ok: false, error: 'testSeconds must be 5 or 10.' };
  }
  let scenes: AvatarClipScene[] | null = null;
  if (src.scenes !== undefined && src.scenes !== null) {
    if (!Array.isArray(src.scenes) || !src.scenes.length) {
      return { ok: false, error: 'scenes must be a list of scenes.' };
    }
    if (src.scenes.length > AVATAR_MAX_SCENES) {
      return { ok: false, error: 'A video can have at most 20 avatar scenes.' };
    }
    scenes = [];
    for (const s of src.scenes) {
      const one = parsePresenter(isObj(s) ? s : {});
      if (!one.ok) return one;
      const lines = isObj(s) ? Number(s.lines) : NaN;
      if (!Number.isInteger(lines) || lines < 1 || lines > 500) {
        return { ok: false, error: 'Each scene needs its number of script lines (lines).' };
      }
      const { confirm: _c, ...presenter } = one.value;
      void _c;
      scenes.push({ ...presenter, lines });
    }
    // One presenter in every scene is a normal clip.
    if (new Set(scenes.map(scenePresenterId)).size < 2) scenes = null;
  }
  return { ok: true, value: { ...main.value, testSeconds, scenes } };
}

/** The script lines the narration speaks (the same lines narrationText joins, in order). */
export function spokenLines(script: unknown): string[] {
  const lines = (script as { lines?: Array<{ text?: unknown }> } | null)?.lines;
  return (Array.isArray(lines) ? lines : [])
    .map((l) => stripSpeechTags(String(l?.text ?? '')))
    .filter(Boolean);
}

/**
 * Seconds a presenter clip is held in credits for before it is made: the test length for a 5 / 10 s
 * test, else the script read at WORDS_PER_SECOND with a 20% margin (5 s to 3 min). Was a flat 60 s,
 * so a 5 s test held ~1,900 credits and a second try within 20 min said "credits used up".
 */
export function avatarClipEstimateSeconds(script: unknown, testSeconds: number | null | undefined): number {
  if (testSeconds && testSeconds > 0) return Math.ceil(testSeconds);
  const words = spokenLines(script).join(' ').split(/\s+/).filter(Boolean).length;
  const seconds = Math.ceil((words / WORDS_PER_SECOND) * 1.2);
  return Math.min(180, Math.max(5, seconds));
}

/** One id per presenter (to tell scenes apart). */
export function scenePresenterId(s: Pick<AvatarClipScene, 'source' | 'lookId' | 'stockId' | 'backgroundId'>): string {
  return s.source === 'heygen' ? `heygen:${s.lookId}` : `studio:${s.stockId}:${s.backgroundId}`;
}

/**
 * The scenes for the script actually spoken (a test clip speaks only its first lines): scenes past
 * the end are dropped, the last one is cut short, and next scenes with the same presenter join.
 */
export function scenesForLines(scenes: AvatarClipScene[], lineCount: number): AvatarClipScene[] {
  const out: AvatarClipScene[] = [];
  let left = lineCount;
  for (const s of scenes) {
    if (left <= 0) break;
    const lines = Math.min(s.lines, left);
    left -= lines;
    const last = out[out.length - 1];
    if (last && scenePresenterId(last) === scenePresenterId(s)) last.lines += lines;
    else out.push({ ...s, lines });
  }
  // Lines past the last scene (should not happen): the last presenter says them.
  if (left > 0 && out.length) out[out.length - 1].lines += left;
  return out;
}

/**
 * Where each scene starts and ends in the narration (ms). Scene borders follow the script's words:
 * the border after N script words sits in the pause before the matching spoken word (the spoken
 * words can differ a little: numbers read out, brand-word fixes). Without word times the length is
 * shared by word count.
 */
export function sceneTimes(
  lineWords: number[],
  scenes: Array<Pick<AvatarClipScene, 'lines'>>,
  words: Array<{ startMs: number; endMs: number }>,
  durationMs: number,
): Array<{ startMs: number; endMs: number }> {
  const total = lineWords.reduce((a, b) => a + b, 0) || 1;
  const spoken = words.length;
  const borderAt = (scriptWords: number): number => {
    const share = Math.min(1, scriptWords / total);
    if (!spoken) return Math.round(share * durationMs);
    const idx = Math.round(share * spoken);
    if (idx <= 0) return 0;
    if (idx >= spoken) return durationMs;
    return Math.round((words[idx - 1].endMs + words[idx].startMs) / 2);
  };
  const out: Array<{ startMs: number; endMs: number }> = [];
  let line = 0;
  let wordsSoFar = 0;
  let start = 0;
  scenes.forEach((s, i) => {
    for (let k = 0; k < s.lines; k++) wordsSoFar += lineWords[line++] ?? 0;
    const end = i === scenes.length - 1 ? durationMs : Math.max(start, Math.min(durationMs, borderAt(wordsSoFar)));
    out.push({ startMs: start, endMs: end });
    start = end;
  });
  return out;
}

function parsePresenter(
  src: Record<string, unknown>,
): { ok: true; value: Omit<AvatarClipInput, 'testSeconds' | 'scenes'> } | { ok: false; error: string } {
  const source = (
    typeof src.source === 'string' ? src.source.trim() : ''
  ) as AvatarClipSource;
  if (!(AVATAR_CLIP_SOURCES as readonly string[]).includes(source)) {
    return { ok: false, error: 'source must be heygen or studio.' };
  }
  const backgroundId =
    typeof src.backgroundId === 'string' && src.backgroundId.trim()
      ? src.backgroundId.trim()
      : 'studio';
  if (!(BACKGROUND_IDS as readonly string[]).includes(backgroundId)) {
    return {
      ok: false,
      error: `backgroundId must be one of: ${BACKGROUND_IDS.join(', ')}.`,
    };
  }
  if (source === 'heygen') {
    const lookId = typeof src.lookId === 'string' ? src.lookId.trim() : '';
    if (!lookId || !isRemoteId(lookId)) {
      return { ok: false, error: 'Pick a HeyGen presenter (lookId) first.' };
    }
    return {
      ok: true,
      value: {
        source,
        lookId,
        stockId: null,
        backgroundId,
        confirm: src.confirm === true,
      },
    };
  }
  const stockId =
    typeof src.stockId === 'string' && src.stockId.trim()
      ? src.stockId.trim()
      : 'aarav';
  if (!(STOCK_AVATAR_IDS as readonly string[]).includes(stockId)) {
    return {
      ok: false,
      error: `stockId must be one of: ${STOCK_AVATAR_IDS.join(', ')}.`,
    };
  }
  return {
    ok: true,
    value: {
      source,
      lookId: null,
      stockId,
      backgroundId,
      confirm: src.confirm === true,
    },
  };
}

/** A clip is being made (the person waits; a second start is refused). */
export function avatarClipBusy(
  state: AvatarClipState | null,
  now = Date.now(),
): boolean {
  if (!state) return false;
  if (state.status === 'done' || state.status === 'failed') return false;
  // HeyGen keeps working while we wait between checks: those are busy for longer.
  const limit =
    state.status === 'waiting'
      ? AVATAR_CLIP_POLL_MS * (AVATAR_CLIP_MAX_POLLS + 4)
      : AVATAR_CLIP_STALE_MS;
  return now - Date.parse(state.updatedAt) < limit;
}

/** What the person sees: the state without the word list and storage keys. */
export function avatarClipView(
  state: AvatarClipState | null,
  now = Date.now(),
) {
  if (!state) return { status: 'none' as const };
  const cutOff =
    !avatarClipBusy(state, now) &&
    state.status !== 'done' &&
    state.status !== 'failed';
  return {
    status: cutOff ? ('failed' as const) : state.status,
    source: state.source,
    lookId: state.lookId ?? null,
    stockId: state.stockId ?? null,
    backgroundId: state.backgroundId ?? null,
    durationMs: state.durationMs ?? null,
    testSeconds: state.testSeconds ?? null,
    scenes: state.scenes?.length ?? 0,
    error: cutOff
      ? 'Making the presenter clip was cut off (the server restarted). Make it again.'
      : (state.error ?? null),
    consentUrl: state.status === 'failed' ? (state.consentUrl ?? null) : null,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
  };
}

/** The HeyGen aspect for the project's shape. */
export function heygenAspect(
  aspect: string | null | undefined,
): '9:16' | '16:9' | '1:1' {
  return aspect === '16:9' || aspect === '1:1' ? aspect : '9:16';
}

export interface HeygenLook {
  id: string;
  name: string;
  /** A picture of the presenter, when HeyGen gives one. */
  imageUrl: string | null;
  /** A short sample clip, when HeyGen gives one. */
  videoUrl: string | null;
  gender: string | null;
  /** The account's own avatar (true) or one of HeyGen's stock presenters. */
  own: boolean;
  /** The avatar's own voice in HeyGen (a digital twin speaks with the voice it was trained on). */
  voiceId: string | null;
  /** The HeyGen avatar (person) this look belongs to: the picker groups looks by it. */
  groupId: string | null;
}

const httpsOrNull = (v: string | null): string | null =>
  v && /^https:\/\//i.test(v) ? v.slice(0, 2000) : null;

/** The presenters from list_avatar_looks (only finished ones), as the picker shows them. */
export function heygenLooks(raw: unknown, own: boolean): HeygenLook[] {
  const out: HeygenLook[] = [];
  const list = pickList(raw, ['data', 'looks', 'items', 'avatars']);
  // A look without a voice of its own (e.g. a motion look of a digital twin) speaks with the voice
  // of another look of the same avatar, so the person still gets "the avatar's own voice".
  const groupVoice = new Map<string, string>();
  for (const l of list) {
    if (!isObj(l)) continue;
    const g = pickString(l, ['group_id', 'avatar_group_id', 'groupId']);
    const v = pickString(l, ['default_voice_id', 'voice_id', 'defaultVoiceId']);
    if (g && v && isRemoteId(v) && (!groupVoice.has(g) || l.avatar_type === 'digital_twin')) groupVoice.set(g, v);
  }
  for (const l of list) {
    if (!isObj(l)) continue;
    const id = pickString(l, ['id', 'look_id', 'avatar_id']);
    if (!id || !isRemoteId(id)) continue;
    const status = typeof l.status === 'string' ? l.status.toLowerCase() : '';
    if (
      status &&
      status !== 'completed' &&
      status !== 'ready' &&
      status !== 'active'
    )
      continue;
    out.push({
      id,
      name: (
        pickString(l, ['name', 'look_name', 'avatar_name']) || 'Presenter'
      ).slice(0, 120),
      imageUrl: httpsOrNull(
        pickString(l, [
          'preview_image_url',
          'image_url',
          'thumbnail_url',
          'preview_image',
        ]),
      ),
      videoUrl: httpsOrNull(
        pickString(l, ['preview_video_url', 'video_url', 'preview_video']),
      ),
      gender: pickString(l, ['gender']),
      own,
      voiceId: (() => {
        const v = pickString(l, ['default_voice_id', 'voice_id', 'defaultVoiceId']);
        if (v && isRemoteId(v)) return v;
        const g = pickString(l, ['group_id', 'avatar_group_id', 'groupId']);
        return (g && groupVoice.get(g)) || null;
      })(),
      groupId: (() => {
        const g = pickString(l, ['group_id', 'avatar_group_id', 'groupId']);
        return g && isRemoteId(g) ? g : null;
      })(),
    });
  }
  return out;
}

/** The video id create_video_from_avatar answered with, or null. */
export function heygenCreatedVideoId(raw: unknown): string | null {
  const id = pickString(raw, [
    'video_id',
    'videoId',
    'id',
    'data.video_id',
    'data.id',
    'video.id',
  ]);
  return id && isRemoteId(id) ? id : null;
}

/** get_video's answer: still working, failed (with HeyGen's reason) or done (with the file link). */
export function heygenVideoResult(
  raw: unknown,
):
  | { state: 'working' }
  | { state: 'failed'; error: string }
  | { state: 'done'; url: string | null } {
  const detail =
    isObj(raw) && raw.status === undefined && isObj(raw.data) ? raw.data : raw;
  const state = videoState(isObj(detail) ? detail.status : undefined);
  if (state === 'failed') {
    return {
      state: 'failed',
      error: (
        pickString(detail, ['failure_message', 'error.message', 'error']) ||
        'HeyGen could not make this clip.'
      ).slice(0, 300),
    };
  }
  if (state !== 'completed') return { state: 'working' };
  return {
    state: 'done',
    url: pickString(detail, ['video_url', 'url', 'download_url']),
  };
}

/** The audio link (and seconds, when given) that HeyGen's speech tool answered with, or null. */
export function heygenSpeechResult(raw: unknown): { url: string; seconds: number | null } | null {
  const url = pickString(raw, ['audio_url', 'audioUrl', 'url', 'data.audio_url', 'data.url']);
  if (!url || !/^https:\/\//i.test(url)) return null;
  const n = Number(pickString(raw, ['duration', 'duration_seconds', 'data.duration']) ?? NaN);
  return { url, seconds: Number.isFinite(n) && n > 0 ? n : null };
}
