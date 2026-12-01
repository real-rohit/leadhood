import { isTimeoutLikeError } from './ai-timeout-cost.util.js';
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';

/**
 * Gemini model fallback (2026-11-18): Google retired gemini-2.5-pro for new keys and every Studio
 * take failed at "Listen to the takes" with a 404 ("no longer available to new users, use
 * models/gemini-3.1-pro-preview"). Now a call whose model is gone (404 / NOT_FOUND / "no longer
 * available" / "not supported for generateContent") is tried again on the next model of the same
 * kind, the dead model is skipped for a day, and the model list of the key (models.list, cached
 * 6 h) drops models the key cannot use before they are called.
 *
 * Embeddings never fall back: another embedding model makes vectors that do not match the saved ones.
 */

export type GeminiModelKind = 'pro' | 'flash' | 'lite' | 'image' | 'tts';

/** Same-kind replacements, best first. A retired id here only costs one fast 404, then a day's skip. */
export const GEMINI_FALLBACK_CHAINS: Record<GeminiModelKind, string[]> = {
  pro: ['gemini-3.1-pro-preview', 'gemini-3-pro-preview', 'gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash'],
  flash: ['gemini-3.5-flash', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-3.1-flash-lite'],
  lite: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3.5-flash'],
  image: ['gemini-2.5-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview'],
  tts: ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'],
};

/** Which kind of model an id is (decides its replacements); null = no fallback (Veo, Imagen, embeddings). */
export function geminiModelKind(model: string): GeminiModelKind | null {
  const m = String(model || '').toLowerCase();
  if (!m.startsWith('gemini-') || m.includes('embedding')) return null;
  if (m.includes('tts')) return 'tts';
  if (m.includes('image')) return 'image';
  if (m.includes('lite')) return 'lite';
  if (m.includes('pro')) return 'pro';
  return 'flash';
}

/** The answer says the model itself is gone / unknown (not a missing file, a bad key or a busy server). */
export function isGeminiModelGoneError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? '');
  if (!msg) return false;
  if (/no longer available|has been (?:deprecated|retired|shut ?down|discontinued)|is not found for API version|is not supported for (?:generateContent|predict)|models\/[\w.-]+ is not found|model[^.]{0,40}not found|unknown model|invalid model/i.test(msg))
    return true;
  // geminiFetchWithRetry: "<label> failed: 404 {...}"; GeminiProvider: "Gemini Error: {... "code": 404, NOT_FOUND}".
  // Only when the answer talks about a model: a 404 for an uploaded file must not kill models.
  return /\bfailed: 404\b|"code"\s*:\s*404|\bNOT_FOUND\b/.test(msg) && /\bmodels?\b/i.test(msg.replace(/^[^:]*\(gemini-[^)]*\)/i, ''));
}

/** Google often names the replacement: "use models/gemini-3.1-pro-preview instead". */
export function suggestedGeminiModel(err: unknown): string | null {
  const msg = String((err as any)?.message ?? err ?? '');
  const hit = msg.match(/\buse (?:the )?(?:model )?(?:models\/)?(gemini-[\w.-]*[\w])/i);
  return hit ? hit[1] : null;
}

const DEAD_FOR_MS = 24 * 60 * 60 * 1000;
const LIST_FOR_MS = 6 * 60 * 60 * 1000;
const LIST_FAILED_RETRY_MS = 10 * 60 * 1000;

interface ListedModels {
  ids: Set<string>;
  raw: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>;
}

/** Process-wide memory of dead models and each key's model list. */
class GeminiModelRegistry {
  private readonly dead = new Map<string, number>();
  private readonly lists = new Map<string, { at: number; list: ListedModels | null }>();
  private readonly pending = new Map<string, Promise<ListedModels | null>>();

  markDead(model: string, now = Date.now()): void {
    if (model) this.dead.set(model, now + DEAD_FOR_MS);
  }

  isDead(model: string, now = Date.now()): boolean {
    const until = this.dead.get(model);
    if (!until) return false;
    if (until <= now) {
      this.dead.delete(model);
      return false;
    }
    return true;
  }

  deadModels(now = Date.now()): string[] {
    return [...this.dead.keys()].filter((m) => this.isDead(m, now));
  }

