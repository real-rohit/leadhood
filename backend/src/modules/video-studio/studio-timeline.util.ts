import { backgroundMediaKeys } from './background/studio-background.util.js';
/**
 * Video Studio: builds and checks Timeline v1 (the shared edit decision list). Pure functions,
 * no I/O. Times are integer milliseconds; media keys are R2 keys.
 */
import type { StudioArollCut } from './studio-cut.util';
import {
  arollOutMs,
  type VoiceEnhance,
  cutTransitionSchema,
  effectsSchema,
  voiceEnhanceSchema,
  zoomKeyframeSchema,
} from './render/timeline.types.js';
import {
  STUDIO_ASPECTS,
  captionOptionsFromPolish,
  type StudioPolishSettings,
  TIMELINE_LOOK_PRESETS,
  type StudioAspect,
  type StudioAssetKind,
  type StudioAssetStatus,
  type StudioBrollSlot,
  type StudioOrgSettings,
  type StudioProjectMode,
  type StudioTimelineMeta,
  type StudioTitleCard,
  type StudioStickyNote,
  type TimelineAroll,
  type TimelineBroll,
  type TimelineBrollKind,
  type TimelineCaptionWord,
  type TimelineFaceBox,
  type TimelineLookPreset,
  type TimelineMotion,
  type TimelineOverlay,
  type TimelineOverlayKind,
  type TimelineTransition,
  type TimelineV1,
} from './studio.types';

export const TIMELINE_FPS = 30;
export const TIMELINE_TARGET_LUFS = -14;
/** No B-roll over the opening hook: the viewer sees the person first. */
export const TIMELINE_HOOK_GUARD_MS = 1500;
/** B-roll covers at most this share of the talking track. */
export const TIMELINE_MAX_BROLL_COVERAGE = 0.6;
/** Avatar videos: the presenter is an AI clip, so screens may cover more of the talk (hook and CTA stay the presenter's). */
export const TIMELINE_MAX_BROLL_COVERAGE_AVATAR = 0.85;
/** A B-roll shorter than this is not worth a cut. */
export const TIMELINE_MIN_BROLL_MS = 800;
export const TIMELINE_END_CARD_MS = 3000;
/** How long an on-screen title card stays up (shorter when its line is shorter). */
export const TIMELINE_TITLE_CARD_MS = 2800;
const TIMELINE_TITLE_CARD_MIN_MS = 1200;
export const TIMELINE_MUSIC_VOLUME = 0.18;
/** Music that is the only sound of the video. */
export const TIMELINE_MUSIC_ONLY_VOLUME = 0.7;
/** Shortest A-roll clip the checker accepts (the editor may trim below the cutter's 400 ms). */
export const TIMELINE_MIN_AROLL_MS = 100;
/** One frame at 30 fps: tolerance for gaps and overlaps. */
const FRAME_MS = 34;

const TIMELINE_BROLL_KINDS: TimelineBrollKind[] = [
  'product_photo',
  'product_video',
  'ai_video',
  'ai_image',
  'stock',
];
const TIMELINE_TRANSITIONS: TimelineTransition[] = [
  'cut',
  'fade',
  'slide',
  'zoom',
];
const TIMELINE_MOTIONS: TimelineMotion[] = [
  'kenburns_in',
  'kenburns_out',
  'pan_left',
  'pan_right',
  'none',
];
const TIMELINE_OVERLAY_KINDS: TimelineOverlayKind[] = [
  'logo',
  'lower_third',
  'cta',
  'text',
  'sticker',
  'shape',
];
const IMAGE_KEY = /\.(jpe?g|png|webp|gif|avif|heic)$/i;

export interface StudioLineTimeMs {
  startMs: number;
  endMs: number;
}

export interface StudioTimelineAssetInput {
  id: string;
  slotId: string | null;
  kind: StudioAssetKind;
  mediaKey: string | null;
  /** Length of a video file; null for images. */
  durationMs: number | null;
  status: StudioAssetStatus;
}

/** Result of the auto grade step: the look to use when the setting is 'auto'. */
export interface StudioTimelineGrade {
  preset: TimelineLookPreset;
  intensity?: number;
  denoise?: boolean;
}

export interface StudioTimelineBrand {
  logoKey: string | null;
  headline: string;
  ctaText: string;
  contactLine: string;
}

