'use client';

import { useAppBranding } from '@/components/branding/AppBranding';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Group,
  Loader,
  Menu,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconBuildingStore,
  IconCheck,
  IconChevronDown,
  IconLayoutGrid,
  IconSearch,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useAuthStore, type OrganizationSummary } from '@/store/auth.store';
import { defaultPathForAllowedNav, isAllowedNavPath } from '@/utils/nav-sections';
import { useT } from '@/i18n/app';

/** Roles that see the portfolio (cross-org monitoring) for the orgs they hold them in. */
export const PORTFOLIO_ROLES = ['owner', 'admin'];

/** True when the user is owner/admin in at least one of their orgs. */
export function hasPortfolioAccess(orgs: OrganizationSummary[]): boolean {
  return orgs.some((org) => PORTFOLIO_ROLES.includes(String(org.role)));
}

const SEARCH_THRESHOLD = 6;

function roleColor(role: string): string {
  if (role === 'owner') return 'primary';
  if (role === 'admin') return 'caution';
  return 'neutral';
}

/**
 * Switch org hook shared by the switcher and the portfolio page: switches this
 * tab, lands on a page the new role may open, and reports failures.
 */
export function useSwitchOrganization() {
  const router = useRouter();
  const switchOrganization = useAuthStore((state) => state.switchOrganization);
  const { t } = useT();
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const switchTo = async (
    orgId: string,
    options?: { target?: string; push?: boolean },
  ): Promise<boolean> => {
    setSwitchingId(orgId);
    try {
      const profile = await switchOrganization(orgId);
      // The role and nav sections may differ in the new org: land on a page it allows.
      const allowedDefault = defaultPathForAllowedNav(profile?.allowedNavSections);
      const landing =
        options?.target && isAllowedNavPath(options.target, profile?.allowedNavSections)
          ? options.target
          : allowedDefault;
      if (options?.push) router.push(landing);
      else router.replace(landing);
      return true;
    } catch (err) {
      notifications.show({
        color: 'danger',
        title: t('webWork.shell.switchOrgFailed'),
        message: err instanceof Error ? err.message : t('app.tryAgain'),
      });
      return false;
    } finally {
      setSwitchingId(null);
    }
  };

  return { switchTo, switchingId };
}

interface OrgSwitcherProps {
  /** header: the pill in the top bar (owns the Ctrl/⌘+Shift+O shortcut). sidebar: the mobile drawer footer. */
  variant: 'header' | 'sidebar';
  /** Called after a pick (e.g. close the mobile drawer). */
  onNavigate?: () => void;
}

