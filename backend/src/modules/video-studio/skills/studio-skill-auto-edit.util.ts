/**
 * "Auto edit with a skill" (docs/video-studio/auto-edit-with-skill.md): the optional `autoEdit`
 * block of a video skill says how an uploaded talking-head video is edited when the skill is
 * picked (edit level, quality, scenes, AI clips, background, captions, music, sound effects,
 * end card). Picking the skill on a project applies these settings, so a skill like Perfect Edit
 * ("the background is replaced, every line gets a visual") takes effect without the person
 * finding 3-4 settings across the wizard.
 *
 * Pure: no database. The services apply the result (video-studio.service.ts, auto-edit/).
 */
import { KEEP_EDIT_BUILD } from '../translate/studio-keep-edit.util.js';
import { STUDIO_EDIT_LEVELS, type StudioEditLevel } from '../studio-edit-level.util.js';
import { STUDIO_EDIT_QUALITIES, type StudioEditQuality } from '../quality/studio-edit-quality.util.js';
import type { BgChoice } from '../background/studio-background.util.js';

export const AUTO_EDIT_SCENES = ['auto', 'product', 'ai_image', 'ai_video', 'none'] as const;
export type AutoEditScenes = (typeof AUTO_EDIT_SCENES)[number];

export const AUTO_EDIT_BG_REMOVALS = ['portrait', 'chroma', 'soft'] as const;
export type AutoEditBgRemoval = (typeof AUTO_EDIT_BG_REMOVALS)[number];

/** ai_from_theme: an AI picture from the skill's theme for the topic; library: a Studio backdrop. */
export const AUTO_EDIT_BG_FILLS = ['ai_from_theme', 'library', 'brand', 'blur'] as const;
export type AutoEditBgFill = (typeof AUTO_EDIT_BG_FILLS)[number];

/** Most AI clips an auto edit may ask for (the Studio settings cap stays the real limit). */
export const AUTO_EDIT_MAX_AI_CLIPS = 6;

export interface StudioSkillAutoEditBackground {
  replace: boolean;
  removal: AutoEditBgRemoval;
  fill: AutoEditBgFill;
  /** AI fine-tune of light, colour and edges after the cut-out. */
  polish: boolean;
}

export interface StudioSkillAutoEdit {
  editLevel: StudioEditLevel;
  editQuality: StudioEditQuality;
  scenes: AutoEditScenes;
  /** Allow paid AI video clips. */
  aiVideo: boolean;
  maxAiVideoClips: number;
  background: StudioSkillAutoEditBackground;
  captions: boolean;
  music: boolean;
  sfx: boolean;
  endCard: boolean;
  /** Never place captions, cards or stickers over the face. */
  faceSafeOverlays: boolean;
}

/** A skill with no autoEdit block: a full edit with scenes, no background change, no AI clips. */
export const DEFAULT_AUTO_EDIT: StudioSkillAutoEdit = {
  editLevel: 'full',
  editQuality: 'medium',
  scenes: 'auto',
  aiVideo: false,
  maxAiVideoClips: 0,
  background: { replace: false, removal: 'portrait', fill: 'ai_from_theme', polish: false },
  captions: true,
  music: true,
  sfx: true,
  endCard: true,
  faceSafeOverlays: true,
};