export interface BuildTimelineV1Input {
  aspect: StudioAspect;
  /** From buildArollCuts, in output order. */
  cuts: StudioArollCut[];
  /** Take id -> R2 key to cut from (raw take or proxy). */
  takeKeys: Record<string, string>;
  /** Take id -> face box at record start. */
  faceBoxes?: Record<string, TimelineFaceBox | null | undefined>;
  /** From remapWords (output time, no fillers). */
  captionWords: TimelineCaptionWord[];
  /** null = the style from settings (the animated preset when animated captions are on). */
  captionStyleId: string | null;
  /** Product names (and other words) the captions light up; from the script's products. */
  captionKeywords?: string[];
  /** Animated caption look; null / undefined = plain captions. */
  polish?: StudioPolishSettings | null;
  slots: StudioBrollSlot[];
  /** From lineOutputTimesMs(cuts). */
  lineTimesMs: Record<string, StudioLineTimeMs>;
  assets: StudioTimelineAssetInput[];
  /** Org settings with the project overrides already merged in. */
  settings: StudioOrgSettings;
  grade?: StudioTimelineGrade | TimelineLookPreset | null;
  musicTrackKey: string | null;
  brand: StudioTimelineBrand;
  /** false = no end card for this build even when the setting is on. */
  endCard?: boolean | { durMs?: number } | null;
  /**
   * On-screen title cards the AI wrote with the scenes: each becomes an animated card at the top
   * from the start of its line (drawn as a lower third at the top, with its whoosh).
   */
  titleCards?: StudioTitleCard[] | null;
  /** Sticky notes the AI wrote: they pop in one by one on their line (drawn by the caption layer). */
  stickyNotes?: StudioStickyNote[] | null;
  /** Lines that carry the call to action: no B-roll over them. */
  ctaLineIds?: string[];
  /** Lines where the person should stay on screen: their B-roll is a small picture (pip). */
  pipLineIds?: string[];
  /**
   * faceless: no presenter, so B-roll may cover the whole talk (also the hook and the CTA line),
   * layout is always full and pictures stretch over small gaps. Default: on_camera rules.
   */
  mode?: StudioProjectMode | null;
  /**
   * Voice clean-up for the talking track. Recorded voices get the 'clear' preset by default
   * (the processor passes the earlier timeline's choice when there is one); absent = none.
   */
  voiceEnhance?: VoiceEnhance | null;
  /** Volume 0..1 of the AI clips' own sound (Veo native audio); 0 / absent = muted clips. */
  brollAudio?: number | null;
  /** Music is the video's sound: it plays even when the music setting is off, not ducked. */
  musicOnly?: boolean | null;
}

const clamp01 = (v: unknown, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(1, Math.max(0, n));
};
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);
/** Output length of a talking clip (its speed applied). */
const clipDur = (c: TimelineAroll): number =>
  c.srcOutMs > c.srcInMs ? arollOutMs(c) : c.srcOutMs - c.srcInMs;

/** Where each script line lands on the output when the cuts are laid back to back. */
export function lineOutputTimesMs(
  cuts: StudioArollCut[],
): Record<string, StudioLineTimeMs> {
  const out: Record<string, StudioLineTimeMs> = {};
  let atMs = 0;
  for (const cut of cuts ?? []) {
    const durMs = cut.srcOutMs - cut.srcInMs;
    if (!(durMs > 0)) continue;
    const cur = out[cut.lineId];
    if (cur) cur.endMs = atMs + durMs;
    else out[cut.lineId] = { startMs: atMs, endMs: atMs + durMs };
    atMs += durMs;
  }
  return out;
}

function brollKindOf(asset: StudioTimelineAssetInput): TimelineBrollKind {
  return asset.kind === 'showcase' ? 'product_video' : asset.kind;
}

function isImageAsset(asset: StudioTimelineAssetInput): boolean {
  if (asset.kind === 'product_photo' || asset.kind === 'ai_image') return true;
  if (asset.kind === 'stock') return IMAGE_KEY.test(asset.mediaKey ?? '');
  return false;
}

/** End of the talking track. */
function arollEndMs(t: Pick<TimelineV1, 'aroll'>): number {
  let end = 0;
  for (const c of t.aroll ?? []) end = Math.max(end, c.atMs + clipDur(c));
  return end;
}

/**
 * Length of the finished video: the talking track, plus an end card (a `cta` overlay that starts
 * where the talking ends).
 */
export function timelineDurationMs(
  t: Pick<TimelineV1, 'aroll' | 'overlays'>,
): number {
  const talkEnd = arollEndMs(t);
  let end = talkEnd;
  for (const o of t.overlays ?? []) {
    if (o.kind === 'cta' && o.atMs >= talkEnd - FRAME_MS) {
      end = Math.max(end, o.atMs + o.durMs);
    }
  }
  return end;
}

/**
 * Builds the first editable timeline from the pipeline results.
 *
 * - A-roll: the cuts back to back.
 * - B-roll: each slot with a ready asset sits over its line (startPct..endPct of the line's
 *   output time), never in the first 1.5 s, never over a CTA line, never overlapping, and all
 *   B-roll together covers at most 60% of the talking track (85% in an avatar video; later ones
 *   are trimmed or left out).
 *   Images move (Ken Burns in / out in turn); videos are cut to their own length.
 * - Overlays: the logo for the whole video, a CTA end card for 3 s after the talking ends.
 * - Faceless (`mode: 'faceless'`): B-roll covers up to 100% from the first frame, may sit over the
 *   CTA line, is always full screen, and each picture runs on to the next B-roll so the plain
 *   narration frame never flashes between them. The end card still follows the talking.
 */
