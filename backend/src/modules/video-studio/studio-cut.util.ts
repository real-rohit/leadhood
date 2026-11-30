/**
 * Video Studio auto-cut: pure functions, no I/O.
 *
 * markFillers    -> flags filler words in one take's transcript
 * buildArollCuts -> the A-roll cut list (source ranges per script line, fillers and long
 *                   silences removed)
 * remapWords     -> caption words on the output timeline for those cuts
 *
 * Transcript words are in seconds in the take (StudioWord); cuts and captions are integer
 * milliseconds (Timeline v1).
 */
import type {
  StudioOrgSettings,
  StudioTakePlan,
  StudioWord,
  TimelineCaptionWord,
} from './studio.types';

/** One piece of a take used on the A-roll track, in source milliseconds. */
export interface StudioArollCut {
  takeId: string;
  srcInMs: number;
  srcOutMs: number;
  lineId: string;
}
/** Name used in the plan's service contract. */
export type StudioArollClip = StudioArollCut;

export type StudioAutoCutSettings = StudioOrgSettings['autoCut'];

/** Shortest A-roll piece the cutter makes. */
export const STUDIO_MIN_CUT_MS = 400;

/** A pause this long (seconds) on both sides makes 'matlab' / 'toh' / 'haan' a filler. */
const STANDALONE_PAUSE_SEC = 0.2;
/** A pause or comma next to "you know" marks it as a filler. */
const YOU_KNOW_PAUSE_SEC = 0.2;
/** Two same words further apart than this are not a stutter. */
const REPEAT_MAX_GAP_SEC = 1;
/** Room allowed after the last word of a take when a short piece must grow. */
const TAKE_TAIL_ROOM_MS = 500;

/** Padding kept before / after speech, by how tight the cut is. */
const PADDING_MS: Record<
  StudioAutoCutSettings['aggressiveness'],
  { lead: number; tail: number }
> = {
  gentle: { lead: 150, tail: 220 },
  normal: { lead: 80, tail: 130 },
  tight: { lead: 40, tail: 70 },
};

const ALWAYS_FILLERS = new Set([
  'um',
  'umm',
  'ummm',
  'uhm',
  'uh',
  'uhh',
  'uhhh',
  'er',
  'err',
  'erm',
  'hm',
  'hmm',
  'hmmm',
  'mm',
  'mmm',
  'mhm',
  'अं',
  'उम',
  'उम्म',
  'हम्म',
]);

/** Fillers only when they stand alone between two pauses. */
const STANDALONE_FILLERS = new Set([
  'matlab',
  'toh',
  'haan',
  'han',
  'मतलब',
  'तो',
  'हाँ',
  'हां',
]);

/** "you know" after one of these is real speech ("do you know ..."). */
const YOU_KNOW_REAL_BEFORE = new Set([
  'do',
  'did',
  'dont',
  "don't",
  'if',
  'as',
  'would',
  'could',
  'should',
  'will',
  'can',
  'what',
  'how',
  'when',
  'that',
  'let',
  'may',
  'might',
  'must',
  'once',
  'so',
]);

/** Words people repeat on purpose ("very very good"). */
const EMPHATIC_REPEATS = new Set([
  'very',
  'really',
  'so',
  'many',
  'much',
  'more',
  'no',
  'yes',
  'bye',
  'long',
  'far',
  'again',
  'never',
  'had',
  'bahut',
  'ji',
  'बहुत',
  'जी',
]);

/**
 * Hindi and Hinglish double many words on purpose ("alag alag", "dheere dheere"), so there only
 * these small joining words count as a stutter when repeated.
 */
const FUNCTION_WORDS = new Set([
  'the',
  'a',
  'an',
  'i',
  'we',
  'you',
  'and',
  'of',
  'in',
  'on',
  'at',
  'it',
  'is',
  'this',
  'that',
  'to',
  'for',
  'with',
  'our',
  'main',
  'hum',
  'ye',
  'yeh',
  'wo',
  'woh',
  'ki',
  'ka',
  'ke',
  'ko',
  'hai',
  'hain',
  'aur',
  'se',
  'me',
  'mein',
  'par',
  'jo',
  'मैं',
  'हम',
  'ये',
  'यह',
  'वो',
  'की',
  'का',
  'के',
  'को',
  'है',
  'और',
  'से',
  'में',
]);

const DOUBLING_LANGUAGE =
  /^(hi|hin|hinglish|mr|gu|pa|ur|bn|ne)\b|hindi|hinglish/i;

