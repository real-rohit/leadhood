/**
 * Deterministic name matching for catalog knowledge (package D2). Pure, no I/O, no vectors.
 *
 * Three levels, tried in order, and only these:
 *  - exact:      the normalised words are the same ("Makrana White" = "makrana  white!")
 *  - normalised: the same after folding spellings that sound alike in English and Hinglish typing
 *                (doubled letters, ph/f, kh/k, th/t, ch/c, w/v, ee/i, oo/u, hard c/k, z/j, y/i, one plural s);
 *                spaces ignored ("makranawhite")
 *  - sound:      the same consonant skeleton per word, same first letter, word lengths within 2,
 *                and at least 3 consonants (so short words never match by sound)
 *
 * Nothing here is about any one industry: names come from the business's own entries and aliases.
 */

export type MatchLevel = 'exact' | 'normalised' | 'sound';

const LEVEL_RANK: Record<MatchLevel, number> = {
  exact: 0,
  normalised: 1,
  sound: 2,
};

/** Lower case, accents removed, anything that is not a letter or digit becomes one space. */
export function normalizeKey(text: unknown): string {
  const raw =
    typeof text === 'string'
      ? text
      : typeof text === 'number'
        ? String(text)
        : '';
  return raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** One word folded to a spelling-insensitive form (see file comment). Digits are kept as they are. */
export function looseWord(word: string): string {
  let w = normalizeKey(word).replace(/\s+/g, '');
  if (!w || /^\d+$/.test(w)) return w;
  w = w
    .replace(/([^aeiou])\1+/g, '$1')
    .replace(/ph/g, 'f')
    .replace(/wh/g, 'w')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/jh/g, 'j')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/ck/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 'j')
    .replace(/w/g, 'v')
    .replace(/c(?![eiy])/g, 'k')
    .replace(/y/g, 'i')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ou/g, 'u')
    .replace(/(.)\1+/g, '$1');
  // A trailing h after a vowel is silent in Hinglish typing ("kotah", "rajah").
  if (w.length > 3) w = w.replace(/([aeiou])h$/, '$1');
  // One plural s ("tiles" = "tile").
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

/** Consonant skeleton of a folded word: first letter kept, other vowels dropped, repeats collapsed. */
export function soundWord(word: string): string {
  const w = looseWord(word);
  if (!w || /^\d+$/.test(w)) return w;
  return (w[0] + w.slice(1).replace(/[aeiou]/g, '')).replace(/(.)\1+/g, '$1');
}

export interface NameKeys {
  key: string;
  looseKey: string;
  soundKey: string;
}

/** All three keys of a name, words joined by one space. */
export function nameKeys(name: unknown): NameKeys {
  const words = normalizeKey(name).split(' ').filter(Boolean);
  return {
    key: words.join(' '),
    looseKey: words.map(looseWord).join(' '),
    soundKey: words.map(soundWord).join(' '),
  };
}

/** Something the matcher can find: an entry name or an alias, with its keys. */
export interface MatchCandidate<T = unknown> extends NameKeys {
  ref: T;
}

export interface PhraseMatch<T = unknown> {
  ref: T;
  level: MatchLevel;
  /** The customer's words that matched, as they wrote them (normalised). */
  matchedText: string;
  start: number;
  end: number;
}

const MAX_WINDOW = 5;
const MIN_SOUND_CONSONANTS = 3;

function soundWordsMatch(
  aLoose: string[],
  bLoose: string[],
  aSound: string[],
  bSound: string[],
): boolean {
  if (aLoose.length !== bLoose.length) return false;
  for (let i = 0; i < aLoose.length; i++) {
    if (aSound[i] !== bSound[i]) return false;
    if (aLoose[i] === bLoose[i]) continue;
    if (/^\d+$/.test(aLoose[i]) || /^\d+$/.test(bLoose[i])) return false;
    if (aLoose[i][0] !== bLoose[i][0]) return false;
    if (aSound[i].length < MIN_SOUND_CONSONANTS) return false;
    if (Math.abs(aLoose[i].length - bLoose[i].length) > 2) return false;
  }
  return true;
}

/** Best level at which a window of the customer's words equals a candidate, or null. */
export function matchLevel(
  window: string[],
  candidate: NameKeys,
): MatchLevel | null {
  const key = window.join(' ');
  if (!key) return null;
  if (key === candidate.key) return 'exact';
  const loose = window.map(looseWord);
  const candLoose = candidate.looseKey.split(' ');
  if (loose.join(' ') === candidate.looseKey) return 'normalised';
  if (loose.join('') === candLoose.join('') && loose.join('').length >= 4)
    return 'normalised';
  const sound = window.map(soundWord);
  if (soundWordsMatch(loose, candLoose, sound, candidate.soundKey.split(' ')))
    return 'sound';
  return null;
}

/**
 * Finds the candidates named in a customer's words. Longest window first; words used by a longer
 * match are not matched again by a shorter one. At one window, the best level wins; candidates tied
 * at that level are all returned (the caller decides). Deterministic: same input, same output order.
 */
export function findInPhrase<T>(
  phrase: unknown,
  candidates: MatchCandidate<T>[],
): PhraseMatch<T>[] {
  const words = normalizeKey(phrase).split(' ').filter(Boolean);
  if (!words.length || !candidates.length) return [];
  const used = new Array<boolean>(words.length).fill(false);
  const out: PhraseMatch<T>[] = [];
  for (let size = Math.min(MAX_WINDOW, words.length); size >= 1; size--) {
    for (let start = 0; start + size <= words.length; start++) {
      if (used.slice(start, start + size).some(Boolean)) continue;
      const window = words.slice(start, start + size);
      let best: MatchLevel | null = null;
      let hits: MatchCandidate<T>[] = [];
      for (const c of candidates) {
        const level = matchLevel(window, c);
        if (!level) continue;
        if (best === null || LEVEL_RANK[level] < LEVEL_RANK[best]) {
          best = level;
          hits = [c];
        } else if (level === best) hits.push(c);
      }
      if (!best) continue;
      for (let i = start; i < start + size; i++) used[i] = true;
      for (const c of hits)
        out.push({
          ref: c.ref,
          level: best,
          matchedText: window.join(' '),
          start,
          end: start + size,
        });
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}
