/**
 * Prefer the lead's last Evolution instance when it is in the selected set;
 * otherwise round-robin among selected numbers.
 */
export function pickBroadcastInstance(opts: {
  preferredProviderInstanceId?: string | null;
  selectedByPid: Map<string, string>;
  rrOrder: string[];
  rrIndex: number;
}): { instanceId: string; via: 'preferred' | 'round_robin'; nextRr: number } {
  const preferredId = opts.preferredProviderInstanceId
    ? opts.selectedByPid.get(opts.preferredProviderInstanceId)
    : undefined;
  if (preferredId) {
    return { instanceId: preferredId, via: 'preferred', nextRr: opts.rrIndex };
  }
  const instanceId = opts.rrOrder[opts.rrIndex % opts.rrOrder.length];
  return {
    instanceId,
    via: 'round_robin',
    nextRr: opts.rrIndex + 1,
  };
}

/** Match messages by Evolution instance UUID or providerInstanceId. */
export function buildBroadcastInstanceLookup(
  selected: Array<{ id: string; providerInstanceId?: string | null }>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of selected) {
    map.set(row.id, row.id);
    const pid = (row.providerInstanceId || '').trim();
    if (pid) map.set(pid, row.id);
  }
  return map;
}

export function firstMatchingBroadcastPid(
  candidates: Array<string | null | undefined>,
  selectedByPid: Map<string, string>,
): string | undefined {
  for (const raw of candidates) {
    const pid = (raw || '').trim();
    if (pid && selectedByPid.has(pid)) return pid;
  }
  return undefined;
}
