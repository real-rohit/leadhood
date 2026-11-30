/**
 * Text → visemes. Rules for English letters (which also cover romanised Hinglish) and for Devanagari.
 * It is a guess from spelling, not a dictionary: good enough for a mouth that moves with the words.
 * When the TTS gives visemes (Azure-style) those are used instead.
 */
import type { MouthShape, Viseme } from './types';

/** One viseme of a word with its relative length (vowels hold longer than most consonants). */
export interface VisemeUnit {
  viseme: Viseme;
  weight: number;
}

const VOWEL_W = 1;
const CONS_W = 0.55;
const CLOSURE_W = 0.7; // PP / FF need a visible moment

const CONS_WEIGHT: Partial<Record<Viseme, number>> = { PP: CLOSURE_W, FF: CLOSURE_W };
const VOWELS = new Set<Viseme>(['aa', 'E', 'I', 'O', 'U']);

export function isVowel(v: Viseme): boolean {
  return VOWELS.has(v);
}

function unit(viseme: Viseme): VisemeUnit {
  return { viseme, weight: VOWELS.has(viseme) ? VOWEL_W : (CONS_WEIGHT[viseme] ?? CONS_W) };
}

// Longest match first.
const LATIN_RULES: [string, Viseme[]][] = [
  ['tch', ['CH']],
  ['sch', ['SS', 'kk']],
  ['th', ['TH']],
  ['sh', ['CH']],
  ['ch', ['CH']],
  ['zh', ['CH']],
  ['ph', ['FF']],
  ['bh', ['PP']],
  ['dh', ['DD']],
  ['gh', ['kk']],
  ['kh', ['kk']],
  ['ck', ['kk']],
  ['ng', ['nn']],
  ['qu', ['kk', 'U']],
  ['oo', ['U']],
  ['ou', ['O', 'U']],
  ['ow', ['O', 'U']],
  ['oi', ['O', 'I']],
  ['oy', ['O', 'I']],
  ['ee', ['I']],
  ['ea', ['I']],
  ['ie', ['I']],
  ['ai', ['E']],
  ['ay', ['E']],
  ['ei', ['E']],
  ['aa', ['aa']],
  ['au', ['O']],
  ['aw', ['O']],
  ['a', ['aa']],
  ['e', ['E']],
  ['i', ['I']],
  ['o', ['O']],
  ['u', ['U']],
  ['p', ['PP']],
  ['b', ['PP']],
  ['m', ['PP']],
  ['f', ['FF']],
  ['v', ['FF']],
  ['w', ['U']],
  ['t', ['DD']],
  ['d', ['DD']],
  ['n', ['nn']],
  ['l', ['nn']],
  ['k', ['kk']],
  ['g', ['kk']],
  ['q', ['kk']],
  ['x', ['kk', 'SS']],
  ['s', ['SS']],
  ['z', ['SS']],
  ['j', ['CH']],
  ['r', ['RR']],
];

function latinWord(word: string): VisemeUnit[] {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  const out: VisemeUnit[] = [];
  let i = 0;
  while (i < w.length) {
    const ch = w[i];
    // Silent final "e" in English spellings: vowel + consonant + e (stone, make) or consonant + "le"
    // (marble). Hinglish endings like "aapke" or "dekhiye" keep their e.
    const silentE =
      ch === 'e' &&
      i === w.length - 1 &&
      w.length > 3 &&
      /[b-df-hj-np-tv-xz]/.test(w[i - 1] ?? '') &&
      (/[aeiou]/.test(w[i - 2] ?? '') || (w[i - 1] === 'l' && /[b-df-hj-np-tv-xz]/.test(w[i - 2] ?? '')));
    if (silentE) {
      i += 1;
      continue;
    }
    if (ch === 'h') {
      i += 1; // breathy, no shape of its own
      continue;
    }
    if (ch === 'c') {
      out.push(unit(/[eiy]/.test(w[i + 1] ?? '') ? 'SS' : 'kk'));
      i += 1;
      continue;
    }
    if (ch === 'y') {
      out.push(unit('I'));
      i += 1;
      continue;
    }
    let matched = false;
    for (const [pat, vis] of LATIN_RULES) {
      if (w.startsWith(pat, i)) {
        vis.forEach((v) => out.push(unit(v)));
        i += pat.length;
        matched = true;
        break;
      }
    }
    if (!matched) i += 1;
  }
  return out;
}