  /** The key's live models (cached 6 h; null when the list cannot be read: then nothing is filtered). */
  async listed(apiKey: string | null | undefined, fetchImpl: typeof fetch = fetch): Promise<ListedModels | null> {
    const key = String(apiKey || '').trim();
    if (!key) return null;
    const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
    const hit = this.lists.get(id);
    const now = Date.now();
    if (hit && now - hit.at < (hit.list ? LIST_FOR_MS : LIST_FAILED_RETRY_MS)) return hit.list;
    const inFlight = this.pending.get(id);
    if (inFlight) return inFlight;
    const job = (async () => {
      try {
        const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
          headers: { 'x-goog-api-key': key },
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) throw new Error(`models.list ${res.status}`);
        const data: any = await res.json();
        const raw = Array.isArray(data?.models) ? data.models : [];
        const list: ListedModels = {
          raw,
          ids: new Set(raw.map((m: any) => String(m?.name || '').replace(/^models\//, '')).filter(Boolean)),
        };
        this.lists.set(id, { at: Date.now(), list: list.ids.size ? list : null });
        return list.ids.size ? list : null;
      } catch {
        this.lists.set(id, { at: Date.now(), list: null });
        return null;
      } finally {
        this.pending.delete(id);
      }
    })();
    this.pending.set(id, job);
    return job;
  }

  /** Tests only. */
  reset(): void {
    this.dead.clear();
    this.lists.clear();
    this.pending.clear();
  }
}

export const geminiModelRegistry = new GeminiModelRegistry();

/** Newest version first: gemini-3.5-flash before gemini-3-flash-preview before gemini-2.5-flash. */
function versionOf(id: string): number {
  const m = id.match(/gemini-(\d+)(?:\.(\d+))?/i);
  return m ? Number(m[1]) * 100 + Number(m[2] || 0) : 0;
}

/** Listed ids of this kind that can answer generateContent, newest first (stable before preview). */
export function listedModelsOfKind(list: ListedModels | null, kind: GeminiModelKind): string[] {
  if (!list) return [];
  return list.raw
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter((id) => /^gemini-/i.test(id) && geminiModelKind(id) === kind)
    .filter((id) => !/embedding|robotics|computer-use|native-audio|live|exp|latest/i.test(id))
    .sort((a, b) => versionOf(b) - versionOf(a) || Number(a.includes('preview')) - Number(b.includes('preview')));
}

/**
 * Models to try, in order: the wanted one, then same-kind replacements (fixed list, then the key's
 * own list). Dead models and models the key's list does not have are dropped; when that leaves
 * nothing, the wanted model is still tried.
 */
export function geminiModelChain(
  wanted: string,
  opts: { kind?: GeminiModelKind; listed?: ListedModels | null; now?: number } = {},
): string[] {
  const first = String(wanted || '').trim();
  const kind = opts.kind ?? geminiModelKind(first);
  if (!kind) return first ? [first] : [];
  const all = [first, ...GEMINI_FALLBACK_CHAINS[kind], ...listedModelsOfKind(opts.listed ?? null, kind)].filter(Boolean);
  const unique = [...new Set(all)];
  const usable = unique.filter(
    (m) => !geminiModelRegistry.isDead(m, opts.now) && (!opts.listed || opts.listed.ids.has(m)),
  );
  return usable.length ? usable : first ? [first] : unique.slice(0, 1);
}

const logger = new Logger('GeminiModelFallback');

/**
 * Run one Gemini call on the first model of the chain that is still alive. A "model gone" error
 * marks that model dead and moves on (to Google's own suggestion first, when it gives one); any
 * other error is thrown as is. Returns the answer and the model that gave it.
 */
export async function runWithGeminiModelFallback<T>(
  chain: string[],
  attempt: (model: string) => Promise<T>,
  opts: { label?: string; onSwitch?: (from: string, to: string, err: unknown) => void } = {},
): Promise<{ value: T; model: string }> {
  const queue = [...new Set(chain.filter(Boolean))];
  const tried = new Set<string>();
  let lastErr: unknown = null;
  while (queue.length) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      const value = await attempt(model);
      if (tried.size > 1) logger.warn(`[${opts.label || 'gemini'}] answered by ${model} (fallback after ${[...tried].slice(0, -1).join(', ')})`);
      return { value, model };
    } catch (err) {
      if (!isGeminiModelGoneError(err)) throw err;
      lastErr = err;
      geminiModelRegistry.markDead(model);
      const suggested = suggestedGeminiModel(err);
      if (suggested && !tried.has(suggested) && !geminiModelRegistry.isDead(suggested)) queue.unshift(suggested);
      const next = queue.find((m) => !tried.has(m));
      logger.warn(`[${opts.label || 'gemini'}] model ${model} is gone (${String((err as any)?.message ?? err).slice(0, 160)}); ${next ? `trying ${next}` : 'no model left'}`);
      if (next) opts.onSwitch?.(model, next, err);
    }
  }
  throw lastErr ?? new Error('No Gemini model left to try');
}

/** Model a timed-out word-timings call is tried on once more. */
export const WORD_TIMINGS_FAST_MODEL = 'gemini-3.5-flash';

/**
 * The quicker model to try after a word-timings call timed out, or null (not a timeout, or the
 * call already ran on a Flash / Lite model).
 */
export function wordTimingsTimeoutFallback(model: string, err: unknown): string | null {
  if (!isTimeoutLikeError(err)) return null;
  return /-pro/i.test(String(model || '')) ? WORD_TIMINGS_FAST_MODEL : null;
}