export function buildTimelineV1(input: BuildTimelineV1Input): {
  timeline: TimelineV1;
  meta: StudioTimelineMeta;
} {
  const { settings } = input;

  // ---- A-roll ----
  const aroll: TimelineAroll[] = [];
  let atMs = 0;
  for (const cut of input.cuts ?? []) {
    const durMs = cut.srcOutMs - cut.srcInMs;
    if (!(durMs > 0)) continue;
    const takeKey = input.takeKeys?.[cut.takeId];
    if (!takeKey) {
      throw new Error(`No media key for take ${cut.takeId}`);
    }
    const faceBox = input.faceBoxes?.[cut.takeId];
    aroll.push({
      id: `a${aroll.length + 1}`,
      takeKey,
      srcInMs: cut.srcInMs,
      srcOutMs: cut.srcOutMs,
      atMs,
      ...(faceBox ? { faceBox: { ...faceBox } } : {}),
    });
    atMs += durMs;
  }
  const talkMs = atMs;

  // ---- B-roll ----
  const assetBySlot = new Map<string, StudioTimelineAssetInput>();
  for (const asset of input.assets ?? []) {
    if (!asset?.slotId || asset.status !== 'ready' || !asset.mediaKey) continue;
    if (!assetBySlot.has(asset.slotId)) assetBySlot.set(asset.slotId, asset);
  }
  const faceless = input.mode === 'faceless';
  const clipAudio = clamp01(input.brollAudio ?? 0, 0);
  const ctaLines = new Set(faceless ? [] : (input.ctaLineIds ?? []));
  const pipLines = new Set(faceless ? [] : (input.pipLineIds ?? []));
  const ctaRanges = [...ctaLines]
    .map((id) => input.lineTimesMs?.[id])
    .filter((r): r is StudioLineTimeMs => !!r);

  interface Wanted {
    slot: StudioBrollSlot;
    asset: StudioTimelineAssetInput;
    startMs: number;
    endMs: number;
  }
  const wanted: Wanted[] = [];
  const seenSlots = new Set<string>();
  for (const slot of input.slots ?? []) {
    if (!slot || slot.kind === 'none' || seenSlots.has(slot.id)) continue;
    if (ctaLines.has(slot.lineId)) continue;
    const asset = assetBySlot.get(slot.id);
    const line = input.lineTimesMs?.[slot.lineId];
    if (!asset || !line || !(line.endMs > line.startMs)) continue;
    seenSlots.add(slot.id);
    let fromPct = clamp01(slot.startPct, 0);
    let toPct = clamp01(slot.endPct, 1);
    if (toPct <= fromPct) {
      fromPct = 0;
      toPct = 1;
    }
    const lineMs = line.endMs - line.startMs;
    wanted.push({
      slot,
      asset,
      startMs: Math.round(line.startMs + fromPct * lineMs),
      endMs: Math.round(line.startMs + toPct * lineMs),
    });
  }
  wanted.sort((a, b) => a.startMs - b.startMs);

  const broll: TimelineBroll[] = [];
  const meta: StudioTimelineMeta = { brollAssets: {} };
  const budgetMs = Math.floor(
    talkMs *
      (faceless
        ? 1
        : input.mode === 'avatar'
          ? TIMELINE_MAX_BROLL_COVERAGE_AVATAR
          : TIMELINE_MAX_BROLL_COVERAGE),
  );
  const hookGuardMs = faceless ? 0 : TIMELINE_HOOK_GUARD_MS;
  let usedMs = 0;
  let prevEndMs = 0;
  let imageCount = 0;
  for (const w of wanted) {
    let startMs = Math.max(w.startMs, hookGuardMs, prevEndMs);
    let endMs = Math.min(w.endMs, talkMs);
    // Keep clear of the CTA line(s).
    for (const r of ctaRanges) {
      if (startMs < r.endMs && endMs > r.startMs) {
        if (startMs < r.startMs) endMs = r.startMs;
        else startMs = r.endMs;
      }
    }
    const image = isImageAsset(w.asset);
    if (!image && w.asset.durationMs && w.asset.durationMs > 0) {
      endMs = Math.min(endMs, startMs + Math.floor(w.asset.durationMs));
    }
    endMs = Math.min(endMs, startMs + (budgetMs - usedMs));
    const durMs = endMs - startMs;
    if (durMs < TIMELINE_MIN_BROLL_MS) continue;

    const kind = brollKindOf(w.asset);
    const id = `b_${w.slot.id}`;
    const motion: TimelineMotion = image
      ? imageCount++ % 2 === 0
        ? 'kenburns_in'
        : 'kenburns_out'
      : 'none';
    broll.push({
      id,
      kind,
      mediaKey: w.asset.mediaKey as string,
      atMs: startMs,
      durMs,
      layout: pipLines.has(w.slot.lineId) ? 'pip' : 'full',
      motion,
      transition: TIMELINE_TRANSITIONS.includes(
        settings.broll?.defaultTransition,
      )
        ? settings.broll.defaultTransition
        : 'fade',
      ...(w.slot.description && (kind === 'ai_video' || kind === 'ai_image')
        ? { prompt: w.slot.description }
        : {}),
      ...(kind === 'ai_video' && clipAudio > 0 ? { audio: clipAudio } : {}),
      // The person's own file: the part to show large and the click point the AI picked.
      // Without a focus it is shown whole over a blurred copy, never cut to fill the frame (a wide
      // app screen cut to 9:16 showed only a meaningless middle strip).
      ...(w.slot.assetKey && w.slot.assetKey === w.asset.mediaKey
        ? {
            focus: w.slot.focus ?? { x: 0, y: 0, w: 1, h: 1 },
            ...(w.slot.focus && w.slot.pointer
              ? { pointer: w.slot.pointer }
              : {}),
          }
        : {}),
    });
    meta.brollAssets[id] = { assetId: w.asset.id, slotId: w.slot.id };
    usedMs += durMs;
    prevEndMs = endMs;
  }
  if (faceless) {
    // Pictures run on to the next B-roll (or the end of the talk): no plain frame in between.
    for (let i = 0; i < broll.length; i += 1) {
      const b = broll[i];
      // A clip stops at its own end (no frozen frame), except own focused files: they are made to
      // any length (and a long line split in two would otherwise leave a plain frame).
      if (b.motion === 'none' && !b.focus) continue;
      const nextAt = i + 1 < broll.length ? broll[i + 1].atMs : talkMs;
      if (i === 0 && b.atMs > 0) {
        b.durMs += b.atMs;
        b.atMs = 0;
      }
      if (nextAt > b.atMs + b.durMs) b.durMs = nextAt - b.atMs;
    }
  }

  // ---- Overlays ----
  const overlays: TimelineOverlay[] = [];
  const brand = input.brand;
  const hasCtaText = [brand?.headline, brand?.ctaText, brand?.contactLine].some(
    (s) => String(s ?? '').trim() !== '',
  );
  const endCardOn =
    settings.endCard === true &&
    input.endCard !== false &&
    hasCtaText &&
    talkMs > 0;
  const endCardMs = endCardOn
    ? Math.max(
        1000,
        Math.round(
          (typeof input.endCard === 'object' && input.endCard?.durMs) ||
            TIMELINE_END_CARD_MS,
        ),
      )
    : 0;
  const totalMs = talkMs + endCardMs;
  if (settings.logo === true && brand?.logoKey && totalMs > 0) {
    overlays.push({
      kind: 'logo',
      atMs: 0,
      durMs: totalMs,
      // mediaKey + position for the render engine, corner for the caption overlay.
      props: {
        mediaKey: brand.logoKey,
        position: 'top_right',
        corner: 'top_right',
      },
    });
  }
  if (endCardOn) {
    overlays.push({
      kind: 'cta',
      atMs: talkMs,
      durMs: endCardMs,
      props: {
        // title / subtitle / button: the render engine, editor and caption overlay read these.
        title: String(brand.headline ?? '').trim(),
        button: String(brand.ctaText ?? '').trim(),
        subtitle: String(brand.contactLine ?? '').trim(),
      },
    });
  }

  // ---- Title cards (owner 2026-11-19: the AI edit gave captions only, no cards or card sounds)
  overlays.push(...titleCardOverlays(input.titleCards, input.lineTimesMs, talkMs, input.polish));
  overlays.push(...stickyNoteOverlays(input.stickyNotes, input.lineTimesMs, talkMs));

  // ---- Look, audio, captions ----
  const grade: StudioTimelineGrade | null =
    typeof input.grade === 'string'
      ? { preset: input.grade }
      : (input.grade ?? null);
  const wantLook = TIMELINE_LOOK_PRESETS.includes(settings.defaultLook)
    ? settings.defaultLook
    : 'auto';
  const autoLook =
    grade && TIMELINE_LOOK_PRESETS.includes(grade.preset)
      ? grade.preset
      : 'auto';
  const timeline: TimelineV1 = {
    version: 1,
    aspect: STUDIO_ASPECTS.includes(input.aspect)
      ? input.aspect
      : settings.defaultAspect,
    fps: TIMELINE_FPS,
    look: {
      preset: wantLook === 'auto' ? autoLook : wantLook,
      intensity: clamp01(
        wantLook === 'auto' && typeof grade?.intensity === 'number'
          ? grade.intensity
          : settings.lookIntensity,
        0.6,
      ),
    },
    audio: {
      denoise: grade?.denoise !== false,
      targetLufs: TIMELINE_TARGET_LUFS,
      ...(input.voiceEnhance ? { enhance: { ...input.voiceEnhance } } : {}),
      ...((settings.music === true || input.musicOnly === true) &&
      input.musicTrackKey
        ? {
            music: {
              trackKey: input.musicTrackKey,
              volume: input.musicOnly
                ? TIMELINE_MUSIC_ONLY_VOLUME
                : TIMELINE_MUSIC_VOLUME,
              duck: input.musicOnly !== true,
            },
          }
        : {}),
    },
    aroll,
    broll,
    overlays,
  };
  const words = spreadCrammedCaptionWords(
    (input.captionWords ?? [])
      .filter(
        (w) => w && String(w.text ?? '').trim() !== '' && w.endMs > w.startMs,
      )
      .map((w) => ({ text: w.text, startMs: w.startMs, endMs: w.endMs }))
      .sort((a, b) => a.startMs - b.startMs),
    Object.values(input.lineTimesMs ?? {}),
  );
  if (settings.captions === true && words.length) {
    const polish = input.polish?.animatedCaptions ? input.polish : null;
    const keywords = polish?.aiKeywordEmphasis
      ? [...new Set((input.captionKeywords ?? []).map((k) => k.trim()))]
          .filter(Boolean)
          .slice(0, 20)
      : [];
    timeline.captions = {
      styleId:
        input.captionStyleId ||
        polish?.captionPreset ||
        settings.captionStyleId ||
        'bold_pop',
      words,
      ...(keywords.length ? { keywords } : {}),
      ...(polish
        ? {
            options: captionOptionsForWords(
              captionOptionsFromPolish(polish),
              words,
            ),
          }
        : {}),
    };
  }
  return { timeline, meta };
}

