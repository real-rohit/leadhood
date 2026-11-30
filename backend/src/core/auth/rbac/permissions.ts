export enum Permission {
  // Team Management
  MANAGE_TEAM = 'manage_team',
  INVITE_USERS = 'invite_users',
  SUSPEND_USERS = 'suspend_users',

  // Organization Settings
  MANAGE_SETTINGS = 'manage_settings',
  MANAGE_BILLING = 'manage_billing',

  // Features
  READ_INBOX = 'read_inbox',
  WRITE_INBOX = 'write_inbox',
  MANAGE_WORKFLOWS = 'manage_workflows',
  READ_ANALYTICS = 'read_analytics',
  MANAGE_PRODUCTS = 'manage_products',
  READ_PRODUCTS = 'read_products',
  MANAGE_MARKETING = 'manage_marketing',
  MANAGE_LEADS = 'manage_leads',
  MANAGE_OPERATIONS = 'manage_operations',
  VIEW_OPERATIONS = 'view_operations',
  SUBMIT_OPERATIONS = 'submit_operations',
  ASSIGN_OPERATIONS = 'assign_operations',
  USE_VASTU = 'use_vastu',
}

export const RolePermissions: Record<string, Permission[]> = {
  super_admin: Object.values(Permission),
  owner: Object.values(Permission),
  admin: [
    Permission.MANAGE_TEAM,
    Permission.INVITE_USERS,
    Permission.SUSPEND_USERS,
    Permission.MANAGE_SETTINGS,
    Permission.READ_INBOX,
    Permission.WRITE_INBOX,
    Permission.MANAGE_WORKFLOWS,
    Permission.READ_ANALYTICS,
    Permission.MANAGE_PRODUCTS,
    Permission.READ_PRODUCTS,
    Permission.MANAGE_MARKETING,
    Permission.MANAGE_LEADS,
    Permission.MANAGE_OPERATIONS,
    Permission.VIEW_OPERATIONS,
    Permission.SUBMIT_OPERATIONS,
    Permission.ASSIGN_OPERATIONS,
    Permission.USE_VASTU,
  ],
  // Product and marketing uploads are not part of the manager role; the owner
  // or an admin grants them per member (see GRANTABLE_PERMISSIONS).
  manager: [
    Permission.READ_INBOX,
    Permission.WRITE_INBOX,
    Permission.MANAGE_WORKFLOWS,
    Permission.READ_ANALYTICS,
    Permission.READ_PRODUCTS,
    Permission.MANAGE_LEADS,
    Permission.VIEW_OPERATIONS,
    Permission.SUBMIT_OPERATIONS,
    Permission.ASSIGN_OPERATIONS,
    Permission.USE_VASTU,
  ],
  // Agents get read-only product access (to attach/reference products on their
  // leads) but cannot manage products, catalogs, or categories.
  // Ops floor workers use agent + submit/view for My Work queues.
  agent: [
    Permission.READ_INBOX,
    Permission.WRITE_INBOX,
    Permission.MANAGE_LEADS,
    Permission.READ_PRODUCTS,
    Permission.VIEW_OPERATIONS,
    Permission.SUBMIT_OPERATIONS,
    Permission.USE_VASTU,
  ],
};

/**
 * Permissions the owner or an admin can switch on for one manager or agent,
 * stored in organization_memberships.permissions. Owner and admin always have
 * them through their role.
 */
export const GRANTABLE_PERMISSIONS = [
  Permission.MANAGE_PRODUCTS,
  Permission.MANAGE_MARKETING,
] as const;

const GRANTABLE_SET = new Set<string>(GRANTABLE_PERMISSIONS);

/** Keeps only known grantable permissions, deduplicated, in catalog order. */
export function normalizeGrantedPermissions(input: unknown): Permission[] {
  if (!Array.isArray(input)) return [];
  const wanted = new Set(input.map((p) => String(p)));
  return GRANTABLE_PERMISSIONS.filter((p) => wanted.has(p) && GRANTABLE_SET.has(p));
}

/** Role permissions plus any per-member grants. Owner and super admin get everything. */
export function effectivePermissions(
  role: string | null | undefined,
  granted?: unknown,
): Permission[] {
  if (!role) return [];
  if (role === 'owner' || role === 'super_admin') return Object.values(Permission);
  const base = RolePermissions[role as keyof typeof RolePermissions] || [];
  const extra = normalizeGrantedPermissions(granted);
  return [...new Set([...base, ...extra])];
}

export function hasEffectivePermission(
  role: string | null | undefined,
  granted: unknown,
  permission: Permission,
): boolean {
  return effectivePermissions(role, granted).includes(permission);
}