export function OrgSwitcher({ variant, onNavigate }: OrgSwitcherProps) {
  const router = useRouter();
  const userProfile = useAuthStore((state) => state.userProfile);
  const organizations = useAuthStore((state) => state.organizations);
  const organizationsLoading = useAuthStore((state) => state.organizationsLoading);
  const loadOrganizations = useAuthStore((state) => state.loadOrganizations);
  const { switchTo, switchingId } = useSwitchOrganization();
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  const [search, setSearch] = useState('');

  const currentOrgId = userProfile?.organizationId;
  const orgName = userProfile?.organizationName || 'Leadhood';
  // White-label CRM: a business's own app domain opens that one workspace (no switching there).
  const { branding: appBranding } = useAppBranding();
  const multiOrg = !appBranding && (userProfile?.organizationsCount ?? 0) > 1;

  // The list also feeds the sidebar's Portfolio entry: the header instance fetches
  // it once per org change (the drawer copy reuses the store).
  useEffect(() => {
    if (variant === 'header' && multiOrg) void loadOrganizations();
  }, [variant, multiOrg, currentOrgId, loadOrganizations]);

  useHotkeys(
    variant === 'header' && multiOrg
      ? [['mod+shift+O', () => setOpened((o) => !o)]]
      : [],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return organizations;
    return organizations.filter(
      (org) =>
        org.name.toLowerCase().includes(q) ||
        (org.slug ?? '').toLowerCase().includes(q),
    );
  }, [organizations, search]);

  if (!userProfile) return null;

  if (!multiOrg) {
    if (variant === 'sidebar') {
      return (
        <Text size="10px" c="dimmed" truncate="end">
          {orgName}
        </Text>
      );
    }
    return (
      <Text size="xs" fw={600} c="dimmed">
        <span style={{ color: 'var(--color-text-primary)' }}>{orgName}</span>
      </Text>
    );
  }

  const handleOpenChange = (next: boolean) => {
    setOpened(next);
    if (next) void loadOrganizations();
    else setSearch('');
  };

  const handlePick = async (org: OrganizationSummary) => {
    setOpened(false);
    if (org.id === currentOrgId) return;
    const ok = await switchTo(org.id);
    if (ok) onNavigate?.();
  };

  const showPortfolio = hasPortfolioAccess(organizations);

  return (
    <Menu
      opened={opened}
      onChange={handleOpenChange}
      shadow="md"
      width={300}
      position={variant === 'header' ? 'bottom-end' : 'top-start'}
      withinPortal
    >
      <Menu.Target>
        <UnstyledButton
          aria-label={`${t('webWork.shell.switchOrg')} (Ctrl/⌘+Shift+O)`}
          title={`${t('webWork.shell.switchOrg')} (Ctrl/⌘+Shift+O)`}
          style={{ minWidth: 0, maxWidth: '100%' }}
        >
          <Group gap={4} wrap="nowrap">
            {variant === 'header' ? (
              <Text size="xs" fw={600} truncate="end" style={{ color: 'var(--color-text-primary)', maxWidth: 220 }}>
                {orgName}
              </Text>
            ) : (
              <Text size="10px" c="dimmed" truncate="end">
                {orgName}
              </Text>
            )}
            {switchingId ? (
              <Loader size={10} />
            ) : (
              <IconChevronDown size={variant === 'header' ? 14 : 12} stroke={1.5} />
            )}
          </Group>
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown>
        <Menu.Label>{t('webWork.shell.yourOrgs')}</Menu.Label>
        {organizations.length > SEARCH_THRESHOLD && (
          <Menu.Search
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder={t('webWork.shell.searchOrgs')}
            leftSection={<IconSearch size={14} />}
            aria-label={t('webWork.shell.searchOrgs')}
          />
        )}
        <div style={{ maxHeight: 320, overflowY: 'auto' }}>
          {organizationsLoading && organizations.length === 0 ? (
            <Group justify="center" p="sm">
              <Loader size="xs" />
            </Group>
          ) : filtered.length === 0 ? (
            <Text size="xs" c="dimmed" p="sm">
              {t('webWork.shell.noOrgsFound')}
            </Text>
          ) : (
            filtered.map((org) => {
              const isCurrent = org.id === currentOrgId;
              const unread = org.unreadNotifications ?? 0;
              return (
                <Menu.Item
                  key={org.id}
                  onClick={() => void handlePick(org)}
                  disabled={Boolean(switchingId)}
                  leftSection={
                    isCurrent ? (
                      <IconCheck size={16} stroke={2} color="var(--mantine-color-primary-filled)" />
                    ) : (
                      <IconBuildingStore size={16} stroke={1.5} />
                    )
                  }
                  rightSection={
                    unread > 0 ? (
                      <Badge size="xs" color="danger" variant="filled" circle={unread < 10}>
                        {unread > 99 ? '99+' : unread}
                      </Badge>
                    ) : null
                  }
                >
                  <Group gap={6} wrap="nowrap">
                    <Text size="sm" fw={isCurrent ? 600 : 500} truncate="end" style={{ minWidth: 0, flex: 1 }}>
                      {org.name}
                    </Text>
                    <Badge size="xs" variant="light" color={roleColor(String(org.role))}>
                      {org.role}
                    </Badge>
                  </Group>
                </Menu.Item>
              );
            })
          )}
        </div>
        {showPortfolio && (
          <>
            <Menu.Divider />
            <Menu.Item
              leftSection={<IconLayoutGrid size={16} stroke={1.5} />}
              onClick={() => {
                router.push('/dashboard/portfolio');
                onNavigate?.();
              }}
            >
              {t('webWork.shell.portfolioOverview')}
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