/**
 * The AI's title cards as top cards: from the start of each card's line for up to
 * TIMELINE_TITLE_CARD_MS (never into the next card or past the talk). None when the person
 * switched lower thirds off.
 */
/**
 * Sticky notes as text overlays (style "note"): the notes of one line pop in one by one from its
 * start and stay until a little after the line ends (1.6 s to 6 s), side by side in a row.
 */
export function stickyNoteOverlays(
  notes: StudioStickyNote[] | null | undefined,
  lineTimesMs: Record<string, StudioLineTimeMs> | null | undefined,
  talkMs: number,
): TimelineOverlay[] {
  const out: TimelineOverlay[] = [];
  const byLine = new Map<string, StudioStickyNote[]>();
  for (const n of notes ?? []) {
    if (!n?.text || !lineTimesMs?.[n.lineId]) continue;
    byLine.set(n.lineId, [...(byLine.get(n.lineId) ?? []), n]);
  }
  for (const [lineId, list] of byLine) {
    const t = lineTimesMs![lineId];
    const lineMs = Math.max(1600, t.endMs - t.startMs);
    const step = Math.min(700, Math.floor(lineMs / (list.length + 1)));
    const endAt = Math.min(talkMs, t.startMs + Math.min(6000, lineMs + 800));
    list.forEach((n, i) => {
      const atMs = Math.round(t.startMs + i * step);
      const durMs = Math.round(endAt - atMs);
      if (durMs < 800) return;
      out.push({
        kind: 'text',
        atMs,
        durMs,
        props: {
          text: n.text,
          ...(n.tag ? { tag: n.tag } : {}),
          style: 'note',
          color: n.color,
          slot: i,
          slots: list.length,
          position: 'middle',
        },
      });
    });
  }
  return out;
}

