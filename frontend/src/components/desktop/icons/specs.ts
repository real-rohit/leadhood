/**
 * Which tile colour and which symbol every Desktop app gets. One hue family is shared by at most a
 * handful of apps, and the dock pins (DEFAULT_PINS) never put two neighbours in one family:
 * agent navy · dashboard gold · leads denim · inbox jade · tasks terracotta · followups sea ·
 * calendar brick · products olive · Apps light stone · All windows slate · settings brass.
 */
import type { PaletteRamp } from '@/theme/tokens.generated';

/** Tile material: a palette ramp, or one of the two neutral stone tiles (light / slate). */
export type TileHue = Exclude<PaletteRamp, 'stone'> | 'stoneLight' | 'slate';

export type ArtSpec = { hue: TileHue; sym: string };

const s = (hue: TileHue, sym: string): ArtSpec => ({ hue, sym });

export const ART: Record<string, ArtSpec> = {
  // fixed dock tiles
  agent: s('navy', 'agent'),
  launchpad: s('stoneLight', 'launchpad'),
  mission: s('slate', 'mission'),
  dock: s('stoneLight', 'dock'),
  window: s('slate', 'window'),
  settings: s('brass', 'gear'),
  profile: s('brass', 'profile'),
  // main
  dashboard: s('gold', 'gauge'),
  'custom-dashboards': s('navy', 'tiles'),
  'custom-dashboard': s('navy', 'disc'),
  onboarding: s('stoneLight', 'rocket'),
  portfolio: s('slate', 'briefcase'),
  inbox: s('jade', 'bubble'),
  mail: s('denim', 'envelope'),
  'whatsapp-groups': s('jade', 'bubbles'),
  escalations: s('brick', 'bell'),
  tasks: s('terracotta', 'checklist'),
  enquiries: s('terracotta', 'clipboard'),
  leads: s('denim', 'cards'),
  proformas: s('brass', 'invoice'),
  'packing-lists': s('stoneLight', 'box'),
  customers: s('rose', 'customer'),
  sales: s('gold', 'receipt'),
  vendors: s('olive', 'truck'),
  trading: s('ochre', 'handoff'),
  'web-capture': s('sea', 'tray'),
  'browser-hands': s('slate', 'pointer'),
  followups: s('sea', 'clock'),
  calendar: s('brick', 'calendar'),
  broadcasts: s('gold', 'megaphone'),
  'email-marketing': s('sea', 'plane'),
  'photo-gallery': s('rose', 'photos'),
  'app-usage': s('ochre', 'linechart'),
  'team-app': s('ochre', 'people'),
  'meta-ads': s('brick', 'target'),
  products: s('olive', 'slab'),
  catalogs: s('olive', 'book'),
  'catalog-analytics': s('gold', 'pie'),
  categories: s('olive', 'shapes'),
  marketing: s('terracotta', 'clapper'),
  social: s('rose', 'like'),
  website: s('denim', 'globe'),
  blog: s('ink', 'pen'),
  pitches: s('rose', 'easel'),
  tenants: s('navy', 'store'),
  'support-desk': s('brick', 'wrench'),
  // Super Admin (Platform Control) dock
  'platform-control': s('ink', 'sliders'),
  'platform-tenants': s('denim', 'store'),
  'platform-templates': s('sea', 'tiles'),
  'platform-ai': s('navy', 'robot'),
  'platform-onboarding': s('jade', 'rocket'),
  'tenants-usage': s('gold', 'bars'),
  'website-analytics': s('sea', 'linechart'),
  colony: s('ink', 'houses'),
  vastu: s('ochre', 'compass'),
  // automation
  'ai-orchestration': s('navy', 'nodes'),
  approvals: s('brass', 'shield'),
  'segment-review': s('rose', 'magnifier'),
  playground: s('navy', 'flask'),
  'ai-metrics': s('ink', 'robot'),
  'ai-tuneup': s('denim', 'wrench'),
  'ai-tests': s('denim', 'flask'),
  'ai-training': s('navy', 'book'),
  'ai-compare': s('denim', 'eye'),
  // operations
  'ops-planning': s('sea', 'kanban'),
  'ops-kaam-do': s('terracotta', 'handoff'),
  'ops-follow-up': s('jade', 'hourglass'),
  'ops-forms': s('ochre', 'form'),
  'ops-ek-nazar': s('gold', 'eye'),
  'ops-records': s('denim', 'table'),
  'ops-stock': s('brass', 'blocks'),
  'ops-workflows': s('slate', 'hammer'),
  'ops-masters': s('stoneLight', 'index'),
  'ops-buttons': s('brick', 'button'),
  'ops-people': s('olive', 'people'),
  'ops-settings': s('ink', 'sliders'),
};

/**
 * A custom dashboard's tile colour from its display icon, so a stack of many dashboards reads at a
 * glance (factory, calling, money, AI / bots, leads, team) instead of one navy family.
 */
const DASHBOARD_HUES: [RegExp, TileHue][] = [
  [/factory|building|truck|package|box|bolt|tool/, 'ochre'],
  [/phone|call|headset|microphone/, 'jade'],
  [/coin|cash|currency|rupee|receipt|shopping|cart/, 'gold'],
  [/robot|target|sparkles|brain|message|bubble/, 'denim'],
  [/speakerphone|search|chart-bar|trending|funnel/, 'sea'],
  [/users|user|heart|handshake|crown|star|trophy/, 'rose'],
  [/clipboard|list|check|calendar/, 'terracotta'],
];
export function dashboardHue(icon: string | null | undefined): TileHue {
  const name = String(icon || '').toLowerCase();
  return DASHBOARD_HUES.find(([re]) => re.test(name))?.[1] ?? ART['custom-dashboard'].hue;
}

/** The art for an app id (custom dashboards: the disc symbol, coloured by their icon when given). */
export function artFor(id: string, dashboardIcon?: string | null): ArtSpec {
  if (ART[id]) return ART[id];
  if (id.startsWith('custom-dashboard-')) return s(dashboardHue(dashboardIcon), ART['custom-dashboard'].sym);
  return ART.window;
}
