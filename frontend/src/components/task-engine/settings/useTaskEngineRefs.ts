'use client';

import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { OpsFormsService } from '@/services/operations.service';
import { TaskEngineService, type AccessArea, type MyAccess } from '@/services/task-engine.service';

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  whatsappNumber: string;
}

/** Org members with their WhatsApp number (for people pickers and "number missing"). */
export function useTeamMembers() {
  return useQuery<TeamMember[]>({
    queryKey: ['task-engine-team'],
    queryFn: async () => {
      const res = await api.get<any>('/organizations/members');
      const rows: any[] = Array.isArray(res) ? res : res?.members || res?.data || [];
      return rows
        .map((m) => ({
          id: m.userId || m.id,
          name: m.name || m.email || 'Member',
          role: m.role || 'agent',
          whatsappNumber: String(m.whatsappNumber || '').trim(),
        }))
        .filter((m) => m.id)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    staleTime: 60_000,
  });
}

export function useOpsForms() {
  return useQuery({
    queryKey: ['ops-forms'],
    queryFn: () => OpsFormsService.listForms(),
    staleTime: 60_000,
  });
}

export const memberOptions = (members: TeamMember[] | undefined) =>
  (members ?? []).map((m) => ({ value: m.id, label: m.name }));

export const MY_ACCESS_KEY = ['task-engine-access-me'];

/**
 * What I may do (Settings → Permissions). `can(area)` is false while loading,
 * so edit buttons appear only once the server said yes.
 */
export function useMyAccess(enabled = true) {
  const q = useQuery<MyAccess>({
    queryKey: MY_ACCESS_KEY,
    queryFn: () => TaskEngineService.myAccess(),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
  return {
    ...q,
    isOwner: q.data?.isOwner ?? false,
    can: (area: AccessArea) => q.data?.areas?.[area] ?? false,
  };
}
