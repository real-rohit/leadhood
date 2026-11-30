'use client';

import React, { useEffect } from 'react';
import {
  AppShell,
  Avatar,
  Burger,
  Button,
  Center,
  Container,
  Group,
  Loader,
  Menu,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
  IconBuildingSkyscraper,
  IconChevronDown,
  IconDeviceMobile,
  IconSchool,
  IconExternalLink,
  IconLayoutDashboard,
  IconListSearch,
  IconLogout,
  IconServer,
  IconUserPlus,
  IconUsers,
  IconMail,
  IconInbox,
  IconChartFunnel,
  IconPlugConnected,
  IconReceiptRefund,
  IconTags,
  IconShieldLock,
  IconSparkles,
  IconTrophy,
  IconMoodSmile,
  IconMessageReport,
  IconRoute,
  IconTemplate,
  IconMovie,
  IconRobot,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useRouter, usePathname } from 'next/navigation';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { useApiActivityStore } from '@/store/api-activity.store';
import { SuperAdminElevationBanner } from '@/components/super-admin-gate/SuperAdminAccess';
import { TenantsNavLink } from './components/TenantsLink';

const NAV = [
  { href: '/admin', label: 'Overview', icon: IconLayoutDashboard, exact: true },
  { href: '/admin/platform', label: 'Platform Control', icon: IconTemplate },
  { href: '/admin/bot-command-center', label: 'Bot Command Center', icon: IconRobot },
  // Platform owner (CTO) only: prod SSH / Coolify / passkeys, Freeze and Delete for any user.
  { href: '/admin/developers', label: 'Developers', icon: IconShieldLock, ownerOnly: true },
  { href: '/admin/organizations', label: 'Organizations', icon: IconBuildingSkyscraper },
  { href: '/admin/users', label: 'People', icon: IconUsers },
  { href: '/admin/onboard', label: 'Onboard tenant', icon: IconUserPlus },
  { href: '/admin/plans', label: 'Plans', icon: IconTags },
  { href: '/admin/website-proof', label: 'Website proof', icon: IconTrophy },
  { href: '/admin/ai-platform', label: 'AI platform', icon: IconSparkles },
  { href: '/admin/agent-identity', label: 'AI agent identity', icon: IconMoodSmile },
  { href: '/admin/agent-refusals', label: 'Agent refusals', icon: IconMessageReport },
  { href: '/admin/onboarding-flow', label: 'Onboarding flow', icon: IconRoute },
  { href: '/admin/refunds', label: 'Razorpay wallet', icon: IconReceiptRefund },
  { href: '/admin/mobile-app', label: 'Mobile app', icon: IconDeviceMobile },
  { href: '/admin/guide-videos', label: 'Guide videos', icon: IconSchool },
  { href: '/admin/media-library', label: 'Media library', icon: IconMovie },
  { href: '/admin/sales-funnel', label: 'Sales funnel', icon: IconChartFunnel },
  { href: '/admin/super-admin-gate', label: 'Super Admin gate', icon: IconShieldLock },
  { href: '/admin/mcp', label: 'MCP', icon: IconPlugConnected },
  { href: '/admin/hsn', label: 'HSN codes', icon: IconListSearch },
  { href: '/admin/email', label: 'Email', icon: IconMail },
  { href: '/admin/mail', label: 'Mail', icon: IconInbox },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

const navStyles = (active: boolean) => ({
  root: {
    borderRadius: 10,
    fontWeight: active ? 600 : 500,
    backgroundColor: active ? 'var(--color-action-primary)' : undefined,
    color: active ? 'var(--color-text-on-primary)' : 'var(--color-text-secondary)',
    marginBottom: 2,
    transition: 'background-color 0.15s ease, color 0.15s ease',
  },
  label: { fontSize: '0.88rem', letterSpacing: '0.2px' },
});

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authLoading, userProfile, checkAuth, logout, setAuthLoading } = useAuthStore();
  const apiBusy = useApiActivityStore((state) => state.pendingRequests > 0);
  const router = useRouter();
  const pathname = usePathname();
  const [navOpened, { toggle: toggleNav, close: closeNav }] = useDisclosure(false);
  // The platform owner (CTO) check: the Bot Command Center's own guarded endpoint.
  const ownerQ = useQuery({
    queryKey: ['bcc', 'me'],
    queryFn: () => api.get<{ ok: boolean }>('/bot-command-center/me'),
    enabled: !!userProfile?.isSuperAdmin,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const isOwner = ownerQ.isSuccess;

  useEffect(() => {
    const strictTimeout = setTimeout(() => {
      setAuthLoading(false);
    }, 4000);

    if (!isAuthenticated) {
      checkAuth({ platformMode: true });
    } else {
      setAuthLoading(false);
    }

    return () => clearTimeout(strictTimeout);
    // Re-verify on navigation only, as before.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.replace('/login');
    }
  }, [authLoading, isAuthenticated, router]);

  // Close the mobile drawer after navigating.
  useEffect(() => {
    closeNav();
  }, [pathname, closeNav]);

  if (authLoading) {
    return (
      <Center style={{ width: '100vw', height: '100vh', background: 'var(--color-bg-page)' }}>
        <Stack align="center" gap="md">
          <Loader size="lg" />
          <Text size="sm" c="dimmed">
            Loading System Console…
          </Text>
        </Stack>
      </Center>
    );
  }

  if (!isAuthenticated) return null;

  if (userProfile && !userProfile.isSuperAdmin) {
    return (
      <Center style={{ width: '100vw', height: '100vh', background: 'var(--color-bg-page)' }}>
        <Stack align="center" gap="md">
          <Title order={2} c="danger">
            Access denied
          </Title>
          <Text c="dimmed">You do not have permission to access the System Console.</Text>
          <Button color="primary" onClick={() => router.push('/dashboard')}>
            Go to tenant dashboard
          </Button>
        </Stack>
      </Center>
    );
  }

  const openOwnTenant = async () => {
    if (userProfile?.organizationId) {
      setActiveOrgId(userProfile.organizationId);
      await checkAuth();
      // Leave the console's cache and socket rooms behind.
      resetOrgScopedClientState();
    }
    router.push('/dashboard');
  };

  const signOut = () => {
    logout();
    router.push('/login');
  };

  return (
    <AppShell
      header={{ height: 60 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !navOpened } }}
      padding="md"
      styles={{
        root: { background: 'transparent' },
        main: { background: 'transparent', minWidth: 0 },
      }}
    >
      <AppShell.Header className="glass-header" data-api-busy={apiBusy || undefined}>
        <Group h="100%" px={{ base: 'md', sm: 'lg' }} justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            <Burger opened={navOpened} onClick={toggleNav} hiddenFrom="sm" size="sm" aria-label="Toggle navigation" />
            <Link href="/admin" className="app-brand" aria-label="System Console home">
              <span
                className="app-brand-mark"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'var(--color-action-primary)',
                  color: 'var(--color-text-on-primary)',
                }}
              >
                <IconServer size={18} stroke={2} />
              </span>
              <span className="app-brand-text" style={{ fontSize: '1.1rem' }}>
                System Console
              </span>
            </Link>
            <Text className="app-org-pill" size="xs" fw={600} visibleFrom="md">
              Platform Admin
            </Text>
          </Group>

          <Group gap="sm" wrap="nowrap">
            {userProfile?.organizationId ? (
              <Button
                size="xs"
                variant="light"
                leftSection={<IconExternalLink size={14} />}
                onClick={openOwnTenant}
                visibleFrom="xs"
              >
                Tenant view
              </Button>
            ) : null}

            <Menu position="bottom-end" shadow="md" width={220}>
              <Menu.Target>
                <UnstyledButton aria-label="Account menu">
                  <Group gap={8} wrap="nowrap">
                    <Avatar size="sm" radius="xl" name={userProfile?.name || 'Admin'} color="primary" variant="filled" />
                    <Stack gap={0} visibleFrom="sm">
                      <Text size="sm" fw={600} lh={1.15}>
                        {userProfile?.name || 'Admin'}
                      </Text>
                      <Text c="dimmed" lh={1.15} style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {userProfile?.superAdminElevation ? 'Super admin (PIN)' : 'Super admin'}
                      </Text>
                    </Stack>
                    <IconChevronDown size={14} style={{ color: 'var(--color-text-muted)' }} />
                  </Group>
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>{userProfile?.email}</Menu.Label>
                {userProfile?.organizationId ? (
                  <Menu.Item leftSection={<IconExternalLink size={16} />} onClick={openOwnTenant}>
                    Tenant view
                  </Menu.Item>
                ) : null}
                <Menu.Item leftSection={<IconLogout size={16} />} color="danger" onClick={signOut}>
                  Log out
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar
        className="glass-panel"
        style={{ borderTop: 'none', borderBottom: 'none', background: 'var(--color-bg-sidebar)', boxShadow: 'none' }}
      >
        <AppShell.Section grow component={ScrollArea} p="sm">
          <Text
            fw={600}
            px="sm"
            mt={6}
            mb={8}
            style={{ fontSize: 10, color: 'var(--color-text-muted)', letterSpacing: '0.12em', textTransform: 'uppercase' }}
          >
            Platform
          </Text>
          {NAV.filter((item) => !('ownerOnly' in item && item.ownerOnly) || isOwner).map((item) => {
            const active = isActive(pathname, item.href, item.exact);
            const Icon = item.icon;
            return (
              <NavLink
                key={item.href}
                component={Link}
                href={item.href}
                label={item.label}
                active={active}
                leftSection={<Icon size={18} stroke={1.6} />}
                styles={navStyles(active)}
              />
            );
          })}
          <Text
            fw={600}
            px="sm"
            mt={14}
            mb={8}
            style={{ fontSize: 10, color: 'var(--color-text-muted)', letterSpacing: '0.12em', textTransform: 'uppercase' }}
          >
            Leadhood
          </Text>
          <TenantsNavLink styles={navStyles(false)} />
        </AppShell.Section>
        <AppShell.Section p="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
          <Button
            fullWidth
            variant="subtle"
            color="danger"
            justify="flex-start"
            leftSection={<IconLogout size={16} />}
            size="sm"
            onClick={signOut}
          >
            Log out
          </Button>
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>
        <SuperAdminElevationBanner />
        <Container fluid maw={1600} py="md" px={{ base: 0, sm: 'md' }}>
          {children}
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
