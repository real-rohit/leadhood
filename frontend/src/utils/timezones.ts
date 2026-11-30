/** Timezone lists and defaults for pickers — every IANA zone, not just a hand-picked few. */

const FALLBACK_ZONES = [
  'UTC',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Australia/Sydney',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
];

export function canonicalZone(zone?: string | null): string | null {
  if (!zone) return null;
  return zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone;
}

/** The viewer's timezone (browser), for a brand-new org or form. */
export function browserTimeZone(fallback = 'UTC'): string {
  try {
    return canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone) || fallback;
  } catch {
    return fallback;
  }
}

let cachedZones: string[] | null = null;
export function allTimeZones(): string[] {
  if (cachedZones) return cachedZones;
  let zones: string[] = [];
  try {
    zones =
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  cachedZones = [...new Set(['UTC', ...(zones.length ? zones : FALLBACK_ZONES)])];
  return cachedZones;
}

function gmtOffsetLabel(zone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName')?.value;
    return part || '';
  } catch {
    return '';
  }
}

/** Select data: every zone with its current GMT offset; `extra` zones (current values) kept first. */
export function timeZoneSelectData(...extra: Array<string | null | undefined>): { value: string; label: string }[] {
  const zones = [...new Set([...extra.map(canonicalZone).filter(Boolean) as string[], ...allTimeZones()])];
  return zones.map((z) => {
    const off = gmtOffsetLabel(z);
    return { value: z, label: off ? `${z} (${off})` : z };
  });
}
