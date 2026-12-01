/**
 * Undo for the studio agent: every turn that changed the project keeps the project as it was
 * before (a snapshot on the assistant message); undo writes the newest not-undone snapshot back.
 * Pure: no Nest, no I/O.
 */
import type { StudioAgentSnapshot } from './studio-agent.types.js';

/** The project fields an agent turn can change (and undo puts back). */
export const STUDIO_AGENT_SNAPSHOT_KEYS = [
  'title',
  'aspect',
  'language',
  'mode',
  'script',
  'settings',
  'voice',
  'avatar',
  'timeline',
  'source',
] as const;

export function takeStudioAgentSnapshot(row: Record<string, unknown>): StudioAgentSnapshot {
  const copy = (v: unknown) => (v === undefined ? null : JSON.parse(JSON.stringify(v ?? null)));
  return {
    title: String(row.title ?? ''),
    aspect: String(row.aspect ?? '9:16'),
    language: String(row.language ?? 'en'),
    mode: String(row.mode ?? 'on_camera'),
    script: copy(row.script),
    settings: copy(row.settings ?? {}),
    voice: copy(row.voice),
    avatar: copy(row.avatar),
    timeline: copy(row.timeline),
    source: copy(row.source ?? {}),
  };
}

/** Stable JSON (sorted keys) so two equal snapshots compare equal. */
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(',')}}`;
}

/** Which snapshot fields differ (empty = the turn changed nothing undo can restore). */
export function changedSnapshotKeys(before: StudioAgentSnapshot, after: StudioAgentSnapshot): (keyof StudioAgentSnapshot)[] {
  return STUDIO_AGENT_SNAPSHOT_KEYS.filter((k) => stable(before[k]) !== stable(after[k]));
}

/** The DB patch that puts a snapshot back (only the changed fields, so a later render stays). */
export function studioAgentRestorePatch(
  snapshot: StudioAgentSnapshot,
  current: StudioAgentSnapshot,
): Partial<StudioAgentSnapshot> {
  const out: Partial<StudioAgentSnapshot> = {};
  for (const k of changedSnapshotKeys(snapshot, current)) {
    (out as Record<string, unknown>)[k] = snapshot[k];
  }
  return out;
}

export interface StudioAgentUndoCandidate {
  id: string;
  role: string;
  snapshot: unknown;
  undone: boolean;
}

/** The newest assistant message that can be undone (messages newest first or any order + createdAt). */
export function lastUndoableMessage<T extends StudioAgentUndoCandidate>(newestFirst: T[]): T | null {
  for (const m of newestFirst) {
    if (m.role === 'assistant' && m.snapshot && !m.undone) return m;
  }
  return null;
}
