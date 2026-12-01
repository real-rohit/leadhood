/**
 * Script and caption edits the studio agent makes (pure: no Nest, no I/O).
 */
import type { StudioScript, TimelineV1 } from '../studio.types.js';


/** The model's edit laid over the old script: ids kept, scenes follow their lines. */
export function mergeEditedScript(
  old: StudioScript,
  raw: {
    title?: string; hook?: string; cta?: string; ctaButton?: string; hashtags?: string[];
    lines?: { id?: string; text?: string; role?: 'hook' | 'body' | 'cta' }[];
    scenes?: { id?: string; description?: string }[];
  },
  language: string | null,
): StudioScript {
  const used = new Set<string>();
  let n = 0;
  const lines = (raw.lines ?? [])
    .filter((l) => typeof l?.text === 'string' && l.text.trim())
    .map((l) => {
      let id = typeof l.id === 'string' && l.id.trim() ? l.id.trim().slice(0, 40) : '';
      if (!id || used.has(id)) {
        do id = `n${++n}`; while (used.has(id) || old.lines.some((o) => o.id === id));
      }
      used.add(id);
      const text = l.text!.replace(/\s+/g, ' ').trim().slice(0, 300);
      const words = text.split(' ').length;
      return { id, text, ...(l.role ? { role: l.role } : {}), estSeconds: Math.max(1, Math.round((words / 2.5) * 10) / 10) };
    });
  if (!lines.length) return { ...old, language: language ?? old.language };
  const desc = new Map((raw.scenes ?? []).filter((s) => s?.id && s.description).map((s) => [s.id!, s.description!.trim().slice(0, 1000)]));
  const lineIds = new Set(lines.map((l) => l.id));
  const brollSlots = (old.brollSlots ?? [])
    .map((s) => {
      // A scene whose line is gone moves to the line at the same position (or the last line).
      let lineId = s.lineId;
      if (!lineIds.has(lineId)) {
        const at = old.lines.findIndex((l) => l.id === s.lineId);
        lineId = lines[Math.min(Math.max(at, 0), lines.length - 1)].id;
      }
      return { ...s, lineId, description: desc.get(s.id) ?? s.description };
    });
  const estSeconds = Math.round(lines.reduce((a, l) => a + l.estSeconds, 0));
  return {
    ...old,
    title: raw.title?.trim() ? raw.title.trim().slice(0, 200) : old.title,
    hook: raw.hook?.trim() ? raw.hook.trim() : (lines[0]?.text ?? old.hook),
    cta: raw.cta?.trim() ? raw.cta.trim() : old.cta,
    ctaButton: raw.ctaButton?.trim() ? raw.ctaButton.trim().slice(0, 40) : old.ctaButton,
    hashtags: Array.isArray(raw.hashtags) && raw.hashtags.length ? raw.hashtags.map(String).slice(0, 15) : old.hashtags,
    lines,
    brollSlots,
    language: language ?? old.language,
    estSeconds,
    editedByUser: true,
  };
}

/** Replace a caption word / phrase (case-insensitive), everywhere or only the one nearest atMs. */
export function fixCaptionWords(
  timeline: TimelineV1,
  from: string,
  to: string,
  atMs: number | null,
): { timeline: TimelineV1; count: number } {
  const next: TimelineV1 = JSON.parse(JSON.stringify(timeline));
  const words = next.captions?.words ?? [];
  const parts = from.trim().split(/\s+/);
  const clean = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const hits: number[] = [];
  for (let i = 0; i + parts.length <= words.length; i++) {
    if (parts.every((p, j) => clean(words[i + j].text) === clean(p))) hits.push(i);
  }
  if (!hits.length) return { timeline: next, count: 0 };
  const chosen = atMs === null ? hits : [hits.reduce((best, i) => (Math.abs(words[i].startMs - atMs) < Math.abs(words[best].startMs - atMs) ? i : best), hits[0])];
  for (const i of [...chosen].reverse()) {
    const first = words[i];
    const lastW = words[i + parts.length - 1];
    const trail = lastW.text.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? '';
    words.splice(i, parts.length, { text: `${to}${trail}`, startMs: first.startMs, endMs: lastW.endMs });
  }
  return { timeline: next, count: chosen.length };
}
