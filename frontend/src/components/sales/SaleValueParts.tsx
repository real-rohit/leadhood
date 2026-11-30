'use client';

import { Stack, Text } from '@mantine/core';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import type { ConvertedTotal, CurrencyAmount, Sale, SaleMissingReason } from '@/services/sales.service';
import { saleDay, saleMoney } from './sales-format';

/**
 * Package S3 pieces shared by the sales page, totals and the confirm list: money per currency (never
 * added across currencies), the estimate basis in plain words, why a sale has no value.
 */

/** The main total, then other currencies and the converted total (owner's reporting currency). */
export function MoneyParts({
  value,
  currency,
  byCurrency,
  converted,
}: {
  value: number;
  currency: string;
  byCurrency?: CurrencyAmount[];
  converted?: ConvertedTotal | null;
}) {
  const { t } = useT();
  const others = (byCurrency ?? []).filter((c) => c.currency !== currency && c.value);
  return (
    <Stack gap={0} align="inherit">
      <span>{saleMoney(value, currency)}</span>
      {others.length > 0 && (
        <Text size="xs" c="dimmed" component="span">
          {others.map((c) => `+ ${saleMoney(c.value, c.currency)}`).join(' ')}
        </Text>
      )}
      {converted && others.length > 0 && (
        <Text size="xs" c="dimmed" component="span">
          {t('webSalesValue.money.converted', { value: saleMoney(converted.value, converted.currency) })}
          {converted.unconverted.length ? ` ${t('webSalesValue.money.noRate', { list: converted.unconverted.map((u) => u.currency).join(', ') })}` : ''}
        </Text>
      )}
    </Stack>
  );
}

const REASONS: SaleMissingReason[] = ['no_items', 'no_quantity', 'no_price', 'price_on_request', 'unit_mismatch', 'unit_unknown', 'mixed_currency'];

export function missingReasonLabel(t: AppT, reason: SaleMissingReason | null | undefined) {
  return reason && REASONS.includes(reason) ? t(`webSalesValue.reason.${reason}` as AppKey) : t('webSalesValue.reason.unknown');
}

/** "875 sqft × ₹219 (price of Cappuccino White on 20 Nov 2026)" per line, in the reader's language. */
export function basisLines(t: AppT, sale: Pick<Sale, 'valueBasis'>, locale?: string): string[] {
  return (sale.valueBasis?.lines ?? []).map((l) => {
    const qty = `${l.quantity}${l.unit ? ` ${l.unit}` : ''}`;
    const where =
      l.source === 'proforma'
        ? t('webSalesValue.basis.proforma', { number: l.proformaNumber || '', date: l.priceDate ? saleDay(l.priceDate, locale) : '' })
        : t('webSalesValue.basis.product', { name: l.productName || '', date: l.priceDate ? saleDay(l.priceDate, locale) : '' });
    return `${qty} × ${saleMoney(l.rate, l.currency)} (${where})`;
  });
}

/** How the value was reached, one short line: estimate basis, missing reason, or who gave it. */
export function ValueHow({ sale }: { sale: Sale }) {
  const { t, locale } = useT();
  if (sale.valueStanding === 'estimated') {
    const lines = basisLines(t, sale, locale);
    return (
      <Text size="xs" c="dimmed">
        {t('webSalesValue.basis.title')} {lines.join(' + ') || sale.valueBasis?.text || ''}
      </Text>
    );
  }
  if (sale.valueStanding === 'missing') {
    return (
      <Text size="xs" c="dimmed">
        {sale.valueSkipped ? t('webSalesValue.reason.skipped') : missingReasonLabel(t, sale.valueMissingReason)}
        {sale.valueAsked ? ` · ${t('webSalesValue.asked')}` : ''}
      </Text>
    );
  }
  const g = sale.valueGivenBy;
  if (!g) return null;
  return (
    <Text size="xs" c="dimmed">
      {g.via === 'whatsapp_group'
        ? t('webSalesValue.given.group', { name: g.name || g.phone || '' })
        : g.confirmedEstimate
          ? t('webSalesValue.given.confirmedEstimate')
          : t('webSalesValue.given.person')}
    </Text>
  );
}
