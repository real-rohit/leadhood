'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { errorMessage } from './format';
import type { SubscriptionUpdate, UserStatus } from './types';

/** Console queries that show org / people data (mobile-app cards keep their own keys). */
const ADMIN_DATA_KEYS = new Set([
  'admin-overview',
  'admin-organizations',
  'admin-organization',
  'admin-users',
  'admin-org-members',
  'admin-user-search',
]);

/** Refresh every console list after a change; cheap, and keeps all pages consistent. */
export function useInvalidateAdmin() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === 'string' && ADMIN_DATA_KEYS.has(q.queryKey[0]),
      }),
    [queryClient],
  );
}

/** Enter a tenant's dashboard as the superadmin (verifies the org context first). */
export function useOpenTenant() {
  const router = useRouter();
  const [openingId, setOpeningId] = useState<string | null>(null);

  const open = useCallback(
    async (orgId: string) => {
      setOpeningId(orgId);
      try {
        await useAuthStore.getState().checkAuth({ organizationId: orgId });
        const { isAuthenticated, userProfile } = useAuthStore.getState();
        if (!isAuthenticated || userProfile?.organizationId !== orgId) {
          notifications.show({
            color: 'danger',
            title: 'Could not open tenant',
            message: 'Could not open this tenant. Please try again.',
          });
          return;
        }
        // Drop the console's cached queries and re-handshake the socket for this org.
        resetOrgScopedClientState();
        router.push('/dashboard');
      } finally {
        setOpeningId(null);
      }
    },
    [router],
  );

  return { open, openingId };
}

/** POST /admin/organizations/:id/subscription */
export function useSubscriptionMutation() {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: SubscriptionUpdate; successMessage?: string }) =>
      api.post(`/admin/organizations/${id}/subscription`, body),
    onSuccess: (_res, vars) => {
      notifications.show({
        color: 'success',
        title: 'Subscription updated',
        message: vars.successMessage ?? 'The organization subscription was saved.',
      });
      void invalidate();
    },
    onError: (err) => {
      notifications.show({
        color: 'danger',
        title: 'Could not update subscription',
        message: errorMessage(err, 'Failed to update subscription'),
      });
    },
  });
}

/** POST /admin/users/:id/status */
export function useUserStatusMutation(onDone?: () => void) {
  const invalidate = useInvalidateAdmin();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: UserStatus; label: string }) =>
      api.post(`/admin/users/${id}/status`, { status }),
    onSuccess: (_res, vars) => {
      notifications.show({
        color: 'success',
        title: vars.status === 'suspended' ? 'Login suspended' : 'Login reactivated',
        message:
          vars.status === 'suspended'
            ? `${vars.label} can no longer sign in. Their sessions were revoked.`
            : `${vars.label} can sign in again.`,
      });
      void invalidate();
      onDone?.();
    },
    onError: (err) => {
      notifications.show({
        color: 'danger',
        title: 'Could not change status',
        message: errorMessage(err, 'Failed to change the login status'),
      });
    },
  });
}
