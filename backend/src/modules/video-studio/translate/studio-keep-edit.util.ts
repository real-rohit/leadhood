/**
 * "Edit my video": a finished video the person already made (uploaded, or picked from the
 * library) becomes a studio project that keeps their edit as it is. The whole video is one
 * A-roll clip (no take picking, no filler or silence cuts, no B-roll, no end card), and the
 * captions come from the transcript, so the review / comment loop works on it like on any video.
 *
 * Stored as a custom project: settings.build = { presenter: 'camera', voice: 'take',
 * scenes: 'none', sceneTool: 'auto', keepEdit: true }. Pure: no database, no providers.
 */
import type { StudioCostEstimate } from '../studio-broll-plan.util.js';
import type { StudioArollCut } from '../studio-cut.util.js';
import type {
  StudioScript,
  StudioScriptLine,
  StudioTakePlan,
  StudioWord,
} from '../studio.types.js';

export const KEEP_EDIT_BUILD = {
  presenter: 'camera',
  voice: 'take',
  scenes: 'none',
  sceneTool: 'auto',
  keepEdit: true,
} as const;

/** The settings a new keep-edit project starts with. */
export function keepEditSettings(
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { ...extra, build: { ...KEEP_EDIT_BUILD } };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** True when this project keeps the person's own edit (no auto-cut). */
export function isKeepEdit(project: {
  mode?: string | null;
  settings?: unknown;
}): boolean {
  if (project?.mode !== 'custom') return false;
  const s = isObject(project.settings) ? project.settings : {};
  const build = isObject(s.build) ? s.build : {};
  return build.keepEdit === true && build.presenter === 'camera';
}

/** A line breaks after one of these, or once it is this long. */
const SENTENCE_END = /[.!?।॥]$/;
const MAX_LINE_WORDS = 14;
/** A pause this long (seconds) also ends a line. */
const LINE_PAUSE_SEC = 0.7;

/**
 * Script lines from what was heard: one line per sentence (or per 14 words / long pause), so the
 * captions, the comments and a later translation have lines to point at. With no words, one line
 * holds the title.
 */
export function scriptFromTranscript(
  words: StudioWord[],
  opts: { title: string; language: string },
): StudioScript {
  const lines: StudioScriptLine[] = [];
  let cur: StudioWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur
      .map((w) => w.w)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) {
      const sec = Math.max(0.5, cur[cur.length - 1].end - cur[0].start);
      lines.push({
        id: `l${lines.length + 1}`,
        text: text.slice(0, 300),
        role: 'body',
        estSeconds: Math.round(sec * 10) / 10,
      });
    }
    cur = [];
  };
  const clean = (words ?? []).filter(
    (w) =>
      w &&
      typeof w.w === 'string' &&
      w.w.trim() &&
      Number.isFinite(w.start) &&
      Number.isFinite(w.end),
  );
  for (let i = 0; i < clean.length; i++) {
    const w = clean[i];
    const prev = cur[cur.length - 1];
    if (prev && w.start - prev.end >= LINE_PAUSE_SEC) flush();
    cur.push(w);
    if (SENTENCE_END.test(w.w.trim()) || cur.length >= MAX_LINE_WORDS) flush();
  }
  flush();
  const title = String(opts.title || 'My video').slice(0, 200);
  if (!lines.length) {
    lines.push({ id: 'l1', text: title, role: 'body', estSeconds: 1 });
  }
  if (lines.length > 1) {
    lines[0] = { ...lines[0], role: 'hook' };
  }
  const estSeconds =
    Math.round(lines.reduce((s, l) => s + (l.estSeconds || 0), 0) * 10) / 10;
  return {
    title,
    hook: lines[0].text,
    lines,
    brollSlots: [],
    cta: '',
    hashtags: [],
    language: opts.language || 'en',
    estSeconds,
    editedByUser: false,
  };
}

/** A stand-in script for the transcribe step (its hint and the dry-run words). */
export function provisionalScript(
  title: string,
  language: string,
  hint?: string | null,
): StudioScript {
  const text = String(hint || title || 'My video').slice(0, 300);
  return {
    title: String(title || 'My video').slice(0, 200),
    hook: text,
    lines: [{ id: 'l1', text, role: 'body', estSeconds: 5 }],
    brollSlots: [],
    cta: '',
    hashtags: [],
    language: language || 'en',
    estSeconds: 5,
  };
}

/** The whole take, start to end, as one A-roll piece. */
export function keepEditCuts(
  takeId: string,
  durationSec: number,
  words: StudioWord[],
  lineId = 'l1',
): StudioArollCut[] {
  const lastWord = (words ?? []).reduce(
    (m, w) => (Number.isFinite(w?.end) ? Math.max(m, w.end) : m),
    0,
  );
  const sec = Number(durationSec) > 0 ? Number(durationSec) : lastWord;
  const outMs = Math.round(sec * 1000);
  if (!(outMs > 0)) return [];
  return [{ takeId, srcInMs: 0, srcOutMs: outMs, lineId }];
}

/** The take plan of a keep-edit video: every line from its one take, in order. */
export function keepEditPlan(
  script: StudioScript,
  takeId: string,
  durationSec: number,
): StudioTakePlan {
  const total = Math.max(0, Number(durationSec) || 0);
  let at = 0;
  return {
    bestTakeId: takeId,
    reason: 'Your own edit, kept as it is.',
    lines: script.lines.map((l) => {
      const start = at;
      at = Math.min(total || at + l.estSeconds, at + (l.estSeconds || 0));
      return {
        lineId: l.id,
        takeId,
        start,
        end: Math.max(start, at),
        confidence: 1,
      };
    }),
  };
}

/** A kept edit adds no B-roll and no narration: the AI edit costs only the transcript. */
export function keepEditEstimate(): StudioCostEstimate {
  return {
    provider: 'mock',
    model: 'none',
    aiVideoUsd: 0,
    imageUsd: 0,
    ttsUsd: 0,
    ttsChars: 0,
    totalUsd: 0,
    aiVideoClips: 0,
    aiImages: 0,
    capUsd: 0,
    withinCap: true,
    notes: ['Your own edit is kept as it is: no AI clips or pictures are added.'],
  };
}
