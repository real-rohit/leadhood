'use client';

/**
 * AI platform settings as a Desktop mode app for the Super Admin: the admin console page itself
 * (its API calls are platform calls, sent without the org header).
 */
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { Alert } from '@mantine/core';
import AiPlatformPage from '@/app/admin/ai-platform/page';

export default function DesktopAiPlatformPage() {
  const { t } = useT();
  const isSuperAdmin = useAuthStore((s) => s.userProfile?.isSuperAdmin);
  if (!isSuperAdmin) return <Alert color="warning">{t('webPlatform.onlySuperAdmin')}</Alert>;
  return <AiPlatformPage />;
}
