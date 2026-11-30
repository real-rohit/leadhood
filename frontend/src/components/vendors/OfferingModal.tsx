'use client';

import { useEffect, useState } from 'react';
import { Autocomplete, Button, Group, Modal, Select, SimpleGrid, Stack, TextInput, Textarea } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type UpdateOfferingInput, type VendorOffering } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { CURRENCIES, RATE_UNITS, errText } from './vendor-format';

interface Draft {
  rawName: string;
  grade: string;
  sizes: string;
  thickness: string;
  quantity: string;
  rate: string;
  rateUnit: string;
  currency: string;
  quotedAt: string | null;
  notes: string;
}

const EMPTY: Draft = { rawName: '', grade: '', sizes: '', thickness: '', quantity: '', rate: '', rateUnit: '', currency: 'INR', quotedAt: null, notes: '' };

const fromOffering = (o: VendorOffering): Draft => ({
  rawName: o.rawName,
  grade: o.grade ?? '',
  sizes: o.sizes ?? '',
  thickness: o.thickness ?? '',
  quantity: o.quantity ?? '',
  rate: o.rate ?? '',
  rateUnit: o.rateUnit ?? '',
  currency: o.currency ?? 'INR',
  quotedAt: o.quotedAt ? o.quotedAt.slice(0, 10) : null,
  notes: o.notes ?? '',
});

/** Add or edit one product a vendor sells: rate with unit, currency and the date it was quoted. */
export function OfferingModal({
  vendorId,
  vendorLabel,
  offering,
  opened,
  onClose,
}: {
  vendorId: string;
  vendorLabel: string;
  /** Edit this offering; null = add a new one. */
  offering: VendorOffering | null;
  opened: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(EMPTY);
  useEffect(() => {
    if (opened) setD(offering ? fromOffering(offering) : EMPTY);
  }, [opened, offering]);

  const save = useMutation({
    mutationFn: async () => {
      const base = offering ? fromOffering(offering) : null;
      const val = (s: string) => (s.trim() ? s.trim() : null);
      const all: UpdateOfferingInput & { rawName: string } = {
        rawName: d.rawName.trim(),
        grade: val(d.grade),
        sizes: val(d.sizes),
        thickness: val(d.thickness),
        quantity: val(d.quantity),
        rate: val(d.rate),
        rateUnit: val(d.rateUnit),
        currency: val(d.currency),
        notes: val(d.notes),
        quotedAt: d.quotedAt ? new Date(`${d.quotedAt}T12:00:00`).toISOString() : null,
      };
      if (!offering || !base) return VendorsService.addOffering(vendorId, all);
      // Edit: send only what changed.
      const patch: UpdateOfferingInput = {};
      (Object.keys(base) as Array<keyof Draft>).forEach((k) => {
        if (d[k] !== base[k]) (patch as unknown as Record<string, unknown>)[k] = (all as unknown as Record<string, unknown>)[k];
      });
      return VendorsService.updateOffering(offering.id, patch);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', title: t('app.saved'), message: offering ? t('webMore.vendors.offeringSaved') : t('webMore.vendors.offeringAdded') });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      qc.invalidateQueries({ queryKey: ['vendor', vendorId] });
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });

  const set = (k: keyof Draft) => (e: { currentTarget: { value: string } }) => {
    const value = e.currentTarget.value;
    setD((s) => ({ ...s, [k]: value }));
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={offering ? t('webMore.vendors.editOffering') : t('webMore.vendors.addOfferingFor', { name: vendorLabel })}
      size="lg"
    >
      <Stack gap="xs">
        <TextInput label={t('webMore.vendors.productVariant')} required value={d.rawName} onChange={set('rawName')} placeholder={t('webMore.vendors.productNamePh')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('webMore.vendors.grade')} value={d.grade} onChange={set('grade')} />
          <TextInput label={t('webMore.vendors.thicknessSpec')} value={d.thickness} onChange={set('thickness')} placeholder={t('webMore.vendors.thicknessPh')} />
          <TextInput label={t('webMore.vendors.sizes')} value={d.sizes} onChange={set('sizes')} />
          <TextInput label={t('webMore.vendors.quantity')} value={d.quantity} onChange={set('quantity')} />
        </SimpleGrid>
        <SimpleGrid cols={{ base: 1, sm: 4 }}>
          <TextInput label={t('webMore.vendors.theirRate')} value={d.rate} onChange={set('rate')} inputMode="decimal" />
          <Autocomplete
            label={t('webMore.vendors.rateUnit')}
            data={RATE_UNITS}
            value={d.rateUnit}
            onChange={(v) => setD((s) => ({ ...s, rateUnit: v }))}
          />
          <Select
            label={t('webMore.vendors.currency')}
            data={CURRENCIES}
            value={d.currency || null}
            onChange={(v) => setD((s) => ({ ...s, currency: v ?? '' }))}
            allowDeselect={false}
          />
          <DateInput
            label={t('webMore.vendors.quotedOn')}
            value={d.quotedAt}
            onChange={(v) => setD((s) => ({ ...s, quotedAt: v ? String(v).slice(0, 10) : null }))}
            valueFormat="D MMM YYYY"
            clearable
            maxDate={new Date()}
          />
        </SimpleGrid>
        <Textarea label={t('app.notes')} autosize minRows={2} value={d.notes} onChange={set('notes')} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!d.rawName.trim()}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
