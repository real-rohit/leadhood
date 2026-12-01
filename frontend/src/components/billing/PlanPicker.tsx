'use client';

import { useState } from 'react';
import dayjs from 'dayjs';
import { Badge, Button, Card, Group, List, SegmentedControl, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconCheck } from '@tabler/icons-react';
import { WHATSAPP_DEMO } from '@/components/marketing/config';
import { useT } from '@/i18n/app';
import {
  billingService,
  loadRazorpayCheckout,
  money,
  type BillingInterval,
  type BillingPlan,
  type BillingPlanId,
} from '@/services/billing.service';

export const rupees = (n: number) => money(n, 'INR');

/**
 * Starter / Growth / Business with Razorpay Checkout (UPI Autopay or card mandate); bigger teams talk to sales.
 * Same prices as the website pricing section. India: rupees, the backend adds 18% GST. Every other
 * country: US dollars, charged as shown (the plans carry their currency).
 */
const perMonth = (p: BillingPlan, i: BillingInterval) => (i === 'yearly' ? p.yearly.withGst / 12 : p.monthly.withGst);

export function PlanPicker({
  plans,
  disabled,
  current,
  usage,
  highlight,
  onPaid,
}: {
  plans: BillingPlan[];
  disabled?: boolean;
  /** Plan the person picked on the website: shown as the main choice. */
  highlight?: string | null;
  /** Users (with pending invites) and numbers in use: plans they don't fit are switched off. */
  usage?: { users: number; whatsappNumbers: number } | null;
  /** The paid plan running now: buttons become Upgrade / Switch, the same plan is marked current. */
  current?: { plan: BillingPlanId; interval: BillingInterval } | null;
  onPaid: () => void | Promise<void>;
}) {
  const { t } = useT();
  const [interval, setBillingInterval] = useState<BillingInterval>(current?.interval ?? 'monthly');
  const currentPlan = current ? plans.find((p) => p.id === current.plan) : undefined;
  const currency = plans[0]?.currency ?? 'INR';
  const usd = currency === 'USD';
  const [busy, setBusy] = useState<BillingPlanId | null>(null);

  const fail = (e: unknown) =>
    notifications.show({
      color: 'danger',
      message: e instanceof Error ? e.message : t('webSettings.billing.payFailed'),
    });

  const buy = async (plan: BillingPlanId) => {
    setBusy(plan);
    try {
      const co = await billingService.checkout(plan, interval);
      let Razorpay: any;
      try {
        Razorpay = await loadRazorpayCheckout();
      } catch {
        // Checkout script blocked (ad blocker): Razorpay's hosted page works the same.
        if (co.shortUrl) window.open(co.shortUrl, '_blank', 'noopener');
        notifications.show({ message: t('webSettings.billing.openedLink') });
        setBusy(null);
        return;
      }
      const rzp = new Razorpay({
        key: co.keyId,
        subscription_id: co.subscriptionId,
        name: co.name,
        description: co.description,
        prefill: co.prefill,
        handler: async (resp: Record<string, string>) => {
          try {
            await billingService.verify(resp);
            notifications.show({
              color: 'success',
              message:
                co.kind === 'scheduled'
                  ? t('webSettings.billing.scheduledDone', { plan: co.description, date: dayjs(co.startsAt).format('D MMM YYYY') })
                  : co.kind === 'upgrade' && co.refundEstimate > 0
                    ? t('webSettings.billing.upgradedRefund', { amount: money(co.refundEstimate, co.currency ?? currency) })
                    : t('webSettings.billing.paid'),
            });
            await onPaid();
          } catch (e) {
            fail(e);
          } finally {
            setBusy(null);
          }
        },
        modal: { ondismiss: () => setBusy(null) },
      });
      rzp.on('payment.failed', () => {
        notifications.show({ color: 'danger', message: t('webSettings.billing.payFailed') });
      });
      rzp.open();
    } catch (e) {
      fail(e);
      setBusy(null);
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <SegmentedControl
          value={interval}
          onChange={(v) => setBillingInterval(v as BillingInterval)}
          data={[
            { value: 'monthly', label: t('webSettings.billing.monthly') },
            { value: 'yearly', label: t('webSettings.billing.yearly') },
          ]}
        />
        <Text size="xs" c="dimmed">
          {t(usd ? 'webSettings.billing.usdNote' : 'webSettings.billing.gstNote')}
        </Text>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
        {plans.map((p) => {
          const price = p[interval];
          const isCurrent = !!current && current.plan === p.id && current.interval === interval;
          const tooSmall = !!usage && (usage.users > p.users || usage.whatsappNumbers > p.whatsappNumbers);
          const label = !currentPlan
            ? t('webSettings.billing.choose', { plan: p.name })
            : isCurrent
              ? t('webSettings.billing.currentPlan')
              : perMonth(p, interval) > perMonth(currentPlan, current!.interval) ||
                  (p.id === current!.plan && interval === 'yearly')
                ? t('webSettings.billing.upgradeTo', { plan: p.name })
                : t('webSettings.billing.switchTo', { plan: p.name });
          return (
            <Card key={p.id} withBorder radius="md" padding="lg">
              <Stack gap="xs" h="100%">
                <Group justify="space-between">
                  <Title order={4}>{p.name}</Title>
                  {p.id === (highlight || 'growth') && (
                    <Badge variant="light">
                      {highlight ? t('webSettings.billing.yourPick') : t('webSettings.billing.popular')}
                    </Badge>
                  )}
                </Group>
                <Text fw={700} fz={28} lh={1.1}>
                  {money(price.price, currency)}
                  <Text span size="sm" c="dimmed" fw={500}>
                    {interval === 'monthly' ? t('webSettings.billing.perMonth') : t('webSettings.billing.perYear')}
                  </Text>
                </Text>
                {!usd && (
                  <Text size="xs" c="dimmed">
                    {t('webSettings.billing.withGst', { amount: money(price.withGst, currency) })}
                  </Text>
                )}
                <List size="sm" spacing={4} icon={<IconCheck size={14} />}>
                  <List.Item>{t('webSettings.billing.users', { n: p.users })}</List.Item>
                  <List.Item>
                    {t(p.whatsappNumbers === 1 ? 'webSettings.billing.numberOne' : 'webSettings.billing.numbers', { n: p.whatsappNumbers })}
                  </List.Item>
                  <List.Item>
                    {typeof p.aiCredits === 'number'
                      ? t('webSettings.billing.aiCredits', { n: p.aiCredits.toLocaleString('en-IN') })
                      : t('webSettings.billing.aiCreditsIncluded')}
                  </List.Item>
                  {p.id === 'business' && <List.Item>{t('webSettings.billing.businessExtras')}</List.Item>}
                </List>
                <Button
                  mt="auto"
                  variant={p.id === (highlight || 'growth') ? 'filled' : 'light'}
                  loading={busy === p.id}
                  disabled={disabled || isCurrent || tooSmall || (busy !== null && busy !== p.id)}
                  onClick={() => buy(p.id)}
                  h="auto"
                  py={8}
                  styles={{ label: { whiteSpace: 'normal', textAlign: 'center' } }}
                >
                  {label}
                </Button>
                {tooSmall && !isCurrent && (
                  <Text size="xs" c="dimmed" ta="center">
                    {t('webSettings.billing.tooSmall', { users: usage!.users, numbers: usage!.whatsappNumbers })}
                  </Text>
                )}
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {t(current ? 'webSettings.billing.changeRules' : usd ? 'webSettings.billing.noRefundNoteUsd' : 'webSettings.billing.noRefundNote')}
      </Text>
      <Group gap="xs">
        <Text size="sm">{t('webSettings.billing.biggerTeam')}</Text>
        <Button
          size="xs"
          variant="subtle"
          component="a"
          href={WHATSAPP_DEMO}
          target="_blank"
          rel="noopener noreferrer"
          leftSection={<IconBrandWhatsapp size={14} />}
        >
          {t('webSettings.billing.talkToUs')}
        </Button>
      </Group>
    </Stack>
  );
}
