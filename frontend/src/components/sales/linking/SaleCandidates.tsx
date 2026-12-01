'use client';

import Link from 'next/link';
import { Anchor, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useT, type AppKey } from '@/i18n/app';
import type { SaleLinkBand, SaleLinkCandidate, SaleLinkReason } from '@/services/sale-linking.service';

export const BAND_COLOR: Record<SaleLinkBand, string> = {
  high: 'green',
  medium: 'blue',
  low: 'gray',
  none: 'gray',
};

/** One reason in plain words, in the reader's language. */
export function reasonText(t: ReturnType<typeof useT>['t'], r: SaleLinkReason): string {
  const key = `webSaleLinking.reason.${r.code}` as AppKey;
  const out = t(key, (r.params ?? {}) as Record<string, string | number>);
  return out === key ? r.text : out;
}

export function BandBadge({ band }: { band: SaleLinkBand }) {
  const { t } = useT();
  return (
    <Badge size="xs" variant="light" color={BAND_COLOR[band]}>
      {t(`webSaleLinking.band.${band}` as AppKey)}
    </Badge>
  );
}

/** The candidate leads of a sale, best first, each with its confidence, reasons and a Link button. */
export function SaleCandidates({
  candidates,
  onLink,
  busyLeadId,
  max = 3,
}: {
  candidates: SaleLinkCandidate[];
  onLink?: (leadId: string) => void;
  busyLeadId?: string | null;
  max?: number;
}) {
  const { t } = useT();
  if (!candidates.length) {
    return (
      <Text size="xs" c="dimmed">
        {t('webSaleLinking.candidates.none')}
      </Text>
    );
  }
  return (
    <Stack gap={6}>
      {candidates.slice(0, max).map((c) => (
        <Group
          key={c.leadId}
          justify="space-between"
          wrap="nowrap"
          align="flex-start"
          gap="xs"
          p={8}
          style={{ border: '1px solid var(--color-border-default)', borderRadius: 8, background: 'var(--color-bg-card)' }}
        >
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Group gap={6} wrap="nowrap">
              <Anchor component={Link} href={`/dashboard/leads/${c.leadId}`} size="sm" fw={500} truncate>
                {c.name || t('webSaleLinking.candidates.noName')}
              </Anchor>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {Math.round(c.confidence * 100)}%
              </Text>
            </Group>
            <Text size="xs" c="dimmed" truncate>
              {[c.phone, c.city, c.stage].filter(Boolean).join(' · ')}
            </Text>
            <Text size="xs">{c.reasons.map((r) => reasonText(t, r)).join(' · ')}</Text>
          </Stack>
          {onLink && (
            <Button size="compact-xs" variant="light" loading={busyLeadId === c.leadId} onClick={() => onLink(c.leadId)}>
              {t('webSaleLinking.action.link')}
            </Button>
          )}
        </Group>
      ))}
    </Stack>
  );
}
