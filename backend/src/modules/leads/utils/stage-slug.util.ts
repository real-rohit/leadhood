/** Derive a stable stage slug from a display name. */
export function slugifyStageName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[/|]+/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 255);
}

/** Infer kind from name when seeding/backfilling legacy rows. */
export function inferStageKindFromName(
  name: string,
): 'open' | 'won' | 'lost' | 'future' {
  const n = name.toLowerCase();
  if (/\bwon\b/.test(n) || n.includes('closed won')) return 'won';
  if (/\blost\b/.test(n) || n.includes('closed lost')) return 'lost';
  if (n.includes('future') || n.includes('nurture later')) return 'future';
  return 'open';
}

export const DEFAULT_PIPELINE_STAGES: Array<{
  name: string;
  slug: string;
  color: string;
  order: number;
  kind: 'open' | 'won' | 'lost' | 'future';
}> = [
  { name: 'new', slug: 'new', color: '#3b82f6', order: 0, kind: 'open' },
  {
    name: 'contacted',
    slug: 'contacted',
    color: '#06b6d4',
    order: 1,
    kind: 'open',
  },
  {
    name: 'qualified',
    slug: 'qualified',
    color: '#8b5cf6',
    order: 2,
    kind: 'open',
  },
  {
    name: 'proposal',
    slug: 'proposal',
    color: '#ec4899',
    order: 3,
    kind: 'open',
  },
  {
    name: 'negotiation',
    slug: 'negotiation',
    color: '#f59e0b',
    order: 4,
    kind: 'open',
  },
  { name: 'won', slug: 'won', color: '#10b981', order: 5, kind: 'won' },
  { name: 'lost', slug: 'lost', color: '#ef4444', order: 6, kind: 'lost' },
  {
    name: 'Future / Nurture Later',
    slug: 'future',
    color: '#6366f1',
    order: 7,
    kind: 'future',
  },
];
