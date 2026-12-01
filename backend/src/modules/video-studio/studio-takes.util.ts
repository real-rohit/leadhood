/**
 * AI + Human Video Studio: take scoring and take picking (pure, no I/O).
 *
 * - `scoreTake` rates one take against the script (how much of it was said, how smoothly).
 * - `planTakes` picks the best take overall and, for each script line, the take and the part of
 *   it to use. A line said more than once (a restart) uses its LAST complete attempt.
 * - `spreadScriptWords` is the dry-run transcript: the script words spread evenly over the take.
 *
 * Times are seconds in the take, as in `StudioWord`.
 */
import { normalizeWord, scriptWords } from '../videos/captions-align.util.js';
import type {
  StudioScript,
  StudioTakePlan,
  StudioTakeScore,
  StudioTranscript,
  StudioWord,
} from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';

// ---------------------------------------------------------------- constants

/** Room kept before the first word and after the last word of a segment (seconds). */
export const TAKE_PAD_BEFORE_SEC = 0.12;
export const TAKE_PAD_AFTER_SEC = 0.18;
/** A silence this long between two words counts as a long pause. */
export const LONG_PAUSE_SEC = 1.2;
/** Share of a line's words that must be heard for the attempt to count as complete. */
export const COMPLETE_LINE_RATIO = 0.8;
/** A partial attempt below this share is ignored. */
export const PARTIAL_LINE_RATIO = 0.5;
/** Another take replaces the best take for a line only when it is this much better. */
export const BEST_TAKE_BONUS = 0.1;
/** `StudioTakePlan.reason` starts with this when the whole best take is used (lines not found). */
export const WHOLE_TAKE_REASON = 'Whole take used';

/** Sounds that are not words. The cut step has its own, fuller list per language. */
const FILLER_SOUNDS = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'uhm',
  'er',
  'erm',
  'hmm',
  'hm',
  'mm',
  'ah',
  'aa',
  'eh',
]);

// ---------------------------------------------------------------- words

export interface TakeForPlan {
  id: string;
  transcript: StudioTranscript | null | undefined;
  score?: StudioTakeScore | null;
  durationSec: number;
  /** Shown in the plan's reason ("Take 2"). Falls back to the position in the list. */
  takeNumber?: number;
}

