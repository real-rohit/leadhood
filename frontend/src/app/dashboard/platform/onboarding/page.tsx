'use client';

/**
 * Veda's onboarding flow as a Desktop mode app for the Super Admin: the admin console page itself
 * (its API calls are platform calls, sent without the org header).
 */
import { Alert } from '@mantine/core';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import OnboardingFlowPage from '@/app/admin/onboarding-flow/page';

export default function DesktopOnboardingFlowPage() {
  const { t } = useT();
  const isSuperAdmin = useAuthStore((s) => s.userProfile?.isSuperAdmin);
  if (!isSuperAdmin) return <Alert color="warning">{t('webPlatform.onlySuperAdmin')}</Alert>;
  return <OnboardingFlowPage />;
}
