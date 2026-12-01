import type { MemoryProvenance, MemoryScope, MemoryType } from '../contracts.js';

/**
 * How rows of the old stores map onto memory v2 (WS4). Shared by the live mirror in the adapters
 * and the one-time backfill, so both write the same scope, type and provenance. Pure.
 */

export const LEGACY_TABLES = {
  assistant: 'assistant_memory_items',
  employee: 'ai_employee_memory',
} as const;

/** AI Agent memory kind → memory type. */
export const ASSISTANT_KIND_TYPE: Record<string, MemoryType> = {
  rule: 'procedural',
  habit: 'procedural',
  preference: 'semantic',
  customer: 'semantic',
  promise: 'episodic',
  other: 'semantic',
};

export const ASSISTANT_KIND_IMPORTANCE: Record<string, number> = {
  rule: 0.9,
  promise: 0.85,
  preference: 0.7,
  habit: 0.6,
  customer: 0.6,
  other: 0.5,
};

/** AI Agent memory source → provenance: owner/manager added → owner, member said → staff, else self. */
export function assistantProvenance(source: string | null | undefined): MemoryProvenance {
  if (source === 'owner_added' || source === 'manager_added') return 'owner';
  if (source === 'member_said') return 'staff';
  return 'self';
}

export type EmployeeMemoryLike = {
  employeeId: string;
  layer: string;
  subjectId?: string | null;
  provenance: string;
  trusted: boolean;
};

/**
 * AI Employees v2 memory row → scope + provenance + type. The lead layer goes to the lead's scope
 * and is never trusted (customer / vendor text keeps its provenance, the rest counts as the AI's
 * own note). Other layers: a row the owner trusted is an owner fact; an untrusted one is the AI's
 * own (or the customer's / vendor's) and stays untrusted. Summary rows are a block, not a fact.
 */
export function employeeMemoryTarget(row: EmployeeMemoryLike): {
  scope: MemoryScope;
  provenance: MemoryProvenance;
  memType: MemoryType;
  importance: number;
  block: boolean;
} {
  const sideProv: MemoryProvenance | null =
    row.provenance === 'customer' ? 'customer' : row.provenance === 'vendor' ? 'vendor' : null;
  if (row.layer === 'lead' && row.subjectId) {
    return { scope: { kind: 'lead', id: row.subjectId }, provenance: sideProv ?? 'self', memType: 'semantic', importance: 0.6, block: false };
  }
  const scope: MemoryScope = { kind: 'employee', id: row.employeeId };
  const provenance: MemoryProvenance = row.trusted ? 'owner' : sideProv ?? 'self';
  const procedural = row.layer === 'job' || row.layer === 'role';
  return {
    scope,
    provenance,
    memType: procedural ? 'procedural' : 'semantic',
    importance: row.layer === 'job' ? 0.9 : 0.6,
    block: row.layer === 'summary',
  };
}
