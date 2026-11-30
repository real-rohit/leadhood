import type { AppKey } from '@/i18n/app';
import type { BriefCustomSection, BriefPatch, BriefSection, BriefSetup } from '@/services/assistant.service';

/** Prefix of an owner section's id in the sections list (backend BRIEF_CUSTOM_PREFIX). */
export const CUSTOM_PREFIX = 'custom:';

type T = (key: AppKey, vars?: Record<string, string | number>) => string;

/** What a row is called: an owner section by its title, a built-in one by its name. */
export function sectionName(t: T, s: Pick<BriefSection, 'id' | 'custom' | 'title'>): string {
  if (s.custom) return s.title || s.id.slice(CUSTOM_PREFIX.length);
  return t(`webBrief.section.${s.id}` as AppKey);
}

/** The list with the row at `from` moved to `to`. */
export function moveRow<V>(rows: readonly V[], from: number, to: number): V[] {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return [...rows];
  const next = [...rows];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

/** An id for a new owner section from its title, unique among `taken` (same rule as the backend). */
export function customId(title: string, taken: readonly string[]): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'section';
  let id = base;
  for (let n = 2; taken.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** The whole setup as a save / preview body: the lists are sent whole, in screen order. */
export function setupToPatch(setup: BriefSetup): BriefPatch {
  return {
    sections: setup.sections.map((s) => ({ id: s.id, on: s.on, ...(s.size ? { size: s.size } : {}) })),
    custom: setup.custom,
    time: setup.time,
    days: setup.days,
    length: setup.length,
    note: setup.note.trim() ? setup.note.trim() : null,
    memberCanEdit: setup.memberCanEdit,
    listReplace: ['sections', 'custom'],
  };
}

/** The setup with an owner section added or changed (its row keeps its place; a new one goes before the quick actions). */
export function withCustomSection(setup: BriefSetup, section: BriefCustomSection): BriefSetup {
  const rowId = `${CUSTOM_PREFIX}${section.id}`;
  const exists = setup.custom.some((c) => c.id === section.id);
  const custom = exists ? setup.custom.map((c) => (c.id === section.id ? section : c)) : [...setup.custom, section];
  const row: BriefSection = { id: rowId, on: true, custom: true, title: section.title, kind: section.kind, locked: false, leaderOnly: false, list: false };
  let sections: BriefSection[];
  if (exists) {
    sections = setup.sections.map((s) => (s.id === rowId ? { ...s, title: section.title, kind: section.kind } : s));
  } else {
    const last = setup.sections[setup.sections.length - 1];
    sections = last?.id === 'chips' ? [...setup.sections.slice(0, -1), row, last] : [...setup.sections, row];
  }
  return { ...setup, custom, sections };
}

/** The setup without one owner section. */
export function withoutCustomSection(setup: BriefSetup, id: string): BriefSetup {
  return {
    ...setup,
    custom: setup.custom.filter((c) => c.id !== id),
    sections: setup.sections.filter((s) => s.id !== `${CUSTOM_PREFIX}${id}`),
  };
}

/** Why an owner section cannot be added yet (null = fine). */
export function customSectionReady(section: Partial<BriefCustomSection>): boolean {
  if (!section.title?.trim() || !section.kind) return false;
  if (section.kind === 'leads') return !!section.presetId;
  if (section.kind === 'ask') return !!section.prompt?.trim();
  if (section.kind === 'text') return !!section.text?.trim();
  return true;
}
