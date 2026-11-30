export type ImportAssignmentMode = 'unassigned' | 'single' | 'auto';
export type ImportAssignStrategy = 'round_robin' | 'least_open';

const MODES = new Set<ImportAssignmentMode>([
  'unassigned',
  'single',
  'auto',
]);
const STRATEGIES = new Set<ImportAssignStrategy>([
  'round_robin',
  'least_open',
]);

export function parseImportAssignmentMode(
  raw: string | null | undefined,
): ImportAssignmentMode | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase() as ImportAssignmentMode;
  return MODES.has(key) ? key : null;
}

export function parseImportAssignStrategy(
  raw: string | null | undefined,
): ImportAssignStrategy {
  if (!raw) return 'round_robin';
  const key = raw.trim().toLowerCase() as ImportAssignStrategy;
  return STRATEGIES.has(key) ? key : 'round_robin';
}

export function resolveImportAssignmentPlan(input: {
  assignmentMode?: string | null;
  assignedUserId?: string | null;
  assigneeUserIds?: string[] | null;
  isAgent: boolean;
  agentUserId?: string | null;
}): { mode: ImportAssignmentMode; assigneeIds: string[] } {
  if (input.isAgent) {
    return {
      mode: 'single',
      assigneeIds: input.agentUserId ? [input.agentUserId] : [],
    };
  }

  const explicit = parseImportAssignmentMode(input.assignmentMode);
  const singleId = (input.assignedUserId || '').trim() || null;
  const pool = [
    ...new Set(
      (input.assigneeUserIds || [])
        .map((id) => (id || '').trim())
        .filter(Boolean),
    ),
  ].sort();

  if (explicit === 'auto') {
    return { mode: 'auto', assigneeIds: pool };
  }
  if (explicit === 'single') {
    return { mode: 'single', assigneeIds: singleId ? [singleId] : [] };
  }
  if (explicit === 'unassigned') {
    return { mode: 'unassigned', assigneeIds: [] };
  }

  if (singleId) return { mode: 'single', assigneeIds: [singleId] };
  if (pool.length >= 2) return { mode: 'auto', assigneeIds: pool };
  if (pool.length === 1) return { mode: 'single', assigneeIds: pool };
  return { mode: 'unassigned', assigneeIds: [] };
}

export function pickRoundRobinAssignee(
  assigneeIds: string[],
  createdOffset: number,
): string | null {
  if (assigneeIds.length === 0) return null;
  const sorted = [...assigneeIds].sort();
  return sorted[createdOffset % sorted.length];
}

/** Mutates `openCounts` so the next pick stays balanced. */
export function pickLeastOpenAssignee(
  assigneeIds: string[],
  openCounts: Record<string, number>,
): string | null {
  if (assigneeIds.length === 0) return null;
  const sorted = [...assigneeIds].sort();
  let best = sorted[0];
  let bestCount = openCounts[best] ?? 0;
  for (const id of sorted.slice(1)) {
    const n = openCounts[id] ?? 0;
    if (n < bestCount) {
      best = id;
      bestCount = n;
    }
  }
  openCounts[best] = bestCount + 1;
  return best;
}

export function pickImportAssignee(opts: {
  mode: ImportAssignmentMode;
  assigneeIds: string[];
  strategy: ImportAssignStrategy;
  createdOffset: number;
  openCounts: Record<string, number>;
}): string | null {
  if (opts.mode === 'unassigned') return null;
  if (opts.mode === 'single') return opts.assigneeIds[0] || null;
  if (opts.strategy === 'least_open') {
    return pickLeastOpenAssignee(opts.assigneeIds, opts.openCounts);
  }
  return pickRoundRobinAssignee(opts.assigneeIds, opts.createdOffset);
}
