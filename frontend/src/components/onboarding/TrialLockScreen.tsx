'use client';

import { Button, Center, Group, Paper, ScrollArea, Stack, Text, Title, Anchor } from '@mantine/core';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IconBrandWhatsapp, IconLock, IconMail } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { PlanPicker } from '@/components/billing/PlanPicker';
import { CustomOfferCard } from '@/components/billing/CustomOfferCard';
import { ContactVentaiqCard } from '@/components/onboarding/ContactVentaiqCard';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { billingService } from '@/services/billing.service';
import { useAuthStore } from '@/store/auth.store';
import { WHATSAPP_DEMO } from '@/components/marketing/config';

const SUPPORT_EMAIL =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'hello@ventaiq.si';

/** Prefer a configured support WA; skip placeholder 999… numbers and fall back to the demo line. */
function resolveSupportWhatsApp(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || '';
  if (raw.trim() && !/9999999999/.test(raw)) return raw;
  return WHATSAPP_DEMO;
}

export function TrialLockScreen({
  onLogout,
}: {
  onLogout: () => void;
}) {
  const supportWhatsApp = resolveSupportWhatsApp();
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const { checkAuth, userProfile } = useAuthStore();
  // Signed up on the website: nothing ended, the workspace just waits for its first plan.
  const awaitingPayment = userProfile?.subscription?.status === 'pending_payment';
  // A paid plan that ended (cancelled, refunded, renewals failed) is not a trial.
  const planEnded = !awaitingPayment && !!userProfile?.subscription && userProfile.subscription.plan !== 'trial';
  // The owner can buy a plan right here; /billing/ stays open while the workspace is locked.
  const canBuy = hasPermission(Permission.MANAGE_BILLING);
  const { data: billing } = useQuery({
    queryKey: ['billing-status'],
    queryFn: billingService.status,
    enabled: canBuy,
  });
  const showPlans = canBuy && !!billing?.configured;
  // Plan picked on the website before sign-up (/register?plan=…).
  const [signupPlan] = useState<string | null>(() => {
    try {
      return typeof window === 'undefined' ? null : sessionStorage.getItem('ventaiq.signupPlan');
    } catch {
      return null;
    }
  });
  // Paid: open the CRM on the setup checklist.
  const afterPaid = async () => {
    try {
      sessionStorage.removeItem('ventaiq.signupPlan');
    } catch {
      // ignore
    }
    await checkAuth();
    window.location.href = '/dashboard/onboarding';
  };

  return (
    <ScrollArea h="100vh" style={{ background: 'var(--color-bg-page)' }}>
    <Center style={{ minHeight: '100vh', padding: '24px 0' }}>
      <Paper p="xl" radius="md" withBorder maw={showPlans ? 1000 : 480} mx="md" w="100%">
        <Stack align="center" gap="md">
          <IconLock size={40} />
          <Title order={2} ta="center">
            {awaitingPayment
              ? t('webSettings.trial.startTitle')
              : planEnded
                ? t('webSettings.trial.planEndedTitle')
                : t('webSettings.trial.ended')}
          </Title>
          <Text ta="center" c="dimmed" size="sm">
            {awaitingPayment
              ? t('webSettings.trial.startBody')
              : planEnded
                ? t('webSettings.trial.planEndedBody')
                : t('webSettings.trial.endedBody')}
          </Text>
          {showPlans && (
            <Stack w="100%" gap="sm">
              <CustomOfferCard status={billing!} onPaid={afterPaid} />
              {/* A custom plan from Leadhood replaces the plans on sale (the list comes back empty). */}
              {billing!.plans.length > 0 && (
                <>
                  {!awaitingPayment && <Title order={4}>{t('webSettings.trial.choosePlan')}</Title>}
                  <PlanPicker
                    plans={billing!.plans}
                    usage={{
                      users: billing!.usage.users + billing!.usage.pendingInvites,
                      whatsappNumbers: billing!.usage.whatsappNumbers,
                    }}
                    highlight={signupPlan}
                    onPaid={afterPaid}
                  />
                </>
              )}
            </Stack>
          )}
          <ContactVentaiqCard />
          {!canBuy && (
            <Text ta="center" size="sm" fw={600}>
              {t('webSettings.trial.askOwner')}
            </Text>
          )}
          <Group grow w="100%">
            {supportWhatsApp && (
              <Button
                component="a"
                href={supportWhatsApp}
                target="_blank"
                rel="noopener noreferrer"
                leftSection={<IconBrandWhatsapp size={16} />}
                color="success"
              >
                {t('app.whatsapp')}
              </Button>
            )}
            <Button
              component="a"
              href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Leadhood — help with my plan')}`}
              leftSection={<IconMail size={16} />}
              variant="light"
            >
              {t('webSettings.trial.email')}
            </Button>
          </Group>
          <Text size="xs" c="dimmed" ta="center">
            {t('webSettings.trial.alreadyPaid')}{' '}
            <Anchor href={`mailto:${SUPPORT_EMAIL}`} size="xs">
              {SUPPORT_EMAIL}
            </Anchor>
            .
          </Text>
          <Button color="danger" variant="light" onClick={onLogout} fullWidth>
            {t('webSettings.trial.logOut')}
          </Button>
        </Stack>
      </Paper>
    </Center>
    </ScrollArea>
  );
}
