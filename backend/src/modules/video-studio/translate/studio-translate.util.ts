/**
 * Video translation (docs/video-studio/translate.md): languages, prices, the job state machine
 * and the views. Pure: no database, no providers. Text is English; the apps translate the codes.
 */

export const STUDIO_TRANSLATION_PROVIDERS = [
  'heygen',
  'elevenlabs',
  'mock',
] as const;
export type StudioTranslationProviderId =
  (typeof STUDIO_TRANSLATION_PROVIDERS)[number];

export const STUDIO_TRANSLATION_STATUSES = [
  'queued',
  'submitting',
  'translating',
  'importing',
  'done',
  'failed',
] as const;
export type StudioTranslationStatus =
  (typeof STUDIO_TRANSLATION_STATUSES)[number];

/**
 * Longest video we send (seconds): the result comes back as a studio take, and a take is at most
 * STUDIO_MAX_TAKE_SECONDS (studio.types.ts) long.
 */
export const TRANSLATE_MAX_SECONDS = 180;
/** Languages in one request. */
export const TRANSLATE_MAX_TARGETS = 5;
/** Poll every this many ms (doubling up to the max) and give up after this long. */
export const TRANSLATE_POLL_FIRST_MS = 30_000;
export const TRANSLATE_POLL_MAX_MS = 120_000;
export const TRANSLATE_GIVE_UP_MS = 4 * 60 * 60 * 1000;
/**
 * ElevenLabs dubbing (voice only), per minute of source video per language. POST /v1/dubbing
 * makes new dubs with Dubbing v2 by default ($2.20 a minute; legacy v1 was $0.50 without a
 * watermark), and we send no model choice, so v2 is what we pay. Checked 2026-11-12 (elevenlabs.io
 * dubbing pages via search; the pricing page was not reachable from here). A System Console
 * "elevenlabs:dubbing" row (usdPerSecond) overrides it for the quote and the charge alike.
 */
export const ELEVENLABS_DUB_USD_PER_MIN = 2.2;
/** The model name the dubbing cost is logged and priced under ("elevenlabs:dubbing"). */
export const ELEVENLABS_DUB_MODEL = 'dubbing';

export interface StudioTranslateLanguage {
  /** Our short code (project language). */
  code: string;
  /** English name shown in the picker. */
  name: string;
  /** HeyGen's name, when HeyGen can do it. */
  heygen?: string;
  /** ElevenLabs dubbing code, when it can. */
  elevenlabs?: string;
}

/** The base list; HeyGen's live list adds what the plan has (dialects in brackets). */
export const TRANSLATE_LANGUAGES: StudioTranslateLanguage[] = [
  { code: 'en', name: 'English', heygen: 'English', elevenlabs: 'en' },
  { code: 'hi', name: 'Hindi', heygen: 'Hindi', elevenlabs: 'hi' },
  { code: 'es', name: 'Spanish', heygen: 'Spanish', elevenlabs: 'es' },
  { code: 'fr', name: 'French', heygen: 'French', elevenlabs: 'fr' },
  { code: 'de', name: 'German', heygen: 'German', elevenlabs: 'de' },
  { code: 'ar', name: 'Arabic', heygen: 'Arabic', elevenlabs: 'ar' },
  { code: 'pt', name: 'Portuguese', heygen: 'Portuguese', elevenlabs: 'pt' },
  { code: 'it', name: 'Italian', heygen: 'Italian', elevenlabs: 'it' },
  { code: 'ru', name: 'Russian', heygen: 'Russian', elevenlabs: 'ru' },
  { code: 'ja', name: 'Japanese', heygen: 'Japanese', elevenlabs: 'ja' },
  { code: 'zh', name: 'Chinese', heygen: 'Chinese', elevenlabs: 'zh' },
  { code: 'ko', name: 'Korean', heygen: 'Korean', elevenlabs: 'ko' },
  { code: 'id', name: 'Indonesian', heygen: 'Indonesian', elevenlabs: 'id' },
  { code: 'tr', name: 'Turkish', heygen: 'Turkish', elevenlabs: 'tr' },
  { code: 'nl', name: 'Dutch', heygen: 'Dutch', elevenlabs: 'nl' },
  { code: 'bn', name: 'Bengali', heygen: 'Bengali' },
  { code: 'ta', name: 'Tamil', heygen: 'Tamil', elevenlabs: 'ta' },
  { code: 'te', name: 'Telugu', heygen: 'Telugu' },
  { code: 'mr', name: 'Marathi', heygen: 'Marathi' },
  { code: 'gu', name: 'Gujarati', heygen: 'Gujarati' },
  { code: 'kn', name: 'Kannada', heygen: 'Kannada' },
  { code: 'ml', name: 'Malayalam', heygen: 'Malayalam' },
  { code: 'pa', name: 'Punjabi', heygen: 'Punjabi' },
  { code: 'ur', name: 'Urdu', heygen: 'Urdu' },
];

const CODE = /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i;
const NAME = /^[\p{L} ()\-,.]{2,60}$/u;

