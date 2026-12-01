'use client';

import { ActionIcon, Badge, Button, Card, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { IconExternalLink, IconRefresh, IconWallet } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppT } from '@/i18n/app';
import { whatsappProviderLabel } from '@/utils/whatsapp-provider-label';

export type WhatsAppBalanceView = {
  instanceId: string;
  name: string;
  phoneNumber: string | null;
  provider: string;
  kind: 'wallet' | 'credit_line' | 'postpaid' | 'none';
  balance: number | null;
  creditLimit: number | null;
  currency: string | null;
  spentThisMonth: number | null;
  messagesThisMonth: number | null;
  hasPaymentMethod: boolean | null;
  rechargeUrl: string | null;
  note: string;
  error: string | null;
  checkedAt: string;
};

type BalanceList = { numbers: WhatsAppBalanceView[]; anyCredits: boolean; cacheSeconds: number };

export function formatMoney(amount: number | null, currency: string | null): string {
  if (amount === null || amount === undefined) return '—';
  try {
    return new Intl.NumberFormat('en-IN', {
      style: currency ? 'currency' : 'decimal',
      currency: currency || undefined,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency ? `${currency} ` : ''}${amount.toFixed(2)}`;
  }
}

/** The line under the amount, in the viewer's language (the backend note is the English fallback). */
export function balanceLine(n: WhatsAppBalanceView, t: AppT): string {
  if (n.error) return n.error;
  if (n.kind === 'none') return t('webMore.whatsappBalance.noneNote');
  if (n.kind === 'wallet') {
    return n.balance === null ? t('webMore.whatsappBalance.noWalletNote') : t('webMore.whatsappBalance.walletNote');
  }
  if (n.kind === 'credit_line') return t('webMore.whatsappBalance.creditNote');
  if (n.hasPaymentMethod === false) return t('webMore.whatsappBalance.noCardNote');
  if (n.spentThisMonth === null) return t('webMore.whatsappBalance.partnerNote');
  return t('webMore.whatsappBalance.postpaidNote');
}

/** Big number + label for one number. */
function amountOf(n: WhatsAppBalanceView, t: AppT): { label: string; value: string } | null {
  if (n.error || n.kind === 'none') return null;
  if (n.kind === 'wallet') return { label: t('webMore.whatsappBalance.walletLabel'), value: formatMoney(n.balance, n.currency) };
  if (n.kind === 'credit_line') {
    return {
      label: t('webMore.whatsappBalance.creditLabel'),
      value:
        formatMoney(n.balance, n.currency) +
        (n.creditLimit !== null ? ` / ${formatMoney(n.creditLimit, n.currency)}` : ''),
    };
  }
  return { label: t('webMore.whatsappBalance.spentLabel'), value: formatMoney(n.spentThisMonth, n.currency) };
}

function rechargeLabel(n: WhatsAppBalanceView, t: AppT): string {
  if (n.provider === 'doubletick') return t('webMore.whatsappBalance.rechargeDoubletick');
  if (n.kind === 'postpaid' && n.hasPaymentMethod !== false) return t('webMore.whatsappBalance.metaBilling');
  return t('webMore.whatsappBalance.rechargeMeta');
}

export function useWhatsAppBalances(enabled = true) {
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const role = (useAuthStore((s) => s.userProfile?.role) || 'agent').toLowerCase();
  const canSee = role === 'owner' || role === 'admin' || role === 'super_admin';
  const query = useQuery({
    queryKey: ['whatsapp-balance', orgId],
    queryFn: () => api.get<BalanceList>(`/organizations/${orgId}/whatsapp-instances/balance`),
    enabled: enabled && !!orgId && canSee,
    staleTime: 5 * 60 * 1000,
  });
  return { ...query, orgId, canSee };
}

/** One row: name, provider, amount, note, Recharge button. Shared with onboarding. */
export function WhatsAppBalanceRow({ n }: { n: WhatsAppBalanceView }) {
  const { t } = useT();
  const amount = amountOf(n, t);
  const low = n.kind === 'wallet' && n.balance !== null && n.balance <= 0;
  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
      <Stack gap={2} style={{ flex: 1, minWidth: 200 }}>
        <Group gap={6}>
          <Text fw={600} size="sm">{n.name}</Text>
          <Badge size="xs" variant="light">{whatsappProviderLabel(n.provider)}</Badge>
          {n.phoneNumber && <Text size="xs" c="dimmed">{n.phoneNumber}</Text>}
        </Group>
        {amount && (
          <Group gap={6} align="baseline">
            <Text size="xs" c="dimmed">{amount.label}</Text>
            <Text fw={700} c={low ? 'danger' : undefined}>{amount.value}</Text>
            {n.kind === 'postpaid' && n.messagesThisMonth !== null && (
              <Text size="xs" c="dimmed">
                {t('webMore.whatsappBalance.messagesThisMonth', { n: n.messagesThisMonth })}
              </Text>
            )}
          </Group>
        )}
        <Text size="xs" c={n.error || n.hasPaymentMethod === false || low ? 'danger' : 'dimmed'}>
          {balanceLine(n, t)}
        </Text>
      </Stack>
      {n.rechargeUrl && (
        <Button
          component="a"
          href={n.rechargeUrl}
          target="_blank"
          rel="noopener noreferrer"
          size="xs"
          variant={low || n.hasPaymentMethod === false ? 'filled' : 'light'}
          rightSection={<IconExternalLink size={14} />}
        >
          {rechargeLabel(n, t)}
        </Button>
      )}
    </Group>
  );
}

/**
 * Provider balance / credits of every connected WhatsApp API number with a Recharge link.
 * Owners and admins only; hidden when the org has only WhatsApp Web numbers.
 */
export function WhatsAppBalanceCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading, orgId, canSee } = useWhatsAppBalances();
  const [refreshing, setRefreshing] = useState(false);

  if (!canSee) return null;
  if (isLoading) {
    return (
      <Card withBorder radius="md" padding="md">
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">{t('webMore.whatsappBalance.loading')}</Text>
        </Group>
      </Card>
    );
  }
  const numbers = (data?.numbers || []).filter((n) => n.kind !== 'none');
  if (!numbers.length) return null;

  const refresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await api.get<BalanceList>(`/organizations/${orgId}/whatsapp-instances/balance?refresh=1`);
      queryClient.setQueryData(['whatsapp-balance', orgId], fresh);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group justify="space-between">
          <Group gap={8}>
            <IconWallet size={18} />
            <Text fw={600}>{t('webMore.whatsappBalance.title')}</Text>
          </Group>
          <Tooltip label={t('webMore.whatsappBalance.refresh')}>
            <ActionIcon variant="subtle" onClick={refresh} loading={refreshing} aria-label={t('webMore.whatsappBalance.refresh')}>
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {numbers.map((n) => (
          <WhatsAppBalanceRow key={n.instanceId} n={n} />
        ))}
        <Text size="xs" c="dimmed">{t('webMore.whatsappBalance.footer')}</Text>
      </Stack>
    </Card>
  );
}

const skipKey = (orgId?: string | null) => `wa-recharge-suggest-skipped:${orgId || ''}`;

/**
 * Onboarding: right after a WhatsApp API number is connected, suggest adding money / a payment
 * method at the provider. Skippable (remembered in this browser). Nothing shows for WhatsApp Web.
 */
export function WhatsAppRechargeSuggestion() {
  const { t } = useT();
  const { data, orgId, canSee } = useWhatsAppBalances();
  const [skipped, setSkipped] = useState(false);
  useEffect(() => {
    if (!orgId) return;
    try {
      setSkipped(window.localStorage.getItem(skipKey(orgId)) === '1');
    } catch {
      /* storage blocked: show it */
    }
  }, [orgId]);
  const numbers = (data?.numbers || []).filter((n) => n.kind !== 'none' && n.rechargeUrl);
  if (!canSee || skipped || !numbers.length) return null;
  const skip = () => {
    setSkipped(true);
    try {
      window.localStorage.setItem(skipKey(orgId), '1');
    } catch {
      /* private window: skip only for this visit */
    }
  };
  return (
    <Card withBorder radius="md" padding="sm" mt="md">
      <Stack gap="sm">
        <Group gap={8}>
          <IconWallet size={18} />
          <Text fw={600} size="sm">{t('webMore.whatsappBalance.suggestTitle')}</Text>
        </Group>
        <Text size="xs" c="dimmed">{t('webMore.whatsappBalance.suggestBody')}</Text>
        {numbers.map((n) => (
          <WhatsAppBalanceRow key={n.instanceId} n={n} />
        ))}
        <Group justify="flex-end">
          <Button size="xs" variant="subtle" onClick={skip}>
            {t('webMore.whatsappBalance.suggestSkip')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
