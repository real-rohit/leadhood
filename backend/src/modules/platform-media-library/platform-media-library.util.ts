import { createHash } from 'node:crypto';

/** platform_settings key of the library switches (Super Admin → Media library). */
export const MEDIA_LIBRARY_SETTING_KEY = 'mediaLibrary';

/** The fixed embedding model of the library: vectors from other models would not compare. */
export const MEDIA_LIBRARY_EMBED_MODEL = 'gemini-embedding-2';

/** Platform storage prefix of library files (never under an org's prefix). */
export const MEDIA_LIBRARY_PREFIX = 'platform-library';

export const MEDIA_LIBRARY_MIN_THRESHOLD = 0.85;
export const MEDIA_LIBRARY_MAX_THRESHOLD = 0.99;
export const MEDIA_LIBRARY_DEFAULT_THRESHOLD = 0.9;
/** A stored clip may be this many seconds longer than the slot asks for (the render trims it). */
export const MEDIA_LIBRARY_EXTRA_SECONDS = 3;

export interface MediaLibrarySettings {
  /** Save new AI clips into the library. */
  saveEnabled: boolean;
  /** Reuse library clips in Studio instead of making new ones. */
  reuseEnabled: boolean;
  /** Cosine similarity a clip needs to be reused (exact prompt matches always qualify). */
  threshold: number;
}

export function cleanMediaLibrarySettings(raw: unknown): MediaLibrarySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = Number(r.threshold);
  return {
    saveEnabled: r.saveEnabled !== false,
    reuseEnabled: r.reuseEnabled !== false,
    threshold: Number.isFinite(t)
      ? Math.min(MEDIA_LIBRARY_MAX_THRESHOLD, Math.max(MEDIA_LIBRARY_MIN_THRESHOLD, t))
      : MEDIA_LIBRARY_DEFAULT_THRESHOLD,
  };
}

/** Lower case, letters / digits / spaces only, single spaces, at most 1000 characters. */
export function normalizeLibraryPrompt(text: unknown): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
}

/** sha256 of the normalized prompt and the aspect: equal keys = the same clip request. */
export function libraryPromptKey(text: unknown, aspect: string): string {
  return createHash('sha256')
    .update(`${normalizeLibraryPrompt(text)}|${String(aspect || '').trim()}`)
    .digest('hex');
}

export interface LibraryClipFacts {
  kind: string;
  dryRun?: boolean | null;
  /** A reference image / product photo / first frame went into the clip. */
  hasReference?: boolean;
  /** Made on a key the org saved itself (it paid the vendor). */
  ownKey?: boolean;
  provider?: string | null;
  /** Veo special modes (frames, ingredients, extend) use the customer's own pictures or clips. */
  veoMode?: string | null;
  /** The clip's subject text. */
  prompt?: string | null;
}

/** Providers whose clips are not plain text-to-video AI clips (people, own plan, person's own work). */
const NOT_LIBRARY_PROVIDERS = new Set(['heygen', 'flow', 'own_plan', 'studio', 'showcase']);

/**
 * May this clip go into the shared library (or be served from it)? Only text-to-video AI clips paid
 * by Leadhood: never one made from a customer's picture, an avatar / presenter, an own key, a dry run.
 */
export function libraryEligibility(f: LibraryClipFacts): { ok: true } | { ok: false; reason: string } {
  if (f.kind !== 'ai_video') return { ok: false, reason: 'not an AI clip' };
  if (f.dryRun) return { ok: false, reason: 'dry run' };
  if (f.hasReference) return { ok: false, reason: 'made from a customer picture' };
  if (f.ownKey) return { ok: false, reason: 'own key' };
  const provider = String(f.provider || '').toLowerCase();
  if (!provider || NOT_LIBRARY_PROVIDERS.has(provider)) return { ok: false, reason: 'provider not shared' };
  if (f.veoMode && f.veoMode !== 'text') return { ok: false, reason: 'made from customer media' };
  if (normalizeLibraryPrompt(f.prompt).length < 12) return { ok: false, reason: 'no clear subject' };
  return { ok: true };
}

/** A stored clip fits a slot when it is at least as long, and not much longer. */
export function librarySecondsFit(itemSeconds: number, neededSeconds: number): boolean {
  const have = Number(itemSeconds);
  const need = Number(neededSeconds);
  if (!Number.isFinite(have) || !Number.isFinite(need) || have <= 0 || need <= 0) return false;
  return have >= need - 0.25 && have <= need + MEDIA_LIBRARY_EXTRA_SECONDS;
}

export interface LibraryCandidate {
  id: string;
  seconds: number;
  /** Cosine similarity (1 - cosine distance); null when no vector. */
  similarity: number | null;
  keyMatch: boolean;
}

/**
 * The clip to reuse: exact prompt matches first, then the most similar at or above the threshold;
 * the length must fit. Null when nothing qualifies.
 */
export function pickLibraryMatch<T extends LibraryCandidate>(
  candidates: T[],
  neededSeconds: number,
  threshold: number,
): (T & { similarity: number }) | null {
  const fit = candidates.filter((c) => librarySecondsFit(c.seconds, neededSeconds));
  const exact = fit.find((c) => c.keyMatch);
  if (exact) return { ...exact, similarity: 1 };
  let best: (T & { similarity: number }) | null = null;
  for (const c of fit) {
    const s = c.similarity;
    if (s === null || !Number.isFinite(s) || s < threshold) continue;
    if (!best || s > best.similarity) best = { ...c, similarity: s };
  }
  return best;
}

/** Credits for a reuse: the clip's first price, never less than making it again would cost now. */
export function libraryReuseCredits(originalCredits: number, quoteCredits: number): number {
  const a = Number.isFinite(originalCredits) && originalCredits > 0 ? originalCredits : 0;
  const b = Number.isFinite(quoteCredits) && quoteCredits > 0 ? quoteCredits : 0;
  const v = Math.max(a, b);
  return v > 0 ? Math.ceil(v * 10000) / 10000 : 0;
}

/** pgvector literal for a vector. */
export function vectorLiteral(v: number[]): string {
  return `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(',')}]`;
}
