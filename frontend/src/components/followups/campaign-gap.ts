import type { AppT } from '@/i18n/app';

export type CampaignGapUnit = 'minutes' | 'hours' | 'days' | 'weeks';

export const CAMPAIGN_GAP_UNIT_OPTIONS: {
  value: CampaignGapUnit;
  label: string;
  minutes: number;
}[] = [
  { value: 'minutes', label: 'Minutes', minutes: 1 },
  { value: 'hours', label: 'Hours', minutes: 60 },
  { value: 'days', label: 'Days', minutes: 1_440 },
  { value: 'weeks', label: 'Weeks', minutes: 10_080 },
];

/** Screen label for a gap unit in the reader's language. */
export function campaignGapUnitLabel(unit: CampaignGapUnit, t: AppT): string {
  const labels: Record<CampaignGapUnit, string> = {
    minutes: t('webWork.fu.unitMinutes'),
    hours: t('webWork.fu.unitHours'),
    days: t('webWork.fu.unitDays'),
    weeks: t('webWork.fu.unitWeeks'),
  };
  return labels[unit];
}

function unitMinutes(unit: CampaignGapUnit): number {
  return CAMPAIGN_GAP_UNIT_OPTIONS.find((item) => item.value === unit)?.minutes ?? 1;
}

export function splitCampaignGap(totalMinutes?: number | null): {
  amount: number;
  unit: CampaignGapUnit;
} {
  const parsed = Number(totalMinutes);
  const minutes =
    Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 90;
  if (minutes % 10_080 === 0) return { amount: minutes / 10_080, unit: 'weeks' };
  if (minutes % 1_440 === 0) return { amount: minutes / 1_440, unit: 'days' };
  if (minutes % 60 === 0) return { amount: minutes / 60, unit: 'hours' };
  return { amount: minutes, unit: 'minutes' };
}

export function campaignGapToMinutes(
  amount: number | string,
  unit: CampaignGapUnit,
): number {
  const parsed = typeof amount === 'number' ? amount : Number(amount);
  const qty = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  return Math.round(qty * unitMinutes(unit));
}

export function gapAmountBounds(unit: CampaignGapUnit): {
  min: number;
  max: number;
} {
  if (unit === 'weeks') return { min: 1, max: 8 };
  if (unit === 'days') return { min: 1, max: 56 };
  if (unit === 'hours') return { min: 1, max: 1_344 };
  return { min: 5, max: 80_640 };
}

export function convertCampaignGapAmount(
  amount: number | string,
  from: CampaignGapUnit,
  to: CampaignGapUnit,
): number {
  const minutes = campaignGapToMinutes(amount, from);
  const bounds = gapAmountBounds(to);
  const converted = Math.round(minutes / unitMinutes(to));
  return Math.min(bounds.max, Math.max(bounds.min, converted || bounds.min));
}

export function formatCampaignGap(minutes?: number | null, t?: AppT): string {
  const { amount, unit } = splitCampaignGap(minutes);
  if (t) {
    const keys = {
      minutes: 'webWork.fu.gapMinutes',
      hours: 'webWork.fu.gapHours',
      days: 'webWork.fu.gapDays',
      weeks: 'webWork.fu.gapWeeks',
    } as const;
    return t(keys[unit], { n: amount });
  }
  const singular: Record<CampaignGapUnit, string> = {
    minutes: 'minute',
    hours: 'hour',
    days: 'day',
    weeks: 'week',
  };
  const label = amount === 1 ? singular[unit] : `${singular[unit]}s`;
  return `${amount} ${label}`;
}