export function titleCardOverlays(
  cards: StudioTitleCard[] | null | undefined,
  lineTimesMs: Record<string, StudioLineTimeMs> | null | undefined,
  talkMs: number,
  polish?: Pick<StudioPolishSettings, 'lowerThirds'> | null,
): TimelineOverlay[] {
  if (polish && polish.lowerThirds === false) return [];
  const placed = (cards ?? [])
    .map((c) => ({ c, t: lineTimesMs?.[c.lineId] }))
    .filter((x): x is { c: StudioTitleCard; t: StudioLineTimeMs } => !!x.t && String(x.c.title ?? '').trim() !== '')
    .sort((a, b) => a.t.startMs - b.t.startMs);
  const out: TimelineOverlay[] = [];
  placed.forEach(({ c, t }, i) => {
    const atMs = Math.max(0, Math.round(t.startMs));
    const nextAt = i + 1 < placed.length ? placed[i + 1].t.startMs : talkMs;
    // A card may outlast its (short) line: a hook card needs time to be read.
    const durMs = Math.round(Math.min(TIMELINE_TITLE_CARD_MS, nextAt - atMs, talkMs - atMs));
    if (!(durMs >= TIMELINE_TITLE_CARD_MIN_MS)) return;
    out.push({
      kind: 'lower_third',
      atMs,
      durMs,
      props: {
        title: String(c.title).trim(),
        ...(c.kicker ? { subtitle: String(c.kicker).trim() } : {}),
        position: 'top',
        style: 'title_card',
        // Plain (non-animated) captions draw it near the top too.
        y: 0.2,
      },
    });
  });
  return out;
}

/** Fonts without Devanagari letters: Hindi captions fall back to a plain system font in them. */
const LATIN_ONLY_CAPTION_FONTS = new Set([
  'montserrat',
  'anton',
  'oswald',
  'poppins',
]);

/** Hindi (Devanagari) captions get the Noto font, which has the letters; other options stay. */
export function captionOptionsForWords<O extends { font?: string }>(
  options: O,
  words: Array<{ text: string }>,
): O {
  const hindi = words.some((w) => /[\u0900-\u097F]/.test(w.text));
  if (hindi && LATIN_ONLY_CAPTION_FONTS.has(String(options.font ?? ''))) {
    return { ...options, font: 'noto' };
  }
  return options;
}

/** A caption word shown for less than this was crammed by bad timing (nobody says a word that fast). */
export const CAPTION_MIN_WORD_MS = 90;

/**
 * Last guard on caption timing: when any word of a line is shorter than CAPTION_MIN_WORD_MS (word
 * times from a voice or transcription that bunched words together), all the words of that line are
 * spread over the line's spoken time by their length. Lines whose words look right are kept as
 * they are. `lines` are the lines' output times; without them the words are kept.
 */
export function spreadCrammedCaptionWords<
  W extends { text: string; startMs: number; endMs: number },
>(words: W[], lines: Array<{ startMs: number; endMs: number }>): W[] {
  const out = words.map((w) => ({ ...w }));
  for (const line of lines) {
    if (!line || !(line.endMs > line.startMs)) continue;
    const idx: number[] = [];
    out.forEach((w, i) => {
      if (w.startMs >= line.startMs && w.startMs < line.endMs) idx.push(i);
    });
    if (!idx.length) continue;
    if (!idx.some((i) => out[i].endMs - out[i].startMs < CAPTION_MIN_WORD_MS))
      continue;
    const from = out[idx[0]].startMs;
    const to = Math.max(
      from + idx.length * CAPTION_MIN_WORD_MS,
      line.endMs - 120,
    );
    const weights = idx.map((i) =>
      Math.max(2, out[i].text.replace(/[^\p{L}\p{N}]/gu, '').length),
    );
    const total = weights.reduce((a, b) => a + b, 0);
    let at = from;
    idx.forEach((i, k) => {
      const d = ((to - from) * weights[k]) / total;
      out[i].startMs = Math.round(at);
      out[i].endMs = Math.round(at + d);
      at += d;
    });
  }
  return out;
}

/**
 * Packs the A-roll back to back (in atMs order) after an edit, and keeps the rest in step: the
 * end card moves to the new end, whole-video overlays get the new length, and B-roll, captions
 * and other overlays that now fall past the end are trimmed or dropped. Returns a new timeline.
 */
