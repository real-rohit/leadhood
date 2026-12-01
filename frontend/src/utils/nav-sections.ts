/** Sidebar sections that can be allowed per member. Keep in sync with backend nav-sections.ts */
export const NAV_SECTIONS = [
  { id: 'dashboard', label: 'Dashboard Overview', href: '/dashboard' },
  { id: 'inbox', label: 'Realtime Inbox', href: '/dashboard/inbox' },
  { id: 'whatsapp-groups', label: 'WhatsApp Groups', href: '/dashboard/whatsapp-groups' },
  { id: 'escalations', label: 'Escalations', href: '/dashboard/escalations' },
  { id: 'tasks', label: 'Tasks', href: '/dashboard/tasks' },
  // Tasks page with only the member's own tasks (FMS steps, checklists, delegations).
  { id: 'my-work', label: 'Tasks — own work only', href: '/dashboard/tasks' },
  { id: 'enquiries', label: 'Enquiries', href: '/dashboard/enquiries' },
  { id: 'leads', label: 'Leads & Pipeline', href: '/dashboard/leads' },
  { id: 'packing-lists', label: 'Packing lists', href: '/dashboard/packing-lists' },
  { id: 'customers', label: 'Customers', href: '/dashboard/customers' },
  { id: 'vendors', label: 'Vendors', href: '/dashboard/vendors' },
  { id: 'web-capture', label: 'Web capture', href: '/dashboard/web-capture' },
  { id: 'followups', label: 'Follow-ups', href: '/dashboard/followups' },
  { id: 'calendar', label: 'Calendar', href: '/dashboard/calendar' },
  { id: 'photo-gallery', label: 'Photo Gallery', href: '/dashboard/photo-gallery' },
  // Both open the Team app (People / Calls tabs); the old URLs redirect there.
  { id: 'agent-reports', label: 'Team — People', href: '/dashboard/team?tab=people' },
  { id: 'calls', label: 'Team — Calls', href: '/dashboard/team?tab=calls' },
  { id: 'meta-ads', label: 'Meta Ads', href: '/dashboard/meta-ads' },
  { id: 'products', label: 'Products & Services', href: '/dashboard/products' },
  { id: 'catalogs', label: 'Catalogues', href: '/dashboard/catalogs' },
  { id: 'catalog-analytics', label: 'Catalogue Analytics', href: '/dashboard/catalogs/analytics' },
  { id: 'categories', label: 'Product Categories', href: '/dashboard/categories' },
  { id: 'marketing', label: 'Marketing Materials', href: '/dashboard/marketing-materials' },
  { id: 'social', label: 'Social Media', href: '/dashboard/social' },
  { id: 'website', label: 'Website', href: '/dashboard/website' },
  { id: 'automation', label: 'Automation', href: '/dashboard/ai-orchestration' },
  { id: 'operations', label: 'Operations (FMS)', href: '/dashboard/operations' },
  { id: 'custom-dashboards', label: 'Custom Dashboards', href: '/dashboard/custom-dashboards' },
  { id: 'vastu', label: 'Vastu Map', href: '/dashboard/vastu' },
  { id: 'pitches', label: 'Digital Pitches', href: '/dashboard/pitches' },
  { id: 'colony', label: 'Colony', href: '/dashboard/colony' },
  { id: 'settings', label: 'Settings', href: '/dashboard/settings/organization' },
  // Always open; kept alone for a member given no pages (an empty list means everything).
  { id: 'notifications', label: 'Notifications', href: '/dashboard/notifications' },
] as const;

export type NavSectionId = (typeof NAV_SECTIONS)[number]['id'];

export const NAV_SECTION_IDS: NavSectionId[] = NAV_SECTIONS.map((s) => s.id);

const OPERATIONS_PREFIXES = ['/dashboard/operations'];

const AUTOMATION_PREFIXES = [
  '/dashboard/ai-orchestration',
  '/dashboard/approvals',
  '/dashboard/playground',
  '/dashboard/ai-metrics',
  '/dashboard/ai-tuneup',
  '/dashboard/ai-tests',
  '/dashboard/ai-training',
  '/dashboard/ai-compare',
];

