/**
 * F5 round 2: editing the brain's text directly (briefing, handbook, business facts, hard-limit summary,
 * team contacts). Pure rules, unit-tested: limits, the generator's own checks, warnings, the exact
 * before / after edit a `briefing_edit` candidate applies, and the test-scenario pick.
 * The workspace's own text is its data: the shared-code business-words guard does not apply to it.
 */
import { BadRequestException } from '@nestjs/common';
import { diffSetup, foreignPhones } from '../ai/brain-v3/setup/setup-generator.util.js';

export const BRIEFING_EDIT_LIMITS = {
  briefingMinChars: 200,
  briefingMaxChars: 14_000,
  /** The briefing sits in every prompt: warn above, refuse above max. */
  briefingWarnTokens: 2_500,
  briefingMaxTokens: 3_500,
  topicsMax: 30,
  topicTitleMax: 120,
  topicBodyMax: 4_000,
  factsMax: 100,
  factValueMax: 300,
  limitsMaxChars: 4_000,
  contactsMax: 20,
  summaryMin: 5,
};

/** Rough token count (≈ 4 characters a token in English prose). */
export const approxTokens = (t: string) => Math.ceil(String(t ?? '').length / 4);

export interface BrainText {
  briefing: string;
  handbook: Array<{ topic: string; title: string; body: string }>;
  businessFacts: Array<{ key: string; value: string }>;
  hardPolicySummary: string;
  teamContacts: Array<{ name: string; phone: string; role?: string }>;
}

const topicSlug = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** Cleans an edit and throws a fixed English sentence on anything the brain cannot take. */
export function normaliseBrainText(input: Partial<BrainText>, base: BrainText): BrainText {
  const L = BRIEFING_EDIT_LIMITS;
  const briefing = String(input.briefing ?? base.briefing ?? '').replace(/\r/g, '').trim();
  if (briefing.length < L.briefingMinChars)
    throw new BadRequestException('The briefing must be at least 200 characters');
  if (briefing.length > L.briefingMaxChars || approxTokens(briefing) > L.briefingMaxTokens)
    throw new BadRequestException('The briefing is too long for the AI (about 3,500 tokens at most). Move details into handbook topics.');
  const rawTopics = input.handbook ?? base.handbook ?? [];
  if (rawTopics.length > L.topicsMax) throw new BadRequestException('At most 30 handbook topics');
  const seen = new Set<string>();
  const handbook = rawTopics.map((t) => {
    const topic = topicSlug(t?.topic || t?.title);
    const title = String(t?.title ?? '').trim().slice(0, L.topicTitleMax) || topic;
    const body = String(t?.body ?? '').replace(/\r/g, '').trim();
    if (!topic || !body || seen.has(topic))
      throw new BadRequestException('Every handbook topic needs its own name and a text');
    if (body.length > L.topicBodyMax)
      throw new BadRequestException('A handbook topic can be at most 4,000 characters');
    seen.add(topic);
    return { topic, title, body };
  });
  const rawFacts = input.businessFacts ?? base.businessFacts ?? [];
  if (rawFacts.length > L.factsMax) throw new BadRequestException('At most 100 business facts');
  const fseen = new Set<string>();
  const businessFacts = rawFacts
    .map((f) => ({ key: String(f?.key ?? '').trim().slice(0, 80), value: String(f?.value ?? '').trim() }))
    .filter((f) => f.key || f.value)
    .map((f) => {
      if (!f.key || !f.value || fseen.has(f.key))
        throw new BadRequestException('Every business fact needs its own name and a value');
      if (f.value.length > L.factValueMax)
        throw new BadRequestException('A business fact can be at most 300 characters');
      fseen.add(f.key);
      return f;
    });
  const hardPolicySummary = String(input.hardPolicySummary ?? base.hardPolicySummary ?? '').trim();
  if (hardPolicySummary.length > L.limitsMaxChars)
    throw new BadRequestException('The hard-limit summary can be at most 4,000 characters');
  const rawContacts = input.teamContacts ?? base.teamContacts ?? [];
  if (rawContacts.length > L.contactsMax) throw new BadRequestException('At most 20 team contacts');
  const teamContacts = rawContacts
    .map((c) => ({
      name: String(c?.name ?? '').trim().slice(0, 80),
      phone: String(c?.phone ?? '').trim(),
      ...(c?.role ? { role: String(c.role).trim().slice(0, 60) } : {}),
    }))
    .filter((c) => c.phone)
    .map((c) => {
      if (String(c.phone).replace(/\D/g, '').length < 8)
        throw new BadRequestException('A team contact needs a full phone number');
      return c;
    });
  return { briefing, handbook, businessFacts, hardPolicySummary, teamContacts };
}

const lines = (t: string) =>
  String(t ?? '')
    .split('\n')
    .map((l) => l.replace(/^[-*•\s]+/, '').trim())
    .filter((l) => l.length > 3);