export function retimeAroll(t: TimelineV1): TimelineV1 {
  const oldTalkMs = arollEndMs(t);
  const oldTotalMs = timelineDurationMs(t);
  let atMs = 0;
  const aroll = [...(t.aroll ?? [])]
    .filter((c) => clipDur(c) > 0)
    .sort((a, b) => a.atMs - b.atMs)
    .map((c) => {
      const next = { ...c, atMs };
      atMs += clipDur(c);
      return next;
    });
  const talkMs = atMs;

  const isEndCard = (o: TimelineOverlay) =>
    o.kind === 'cta' && o.atMs >= oldTalkMs - FRAME_MS;
  let endCardMs = 0;
  for (const o of t.overlays ?? []) {
    if (isEndCard(o)) endCardMs = Math.max(endCardMs, o.durMs);
  }
  const totalMs = talkMs + endCardMs;

  const overlays: TimelineOverlay[] = [];
  for (const o of t.overlays ?? []) {
    if (isEndCard(o)) {
      if (talkMs > 0) overlays.push({ ...o, atMs: talkMs });
      continue;
    }
    const wholeVideo = o.atMs <= 0 && o.atMs + o.durMs >= oldTotalMs - FRAME_MS;
    const durMs = wholeVideo
      ? totalMs
      : Math.min(o.durMs, Math.max(0, totalMs - o.atMs));
    if (durMs > 0)
      overlays.push({ ...o, atMs: wholeVideo ? 0 : o.atMs, durMs });
  }

  const broll: TimelineBroll[] = [];
  for (const b of t.broll ?? []) {
    const durMs = Math.min(b.durMs, talkMs - b.atMs);
    if (durMs >= TIMELINE_MIN_BROLL_MS || (durMs > 0 && durMs === b.durMs)) {
      broll.push({ ...b, durMs });
    }
  }

  const out: TimelineV1 = { ...t, aroll, broll, overlays };
  if (t.captions) {
    out.captions = {
      ...t.captions,
      words: t.captions.words
        .filter((w) => w.startMs < talkMs)
        .map((w) => ({ ...w, endMs: Math.min(w.endMs, talkMs) })),
    };
  }
  return out;
}

/** The same timeline in another shape. Face boxes are 0..1, so the reframe follows by itself. */
export function applyAspect(t: TimelineV1, aspect: StudioAspect): TimelineV1 {
  if (!STUDIO_ASPECTS.includes(aspect)) {
    throw new Error(`Unknown aspect ${String(aspect)}`);
  }
  return { ...t, aspect };
}

/** Every R2 key the timeline plays (so the caller can check they belong to the org). */
export function timelineMediaKeys(t: TimelineV1): string[] {
  const keys = new Set<string>();
  for (const c of t.aroll ?? []) if (c.takeKey) keys.add(c.takeKey);
  for (const b of t.broll ?? []) if (b.mediaKey) keys.add(b.mediaKey);
  const music = t.audio?.music?.trackKey;
  if (music) keys.add(music);
  for (const o of t.overlays ?? []) {
    const key = o.kind === 'logo' ? logoKeyOf(o.props) : null;
    if (typeof key === 'string' && key) keys.add(key);
  }
  for (const k of backgroundMediaKeys(t.background)) keys.add(k);
  return [...keys];
}

function badKey(key: unknown): boolean {
  return (
    typeof key !== 'string' ||
    key.trim() === '' ||
    key.length > 1024 ||
    key.startsWith('/') ||
    key.includes('..') ||
    /^[a-z][a-z0-9+.-]*:/i.test(key)
  );
}

function faceBoxProblem(box: unknown): boolean {
  if (box === undefined) return false;
  if (!box || typeof box !== 'object') return true;
  const b = box as Record<string, unknown>;
  return ['x', 'y', 'w', 'h'].some(
    (k) => typeof b[k] !== 'number' || b[k] < 0 || b[k] > 1,
  );
}

/**
 * Checks a timeline (for example one saved by the editor). Returns a list of problems in plain
 * English; empty = fine. It does not check that media keys belong to the org: use
 * `timelineMediaKeys` for that.
 */
