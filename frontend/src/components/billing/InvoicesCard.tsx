'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Collapse, Group, Select, SimpleGrid, Stack, Table, Text, TextInput, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconFileInvoice, IconMailForward } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { GST_STATES } from '@/components/proformas/proforma-calc';
import { billingService, type BillingDetails } from '@/services/billing.service';
import { money } from '@/services/billing.service';

const STATE_OPTIONS = Object.entries(GST_STATES).map(([value, label]) => ({ value, label: `${label} (${value})` }));

/**
 * Settings → Plan & Billing → Invoices: the GST tax invoice of every Leadhood payment (made and
 * emailed automatically) and the buyer details printed on them (company name, GSTIN, address).
 */
export function InvoicesCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const invoices = useQuery({ queryKey: ['billing-invoices'], queryFn: billingService.invoices });
  const details = useQuery({ queryKey: ['billing-details'], queryFn: billingService.details });
  const [form, setForm] = useState<BillingDetails>({});
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (details.data) setForm(details.data);
  }, [details.data]);

  const save = useMutation({
    mutationFn: () => billingService.saveDetails(form),
    onSuccess: (d) => {
      qc.setQueryData(['billing-details'], d);
      setEditing(false);
      notifications.show({ color: 'success', message: t('webSettings.billing.invDetailsSaved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const download = useMutation({
    mutationFn: billingService.invoicePdf,
    onSuccess: (r) => window.open(r.url, '_blank', 'noopener'),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const resend = useMutation({
    mutationFn: billingService.resendInvoice,
    onSuccess: (r) =>
      notifications.show({
        color: r.ok ? 'success' : 'warning',
        message: r.ok ? t('webSettings.billing.invResent', { to: r.to ?? '' }) : t('webSettings.billing.invResendFailed'),
      }),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const set = (k: keyof BillingDetails) => (v: string | null) => setForm((f) => ({ ...f, [k]: v }));
  const d = details.data;
  const rows = invoices.data ?? [];

  return (
    <Card withBorder radius="md" padding="lg" id="invoices">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <div>
            <Group gap="xs">
              <IconFileInvoice size={20} />
              <Title order={4}>{t('webSettings.billing.invTitle')}</Title>
            </Group>
            <Text size="sm" c="dimmed" mt={4}>
              {t('webSettings.billing.invHelp')}
            </Text>
          </div>
          <Button variant="light" size="xs" onClick={() => setEditing((v) => !v)}>
            {t('webSettings.billing.invDetailsEdit')}
          </Button>
        </Group>

        <Text size="sm">
          <Text span fw={600}>
            {t('webSettings.billing.invBillTo')}{' '}
          </Text>
          {d?.legalName || t('webSettings.billing.invNoName')}
          {d?.gstin ? ` · GSTIN ${d.gstin}` : ` · ${t('webSettings.billing.invNoGstin')}`}
          {d?.email ? ` · ${d.email}` : ''}
        </Text>

        <Collapse expanded={editing}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput
                label={t('webSettings.billing.invLegalName')}
                value={form.legalName ?? ''}
                onChange={(e) => set('legalName')(e.currentTarget.value)}
              />
              <TextInput
                label={t('webSettings.billing.invGstin')}
                description={t('webSettings.billing.invGstinHelp')}
                value={form.gstin ?? ''}
                maxLength={15}
                onChange={(e) => set('gstin')(e.currentTarget.value.toUpperCase())}
              />
              <Select
                label={t('webSettings.billing.invState')}
                data={STATE_OPTIONS}
                searchable
                clearable
                value={form.stateCode ?? null}
                onChange={set('stateCode')}
                disabled={!!form.gstin}
              />
              <TextInput
                label={t('webSettings.billing.invEmail')}
                description={t('webSettings.billing.invEmailHelp')}
                value={form.email ?? ''}
                onChange={(e) => set('email')(e.currentTarget.value)}
              />
            </SimpleGrid>
            <Textarea
              label={t('webSettings.billing.invAddress')}
              autosize
              minRows={2}
              value={form.address ?? ''}
              onChange={(e) => set('address')(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setEditing(false)}>
                {t('webSettings.billing.invCancel')}
              </Button>
              <Button loading={save.isPending} onClick={() => save.mutate()}>
                {t('webSettings.billing.invSave')}
              </Button>
            </Group>
          </Stack>
        </Collapse>

        {rows.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSettings.billing.invEmpty')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={560}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSettings.billing.invColNumber')}</Table.Th>
                  <Table.Th>{t('webSettings.billing.invColDate')}</Table.Th>
                  <Table.Th>{t('webSettings.billing.invColFor')}</Table.Th>
                  <Table.Th ta="right">{t('webSettings.billing.invColTotal')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {r.number}
                      </Text>
                    </Table.Td>
                    <Table.Td>{dayjs(r.issuedAt).format('D MMM YYYY')}</Table.Td>
                    <Table.Td>
                      <Text size="sm" lineClamp={2}>
                        {r.description}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="sm" fw={600}>
                        {money(r.total, r.currency ?? 'INR')}
                      </Text>
                      {r.gst > 0 && (
                        <Text size="xs" c="dimmed">
                          {t('webSettings.billing.invGstPart', { gst: money(r.gst, 'INR') })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <Button
                          size="xs"
                          variant="light"
                          leftSection={<IconDownload size={14} />}
                          loading={download.isPending && download.variables === r.id}
                          onClick={() => download.mutate(r.id)}
                        >
                          {t('webSettings.billing.invDownload')}
                        </Button>
                        <Button
                          size="xs"
                          variant="subtle"
                          leftSection={<IconMailForward size={14} />}
                          loading={resend.isPending && resend.variables === r.id}
                          onClick={() => resend.mutate(r.id)}
                        >
                          {t('webSettings.billing.invEmailAgain')}
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>
    </Card>
  );
}
