import { BadRequestException } from '@nestjs/common';

/** Sidebar / drawer sections that can be allowed per member. Keep in sync with frontend/src/utils/nav-sections.ts */
export const NAV_SECTION_IDS = [
  'dashboard',
  'inbox',
  'whatsapp-groups',
  'escalations',
  'tasks',
  'my-work',
  'enquiries',
  'leads',
  'packing-lists',
  'customers',
  'vendors',
  'web-capture',
  'followups',
  'calendar',
  'photo-gallery',
  'agent-reports',
  'calls',
  'meta-ads',
  'products',
  'catalogs',
  'catalog-analytics',
  'categories',
  'marketing',
  'social',
  'website',
  'automation',
  'operations',
  'custom-dashboards',
  'vastu',
  'pitches',
  'colony',
  'settings',
  // Always open; kept alone for a member given no pages (an empty list means everything).
  'notifications',
] as const;

export type NavSectionId = (typeof NAV_SECTION_IDS)[number];

const ID_SET = new Set<string>(NAV_SECTION_IDS);

/**
 * null = unrestricted (role-based nav).
 * A partial list = whitelist. Empty / full catalog also stores as null
 * so newly added sections appear automatically.
 */
export function normalizeAllowedNavSections(input: unknown): string[] | null {
  if (input === null) return null;
  if (!Array.isArray(input)) {
    throw new BadRequestException('allowedNavSections must be an array or null');
  }

  const unique = [...new Set(input.map((id) => String(id)))];
  const invalid = unique.filter((id) => !ID_SET.has(id));
  if (invalid.length) {
    throw new BadRequestException(
      `Unknown nav sections: ${invalid.join(', ')}`,
    );
  }

  if (unique.length === 0 || unique.length === NAV_SECTION_IDS.length) {
    return null;
  }

  return unique;
}