/** Lower-case, no punctuation ("Um," -> "um"). */
export function normalizeWord(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}']/gu, '')
    .replace(/^'+|'+$/g, '');
}

function endsWithPause(raw: string): boolean {
  return /[,;:.!?…—-]\s*$/.test(String(raw ?? '').trim());
}

/**
 * Flags filler words of one take: um / uh / erm / hmm, a loose "you know", stuttered repeats
 * ("the the") and 'matlab' / 'toh' / 'haan' standing alone between two pauses. Returns new word
 * objects (same order and length); a word already flagged stays flagged.
 */
export function markFillers(
  words: StudioWord[],
  language = 'en',
): StudioWord[] {
  const out: StudioWord[] = (words ?? []).map((w) => ({
    ...w,
    filler: w.filler === true,
  }));
  const n = out.length;
  const norm = out.map((w) => normalizeWord(w.w));
  const gapBefore = (i: number): number | null =>
    i > 0 ? out[i].start - out[i - 1].end : null;
  const gapAfter = (i: number): number | null =>
    i < n - 1 ? out[i + 1].start - out[i].end : null;

  for (let i = 0; i < n; i++) {
    if (ALWAYS_FILLERS.has(norm[i])) out[i].filler = true;
  }

  for (let i = 0; i < n; i++) {
    if (out[i].filler || !STANDALONE_FILLERS.has(norm[i])) continue;
    const before = gapBefore(i);
    const after = gapAfter(i);
    if (before === null && after === null) continue; // the only word in the take
    const pausedBefore = before === null || before >= STANDALONE_PAUSE_SEC;
    const pausedAfter = after === null || after >= STANDALONE_PAUSE_SEC;
    if (pausedBefore && pausedAfter) out[i].filler = true;
  }

  for (let i = 0; i < n - 1; i++) {
    if (norm[i] !== 'you' || norm[i + 1] !== 'know') continue;
    if (out[i].filler || out[i + 1].filler) continue;
    if (i > 0 && YOU_KNOW_REAL_BEFORE.has(norm[i - 1])) continue;
    const before = gapBefore(i);
    const after = gapAfter(i + 1);
    const looseBefore =
      before === null ||
      before >= YOU_KNOW_PAUSE_SEC ||
      endsWithPause(out[i - 1].w) ||
      out[i - 1].filler === true;
    const looseAfter =
      after === null ||
      after >= YOU_KNOW_PAUSE_SEC ||
      endsWithPause(out[i + 1].w);
    if (looseBefore && looseAfter) {
      out[i].filler = true;
      out[i + 1].filler = true;
    }
  }

  // Stutters: the same word twice in a row (fillers in between ignored); the last one stays.
  const doubling = DOUBLING_LANGUAGE.test(String(language ?? ''));
  let prev = -1;
  for (let i = 0; i < n; i++) {
    if (out[i].filler) continue;
    if (
      prev >= 0 &&
      norm[i] !== '' &&
      norm[i] === norm[prev] &&
      !/^\d+$/.test(norm[i]) &&
      !EMPHATIC_REPEATS.has(norm[i]) &&
      (!doubling || FUNCTION_WORDS.has(norm[i])) &&
      out[i].start - out[prev].end <= REPEAT_MAX_GAP_SEC
    ) {
      out[prev].filler = true;
    }
    prev = i;
  }
  return out;
}

interface MsWord {
  s: number;
  e: number;
  dropped: boolean;
}

interface Segment {
  s: number;
  e: number;
  /** First / last word index of the take inside this piece. */
  first: number;
  last: number;
  /** How far the piece may grow without touching a neighbour word. */
  lo: number;
  hi: number;
}

const toMs = (sec: number): number =>
  Math.max(0, Math.round((Number.isFinite(sec) ? sec : 0) * 1000));

function cleanMaxSilenceMs(sec: number): number {
  const v = Number.isFinite(sec) ? sec : 0.6;
  return Math.round(Math.min(5, Math.max(0.15, v)) * 1000);
}

