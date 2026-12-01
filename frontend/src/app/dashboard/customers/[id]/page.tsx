'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Textarea,
  Card,
  SimpleGrid,
  Box,
  Badge,
  Loader,
  Center,
  Modal,
  Table,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { CustomersService } from '@/services/customers.service';
import { StageBadge } from '@/components/leads/StageBadge';
import { useT } from '@/i18n/app';
import { SalesHistoryCard } from '@/components/sales/SalesHistoryCard';

// Same date look as the Customers list ("Nov 03, 2026"), and money in the deal's currency symbol.
const fmtDate = (d?: string | Date | null) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtMoney = (v?: string | number | null, currency = 'INR') => {
  const n = typeof v === 'number' ? v : parseFloat(v ?? '');
  if (!Number.isFinite(n) || n <= 0) return '—';
  try {
    return n.toLocaleString(undefined, { style: 'currency', currency, maximumFractionDigits: 0 });
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
};

export default function CustomerDetailPage() {
  const { t } = useT();
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const customerId = params.id as string;

  const [editModalOpened, setEditModalOpened] = useState(false);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formNotes, setFormNotes] = useState('');

  const { data: customer, isLoading } = useQuery({
    queryKey: ['customer', customerId],
    // Lists the page loops over stay lists even when the answer leaves them out.
    queryFn: () => CustomersService.get(customerId).then((c) => (c ? { ...c, purchases: c.purchases ?? [], deals: c.deals ?? [] } : c)),
    enabled: !!customerId,
  });

  useEffect(() => {
    if (customer) {
      setFormName(customer.name);
      setFormEmail(customer.email || '');
      setFormCompany(customer.company || '');
      setFormNotes(customer.notes || '');
    }
  }, [customer]);

  const updateMutation = useMutation({
    mutationFn: () =>
      CustomersService.update(customerId, {
        name: formName,
        email: formEmail || null,
        company: formCompany || null,
        notes: formNotes || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customer', customerId] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      setEditModalOpened(false);
      notifications.show({
        title: t('app.saved'),
        message: t('webSales.customers.detailsUpdated'),
        color: 'primary',
      });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webSales.customers.updateFailed'),
        color: 'danger',
      });
    },
  });

  const openEditModal = () => {
    if (!customer) return;
    setFormName(customer.name);
    setFormEmail(customer.email || '');
    setFormCompany(customer.company || '');
    setFormNotes(customer.notes || '');
    setEditModalOpened(true);
  };

  if (isLoading) {
    return (
      <Center style={{ height: '300px' }}>
        <Loader color="primary" />
      </Center>
    );
  }

  if (!customer) {
    return <Text>{t('webSales.customers.notFound')}</Text>;
  }

  return (
    <Stack gap="lg">
      <Group>
        <Button variant="subtle" color="neutral" onClick={() => router.push('/dashboard/customers')}>
          &larr; {t('webSales.customers.backToCustomers')}
        </Button>
      </Group>

      {/* HEADER */}
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Title order={2}>
            {customer.name}
          </Title>
          <Group gap="md" wrap="wrap">
            <Text size="sm" c="var(--color-text-primary)" fw={600}>
              📞 {customer.phone}
            </Text>
            {customer.company && (
              <Text size="sm" c="dimmed">
                🏢 {customer.company}
              </Text>
            )}
            {customer.email && (
              <Text size="sm" c="dimmed">
                ✉️ {customer.email}
              </Text>
            )}
          </Group>
          <Group gap="md" mt={2}>
            <Text size="xs" c="dimmed">
              {t('webSales.customers.firstWon')}: {fmtDate(customer.firstWonAt)}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webSales.customers.lastWon')}: {fmtDate(customer.lastWonAt)}
            </Text>
          </Group>
        </Stack>

        <Group>
          {customer.conversation && (
            <Button
              color="primary"
              variant="light"
              onClick={() => router.push(`/dashboard/inbox?conversationId=${customer.conversation!.id}`)}
            >
              {t('webSales.customers.openInbox')}
            </Button>
          )}
          <Button color="primary" onClick={openEditModal}>
            {t('webSales.customers.editDetails')}
          </Button>
        </Group>
      </Group>

      <SalesHistoryCard customerId={customerId} />

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
        {/* PURCHASE HISTORY */}
        <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
          <Stack gap="md">
            <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.customers.purchaseHistory')}</Text>
            {customer.purchases.length === 0 ? (
              <Text size="xs" c="dimmed">{t('webSales.customers.noPurchases')}</Text>
            ) : (
              <Table verticalSpacing="xs" horizontalSpacing="xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                    <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('app.date')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.customers.summary')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.customers.value')}</th>
                    <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.customers.deal')}</th>
                  </tr>
                </thead>
                <tbody>
                  {customer.purchases.map((p) => (
                    <tr key={p.id} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                      <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>
                        {fmtDate(p.closedAt)}
                      </td>
                      <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>
                        {p.summary || '—'}
                      </td>
                      <td style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                        {fmtMoney(p.value, p.currency || 'INR')}
                      </td>
                      <td>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="primary"
                          onClick={() => router.push(`/dashboard/leads/${p.leadId}`)}
                        >
                          {t('webSales.customers.viewLead')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Stack>
        </Card>

        {/* DEALS */}
        <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
          <Stack gap="md">
            <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSales.customers.deals')}</Text>
            {customer.deals.length === 0 ? (
              <Text size="xs" c="dimmed">{t('webSales.customers.noDeals')}</Text>
            ) : (
              <Stack gap="xs">
                {customer.deals.map((deal) => (
                  <Box
                    key={deal.id}
                    p="sm"
                    style={{
                      border: '1px solid var(--color-border-default)',
                      borderRadius: '8px',
                      background: 'var(--color-bg-subtle)',
                    }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                        <Group gap="xs">
                          <Badge color="neutral" variant="outline" size="xs">
                            {t('webSales.customers.dealN', { n: deal.dealSequence })}
                          </Badge>
                          <StageBadge
                            stageColor={undefined}
                            stageName={deal.stageName}
                            stageKind={deal.stageKind}
                            variant="light"
                            size="xs"
                          >
                            {deal.stageName || '—'}
                          </StageBadge>
                          {deal.isOpen && (
                            <Badge color="info" variant="light" size="xs">
                              {t('webSales.customers.open')}
                            </Badge>
                          )}
                        </Group>
                        <Text size="sm" fw={600} truncate>
                          {deal.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {fmtMoney(deal.value)} · {fmtDate(deal.createdAt)}
                        </Text>
                      </Stack>
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="primary"
                        onClick={() => {
                          if (deal.isOpen && deal.conversationId) {
                            router.push(`/dashboard/inbox?conversationId=${deal.conversationId}`);
                          } else {
                            router.push(`/dashboard/leads/${deal.id}`);
                          }
                        }}
                      >
                        {deal.isOpen ? t('webSales.customers.openInbox') : t('webSales.customers.viewLead')}
                      </Button>
                    </Group>
                  </Box>
                ))}
              </Stack>
            )}
          </Stack>
        </Card>
      </SimpleGrid>

      {/* NOTES */}
      {customer.notes && (
        <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
          <Stack gap="xs">
            <Text size="sm" fw={700} c="primary" tt="uppercase">{t('app.notes')}</Text>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{customer.notes}</Text>
          </Stack>
        </Card>
      )}

      {/* EDIT MODAL */}
      <Modal
        opened={editModalOpened}
        onClose={() => setEditModalOpened(false)}
        title={t('webSales.customers.editCustomer')}
        size="md"
        styles={{
          content: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' },
        }}
      >
        <Stack gap="md">
          <TextInput
            label={t('app.name')}
            value={formName}
            onChange={(e) => setFormName(e.currentTarget.value)}
            required
          />
          <TextInput
            label={t('webSales.customers.email')}
            type="email"
            value={formEmail}
            onChange={(e) => setFormEmail(e.currentTarget.value)}
          />
          <TextInput
            label={t('webSales.customers.company')}
            value={formCompany}
            onChange={(e) => setFormCompany(e.currentTarget.value)}
          />
          <Textarea
            label={t('app.notes')}
            rows={4}
            value={formNotes}
            onChange={(e) => setFormNotes(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="md">
            <Button variant="outline" color="neutral" onClick={() => setEditModalOpened(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="primary"
              loading={updateMutation.isPending}
              disabled={!formName.trim()}
              onClick={() => updateMutation.mutate()}
            >
              {t('webSales.customers.saveChanges')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