/** Sections that deep-link into a single lead — keep lead detail reachable. */
const LEAD_DETAIL_SOURCES: NavSectionId[] = [
  'leads',
  'inbox',
  'photo-gallery',
  'customers',
  'vendors',
  'followups',
  'calendar',
  'escalations',
  'enquiries',
  'calls',
];

export function isNavRestricted(
  allowed?: string[] | null,
): allowed is string[] {
  return Array.isArray(allowed) && allowed.length > 0;
}

export function canAccessNavSection(
  allowed: string[] | null | undefined,
  sectionId: string,
): boolean {
  if (!isNavRestricted(allowed)) return true;
  return allowed.includes(sectionId);
}

/** Pages on by default for owner / admin only: other members need them ticked in their pages. */
export const ADMIN_DEFAULT_SECTIONS: string[] = ['packing-lists', 'social-comments', 'web-capture'];

/** canAccessNavSection, plus: an admin-default page needs to be in the list for members below admin. */
export function canOpenSection(role: string | null | undefined, allowed: string[] | null | undefined, sectionId: string): boolean {
  if (ADMIN_DEFAULT_SECTIONS.includes(sectionId) && role !== 'owner' && role !== 'admin') {
    return isNavRestricted(allowed) && allowed.includes(sectionId);
  }
  return canAccessNavSection(allowed, sectionId);
}

export function sectionIdForPath(pathname: string): NavSectionId | null {
  if (pathname === '/dashboard') return 'dashboard';
  if (pathname.startsWith('/dashboard/system-flow')) return 'dashboard';
  if (pathname.startsWith('/dashboard/inbox')) return 'inbox';
  if (pathname.startsWith('/dashboard/whatsapp-groups')) return 'whatsapp-groups';
  if (pathname.startsWith('/dashboard/escalations')) return 'escalations';
  if (pathname.startsWith('/dashboard/tasks')) return 'tasks';
  if (pathname.startsWith('/dashboard/my-work')) return 'my-work';
  if (pathname.startsWith('/dashboard/enquiries')) return 'enquiries';
  if (pathname.startsWith('/dashboard/leads')) return 'leads';
  if (pathname.startsWith('/dashboard/colony')) return 'colony';
  if (pathname.startsWith('/dashboard/proformas')) return 'leads';
  if (pathname.startsWith('/dashboard/packing-lists')) return 'packing-lists';
  if (pathname.startsWith('/dashboard/customers')) return 'customers';
  // Review watch (Google reviews through Scrapingdog) uses the Customers page access.
  if (pathname.startsWith('/dashboard/review-watch')) return 'customers';
  // Sales ledger uses the Customers page access (no section of its own).
  if (pathname.startsWith('/dashboard/sales')) return 'customers';
  if (pathname.startsWith('/dashboard/vendors')) return 'vendors';
  // Trading desk (sourcing from vendors) uses the Vendors page access.
  if (pathname.startsWith('/dashboard/trading')) return 'vendors';
  if (pathname.startsWith('/dashboard/web-capture')) return 'web-capture';
  // Browser hands lives next to Web capture (same section access).
  if (pathname.startsWith('/dashboard/browser-hands')) return 'web-capture';
  if (pathname.startsWith('/dashboard/followups')) return 'followups';
  if (pathname.startsWith('/dashboard/broadcasts')) return 'followups';
  if (pathname.startsWith('/dashboard/email-marketing')) return 'followups';
  if (pathname.startsWith('/dashboard/photo-gallery')) return 'photo-gallery';
  if (pathname.startsWith('/dashboard/agent-reports')) return 'agent-reports';
  if (pathname.startsWith('/dashboard/agent-health')) return 'agent-reports';
  if (pathname.startsWith('/dashboard/call-report')) return 'calls';
  if (pathname.startsWith('/dashboard/calls')) return 'calls';
  if (pathname.startsWith('/dashboard/meta-ads')) return 'meta-ads';
  if (pathname.startsWith('/dashboard/products')) return 'products';
  if (pathname.startsWith('/dashboard/catalogs/analytics')) return 'catalog-analytics';
  if (pathname.startsWith('/dashboard/catalogs')) return 'catalogs';
  if (pathname.startsWith('/dashboard/categories')) return 'categories';
  if (pathname.startsWith('/dashboard/marketing-materials')) return 'marketing';
  if (pathname.startsWith('/dashboard/social')) return 'social';
  // Prospecting lives next to Social Media (same section access).
  if (pathname.startsWith('/dashboard/prospecting')) return 'social';
  if (pathname.startsWith('/dashboard/website')) return 'website';
  if (AUTOMATION_PREFIXES.some((p) => pathname.startsWith(p))) return 'automation';
  if (OPERATIONS_PREFIXES.some((p) => pathname.startsWith(p))) return 'operations';
  if (pathname.startsWith('/dashboard/custom-dashboards')) return 'custom-dashboards';
  if (pathname.startsWith('/dashboard/vastu')) return 'vastu';
  if (pathname.startsWith('/dashboard/pitches')) return 'pitches';
  // App usage (owner / admin) belongs with the settings pages.
  if (pathname.startsWith('/dashboard/app-usage')) return 'settings';
  if (pathname.startsWith('/dashboard/settings')) return 'settings';
  // The Team app (People / Calls); an agent's page under it is reachable from there too.
  if (pathname === '/dashboard/team') return 'agent-reports';
  // Full-screen member and template pages (Settings → Team & Roles).
  if (pathname.startsWith('/dashboard/team')) return 'settings';
  return null;
}

