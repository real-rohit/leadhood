'use client';

/** mm:ss since `startedAt`; not announced (aria-live off) — the member is on the phone. */
import { useEffect, useState } from 'react';
import { Text } from '@mantine/core';
import { useT } from '@/i18n/app';

export function formatCallTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function CallTimer({ startedAt }: { startedAt: number }) {
  const { t } = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <Text size="lg" fw={700} ff="monospace" aria-live="off" aria-label={t('webCompanion.call.timer')} data-testid="call-timer">
      {formatCallTime(now - startedAt)}
    </Text>
  );
}
