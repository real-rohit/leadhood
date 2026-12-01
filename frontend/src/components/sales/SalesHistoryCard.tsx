'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Button, Card, Group, Loader, Stack, Text } from '@mantine/core';
import { IconPlus, IconReceipt } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { SALES_KEYS, SalesService, isSalesModuleOff } from '@/services/sales.service';
import { SALE_STATUS, itemsSummary, saleDay, saleMoney, useSalesSettings } from './sales-format';
import { WonButtons } from './SaleActions';
import { SaleDetailDrawer } from './SaleDetailDrawer';
import { SaleEditor } from './SaleEditor';
import classes from './sales.module.css';

/** "Sales" section on a lead page or a customer page. Renders nothing while the sales ledger is off. */
export function SalesHistoryCard({ leadId, customerId, leadLabel }: { leadId?: string; customerId?: string; leadLabel?: string | null }) {
  const { t, locale } = useT();
  const settingsQ = useSalesSettings();
  const on = Boolean(settingsQ.data?.moduleOn);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: leadId ? SALES_KEYS.lead(leadId) : SALES_KEYS.customer(customerId || ''),
    queryFn: () => (leadId ? SalesService.forLead(leadId) : SalesService.forCustomer(customerId!)),
    enabled: on && Boolean(leadId || customerId),
    retry: false,
  });
  if (!on || (q.isError && isSalesModuleOff(q.error))) return null;
  const rows = q.data?.items ?? [];
  const currency = rows[0]?.currency || settingsQ.data?.defaultCurrency || 'INR';

  return (
    <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
      <Stack gap="sm">
        <Group justify="space-between" align="center">
          <Group gap={6}>
            <IconReceipt size={18} color="var(--mantine-color-primary-6)" />
            <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webSalesLedger.section.title')}</Text>
          </Group>
          {leadId && (
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)}>
              {t('webSalesLedger.page.add')}
            </Button>
          )}
        </Group>
        {q.isLoading ? (
          <Loader size="sm" />
        ) : q.isError ? (
          <Text size="xs" c="red">{t('webSalesLedger.page.loadFailed')}</Text>
        ) : rows.length === 0 ? (
          <Text size="xs" c="dimmed">{t('webSalesLedger.section.empty')}</Text>
        ) : (
          <>
            <Text size="xs" c="dimmed">
              {t('webSalesLedger.section.summary', { n: q.data!.total, value: saleMoney(q.data!.totalValue, currency) })}
            </Text>
            <div className={classes.panel}>
              {rows.slice(0, 20).map((s) => {
                const st = SALE_STATUS[s.status];
                return (
                  <div key={s.id} className={classes.cardRow} onClick={() => setOpenId(s.id)}>
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <Stack gap={2} style={{ minWidth: 0 }}>
                        <Text size="sm" fw={500} truncate>
                          {itemsSummary(t, s.items) || t('webSalesLedger.items.none')}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {saleDay(s.saleDate, locale)}
                          {s.salespersonDisplayName ? ` · ${s.salespersonDisplayName}` : ''}
                        </Text>
                      </Stack>
                      <Stack gap={2} align="flex-end">
                        <Text size="sm" fw={600} className={classes.num}>
                          {s.value === null ? t('webSalesLedger.badge.noValue') : saleMoney(s.value, s.currency)}
                        </Text>
                        <Badge size="xs" variant="light" color={st.color}>{t(st.label)}</Badge>
                      </Stack>
                    </Group>
                    {s.winState === 'proposed' && s.status !== 'cancelled' && (
                      <Group mt={6} gap="xs">
                        <Text size="xs" c="dimmed">{t('webSalesLedger.won.ask')}</Text>
                        <WonButtons saleId={s.id} size="compact-xs" />
                      </Group>
                    )}
                  </div>
                );
              })}
            </div>
            <Anchor component={Link} href={leadId ? `/dashboard/sales?leadId=${leadId}` : `/dashboard/sales?customerId=${customerId}`} size="xs">
              {t('webSalesLedger.section.viewAll')}
            </Anchor>
          </>
        )}
      </Stack>
      <SaleDetailDrawer saleId={openId} onClose={() => setOpenId(null)} />
      {leadId && <SaleEditor opened={adding} onClose={() => setAdding(false)} defaultLeadId={leadId} leadLabel={leadLabel} />}
    </Card>
  );
}