/** Grows a short piece toward `STUDIO_MIN_CUT_MS` inside [lo, hi]. */
function grow(seg: Segment, lo: number, hi: number): void {
  let need = STUDIO_MIN_CUT_MS - (seg.e - seg.s);
  if (need <= 0) return;
  const roomLo = Math.max(0, seg.s - lo);
  const roomHi = Math.max(0, hi - seg.e);
  let addLo = Math.min(roomLo, Math.ceil(need / 2));
  let addHi = Math.min(roomHi, need - addLo);
  addLo = Math.min(roomLo, need - addHi);
  seg.s -= addLo;
  seg.e += addHi;
  need = STUDIO_MIN_CUT_MS - (seg.e - seg.s);
  if (need > 0) {
    addHi = Math.min(Math.max(0, hi - seg.e), need);
    seg.e += addHi;
  }
}

/**
 * The A-roll cut list. Follows the take plan line by line (plan order); inside each line it drops
 * filler words (when `autoCut.fillers`) and silences longer than `maxSilenceSec` (when
 * `autoCut.silences`), keeps a little padding around speech (by `aggressiveness`), never cuts
 * inside a kept word and never makes a piece shorter than 400 ms (short pieces grow, or join the
 * piece next to them).
 *
 * `wordsByTake` is keyed by take id. Fillers are marked here with `markFillers` (using
 * `opts.language`), so raw transcript words are fine. A line whose take has no words is used as
 * planned, uncut.
 */
export function buildArollCuts(
  plan: StudioTakePlan,
  wordsByTake: Record<string, StudioWord[]>,
  autoCut: StudioAutoCutSettings,
  opts: { language?: string } = {},
): StudioArollCut[] {
  const cutFillers = autoCut?.fillers !== false;
  const cutSilences = autoCut?.silences !== false;
  const maxSilenceMs = cleanMaxSilenceMs(autoCut?.maxSilenceSec);
  const pad = PADDING_MS[autoCut?.aggressiveness] ?? PADDING_MS.normal;

  const msByTake = new Map<string, MsWord[]>();
  const wordsOf = (takeId: string): MsWord[] => {
    let list = msByTake.get(takeId);
    if (!list) {
      const sorted = [...(wordsByTake?.[takeId] ?? [])]
        .filter((w) => Number.isFinite(w?.start) && Number.isFinite(w?.end))
        .sort((a, b) => a.start - b.start);
      const marked = cutFillers
        ? markFillers(sorted, opts.language ?? 'en')
        : sorted;
      list = marked.map((w) => {
        const s = toMs(w.start);
        return {
          s,
          e: Math.max(s, toMs(w.end)),
          dropped: cutFillers && w.filler === true,
        };
      });
      msByTake.set(takeId, list);
    }
    return list;
  };

  const cuts: StudioArollCut[] = [];
  for (const line of plan?.lines ?? []) {
    if (!line?.takeId) continue;
    const lineS = toMs(line.start);
    const lineE = toMs(line.end);
    if (lineE <= lineS) continue;
    const push = (s: number, e: number) => {
      if (e - s >= STUDIO_MIN_CUT_MS) {
        cuts.push({
          takeId: line.takeId,
          srcInMs: s,
          srcOutMs: e,
          lineId: line.lineId,
        });
      }
    };

    const all = wordsOf(line.takeId);
    const inLine: number[] = [];
    for (let i = 0; i < all.length; i++) {
      const mid = (all[i].s + all[i].e) / 2;
      // A word belongs to the line that holds its middle.
      if (mid >= lineS && mid <= lineE) inLine.push(i);
    }
    if (!inLine.length || (!cutFillers && !cutSilences)) {
      // Nothing to cut by: use the planned range (made at least 400 ms long).
      push(lineS, Math.max(lineE, lineS + STUDIO_MIN_CUT_MS));
      continue;
    }

    // 1. Runs of kept words, broken at dropped fillers and long silences.
    const runs: Array<{ first: number; last: number }> = [];
    let run: { first: number; last: number } | null = null;
    for (const i of inLine) {
      if (all[i].dropped) {
        run = null;
        continue;
      }
      if (run && cutSilences && all[i].s - all[run.last].e > maxSilenceMs) {
        run = null;
      }
      if (run) run.last = i;
      else {
        run = { first: i, last: i };
        runs.push(run);
      }
    }
    if (!runs.length) continue; // the whole line was fillers

    // 2. Each run becomes a piece with padding that stops at the neighbour words.
    const segs: Segment[] = runs.map((r) => {
      const first = all[r.first];
      const last = all[r.last];
      const before = all[r.first - 1];
      const after = all[r.last + 1];
      const lo = !before
        ? 0
        : before.dropped
          ? Math.min(before.e, first.s)
          : Math.min(first.s, Math.floor((before.e + first.s) / 2));
      const hi = !after
        ? last.e + TAKE_TAIL_ROOM_MS
        : after.dropped
          ? Math.max(after.s, last.e)
          : Math.max(last.e, Math.floor((last.e + after.s) / 2));
      return {
        s: Math.max(lo, first.s - pad.lead),
        e: Math.min(hi, last.e + pad.tail),
        first: r.first,
        last: r.last,
        lo,
        hi,
      };
    });

    // With silence cutting off, the line keeps its planned head and tail.
    if (!cutSilences) {
      const head = segs[0];
      const tail = segs[segs.length - 1];
      if (head.first === inLine[0]) {
        head.s = Math.max(head.lo, Math.min(head.s, lineS));
      }
      if (tail.last === inLine[inLine.length - 1]) {
        tail.e = Math.min(tail.hi, Math.max(tail.e, lineE));
      }
    }

    // 3. No piece under 400 ms: grow it, else join it to the nearer piece of the same line.
    for (const seg of segs) grow(seg, seg.lo, seg.hi);
    for (;;) {
      const i = segs.findIndex((seg) => seg.e - seg.s < STUDIO_MIN_CUT_MS);
      if (i < 0 || segs.length < 2) break;
      const gapPrev = i > 0 ? segs[i].s - segs[i - 1].e : Infinity;
      const gapNext =
        i < segs.length - 1 ? segs[i + 1].s - segs[i].e : Infinity;
      const a = gapPrev <= gapNext ? i - 1 : i;
      const left = segs[a];
      const right = segs[a + 1];
      segs.splice(a, 2, {
        s: left.s,
        e: right.e,
        first: left.first,
        last: right.last,
        lo: left.lo,
        hi: right.hi,
      });
    }
    if (segs.length === 1 && segs[0].e - segs[0].s < STUDIO_MIN_CUT_MS) {
      // A lone short word squeezed between dropped fillers: grow over the fillers, but never
      // into the kept words on either side.
      const seg = segs[0];
      let j = seg.first - 1;
      while (j >= 0 && all[j].dropped) j--;
      let k = seg.last + 1;
      while (k < all.length && all[k].dropped) k++;
      const hardLo = j >= 0 ? Math.min(all[j].e, seg.s) : 0;
      const hardHi =
        k < all.length
          ? Math.max(all[k].s, seg.e)
          : all[all.length - 1].e + TAKE_TAIL_ROOM_MS;
      grow(seg, hardLo, hardHi);
    }
    for (const seg of segs) push(seg.s, seg.e);
  }
  return cuts;
}

