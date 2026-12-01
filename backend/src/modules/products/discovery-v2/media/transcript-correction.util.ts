/**
 * Voice-note transcript correction (package D4). Speech-to-text gets product names wrong more than
 * anything else ("statuary o" for Statuario, "carara" for Carrara). The transcript is checked
 * against the catalog's own names and the approved other names (catalog knowledge, D2) with the
 * same deterministic matcher D2 uses (exact / normalised spelling / sound-alike; no AI, no vectors),
 * and a matched span is rewritten to the catalog's spelling. Pure functions.
 */
import {
  findInPhrase,
  nameKeys,
  type MatchCandidate,
} from '../../catalog-knowledge/catalog-knowledge-match.util.js';
import type { TranscriptChange } from './contracts.js';

export type VocabEntry = {
  /** The spelling to write. */
  name: string;
  by: TranscriptChange['by'];
  /** Other spellings that mean the same entry (aliases). Matched like the name. */
  spellings?: string[];
};

const WORD_RE = /[\p{L}\p{N}]+/gu;
/** Shortest single word a sound-alike match may rewrite. */
export const MIN_SOUND_WORD = 6;

/** Name as the matcher should see it: words in brackets, sizes and lot numbers dropped. */
export function vocabName(name: string): string {
  return String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    // business-words: ok (measure units)
    .replace(/\b\d+(?:\.\d+)?\s*(?:mm|cm|ft|sqft|m)?\b/gi, ' ')
    .replace(/\b(?:lot|no|block)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Vocabulary → matcher candidates (de-duplicated by key; product names win over aliases). */
export function buildVocabulary(
  entries: VocabEntry[],
): MatchCandidate<VocabEntry>[] {
  const seen = new Map<string, MatchCandidate<VocabEntry>>();
  const order: Record<TranscriptChange['by'], number> = {
    product: 0,
    not_stocked: 1,
    alias: 2,
  };
  for (const e of entries) {
    const canonical = vocabName(e.name);
    if (canonical.length < 3) continue;
    const entry = { ...e, name: canonical };
    for (const s of [canonical, ...(e.spellings ?? []).map(vocabName)]) {
      const keys = nameKeys(s);
      if (!keys.key || keys.key.length < 3) continue;
      const prev = seen.get(keys.key);
      if (prev && order[prev.ref.by] <= order[entry.by]) continue;
      seen.set(keys.key, { ...keys, ref: entry });
    }
  }
  return [...seen.values()];
}

/**
 * Rewrites product names in a transcript to the catalog's spelling. A span matched by more than
 * one different name is left alone (ambiguous). Exact matches are left as they are (nothing to fix)
 * unless they are an alias, which is rewritten to what it means only when `rewriteAliases`.
 */
export function correctTranscript(
  transcript: string,
  vocabulary: MatchCandidate<VocabEntry>[],
  opts: { rewriteAliases?: boolean } = {},
): { text: string; changes: TranscriptChange[] } {
  const src = String(transcript || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
  if (!src.trim() || !vocabulary.length)
    return { text: transcript || '', changes: [] };
  const tokens = [...src.matchAll(WORD_RE)].map((m) => ({
    word: m[0],
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));
  if (!tokens.length) return { text: transcript, changes: [] };
  const hits = findInPhrase(tokens.map((t) => t.word).join(' '), vocabulary);
  // Group by span; drop spans with more than one different target name.
  const bySpan = new Map<string, typeof hits>();
  for (const h of hits) {
    const k = `${h.start}:${h.end}`;
    bySpan.set(k, [...(bySpan.get(k) ?? []), h]);
  }
  const edits: Array<{
    from: number;
    to: number;
    text: string;
    change: TranscriptChange;
  }> = [];
  for (const group of bySpan.values()) {
    const names = new Set(group.map((g) => g.ref.name.toLowerCase()));
    if (names.size !== 1) continue;
    const h = group[0];
    const said = tokens
      .slice(h.start, h.end)
      .map((t) => t.word)
      .join(' ');
    const differs = nameKeys(said).key !== nameKeys(h.ref.name).key;
    if (h.level === 'exact' && (!differs || !opts.rewriteAliases)) continue;
    if (!differs) continue;
    // A short single word that only SOUNDS like a name is usually an ordinary word ("kitne" is
    // "how many", not "Katni"): never rewritten.
    if (
      h.level === 'sound' &&
      h.end - h.start === 1 &&
      said.length < MIN_SOUND_WORD
    )
      continue;
    // A not-stocked name is not rewritten for spelling alone (plural, case): nothing to gain.
    if (
      h.ref.by === 'not_stocked' &&
      nameKeys(said).looseKey === nameKeys(h.ref.name).looseKey
    )
      continue;
    edits.push({
      from: tokens[h.start].start,
      to: tokens[h.end - 1].end,
      text: h.ref.name,
      change: { from: said, to: h.ref.name, level: h.level, by: h.ref.by },
    });
  }
  if (!edits.length) return { text: transcript, changes: [] };
  edits.sort((a, b) => a.from - b.from);
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += src.slice(at, e.from) + e.text;
    at = e.to;
  }
  out += src.slice(at);
  return { text: out, changes: edits.map((e) => e.change) };
}
