'use client';

import { NumberInput, Text, type NumberInputProps } from '@mantine/core';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { useCreditsPerUsd } from '@/utils/ai-credits-rate';

type Props = Omit<NumberInputProps, 'value' | 'onChange' | 'min' | 'step' | 'decimalScale' | 'prefix' | 'suffix'> & {
  /** The limit in whole credits, as the server stores it. null / 0 = no limit. */
  credits: number | null | undefined;
  onCreditsChange: (credits: number) => void;
};

/**
 * An AI spend limit people set in credits (owner 2026-11-25). The server stores the credit number
 * as typed and turns it into USD at the day's rate when it checks, so a rate change never moves the
 * owner's number. Owners and super admins also see a small "≈ $x" hint at today's rate.
 */
export function CreditLimitInput({ credits, onCreditsChange, description, ...rest }: Props) {
  const { t } = useT();
  const rate = useCreditsPerUsd();
  const { userRole, isSuperAdmin } = usePermissions();
  const seesUsd = isSuperAdmin || userRole === 'owner';
  const n = Number(credits) > 0 ? Math.round(Number(credits)) : 0;
  const hint = seesUsd && n > 0 && rate > 0 ? t('webAi.budget.usdHint', { usd: `$${(n / rate).toFixed(2)}` }) : null;
  return (
    <NumberInput
      {...rest}
      min={0}
      step={10}
      allowDecimal={false}
      allowNegative={false}
      thousandSeparator=","
      suffix={` ${t('webAiCredits.unit')}`}
      value={n}
      onChange={(v) => onCreditsChange(Number(v) > 0 ? Math.round(Number(v)) : 0)}
      description={
        description || hint ? (
          <>
            {description}
            {description && hint ? ' · ' : null}
            {hint ? (
              <Text span size="xs" c="dimmed">
                {hint}
              </Text>
            ) : null}
          </>
        ) : undefined
      }
    />
  );
}
