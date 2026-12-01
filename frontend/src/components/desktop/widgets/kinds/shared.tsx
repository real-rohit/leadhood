'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Button } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { Skeleton } from '../primitives';
import classes from '../widgets.module.css';

/** Loading → skeleton, error → one line + retry, else the content. */
export function Loadable({
  loading,
  error,
  retry,
  rows,
  children,
}: {
  loading: boolean;
  error: boolean;
  retry: () => void;
  rows?: number;
  children: ReactNode;
}) {
  const { t } = useT();
  if (loading) return <Skeleton rows={rows} />;
  if (error)
    return (
      <div className={classes.error}>
        {t('webDesktopWidgets.loadError')}
        <Button
          size="compact-sm"
          variant="light"
          color="red"
          leftSection={<IconRefresh size={14} />}
          onClick={(e) => {
            e.stopPropagation();
            retry();
          }}
        >
          {t('webDesktopWidgets.retry')}
        </Button>
      </div>
    );
  return <>{children}</>;
}

/**
 * A hero numeral's size on a normal screen; on a bigger card (2560 / 4K desktops) it grows with the
 * card (widgets.module.css `.hero`), so a large card never looks half empty.
 */
export const heroSize = (px: number): CSSProperties => ({ '--hero': `${px}px` }) as CSSProperties;

export const fmtCompact = (n: number) =>
  Math.abs(n) >= 10_000 ? new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString();

/** "12 min ago" / "in 2 hr" in the member's language (no app strings needed). */
export function relTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const mins = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'narrow' });
  if (Math.abs(mins) < 60) return rtf.format(mins, 'minute');
  if (Math.abs(mins) < 48 * 60) return rtf.format(Math.round(mins / 60), 'hour');
  return rtf.format(Math.round(mins / 1440), 'day');
}

/** Talk time as "1 hr 5 min" in the member's language. */
export function talkTime(seconds: number, locale: string): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const unit = (n: number, u: 'hour' | 'minute') => new Intl.NumberFormat(locale, { style: 'unit', unit: u, unitDisplay: 'narrow' }).format(n);
  return h > 0 ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(m, 'minute');
}

/** Props for a row that opens its own record; the card's own tap is not fired. Off in the gallery. */
export function rowTap(preview: boolean | undefined, go: () => void) {
  if (preview) return {};
  return {
    'data-row-tap': '',
    role: 'link' as const,
    onClick: (e: { stopPropagation: () => void }) => {
      e.stopPropagation();
      go();
    },
  };
}
