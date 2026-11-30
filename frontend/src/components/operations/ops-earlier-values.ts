/** Later submissions win. Current stage is skipped so the live form is the current map. */
export function earlierStageValues(
  submissions: Array<{ stageId: string; payload?: Record<string, unknown> | null }>,
  currentStageId: string,
): Record<string, unknown> {
  const prior: Record<string, unknown> = {};
  const ordered = [...(submissions ?? [])].reverse();
  for (const sub of ordered) {
    if (!sub || sub.stageId === currentStageId) continue;
    const payload = sub.payload ?? {};
    for (const [key, value] of Object.entries(payload)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value) && value.length === 0) continue;
      prior[key] = value;
    }
  }
  return prior;
}

export function consumePayloadKey(fieldKey: string, index: number): string {
  return `__qty_${fieldKey}_${index}`;
}
