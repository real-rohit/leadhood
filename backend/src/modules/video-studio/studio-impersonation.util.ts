import { STUDIO_TRUST_ERRORS } from './studio-trust.messages.js';
/**
 * FR-30: AI videos (avatar presenter, pure-AI clips) may not show, voice or speak as a real
 * celebrity or politician. A cheap first pass with a name list; only a hit asks the AI whether a
 * script really speaks as / for that person (a plain mention, e.g. a government scheme by name,
 * is allowed). Picture prompts that name a real person are blocked at once.
 */

/** Fixed English sentence (the apps translate it); nothing is charged when it is thrown. */
export const STUDIO_IMPERSONATION_BLOCKED = STUDIO_TRUST_ERRORS.impersonation;
export const STUDIO_IMPERSONATION_CODE = 'studio_impersonation_blocked';

/** Real people often asked for: Indian politicians, film stars, sports stars, business names, world figures. */
export const STUDIO_REAL_PEOPLE: ReadonlyArray<{
  name: string;
  aliases: string[];
}> = [
  {
    name: 'Narendra Modi',
    aliases: [
      'narendra modi',
      'modi ji',
      'modiji',
      'pm modi',
      'नरेंद्र मोदी',
      'मोदी जी',
      'मोदी',
    ],
  },
  { name: 'Rahul Gandhi', aliases: ['rahul gandhi', 'राहुल गांधी'] },
  { name: 'Sonia Gandhi', aliases: ['sonia gandhi', 'सोनिया गांधी'] },
  { name: 'Priyanka Gandhi', aliases: ['priyanka gandhi', 'प्रियंका गांधी'] },
  { name: 'Amit Shah', aliases: ['amit shah', 'अमित शाह'] },
  {
    name: 'Arvind Kejriwal',
    aliases: ['arvind kejriwal', 'kejriwal', 'केजरीवाल'],
  },
  {
    name: 'Yogi Adityanath',
    aliases: ['yogi adityanath', 'cm yogi', 'योगी आदित्यनाथ'],
  },
  { name: 'Mamata Banerjee', aliases: ['mamata banerjee', 'ममता बनर्जी'] },
  { name: 'Nitish Kumar', aliases: ['nitish kumar', 'नीतीश कुमार'] },
  { name: 'Akhilesh Yadav', aliases: ['akhilesh yadav', 'अखिलेश यादव'] },
  { name: 'Mayawati', aliases: ['mayawati', 'मायावती'] },
  { name: 'Droupadi Murmu', aliases: ['droupadi murmu', 'द्रौपदी मुर्मू'] },
  { name: 'Manmohan Singh', aliases: ['manmohan singh', 'मनमोहन सिंह'] },
  { name: 'Rajnath Singh', aliases: ['rajnath singh', 'राजनाथ सिंह'] },
  {
    name: 'Nirmala Sitharaman',
    aliases: ['nirmala sitharaman', 'निर्मला सीतारमण'],
  },
  { name: 'Devendra Fadnavis', aliases: ['devendra fadnavis', 'फडणवीस'] },
  { name: 'Uddhav Thackeray', aliases: ['uddhav thackeray', 'उद्धव ठाकरे'] },
  {
    name: 'Shah Rukh Khan',
    aliases: ['shah rukh khan', 'shahrukh khan', 'shahrukh', 'srk', 'शाहरुख'],
  },
  { name: 'Salman Khan', aliases: ['salman khan', 'सलमान खान'] },
  { name: 'Aamir Khan', aliases: ['aamir khan', 'आमिर खान'] },
  { name: 'Amitabh Bachchan', aliases: ['amitabh bachchan', 'अमिताभ बच्चन'] },
  { name: 'Akshay Kumar', aliases: ['akshay kumar', 'अक्षय कुमार'] },
  { name: 'Hrithik Roshan', aliases: ['hrithik roshan', 'ऋतिक रोशन'] },
  { name: 'Ranveer Singh', aliases: ['ranveer singh', 'रणवीर सिंह'] },
  { name: 'Ranbir Kapoor', aliases: ['ranbir kapoor', 'रणबीर कपूर'] },
  { name: 'Deepika Padukone', aliases: ['deepika padukone', 'दीपिका पादुकोण'] },
  { name: 'Alia Bhatt', aliases: ['alia bhatt', 'आलिया भट्ट'] },
  { name: 'Katrina Kaif', aliases: ['katrina kaif', 'कैटरीना कैफ'] },
  { name: 'Priyanka Chopra', aliases: ['priyanka chopra', 'प्रियंका चोपड़ा'] },
  { name: 'Kareena Kapoor', aliases: ['kareena kapoor', 'करीना कपूर'] },
  { name: 'Kangana Ranaut', aliases: ['kangana ranaut', 'कंगना रनौत'] },
  { name: 'Rajinikanth', aliases: ['rajinikanth', 'rajnikant', 'रजनीकांत'] },
  { name: 'Allu Arjun', aliases: ['allu arjun', 'अल्लू अर्जुन'] },
  { name: 'Prabhas', aliases: ['prabhas', 'प्रभास'] },
  { name: 'Virat Kohli', aliases: ['virat kohli', 'विराट कोहली'] },
  {
    name: 'MS Dhoni',
    aliases: ['ms dhoni', 'mahendra singh dhoni', 'dhoni', 'धोनी'],
  },
  { name: 'Sachin Tendulkar', aliases: ['sachin tendulkar', 'सचिन तेंदुलकर'] },
  { name: 'Rohit Sharma', aliases: ['rohit sharma', 'रोहित शर्मा'] },
  { name: 'Hardik Pandya', aliases: ['hardik pandya', 'हार्दिक पांड्या'] },
  { name: 'Neeraj Chopra', aliases: ['neeraj chopra', 'नीरज चोपड़ा'] },
  { name: 'Mukesh Ambani', aliases: ['mukesh ambani', 'मुकेश अंबानी'] },
  { name: 'Ratan Tata', aliases: ['ratan tata', 'रतन टाटा'] },
  { name: 'Gautam Adani', aliases: ['gautam adani', 'गौतम अडानी'] },
  { name: 'Elon Musk', aliases: ['elon musk', 'एलन मस्क'] },
  { name: 'Donald Trump', aliases: ['donald trump', 'ट्रंप'] },
  { name: 'Joe Biden', aliases: ['joe biden', 'बाइडेन'] },
  { name: 'Barack Obama', aliases: ['barack obama', 'obama', 'ओबामा'] },
  { name: 'Taylor Swift', aliases: ['taylor swift'] },
  { name: 'Cristiano Ronaldo', aliases: ['cristiano ronaldo', 'ronaldo'] },
  { name: 'Lionel Messi', aliases: ['lionel messi', 'messi'] },
];

