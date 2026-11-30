/**
 * Dashboard icons: a small fixed set of theme icons (Tabler names; the web and the app map each
 * name to their own icon). A dashboard keeps its chosen `icon`; one without an icon gets it from a
 * leading emoji in its name ("🏭 Block Arrival" → building-factory), else the default.
 */
export const DASHBOARD_ICONS = [
  'chart-pie',
  'chart-bar',
  'chart-line',
  'chart-donut',
  'trending-up',
  'layout-dashboard',
  'building-factory',
  'building-store',
  'building',
  'home',
  'phone',
  'message-circle',
  'brand-whatsapp',
  'brand-instagram',
  'speakerphone',
  'users',
  'user',
  'heart-handshake',
  'crown',
  'star',
  'trophy',
  'target',
  'truck',
  'package',
  'stack-2',
  'flask',
  'tool',
  'shopping-cart',
  'coins',
  'receipt',
  'calendar',
  'clock',
  'clipboard-list',
  'checklist',
  'file-text',
  'search',
  'bell',
  'camera',
  'bolt',
  'flame',
  'rocket',
  'bulb',
  'map-pin',
  'world',
  'school',
  'settings',
] as const;

export type DashboardIcon = (typeof DASHBOARD_ICONS)[number];

export const DEFAULT_DASHBOARD_ICON: DashboardIcon = 'chart-pie';

const ICON_SET = new Set<string>(DASHBOARD_ICONS);

export function isDashboardIcon(v: unknown): v is DashboardIcon {
  return typeof v === 'string' && ICON_SET.has(v);
}

/** First code point of a leading emoji → theme icon. */
const EMOJI_ICON: Record<string, DashboardIcon> = {
  '🏭': 'building-factory',
  '🏗': 'building-factory',
  '🏢': 'building',
  '🏬': 'building-store',
  '🏪': 'building-store',
  '🏠': 'home',
  '🏡': 'home',
  '📞': 'phone',
  '☎': 'phone',
  '📱': 'phone',
  '📲': 'phone',
  '💬': 'message-circle',
  '🗨': 'message-circle',
  '📣': 'speakerphone',
  '📢': 'speakerphone',
  '👥': 'users',
  '👤': 'user',
  '🧑': 'user',
  '🤝': 'heart-handshake',
  '👑': 'crown',
  '⭐': 'star',
  '🌟': 'star',
  '✨': 'star',
  '🏆': 'trophy',
  '🥇': 'trophy',
  '🎯': 'target',
  '📊': 'chart-bar',
  '📈': 'chart-line',
  '📉': 'chart-line',
  '🚚': 'truck',
  '🚛': 'truck',
  '📦': 'package',
  '🪨': 'stack-2',
  '🧱': 'stack-2',
  '🧪': 'flask',
  '⚗': 'flask',
  '🛠': 'tool',
  '🔧': 'tool',
  '🔨': 'tool',
  '🛒': 'shopping-cart',
  '💰': 'coins',
  '💵': 'coins',
  '💸': 'coins',
  '🧾': 'receipt',
  '📅': 'calendar',
  '🗓': 'calendar',
  '📆': 'calendar',
  '⏰': 'clock',
  '⏱': 'clock',
  '🕐': 'clock',
  '📋': 'clipboard-list',
  '📝': 'clipboard-list',
  '✅': 'checklist',
  '☑': 'checklist',
  '📄': 'file-text',
  '📃': 'file-text',
  '🔍': 'search',
  '🔎': 'search',
  '🔔': 'bell',
  '📷': 'camera',
  '📸': 'camera',
  '⚡': 'bolt',
  '🔥': 'flame',
  '🚀': 'rocket',
  '💡': 'bulb',
  '📍': 'map-pin',
  '🗺': 'map-pin',
  '🌐': 'world',
  '🌍': 'world',
  '🎓': 'school',
  '⚙': 'settings',
};

/** Leading emoji (with skin tones, variation selectors and ZWJ joins) and the space after them. */
const LEADING_EMOJI =
  /^\s*(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|⃣|\p{Emoji_Modifier}|‍\p{Extended_Pictographic})*\s*)+/u;

/** Name without its leading emoji (unchanged when that would leave nothing). */
export function stripLeadingEmoji(name: string): string {
  const rest = name.replace(LEADING_EMOJI, '').trim();
  return rest || name.trim();
}

/** What the sidebar / list / app show: the icon and the name without a leading emoji. */
export function dashboardDisplay(row: { name: string; icon?: string | null }) {
  const match = row.name.match(LEADING_EMOJI);
  let fromEmoji: DashboardIcon | undefined;
  if (match) {
    for (const ch of match[0]) {
      const hit = EMOJI_ICON[ch];
      if (hit) {
        fromEmoji = hit;
        break;
      }
    }
  }
  return {
    displayName: stripLeadingEmoji(row.name),
    displayIcon: isDashboardIcon(row.icon)
      ? row.icon
      : (fromEmoji ?? DEFAULT_DASHBOARD_ICON),
  };
}
