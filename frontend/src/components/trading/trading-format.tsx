'use client';

import { Alert, Badge, Card, Group, Stack, Text, Title, type MantineColor } from '@mantine/core';
import { IconClockPause } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { isRouteMissing, num, type TradeAutonomy, type TradeStage } from '@/services/trading.service';

/** Card look shared by the trading pages (theme tokens, dark mode safe). */
export const tradeCard = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };

const STAGE_COLOR: Record<TradeStage, MantineColor> = {
  NEW: 'blue',
  MATCHING: 'blue',
  IN_STOCK: 'teal',
  SOURCING: 'cyan',
  QUOTES_IN: 'cyan',
  OFFERED: 'indigo',
  NEGOTIATING: 'violet',
  AGREED: 'grape',
  VENDOR_RECONFIRMED: 'grape',
  PI_SENT: 'orange',
  ADVANCE_PAID: 'green',
  PO_SENT: 'green',
  QC_PENDING: 'yellow',
  QC_APPROVED: 'lime',
  DISPATCHED: 'teal',
  DELIVERED: 'teal',
  CLOSED: 'gray',
  LOST: 'red',
  ESCALATED: 'red',
  ON_HOLD: 'gray',
};

export const stageLabel = (t: AppT, s: TradeStage) => t(`webTrading.stage.${s}` as AppKey);
export const autonomyLabel = (t: AppT, a: TradeAutonomy) => t(`webTrading.autonomy.${a}` as AppKey);

/** Known keys translate; anything new from the server shows as plain words. */
export function codeLabel(t: AppT, group: string, code: string | null | undefined): string {
  if (!code) return '—';
  const key = `webTrading.${group}.${code}` as AppKey;
  const text = t(key);
  return text === key ? code.replace(/_/g, ' ') : text;
}

export function StageBadge({ t, stage, size = 'sm' }: { t: AppT; stage: TradeStage; size?: 'xs' | 'sm' | 'md' }) {
  return (
    <Badge color={STAGE_COLOR[stage] ?? 'gray'} variant="light" size={size} tt="none">
      {stageLabel(t, stage)}
    </Badge>
  );
}

export function AutonomyBadge({ t, autonomy }: { t: AppT; autonomy: TradeAutonomy }) {
  const color = autonomy === 'auto' ? 'green' : autonomy === 'assisted' ? 'blue' : 'gray';
  return (
    <Badge color={color} variant="outline" size="sm" tt="none">
      {autonomyLabel(t, autonomy)}
    </Badge>
  );
}

/** ₹1,23,450 style money; '—' when unknown. */
export function money(v: unknown, currency = 'INR', locale = 'en-IN'): string {
  const n = num(v as string | number | null);
  if (n === null) return '—';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString(locale)}`;
  }
}

export function qtyText(v: unknown, unit?: string | null): string {
  const n = num(v as string | number | null);
  return n === null ? '—' : `${n.toLocaleString()} ${unit ?? ''}`.trim();
}

export function errText(err: unknown, t: AppT): string {
  if (isRouteMissing(err)) return t('webTrading.notLive');
  return (err as { message?: string } | null)?.message || t('app.tryAgain');
}

export function dateTime(v: string | null | undefined, locale: string): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Shown in a panel whose server part (builder A or B) is not live yet. */
export function NotLive({ t }: { t: AppT }) {
  return (
    <Alert variant="light" color="gray" icon={<IconClockPause size={18} />} p="sm">
      <Text size="sm">{t('webTrading.notLive')}</Text>
    </Alert>
  );
}

/** A titled panel card; `right` holds the panel's buttons (video slot, actions). */
export function Panel({ title, side, right, children }: { title: string; side?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <Card padding="md" radius="md" style={tradeCard}>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <Title order={5}>{title}</Title>
            {side}
          </Group>
          {right}
        </Group>
        {children}
      </Stack>
    </Card>
  );
}

/** Which side a panel belongs to: the trader sees both, labelled clearly. */
export function SideBadge({ t, side }: { t: AppT; side: 'customer' | 'vendor' | 'internal' }) {
  const color = side === 'customer' ? 'blue' : side === 'vendor' ? 'orange' : 'gray';
  return (
    <Badge color={color} variant="dot" size="sm" tt="none">
      {t(`webTrading.side.${side}` as AppKey)}
    </Badge>
  );
}

/**
 * "Customer: X · Vendor: Y" on internal cards (Today, approvals). Each side keeps the colour of its
 * SideBadge so the trader never mixes them up. Nothing when neither name is known.
 */
export function SidesLine({ customerName, vendorName }: { customerName?: string | null; vendorName?: string | null }) {
  const { t } = useT();
  if (!customerName && !vendorName) return null;
  return (
    <Group gap="xs" wrap="wrap">
      {customerName ? (
        <Badge color="blue" variant="dot" size="sm" tt="none" maw="100%">
          {t('webTrading.who.customer', { name: customerName })}
        </Badge>
      ) : null}
      {vendorName ? (
        <Badge color="orange" variant="dot" size="sm" tt="none" maw="100%">
          {t('webTrading.who.vendor', { name: vendorName })}
        </Badge>
      ) : null}
    </Group>
  );
}

export function EmptyLine({ children }: { children: ReactNode }) {
  return (
    <Text size="sm" c="dimmed" py="xs">
      {children}
    </Text>
  );
}
