/**
 * "A video I already have": how much the AI edits the uploaded video. Pure: no database.
 *
 * - keep:  the video as it is, captions from its words (no cuts, no scenes). Lowest cost.
 * - clean: fillers and long pauses cut, captions, zooms, music. No AI scenes. Low cost.
 * - full:  everything in clean, plus AI scenes over some lines and sound effects. More credits.
 */
import { KEEP_EDIT_BUILD } from './translate/studio-keep-edit.util.js';

export const STUDIO_EDIT_LEVELS = ['keep', 'clean', 'full'] as const;
export type StudioEditLevel = (typeof STUDIO_EDIT_LEVELS)[number];

export function isStudioEditLevel(v: unknown): v is StudioEditLevel {
  return STUDIO_EDIT_LEVELS.includes(v as StudioEditLevel);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The level saved on a project (settings.editLevel), or null. */
export function editLevelOf(settings: unknown): StudioEditLevel | null {
  const v = isObject(settings) ? settings.editLevel : null;
  return isStudioEditLevel(v) ? v : null;
}

/** The project mode and settings for a level; other settings are kept. */
export function editLevelProject(
  settings: unknown,
  level: StudioEditLevel,
): { mode: 'custom' | 'on_camera'; settings: Record<string, unknown> } {
  const next: Record<string, unknown> = { ...(isObject(settings) ? settings : {}), editLevel: level };
  return editLevelCamera(next, level);
}

/**
 * An avatar video keeps its presenter and build: only the polish changes (keep: captions only,
 * no zooms or sound effects; clean: zooms; full: zooms and sound effects). Scenes are set by the
 * caller (none for keep and clean).
 */
export function editLevelAvatarSettings(settings: unknown, level: StudioEditLevel): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(isObject(settings) ? settings : {}), editLevel: level };
  const polish = isObject(next.polish) ? next.polish : {};
  next.polish = { ...polish, punchIns: level !== 'keep', sfx: level === 'full' };
  return next;
}

function editLevelCamera(
  next: Record<string, unknown>,
  level: StudioEditLevel,
): { mode: 'custom' | 'on_camera'; settings: Record<string, unknown> } {
  if (level === 'keep') {
    next.build = { preset: 'custom', ...KEEP_EDIT_BUILD };
    return { mode: 'custom', settings: next };
  }
  const polish = isObject(next.polish) ? next.polish : {};
  delete next.build;
  // Full: whoosh / pop sounds and zooms on the key words; clean: zooms only.
  next.polish = { ...polish, punchIns: true, sfx: level === 'full' };
  return { mode: 'on_camera', settings: next };
}