export function isAllowedNavPath(
  pathname: string,
  allowed?: string[] | null,
): boolean {
  if (pathname.startsWith('/dashboard/onboarding')) return true;
  // Portfolio spans orgs; the server limits it to orgs where the user is owner/admin.
  if (pathname.startsWith('/dashboard/portfolio')) return true;
  if (pathname.startsWith('/dashboard/notifications')) return true;
  // Own passkeys and the developer setup approval (the server decides who may approve).
  if (pathname.startsWith('/dashboard/settings/passkeys')) return true;
  if (pathname.startsWith('/dashboard/developer-device')) return true;
  // Everyone's own Leadhood mailbox (the server decides which boxes they may open).
  if (pathname.startsWith('/dashboard/mail')) return true;
  // AI Agent screen: the server decides (403 when the agent is off; directives are owner/admin only).
  // Exact prefix so /dashboard/agent-reports and /dashboard/agent-health stay guarded.
  if (pathname === '/dashboard/agent' || pathname.startsWith('/dashboard/agent/')) return true;
  if (!isNavRestricted(allowed)) return true;
  const section = sectionIdForPath(pathname);
  if (!section) return false;
  if (allowed.includes(section)) return true;
  // "my-work" (or Operations alone) opens the Tasks page with their own work; the old My work URL redirects there.
  if (
    (section === 'tasks' || section === 'my-work') &&
    (allowed.includes('my-work') || allowed.includes('tasks') || allowed.includes('operations'))
  ) {
    return true;
  }
  // A worker on "Mera kaam" may open a block's journey.
  if (pathname.startsWith('/dashboard/operations/blocks') && allowed.includes('my-work')) {
    return true;
  }
  // The Team app: People is the agent-reports section, Calls the calls section; a member's
  // Performance page opens from People.
  if (pathname === '/dashboard/team' && (allowed.includes('agent-reports') || allowed.includes('calls'))) return true;
  if (/^\/dashboard\/team\/(?!templates)[^/]+$/.test(pathname) && allowed.includes('agent-reports')) return true;
  // Call Report is reachable via Calls or Agent Reports whitelist
  if (
    pathname.startsWith('/dashboard/call-report') &&
    (allowed.includes('calls') ||
      allowed.includes('agent-reports') ||
      allowed.includes('inbox') ||
      allowed.includes('tasks'))
  ) {
    return true;
  }
  if (
    section === 'leads' &&
    /^\/dashboard\/leads\/[^/]+/.test(pathname) &&
    LEAD_DETAIL_SOURCES.some((id) => allowed.includes(id))
  ) {
    return true;
  }
  return false;
}

export function defaultPathForAllowedNav(allowed?: string[] | null): string {
  if (!isNavRestricted(allowed)) return '/dashboard';
  for (const section of NAV_SECTIONS) {
    if (allowed.includes(section.id)) return section.href;
  }
  return '/dashboard';
}
