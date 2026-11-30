'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Group, Loader, ScrollArea, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import { useT, type AppKey } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  SALES_KEYS,
  SalesService,
  type SalesFilters,
  type SalesGroupBy,
  type SalesPeriod,
  type SalesTotalsGroup,
} from '@/services/sales.service';
import { saleDay, saleMoney } from './sales-format';
import { MoneyParts } from './SaleValueParts';
import classes from './sales.module.css';

const GROUPS: SalesGroupBy[] = ['period', 'salesperson', 'customer', 'family', 'leadSource'];
const PERIODS: SalesPeriod[] = ['day', 'week', 'month'];

/** Totals of the filtered sales, grouped by period / salesperson / customer / family / lead source. */
export function SalesTotalsView({ filters, currency }: { filters: SalesFilters; currency: string }) {
  const { t, locale } = useT();
  const [groupBy, setGroupBy] = useState<SalesGroupBy>('period');
  const [period, setPeriod] = useState<SalesPeriod>('month');
  const f = { ...filters, limit: undefined, offset: undefined };
  const q = useQuery({
    queryKey: SALES_KEYS.totals(groupBy, period, f),
    queryFn: () => SalesService.totals(groupBy, period, f),
  });
  const groups = q.data?.groups ?? [];
  const max = Math.max(1, ...groups.map((g) => g.value));

  const label = (g: SalesTotalsGroup) => {
    if (groupBy === 'period') {
      if (period === 'month') {
        const d = new Date(`${g.key}T00:00:00`);
        return Number.isNaN(d.getTime()) ? g.key : d.toLocaleDateString(locale || 'en-IN', { month: 'short', year: 'numeric' });
      }
      return saleDay(g.key, locale);
    }
    return g.label || t('webSalesLedger.totals.notSet');
  };

  return (
    <Stack gap="sm">
      <Group gap="sm" wrap="wrap">
        <ScrollArea type="never" maw="100%">
          <SegmentedControl
            size="xs"
            value={groupBy}
            onChange={(v) => setGroupBy(v as SalesGroupBy)}
            data={GROUPS.map((g) => ({ value: g, label: t(`webSalesLedger.g.${g}` as AppKey) }))}
            aria-label={t('webSalesLedger.totals.groupBy')}
          />
        </ScrollArea>
        {groupBy === 'period' && (
          <SegmentedControl
            size="xs"
            value={period}
            onChange={(v) => setPeriod(v as SalesPeriod)}
            data={PERIODS.map((p) => ({ value: p, label: t(`webSalesLedger.p.${p}` as AppKey) }))}
          />
        )}
      </Group>
      <div className={classes.panel}>
        {q.isLoading ? (
          <Group justify="center" p="lg">
            <Loader size="sm" />
          </Group>
        ) : q.isError ? (
          <Alert m="sm" color="red" variant="light" title={t('webSalesLedger.page.loadFailed')}>
            {readableApiErrorMessage(q.error)}
          </Alert>
        ) : groups.length === 0 ? (
          <Text p="lg" size="sm" c="dimmed">
            {t('webSalesLedger.totals.empty')}
          </Text>
        ) : (
          <ScrollArea>
            <Table miw={560} verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t(`webSalesLedger.g.${groupBy}` as AppKey)}</Table.Th>
                  <Table.Th className={classes.num}>{t('webSalesLedger.totals.colSales')}</Table.Th>
                  <Table.Th className={classes.num}>{t('webSalesLedger.totals.colValue')}</Table.Th>
                  <Table.Th className={classes.num}>{t('webSalesLedger.totals.colPaid')}</Table.Th>
                  <Table.Th className={classes.num}>{t('webSalesLedger.totals.colNoValue')}</Table.Th>
                  <Table.Th className={classes.num}>{t('webSalesLedger.totals.colEstimated')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {groups.map((g) => (
                  <Table.Tr key={g.key}>
                    <Table.Td>
                      <Text size="sm">{label(g)}</Text>
                      <Box className={classes.barTrack} maw={220}>
                        <div className={classes.bar} style={{ width: `${Math.max(2, (g.value / max) * 100)}%` }} />
                      </Box>
                    </Table.Td>
                    <Table.Td className={classes.num}>{g.sales}</Table.Td>
                    <Table.Td className={classes.num}>
                      <MoneyParts value={g.value} currency={g.currency || currency} byCurrency={g.byCurrency} converted={g.converted} />
                    </Table.Td>
                    <Table.Td className={classes.num}>{saleMoney(g.paid, g.currency || currency)}</Table.Td>
                    <Table.Td className={classes.num}>{g.missingValue || '—'}</Table.Td>
                    <Table.Td className={classes.num}>{g.estimatedValue || '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
              <Table.Tfoot>
                <Table.Tr>
                  <Table.Th>{t('webSalesLedger.totals.total')}</Table.Th>
                  <Table.Th className={classes.num}>{q.data!.sales}</Table.Th>
                  <Table.Th className={classes.num}>
                    <MoneyParts
                      value={q.data!.value}
                      currency={q.data!.currency || currency}
                      byCurrency={q.data!.byCurrency}
                      converted={q.data!.converted}
                    />
                  </Table.Th>
                  <Table.Th className={classes.num}>
                    {saleMoney(
                      groups.filter((g) => (g.currency || currency) === (q.data!.currency || currency)).reduce((a, g) => a + g.paid, 0),
                      q.data!.currency || currency,
                    )}
                  </Table.Th>
                  <Table.Th className={classes.num}>{groups.reduce((a, g) => a + g.missingValue, 0) || '—'}</Table.Th>
                  <Table.Th className={classes.num}>{groups.reduce((a, g) => a + g.estimatedValue, 0) || '—'}</Table.Th>
                </Table.Tr>
              </Table.Tfoot>
            </Table>
          </ScrollArea>
        )}
      </div>
    </Stack>
  );
}
