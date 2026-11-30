import { useMemo } from 'react';
import {
  Permission,
  RolePermissions,
  grantedUploadPermissions,
} from '../utils/permissions';
import { useAuthStore } from '@/store/auth.store';
import { canOpenSection, isNavRestricted } from '@/utils/nav-sections';

export const usePermissions = () => {
  const { userProfile } = useAuthStore();
  const role = userProfile?.role;
  const isSuperAdmin = userProfile?.isSuperAdmin ?? false;
  const isDefaultEscalationAgent =
    userProfile?.isDefaultEscalationAgent ?? false;
  const isSourcingAgent = userProfile?.isSourcingAgent ?? false;
  const allowedNavSections = userProfile?.allowedNavSections ?? null;
  const grantedPermissions = userProfile?.grantedPermissions;

  const hasPermission = useMemo(() => {
    return (permission: Permission) => {
      if (isSuperAdmin) return true;
      if (!role) return false;
      if (role === 'owner') return true;

      const permissions = RolePermissions[role] || [];
      if (permissions.includes(permission)) return true;
      // Per-member upload grants (products / marketing) set on the Team page.
      return grantedUploadPermissions(grantedPermissions).includes(permission);
    };
  }, [role, isSuperAdmin, grantedPermissions]);

  const hasAnyPermission = useMemo(() => {
    return (permissions: Permission[]) => {
      return permissions.some(hasPermission);
    };
  }, [hasPermission]);

  const hasAllPermissions = useMemo(() => {
    return (permissions: Permission[]) => {
      return permissions.every(hasPermission);
    };
  }, [hasPermission]);

  // Non-agents (owner/admin/manager) can always reassign. Agents cannot, unless
  // they are in the org's escalation agent pool.
  const canReassign =
    isSuperAdmin || role !== 'agent' || isDefaultEscalationAgent;

  // Only owner / admin can add new tags; everyone else picks from the org tag list.
  const canCreateTags = isSuperAdmin || role === 'owner' || role === 'admin';

  const canNav = useMemo(() => {
    return (sectionId: string) => canOpenSection(role, allowedNavSections, sectionId);
  }, [role, allowedNavSections]);

  return {
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    userRole: role,
    isAgent: role === 'agent',
    isSuperAdmin,
    isDefaultEscalationAgent,
    isSourcingAgent,
    allowedNavSections,
    navRestricted: isNavRestricted(allowedNavSections),
    canNav,
    canReassign,
    canCreateTags,
  };
};
