'use client';

import { useState } from 'react';
import { Anchor, Badge, Button, Checkbox, Collapse, Group, Loader, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconChevronDown, IconChevronRight, IconRefresh, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type VendorListItem } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { VERDICT_COLOR, errText, formatDate, timeAgo, vendorName, verdictLabel } from './vendor-format';
import { VendorPhotoStrip } from './VendorRow';

interface Props {
  vendor: VendorListItem;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onOpen: () => void;
  canDecide: boolean;
}

/**
 * One entry on "Needs review" / "AI says not a vendor": the AI's verdict, its reason, the customer's own
 * words, and one-tap decisions. Nothing is removed until a person decides.
 */
export function VendorReviewCard({ vendor, selected, onSelect, onOpen, canDecide }: Props) {
  const { t } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const name = vendorName(vendor, t);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendors'] });
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
  };
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });

  const detail = useQuery({
    queryKey: ['vendor', vendor.id],
    queryFn: () => VendorsService.get(vendor.id),
    enabled: open,
  });
  const decide = useMutation({
    mutationFn: (decision: 'not_vendor' | 'keep') =>
      VendorsService.decide(vendor.id, decision, decision === 'not_vendor' ? { clearLeadCustomerType: true } : {}),
    onSuccess: (_d, decision) => {
      notifications.show({
        color: 'success',
        title: t('app.saved'),
        message: decision === 'keep' ? t('webMore.vendors.keptMsg', { name }) : t('webMore.vendors.notVendorMsg', { name }),
      });
      refresh();
    },
    onError: onErr,
  });
  const check = useMutation({
    mutationFn: () => VendorsService.check(vendor.id),
    onSuccess: (r) => {
      notifications.show({ color: 'success', title: verdictLabel(r.verdict, t), message: r.reason });
      refresh();
    },
    onError: onErr,
  });

  const isRemoveSuggestion = vendor.status === 'suggested_remove';
  return (
    <Paper withBorder p="sm" radius="md">
      <Group align="flex-start" wrap="nowrap" gap="sm">
        <Checkbox mt={4} checked={selected} onChange={(e) => onSelect(e.currentTarget.checked)} aria-label={t('webMore.vendors.selectVendor', { name })} />
        <VendorPhotoStrip vendor={vendor} size={44} />
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} wrap="wrap">
            <Anchor component="button" type="button" fw={600} size="sm" onClick={onOpen}>
              {name}
            </Anchor>
            {vendor.verdict ? (
              <Badge size="xs" variant="light" color={VERDICT_COLOR[vendor.verdict]}>
                {verdictLabel(vendor.verdict, t)}
                {vendor.verdictConfidence != null ? ` · ${Math.round(vendor.verdictConfidence * 100)}%` : ''}
              </Badge>
            ) : (
              <Badge size="xs" variant="outline" color="neutral">
                {t('webMore.vendors.notChecked')}
              </Badge>
            )}
            {vendor.verdictSource && (
              <Text size="xs" c="dimmed">
                {vendor.verdictSource === 'rule'
                  ? t('webMore.vendors.bySystemRule')
                  : vendor.verdictSource === 'human'
                    ? t('webMore.vendors.byPerson')
                    : t('webMore.vendors.byAi')}
                {vendor.verdictAt ? ` · ${timeAgo(vendor.verdictAt, t)}` : ''}
              </Text>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {[vendor.phone, vendor.city, t('webMore.vendors.productsN', { n: vendor.offeringCount }), t('webMore.vendors.photosN', { n: vendor.photoCount })]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {vendor.verdictReason && (
            <Text size="sm" style={{ fontStyle: 'italic' }}>
              {vendor.verdictReason}
            </Text>
          )}
          <Anchor component="button" type="button" size="xs" onClick={() => setOpen((o) => !o)}>
            <Group gap={2}>
              {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
              {t('webMore.vendors.showEvidence')}
            </Group>
          </Anchor>
          <Collapse expanded={open}>
            {detail.isLoading ? (
              <Loader size="xs" />
            ) : detail.data ? (
              <Stack gap={4} mt={4}>
                <Text size="xs" c="dimmed">
                  {[
                    detail.data.evidence.stage ? t('webMore.vendors.evStage', { stage: detail.data.evidence.stage }) : null,
                    detail.data.evidence.customerType ? t('webMore.vendors.evType', { type: detail.data.evidence.customerType }) : null,
                    detail.data.evidence.purchases ? t('webMore.vendors.evPurchases', { n: detail.data.evidence.purchases }) : null,
                    t('webMore.vendors.evMessages', { n: detail.data.evidence.customerMessageCount }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {detail.data.evidence.who && <Text size="xs">{detail.data.evidence.who}</Text>}
                {detail.data.evidence.customerMessages.slice(0, 8).map((m, i) => (
                  <Text key={i} size="xs" style={{ borderLeft: '2px solid var(--color-border-default)', paddingLeft: 8 }}>
                    <Text span size="xs" c="dimmed">
                      {formatDate(m.at)}:{' '}
                    </Text>
                    {m.text}
                  </Text>
                ))}
                {detail.data.evidence.calls.slice(0, 3).map((c, i) =>
                  c.transcriptExcerpt ? (
                    <Text key={`c${i}`} size="xs" style={{ borderLeft: '2px solid var(--color-border-default)', paddingLeft: 8 }}>
                      <Text span size="xs" c="dimmed">
                        {t('webMore.vendors.callOn', { date: formatDate(c.at) })}:{' '}
                      </Text>
                      {c.transcriptExcerpt}
                    </Text>
                  ) : null,
                )}
              </Stack>
            ) : null}
          </Collapse>
        </Stack>
        <Stack gap={6} style={{ flexShrink: 0 }}>
          {canDecide ? (
            <>
              <Button
                size="compact-sm"
                color={isRemoveSuggestion ? 'danger' : 'neutral'}
                variant={isRemoveSuggestion ? 'filled' : 'light'}
                leftSection={<IconX size={14} />}
                loading={decide.isPending && decide.variables === 'not_vendor'}
                onClick={() => decide.mutate('not_vendor')}
              >
                {isRemoveSuggestion ? t('webMore.vendors.acceptNotVendor') : t('webMore.vendors.notAVendor')}
              </Button>
              <Button
                size="compact-sm"
                color="success"
                variant={isRemoveSuggestion ? 'light' : 'filled'}
                leftSection={<IconCheck size={14} />}
                loading={decide.isPending && decide.variables === 'keep'}
                onClick={() => decide.mutate('keep')}
              >
                {t('webMore.vendors.keepVendor')}
              </Button>
            </>
          ) : (
            <Text size="xs" c="dimmed" maw={140}>
              {t('webMore.vendors.managersDecide')}
            </Text>
          )}
          <Button size="compact-xs" variant="subtle" leftSection={<IconRefresh size={12} />} loading={check.isPending} onClick={() => check.mutate()}>
            {t('webMore.vendors.checkAgain')}
          </Button>
        </Stack>
      </Group>
    </Paper>
  );
}
