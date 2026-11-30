/**
 * Every page a member can be given, in menu order. The owner picks pages for
 * the side menu and for the phone's bottom tabs; what the member may open
 * (organization_memberships.allowed_nav_sections) is derived from those picks,
 * so a page that is in neither place cannot be opened.
 *
 * app: on the phone (mobile/lib/core/models/models.dart landingPaths has its
 * route). web: in the web sidebar. tab: may be a bottom tab on the phone.
 * grants: the access the page needs. Tasks is special: its access follows the
 * Tasks settings (tasksPageSections).
 */
export interface MemberPage {
  id: string;
  label: string;
  group: PageGroup;
  grants: string[];
  app: boolean;
  web: boolean;
  tab?: boolean;
  /** Shown on the phone only with this right (owner/admin always have it). */
  needs?: 'manageMarketing';
  /**
   * On by default for owner / admin only: other members get it when the owner ticks it in their
   * pages (an unrestricted older member does not get it by itself).
   */
  adminDefault?: boolean;
  /**
   * Members set up before pages existed: the page shows when they may open
   * any of these sections (default: grants; [] = always).
   */
  legacyAnyOf?: string[];
}

export const PAGE_GROUPS = ['sales', 'work', 'products', 'reports', 'admin'] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];

export const MEMBER_PAGES: MemberPage[] = [
  { id: 'inbox', label: 'Inbox', group: 'sales', grants: ['inbox'], app: true, web: true, tab: true },
  { id: 'calls', label: 'Calls', group: 'sales', grants: ['calls'], app: true, web: true, tab: true },
  { id: 'call-recordings', label: 'Call recordings', group: 'sales', grants: ['calls'], app: true, web: false, legacyAnyOf: ['calls', 'settings'] },
  { id: 'call-report', label: 'Call report', group: 'sales', grants: ['calls'], app: true, web: false, legacyAnyOf: ['calls', 'settings'] },
  { id: 'leads', label: 'Leads & Pipeline', group: 'sales', grants: ['leads'], app: true, web: true },
  // Chat brain v3 P11 (phone only; the web keeps /dashboard/morning and Train your AI under Automation).
  // Owner / admin by default; other members when ticked. Leads access because it lists their leads.
  { id: 'morning-list', label: 'Morning list', group: 'sales', grants: ['leads'], app: true, web: false, adminDefault: true },
  { id: 'packing-lists', label: 'Packing lists', group: 'sales', grants: ['packing-lists'], app: true, web: true, adminDefault: true },
  { id: 'customers', label: 'Customers', group: 'sales', grants: ['customers'], app: true, web: true, tab: true },
  { id: 'followups', label: 'Follow-ups', group: 'sales', grants: ['followups'], app: false, web: true },
  { id: 'broadcast', label: 'Broadcast', group: 'sales', grants: ['followups'], app: true, web: false, legacyAnyOf: ['followups', 'leads', 'agent-reports'] },
  { id: 'enquiries', label: 'Enquiries', group: 'sales', grants: ['enquiries'], app: false, web: true },
  { id: 'escalations', label: 'Escalations', group: 'sales', grants: ['escalations'], app: false, web: true },
  { id: 'whatsapp-groups', label: 'WhatsApp Groups', group: 'sales', grants: ['whatsapp-groups'], app: true, web: true },
  { id: 'meta-ads', label: 'Meta Ads', group: 'sales', grants: ['meta-ads'], app: true, web: true },
  { id: 'vendors', label: 'Vendors', group: 'sales', grants: ['vendors'], app: true, web: true },
  { id: 'web-capture', label: 'Web capture', group: 'sales', grants: ['web-capture'], app: false, web: true, adminDefault: true },
  { id: 'tasks', label: 'Tasks', group: 'work', grants: [], app: true, web: true, tab: true, legacyAnyOf: ['tasks', 'my-work', 'operations'] },
  { id: 'forms', label: 'Forms & FMS', group: 'work', grants: ['operations'], app: true, web: true },
  { id: 'calendar', label: 'Calendar', group: 'work', grants: ['calendar'], app: false, web: true },
  { id: 'products', label: 'Products & Services', group: 'products', grants: ['products'], app: true, web: true },
  { id: 'catalogs', label: 'Catalogues', group: 'products', grants: ['catalogs'], app: false, web: true },
  { id: 'catalog-analytics', label: 'Catalogue Analytics', group: 'products', grants: ['catalog-analytics'], app: false, web: true },
  { id: 'categories', label: 'Product Categories', group: 'products', grants: ['categories'], app: false, web: true },
  { id: 'photo-gallery', label: 'Photo Gallery', group: 'products', grants: ['photo-gallery'], app: true, web: true },
  { id: 'marketing', label: 'Marketing Materials', group: 'products', grants: ['marketing'], app: true, web: true, needs: 'manageMarketing' },
  // Instagram / Facebook comments on the phone (the web has them as a Social Media tab).
  { id: 'social-comments', label: 'Social comments', group: 'products', grants: ['social'], app: true, web: false, needs: 'manageMarketing', adminDefault: true },
  { id: 'social', label: 'Social Media', group: 'products', grants: ['social'], app: true, web: true, needs: 'manageMarketing' },
  { id: 'website', label: 'Website', group: 'products', grants: ['website'], app: false, web: true },
  { id: 'dashboard', label: 'Dashboard', group: 'reports', grants: ['dashboard'], app: true, web: true },
  { id: 'custom-dashboards', label: 'My dashboards', group: 'reports', grants: ['custom-dashboards'], app: true, web: true },
  { id: 'performance', label: 'Performance', group: 'reports', grants: ['agent-reports'], app: true, web: true },
  // Chat brain v3 P11: teach the AI, approvals, how it is doing. Grants nothing (the learning API
  // checks roles and risk tiers itself); members set up before pages get it only with Automation.
  { id: 'ai-training', label: 'Train your AI', group: 'admin', grants: [], app: true, web: false, adminDefault: true, legacyAnyOf: ['automation'] },
  { id: 'notifications', label: 'Notifications', group: 'admin', grants: [], app: true, web: false, legacyAnyOf: [] },
  { id: 'automation', label: 'Automation', group: 'admin', grants: ['automation'], app: false, web: true },
  { id: 'settings', label: 'Settings', group: 'admin', grants: ['settings'], app: true, web: true },
];

