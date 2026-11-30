'use client';

import { Badge, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import type { VendorDetail } from '@/services/vendors.service';
import { useT, type AppT } from '@/i18n/app';
import { VERDICT_COLOR, formatDate, verdictLabel } from './vendor-format';

/** What the vendor check and the profiler read: the customer's own words, calls and CRM facts. */
export function VendorEvidenceTab({ vendor }: { vendor: VendorDetail }) {
  const { t } = useT();
  const ev = vendor.evidence;
  const quote = { borderLeft: '2px solid var(--color-border-default)', paddingLeft: 8 } as const;
  return (
    <Stack gap="md">
      {vendor.verdict && (
        <Paper withBorder p="sm" radius="md">
          <Group gap={6} mb={4}>
            <Badge variant="light" color={VERDICT_COLOR[vendor.verdict]}>
              {verdictLabel(vendor.verdict, t)}
            </Badge>
            {vendor.verdictConfidence != null && (
              <Text size="xs" c="dimmed">
                {t('webMore.vendors.confidence', { n: Math.round(vendor.verdictConfidence * 100) })}
              </Text>
            )}
          </Group>
          {vendor.verdictReason && <Text size="sm">{vendor.verdictReason}</Text>}
        </Paper>
      )}
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Fact label={t('webMore.vendors.evStageLabel')} value={ev.stage || '—'} />
        <Fact label={t('webMore.vendors.evTypeLabel')} value={ev.customerType || '—'} />
        <Fact label={t('webMore.vendors.evPurchasesLabel')} value={String(ev.purchases)} />
        <Fact label={t('webMore.vendors.evMessagesLabel')} value={String(ev.customerMessageCount)} />
      </SimpleGrid>
      {ev.who && (
        <Text size="sm" style={{ fontStyle: 'italic' }}>
          {ev.who}
        </Text>
      )}
      <Stack gap={6}>
        <Text size="sm" fw={600}>
          {t('webMore.vendors.theirMessages')}
        </Text>
        {ev.customerMessages.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.noMessages')}
          </Text>
        ) : (
          ev.customerMessages.map((m, i) => (
            <Text key={i} size="sm" style={quote}>
              <Text span size="xs" c="dimmed">
                {formatDate(m.at)}:{' '}
              </Text>
              {m.text}
            </Text>
          ))
        )}
      </Stack>
      <Stack gap={6}>
        <Text size="sm" fw={600}>
          {t('webMore.vendors.calls')}
        </Text>
        {ev.calls.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.noCalls')}
          </Text>
        ) : (
          ev.calls.map((c, i) => (
            <Stack key={i} gap={2} style={quote}>
              <Text size="xs" c="dimmed">
                {[
                  formatDate(c.at),
                  c.direction === 'incoming' || c.direction === 'inbound' ? t('webMore.vendors.callIn') : t('webMore.vendors.callOut'),
                  c.durationSeconds != null ? t('webMore.vendors.callSecs', { n: c.durationSeconds }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {c.transcriptExcerpt ? <Text size="sm">{c.transcriptExcerpt}</Text> : <Text size="xs" c="dimmed">{t('webMore.vendors.noTranscript')}</Text>}
            </Stack>
          ))
        )}
      </Stack>
      {vendor.offerings.some((o) => o.evidence?.length) && (
        <Stack gap={6}>
          <Text size="sm" fw={600}>
            {t('webMore.vendors.productEvidence')}
          </Text>
          {vendor.offerings
            .filter((o) => o.evidence?.length)
            .map((o) => (
              <Stack key={o.id} gap={2}>
                <Text size="sm" fw={500}>
                  {o.rawName}
                </Text>
                {o.evidence!.slice(0, 4).map((e, i) => (
                  <Text key={i} size="xs" style={quote}>
                    <Badge size="xs" variant="outline" color="neutral" mr={6}>
                      {evidenceKindLabel(e.kind, t)}
                    </Badge>
                    {e.excerpt || e.ref || '—'}
                  </Text>
                ))}
              </Stack>
            ))}
        </Stack>
      )}
    </Stack>
  );
}

function evidenceKindLabel(kind: string, t: AppT): string {
  switch (kind) {
    case 'message':
      return t('webMore.vendors.ekMessage');
    case 'call':
      return t('webMore.vendors.ekCall');
    case 'pdf':
      return t('webMore.vendors.ekPdf');
    case 'website':
      return t('webMore.vendors.ekWebsite');
    case 'group':
      return t('webMore.vendors.ekGroup');
    default:
      return t('webMore.vendors.ekManual');
  }
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Paper withBorder p="xs" radius="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" fw={600} lineClamp={1}>
        {value}
      </Text>
    </Paper>
  );
}
