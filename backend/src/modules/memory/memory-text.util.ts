import { MEMORY_TEXT_MAX, type MemoryFact, type MemoryScope, type MemoryScopeKind } from './contracts.js';
import { FACT_CLASSES, FACT_TOPICS, MEMORY_SCOPE_KINDS, MEMORY_TYPES, MEMORY_PROVENANCES, factClassFor } from './contracts.js';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /\+?\d[\d\s().-]{6,}\d/g;

/** A JSON scalar as text; objects and arrays become '' (never "[object Object]"). */
export function scalarText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/** One line, trimmed, capped. */
export function normalizeFactText(text: string, max = MEMORY_TEXT_MAX): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * Member-scope facts never keep a phone number or e-mail (same rule as the AI Agent memory).
 * Runs of 8+ digits only, so years and quantities stay.
 */
export function scrubContactText(text: string): string {
  if (!text) return text;
  return text.replace(EMAIL_RE, '[email]').replace(PHONE_RE, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 8 ? '[number]' : m;
  });
}

/** Scopes whose text is scrubbed of contact details on write. */
export function scrubsContacts(kind: MemoryScopeKind): boolean {
  return kind === 'member' || kind === 'employee';
}

/** Lowercased, punctuation-free form for exact-duplicate checks. */
export function dedupeKey(text: string): string {
  return normalizeFactText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `slot.key_like.this`: lowercase letters, digits, dot and underscore. */
export function normalizeSlotKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const k = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return k && k.length <= 80 ? k : null;
}

export function isScope(raw: unknown): raw is MemoryScope {
  const r = raw as MemoryScope;
  return (
    !!r &&
    typeof r === 'object' &&
    (MEMORY_SCOPE_KINDS as readonly string[]).includes(r.kind) &&
    typeof r.id === 'string' &&
    /^[0-9a-f-]{36}$/i.test(r.id)
  );
}

export const isMemType = (v: unknown) => (MEMORY_TYPES as readonly string[]).includes(String(v));
export const isProvenance = (v: unknown) => (MEMORY_PROVENANCES as readonly string[]).includes(String(v));

export function clamp01(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

const iso = (v: Date | string | null | undefined): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** DB row → contract shape (never the embedding). */
export function toFact(row: Record<string, any>): MemoryFact {
  return {
    id: row.id,
    organizationId: row.organizationId,
    scope: { kind: row.scopeKind, id: row.scopeId },
    memType: row.memType,
    slotKey: row.slotKey ?? null,
    text: row.text,
    importance: Number(row.importance ?? 0.5),
    confidence: Number(row.confidence ?? 0.7),
    provenance: row.provenance,
    trusted: !!row.trusted,
    pinned: !!row.pinned,
    validFrom: iso(row.validFrom) || new Date(0).toISOString(),
    validTo: iso(row.validTo),
    supersededBy: row.supersededBy ?? null,
    sourceRefs: Array.isArray(row.sourceRefs) ? row.sourceRefs : [],
    usedCount: Number(row.usedCount ?? 0),
    lastUsedAt: iso(row.lastUsedAt),
    version: Number(row.version ?? 1),
    createdAt: iso(row.createdAt) || new Date(0).toISOString(),
    updatedAt: iso(row.updatedAt) || new Date(0).toISOString(),
    factClass: (FACT_CLASSES as readonly string[]).includes(String(row.factClass)) ? row.factClass : factClassFor(row.provenance ?? 'self'),
    reviewAt: iso(row.reviewAt),
    topic: (FACT_TOPICS as readonly string[]).includes(String(row.topic)) ? row.topic : null,
  };
}

export const vectorLiteral = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(',')}]`;
