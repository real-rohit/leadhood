'use client';

import React from 'react';
import {
  IconBell,
  IconBolt,
  IconBox,
  IconCalendar,
  IconCamera,
  IconChartBar,
  IconCheck,
  IconClock,
  IconCoinRupee,
  IconFileText,
  IconFlag,
  IconHome,
  IconLink,
  IconList,
  IconMessage,
  IconPhone,
  IconPlayerPlay,
  IconPlus,
  IconShoppingCart,
  IconStar,
  IconTool,
  IconTruck,
  IconUser,
  IconUsers,
} from '@tabler/icons-react';

/** Same icon names as the backend list and the app (action-buttons.util.ts). */
export const BUTTON_ICON_COMPONENTS: Record<string, React.ComponentType<{ size?: number; stroke?: number }>> = {
  plus: IconPlus,
  form: IconFileText,
  play: IconPlayerPlay,
  bolt: IconBolt,
  truck: IconTruck,
  box: IconBox,
  cart: IconShoppingCart,
  check: IconCheck,
  clock: IconClock,
  calendar: IconCalendar,
  user: IconUser,
  users: IconUsers,
  bell: IconBell,
  message: IconMessage,
  phone: IconPhone,
  camera: IconCamera,
  list: IconList,
  chart: IconChartBar,
  link: IconLink,
  flag: IconFlag,
  star: IconStar,
  tool: IconTool,
  money: IconCoinRupee,
  home: IconHome,
};

/** Icon when the owner picked none: by what the first action does. */
const BY_ACTION: Record<string, string> = {
  open_form: 'plus',
  start_chain: 'play',
  quick_entry: 'bolt',
  open_page: 'list',
  open_link: 'link',
  give_task: 'user',
  notify: 'bell',
};

export function ButtonIcon({ name, fallback, size = 16 }: { name?: string | null; fallback?: string; size?: number }) {
  const Icon = BUTTON_ICON_COMPONENTS[name ?? ''] ?? BUTTON_ICON_COMPONENTS[BY_ACTION[fallback ?? ''] ?? 'plus'];
  return <Icon size={size} stroke={1.6} />;
}

/** Owner colour name → theme colour (gray stays quiet). */
export function buttonColor(color?: string | null): string | undefined {
  if (!color) return undefined;
  return color === 'gray' ? 'gray' : color;
}