/**
 * Caption words on the output timeline: the cuts are laid back to back in order, each kept word
 * moves to its place in the output and fillers are left out. Pass the same `wordsByTake` used for
 * the cuts; words flagged `filler` are skipped (words inside removed parts are skipped anyway).
 */
export function remapWords(
  cuts: StudioArollCut[],
  wordsByTake: Record<string, StudioWord[]>,
): TimelineCaptionWord[] {
  const out: TimelineCaptionWord[] = [];
  let atMs = 0;
  let prevTakeId: string | null = null;
  let prevUsed = new Set<number>();
  for (const cut of cuts ?? []) {
    const durMs = cut.srcOutMs - cut.srcInMs;
    if (!(durMs > 0)) continue;
    const words = wordsByTake?.[cut.takeId] ?? [];
    const used = new Set<number>();
    const picked: TimelineCaptionWord[] = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w || w.filler === true) continue;
      if (!Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
      const text = String(w.w ?? '').trim();
      if (!text) continue;
      const s = toMs(w.start);
      const e = Math.max(s, toMs(w.end));
      const mid = (s + e) / 2;
      if (mid < cut.srcInMs || mid > cut.srcOutMs) continue;
      // A word sitting exactly on the seam of two cuts of one take is used once.
      if (prevTakeId === cut.takeId && prevUsed.has(i)) continue;
      used.add(i);
      const startMs = atMs + Math.max(0, s - cut.srcInMs);
      const endMs = atMs + Math.min(durMs, e - cut.srcInMs);
      picked.push({ text, startMs, endMs: Math.max(endMs, startMs + 1) });
    }
    picked.sort((a, b) => a.startMs - b.startMs);
    out.push(...picked);
    atMs += durMs;
    prevTakeId = cut.takeId;
    prevUsed = used;
  }
  return out;
}
