'use client';

import { Alert, Stack, Text } from '@mantine/core';
import { useT, type AppT } from '@/i18n/app';

const REASON_LABELS = (t: AppT): Record<string, string> => ({
  blocked: t('webMore.broadcasts.rBlocked'),
  no_phone: t('webMore.broadcasts.rNoPhone'),
  empty_copy: t('webMore.broadcasts.rEmpty'),
  cancelled: t('webMore.broadcasts.rCancelled'),
  unknown: t('webMore.broadcasts.rUnknown'),
});

export function BroadcastSkipSummary({
  skipped,
  skipReasons = {},
  allSkipped = false,
}: {
  skipped: number;
  skipReasons?: Record<string, number>;
  allSkipped?: boolean;
}) {
  const { t } = useT();
  if (!skipped) return null;
  const labels = REASON_LABELS(t);
  return (
    <Alert color={allSkipped ? 'danger' : 'caution'} mt="sm">
      <Stack gap={4}>
        <Text size="sm" fw={600}>
          {allSkipped
            ? t('webMore.broadcasts.allSkipped', { n: skipped.toLocaleString() })
            : t('webMore.broadcasts.nSkipped', { n: skipped.toLocaleString() })}
        </Text>
        {Object.entries(skipReasons).map(([reason, count]) => (
          <Text key={reason} size="sm">
            {labels[reason] || reason}: {count.toLocaleString()}
          </Text>
        ))}
      </Stack>
    </Alert>
  );
}
