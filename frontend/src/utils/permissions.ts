export enum Permission {
  MANAGE_TEAM = 'manage_team',
  INVITE_USERS = 'invite_users',
  SUSPEND_USERS = 'suspend_users',
  MANAGE_SETTINGS = 'manage_settings',
  MANAGE_BILLING = 'manage_billing',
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
  // Product and marketing uploads are granted per member (GRANTABLE_PERMISSIONS).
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
  // Agents get read-only product access; managing products/catalogs/categories
  // requires manage_products. Ops floor workers get view+submit for queues.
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
 * Upload rights the owner or an admin can switch on for one manager or agent.
 * Owner and admin always have them. Keep in sync with backend rbac/permissions.ts.
 */
export const GRANTABLE_PERMISSIONS = [
  {
    id: Permission.MANAGE_PRODUCTS,
    label: 'Products',
    description: 'Add, edit and upload photos to products, catalogues and categories',
  },
  {
    id: Permission.MANAGE_MARKETING,
    label: 'Marketing materials',
    description: 'Upload, edit and delete marketing materials',
  },
] as const;

const GRANTABLE_IDS = new Set<string>(GRANTABLE_PERMISSIONS.map((p) => p.id));

export function grantedUploadPermissions(input: unknown): Permission[] {
  if (!Array.isArray(input)) return [];
  return GRANTABLE_PERMISSIONS.map((p) => p.id).filter(
    (id) => input.includes(id) && GRANTABLE_IDS.has(id),
  );
}
