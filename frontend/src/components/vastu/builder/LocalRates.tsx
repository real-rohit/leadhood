'use client';

import { useState } from 'react';
import { Anchor, Button, Group, Popover, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconExternalLink, IconMapPinDollar } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { VastuService, type VastuLocalRates } from '@/services/vastu.service';
import type { LatLng, Rates } from '../lib';
import type { Fmt } from './BuilderTab';

type Props = {
  /** Plot centre on the map; the button is off without it. */
  center: LatLng | null | undefined;
  rates: Rates;
  onRates: (r: Rates) => void;
  fmt: Fmt;
};

/**
 * "Use local market rates": today's prices for the plot's city (AI + web search on the server, cached per city)
 * replace the matching rates; place, date, turnkey ₹/sq ft and the source links show in a popover.
 */
export function LocalRates({ center, rates, onRates, fmt }: Props) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<VastuLocalRates | null>(null);

  const load = async () => {
    if (!center) return;
    setBusy(true);
    try {
      const r = await VastuService.localRates(center.lat, center.lng);
      onRates({ ...rates, ...r.rates });
      setRes(r);
      notifications.show({ color: 'teal', message: t('webVastu.bt.lrApplied', { n: Object.keys(r.rates).length, place: r.place.city }) });
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message || t('webVastu.bt.lrFailed') });
    } finally {
      setBusy(false);
    }
  };

  const rs = (n: number | null | undefined) => (n == null ? '—' : `₹${fmt(n)}`);
  const btn = (
    <Button size="xs" variant="light" leftSection={<IconMapPinDollar size={14} />} loading={busy} disabled={!center} onClick={load}>
      {t('webVastu.bt.lrBtn')}
    </Button>
  );
  return (
    <Group gap={4} wrap="nowrap">
      {center ? btn : <Tooltip label={t('webVastu.bt.lrNoPlace')}><span>{btn}</span></Tooltip>}
      {res && (
        <Popover width={320} position="bottom-end" withArrow shadow="md">
          <Popover.Target>
            <Button size="xs" variant="subtle">{`${res.place.city} · ${res.asOf}`}</Button>
          </Popover.Target>
          <Popover.Dropdown>
            <Stack gap={6}>
              <Text size="sm" fw={600}>{[res.place.city, res.place.district, res.place.state].filter((x, i, a) => x && a.indexOf(x) === i).join(', ')}</Text>
              <Text size="xs" c="dimmed">{t('webVastu.bt.lrAsOf', { date: res.asOf })}{res.cementBrand ? ` · ${t('webVastu.bt.lrBrand', { brand: res.cementBrand })}` : ''}</Text>
              <Text size="xs" fw={600}>{t('webVastu.bt.lrTurnkey')}</Text>
              <Text size="xs">
                {t('webVastu.bt.lrBasic')} {rs(res.perSqft.basic)} · {t('webVastu.bt.lrStandard')} {rs(res.perSqft.standard)} · {t('webVastu.bt.lrPremium')} {rs(res.perSqft.premium)}
              </Text>
              {(res.extras.tile != null || res.extras.wire != null) && (
                <Text size="xs">
                  {res.extras.tile != null && `${t('webVastu.bt.lrTile')} ${rs(res.extras.tile)}`}
                  {res.extras.tile != null && res.extras.wire != null && ' · '}
                  {res.extras.wire != null && `${t('webVastu.bt.lrWire')} ${rs(res.extras.wire)}`}
                </Text>
              )}
              {res.sources.length > 0 && <Text size="xs" fw={600}>{t('webVastu.bt.lrSources')}</Text>}
              {res.sources.map(s => (
                <Anchor key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" size="xs" lineClamp={1}>
                  <IconExternalLink size={11} /> {s.title || s.url}
                </Anchor>
              ))}
              <Text size="xs" c="dimmed">{t('webVastu.bt.lrNote')}</Text>
            </Stack>
          </Popover.Dropdown>
        </Popover>
      )}
    </Group>
  );
}
