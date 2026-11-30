'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Box, Button, Loader, Stack, Text, Title } from '@mantine/core';
import { useAuthStore } from '@/store/auth.store';
import CommandCenter from '@/components/command-center/CommandCenter';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import { useT } from '@/i18n/app';
import { ClassicHome } from '@/components/desktop/classic/ClassicHome';
import { useDesktopModeEnabled } from '@/components/desktop/desktopStore';

export default function DashboardOverviewPage() {
  const router = useRouter();
  const { userProfile, authLoading } = useAuthStore();
  const { t } = useT();
  // Desktop mode draws its own widgets and desks on the wallpaper; Classic shows them here.
  const desktopMode = useDesktopModeEnabled();
  // Leadhood opens straight into Prospecting (Hunts).
  const orgId = userProfile?.organizationId;
  React.useEffect(() => {
    if (orgId) router.replace('/dashboard/prospecting');
  }, [orgId, router]);

  if (userProfile && !userProfile.organizationId) {
    return (
      <Box p="xl" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
        <Stack align="center" gap="md">
          <Title order={2}>{t('webWork.shell.welcome')}</Title>
          <Text c="dimmed">
            {userProfile.isSuperAdmin ? t('webWork.shell.noOrgSuperAdmin') : t('webWork.shell.noOrgUser')}
          </Text>
          {userProfile.isSuperAdmin && (
            <Button color="primary" mt="md" onClick={() => router.push('/admin')}>{t('webWork.shell.goToSuperAdmin')}</Button>
          )}
        </Stack>
      </Box>
    );
  }

  if (authLoading && !userProfile) {
    return (
      <Box p="xl" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
        <Loader color="primary" size="lg" />
      </Box>
    );
  }

  return (
    <Stack gap="md">
      <ActionButtonsBar place="home" />
      {desktopMode ? null : <ClassicHome />}
      <CommandCenter />
    </Stack>
  );
}
