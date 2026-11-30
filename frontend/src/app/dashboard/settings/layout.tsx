'use client';

import { NavLink, Select, Stack, Text } from '@mantine/core';
import { useAuthStore } from '@/store/auth.store';
import { IconUsers, IconBuildingStore, IconSparkles, IconChartBar, IconBellRinging, IconBuildingFactory2, IconBrandFacebook, IconPlugConnected, IconHeartbeat, IconListDetails, IconTags, IconRoute, IconPhone, IconDeviceMobile, IconPuzzle, IconMail, IconFileInvoice, IconCreditCard, IconRobot, IconApps, IconUsersGroup, IconRocket, IconBrain, IconWorldWww, IconShieldCheck, IconArrowsExchange, IconReceipt, IconSunrise, IconFingerprint } from '@tabler/icons-react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useT } from '@/i18n/app';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { ASSISTANT_KEYS, AssistantService } from '@/services/assistant.service';
import { LanguageSwitch } from '@/components/task-engine/LanguageSwitch';
import { MEMORY_KEYS, MemoryService } from '@/services/memory.service';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const { hasPermission, canCreateTags } = usePermissions();
  const { userProfile } = useAuthStore();
  const canOpenTeam =
    hasPermission(Permission.MANAGE_TEAM) ||
    hasPermission(Permission.MANAGE_SETTINGS) ||
    userProfile?.role === 'manager';
  // Lead routing rules: owner / admin / manager only (the API returns 403 for agents).
  const canOpenLeadRouting =
    !!userProfile?.isSuperAdmin || ['owner', 'admin', 'manager'].includes(userProfile?.role ?? '');
  // AI Agent instructions: owner / admin only (super admin viewing a tenant acts as owner).
  const canDirectAgent =
    !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');
  // Settings → AI memory: only while the agentMemoryV2 module is on (403 / enabled:false otherwise).
  const memoryQ = useQuery({ queryKey: MEMORY_KEYS.settings, queryFn: () => MemoryService.settings(), enabled: canDirectAgent, retry: false, staleTime: 60_000 });
  const memoryOn = !!memoryQ.data?.enabled;
  // Off by default: the link shows once a member has the agent on (shares the sidebar's cached status).
  const { data: agentStatus } = useQuery({
    queryKey: ASSISTANT_KEYS.status,
    queryFn: () => AssistantService.status(),
    enabled: canDirectAgent,
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Onboarding cost report: only inside Leadhood's own workspace, owner / admin (the server decides).
  const { data: onboardingCostsAccess } = useQuery({
    queryKey: ['onboarding-costs-access', userProfile?.organizationId],
    queryFn: () => api.get<{ allowed: boolean }>('/ai/onboarding-costs/access'),
    enabled: canDirectAgent && !!userProfile?.organizationId,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const canOpenAgentInstructions =
    canDirectAgent && (Boolean(userProfile?.appConfig?.aiAgent) || Boolean(agentStatus?.orgEnabled));

  const links = [
    // Owner: the workspace's Leadhood plan (Razorpay).
    { icon: IconCreditCard, label: t('webSettings.nav.billing'), href: '/dashboard/settings/billing', show: hasPermission(Permission.MANAGE_BILLING) },
    // WhatsApp, Facebook, Instagram (Connect Meta), LinkedIn, YouTube: the one place to connect channels.
    { icon: IconPlugConnected, label: t('webConnections.nav'), href: '/dashboard/settings/connections', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconUsers, label: t('webSettings.nav.team'), href: '/dashboard/settings/organization/team', show: canOpenTeam },
    { icon: IconRoute, label: t('webSettings.nav.leadRouting'), href: '/dashboard/settings/lead-routing', show: canOpenLeadRouting },
    // Everyone sees PI settings; only owner/admin can change them (page is read-only otherwise).
    { icon: IconFileInvoice, label: t('webDocsSettings.nav'), href: '/dashboard/settings/proforma', show: true },
    // Trading desk (off by default): owner / admin switch it on and set margins, autonomy, Razorpay.
    { icon: IconArrowsExchange, label: t('webTrading.set.nav'), href: '/dashboard/settings/trading', show: canDirectAgent },
    // Sales ledger (off by default): owner / admin switch it on and set auto-Won, repeat-sale gap, currency.
    { icon: IconReceipt, label: t('webSalesLedger.settings.nav'), href: '/dashboard/settings/sales', show: canDirectAgent },
    // Data health (S4): duplicates, clean lists, proposals from free text. Owner / admin.
    { icon: IconHeartbeat, label: t('webDataHealth.nav'), href: '/dashboard/data-health', show: canDirectAgent },
    { icon: IconPhone, label: t('webSettings.nav.phoneNumbers'), href: '/dashboard/settings/organization/phone-numbers', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconPuzzle, label: t('webSettings.nav.modules'), href: '/dashboard/settings/organization/modules', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconBellRinging, label: t('webSettings.nav.escalations'), href: '/dashboard/settings/organization/escalations', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // White-label CRM: the CRM on the business's own domain (crm.company.com); owner / admin change it.
    { icon: IconWorldWww, label: t('webAppDomain.nav'), href: '/dashboard/settings/organization/app-domain', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconBuildingStore, label: t('webSettings.nav.integrations'), href: '/dashboard/settings/organization/integrations', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconSparkles, label: t('webSettings.nav.ai'), href: '/dashboard/settings/organization/ai', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // Settings → AI → AI Agent: the one AI Agent settings object, org rules, health (owner / admin).
    { icon: IconRobot, label: t('webAgentSettings.page.title'), href: '/dashboard/settings/organization/ai-agent', show: canDirectAgent },
    { icon: IconBrain, label: t('webMemory.settings.nav'), href: '/dashboard/settings/organization/ai-memory', show: canDirectAgent && memoryOn },
    // AI staff the owner hires (own threads, duties, reports): owner / admin.
    { icon: IconUsersGroup, label: t('webEmployees.nav'), href: '/dashboard/settings/organization/ai-employees', show: canDirectAgent },
    // AI Agent instructions + watch settings live on their own page (owner / admin).
    { icon: IconRobot, label: t('webAgent.settingsNav'), href: '/dashboard/agent/instructions', show: canOpenAgentInstructions },
    { icon: IconTags, label: t('webSettings.nav.tags'), href: '/dashboard/settings/organization/tags', show: canCreateTags },
    { icon: IconListDetails, label: t('webSettings.nav.productFields'), href: '/dashboard/settings/organization/product-fields', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // Everyone: connect your own AI; owner/admin also see every member's connections.
    { icon: IconPlugConnected, label: t('webSettings.nav.liveConnect'), href: '/dashboard/settings/organization/live-connect', show: true },
    // The CRM's own connections to outside MCP services (HeyGen…); everyone sees status, owner/admin change.
    { icon: IconApps, label: t('webSettings.nav.connectedApps'), href: '/dashboard/settings/organization/connected-apps', show: true },
    { icon: IconChartBar, label: t('webSettings.nav.aiMonitoring'), href: '/dashboard/settings/organization/ai/monitoring', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // Morning EM: the calling members' step-by-step start of the day in the app (owner / admin).
    { icon: IconSunrise, label: t('webMorningEm.nav'), href: '/dashboard/settings/morning-em', show: canDirectAgent },
    // Which screens the team opens and for how long (owner / admin).
    { icon: IconChartBar, label: t('webAppUsage.nav'), href: '/dashboard/app-usage', show: canDirectAgent },
    // What the Leadhood team did in this org (Super Admin web changes, MCP, template pushes): owner / admin.
    { icon: IconShieldCheck, label: t('webPlatform.access.nav'), href: '/dashboard/settings/platform-access', show: canDirectAgent },
    { icon: IconHeartbeat, label: t('webSettings.nav.apiLatency'), href: '/dashboard/settings/organization/api-latency', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // Everyone: own mailbox (forwarding); the owner also manages the org's addresses here.
    { icon: IconMail, label: t('webSettings.nav.email'), href: '/dashboard/settings/email', show: true },
    // Everyone: sign in with a passkey; developers approve the setup script with one.
    { icon: IconFingerprint, label: t('webDevAccess.passkeys.nav'), href: '/dashboard/settings/passkeys', show: true },
    { icon: IconBrandFacebook, label: t('webSettings.nav.metaAds'), href: '/dashboard/settings/meta-ads', show: hasPermission(Permission.MANAGE_SETTINGS) },
    { icon: IconBuildingFactory2, label: t('webSettings.nav.indiamart'), href: '/dashboard/settings/indiamart', show: hasPermission(Permission.MANAGE_SETTINGS) },
    // Everyone: send the app to a new member (updates after install are automatic).
    { icon: IconDeviceMobile, label: t('webSettings.nav.androidApp'), href: '/dashboard/settings/android-app', show: true },
    { icon: IconRocket, label: t('webOnboardingCosts.nav'), href: '/dashboard/settings/onboarding-costs', show: !!onboardingCostsAccess?.allowed },
  ];

  return (
    <div className="settings-shell">
      <div className="settings-nav">
        {/* Everyone: the one app language (screens + WhatsApp texts), saved to my account. */}
        <Stack gap={4} px="sm" pb="sm">
          <Text size="xs" fw={600} c="dimmed">
            {t('webSettings.nav.myLanguage')}
          </Text>
          <LanguageSwitch size="xs" />
        </Stack>
        {/* Phone: one dropdown instead of a 148 px scroll box that showed two entries at a time. */}
        <Select
          className="settings-nav__pick"
          px="sm"
          pb="xs"
          aria-label={t('webSettings.nav.pickSection')}
          label={t('webSettings.nav.pickSection')}
          size="sm"
          data={links.filter((l) => l.show).map((l) => ({ value: l.href, label: l.label }))}
          value={links.some((l) => l.show && l.href === pathname) ? pathname : null}
          placeholder={t('webSettings.nav.pickSection')}
          onChange={(v) => v && router.push(v)}
          allowDeselect={false}
          searchable
          comboboxProps={{ withinPortal: true }}
        />
        <div className="settings-nav__links">
        {links.map((link) =>
          link.show && (
            <NavLink
              key={link.href}
              component={Link}
              href={link.href}
              label={link.label}
              leftSection={<link.icon size={20} stroke={1.5} />}
              active={pathname === link.href}
              variant="filled"
            />
          )
        )}
        </div>
      </div>
      <div className="settings-body">{children}</div>
    </div>
  );
}
