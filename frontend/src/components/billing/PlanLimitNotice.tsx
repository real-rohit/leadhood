'use client';

import { Alert, Anchor, Text } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';

export type PlanLimitsInfo = {
  limits: { plan: string; users: number | null; whatsappNumbers: number | null };
  usage: { users: number; pendingInvites: number; whatsappNumbers: number };
  canAddUser: boolean;
  canAddWhatsappNumber: boolean;
};

/** Users and WhatsApp numbers the plan allows; Add buttons are greyed out when it is full. */
export function usePlanLimits() {
  return useQuery({
    queryKey: ['plan-limits'],
    queryFn: () => api.get<PlanLimitsInfo>('/plan-limits'),
    staleTime: 30_000,
  });
}

/** "Your plan allows N … Upgrade to add more", with the Plan & Billing link for the owner. */
export function PlanLimitNotice({ kind, info }: { kind: 'users' | 'whatsappNumbers'; info?: PlanLimitsInfo }) {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  if (!info) return null;
  const full = kind === 'users' ? !info.canAddUser : !info.canAddWhatsappNumber;
  const max = kind === 'users' ? info.limits.users : info.limits.whatsappNumbers;
  if (!full || max == null) return null;
  return (
    <Alert color="caution" icon={<IconLock size={16} />}>
      <Text size="sm">
        {t(kind === 'users' ? 'webSettings.billing.limitUsers' : 'webSettings.billing.limitNumbers', { n: max })}{' '}
        {hasPermission(Permission.MANAGE_BILLING) ? (
          <Anchor component={Link} href="/dashboard/settings/billing" fw={600}>
            {t('webSettings.billing.upgradeToAdd')}
          </Anchor>
        ) : (
          t('webSettings.billing.askOwnerToUpgrade')
        )}
      </Text>
    </Alert>
  );
}
