'use client';

import type React from 'react';
import { Badge, Group, Stack, Text } from '@mantine/core';
import {
  leadFieldSourceMarker,
  type LeadFieldSource,
  type LeadFieldValue,
} from '@/services/lead-fields.service';
import { useT } from '@/i18n/app';

/** Small "agent" / "AI" marker for where a lead value came from (nothing for the lead record). */
export function LeadFieldSourceMarker({ source }: { source: LeadFieldSource | 'agent' | 'lead' }) {
  const { t } = useT();
  const marker = leadFieldSourceMarker(source);
  if (!marker) return null;
  return (
    <Badge
      size="xs"
      variant={marker === 'agent' ? 'dot' : 'light'}
      color={marker === 'agent' ? 'primary' : 'primary'}
      style={{ textTransform: 'none', flexShrink: 0 }}
      title={
        marker === 'agent'
          ? t('webSales.leadDetail.sourceAgentHint')
          : t('webSales.leadDetail.sourceAiHint')
      }
    >
      {marker === 'agent' ? t('webSales.leadDetail.sourceAgent') : t('webSales.leadDetail.sourceAi')}
    </Badge>
  );
}

/** A lead's Lead Fields values as label → value rows, in the org's field order. */
export function LeadFieldsList({
  fields,
  size = 'sm',
  hideKeys,
  empty = null,
}: {
  fields: LeadFieldValue[];
  size?: 'xs' | 'sm';
  /** Keys shown elsewhere already (e.g. name/phone in a header). */
  hideKeys?: string[];
  /** Shown when there is nothing to list. */
  empty?: React.ReactNode;
}) {
  const rows = hideKeys?.length ? fields.filter((f) => !hideKeys.includes(f.key)) : fields;
  if (!rows.length) return <>{empty}</>;
  return (
    <Stack gap={6}>
      {rows.map((f) => (
        <Group key={f.key} gap="sm" wrap="nowrap" align="flex-start" justify="space-between">
          <Text size="xs" fw={700} c="dimmed" style={{ flex: '0 0 40%', minWidth: 0 }} truncate title={f.label}>
            {f.label}
          </Text>
          <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }} justify="flex-end">
            <Text size={size} fw={600} style={{ wordBreak: 'break-word', textAlign: 'right' }}>
              {f.display || '—'}
            </Text>
            <LeadFieldSourceMarker source={f.source} />
          </Group>
        </Group>
      ))}
    </Stack>
  );
}