export function validateTimelineV1(t: unknown): string[] {
  const errors: string[] = [];
  if (!t || typeof t !== 'object' || Array.isArray(t)) {
    return ['The timeline is missing.'];
  }
  const tl = t as Partial<TimelineV1>;
  if (tl.version !== 1) errors.push('Timeline version must be 1.');
  if (!STUDIO_ASPECTS.includes(tl.aspect as StudioAspect)) {
    errors.push('Aspect must be 9:16, 1:1 or 16:9.');
  }
  if (tl.fps !== TIMELINE_FPS) errors.push('Frame rate must be 30.');

  if (!tl.look || typeof tl.look !== 'object') {
    errors.push('The look is missing.');
  } else {
    if (!TIMELINE_LOOK_PRESETS.includes(tl.look.preset)) {
      errors.push('Unknown look.');
    }
    if (
      typeof tl.look.intensity !== 'number' ||
      !(tl.look.intensity >= 0 && tl.look.intensity <= 1)
    ) {
      errors.push('Look strength must be between 0 and 1.');
    }
  }

  if (
    tl.effects !== undefined &&
    !effectsSchema.safeParse(tl.effects).success
  ) {
    errors.push('The video effects are not valid.');
  }
  if (
    tl.transitions !== undefined &&
    !(
      tl.transitions &&
      typeof tl.transitions === 'object' &&
      (tl.transitions.default === undefined ||
        cutTransitionSchema.safeParse(tl.transitions.default).success)
    )
  ) {
    errors.push('The default transition is not valid.');
  }
  if (!tl.audio || typeof tl.audio !== 'object') {
    errors.push('The audio settings are missing.');
  } else {
    if (typeof tl.audio.denoise !== 'boolean') {
      errors.push('Noise clean-up must be on or off.');
    }
    if (
      typeof tl.audio.targetLufs !== 'number' ||
      !(tl.audio.targetLufs >= -30 && tl.audio.targetLufs <= -5)
    ) {
      errors.push('Loudness must be between -30 and -5 LUFS.');
    }
    if (
      tl.audio.enhance !== undefined &&
      !voiceEnhanceSchema.safeParse(tl.audio.enhance).success
    ) {
      errors.push('The voice enhancement settings are not valid.');
    }
    const music = tl.audio.music;
    if (music !== undefined) {
      if (!music || typeof music !== 'object' || badKey(music.trackKey)) {
        errors.push('The music track is not valid.');
      } else {
        if (
          typeof music.volume !== 'number' ||
          !(music.volume >= 0 && music.volume <= 1)
        ) {
          errors.push('Music volume must be between 0 and 1.');
        }
        if (typeof music.duck !== 'boolean') {
          errors.push('Music ducking must be on or off.');
        }
      }
    }
  }

  const ids = new Set<string>();
  const checkId = (id: unknown, what: string) => {
    if (typeof id !== 'string' || id === '') {
      errors.push(`${what} has no id.`);
    } else if (ids.has(id)) {
      errors.push(`${what} id "${id}" is used twice.`);
    } else {
      ids.add(id);
    }
  };

  // ---- A-roll ----
  let talkMs = 0;
  if (!Array.isArray(tl.aroll) || tl.aroll.length === 0) {
    errors.push('The timeline has no talking clips.');
  } else if (tl.aroll.length > 500) {
    errors.push('The timeline has too many talking clips.');
  } else {
    let shapeOk = true;
    tl.aroll.forEach((c, i) => {
      const what = `Talking clip ${i + 1}`;
      if (!c || typeof c !== 'object') {
        errors.push(`${what} is not valid.`);
        shapeOk = false;
        return;
      }
      checkId(c.id, what);
      if (badKey(c.takeKey)) errors.push(`${what} has no valid take.`);
      if (!isInt(c.srcInMs) || !isInt(c.srcOutMs) || !isInt(c.atMs)) {
        errors.push(`${what} times must be whole milliseconds.`);
        shapeOk = false;
        return;
      }
      if (c.srcInMs < 0 || c.atMs < 0) {
        errors.push(`${what} has a negative time.`);
      }
      if (clipDur(c) < TIMELINE_MIN_AROLL_MS) {
        errors.push(`${what} is too short.`);
      }
      if (faceBoxProblem(c.faceBox)) {
        errors.push(`${what} has a face box outside 0..1.`);
      }
      if (
        c.speed !== undefined &&
        !(typeof c.speed === 'number' && c.speed >= 0.25 && c.speed <= 4)
      ) {
        errors.push(`${what} speed must be between 0.25 and 4.`);
      }
      if (
        c.transitionIn !== undefined &&
        !cutTransitionSchema.safeParse(c.transitionIn).success
      ) {
        errors.push(`${what} has a transition that is not valid.`);
      }
      if (
        c.effects !== undefined &&
        !effectsSchema.safeParse(c.effects).success
      ) {
        errors.push(`${what} has effects that are not valid.`);
      }
      if (
        c.zoom !== undefined &&
        !(
          Array.isArray(c.zoom) &&
          c.zoom.length <= 24 &&
          c.zoom.every((k) => zoomKeyframeSchema.safeParse(k).success)
        )
      ) {
        errors.push(`${what} has zoom keyframes that are not valid.`);
      }
    });
    if (shapeOk) {
      const sorted = [...tl.aroll].sort((a, b) => a.atMs - b.atMs);
      let expect = 0;
      sorted.forEach((c, i) => {
        if (c.atMs < expect - FRAME_MS) {
          errors.push(`Talking clips overlap at clip ${i + 1}.`);
        } else if (c.atMs > expect + FRAME_MS) {
          errors.push(
            i === 0
              ? 'The first talking clip must start at 0.'
              : `There is a gap before talking clip ${i + 1}.`,
          );
        }
        expect = Math.max(expect, c.atMs + clipDur(c));
      });
      talkMs = expect;
    }
  }

  // ---- B-roll ----
  if (!Array.isArray(tl.broll)) {
    errors.push('The B-roll list is missing.');
  } else if (tl.broll.length > 200) {
    errors.push('The timeline has too many B-roll clips.');
  } else {
    const placed: Array<{ atMs: number; endMs: number; n: number }> = [];
    tl.broll.forEach((b, i) => {
      const what = `B-roll ${i + 1}`;
      if (!b || typeof b !== 'object') {
        errors.push(`${what} is not valid.`);
        return;
      }
      checkId(b.id, what);
      if (!TIMELINE_BROLL_KINDS.includes(b.kind)) {
        errors.push(`${what} has an unknown kind.`);
      }
      if (badKey(b.mediaKey)) errors.push(`${what} has no valid media.`);
      if (
        b.speed !== undefined &&
        !(typeof b.speed === 'number' && b.speed >= 0.25 && b.speed <= 4)
      ) {
        errors.push(`${what} speed must be between 0.25 and 4.`);
      }
      if (
        b.effects !== undefined &&
        !effectsSchema.safeParse(b.effects).success
      ) {
        errors.push(`${what} has effects that are not valid.`);
      }
      if (
        b.pip !== undefined &&
        !(
          b.pip &&
          [b.pip.x, b.pip.y, b.pip.w].every(
            (n) => typeof n === 'number' && n >= 0 && n <= 1,
          ) &&
          b.pip.w >= 0.1
        )
      ) {
        errors.push(`${what} picture-in-picture box is not valid.`);
      }
      if (b.layout !== 'full' && b.layout !== 'pip') {
        errors.push(`${what} layout must be full or pip.`);
      }
      if (!TIMELINE_TRANSITIONS.includes(b.transition)) {
        errors.push(`${what} has an unknown transition.`);
      }
      if (b.motion !== undefined && !TIMELINE_MOTIONS.includes(b.motion)) {
        errors.push(`${what} has an unknown motion.`);
      }
      if (b.prompt !== undefined && typeof b.prompt !== 'string') {
        errors.push(`${what} prompt must be text.`);
      }
      if (
        b.audio !== undefined &&
        !(typeof b.audio === 'number' && b.audio >= 0 && b.audio <= 1)
      ) {
        errors.push(`${what} sound volume must be between 0 and 1.`);
      }
      if (!isInt(b.atMs) || !isInt(b.durMs) || b.atMs < 0 || b.durMs <= 0) {
        errors.push(`${what} times are not valid.`);
        return;
      }
      if (talkMs > 0 && b.atMs + b.durMs > talkMs + FRAME_MS) {
        errors.push(`${what} runs past the end of the talking.`);
      }
      placed.push({ atMs: b.atMs, endMs: b.atMs + b.durMs, n: i + 1 });
    });
    placed.sort((a, b) => a.atMs - b.atMs);
    for (let i = 1; i < placed.length; i++) {
      if (placed[i].atMs < placed[i - 1].endMs - FRAME_MS) {
        errors.push(
          `B-roll ${placed[i - 1].n} and B-roll ${placed[i].n} overlap.`,
        );
      }
    }
  }

  // ---- Captions ----
  if (tl.captions !== undefined) {
    const cap = tl.captions;
    if (!cap || typeof cap !== 'object' || !Array.isArray(cap.words)) {
      errors.push('The captions are not valid.');
    } else {
      if (typeof cap.styleId !== 'string' || cap.styleId.trim() === '') {
        errors.push('The captions have no style.');
      }
      if (cap.words.length > 5000) {
        errors.push('The captions have too many words.');
      } else {
        const bad = cap.words.findIndex(
          (w) =>
            !w ||
            typeof w.text !== 'string' ||
            !isInt(w.startMs) ||
            !isInt(w.endMs) ||
            w.startMs < 0 ||
            w.endMs < w.startMs,
        );
        if (bad >= 0) errors.push(`Caption word ${bad + 1} is not valid.`);
      }
    }
  }

  // ---- Overlays ----
  if (!Array.isArray(tl.overlays)) {
    errors.push('The overlay list is missing.');
  } else if (tl.overlays.length > 100) {
    errors.push('The timeline has too many overlays.');
  } else {
    const shaped = tl.overlays.every(
      (o) => o && typeof o === 'object' && isInt(o.atMs) && isInt(o.durMs),
    );
    const totalMs =
      shaped && talkMs > 0
        ? Math.max(
            talkMs,
            ...tl.overlays
              .filter((o) => o.kind === 'cta' && o.atMs >= talkMs - FRAME_MS)
              .map((o) => o.atMs + o.durMs),
          )
        : 0;
    const overlayIds = new Set<string>();
    tl.overlays.forEach((o, i) => {
      const what = `Overlay ${i + 1}`;
      if (!o || typeof o !== 'object') {
        errors.push(`${what} is not valid.`);
        return;
      }
      // The id is optional (older timelines have none); when present it is short and unique.
      if (o.id !== undefined) {
        if (typeof o.id !== 'string' || o.id === '' || o.id.length > 60) {
          errors.push(`${what} has an id that is not valid.`);
        } else if (overlayIds.has(o.id)) {
          errors.push(`${what} id "${o.id}" is used twice.`);
        } else {
          overlayIds.add(o.id);
        }
      }
      if (!TIMELINE_OVERLAY_KINDS.includes(o.kind)) {
        errors.push(`${what} has an unknown kind.`);
      }
      if (!isInt(o.atMs) || !isInt(o.durMs) || o.atMs < 0 || o.durMs <= 0) {
        errors.push(`${what} times are not valid.`);
      } else if (totalMs > 0 && o.atMs + o.durMs > totalMs + FRAME_MS) {
        errors.push(`${what} runs past the end of the video.`);
      }
      if (!o.props || typeof o.props !== 'object' || Array.isArray(o.props)) {
        errors.push(`${what} has no details.`);
      } else if (o.kind === 'logo' && badKey(logoKeyOf(o.props))) {
        errors.push(`${what} has no valid logo.`);
      } else if (
        o.kind === 'sticker' &&
        badKey(o.props.mediaKey) &&
        !(
          typeof o.props.emoji === 'string' &&
          o.props.emoji.trim() !== '' &&
          [...o.props.emoji].length <= 16
        )
      ) {
        errors.push(`${what} needs an emoji or a picture.`);
      }
    });
  }
  return errors;
}

/** Names used in the plan's service contract. */
export const buildTimeline = buildTimelineV1;
export const validateTimeline = validateTimelineV1;
export const timelineDuration = timelineDurationMs;

/** Logo storage key of an overlay: `mediaKey` (Timeline v1), or `key` in timelines saved before. */
export function logoKeyOf(
  props: Record<string, unknown> | null | undefined,
): unknown {
  return props?.mediaKey ?? props?.key;
}
