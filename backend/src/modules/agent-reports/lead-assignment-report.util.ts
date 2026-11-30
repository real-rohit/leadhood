import { zonedDateKey } from '../../shared/utils/org-timezone.util.js';

export type AssignmentActivityRow = {
  leadId: string;
  createdAt: Date;
  assignedUserId: string | null;
  source?: string | null;
  assignmentMode?: string | null;
};

export type CreatedActivityRow = {
  leadId: string;
  createdAt: Date;
  source?: string | null;
};

export type AgentBucket = {
  userId: string;
  name: string;
  newlyAssigned: number;
  fromImport: number;
  fromAuto: number;
  fromManual: number;
};

export type DayBucket = {
  date: string;
  newlyAssigned: number;
  unassignedCreated: number;
  reassigned: number;
  byAgent: AgentBucket[];
};

function emptyAgent(userId: string, name: string): AgentBucket {
  return {
    userId,
    name,
    newlyAssigned: 0,
    fromImport: 0,
    fromAuto: 0,
    fromManual: 0,
  };
}

function inAssigneeScope(
  userId: string | null,
  agentFilter: string | null,
  allowedUserIds?: string[],
): boolean {
  if (!userId) return false;
  if (agentFilter) return userId === agentFilter;
  if (allowedUserIds) return allowedUserIds.includes(userId);
  return true;
}

export function foldLeadAssignmentReport(opts: {
  timezone: string;
  from: Date;
  to: Date;
  names: Map<string, string>;
  assignments: AssignmentActivityRow[];
  created: CreatedActivityRow[];
  agentFilter?: string | null;
  allowedUserIds?: string[];
  includeUnassignedCreated?: boolean;
}): {
  totals: {
    newlyAssigned: number;
    unassignedCreated: number;
    reassigned: number;
  };
  byDate: DayBucket[];
  agents: AgentBucket[];
} {
  const firstAssign = new Map<string, AssignmentActivityRow>();
  const ordered = [...opts.assignments].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  for (const row of ordered) {
    if (!row.assignedUserId) continue;
    if (!firstAssign.has(row.leadId)) firstAssign.set(row.leadId, row);
  }

  const byDate = new Map<string, DayBucket>();
  const ensureDay = (key: string): DayBucket => {
    let day = byDate.get(key);
    if (!day) {
      day = {
        date: key,
        newlyAssigned: 0,
        unassignedCreated: 0,
        reassigned: 0,
        byAgent: [],
      };
      byDate.set(key, day);
    }
    return day;
  };

  const agentTotals = new Map<string, AgentBucket>();
  const filter = opts.agentFilter || null;
  const allowed = opts.allowedUserIds;

  for (const first of firstAssign.values()) {
    if (first.createdAt < opts.from || first.createdAt >= opts.to) continue;
    if (!inAssigneeScope(first.assignedUserId, filter, allowed)) continue;
    const assigneeId = first.assignedUserId as string;
    const date = zonedDateKey(first.createdAt, opts.timezone);
    const day = ensureDay(date);
    const agents = new Map(day.byAgent.map((a) => [a.userId, { ...a }]));
    const bucket =
      agents.get(assigneeId) ||
      emptyAgent(assigneeId, opts.names.get(assigneeId) || 'Agent');
    bucket.newlyAssigned += 1;
    const fromImport = first.source === 'csv_import';
    const fromAuto = first.assignmentMode === 'auto';
    if (fromAuto) bucket.fromAuto += 1;
    else if (fromImport) bucket.fromImport += 1;
    else bucket.fromManual += 1;
    agents.set(assigneeId, bucket);
    day.byAgent = [...agents.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    day.newlyAssigned += 1;
    byDate.set(date, day);

    const tot =
      agentTotals.get(assigneeId) ||
      emptyAgent(assigneeId, opts.names.get(assigneeId) || 'Agent');
    tot.newlyAssigned += 1;
    if (fromAuto) tot.fromAuto += 1;
    else if (fromImport) tot.fromImport += 1;
    else tot.fromManual += 1;
    agentTotals.set(assigneeId, tot);
  }

  for (const row of ordered) {
    if (row.createdAt < opts.from || row.createdAt >= opts.to) continue;
    if (!row.assignedUserId) continue;
    const first = firstAssign.get(row.leadId);
    if (!first || first === row) continue;
    if (!inAssigneeScope(row.assignedUserId, filter, allowed)) continue;
    const date = zonedDateKey(row.createdAt, opts.timezone);
    ensureDay(date).reassigned += 1;
  }

  if (opts.includeUnassignedCreated !== false && !filter && !allowed) {
    for (const row of opts.created) {
      if (row.createdAt < opts.from || row.createdAt >= opts.to) continue;
      if (row.source !== 'csv_import') continue;
      if (firstAssign.has(row.leadId)) continue;
      const date = zonedDateKey(row.createdAt, opts.timezone);
      ensureDay(date).unassignedCreated += 1;
    }
  }

  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const totals = days.reduce(
    (acc, day) => {
      acc.newlyAssigned += day.newlyAssigned;
      acc.unassignedCreated += day.unassignedCreated;
      acc.reassigned += day.reassigned;
      return acc;
    },
    { newlyAssigned: 0, unassignedCreated: 0, reassigned: 0 },
  );

  return {
    totals,
    byDate: days,
    agents: [...agentTotals.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  };
}
