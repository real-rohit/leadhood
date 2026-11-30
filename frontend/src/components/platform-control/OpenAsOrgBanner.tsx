'use client';

import { useRouter } from 'next/navigation';
import { Button, Group, Paper, Text } from '@mantine/core';
import { IconShieldCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';

/**
 * Shown while a Super Admin works inside an org they are not a member of ("Open as this org").
 * Every change made here is in the org's Leadhood access log, which its owner can read.
 * `floating` = Desktop mode (a pill over the desktop); otherwise a bar above the page.
 */
export function OpenAsOrgBanner({ floating = false }: { floating?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const profile = useAuthStore((s) => s.userProfile);
  const checkAuth = useAuthStore((s) => s.checkAuth);
  if (!profile?.isSuperAdmin || !profile.viaSuperAdmin) return null;

  const back = async () => {
    setActiveOrgId(null);
    await checkAuth({ platformMode: true });
    resetOrgScopedClientState();
    router.push('/admin/platform?tab=tenants');
  };

  return (
    <Paper
      role="status"
      data-testid="open-as-org-banner"
      shadow={floating ? 'md' : undefined}
      radius={floating ? 'xl' : 0}
      px="md"
      py={6}
      bg="var(--color-status-warning-bg)"
      c="var(--color-status-warning-fg)"
      style={
        floating
          ? { position: 'fixed', top: 40, left: '50%', transform: 'translateX(-50%)', zIndex: 300, maxWidth: 'calc(100vw - 32px)' }
          : { borderBottom: '1px solid var(--color-border-default)' }
      }
    >
      <Group gap="sm" wrap="nowrap" justify="center">
        <IconShieldCheck size={16} />
        <Text size="sm" fw={500} style={{ minWidth: 0 }}>
          {t('webPlatform.banner.text', { name: profile.organizationName || '' })}
        </Text>
        <Button size="compact-xs" variant="white" color="dark" onClick={() => void back()} data-testid="open-as-org-exit">
          {t('webPlatform.banner.back')}
        </Button>
      </Group>
    </Paper>
  );
}
