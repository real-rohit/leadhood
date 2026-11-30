'use client';

import React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Badge, Button, Card, Group, Loader, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconShoppingCart } from '@tabler/icons-react';
import { CommerceService, type CartOrderStatus, type LeadCart } from '@/services/commerce.service';
import { useT } from '@/i18n/app';

const STATUS_COLOR: Record<CartOrderStatus, string> = {
  new: 'info',
  cancelled: 'neutral',
  proforma_draft: 'warning',
  waiting_approval: 'warning',
  proforma_ready: 'info',
  proforma_sent: 'info',
  accepted: 'success',
  part_paid: 'success',
  paid: 'success',
  closed: 'neutral',
};

const money = (n: number | null | undefined, currency: string | null | undefined) =>
  n == null ? '' : `${currency ? `${currency} ` : ''}${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const day = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** A lead's carts (orders from chat) with their order status and "Make proforma invoice". */
export function LeadCartsPanel({ leadId, hideWhenEmpty }: { leadId: string; hideWhenEmpty?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['lead-carts', leadId];
  const { data: carts = [], isLoading } = useQuery({ queryKey: key, queryFn: () => CommerceService.carts(leadId) });
  const done = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['proformas'] });
  };
  const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const convert = useMutation({
    mutationFn: (id: string) => CommerceService.convert(id),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webCommerce.cart.converted') });
      done();
    },
    onError,
  });
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: 'open' | 'cancelled' }) => CommerceService.updateCart(v.id, { status: v.status }),
    onSuccess: done,
    onError,
  });

  if (isLoading) return <Loader size="sm" />;
  if (!carts.length) return hideWhenEmpty ? null : <Text size="xs" c="dimmed">{t('webCommerce.cart.none')}</Text>;

  return (
    <Stack gap="xs">
      {carts.map((c: LeadCart) => (
        <Paper key={c.id} withBorder p="sm" radius="md">
          <Group justify="space-between" gap="xs" mb={4} wrap="nowrap">
            <Text size="xs" c="dimmed">
              {t(c.source === 'whatsapp_order' ? 'webCommerce.cart.fromWhatsapp' : 'webCommerce.cart.byTeam')} · {day(c.createdAt)}
            </Text>
            <Badge size="sm" color={STATUS_COLOR[c.orderStatus]} variant="light">{t(`webCommerce.status.${c.orderStatus}`)}</Badge>
          </Group>
          <Stack gap={2}>
            {c.items.map((i) => (
              <Group key={i.retailerId} justify="space-between" gap="xs" wrap="nowrap">
                <Text size="sm" lineClamp={1}>{i.quantity} × {i.name}</Text>
                <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>{money(i.unitPrice, i.currency)}</Text>
              </Group>
            ))}
          </Stack>
          {c.total > 0 && <Text size="sm" fw={600} mt={4}>{t('webCommerce.cart.total', { total: money(c.total, c.currency) })}</Text>}
          {c.note && <Text size="xs" c="dimmed" mt={2}>{t('webCommerce.cart.note', { note: c.note })}</Text>}
          {c.proforma && (
            <Text size="xs" mt={4}>
              <Anchor component={Link} href={`/dashboard/proformas?open=${c.proforma.id}`} size="xs">
                {t('webCommerce.cart.openPi', { number: c.proforma.number || t('webCommerce.cart.draftPi') })}
              </Anchor>
              {c.proforma.received > 0 && ` · ${t('webCommerce.cart.received', { amount: money(c.proforma.received, c.proforma.currency) })}`}
            </Text>
          )}
          {c.status !== 'converted' && (
            <Group gap="xs" mt="xs">
              {c.status === 'open' ? (
                <>
                  <Button size="xs" loading={convert.isPending && convert.variables === c.id} onClick={() => convert.mutate(c.id)}>
                    {t('webCommerce.cart.makePi')}
                  </Button>
                  <Button size="xs" variant="default" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: c.id, status: 'cancelled' })}>
                    {t('webCommerce.cart.cancel')}
                  </Button>
                </>
              ) : (
                <Button size="xs" variant="default" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: c.id, status: 'open' })}>
                  {t('webCommerce.cart.reopen')}
                </Button>
              )}
            </Group>
          )}
        </Paper>
      ))}
    </Stack>
  );
}

/** Lead page card around the panel. */
export function LeadCartsCard({ leadId }: { leadId: string }) {
  const { t } = useT();
  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="md">
        <Group gap={6}>
          <IconShoppingCart size={18} color="var(--mantine-color-primary-6)" />
          <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webCommerce.cart.title')}</Text>
        </Group>
        <LeadCartsPanel leadId={leadId} />
      </Stack>
    </Card>
  );
}