export const PAGE_IDS = MEMBER_PAGES.map((p) => p.id);
export const TAB_PAGE_IDS = MEMBER_PAGES.filter((p) => p.tab).map((p) => p.id);
export const APP_PAGE_IDS = MEMBER_PAGES.filter((p) => p.app).map((p) => p.id);
export const MIN_TABS = 2;
export const MAX_TABS = TAB_PAGE_IDS.length;

const BY_ID = new Map(MEMBER_PAGES.map((p) => [p.id, p]));
export const pageById = (id: string) => BY_ID.get(id);

/** Known ids only, no repeats, in menu order. */
export function sortPages(ids: Iterable<string>): string[] {
  const set = new Set(ids);
  return PAGE_IDS.filter((id) => set.has(id));
}

/**
 * Kinds of work on the Tasks page (the board's tab ids; 'agent' is shown as
 * Sales: follow-ups and escalations on leads). FMS, Checklist and Help slip
 * come from the FMS engine and need Operations access.
 */
export const TASK_KINDS = ['agent', 'delegation', 'fms', 'checklist', 'help_slip'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const ENGINE_KINDS: readonly TaskKind[] = ['fms', 'checklist', 'help_slip'];

/** Whose tasks: their own, or everyone their role lets them see. */
export const TASKS_SCOPE = ['own', 'team'] as const;
export type TasksScope = (typeof TASKS_SCOPE)[number];

/** Where the Tasks page opens: a kind tab and a day segment. */
export const TASKS_START_TABS = ['all', ...TASK_KINDS] as const;
export const TASKS_START_SEGMENTS = ['today', 'overdue', 'upcoming'] as const;
/** How the team's Task Engine lists can be grouped (the Tasks page work view). */
export const TASKS_GROUP_BYS = ['step', 'person', 'late', 'chain', 'none'] as const;

/**
 * Filters the Tasks page can offer. `kinds`: the filter is only useful when
 * one of these kinds is on the page. `team`: only for members who see the
 * team's tasks.
 */
export interface TaskFilterDef {
  id: string;
  label: string;
  group: 'common' | 'sales' | 'fms';
  kinds?: TaskKind[];
  team?: boolean;
}

export const TASK_FILTERS: TaskFilterDef[] = [
  { id: 'priority', label: 'Priority', group: 'common' },
  { id: 'assignee', label: 'Assigned to', group: 'common', team: true },
  { id: 'sort', label: 'Sort', group: 'common' },
  { id: 'category', label: 'Delegation category', group: 'common', kinds: ['delegation'] },
  { id: 'salesKind', label: 'Task kind (AI / human / MCP)', group: 'sales', kinds: ['agent', 'delegation'] },
  { id: 'leadSource', label: 'Lead source', group: 'sales', kinds: ['agent'] },
  { id: 'leadType', label: 'Lead type', group: 'sales', kinds: ['agent'] },
  { id: 'stage', label: 'Pipeline stage', group: 'sales', kinds: ['agent'] },
  { id: 'engagement', label: 'Nurture status', group: 'sales', kinds: ['agent'] },
  { id: 'intent', label: 'Nurture intent', group: 'sales', kinds: ['agent'] },
  { id: 'delivery', label: 'Message delivery', group: 'sales', kinds: ['agent'] },
  { id: 'tag', label: 'Lead tag', group: 'sales', kinds: ['agent'] },
  { id: 'silent', label: 'Customer silent for', group: 'sales', kinds: ['agent'] },
  { id: 'budget', label: 'Has budget', group: 'sales', kinds: ['agent'] },
  { id: 'channel', label: 'Channel', group: 'sales', kinds: ['agent'] },
  { id: 'whatsappNumber', label: 'WhatsApp number', group: 'sales', kinds: ['agent'] },
  { id: 'phoneCountry', label: 'Phone country', group: 'sales', kinds: ['agent'] },
  { id: 'escalationReason', label: 'Escalation reason', group: 'sales', kinds: ['agent'] },
  { id: 'workGroup', label: 'Work group', group: 'fms', kinds: ['fms', 'checklist'] },
  { id: 'step', label: 'Step', group: 'fms', kinds: ['fms'] },
  { id: 'fmsSearch', label: 'Search FMS work', group: 'fms', kinds: ['fms'] },
  { id: 'itemSearch', label: 'Item search', group: 'fms', kinds: ['fms', 'checklist', 'help_slip'] },
];
export const TASK_FILTER_IDS = TASK_FILTERS.map((f) => f.id);

/** Extra parts of the Tasks page. */
export const TASK_TOOLS = [
  { id: 'score', label: 'Weekly score strip' },
  { id: 'plan', label: 'Plan / planner strip' },
  { id: 'missingInfo', label: 'Missing info strip' },
  { id: 'personal', label: 'Personal reminders' },
  { id: 'bulk', label: 'Select many (bulk message / complete)' },
] as const;
export const TASK_TOOL_IDS: string[] = TASK_TOOLS.map((t) => t.id);

/**
 * What an Inbox chat card shows besides the name (phone and web). Unset =
 * every part marked `default`; the name is always shown.
 */
export const INBOX_CARD_FIELDS = [
  { id: 'phone', label: 'Phone number', default: false },
  { id: 'priority', label: 'Priority dot', default: true },
  { id: 'stage', label: 'Lead stage', default: true },
  { id: 'leadType', label: 'Lead type', default: true },
  { id: 'quantity', label: 'Quantity / area', default: true },
  { id: 'timeline', label: 'Timeline', default: true },
  { id: 'city', label: 'City', default: true },
  { id: 'channel', label: 'WhatsApp number / channel', default: true },
  { id: 'source', label: 'Lead source', default: true },
  { id: 'calls', label: 'Call counts', default: true },
  { id: 'visits', label: 'Visits', default: true },
  { id: 'replyPending', label: 'Reply pending', default: true },
  { id: 'task', label: 'Task status', default: true },
  { id: 'followup', label: 'Next follow-up', default: true },
  { id: 'assignee', label: 'Assigned to (owners / managers)', default: true },
  { id: 'lastMessage', label: 'Last message', default: true },
  { id: 'tags', label: 'Tags', default: true },
] as const;
export const INBOX_CARD_FIELD_IDS: string[] = INBOX_CARD_FIELDS.map((f) => f.id);
export const DEFAULT_INBOX_CARD: string[] = INBOX_CARD_FIELDS.filter((f) => f.default).map(
  (f) => f.id,
);

/**
 * What a Tasks card shows, per kind of task (phone and web). The title, due
 * status and action buttons are always shown. `kinds` = the kinds a part
 * exists on; unset for a kind = every part that fits it.
 */
export const TASK_CARD_FIELDS: { id: string; label: string; kinds: readonly TaskKind[] }[] = [
  { id: 'priority', label: 'Priority', kinds: TASK_KINDS },
  { id: 'category', label: 'Category', kinds: ['delegation'] },
  { id: 'source', label: 'Lead source', kinds: ['agent'] },
  { id: 'channel', label: 'WhatsApp number / channel', kinds: ['agent'] },
  { id: 'phone', label: 'Lead name and phone', kinds: ['agent'] },
  { id: 'leadType', label: 'Lead type', kinds: ['agent'] },
  { id: 'quantity', label: 'Quantity / area', kinds: ['agent'] },
  { id: 'timeline', label: 'Timeline', kinds: ['agent'] },
  { id: 'calls', label: 'Call counts', kinds: ['agent'] },
  { id: 'tags', label: 'Tags', kinds: ['agent'] },
  { id: 'brief', label: 'Customer said / Do this', kinds: ['agent'] },
  { id: 'details', label: 'Details / summary', kinds: TASK_KINDS },
  { id: 'remarks', label: 'Remarks', kinds: TASK_KINDS },
  { id: 'doneNote', label: 'Done note (after it is closed)', kinds: TASK_KINDS },
  { id: 'assignee', label: 'Assigned to (owners / managers)', kinds: TASK_KINDS },
  { id: 'closesHint', label: '"Closes when they reply" hint', kinds: ['agent'] },
];
export const TASK_CARD_FIELD_IDS: string[] = TASK_CARD_FIELDS.map((f) => f.id);

/** The card parts a kind of task has, in catalogue order. */
export function taskCardFieldsFor(kind: string): string[] {
  return TASK_CARD_FIELDS.filter((f) => (f.kinds as readonly string[]).includes(kind)).map(
    (f) => f.id,
  );
}

/** The filters that make sense for these kinds and scope. */
export function relevantTaskFilters(kinds: readonly string[], scope: TasksScope): string[] {
  return TASK_FILTERS.filter(
    (f) =>
      (!f.kinds || f.kinds.some((k) => kinds.includes(k))) &&
      (!f.team || scope === 'team'),
  ).map((f) => f.id);
}

/** The access the Tasks page needs with these settings. */
export function tasksPageSections(kinds: readonly string[], scope: TasksScope): string[] {
  const engine = kinds.some((k) => (ENGINE_KINDS as readonly string[]).includes(k));
  // 'my-work' is how older apps and the web know "own FMS work, no sales".
  const page = scope === 'own' && !kinds.includes('agent') ? 'my-work' : 'tasks';
  return engine ? [page, 'operations'] : [page];
}

/**
 * What the member may open, from the pages they were given. Never empty:
 * an empty list means "everything" to the rest of the system, so a member
 * with no pages keeps only Notifications.
 */
export function sectionsForPages(input: {
  drawer: string[];
  tabs: string[];
  tasksKinds: readonly string[];
  tasksScope: TasksScope;
}): string[] {
  const out = new Set<string>();
  for (const id of new Set([...input.drawer, ...input.tabs])) {
    if (id === 'tasks') {
      tasksPageSections(input.tasksKinds, input.tasksScope).forEach((s) => out.add(s));
      continue;
    }
    pageById(id)?.grants.forEach((s) => out.add(s));
  }
  if (!out.size) out.add('notifications');
  return [...out];
}

/**
 * Pages of a member set up before pages existed (allowed_nav_sections only):
 * the same side menu and tabs their phone showed then.
 */
export function legacyPages(
  nav: string[] | null | undefined,
  role?: string | null,
): {
  drawer: string[];
  tabs: string[];
} {
  const restricted = Array.isArray(nav) && nav.length > 0;
  const admin = role === 'owner' || role === 'admin';
  const allowed = (p: MemberPage) => {
    if (p.adminDefault && !admin && !restricted) return false;
    const anyOf = p.legacyAnyOf ?? p.grants;
    return !restricted || anyOf.length === 0 || anyOf.some((s) => nav!.includes(s));
  };
  const drawer = MEMBER_PAGES.filter(allowed).map((p) => p.id);
  const tabs = TAB_PAGE_IDS.filter((id) => drawer.includes(id));
  return { drawer, tabs: tabs.length >= MIN_TABS ? tabs : [] };
}

/** The catalogue for the owner's editor. */
export function pageCatalogue() {
  return {
    groups: PAGE_GROUPS,
    pages: MEMBER_PAGES,
    minTabs: MIN_TABS,
    maxTabs: MAX_TABS,
    taskKinds: TASK_KINDS,
    taskFilters: TASK_FILTERS,
    taskTools: TASK_TOOLS,
    inboxCardFields: INBOX_CARD_FIELDS,
    taskCardFields: TASK_CARD_FIELDS,
  };
}