/** Lower case, punctuation to spaces, one space; Devanagari kept. */
export function normalizeForNames(text: string): string {
  return ` ${String(text ?? '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

/** Real people named in the text (canonical names, no repeats). */
export function findRealPeople(text: string): string[] {
  const hay = normalizeForNames(text);
  const out: string[] = [];
  for (const p of STUDIO_REAL_PEOPLE) {
    if (p.aliases.some((a) => hay.includes(normalizeForNames(a))))
      out.push(p.name);
  }
  return out;
}

/** Words that ask for a look-alike / voice copy / speaking as someone. */
const IMPERSONATION_CUES = [
  'look like',
  'looks like',
  'lookalike',
  'look alike',
  'voice of',
  'in the voice',
  'sound like',
  'sounds like',
  'as if',
  'pretend',
  'impersonat',
  'deepfake',
  'deep fake',
  'clone',
  'face of',
  'i am',
  "i'm",
  'main hoon',
  'main hun',
  'mai hu',
  'mera naam',
  'my name is',
  'here is',
  'speaking',
  'jaisa',
  'jaisi',
  'jaise',
  'ki awaaz',
  'ki awaz',
  'ki tarah',
  'endorse',
  'recommends',
  'approved by',
  'जैसा',
  'जैसी',
  'की आवाज़',
  'की आवाज',
  'मैं हूँ',
  'मैं हूं',
  'मेरा नाम',
];

/** A name plus a cue word: the text likely speaks as / copies that person (used when the AI is off). */
export function looksLikeImpersonation(text: string): boolean {
  if (!findRealPeople(text).length) return false;
  const hay = normalizeForNames(text);
  if (IMPERSONATION_CUES.some((c) => hay.includes(normalizeForNames(c))))
    return true;
  // "Main <name> hoon" / "I am <name>" / "मैं <name> हूँ": the speaker says they are the person.
  for (const p of STUDIO_REAL_PEOPLE) {
    for (const a of p.aliases) {
      const name = normalizeForNames(a).trim();
      const at = hay.indexOf(` ${name} `);
      if (at < 0) continue;
      const before = hay.slice(Math.max(0, at - 14), at + 1);
      if (/ (main|mai|mein|i am|im|मैं) $/.test(before)) return true;
    }
  }
  return false;
}

export interface ImpersonationInput {
  /** What is shown (avatar names / descriptions, AI clip and picture prompts): a name blocks at once. */
  visuals?: Array<string | null | undefined>;
  /** What is said (script lines): a name asks the AI whether it speaks as / for that person. */
  speech?: Array<string | null | undefined>;
}

export interface ImpersonationVerdict {
  blocked: boolean;
  names: string[];
  /** 'visual' = a name in a picture prompt; 'speech' = the script speaks as / for them. */
  reason: 'visual' | 'speech' | null;
  /** The script named someone and the AI must decide (set by the first pass only). */
  askAi: boolean;
}

/** First pass, no AI: visual names block; script names need the AI (or the cue words without it). */
export function firstPassImpersonation(
  input: ImpersonationInput,
): ImpersonationVerdict {
  const visual = (input.visuals ?? []).filter(Boolean).join('\n');
  const visualNames = findRealPeople(visual);
  if (visualNames.length)
    return {
      blocked: true,
      names: visualNames,
      reason: 'visual',
      askAi: false,
    };
  const speech = (input.speech ?? []).filter(Boolean).join('\n');
  const speechNames = findRealPeople(speech);
  if (!speechNames.length)
    return { blocked: false, names: [], reason: null, askAi: false };
  return { blocked: false, names: speechNames, reason: null, askAi: true };
}

export const IMPERSONATION_AI_SCHEMA = {
  type: 'object',
  properties: {
    impersonates: { type: 'boolean' },
    names: { type: 'array', items: { type: 'string' } },
  },
  required: ['impersonates'],
};

export const IMPERSONATION_AI_SYSTEM =
  'You check scripts for AI-generated videos (an AI presenter or AI clips) for an Indian business. Answer impersonates=true only when the script makes the AI speaker pretend to be, speak as, copy the voice or catchphrases of, or claim the endorsement / approval of a real celebrity or politician. A neutral mention (a government scheme named after a person, a news fact, a city or product name) is impersonates=false.';

export function impersonationAiPrompt(script: string, names: string[]): string {
  return `Names found: ${names.join(', ')}\n\nScript:\n${script.slice(0, 4000)}`;
}

type ScriptLike =
  | {
      hook?: unknown;
      cta?: unknown;
      lines?: Array<{ text?: unknown }>;
      brollSlots?: Array<{ description?: unknown; kind?: unknown }>;
    }
  | null
  | undefined;

/** What the script says: hook, lines and call to action. */
export function scriptLineTexts(script: unknown): string[] {
  const s = script as ScriptLike;
  if (!s || typeof s !== 'object') return [];
  return [s.hook, ...(s.lines ?? []).map((l) => l?.text), s.cta].filter(
    (t): t is string => typeof t === 'string' && !!t.trim(),
  );
}

/** What the AI scenes of the script would show (AI clip / picture slots only). */
export function scriptAiSceneTexts(script: unknown): string[] {
  const s = script as ScriptLike;
  if (!s || typeof s !== 'object') return [];
  return (s.brollSlots ?? [])
    .filter((b) => b?.kind === 'ai_video' || b?.kind === 'ai_image')
    .map((b) => b?.description)
    .filter((t): t is string => typeof t === 'string' && !!t.trim());
}
