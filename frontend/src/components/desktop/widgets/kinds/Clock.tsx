'use client';

import { useEffect, useState } from 'react';
import { Select } from '@mantine/core';
import { useT, type AppKey } from '@/i18n/app';
import type { WidgetProps } from '../types';
import classes from '../widgets.module.css';

export const CITIES: { zone: string; label: AppKey }[] = [
  { zone: 'Asia/Kolkata', label: 'webDesktopWidgets.city.india' },
  { zone: 'Asia/Dubai', label: 'webDesktopWidgets.city.dubai' },
  { zone: 'Europe/London', label: 'webDesktopWidgets.city.london' },
  { zone: 'America/New_York', label: 'webDesktopWidgets.city.newYork' },
  { zone: 'Asia/Singapore', label: 'webDesktopWidgets.city.singapore' },
  { zone: 'Asia/Shanghai', label: 'webDesktopWidgets.city.shanghai' },
  { zone: 'Europe/Moscow', label: 'webDesktopWidgets.city.moscow' },
];

/** Ticks once a second (null until mounted, so server and browser render the same). */
function useNow() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function partsIn(date: Date, zone?: string) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { h: Number(p.hour), m: Number(p.minute), s: Number(p.second) };
}

/** Analog face. `size` in px, or omitted to fill the space it's given (small widget). */
function Face({ date, zone, size }: { date: Date; zone?: string; size?: number }) {
  const { h, m, s } = partsIn(date, zone);
  const hand = (deg: number, len: number, width: string, color: string) => (
    <div
      className={classes.hand}
      style={{ height: `${len}%`, width, marginLeft: `calc(${width} / -2)`, background: color, transform: `rotate(${deg}deg)` }}
    />
  );
  return (
    <div
      className={`${classes.clockFace} ${size ? '' : classes.clockFill}`}
      style={size ? { width: size, height: size } : undefined}
      aria-hidden
    >
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className={classes.tick} style={{ transform: `rotate(${i * 30}deg)`, opacity: i % 3 === 0 ? 1 : 0.4 }} />
      ))}
      {hand((h % 12) * 30 + m * 0.5, 25, '4.2%', 'var(--color-text-primary)')}
      {hand(m * 6 + s * 0.1, 37, '3%', 'var(--color-text-primary)')}
      {hand(s * 6, 41, '1.2%', 'var(--color-status-danger-fg)')}
      <div className={classes.hub} />
    </div>
  );
}

function digital(date: Date, locale: string, zone?: string) {
  return new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(date);
}

export function ClockWidget({ size, settings, onSettings, preview }: WidgetProps) {
  const { t, locale } = useT();
  const now = useNow();
  const second = settings.zone && settings.zone !== 'none' ? settings.zone : preview && size !== 'small' ? 'Asia/Dubai' : null;
  const secondCity = CITIES.find((c) => c.zone === second);
  if (!now) return null;
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short' }).format(now);

  // Small: Apple-style, the face is the widget (no title).
  if (size === 'small') {
    return (
      <div style={{ display: 'flex', flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Face date={now} />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
      <div className={classes.split} style={size === 'large' ? { flexDirection: 'column', justifyContent: 'center' } : undefined}>
        <Face date={now} size={size === 'large' ? 168 : 104} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, alignItems: size === 'large' ? 'center' : 'flex-start' }}>
          <div className={classes.clockDigital}>{digital(now, locale)}</div>
          <div className={classes.label}>{day}</div>
          {secondCity && (
            <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span className={classes.sub}>{t(secondCity.label)}</span>
              <span className={classes.heroSmall} style={{ fontSize: 20 }}>{digital(now, locale, secondCity.zone)}</span>
            </div>
          )}
        </div>
      </div>
      {size === 'large' && !preview && (
        <Select
          size="xs"
          radius="md"
          className="no-drag"
          label={t('webDesktopWidgets.clock.second')}
          value={settings.zone || 'none'}
          onChange={(v) => onSettings({ ...settings, zone: v || 'none' })}
          data={[{ value: 'none', label: t('webDesktopWidgets.clock.none') }, ...CITIES.map((c) => ({ value: c.zone, label: t(c.label) }))]}
          onMouseDown={(e) => e.stopPropagation()}
          comboboxProps={{ withinPortal: true }}
          allowDeselect={false}
        />
      )}
    </div>
  );
}
