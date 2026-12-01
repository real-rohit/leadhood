'use client';

import { Badge, Group } from '@mantine/core';
import type { LeadFieldRole, LeadFieldRoleValues } from '@/services/lead-fields.service';

const ROLE_ICON: Partial<Record<LeadFieldRole, string>> = {
  city: '📍',
  state: '📍',
  country: '🌐',
  material: '🪨',
  quantity: '📐',
  budget: '💰',
  timeline: '⏳',
  project_type: '🏗️',
};

const DEFAULT_ROLES: LeadFieldRole[] = ['city', 'material', 'quantity', 'timeline'];

/** "Budget: 2L" style text for one role value, or null when the lead has none. */
export function leadRoleText(roles: LeadFieldRoleValues | undefined, role: LeadFieldRole): string | null {
  const v = roles?.[role];
  return v?.value ? `${v.label}: ${v.value}` : null;
}

/** Role values as plain chip data ("📍 Jaipur" + "City: Jaipur") for single-line card chips. */
export function leadRoleChipItems(
  roles: LeadFieldRoleValues | undefined,
  show: LeadFieldRole[] = DEFAULT_ROLES,
): { role: LeadFieldRole; label: string; title: string }[] {
  return show
    .map((role) => ({ role, v: roles?.[role] }))
    .filter((x): x is { role: LeadFieldRole; v: NonNullable<typeof x.v> } => !!x.v?.value)
    .map(({ role, v }) => ({
      role,
      label: `${ROLE_ICON[role] ? `${ROLE_ICON[role]} ` : ''}${v.value}`,
      title: `${v.label}: ${v.value}`,
    }));
}

/**
 * Compact chips for a lead's role fields (city, material, quantity, timeline, …) from the list
 * endpoints' `fieldRoles`, labelled with the org's own field names.
 */
export function LeadFieldRoleChips({
  roles,
  show = DEFAULT_ROLES,
  size = 'xs',
}: {
  roles: LeadFieldRoleValues | undefined;
  show?: LeadFieldRole[];
  size?: 'xs' | 'sm';
}) {
  const items = show
    .map((role) => ({ role, v: roles?.[role] }))
    .filter((x): x is { role: LeadFieldRole; v: NonNullable<typeof x.v> } => !!x.v?.value);
  if (!items.length) return null;
  return (
    <Group gap={4} wrap="wrap">
      {items.map(({ role, v }) => (
        <Badge
          key={role}
          size={size}
          variant="light"
          color="neutral"
          title={`${v.label}: ${v.value}`}
          style={{ textTransform: 'none', fontWeight: 500, maxWidth: '100%' }}
        >
          {ROLE_ICON[role] ? `${ROLE_ICON[role]} ` : ''}
          {v.value}
        </Badge>
      ))}
    </Group>
  );
}
