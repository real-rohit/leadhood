/**
 * "Auto edit with a skill": upload a video, pick a skill, see the cost, approve, get the finished
 * reel (docs/video-studio/auto-edit-with-skill.md). Pure helpers: the cost lines, the chain state
 * kept in timelineMeta.autoEdit, the brand-mismatch check and the "what the AI did" summary.
 * No database, no providers. Money is USD here (the screens and the MCP edge show credits).
 */
import type { StudioCostEstimate } from '../studio-broll-plan.util.js';
import type { BgQuote } from '../background/studio-background.util.js';
import type { TimelineV1 } from '../studio.types.js';

/** Where an auto edit is (timelineMeta.autoEdit.stage). */
export const AUTO_EDIT_STAGES = [
  'upload', // made, waiting for the video
  'estimate', // words heard, cost shown, waiting for the person's yes
  'edit', // the AI edit runs
  'background', // the new background is being made
  'render', // the final video renders
  'needs_confirm', // the real cost came out higher than the yes: paused, nothing spent above it
  'done',
  'failed',
] as const;
export type AutoEditStage = (typeof AUTO_EDIT_STAGES)[number];

export interface AutoEditState {
  skillId: string;
  stage: AutoEditStage;
  /** The person's one-line note (it is the planner's brief too). */
  note?: string | null;
  /** "Make cheaper version": no AI clips or pictures, a free backdrop. */
  cheaper?: boolean;
  by?: string | null;
  startedAt?: string;
  /** What the person said yes to (USD) and how it splits. */
  confirmedUsd?: number;
  editUsd?: number;
  backgroundUsd?: number;
  /** The edit level / cheaper choice the project was last set up for ("full|full"). */
  appliedKey?: string;
  /** The last estimate shown (USD). */
  estimateUsd?: number;
  /** The background the chain asks for after the edit (a BgChoice). */
  background?: Record<string, unknown> | null;
  /** Things the result screen lists (cuts, a soft-blur fallback, missing brand details). */
  notes?: string[];
  error?: string | null;
  doneAt?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function autoEditStateOf(meta: unknown): AutoEditState | null {
  const a = isObject(meta) ? meta.autoEdit : null;
  if (!isObject(a) || typeof a.skillId !== 'string') return null;
  const stage = (AUTO_EDIT_STAGES as readonly string[]).includes(a.stage as string) ? (a.stage as AutoEditStage) : 'upload';
  return { ...(a as unknown as AutoEditState), stage };
}

export const round4 = (n: number) => Math.round(Math.max(0, n) * 10_000) / 10_000;

export type AutoEditCostItem =
  | 'background_pick'
  | 'background_cutout'
  | 'ai_background'
  | 'background_polish'
  | 'ai_images'
  | 'ai_video'
  | 'voice'
  | 'free_parts';

export interface AutoEditCostLine {
  item: AutoEditCostItem;
  usd: number;
  /** AI pictures / clips, or seconds of cut-out. */
  count?: number;
}

/**
 * One list of every part's price: the background (pick, cut-out, AI picture, fine-tune), the AI
 * edit (pictures, clips, voice) and the free parts (cut, captions, music, sound effects, end card)
 * at 0, so the person sees where the cost comes from.
 */
export function autoEditCostLines(edit: StudioCostEstimate, bg: BgQuote | null): {
  lines: AutoEditCostLine[];
  editUsd: number;
  backgroundUsd: number;
  totalUsd: number;
} {
  const lines: AutoEditCostLine[] = [];
  for (const l of bg?.lines ?? []) {
    const item: AutoEditCostItem =
      l.item === 'matting' ? 'background_cutout' : l.item === 'ai_background' ? 'ai_background' : l.item === 'polish' ? 'background_polish' : 'background_pick';
    lines.push({ item, usd: round4(l.usd), ...(l.seconds ? { count: Math.round(l.seconds) } : {}) });
  }
  lines.push({ item: 'ai_images', usd: round4(edit.imageUsd), count: edit.aiImages });
  lines.push({ item: 'ai_video', usd: round4(edit.aiVideoUsd), count: edit.aiVideoClips });
  if (edit.ttsUsd > 0) lines.push({ item: 'voice', usd: round4(edit.ttsUsd) });
  lines.push({ item: 'free_parts', usd: 0 });
  const editUsd = round4(edit.totalUsd);
  const backgroundUsd = round4(bg?.totalUsd ?? 0);
  return { lines, editUsd, backgroundUsd, totalUsd: round4(editUsd + backgroundUsd) };
}

/**
 * The background the chain can still pay for: the confirmed total minus what the AI edit was
 * allowed. The real quote is made after the edit (the cut is known then); above this, the chain
 * pauses and asks instead of spending.
 */
export function backgroundBudgetUsd(state: Pick<AutoEditState, 'confirmedUsd' | 'editUsd'>): number {
  return round4((state.confirmedUsd ?? 0) - (state.editUsd ?? 0));
}

// ------------------------------------------------------------------ brand check

/** "Stone eXpert" → "stoneexpert" (spaces, dots and case do not matter). */
export function brandKey(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9ऀ-ॿ]+/g, '');
}

