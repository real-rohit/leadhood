import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ResolvedAppConfig } from '../policies/member-app-config.js';
import { INBOX_CARD_FIELDS, pageById, TASK_CARD_FIELDS } from '../policies/member-pages.js';

interface ManifestItem {
  id: string;
  label: string;
  icon: string;
  anyOf?: string[];
  needs?: 'manageMarketing';
}

interface Manifest {
  tabs: ManifestItem[];
  minTabs: number;
  drawer: ManifestItem[];
  landing: Record<string, { label: string; anyOf: string[] }>;
  autoLandingOrder: string[];
}

let cached: Manifest | null = null;

/** The same file the app ships as an asset (scripts/export-mobile-manifest.mjs). */
export function mobileAppManifest(): Manifest {
  if (cached) return cached;
  const name = 'mobile-app-manifest.json';
  const candidates = [
    join(__dirname, name),
    join(process.cwd(), 'src/shared/mobile', name),
  ];
  for (const path of candidates) {
    try {
      cached = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
      return cached;
    } catch {
      // next
    }
  }
  throw new Error(`${name} not found`);
}

export interface PreviewInput {
  role: string;
  grantedPermissions: string[];
  app: ResolvedAppConfig;
}

export interface PreviewStep {
  id: string;
  title: string;
  detail: string;
}

export interface AppPreview {
  landing: { id: string; label: string };
  tabs: { id: string; label: string; icon: string }[];
  drawer: { id: string; label: string; icon: string }[];
  firstOpen: PreviewStep[];
  everyDay: PreviewStep[];
  permissionsAsked: string[];
  /** What their Inbox and Tasks cards show, as labels (besides name / title). */
  cards: { inbox: string[]; tasks: { kind: string; parts: string[] }[] };
}

/**
 * What the member's phone will look like: tabs, side menu, the page it opens
 * on, and what happens on first open and every day. The app draws exactly
 * the resolved drawer/tabs/landing (mobile main_layout.dart).
 */
export function buildAppPreview(input: PreviewInput): AppPreview {
  const m = mobileAppManifest();
  const role = input.role.toLowerCase();
  const ownerLike = ['owner', 'admin', 'super_admin'].includes(role);
  const item = new Map(m.drawer.map((d) => [d.id, d]));
  const show = (id: string) => {
    const page = pageById(id);
    if (!page?.app) return false;
    return (
      page.needs !== 'manageMarketing' ||
      ownerLike ||
      input.grantedPermissions.includes('manage_marketing')
    );
  };
  const asItem = (id: string) => ({
    id,
    label: item.get(id)?.label ?? pageById(id)?.label ?? id,
    icon: item.get(id)?.icon ?? 'circle',
  });

  // The server decides the pages (member-app-config resolvePages).
  const tabs = input.app.tabs.filter(show).map(asItem);
  const drawer = input.app.drawer.filter(show).map(asItem);
  const landingId = input.app.landingPage;
  const landingLabel =
    landingId === 'none' ? 'an empty page' : asItem(landingId).label;
  const can = (sections: string[]) =>
    [...input.app.tabs, ...input.app.drawer].some((id) =>
      sections.includes(id),
    );

  const calls = input.app.captureCalls;
  const permissionsAsked = [
    'Notifications',
    ...(calls
      ? ['Phone & call log', 'Microphone', 'Storage (recordings)', 'Battery: no limits']
      : []),
  ];

  const firstOpen: PreviewStep[] = [
    {
      id: 'permissions',
      title: 'Asks for permissions',
      detail: permissionsAsked.join(' · '),
    },
  ];
  if (input.app.onboardingTour) {
    const steps = [
      'Welcome',
      'Profile photo',
      'Notifications',
      ...(calls ? ['Call recordings'] : []),
      ...(can(['inbox']) ? ['Inbox tour'] : []),
      ...(input.app.dailyTarget ? ['Daily target'] : []),
    ];
    firstOpen.push({ id: 'tour', title: 'Short tour', detail: steps.join(' → ') });
  }
  if (input.app.healthGate) {
    firstOpen.push({
      id: 'health-gate',
      title: 'Phone health check',
      detail: 'Must pass call-log and recording checks before work starts',
    });
  }
  firstOpen.push({
    id: 'landing',
    title: `Opens on ${landingLabel}`,
    detail: tabs.length
      ? `Bottom tabs: ${tabs.map((t) => t.label).join(', ')}`
      : 'No bottom tabs — pages are in the side menu',
  });

  const everyDay: PreviewStep[] = [];
  if (input.app.dailyTarget) {
    everyDay.push({
      id: 'daily-target',
      title: '"Target yourself" popup',
      detail: 'Once a day: calls and tasks for today (cannot be skipped)',
    });
  }
  everyDay.push(
    calls
      ? {
          id: 'calls',
          title: 'Calls captured',
          detail: input.app.canChangeCallSync
            ? 'Call log and recordings upload to Leadhood (member can switch it off)'
            : 'Call log and recordings upload to Leadhood',
        }
      : {
          id: 'calls',
          title: 'Calls not captured',
          detail: 'No call log, no recordings, no call permissions',
        },
  );
  if (input.app.healthGate) {
    everyDay.push({
      id: 'health-recheck',
      title: 'Health re-checks',
      detail: 'If a check breaks, the phone is held until it is fixed',
    });
  }

  return {
    landing: { id: landingId, label: landingLabel },
    tabs,
    drawer,
    firstOpen,
    everyDay,
    permissionsAsked,
    cards: {
      inbox: INBOX_CARD_FIELDS.filter((f) => input.app.inboxCard.includes(f.id)).map(
        (f) => f.label,
      ),
      tasks: input.app.tasks.kinds.map((kind) => ({
        kind,
        parts: TASK_CARD_FIELDS.filter((f) =>
          (input.app.tasksCard[kind] ?? []).includes(f.id),
        ).map((f) => f.label),
      })),
    },
  };
}