/** The base language of a name like "Hindi (India)", or null. */
export function baseLanguageOf(name: string): StudioTranslateLanguage | null {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return null;
  const head = s.split(/[\s(]/)[0];
  return (
    TRANSLATE_LANGUAGES.find(
      (l) =>
        l.code === s ||
        l.name.toLowerCase() === s ||
        l.name.toLowerCase() === head,
    ) ?? null
  );
}

/**
 * The picker list: the base list, plus every HeyGen name the plan offers (dialects keep the base
 * code). `heygenNames` null = HeyGen not connected (only voice-only dubbing remains).
 */
export function mergeLanguages(
  heygenNames: string[] | null,
): Array<StudioTranslateLanguage & { id: string }> {
  const out: Array<StudioTranslateLanguage & { id: string }> = [];
  const seen = new Set<string>();
  // [] = HeyGen is connected but did not say: the base names are offered.
  const offered =
    heygenNames && heygenNames.length
      ? new Set(heygenNames.map((n) => n.trim().toLowerCase()))
      : null;
  for (const l of TRANSLATE_LANGUAGES) {
    const heygen =
      heygenNames !== null &&
      l.heygen &&
      (!offered || offered.has(l.heygen.toLowerCase()))
        ? l.heygen
        : undefined;
    if (!heygen && !l.elevenlabs) continue;
    out.push({ ...l, heygen, id: l.code });
    seen.add(l.name.toLowerCase());
  }
  for (const raw of heygenNames ?? []) {
    const name = String(raw || '').trim();
    if (!name || !NAME.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const base = baseLanguageOf(name);
    out.push({ id: name, code: base?.code ?? 'en', name, heygen: name });
  }
  return out;
}

/** What the person asked for, matched to the list (a code like "en" or a HeyGen name). */
export function resolveTarget(
  wanted: string,
  list: Array<StudioTranslateLanguage & { id: string }>,
): (StudioTranslateLanguage & { id: string }) | null {
  const w = String(wanted || '').trim();
  if (!w || w.length > 60) return null;
  const lower = w.toLowerCase();
  return (
    list.find((l) => l.id.toLowerCase() === lower) ??
    list.find((l) => l.code === lower && CODE.test(lower)) ??
    list.find((l) => l.name.toLowerCase() === lower) ??
    null
  );
}

/** "Hindi" → "<title> (Hindi)", within the 200-character title column. */
export function translatedTitle(title: string, languageName: string): string {
  const suffix = ` (${languageName})`;
  const base = String(title || 'My video')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
  return `${base.slice(0, 200 - suffix.length)}${suffix}`;
}

export interface TranslateQuoteInput {
  seconds: number;
  targets: number;
  provider: StudioTranslationProviderId;
  dryRun: boolean;
  /** ElevenLabs runs on a key the org saved itself: it pays ElevenLabs, 0 Leadhood credits. */
  ownKey?: boolean;
  /**
   * Price of one language (seconds of source video) given the table price: the System Console
   * "elevenlabs:dubbing" override when there is one (AiCoreService.mediaQuoteUsd). Absent or
   * failing: the table price.
   */
  priceUsd?: (seconds: number, tableUsd: number) => Promise<number>;
}

export interface TranslateQuote {
  provider: StudioTranslationProviderId;
  /** own_plan = HeyGen plan credits (0 Leadhood credits); paid = Leadhood credits / USD. */
  costKind: 'own_plan' | 'paid' | 'free';
  minutes: number;
  /** Leadhood cost (USD) for every language together. */
  totalUsd: number;
  perLanguageUsd: number;
  /** HeyGen minutes this uses from the plan (own_plan only). */
  planMinutes: number;
  dryRun: boolean;
  /** Paid with the org's own ElevenLabs key: totalUsd is billed by ElevenLabs, 0 Leadhood credits. */
  ownKey?: boolean;
  note: string;
}

/**
 * The cost of a translation, shown before anything starts. The charge after the dub is the
 * quote's totalUsd (saved as estimatedUsd), so both read the same System Console price.
 */
export async function translateQuote(
  input: TranslateQuoteInput,
): Promise<TranslateQuote> {
  const minutes =
    Math.ceil((Math.max(0, Number(input.seconds) || 0) / 60) * 10) / 10;
  const n = Math.max(1, Math.floor(input.targets || 1));
  if (input.dryRun || input.provider === 'mock') {
    return {
      provider: input.provider,
      costKind: 'free',
      minutes,
      totalUsd: 0,
      perLanguageUsd: 0,
      planMinutes: 0,
      dryRun: true,
      note: 'Test mode: nothing is sent and nothing is spent.',
    };
  }
  if (input.provider === 'heygen') {
    return {
      provider: 'heygen',
      costKind: 'own_plan',
      minutes,
      totalUsd: 0,
      perLanguageUsd: 0,
      planMinutes: Math.ceil(minutes * n * 10) / 10,
      dryRun: false,
      note: 'Paid from your HeyGen plan. 0 Leadhood credits.',
    };
  }
  const billedMinutes = Math.max(0.1, minutes);
  const tableUsd =
    Math.round(billedMinutes * ELEVENLABS_DUB_USD_PER_MIN * 10_000) / 10_000;
  let per = tableUsd;
  if (input.priceUsd) {
    try {
      const usd = await input.priceUsd(Math.round(billedMinutes * 60), tableUsd);
      if (Number.isFinite(usd) && usd > 0) per = Math.round(usd * 10_000) / 10_000;
    } catch {
      per = tableUsd; // the System Console read failed: the table price
    }
  }
  const own = input.ownKey === true;
  return {
    provider: input.provider,
    costKind: 'paid',
    minutes,
    totalUsd: Math.round(per * n * 10_000) / 10_000,
    perLanguageUsd: per,
    planMinutes: 0,
    dryRun: false,
    ...(own ? { ownKey: true } : {}),
    note: own
      ? 'Paid from your own ElevenLabs key. 0 Leadhood credits.'
      : 'About this much in Leadhood credits.',
  };
}

/** The provider for a request: lip sync needs HeyGen; voice only takes HeyGen, else ElevenLabs. */
export function pickTranslationProvider(input: {
  lipSync: boolean;
  asked?: StudioTranslationProviderId | null;
  heygen: boolean;
  elevenlabs: boolean;
}): { provider: StudioTranslationProviderId | null; why: string | null } {
  const { lipSync, asked, heygen, elevenlabs } = input;
  if (asked === 'mock') return { provider: 'mock', why: null };
  if (lipSync) {
    if (asked && asked !== 'heygen') {
      return {
        provider: null,
        why: 'Lip sync is made by HeyGen only. Pick HeyGen or turn lip sync off.',
      };
    }
    return heygen
      ? { provider: 'heygen', why: null }
      : {
          provider: null,
          why: 'Lip sync needs HeyGen. Connect it in Settings → Connected Apps, or turn lip sync off.',
        };
  }
  if (asked === 'heygen' || (!asked && heygen)) {
    return heygen
      ? { provider: 'heygen', why: null }
      : {
          provider: null,
          why: 'HeyGen is not connected (Settings → Connected Apps).',
        };
  }
  if (elevenlabs) return { provider: 'elevenlabs', why: null };
  return {
    provider: null,
    why: 'No translation service is set up. Connect HeyGen in Settings → Connected Apps, or add an ElevenLabs key in Settings → AI.',
  };
}

// ---------------------------------------------------------------- job state machine

export type TranslationStepAction =
  | { kind: 'submit' }
  | { kind: 'poll' }
  | { kind: 'import' }
  | { kind: 'stop'; reason: string }
  | { kind: 'fail'; error: string };

/**
 * What one run of the job does for a row in this status. A row found in `submitting` means an
 * earlier run died while sending: it is never sent again (that could bill a second video).
 */
export function nextTranslationAction(
  row: {
    status: string;
    providerJobId?: string | null;
    submittedAt?: Date | string | null;
  },
  now: Date = new Date(),
): TranslationStepAction {
  switch (row.status) {
    case 'queued':
      return { kind: 'submit' };
    case 'submitting':
      return row.providerJobId
        ? { kind: 'poll' }
        : {
            kind: 'fail',
            error:
              'The translation may have been sent but no answer came back. Check your HeyGen or ElevenLabs account before trying again.',
          };
    case 'translating': {
      if (!row.providerJobId) {
        return { kind: 'fail', error: 'The translation job id was lost.' };
      }
      const sent = row.submittedAt ? new Date(row.submittedAt).getTime() : 0;
      if (sent && now.getTime() - sent > TRANSLATE_GIVE_UP_MS) {
        return {
          kind: 'fail',
          error:
            'The translation took too long. Check it in your HeyGen or ElevenLabs account.',
        };
      }
      return { kind: 'poll' };
    }
    case 'importing':
      return { kind: 'import' };
    case 'done':
    case 'failed':
      return { kind: 'stop', reason: row.status };
    default:
      return { kind: 'fail', error: `Unknown translation state "${row.status}".` };
  }
}

/** Delay before the next poll: 30 s, doubling to 2 minutes. */
export function pollDelayMs(polls: number): number {
  const n = Math.max(0, Math.floor(polls || 0));
  return Math.min(TRANSLATE_POLL_MAX_MS, TRANSLATE_POLL_FIRST_MS * 2 ** Math.min(n, 4));
}

/** Rough progress for the screen (0..100). */
export function translationProgress(status: string, polls: number): number {
  switch (status) {
    case 'queued':
      return 2;
    case 'submitting':
      return 5;
    case 'translating':
      return Math.min(85, 10 + Math.round(75 * (1 - 0.85 ** (polls + 1))));
    case 'importing':
      return 90;
    case 'done':
      return 100;
    default:
      return 0;
  }
}

/** The one-line status a person reads. */
export function translationStatusText(status: string, lipSync = true): string {
  switch (status) {
    case 'queued':
      return 'Waiting to start';
    case 'submitting':
      return 'Sending your video';
    case 'translating':
      return lipSync
        ? 'Translating the voice and matching the lips'
        : 'Translating the voice';
    case 'importing':
      return 'Bringing the new video into the studio';
    case 'done':
      return 'Ready';
    case 'failed':
      return 'Failed';
    default:
      return status;
  }
}