/** What the owner should know before saving (never blocks). */
export function brainTextWarnings(before: BrainText, after: BrainText, ownPhones: string[]): string[] {
  const out: string[] = [];
  const t = approxTokens(after.briefing);
  if (t > BRIEFING_EDIT_LIMITS.briefingWarnTokens)
    out.push(`The briefing is long (about ${t} tokens). Every reply reads it; consider moving details into handbook topics.`);
  const afterLimits = new Set(lines(after.hardPolicySummary));
  for (const l of lines(before.hardPolicySummary))
    if (!afterLimits.has(l)) out.push(`A hard limit was removed: "${l.slice(0, 160)}"`);
  const afterPhones = new Set(after.teamContacts.map((c) => c.phone.replace(/\D/g, '').slice(-10)));
  for (const c of before.teamContacts)
    if (!afterPhones.has(c.phone.replace(/\D/g, '').slice(-10)))
      out.push(`A team contact was removed: ${c.name || 'contact'} ${c.phone}`);
  const allowed = [...ownPhones, ...after.teamContacts.map((c) => c.phone)];
  const texts = [after.briefing, ...after.handbook.map((h) => h.body), ...after.businessFacts.map((f) => f.value)];
  const stray = [...new Set(texts.flatMap((x) => foreignPhones(x, allowed)))];
  if (stray.length)
    out.push(`These numbers are not the business's own or a team contact, so the AI's checks will hold any reply that gives them: ${stray.join(', ')}`);
  return out;
}

export function brainTextDiff(before: BrainText, after: BrainText) {
  const d = diffSetup(before, after);
  return {
    ...d,
    limitsChanged: before.hardPolicySummary.trim() !== after.hardPolicySummary.trim(),
    contactsChanged:
      JSON.stringify(before.teamContacts.map((c) => c.phone)) !== JSON.stringify(after.teamContacts.map((c) => c.phone)),
    briefingChanged: before.briefing.trim() !== after.briefing.trim(),
  };
}

export interface BriefingEdit {
  /** 'briefing' or a handbook topic. */
  target: 'briefing' | 'handbook';
  topic?: string | null;
  title?: string | null;
  /** Exact text to replace ('' = append to the end, or a new topic). */
  before: string;
  after: string;
}

/**
 * Applies a stored before / after edit exactly (the gap P12 found: an approved briefing change used to
 * become a playbook item). Throws when the text it was made for is no longer there.
 */
export function applyBriefingEdit(
  v: { briefing: string; handbook: Array<{ topic: string; title: string; body: string }> },
  e: BriefingEdit,
): { briefing: string; handbook: Array<{ topic: string; title: string; body: string }> } {
  const before = String(e.before ?? '');
  const after = String(e.after ?? '');
  const swap = (text: string) => {
    if (!before) return `${text.trimEnd()}\n\n${after}`.trim();
    const i = text.indexOf(before);
    if (i < 0)
      throw new BadRequestException('The text this suggestion changes is no longer in the briefing. Edit it by hand.');
    return text.slice(0, i) + after + text.slice(i + before.length);
  };
  if (e.target === 'briefing') return { briefing: swap(v.briefing), handbook: v.handbook };
  const slug = topicSlug(e.topic ?? '');
  if (!slug) throw new BadRequestException('Name the handbook topic to change');
  const idx = v.handbook.findIndex((t) => t.topic === slug);
  if (idx < 0) {
    if (before) throw new BadRequestException('The text this suggestion changes is no longer in the briefing. Edit it by hand.');
    return { briefing: v.briefing, handbook: [...v.handbook, { topic: slug, title: String(e.title || slug), body: after }] };
  }
  const handbook = v.handbook.map((t, j) => {
    if (j !== idx) return t;
    const body = swap(t.body);
    if (!body.trim()) throw new BadRequestException('Every handbook topic needs its own name and a text');
    return { ...t, title: e.title ? String(e.title) : t.title, body };
  });
  return { briefing: v.briefing, handbook };
}

/**
 * Golden scenarios that touch the changed text (words of the changed topic names / titles in the
 * customer's turn or the chat), then a round-robin fixed sample to fill up to `limit`.
 */
export function pickTestScenarios<T extends { id: string; pattern: string; customerTurn: string[]; history: Array<{ text: string }> }>(
  scenarios: T[],
  changed: Array<{ topic: string; title?: string }>,
  limit: number,
): { picked: T[]; touching: number } {
  const words = new Set(
    changed
      .flatMap((c) => `${c.topic} ${c.title ?? ''}`.toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/))
      .filter((w) => w.length >= 4),
  );
  const touches = (s: T) => {
    const text = `${s.customerTurn.join(' ')} ${s.history.slice(-6).map((h) => h.text).join(' ')}`.toLowerCase();
    for (const w of words) if (text.includes(w)) return true;
    return false;
  };
  const hit = words.size ? scenarios.filter(touches) : [];
  const picked = hit.slice(0, limit);
  const seen = new Set(picked.map((s) => s.id));
  const byPattern = new Map<string, T[]>();
  for (const s of scenarios) if (!seen.has(s.id)) byPattern.set(s.pattern, [...(byPattern.get(s.pattern) ?? []), s]);
  const lists = [...byPattern.values()];
  for (let i = 0; picked.length < limit; i++) {
    let added = false;
    for (const l of lists)
      if (i < l.length && picked.length < limit) {
        picked.push(l[i]);
        added = true;
      }
    if (!added) break;
  }
  return { picked, touching: Math.min(hit.length, limit) };
}
