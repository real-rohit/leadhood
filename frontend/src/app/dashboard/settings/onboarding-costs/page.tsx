'use client';

import { Alert, Card, Loader, Stack, Text, Title } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { OnboardingCostsReportView } from '@/components/billing/OnboardingCosts';

/**
 * Settings → Onboarding costs (plan doc §9.2): the onboarding AI cost report, only inside
 * Leadhood's own workspace for its owner / admins. Every other workspace gets the lock message
 * (the API refuses it too).
 */
export default function OnboardingCostsPage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const { data, isLoading } = useQuery({
    queryKey: ['onboarding-costs-access', userProfile?.organizationId],
    queryFn: () => api.get<{ allowed: boolean }>('/ai/onboarding-costs/access'),
    retry: false,
  });
  if (isLoading) return <Loader />;
  return (
    <Stack gap="md">
      <div>
        <Title order={2}>{t('webOnboardingCosts.title')}</Title>
        <Text size="sm" c="dimmed">{t('webOnboardingCosts.internal')}</Text>
      </div>
      {data?.allowed ? (
        <Card withBorder padding="lg">
          <OnboardingCostsReportView basePath="/ai/onboarding-costs" />
        </Card>
      ) : (
        <Alert color="gray" icon={<IconLock size={18} />}>{t('webOnboardingCosts.internal')}</Alert>
      )}
    </Stack>
  );
}
