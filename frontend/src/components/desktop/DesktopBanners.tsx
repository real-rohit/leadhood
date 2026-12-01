'use client';

import { usePathname, useRouter } from 'next/navigation';
import { AiCreditsBanner } from '@/components/billing/AiCreditsBanner';
import { TrialBanner } from '@/components/onboarding/TrialBanner';
import { OpenAsOrgBanner } from '@/components/platform-control/OpenAsOrgBanner';
import { SuperAdminElevationBanner } from '@/components/super-admin-gate/SuperAdminAccess';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuthStore } from '@/store/auth.store';
import { Permission } from '@/utils/permissions';

/**
 * The bars the classic layout shows above every page, for Desktop mode: "Opened as this
 * organization", the Super Admin timer with Exit, the trial / setup bar and the low AI credits
 * bar. One floating stack under the top of the desktop, hidden while none of them has anything.
 */
export function DesktopBanners() {
  const router = useRouter();
  const pathname = usePathname();
  const userProfile = useAuthStore((s) => s.userProfile);
  const { hasPermission } = usePermissions();
  return (
    <div className="vq-banners" data-testid="desktop-banners">
      <OpenAsOrgBanner />
      <SuperAdminElevationBanner showConsoleLink />
      {pathname !== '/dashboard/onboarding' ? (
        <TrialBanner
          subscription={userProfile?.subscription}
          onboarding={userProfile?.onboardingSummary}
          onOpenSetup={() => router.push('/dashboard/onboarding')}
          onChoosePlan={hasPermission(Permission.MANAGE_BILLING) ? () => router.push('/dashboard/settings/billing') : undefined}
        />
      ) : null}
      {pathname !== '/dashboard/settings/billing' ? <AiCreditsBanner /> : null}
    </div>
  );
}
