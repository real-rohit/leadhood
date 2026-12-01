import type { AppKey, AppT } from '@/i18n/app';

type T = AppT;

/** Area name in the member's language (keys webPlatform.area.<areaKey>); unknown keys fall back to the key. */
export function areaLabel(t: T, area: string): string {
  const key = `webPlatform.area.${area}` as AppKey;
  const text = t(key);
  return text === key ? area : text;
}

export const AREA_GROUPS = ['ai', 'sales', 'nurture', 'messaging', 'catalog', 'operations', 'team'] as const;

export function groupLabel(t: T, group: string): string {
  return t(`webPlatform.group.${group}` as AppKey);
}
