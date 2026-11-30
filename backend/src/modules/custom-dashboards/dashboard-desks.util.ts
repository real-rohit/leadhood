/** Desk shapes + the three preset desks (pure, no DB; shared by the service and its spec). */

export const DESK_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;

/** Desktop widget kinds a desk may hold (frontend widgets/types.ts WidgetKind, minus note). */
export const DESK_WIDGET_KINDS = [
  'clock',
  'today',
  'funnel',
  'target',
  'tasks',
  'escalations',
  'aiSpend',
  'calendar',
  /** A Widget Studio widget (custom_widgets row); needs widgetId. */
  'custom',
] as const;
export const DESK_WIDGET_SIZES = ['small', 'medium', 'large', 'xlarge'] as const;

export type DeskWidget = {
  kind: (typeof DESK_WIDGET_KINDS)[number];
  size: (typeof DESK_WIDGET_SIZES)[number];
  /** kind 'custom' only: the custom widget's id. */
  widgetId?: string;
};

export interface DashboardDesk {
  id: string;
  name: string;
  icon: string | null;
  /** Which preset it started from (null = made by hand). */
  preset: 'factory' | 'calling' | 'owner' | null;
  /** Custom dashboards on the desk, in order (shown as live dashboard widgets). */
  dashboardIds: string[];
  /** Desktop widgets beside them. */
  widgets: DeskWidget[];
  /** Roles that get the desk (owner / admin always see every desk). */
  roles: string[];
  /** Members who get it by name, besides the roles. */
  userIds: string[];
  order: number;
}

type DashboardLite = {
  id: string;
  name: string;
  pinned?: boolean | null;
  updatedAt?: string | Date | null;
};

/** Lower-case letters and digits only, so "Follow-up & Bot" matches "Follow up and bot". */
export function nameKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
}

/** The dashboards whose names match `wanted` (exact key first, then contains), in that order; missing ones skipped. */
export function matchByName(
  dashboards: readonly DashboardLite[],
  wanted: readonly string[],
): string[] {
  const out: string[] = [];
  for (const w of wanted) {
    const k = nameKey(w);
    const hit =
      dashboards.find((d) => nameKey(d.name) === k && !out.includes(d.id)) ??
      dashboards.find((d) => nameKey(d.name).includes(k) && !out.includes(d.id));
    if (hit) out.push(hit.id);
  }
  return out;
}

export const FACTORY_DASHBOARDS = [
  'Block Arrival',
  'Block Cost & Recovery',
  'Cutting Main Forma',
  'Chemical Stock',
];
export const CALLING_DASHBOARDS = [
  'Calling Team',
  'Senior Calling Desk',
  'Follow-up & Bot',
];

/** The owner's dashboards: pinned first, then the most recently updated; at most 3. */
export function ownerDashboards(dashboards: readonly DashboardLite[], skip: string[]): string[] {
  const time = (d: DashboardLite) => (d.updatedAt ? new Date(d.updatedAt).getTime() : 0);
  return [...dashboards]
    .filter((d) => !skip.includes(d.id))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || time(b) - time(a))
    .slice(0, 3)
    .map((d) => d.id);
}

/** Factory, Calling and Owner desks, built from the org's dashboards (ids are stable). */
export function presetDesks(dashboards: readonly DashboardLite[]): DashboardDesk[] {
  const factory = matchByName(dashboards, FACTORY_DASHBOARDS);
  const calling = matchByName(dashboards, CALLING_DASHBOARDS);
  return [
    {
      id: 'preset-owner',
      name: 'Owner desk',
      icon: 'crown',
      preset: 'owner',
      dashboardIds: ownerDashboards(dashboards, [...factory, ...calling]),
      widgets: [
        { kind: 'today', size: 'medium' },
        { kind: 'funnel', size: 'medium' },
        { kind: 'escalations', size: 'small' },
        { kind: 'target', size: 'small' },
        { kind: 'aiSpend', size: 'medium' },
      ],
      roles: ['owner', 'admin'],
      userIds: [],
      order: 0,
    },
    {
      id: 'preset-factory',
      name: 'Factory desk',
      icon: 'building-factory',
      preset: 'factory',
      dashboardIds: factory,
      widgets: [
        { kind: 'tasks', size: 'medium' },
        { kind: 'clock', size: 'small' },
      ],
      roles: ['owner', 'admin', 'manager'],
      userIds: [],
      order: 1,
    },
    {
      id: 'preset-calling',
      name: 'Calling desk',
      icon: 'phone-call',
      preset: 'calling',
      dashboardIds: calling,
      widgets: [
        { kind: 'target', size: 'small' },
        { kind: 'tasks', size: 'medium' },
        { kind: 'calendar', size: 'medium' },
      ],
      roles: ['owner', 'admin', 'manager'],
      userIds: [],
      order: 2,
    },
  ];
}