/** What the spec gives Perfect Edit (both of Stone eXpert's copies): the full reel look. */
export const PERFECT_EDIT_AUTO_EDIT: StudioSkillAutoEdit = {
  editLevel: 'full',
  editQuality: 'high',
  scenes: 'auto',
  aiVideo: false,
  maxAiVideoClips: 0,
  background: { replace: true, removal: 'portrait', fill: 'ai_from_theme', polish: true },
  captions: true,
  music: true,
  sfx: true,
  endCard: true,
  faceSafeOverlays: true,
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** "quality" (the spec's word) and "low" are the same as the app's high / fast. */
function qualityOf(v: unknown, fallback: StudioEditQuality): StudioEditQuality {
  if (v === 'quality') return 'high';
  if (v === 'low') return 'fast';
  return oneOf(STUDIO_EDIT_QUALITIES, v, fallback);
}

/**
 * A skill's autoEdit block from the web / MCP / the database. Null (or not an object) = the
 * skill has none. Unknown keys are dropped; bad values take the default.
 */
export function cleanAutoEdit(raw: unknown): StudioSkillAutoEdit | null {
  if (!isObject(raw)) return null;
  const d = DEFAULT_AUTO_EDIT;
  const bg = isObject(raw.background) ? raw.background : {};
  let removal = oneOf(AUTO_EDIT_BG_REMOVALS, bg.removal, d.background.removal);
  let fill = oneOf(AUTO_EDIT_BG_FILLS, bg.fill, d.background.fill);
  // Soft blur keeps the person's own background, so it can only be blurred; a green screen cannot be blurred.
  if (removal === 'soft') fill = 'blur';
  else if (fill === 'blur') removal = 'soft';
  const aiVideo = bool(raw.aiVideo, d.aiVideo);
  const clips = Math.round(Number(raw.maxAiVideoClips));
  return {
    editLevel: oneOf(STUDIO_EDIT_LEVELS, raw.editLevel, d.editLevel),
    editQuality: qualityOf(raw.editQuality, d.editQuality),
    scenes: oneOf(AUTO_EDIT_SCENES, raw.scenes, d.scenes),
    aiVideo,
    maxAiVideoClips: aiVideo && Number.isFinite(clips) ? Math.min(AUTO_EDIT_MAX_AI_CLIPS, Math.max(0, clips)) : 0,
    background: {
      replace: bool(bg.replace, d.background.replace),
      removal,
      fill,
      polish: removal !== 'soft' && bool(bg.polish, d.background.polish),
    },
    captions: bool(raw.captions, d.captions),
    music: bool(raw.music, d.music),
    sfx: bool(raw.sfx, d.sfx),
    endCard: bool(raw.endCard, d.endCard),
    faceSafeOverlays: bool(raw.faceSafeOverlays, d.faceSafeOverlays),
  };
}

/** The settings an auto edit runs with: the skill's own, else the default. */
export function effectiveAutoEdit(skillAutoEdit: unknown): StudioSkillAutoEdit {
  return cleanAutoEdit(skillAutoEdit) ?? { ...DEFAULT_AUTO_EDIT, background: { ...DEFAULT_AUTO_EDIT.background } };
}

/** The first picked skill with an autoEdit block decides (a project keeps up to 3 skills). */
export function autoEditOfSkills(skills: Array<{ autoEdit?: unknown } | null | undefined>): StudioSkillAutoEdit | null {
  for (const s of skills) {
    const a = cleanAutoEdit(s?.autoEdit);
    if (a) return a;
  }
  return null;
}

/** The "Make cheaper version" choice: no AI clips, no AI pictures, a free Studio backdrop. */
export function cheaperAutoEdit(a: StudioSkillAutoEdit): StudioSkillAutoEdit {
  return {
    ...a,
    aiVideo: false,
    maxAiVideoClips: 0,
    scenes: a.scenes === 'ai_video' || a.scenes === 'ai_image' ? 'product' : a.scenes,
    background: {
      ...a.background,
      fill: a.background.fill === 'ai_from_theme' ? 'library' : a.background.fill,
      polish: false,
    },
  };
}

/**
 * A camera project's mode and settings for an autoEdit block (an uploaded / recorded video).
 * Edit level as studio-edit-level.util.ts sets it, then the skill's scenes (a custom build when
 * not "auto"), AI clips, captions, music, sound effects and end card. The edit quality needs the
 * Super Admin's tier, so the service applies it before this (editQualitySettings turns AI clips
 * on for a tier with a video engine; the skill's aiVideo then wins). Other settings are kept.
 */
export function autoEditCameraSettings(
  settings: unknown,
  a: StudioSkillAutoEdit,
): { mode: 'custom' | 'on_camera'; settings: Record<string, unknown> } {
  const next: Record<string, unknown> = { ...(isObject(settings) ? settings : {}), editLevel: a.editLevel };
  const polish: Record<string, unknown> = { ...(isObject(next.polish) ? next.polish : {}) };
  let mode: 'custom' | 'on_camera' = 'on_camera';
  if (a.editLevel === 'keep') {
    next.build = { preset: 'custom', ...KEEP_EDIT_BUILD };
    mode = 'custom';
    polish.punchIns = false;
    polish.sfx = false;
  } else {
    polish.punchIns = true;
    polish.sfx = a.editLevel === 'full' && a.sfx;
    if (a.editLevel === 'full' && a.scenes !== 'auto') {
      next.build = { preset: 'custom', presenter: 'camera', voice: 'take', scenes: a.scenes, sceneTool: 'auto' };
      mode = 'custom';
    } else {
      delete next.build;
    }
  }
  polish.ctaCard = a.endCard;
  next.polish = polish;
  next.captions = a.captions;
  next.music = a.music;
  next.endCard = a.endCard;
  const broll: Record<string, unknown> = { ...(isObject(next.broll) ? next.broll : {}) };
  broll.aiVideo = a.aiVideo && a.maxAiVideoClips > 0;
  broll.maxAiVideoClips = broll.aiVideo ? a.maxAiVideoClips : 0;
  next.broll = broll;
  next.autoEditApplied = { skillAt: new Date().toISOString(), faceSafeOverlays: a.faceSafeOverlays };
  return { mode, settings: next };
}

/** Studio backdrops used for a "library" fill, in turn so two reels in a row differ. */
export const AUTO_EDIT_LIBRARY_ORDER = ['warm_office', 'ocean', 'night', 'mint', 'sunset', 'studio_grey', 'paper'] as const;

/**
 * The background an auto edit asks for (null = keep the filmed background). ai_from_theme gives
 * an AI picture from the prompt the caller wrote (the skill's theme for this topic, not one of the
 * last backgrounds); library picks the first backdrop not used last time.
 */
export function autoEditBackgroundChoice(
  a: StudioSkillAutoEdit,
  opts: { prompt?: string | null; brandColor?: string | null; recent?: string[] },
): BgChoice | null {
  const bg = a.background;
  if (!bg.replace) return null;
  if (bg.removal === 'soft' || bg.fill === 'blur') return { removal: 'soft', fill: { kind: 'blur', blur: 0.6 } };
  const polish = bg.polish;
  if (bg.fill === 'brand' && opts.brandColor) {
    return { removal: bg.removal, fill: { kind: 'brand', color: opts.brandColor }, polish };
  }
  if (bg.fill === 'ai_from_theme') {
    const prompt = String(opts.prompt ?? '').trim();
    if (prompt) return { removal: bg.removal, fill: { kind: 'ai', prompt: prompt.slice(0, 400) }, polish };
  }
  const recent = new Set(opts.recent ?? []);
  const libraryId = AUTO_EDIT_LIBRARY_ORDER.find((id) => !recent.has(`library:${id}`)) ?? AUTO_EDIT_LIBRARY_ORDER[0];
  return { removal: bg.removal, fill: { kind: 'library', libraryId }, polish };
}

/** A short name of a background for the variety memory ("ai:<prompt>", "library:<id>", "blur"). */
export function backgroundVarietyKey(choice: BgChoice | null | undefined): string | null {
  if (!choice) return null;
  const f = choice.fill;
  if (f.kind === 'ai') return f.prompt ? `ai:${f.prompt.slice(0, 160)}` : 'ai';
  if (f.kind === 'library') return `library:${f.libraryId ?? ''}`;
  if (f.kind === 'brand' || f.kind === 'color') return `${f.kind}:${f.color ?? ''}`;
  return f.kind;
}
