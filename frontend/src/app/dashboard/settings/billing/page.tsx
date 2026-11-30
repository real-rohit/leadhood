'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconInfoCircle, IconRefresh } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { PlanPicker } from '@/components/billing/PlanPicker';
import { CustomOfferCard } from '@/components/billing/CustomOfferCard';
import { AiCreditsCard } from '@/components/billing/AiCreditsCard';
import { InvoicesCard } from '@/components/billing/InvoicesCard';
import { useT, type AppKey } from '@/i18n/app';
import { billingService, loadRazorpayCheckout, type BillingStatus } from '@/services/billing.service';
import { useAuthStore } from '@/store/auth.store';

const date = (iso: string | null | undefined) => (iso ? dayjs(iso).format('D MMM YYYY') : '—');

const STATUS_KEY: Record<string, AppKey> = {
  trial: 'webSettings.billing.status.trial',
  active: 'webSettings.billing.status.active',
  expired: 'webSettings.billing.status.expired',
  suspended: 'webSettings.billing.status.suspended',
  pending_payment: 'webSettings.billing.status.pending_payment',
};
const INTERVAL_KEY: Record<string, AppKey> = {
  monthly: 'webSettings.billing.monthly',
  yearly: 'webSettings.billing.yearly',
};

/** Settings → Plan & Billing: the workspace's Leadhood plan, paid online through Razorpay (owner). */
export default function BillingSettingsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { checkAuth } = useAuthStore();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['billing-status'],
    queryFn: billingService.status,
  });

  // Opened from a #choose-plan link (header widget "Upgrade plan"): scroll once the plans are drawn.
  const hasPlans = !!data?.plans?.length;
  useEffect(() => {
    if (hasPlans && window.location.hash === '#choose-plan') {
      document.getElementById('choose-plan')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [hasPlans]);

  const afterChange = async (next?: BillingStatus) => {
    if (next) queryClient.setQueryData(['billing-status'], next);
    else await queryClient.invalidateQueries({ queryKey: ['billing-status'] });
    await checkAuth();
  };

  const refresh = useMutation({
    mutationFn: billingService.refresh,
    onSuccess: (next) => afterChange(next),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const cancel = useMutation({
    mutationFn: billingService.cancel,
    onSuccess: (next) => {
      setConfirmOpen(false);
      notifications.show({ message: t('webSettings.billing.cancelled') });
      return afterChange(next);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const resume = useMutation({
    mutationFn: billingService.resume,
    onSuccess: async (r) => {
      if (r.resumed) {
        notifications.show({ color: 'success', message: t('webSettings.billing.resumed') });
        return afterChange(r.status);
      }
      // The cancel already reached Razorpay: approve a mandate for a plan that starts when this one ends.
      const co = r.checkout;
      try {
        const Razorpay = await loadRazorpayCheckout();
        const rzp = new Razorpay({
          key: co.keyId,
          subscription_id: co.subscriptionId,
          name: co.name,
          description: co.description,
          prefill: co.prefill,
          handler: async (resp: Record<string, string>) => {
            await billingService.verify(resp);
            notifications.show({ color: 'success', message: t('webSettings.billing.resumed') });
            await afterChange();
          },
        });
        rzp.open();
      } catch {
        if (co.shortUrl) window.open(co.shortUrl, '_blank', 'noopener');
      }
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  if (isLoading) return <Loader />;
  if (error || !data) {
    return <Alert color="danger">{(error as Error)?.message ?? t('webSettings.billing.loadFailed')}</Alert>;
  }

  const { subscription: sub, billing } = data;
  const paying = !!billing && ['authenticated', 'active', 'pending'].includes(billing.status);
  const live = paying && !billing!.cancelAtPeriodEnd;
  // An unpaid checkout must not rename the current plan.
  const planName =
    (paying && billing!.plan === 'custom' ? billing!.custom?.name : undefined) ??
    data.plans.find((p) => p.id === (paying ? billing!.plan : sub.plan))?.name ??
    (sub.plan === 'trial' ? t('webSettings.billing.trialPlan') : t('webSettings.billing.customPlan'));
  const statusColor = sub.status === 'active' ? 'success' : sub.status === 'trial' ? 'caution' : 'danger';
  const ended = date(billing?.currentPeriodEnd ?? sub.paidUntil);

  return (
    <Stack gap="lg" maw={1000}>
      <Modal opened={confirmOpen} onClose={() => setConfirmOpen(false)} title={t('webSettings.billing.cancelTitle')}>
        <Stack gap="md">
          <Text size="sm">
            {t('webSettings.billing.cancelBody', { date: ended })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmOpen(false)}>
              {t('webSettings.billing.keepPlan')}
            </Button>
            <Button color="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              {t('webSettings.billing.cancelConfirm')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <div>
        <Title order={3}>{t('webSettings.billing.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webSettings.billing.subtitle')}
        </Text>
      </div>

      <Card withBorder radius="md" padding="lg">
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Stack gap={4}>
            <Group gap="xs">
              <Text fw={700} size="lg">
                {planName}
              </Text>
              {paying && <Text c="dimmed">· {t(INTERVAL_KEY[billing!.interval])}</Text>}
              <Badge color={statusColor} variant="light">
                {t(STATUS_KEY[sub.status] ?? STATUS_KEY.active)}
              </Badge>
            </Group>
            {sub.status === 'trial' && sub.trialStartsOnWhatsApp && (
              <Text size="sm" c="dimmed">
                {sub.trialDays
                  ? t('webAuthOtp.trial.waitingDays', { days: sub.trialDays })
                  : t('webAuthOtp.trial.waiting')}
              </Text>
            )}
            {sub.status === 'trial' && sub.trialEndsAt && (
              <Text size="sm" c="dimmed">
                {t('webSettings.billing.trialEnds', { date: date(sub.trialEndsAt) })}
              </Text>
            )}
            {paying && (
              <Text size="sm" c="dimmed">
                {billing!.cancelAtPeriodEnd
                  ? t('webSettings.billing.endsOn', { date: date(billing!.currentPeriodEnd ?? sub.paidUntil) })
                  : t('webSettings.billing.renewsOn', { date: date(billing!.currentPeriodEnd ?? sub.paidUntil) })}
              </Text>
            )}
            {billing?.status === 'pending' && (
              <Text size="sm" c="danger">
                {t('webSettings.billing.renewalRetry')}
              </Text>
            )}
          </Stack>
          <Group gap="xs">
            {billing && (
              <Button
                variant="subtle"
                leftSection={<IconRefresh size={16} />}
                loading={refresh.isPending}
                onClick={() => refresh.mutate()}
              >
                {t('webSettings.billing.refresh')}
              </Button>
            )}
            {live && (
              <Button variant="light" color="danger" loading={cancel.isPending} onClick={() => setConfirmOpen(true)}>
                {t('webSettings.billing.cancel')}
              </Button>
            )}
            {paying && billing!.cancelAtPeriodEnd && (
              <Button loading={resume.isPending} onClick={() => resume.mutate()}>
                {t('webSettings.billing.resume')}
              </Button>
            )}
          </Group>
        </Group>
      </Card>

      {!data.configured && (
        <Alert color="caution" icon={<IconInfoCircle size={16} />}>
          {t('webSettings.billing.notConfigured')}
        </Alert>
      )}

      <Card withBorder radius="md" padding="md">
        <Group gap="xl" wrap="wrap">
          <Text size="sm">
            {t('webSettings.billing.usageUsers')}{' '}
            <Text span fw={700}>
              {data.usage.users + data.usage.pendingInvites}
              {data.limits.users != null ? ` / ${data.limits.users}` : ''}
            </Text>
            {data.usage.pendingInvites > 0 && (
              <Text span size="xs" c="dimmed">
                {' '}
                {t('webSettings.billing.usageInvites', { n: data.usage.pendingInvites })}
              </Text>
            )}
          </Text>
          <Text size="sm">
            {t('webSettings.billing.usageNumbers')}{' '}
            <Text span fw={700}>
              {data.usage.whatsappNumbers}
              {data.limits.whatsappNumbers != null ? ` / ${data.limits.whatsappNumbers}` : ''}
            </Text>
          </Text>
          {data.limits.users == null && (
            <Text size="xs" c="dimmed">
              {t('webSettings.billing.noLimits')}
            </Text>
          )}
        </Group>
      </Card>

      <AiCreditsCard onUpgrade={() => document.getElementById('choose-plan')?.scrollIntoView({ behavior: 'smooth' })} />

      {billing?.pendingChange?.kind === 'scheduled' && billing.cancelAtPeriodEnd && (
        <Alert color="primary" icon={<IconInfoCircle size={16} />}>
          {t('webSettings.billing.pendingSwitch', {
            plan: data.plans.find((p) => p.id === billing.pendingChange!.plan)?.name ?? '',
            date: date(billing.pendingChange.startsAt),
          })}
        </Alert>
      )}

      <CustomOfferCard status={data} onPaid={() => afterChange()} />
      <InvoicesCard />

      {data.plans.length > 0 && (
      <Stack gap="sm" id="choose-plan">
        <Title order={4}>{paying ? t('webSettings.billing.changePlan') : t('webSettings.billing.choosePlan')}</Title>
        <PlanPicker
          plans={data.plans}
          disabled={!data.configured}
          current={paying && billing!.plan !== 'custom' ? { plan: billing!.plan, interval: billing!.interval } : null}
          usage={{ users: data.usage.users + data.usage.pendingInvites, whatsappNumbers: data.usage.whatsappNumbers }}
          onPaid={() => afterChange()}
        />
      </Stack>
      )}
    </Stack>
  );
}
