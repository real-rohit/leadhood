/**
 * Scenes the AI writes for "Full edit" (which lines get a visual, AI clip or picture, and what it
 * shows) follow the edit quality and the skill (owner report 2026-11-19: High quality and the
 * person's skills never reached the visuals, because the scenes were written once at the Edit
 * step, before the quality and often the skill were picked). Pure: no database.
 */
import type { StudioBrollSlot, StudioScript } from './studio.types.js';

/** A fingerprint of the scenes, to tell whether the person changed them since the AI wrote them. */
export function scenesKey(slots: StudioBrollSlot[] | null | undefined): string {
  const list = (slots ?? []).map((s) => [s.id, s.lineId, s.kind, s.description ?? '', s.productId ?? null, s.tool ?? null]);
  let h = 0;
  const raw = JSON.stringify(list);
  for (let i = 0; i < raw.length; i++) h = (Math.imul(31, h) + raw.charCodeAt(i)) | 0;
  return `${list.length}:${(h >>> 0).toString(36)}`;
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/**
 * True when the AI-written scenes should be written again: they are still the AI's (not changed
 * by the person since) and the quality, the skills or the person's own request are now different from when they were written.
 */
export function autoScenesStale(
  script: Pick<StudioScript, 'brollSlots' | 'autoScenes'> | null | undefined,
  now: { quality: string | null; skillIds: string[]; instructions?: string | null; referenceIds?: string[] },
): boolean {
  const auto = script?.autoScenes;
  if (!auto || !script?.brollSlots?.length) return false;
  if (auto.slotsKey !== scenesKey(script.brollSlots)) return false;
  const asked = (v: string | null | undefined) => (v ?? "").trim();
  return (
    auto.quality !== now.quality ||
    !sameIds(auto.skillIds ?? [], now.skillIds) ||
    (now.instructions !== undefined && asked(auto.instructions) !== asked(now.instructions)) ||
    // A reference video added, removed or now analysed (owner 2026-11-20: "edit like this video").
    (now.referenceIds !== undefined && !sameIds(auto.referenceIds ?? [], now.referenceIds))
  );
}

/**
 * What the AI wrote around the scenes (title cards, sticky notes, power words, and the record of
 * how the scenes were written) carried over when the person saves an edited script: cards and
 * notes of lines that still exist stay (owner 2026-11-20: a hand fix of two lines dropped them
 * all, and the AI budget was used up so they could not be written again).
 */
export function keptAiExtras(
  before: Pick<StudioScript, 'titleCards' | 'stickyNotes' | 'emphasisWords' | 'autoScenes'> | null | undefined,
  next: Pick<StudioScript, 'lines'>,
): Partial<Pick<StudioScript, 'titleCards' | 'stickyNotes' | 'emphasisWords' | 'autoScenes'>> {
  if (!before) return {};
  const ids = new Set((next.lines ?? []).map((l) => l.id));
  const out: Partial<Pick<StudioScript, 'titleCards' | 'stickyNotes' | 'emphasisWords' | 'autoScenes'>> = {};
  if (Array.isArray(before.titleCards)) out.titleCards = before.titleCards.filter((c) => ids.has(c.lineId));
  if (Array.isArray(before.stickyNotes)) out.stickyNotes = before.stickyNotes.filter((n) => ids.has(n.lineId));
  if (Array.isArray(before.emphasisWords)) out.emphasisWords = before.emphasisWords;
  if (before.autoScenes) out.autoScenes = before.autoScenes;
  return out;
}
