'use client';

import { useState } from 'react';
import { Badge, Button, Card, Group, List, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { billingService, loadRazorpayCheckout, money, type BillingStatus } from '@/services/billing.service';

/**
 * A plan Leadhood priced for this workspace (System Console), shown to the owner with a Pay button,
 * so nobody has to send a payment link. Renewals after the first payment are automatic.
 */
export function CustomOfferCard({ status, onPaid }: { status: BillingStatus; onPaid: () => void | Promise<void> }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const offer = status.customOffer;
  if (!offer || !status.configured) return null;
  const { plan } = offer;

  const pay = async () => {
    setBusy(true);
    let Razorpay: any;
    try {
      Razorpay = await loadRazorpayCheckout();
    } catch {
      if (offer.shortUrl) window.open(offer.shortUrl, '_blank', 'noopener');
      notifications.show({ message: t('webSettings.billing.openedLink') });
      setBusy(false);
      return;
    }
    const rzp = new Razorpay({
      key: status.keyId,
      subscription_id: offer.subscriptionId,
      name: 'Leadhood',
      description: plan.name,
      handler: async (resp: Record<string, string>) => {
        try {
          await billingService.verify(resp);
          notifications.show({ color: 'success', message: t('webSettings.billing.paid') });
          await onPaid();
        } catch (e) {
          notifications.show({ color: 'danger', message: e instanceof Error ? e.message : t('webSettings.billing.payFailed') });
        } finally {
          setBusy(false);
        }
      },
      modal: { ondismiss: () => setBusy(false) },
    });
    rzp.on('payment.failed', () => notifications.show({ color: 'danger', message: t('webSettings.billing.payFailed') }));
    rzp.open();
  };

  return (
    <Card withBorder radius="md" padding="lg" style={{ borderColor: 'var(--mantine-primary-color-filled)' }}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap">
          <Title order={4}>{plan.name}</Title>
          <Badge variant="light">{t('webSettings.billing.offerBadge')}</Badge>
        </Group>
        <Text size="sm" c="dimmed">
          {t('webSettings.billing.offerBody')}
        </Text>
        <Text fw={700} fz={24} lh={1.1}>
          {money(plan.price, offer.currency ?? 'INR')}
          <Text span size="sm" c="dimmed" fw={500}>
            {plan.interval === 'yearly' ? t('webSettings.billing.perYear') : t('webSettings.billing.perMonth')}
          </Text>
        </Text>
        <Text size="xs" c="dimmed">
          {offer.currency === 'USD'
            ? t('webSettings.billing.usdNote')
            : t('webSettings.billing.withGst', { amount: money(offer.amountWithGst, 'INR') })}
        </Text>
        <List size="sm" spacing={4} icon={<IconCheck size={14} />}>
          <List.Item>
            {plan.users == null ? t('webSettings.billing.usersUnlimited') : t('webSettings.billing.users', { n: plan.users })}
          </List.Item>
          <List.Item>
            {plan.whatsappNumbers == null
              ? t('webSettings.billing.numbersUnlimited')
              : t(plan.whatsappNumbers === 1 ? 'webSettings.billing.numberOne' : 'webSettings.billing.numbers', {
                  n: plan.whatsappNumbers,
                })}
          </List.Item>
          <List.Item>{t('webSettings.billing.aiCreditsIncluded')}</List.Item>
        </List>
        {offer.replacesCurrentPlan && (
          <Text size="xs" c="dimmed">
            {t('webSettings.billing.offerReplaces')}
          </Text>
        )}
        <Group justify="flex-end">
          <Button loading={busy} onClick={pay}>
            {t('webSettings.billing.payNow')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