// Devanagari (Hindi). Consonants carry an inherent "a" unless a vowel sign or virama follows.
const DEV_CONS: Record<string, Viseme> = {};
const addCons = (chars: string, v: Viseme) => [...chars].forEach((c) => (DEV_CONS[c] = v));
addCons('पफबभम', 'PP');
addCons('व', 'FF');
addCons('तथदधटठडढ', 'DD');
addCons('नणल', 'nn');
addCons('कखगघङ', 'kk');
addCons('चछजझञशष', 'CH');
addCons('स', 'SS');
addCons('र', 'RR');
addCons('य', 'I');
const DEV_SILENT_CONS = new Set(['ह']);
const DEV_VOWEL: Record<string, Viseme> = {};
const addVowel = (chars: string, v: Viseme) => [...chars].forEach((c) => (DEV_VOWEL[c] = v));
addVowel('अआा', 'aa');
addVowel('इईिी', 'I');
addVowel('उऊुू', 'U');
addVowel('एऐेै', 'E');
addVowel('ओऔोौऑॉ', 'O');
addVowel('ऋृ', 'RR');
const DEV_NASAL = new Set(['ं', 'ँ']);
const VIRAMA = '\u094D';
const NUKTA = '\u093C';
/** Consonant + nukta (NFC keeps these as two code points): ज़ → z, ड़ / ढ़ → flapped r, फ़ → f. */
const NUKTA_CONS: Record<string, Viseme> = { 'ज': 'SS', 'ड': 'RR', 'ढ': 'RR', 'फ': 'FF', 'क': 'kk', 'ख': 'kk', 'ग': 'kk' };

function devanagariWord(word: string): VisemeUnit[] {
  const chars = [...word.normalize('NFC')];
  const out: VisemeUnit[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c === NUKTA || c === VIRAMA) continue;
    if (DEV_NASAL.has(c)) {
      out.push(unit('nn'));
      continue;
    }
    if (DEV_VOWEL[c]) {
      out.push(unit(DEV_VOWEL[c]));
      continue;
    }
    const isCons = DEV_CONS[c] !== undefined || DEV_SILENT_CONS.has(c);
    if (!isCons) continue;
    let j = i + 1;
    const withNukta = chars[j] === NUKTA;
    if (withNukta) j += 1;
    const cons = withNukta ? (NUKTA_CONS[c] ?? DEV_CONS[c]) : DEV_CONS[c];
    if (cons) out.push(unit(cons));
    const next = chars[j];
    const hasSign = next !== undefined && (next === VIRAMA || DEV_VOWEL[next] !== undefined);
    const lastInWord = j >= chars.length || /[\s।,.!?]/.test(next ?? '');
    // Inherent "a" (schwa); dropped at the end of a word as spoken Hindi does.
    if (!hasSign && !lastInWord) out.push({ viseme: 'aa', weight: 0.6 });
  }
  return out;
}

const DEVANAGARI = /[ऀ-ॿ]/;

/** Visemes for one word, in order. Digits are spoken, so they get a generic open-close shape. */
export function wordToVisemes(word: string): VisemeUnit[] {
  if (DEVANAGARI.test(word)) return devanagariWord(word);
  const units = latinWord(word);
  if (units.length === 0 && /\d/.test(word)) {
    return [...word.replace(/\D/g, '')].flatMap(() => [unit('DD'), unit('aa')]);
  }
  return units;
}

const Z: MouthShape = { open: 0, wide: 0, round: 0, closed: 0, teeth: 0, tongue: 0 };
const s = (m: Partial<MouthShape>): MouthShape => ({ ...Z, ...m });

/** Renderer-neutral mouth shape of each viseme. */
export const VISEME_SHAPES: Record<Viseme, MouthShape> = {
  sil: s({}),
  PP: s({ closed: 1 }),
  FF: s({ open: 0.12, teeth: 0.9, wide: 0.2 }),
  TH: s({ open: 0.22, teeth: 0.5, tongue: 0.8 }),
  DD: s({ open: 0.28, teeth: 0.4, tongue: 0.4, wide: 0.2 }),
  kk: s({ open: 0.35, teeth: 0.3, wide: 0.15 }),
  CH: s({ open: 0.25, round: 0.45, teeth: 0.6 }),
  SS: s({ open: 0.14, wide: 0.55, teeth: 0.8 }),
  nn: s({ open: 0.2, wide: 0.2, tongue: 0.5 }),
  RR: s({ open: 0.28, round: 0.4 }),
  aa: s({ open: 0.85, wide: 0.2 }),
  E: s({ open: 0.5, wide: 0.7, teeth: 0.4 }),
  I: s({ open: 0.3, wide: 0.85, teeth: 0.5 }),
  O: s({ open: 0.6, round: 0.8 }),
  U: s({ open: 0.3, round: 1 }),
};

/** VRM 1.0 has five mouth expressions; this is how each viseme spreads over them. */
export const VISEME_TO_VRM: Record<Viseme, Partial<Record<'aa' | 'ih' | 'ou' | 'ee' | 'oh', number>>> = {
  sil: {},
  PP: {},
  FF: { ih: 0.3 },
  TH: { aa: 0.2, ih: 0.2 },
  DD: { aa: 0.3, ih: 0.2 },
  kk: { aa: 0.4 },
  CH: { ou: 0.4, ih: 0.2 },
  SS: { ih: 0.5 },
  nn: { aa: 0.2, ih: 0.2 },
  RR: { ou: 0.3, aa: 0.2 },
  aa: { aa: 1 },
  E: { ee: 0.8 },
  I: { ih: 0.9 },
  O: { oh: 0.9 },
  U: { ou: 1 },
};
