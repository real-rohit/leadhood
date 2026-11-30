export function isPlaygroundProviderInstanceId(
  providerInstanceId: unknown,
): boolean {
  return (
    typeof providerInstanceId === 'string' &&
    providerInstanceId.startsWith('playground_instance_')
  );
}

export function isPlaygroundDummyInstance(row: {
  providerInstanceId?: unknown;
  name?: unknown;
}): boolean {
  return (
    isPlaygroundProviderInstanceId(row.providerInstanceId) ||
    row.name === 'Playground Dummy Instance'
  );
}

export const DEFAULT_PLAYGROUND_INACTIVITY_MINUTES = 30;

export function resolvePlaygroundInactivityMinutes(): number {
  const raw = process.env.PLAYGROUND_INACTIVITY_MINUTES;
  if (!raw) return DEFAULT_PLAYGROUND_INACTIVITY_MINUTES;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_PLAYGROUND_INACTIVITY_MINUTES;
}
