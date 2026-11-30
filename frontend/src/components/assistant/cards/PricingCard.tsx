'use client';

/**
 * Rate check (`pricing` block): configured list / floor / authority first, then the zero-config
 * observed range ("Recently quoted ₹X–Y"). The verdict is the headline; a missing setup is only a
 * muted hint. Ask boss carries the numbers.
 */
import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { IconCurrencyRupee } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { AssistantBlock, PricingRow, PricingVerdict } from '@/services/assistant.service';
import { AskBossButton, CardShell, dayLabel, money, type CompanionCtx } from './cardKit';

type PricingBlock = Extract<AssistantBlock, { type: 'pricing' }>;

const VERDICT: Record<PricingVerdict, { key: AppKey; color: string }> = {
  ok: { key: 'webAgent.pricing.verdict.ok', color: 'success' },
  needs_approval: { key: 'webAgent.pricing.verdict.needs_approval', color: 'warning' },
  below_floor: { key: 'webAgent.pricing.verdict.below_floor', color: 'danger' },
  no_data: { key: 'webAgent.pricing.verdict.no_data', color: 'neutral' },
};

export function observedRange(row: PricingRow, locale: string): string | null {
  const o = row.observed;
  if (!o) return null;
  const unit = row.unit ? ` /${row.unit}` : '';
  const a = money(o.min, row.currency, locale);
  const b = money(o.max, row.currency, locale);
  return `${o.min === o.max ? a : `${a}–${b}`}${unit}`;
}

/** The rate line a draft may include (only when the verdict is ok). */
export function okRateLine(block: PricingBlock, locale: string): string | null {
  if (block.verdict !== 'ok') return null;
  const row = block.rows.find((r) => r.listPrice || r.observed);
  if (!row) return null;
  const price = row.listPrice ?? row.observed?.max ?? null;
  if (!price) return null;
  return `${row.name}: ${money(price, row.currency, locale)}${row.unit ? ` /${row.unit}` : ''}`;
}

export function PricingCard({ block, ctx }: { block: PricingBlock; ctx: CompanionCtx }) {
  const { t, locale } = useT();
  const v = VERDICT[block.verdict] ?? VERDICT.no_data;
  const prefill = [
    `${block.lead.displayName}:`,
    ...block.rows.map((r) =>
      [r.name, r.listPrice ? `list ${money(r.listPrice, r.currency, locale)}` : null, r.floorPrice ? `floor ${money(r.floorPrice, r.currency, locale)}` : null, observedRange(r, locale)]
        .filter(Boolean)
        .join(' · '),
    ),
  ].join('\n');

  if (!block.rows.length) {
    return (
      <CardShell title={t('webCompanion.pricing.title')} icon={<IconCurrencyRupee size={16} />} testId="agent-pricing-card">
        <Text size="sm" c="dimmed">
          {t('webAgent.pricing.noProducts')}
        </Text>
        {ctx.openProducts ? (
          <Button size="xs" variant="light" w="fit-content" onClick={() => ctx.openProducts?.(block.lead)}>
            {t('webAgent.pricing.pickProducts')}
          </Button>
        ) : null}
      </CardShell>
    );
  }

  return (
    <CardShell
      title={t('webCompanion.pricing.title')}
      icon={<IconCurrencyRupee size={16} />}
      right={
        <Badge size="sm" variant="light" color={v.color} style={{ textTransform: 'none' }}>
          {t(v.key)}
        </Badge>
      }
      testId="agent-pricing-card"
    >
      {block.rows.map((r) => {
        const range = observedRange(r, locale);
        return (
          <Stack key={r.productId || r.name} gap={0}>
            <Text size="sm" fw={600} lineClamp={1}>
              {r.name}
            </Text>
            <Group gap={8} wrap="wrap">
              {r.listPrice ? <Text size="xs">{t('webCompanion.pricing.list', { price: money(r.listPrice, r.currency, locale) })}</Text> : null}
              {r.floorPrice ? <Text size="xs">{t('webCompanion.pricing.floor', { price: money(r.floorPrice, r.currency, locale) })}</Text> : null}
              {r.allowedDiscountPct ? <Text size="xs">{t('webCompanion.pricing.upTo', { n: r.allowedDiscountPct })}</Text> : null}
              {r.exportFob ? <Text size="xs">{t('webCompanion.pricing.fob', { price: money(r.exportFob, 'USD', locale) })}</Text> : null}
              {r.rule ? (
                <Text size="xs" c="dimmed">
                  {r.rule}
                </Text>
              ) : null}
            </Group>
            {range && r.observed ? (
              <Text size="xs" c="dimmed">
                {t('webAgent.pricing.recentlyQuoted', { range, n: r.observed.count, date: dayLabel(r.observed.lastAt, locale) })}
              </Text>
            ) : null}
          </Stack>
        );
      })}
      {block.verdict === 'no_data' ? <Text size="sm">{t('webAgent.pricing.noData')}</Text> : null}
      {block.note ? (
        <Text size="xs" c="dimmed">
          {block.note}
        </Text>
      ) : null}
      {!block.configured ? (
        <Text size="xs" c="dimmed">
          {block.authorityNote || t('webAgent.pricing.authorityNote')}
        </Text>
      ) : null}
      {block.verdict !== 'ok' ? <AskBossButton lead={block.lead} prefill={prefill} /> : null}
    </CardShell>
  );
}