interface HeardWord {
  norm: string;
  start: number;
  end: number;
  filler: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Usable words of a transcript, in time order, with the matching form of each word. */
function heardWords(
  transcript: StudioTranscript | null | undefined,
): HeardWord[] {
  const out: HeardWord[] = [];
  for (const raw of transcript?.words ?? []) {
    const start = Number(raw?.start);
    const end = Number(raw?.end);
    const norm = normalizeWord(String(raw?.w ?? ''));
    if (!norm || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({
      norm,
      start,
      end: Math.max(end, start),
      filler: raw.filler === true || FILLER_SOUNDS.has(norm),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The matching form of each word of a script line. */
export function lineWords(text: string): string[] {
  return scriptWords(text)
    .map((w) => normalizeWord(w))
    .filter(Boolean);
}

/** All spoken text of the script: its teleprompter lines, in order. */
export function scriptSpokenText(
  script: Pick<StudioScript, 'lines'> | null | undefined,
): string {
  return (script?.lines ?? [])
    .map((l) => String(l?.text ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

function editDistanceAtMost(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return false;
    prev = row;
  }
  return prev[b.length] <= max;
}

/** Same word, allowing a small spelling difference on longer words ("granite" / "granit"). */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 5) return false;
  return editDistanceAtMost(a, b, shorter >= 9 ? 2 : 1);
}

/** How many script words are heard, in order (longest common subsequence). */
function wordsHeardInOrder(script: string[], heard: string[]): number {
  if (!script.length || !heard.length) return 0;
  let prev = new Array<number>(heard.length + 1).fill(0);
  for (let i = 1; i <= script.length; i++) {
    const row = new Array<number>(heard.length + 1).fill(0);
    for (let j = 1; j <= heard.length; j++) {
      row[j] = sameWord(script[i - 1], heard[j - 1])
        ? prev[j - 1] + 1
        : Math.max(prev[j], row[j - 1]);
    }
    prev = row;
  }
  return prev[heard.length];
}

/** Share of the script's words that were heard in the take, in order (0..1). */
export function scriptMatchRatio(
  words: Array<Pick<StudioWord, 'w'>> | null | undefined,
  script: Pick<StudioScript, 'lines'> | null | undefined,
): number {
  const wanted = lineWords(scriptSpokenText(script));
  if (!wanted.length) return 0;
  const heard = (words ?? [])
    .map((w) => normalizeWord(String(w?.w ?? '')))
    .filter(Boolean);
  return round2(wordsHeardInOrder(wanted, heard) / wanted.length);
}

// ---------------------------------------------------------------- transcript clean-up

/**
 * The AI's word list made safe to store: real words only, in time order, inside the take, each
 * end after its start. Words past the end of the take (timing drift) are dropped.
 */
export function cleanHeardWords(
  raw: unknown,
  durationSec: number,
): StudioWord[] {
  if (!Array.isArray(raw)) return [];
  const limit = durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
  const words: StudioWord[] = [];
  for (const item of raw) {
    const w = textOf((item as { w?: unknown })?.w).trim();
    const start = Number((item as { start?: unknown })?.start);
    const end = Number((item as { end?: unknown })?.end);
    if (!w || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || start >= limit) continue;
    words.push({ w, start, end });
  }
  words.sort((a, b) => a.start - b.start);
  return words.map((word, i) => {
    const next = words[i + 1]?.start ?? limit;
    let end = Math.min(word.end, limit);
    // An end that runs into the next word is cut there; one at or before its start gets a short length.
    if (end > next && next > word.start) end = next;
    if (end <= word.start) end = Math.min(word.start + 0.05, limit);
    return {
      w: word.w,
      start: round2(word.start),
      end: round2(Math.max(end, word.start)),
    };
  });
}

// ---------------------------------------------------------------- dry-run transcript

/**
 * The script words spread evenly over the take (dry run: no AI call). Deterministic, so tests and
 * local runs always get the same transcript.
 */
export function spreadScriptWords(
  script: Pick<StudioScript, 'lines' | 'estSeconds'> | null | undefined,
  durationSec: number,
): StudioWord[] {
  const words = scriptWords(scriptSpokenText(script));
  if (!words.length) return [];
  const total =
    Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : Number(script?.estSeconds) > 0
        ? Number(script?.estSeconds)
        : words.length * 0.4;
  const edge = Math.min(0.3, total * 0.05);
  const slot = (total - edge * 2) / words.length;
  return words.map((w, i) => {
    const start = edge + i * slot;
    return {
      w,
      start: round2(start),
      end: round2(Math.max(start + slot * 0.85, start + 0.01)),
    };
  });
}

// ---------------------------------------------------------------- scoring one take

export function scoreTake(
  transcript: StudioTranscript | null | undefined,
  script: Pick<StudioScript, 'lines'> | null | undefined,
  durationSec: number,
): StudioTakeScore {
  const heard = heardWords(transcript);
  if (!heard.length) {
    return {
      overall: 0,
      fluency: 0,
      scriptMatch: 0,
      energy: 0,
      notes: ['No speech was heard in this take.'],
    };
  }
  const notes: string[] = [];
  const spoken = heard.filter((w) => !w.filler);
  const fillers = heard.length - spoken.length;
  const wanted = lineWords(scriptSpokenText(script));

  // How much of the script was said.
  const matched = wordsHeardInOrder(
    wanted,
    spoken.map((w) => w.norm),
  );
  const scriptMatch = wanted.length
    ? Math.round((matched / wanted.length) * 100)
    : 100;
  if (wanted.length) notes.push(`${scriptMatch}% of the script was said.`);

  // How smoothly: filler sounds, long pauses, words said again.
  let fluency = 100;
  if (fillers) {
    fluency -= Math.min(30, (fillers / heard.length) * 200);
    notes.push(fillers === 1 ? '1 filler sound.' : `${fillers} filler sounds.`);
  }
  let longPauses = 0;
  for (let i = 1; i < heard.length; i++) {
    if (heard[i].start - heard[i - 1].end > LONG_PAUSE_SEC) longPauses++;
  }
  if (longPauses) {
    fluency -= Math.min(30, longPauses * 6);
    notes.push(
      longPauses === 1 ? '1 long pause.' : `${longPauses} long pauses.`,
    );
  }
  if (wanted.length && spoken.length) {
    const extra = Math.max(0, spoken.length - matched) / spoken.length;
    if (extra > 0.05) {
      fluency -= Math.min(30, extra * 60);
      if (extra > 0.15)
        notes.push('Some words were said again or are not in the script.');
    }
  }
  fluency = Math.round(clamp(fluency, 0, 100));

  // Speaking pace as a rough energy reading: 2.2 to 3.2 words a second reads as lively.
  const first = heard[0];
  const last = heard[heard.length - 1];
  const limit = durationSec > 0 ? durationSec : last.end;
  const span = Math.max(0.5, Math.min(last.end, limit) - first.start);
  const pace = spoken.length / span;
  let energy = 100;
  if (pace < 2.2) energy = 40 + (60 * (clamp(pace, 1, 2.2) - 1)) / 1.2;
  else if (pace > 3.2)
    energy = 100 - (60 * (clamp(pace, 3.2, 4.5) - 3.2)) / 1.3;
  energy = Math.round(clamp(energy, 0, 100));
  if (pace < 1.5) notes.push('The pace is slow.');
  else if (pace > 4) notes.push('The pace is very fast.');
  if (first.start > 3) notes.push('Long silence before the first word.');

  const overall = Math.round(
    clamp(scriptMatch * 0.55 + fluency * 0.35 + energy * 0.1, 0, 100),
  );
  return { overall, fluency, scriptMatch, energy, notes };
}

// ---------------------------------------------------------------- finding a line in a take

/** One attempt at a script line inside a take: transcript word indexes `from..to` (inclusive). */
export interface LineAttempt {
  from: number;
  to: number;
  matched: number;
  /** matched / words in the line (0..1). */
  coverage: number;
  complete: boolean;
}

function neededWords(lineLength: number): number {
  return lineLength <= 3
    ? lineLength
    : Math.ceil(lineLength * COMPLETE_LINE_RATIO);
}

/**
 * Every attempt at `line` inside `heard`, in time order, without overlaps. Fitting alignment: the
 * whole line is aligned to any stretch of the transcript (match +2, wrong / missing / extra word
 * -1), then the best-scoring stretches are kept.
 */
export function findLineAttempts(
  line: string[],
  heard: string[],
): LineAttempt[] {
  const m = line.length;
  const n = heard.length;
  if (!m || !n) return [];
  const width = n + 1;
  const score = new Int32Array((m + 1) * width);
  // 0 = diagonal (match or wrong word), 1 = up (line word not said), 2 = left (extra spoken word)
  const move = new Uint8Array((m + 1) * width);
  for (let i = 1; i <= m; i++) {
    score[i * width] = -i;
    move[i * width] = 1;
    for (let j = 1; j <= n; j++) {
      const diag =
        score[(i - 1) * width + j - 1] +
        (sameWord(line[i - 1], heard[j - 1]) ? 2 : -1);
      const up = score[(i - 1) * width + j] - 1;
      const left = score[i * width + j - 1] - 1;
      let best = diag;
      let dir = 0;
      if (up > best) {
        best = up;
        dir = 1;
      }
      if (left > best) {
        best = left;
        dir = 2;
      }
      score[i * width + j] = best;
      move[i * width + j] = dir;
    }
  }

  const minMatched = Math.max(1, Math.ceil(m * PARTIAL_LINE_RATIO));
  const need = neededWords(m);
  const ends: Array<{ j: number; score: number }> = [];
  for (let j = 1; j <= n; j++) {
    const s = score[m * width + j];
    if (s > 0) ends.push({ j, score: s });
  }
  // Best first; for the same score the later stretch wins (the last attempt is the one kept).
  ends.sort((a, b) => b.score - a.score || b.j - a.j);

  const taken = new Uint8Array(n);
  const attempts: LineAttempt[] = [];
  for (const end of ends) {
    let i = m;
    let j = end.j;
    let from = -1;
    let to = -1;
    let matched = 0;
    while (i > 0) {
      const dir = move[i * width + j];
      if (dir === 0) {
        if (sameWord(line[i - 1], heard[j - 1])) {
          matched++;
          from = j - 1;
          if (to < 0) to = j - 1;
        }
        i--;
        j--;
      } else if (dir === 1) {
        i--;
      } else {
        j--;
      }
    }
    if (matched < minMatched || from < 0) continue;
    let free = true;
    for (let k = from; k <= to; k++) {
      if (taken[k]) {
        free = false;
        break;
      }
    }
    if (!free) continue;
    for (let k = from; k <= to; k++) taken[k] = 1;
    attempts.push({
      from,
      to,
      matched,
      coverage: matched / m,
      complete: matched >= need,
    });
  }
  return attempts.sort((a, b) => a.from - b.from);
}

interface LinePick {
  takeId: string;
  start: number;
  end: number;
  confidence: number;
  complete: boolean;
}

function overlapShare(
  a: { from: number; to: number },
  b: { from: number; to: number },
): number {
  const shared = Math.min(a.to, b.to) - Math.max(a.from, b.from) + 1;
  if (shared <= 0) return 0;
  return shared / Math.min(a.to - a.from + 1, b.to - b.from + 1);
}

/** Segment times for transcript words `from..to`, with padding that never reaches a neighbour word. */
function paddedRange(
  heard: HeardWord[],
  from: number,
  to: number,
  durationSec: number,
): { start: number; end: number } {
  const first = heard[from];
  const last = heard[to];
  const prevEnd = from > 0 ? heard[from - 1].end : 0;
  const nextStart = to < heard.length - 1 ? heard[to + 1].start : last.end;
  // Half of the gap to a neighbour word at most, so two neighbouring segments never overlap.
  let start = Math.max(0, first.start - TAKE_PAD_BEFORE_SEC);
  if (from > 0) {
    start =
      prevEnd <= first.start
        ? Math.max(start, (prevEnd + first.start) / 2)
        : first.start;
  }
  let end = last.end + TAKE_PAD_AFTER_SEC;
  if (to < heard.length - 1) {
    end =
      nextStart >= last.end
        ? Math.min(end, (last.end + nextStart) / 2)
        : last.end;
  }
  if (durationSec > 0) end = Math.min(end, durationSec);
  if (end <= start) end = start + 0.01;
  return { start: round2(start), end: round2(end) };
}

function attemptConfidence(
  attempt: LineAttempt,
  lineLength: number,
  heard: HeardWord[],
): number {
  const spanWords = attempt.to - attempt.from + 1;
  const extras = Math.max(0, spanWords - attempt.matched) / lineLength;
  let pauses = 0;
  for (let k = attempt.from + 1; k <= attempt.to; k++) {
    if (heard[k].start - heard[k - 1].end > LONG_PAUSE_SEC) pauses++;
  }
  return round2(
    clamp(attempt.coverage - 0.3 * Math.min(1, extras) - 0.08 * pauses, 0, 1),
  );
}

/**
 * Where each script line is in one take. Lines are placed from the last one back, so two lines
 * with the same words do not land on the same stretch; a restarted line uses its last complete
 * attempt.
 */
function locateLines(
  take: TakeForPlan,
  lines: Array<{ id: string; words: string[] }>,
): Map<string, LinePick> {
  const picks = new Map<string, LinePick>();
  const heard = heardWords(take.transcript);
  if (!heard.length) return picks;
  const norms = heard.map((w) => w.norm);
  const claimed: Array<{ from: number; to: number }> = [];
  for (let idx = lines.length - 1; idx >= 0; idx--) {
    const line = lines[idx];
    if (!line.words.length) continue;
    const attempts = findLineAttempts(line.words, norms);
    if (!attempts.length) continue;
    const isFree = (a: LineAttempt) =>
      !claimed.some((c) => overlapShare(a, c) > 0.5);
    const complete = attempts.filter((a) => a.complete);
    const lastOf = (list: LineAttempt[]) => list[list.length - 1];
    const bestPartial = (list: LineAttempt[]) =>
      list.reduce<LineAttempt | undefined>(
        (best, a) => (!best || a.coverage >= best.coverage ? a : best),
        undefined,
      );
    const chosen =
      lastOf(complete.filter(isFree)) ??
      bestPartial(attempts.filter(isFree)) ??
      lastOf(complete) ??
      bestPartial(attempts);
    if (!chosen) continue;
    claimed.push({ from: chosen.from, to: chosen.to });
    const range = paddedRange(heard, chosen.from, chosen.to, take.durationSec);
    const confidence = attemptConfidence(chosen, line.words.length, heard);
    picks.set(line.id, {
      takeId: take.id,
      start: range.start,
      end: range.end,
      confidence: chosen.complete ? confidence : round2(confidence * 0.6),
      complete: chosen.complete,
    });
  }
  return picks;
}

// ---------------------------------------------------------------- the plan

function takeLabel(take: TakeForPlan, index: number): string {
  return `Take ${take.takeNumber ?? index + 1}`;
}

/**
 * Best take overall + the take and time range for each script line.
 *
 * - The best take is the one with the highest overall score (its saved score, or a fresh one).
 * - A line comes from the best take unless another take said it clearly better.
 * - A line found in no take is left out of the plan.
 * - When fewer than half of the lines are found (off-script take, unusable transcript), the plan
 *   is one segment: the whole spoken part of the best take, under the first line's id, and
 *   `reason` starts with `WHOLE_TAKE_REASON`.
 */
export function planTakes(
  takes: TakeForPlan[],
  script: Pick<StudioScript, 'lines'> | null | undefined,
): StudioTakePlan {
  const usable = (takes ?? []).filter((t) => t && t.id);
  if (!usable.length)
    return { bestTakeId: null, lines: [], reason: 'No takes to pick from.' };

  const scored = usable.map((take, index) => ({
    take,
    index,
    overall:
      Number(take.score?.overall) >= 0
        ? Number(take.score?.overall)
        : scoreTake(take.transcript, script, take.durationSec).overall,
    words: heardWords(take.transcript),
  }));
  const withSpeech = scored.filter((s) => s.words.length);
  // Highest score; on a tie the later take (people usually get better).
  const best = (withSpeech.length ? withSpeech : scored).reduce((a, b) =>
    b.overall >= a.overall ? b : a,
  );
  const bestLabel = takeLabel(best.take, best.index);

  const lines = (script?.lines ?? [])
    .map((l) => ({ id: String(l?.id ?? ''), words: lineWords(l?.text ?? '') }))
    .filter((l) => l.id && l.words.length);

  const wholeTake = (why: string): StudioTakePlan => {
    const first = best.words[0];
    const last = best.words[best.words.length - 1];
    const duration = best.take.durationSec > 0 ? best.take.durationSec : 0;
    const range = first
      ? paddedRange(best.words, 0, best.words.length - 1, duration)
      : { start: 0, end: round2(duration) };
    if (range.end <= range.start && !last)
      return { bestTakeId: best.take.id, lines: [], reason: why };
    return {
      bestTakeId: best.take.id,
      lines: [
        {
          lineId: lines[0]?.id ?? String(script?.lines?.[0]?.id ?? 'l1'),
          takeId: best.take.id,
          start: range.start,
          end: range.end,
          confidence: 0.3,
        },
      ],
      reason: `${WHOLE_TAKE_REASON}: ${why}`,
    };
  };

  if (!lines.length) return wholeTake(`${bestLabel}, the script has no lines.`);

  const perTake = withSpeech.map((s) => ({
    ...s,
    picks: locateLines(s.take, lines),
  }));
  const planLines: StudioTakePlan['lines'] = [];
  let fromOther = 0;
  let missing = 0;
  let weak = 0;
  for (const line of lines) {
    let chosen: LinePick | undefined;
    let chosenValue = -Infinity;
    for (const t of perTake) {
      const pick = t.picks.get(line.id);
      if (!pick) continue;
      const isBest = t.take.id === best.take.id;
      const value =
        (pick.complete ? 10 : 0) +
        pick.confidence +
        (isBest ? BEST_TAKE_BONUS : 0);
      if (value > chosenValue) {
        chosen = pick;
        chosenValue = value;
      }
    }
    if (!chosen) {
      missing++;
      continue;
    }
    if (chosen.takeId !== best.take.id) fromOther++;
    if (!chosen.complete) weak++;
    planLines.push({
      lineId: line.id,
      takeId: chosen.takeId,
      start: chosen.start,
      end: chosen.end,
      confidence: chosen.confidence,
    });
  }

  if (planLines.length < Math.ceil(lines.length / 2)) {
    return wholeTake(
      `${bestLabel}, only ${planLines.length} of ${lines.length} script lines were found.`,
    );
  }

  const reason = [
    usable.length > 1
      ? `${bestLabel} is the best take (score ${Math.round(best.overall)}).`
      : `${bestLabel} is used.`,
    fromOther
      ? `${fromOther} ${fromOther === 1 ? 'line comes' : 'lines come'} from another take.`
      : '',
    weak
      ? `${weak} ${weak === 1 ? 'line was' : 'lines were'} only partly said.`
      : '',
    missing
      ? `${missing} ${missing === 1 ? 'line was' : 'lines were'} not found in any take.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { bestTakeId: best.take.id, lines: planLines, reason };
}

// ---------------------------------------------------------------- take retries

/** Take statuses the AI edit uses (a finished upload, or a take it already read). */
export const STUDIO_USABLE_TAKE_STATUSES = ['uploaded', 'transcribing', 'ready'];

interface TakeState {
  status: string;
  storageKey?: string | null;
  device?: string | null;
  error?: string | null;
  transcript?: unknown;
}

/**
 * A camera take an earlier AI edit left out ('failed': its file could not be read, or its words
 * could not be heard then) while its file is still stored. A new AI edit tries it again: a
 * failure is often passing (the transcription service was busy, the server restarted) and
 * before this the take stayed out for good, so the AI edit refused to start ("Record or upload at
 * least one take first.") while the takes were right there. Takes the studio made (narration,
 * avatar clip) are made again by their own step instead.
 */
export function takeCanRetry(take: TakeState): boolean {
  return (
    take.status === 'failed' &&
    !!take.storageKey &&
    !(['tts', 'avatar'] as string[]).includes(String(take.device ?? ''))
  );
}

/** A take the AI edit can use as it is, or after trying it again. */
export function takeIsUsable(take: TakeState): boolean {
  return (
    (STUDIO_USABLE_TAKE_STATUSES.includes(take.status) && !!take.storageKey) ||
    takeCanRetry(take)
  );
}

/** True when the take has no words yet (never transcribed, or the last try heard nothing). */
export function transcriptMissing(take: Pick<TakeState, 'transcript'>): boolean {
  const words = (take.transcript as { words?: unknown } | null | undefined)?.words;
  return !take.transcript || !Array.isArray(words) || words.length === 0;
}

/**
 * What to tell the person when no take got through a step: the reason saved on a take that was
 * left out (for example "A take can be up to 3 minutes long."), else `fallback`.
 */
export function takesFailedMessage(
  takes: Array<Pick<TakeState, 'status' | 'error'>>,
  fallback: string,
): string {
  const reason = takes
    .filter((t) => t.status === 'failed')
    .map((t) => String(t.error ?? '').trim())
    .find(Boolean);
  return (reason || fallback).slice(0, 500);
}

// ---------------------------------------------------------------- word times snapped to the speech

/** A stretch of the audio where someone speaks (seconds). */
export interface SpeechSpan {
  start: number;
  end: number;
}

/**
 * The spoken stretches of an audio file from ffmpeg `silencedetect` output (the gaps between the
 * reported silences). Stretches shorter than `minSec` (clicks, breaths) are dropped.
 */
export function speechSpansFromSilences(
  stderr: string,
  durationSec: number,
  minSec = 0.08,
): SpeechSpan[] {
  const silences: SpeechSpan[] = [];
  let open: number | null = null;
  for (const line of String(stderr ?? '').split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) open = Math.max(0, Number(s[1]));
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (e && open !== null) {
      silences.push({ start: open, end: Number(e[1]) });
      open = null;
    }
  }
  if (open !== null) silences.push({ start: open, end: durationSec });
  const spans: SpeechSpan[] = [];
  let at = 0;
  for (const sil of silences) {
    if (sil.start - at >= minSec) spans.push({ start: at, end: sil.start });
    at = Math.max(at, sil.end);
  }
  if (durationSec - at >= minSec) spans.push({ start: at, end: durationSec });
  return spans;
}

/** Share of words whose middle falls inside a spoken stretch (with a little slack). */
function speechFit(words: StudioWord[], spans: SpeechSpan[], slack = 0.15): number {
  if (!words.length) return 1;
  const inside = words.filter((w) => {
    const mid = (w.start + w.end) / 2;
    return spans.some((s) => mid >= s.start - slack && mid <= s.end + slack);
  }).length;
  return inside / words.length;
}

/**
 * AI-heard word times can be guesses (evenly spread from 0, squeezed into too short a time): the
 * captions then drift and the cuts land mid-sentence or drop the last words. The audio's own pauses
 * are exact, so when the heard times do not fit the speech (words in silences, or the words cover
 * a clearly different length than the speech), the words are laid over the spoken stretches in
 * order, each keeping its share of the heard length. Times that already fit are kept as they are.
 */
export function snapWordsToSpeech(words: StudioWord[], spans: SpeechSpan[]): StudioWord[] {
  if (words.length < 2 || !spans.length) return words;
  const speechStart = spans[0].start;
  const speechEnd = spans[spans.length - 1].end;
  const heardSpan = words[words.length - 1].end - words[0].start;
  const speechSpan = speechEnd - speechStart;
  if (speechSpan <= 0 || heardSpan <= 0) return words;
  const coverage = heardSpan / speechSpan;
  const startOff = Math.abs(words[0].start - speechStart);
  const endOff = Math.abs(words[words.length - 1].end - speechEnd);
  if (speechFit(words, spans) >= 0.9 && coverage > 0.9 && coverage < 1.1 && startOff < 0.6 && endOff < 0.8) {
    return words;
  }

  const total = spans.reduce((a, s) => a + (s.end - s.start), 0);
  const lens = words.map((w) => Math.max(0.05, w.end - w.start));
  const lenSum = lens.reduce((a, b) => a + b, 0);
  // A point on the speech-only clock -> the real time (and the stretch it falls in).
  const toReal = (t: number): { at: number; span: number } => {
    let left = Math.min(Math.max(t, 0), total);
    for (let i = 0; i < spans.length; i++) {
      const len = spans[i].end - spans[i].start;
      if (left <= len || i === spans.length - 1) return { at: spans[i].start + Math.min(left, len), span: i };
      left -= len;
    }
    return { at: speechEnd, span: spans.length - 1 };
  };
  const out: StudioWord[] = [];
  let clock = 0;
  for (let i = 0; i < words.length; i++) {
    const share = (lens[i] / lenSum) * total;
    let s = toReal(clock);
    // A word that would start in the last moment of a stretch starts with the next one instead.
    const spanEnd = spans[s.span].end;
    if (spanEnd - s.at < share * 0.35 && s.span < spans.length - 1) {
      const skipped = spanEnd - s.at;
      clock += skipped;
      s = toReal(clock + 1e-6);
    }
    const end = Math.min(s.at + share, spans[s.span].end);
    out.push({ ...words[i], start: round2(s.at), end: round2(Math.max(end, s.at + 0.05)) });
    clock += share;
  }
  return out;
}
