'use client';

import Link from 'next/link';
import { Badge, Button, NavLink, type NavLinkProps } from '@mantine/core';
import { IconBuildingStore } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { tenantsService } from '@/services/tenants.service';

/** Same key as the Tenants page's open-requests list, so both share one fetch. */
const OPEN_REQUESTS_KEY = ['tenants', 'requests', 'open'];

/** Open "Contact Leadhood" requests (null while loading or when the desk is not reachable). */
export function useOpenTenantRequests(): number | null {
  const q = useQuery({
    queryKey: OPEN_REQUESTS_KEY,
    queryFn: () => tenantsService.requests('open'),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  // A malformed answer (proxy page, older server) must not take the whole console down.
  return Array.isArray(q.data?.requests) ? q.data.requests.length : null;
}

function CountBadge({ count }: { count: number | null }) {
  if (!count) return null;
  return (
    <Badge size="sm" color="danger" variant="filled" circle={count < 10}>
      {count > 99 ? '99+' : count}
    </Badge>
  );
}

/** System Console side menu: Leadhood Tenants (lives in the tenant dashboard). */
export function TenantsNavLink({ styles }: { styles?: NavLinkProps['styles'] }) {
  const { t } = useT();
  const count = useOpenTenantRequests();
  return (
    <NavLink
      component={Link}
      href="/dashboard/tenants"
      label={t('webTenants.console.nav')}
      description={count ? t('webTenants.console.openRequests', { count }) : undefined}
      leftSection={<IconBuildingStore size={18} stroke={1.6} />}
      rightSection={<CountBadge count={count} />}
      styles={styles}
    />
  );
}

/** System Console overview header: button to the Tenants page with the open-requests count. */
export function TenantsButton() {
  const { t } = useT();
  const count = useOpenTenantRequests();
  return (
    <Button
      component={Link}
      href="/dashboard/tenants"
      variant="light"
      size="sm"
      leftSection={<IconBuildingStore size={16} />}
      rightSection={<CountBadge count={count} />}
      title={t('webTenants.console.hint')}
    >
      {t('webTenants.console.button')}
    </Button>
  );
}