function mentions(textKey: string, words: string[], name: string): number {
  const key = brandKey(name);
  if (key.length < 4) return 0;
  let n = 0;
  // A name of one word must be a whole word of the text; a longer name may run together ("stone expert").
  if (!/\s/.test(name.trim())) {
    for (const w of words) if (brandKey(w) === key) n += 1;
    return n;
  }
  let at = textKey.indexOf(key);
  while (at >= 0) {
    n += 1;
    at = textKey.indexOf(key, at + key.length);
  }
  return n;
}

/**
 * The other organization the video talks about, when it names one the person belongs to more
 * than the active one (e.g. "Leadhood" said in a Stone eXpert video). Null = no clear mismatch.
 */
export function brandMismatch(
  text: string,
  active: { id: string; name: string },
  others: Array<{ id: string; name: string }>,
): { id: string; name: string; mentions: number } | null {
  const words = String(text ?? '').split(/[\s,.!?;:()"'“”‘’/-]+/).filter(Boolean);
  const textKey = brandKey(text);
  if (!textKey) return null;
  const own = mentions(textKey, words, active.name);
  let best: { id: string; name: string; mentions: number } | null = null;
  for (const o of others) {
    if (o.id === active.id || brandKey(o.name) === brandKey(active.name)) continue;
    const n = mentions(textKey, words, o.name);
    if (n > own && n > (best?.mentions ?? 0)) best = { id: o.id, name: o.name, mentions: n };
  }
  return best;
}

// ------------------------------------------------------------------ result

export interface AutoEditSummaryItem {
  fromSec: number;
  toSec: number;
  kind: 'photo' | 'product_video' | 'ai_image' | 'ai_video' | 'stock' | 'logo' | 'lower_third' | 'cta' | 'text' | 'sticker' | 'shape';
  label?: string | null;
}

const sec = (ms: number) => Math.round(ms / 100) / 10;

/** "What the AI did", by second: every scene and card on the timeline (the result screen). */
export function autoEditSummary(timeline: unknown, max = 30): AutoEditSummaryItem[] {
  const t = timeline as TimelineV1 | null;
  if (!t || !Array.isArray(t.broll)) return [];
  const out: AutoEditSummaryItem[] = [];
  for (const b of t.broll) {
    out.push({
      fromSec: sec(b.atMs),
      toSec: sec(b.atMs + b.durMs),
      kind: b.kind === 'product_photo' ? 'photo' : (b.kind as AutoEditSummaryItem['kind']),
      label: typeof b.prompt === 'string' ? b.prompt.slice(0, 120) : null,
    });
  }
  for (const o of t.overlays ?? []) {
    const props = (o.props ?? {}) as Record<string, unknown>;
    const label = [props.text, props.title, props.label].find((v) => typeof v === 'string') as string | undefined;
    out.push({ fromSec: sec(o.atMs), toSec: sec(o.atMs + o.durMs), kind: o.kind as AutoEditSummaryItem['kind'], label: label?.slice(0, 120) ?? null });
  }
  return out.sort((a, b) => a.fromSec - b.fromSec || a.toSec - b.toSec).slice(0, max);
}

/** The skill's lines about backgrounds / themes / industries / palettes (Perfect Edit's theme map). */
export function skillThemeHint(instructions: string, max = 1800): string {
  const lines = String(instructions ?? '').split('\n');
  const out: string[] = [];
  let inTable = false;
  for (const line of lines) {
    const l = line.trim();
    const themed = /background|theme|industry|palette|backdrop|setting/i.test(l);
    if (themed || (inTable && l.startsWith('|'))) {
      out.push(l);
      inTable = l.startsWith('|') || (themed && /table|map/i.test(l));
    } else {
      inTable = false;
    }
  }
  return out.join('\n').slice(0, max);
}
