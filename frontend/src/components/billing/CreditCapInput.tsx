'use client';

import { NumberInput, type NumberInputProps } from '@mantine/core';
import { useT } from '@/i18n/app';
import { capCreditsForUsd, usdForCredits, useCreditsPerUsd } from '@/utils/ai-credits-rate';

type Props = Omit<NumberInputProps, 'value' | 'onChange' | 'min' | 'max' | 'step' | 'decimalScale' | 'prefix' | 'suffix'> & {
  /** The cap as the server stores it (USD). null / '' = no cap. */
  usd: number | null | undefined | '';
  /** Gets the USD the server stores (null when the field is cleared). */
  onUsdChange: (usd: number | null) => void;
  /** Highest cap the server accepts, in USD. */
  maxUsd?: number;
};

/**
 * An AI spend cap people set in credits. The server keeps caps in USD; this shows and takes whole
 * credits (credits per USD from GET /ai/credits) and hands back USD.
 */
export function CreditCapInput({ usd, onUsdChange, maxUsd, disabled, ...rest }: Props) {
  const { t } = useT();
  const rate = useCreditsPerUsd();
  const shown = usd === '' || usd === null || usd === undefined ? '' : capCreditsForUsd(usd, rate) ?? '';
  return (
    <NumberInput
      {...rest}
      min={0}
      max={maxUsd !== undefined && rate > 0 ? Math.floor(maxUsd * rate) : undefined}
      step={10}
      allowDecimal={false}
      thousandSeparator=","
      suffix={` ${t('webAiCredits.unit')}`}
      disabled={disabled || !(rate > 0)}
      value={shown}
      onChange={(v) => {
        if (v === '' || v === null) return onUsdChange(null);
        const usdValue = usdForCredits(v, rate);
        onUsdChange(maxUsd !== undefined ? Math.min(maxUsd, usdValue) : usdValue);
      }}
    />
  );
}
