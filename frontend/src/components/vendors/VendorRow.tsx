'use client';

import Link from 'next/link';
import { ActionIcon, Badge, Box, Button, Checkbox, Group, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconMessage, IconPhone, IconPhoto, IconUser } from '@tabler/icons-react';
import type { VendorListItem } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { VendorImage } from './VendorImage';
import {
  CATALOGUE_STATUS_COLOR,
  OFFERING_STATUS_COLOR,
  PROFILE_STATUS_COLOR,
  VERDICT_COLOR,
  catalogueStatusLabel,
  formatRate,
  profileStatusLabel,
  timeAgo,
  vendorName,
  verdictLabel,
} from './vendor-format';

/** Up to 4 photo thumbnails; shows "+N" when the vendor has more. */
export function VendorPhotoStrip({ vendor, size = 52 }: { vendor: VendorListItem; size?: number }) {
  const { t } = useT();
  if (!vendor.thumbs.length) {
    return (
      <Box
        w={size}
        h={size}
        style={{
          borderRadius: 6,
          border: '1px dashed var(--color-border-default)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
        aria-label={t('webMore.vendors.noPhotos')}
      >
        <IconPhoto size={18} style={{ color: 'var(--color-text-secondary)' }} />
      </Box>
    );
  }
  const more = vendor.photoCount - vendor.thumbs.length;
  return (
    <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
      {vendor.thumbs.slice(0, 4).map((m) => (
        <Tooltip key={m.id} label={m.name || t('webMore.vendors.photo')} disabled={!m.name}>
          <VendorImage src={m.thumbUrl || m.url} w={size} h={size} radius="sm" fit="cover" alt={m.name || ''} />
        </Tooltip>
      ))}
      {more > 0 && (
        <Text size="xs" c="dimmed">
          +{more}
        </Text>
      )}
    </Group>
  );
}

interface Props {
  vendor: VendorListItem;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onOpen: () => void;
}

export function VendorRow({ vendor, selected, onSelect, onOpen }: Props) {
  const { t } = useT();
  const name = vendorName(vendor, t);
  const live = vendor.offerings.filter((o) => o.status !== 'rejected');
  const rate = vendor.latestRate ? formatRate(vendor.latestRate) : null;
  return (
    <Paper
      withBorder
      p="sm"
      radius="md"
      style={{ cursor: 'pointer', borderColor: selected ? 'var(--mantine-color-primary-filled)' : undefined }}
      onClick={onOpen}
    >
      <Group align="flex-start" wrap="nowrap" gap="sm">
        <Checkbox
          mt={4}
          checked={selected}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onSelect(e.currentTarget.checked)}
          aria-label={t('webMore.vendors.selectVendor', { name })}
        />
        <VendorPhotoStrip vendor={vendor} />
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap="wrap">
            <Text fw={600} size="sm" lineClamp={1}>
              {name}
            </Text>
            {vendor.verifiedAt && (
              <Badge size="xs" color="success" variant="light">
                {t('webMore.vendors.verified')}
              </Badge>
            )}
            {vendor.verdict && (
              <Tooltip label={vendor.verdictReason || ''} disabled={!vendor.verdictReason} multiline w={320}>
                <Badge size="xs" variant="light" color={VERDICT_COLOR[vendor.verdict]}>
                  {verdictLabel(vendor.verdict, t)}
                  {vendor.verdictConfidence != null ? ` · ${Math.round(vendor.verdictConfidence * 100)}%` : ''}
                </Badge>
              </Tooltip>
            )}
            {vendor.status !== 'active' && (
              <Badge size="xs" variant="outline" color={PROFILE_STATUS_COLOR[vendor.status]}>
                {profileStatusLabel(vendor.status, t)}
              </Badge>
            )}
            {vendor.catalogueStatus !== 'none' && (
              <Badge size="xs" variant="dot" color={CATALOGUE_STATUS_COLOR[vendor.catalogueStatus]}>
                {catalogueStatusLabel(vendor.catalogueStatus, t)}
              </Badge>
            )}
            {vendor.matchScore != null && (
              <Badge size="xs" variant="light" color="info">
                {t('webMore.vendors.matchPct', { n: Math.round(vendor.matchScore * 100) })}
              </Badge>
            )}
          </Group>
          <Text size="xs" c="dimmed" lineClamp={1}>
            {[vendor.contactName && vendor.contactName !== name ? vendor.contactName : null, vendor.phone, [vendor.city, vendor.state].filter(Boolean).join(', ')]
              .filter(Boolean)
              .join(' · ') || '—'}
          </Text>
          {vendor.aiSummary && (
            <Text size="xs" lineClamp={1}>
              {vendor.aiSummary}
            </Text>
          )}
          {live.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('webMore.vendors.nothingRecorded')}
            </Text>
          ) : (
            <Group gap={4}>
              {live.slice(0, 5).map((o) => (
                <Badge key={o.id} size="sm" variant="light" color={OFFERING_STATUS_COLOR[o.status]} style={{ textTransform: 'none' }}>
                  {o.rawName}
                </Badge>
              ))}
              {vendor.offeringCount > 5 && (
                <Badge size="sm" variant="outline" color="neutral">
                  +{vendor.offeringCount - 5}
                </Badge>
              )}
            </Group>
          )}
        </Stack>
        <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }} visibleFrom="sm">
          {rate ? (
            <Tooltip label={vendor.latestRate?.rawName || ''}>
              <Text size="sm" fw={600}>
                {rate}
              </Text>
            </Tooltip>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webMore.vendors.noRate')}
            </Text>
          )}
          {vendor.latestRate?.quotedAt && (
            <Text size="xs" c="dimmed">
              {t('webMore.vendors.rateAge', { when: timeAgo(vendor.latestRate.quotedAt, t) })}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {t('webMore.vendors.lastContactWhen', { when: timeAgo(vendor.lastContactAt, t) })}
          </Text>
        </Stack>
        <Group gap={4} wrap="nowrap" onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
          {vendor.phone && (
            <Tooltip label={t('webMore.vendors.callPhone', { phone: vendor.phone })}>
              <ActionIcon component="a" href={`tel:${vendor.phone}`} variant="light" color="success" aria-label={t('app.call')}>
                <IconPhone size={16} />
              </ActionIcon>
            </Tooltip>
          )}
          {vendor.conversationId && (
            <Tooltip label={t('webMore.vendors.openChat')}>
              <ActionIcon
                component={Link}
                href={`/dashboard/inbox?conversationId=${vendor.conversationId}`}
                variant="light"
                aria-label={t('webMore.vendors.openChat')}
              >
                <IconMessage size={16} />
              </ActionIcon>
            </Tooltip>
          )}
          <Button
            component={Link}
            href={`/dashboard/leads/${vendor.leadId}`}
            size="compact-xs"
            variant="subtle"
            leftSection={<IconUser size={12} />}
          >
            {t('webMore.vendors.lead')}
          </Button>
        </Group>
      </Group>
    </Paper>
  );
}
