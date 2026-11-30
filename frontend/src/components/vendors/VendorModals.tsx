'use client';

import { useEffect, useState } from 'react';
import { Alert, Anchor, Button, Group, Loader, Modal, NumberInput, Paper, Radio, SimpleGrid, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type AddVendorInput, type UpdateVendorSuiteSettingsInput } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { errText } from './vendor-format';

/** Add one vendor by hand: a lead + vendor profile (deduped by phone; foreign numbers keep "+"). */
export function AddVendorModal({ opened, onClose, onAdded }: { opened: boolean; onClose: () => void; onAdded: (vendorId: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const empty: Required<AddVendorInput> = { company: '', contactName: '', phone: '', country: '', city: '', website: '', mainProducts: '' };
  const [f, setF] = useState(empty);
  useEffect(() => {
    if (opened) setF(empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  const add = useMutation({
    mutationFn: () => {
      const input: AddVendorInput = { company: f.company.trim() };
      (['contactName', 'phone', 'country', 'city', 'website', 'mainProducts'] as const).forEach((k) => {
        if (f[k].trim()) input[k] = f[k].trim();
      });
      return VendorsService.addVendor(input);
    },
    onSuccess: (r) => {
      const row = r.results[0];
      if (!row || row.status === 'skipped' || !row.vendorId) {
        notifications.show({ color: 'caution', title: t('app.notSaved'), message: row?.reason || t('app.unknown') });
        return;
      }
      notifications.show({
        color: 'success',
        title: t('app.saved'),
        message: row.status === 'created' ? t('webMore.vendors.vendorAdded') : t('webMore.vendors.vendorExisted'),
      });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      onClose();
      onAdded(row.vendorId);
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  const set = (k: keyof AddVendorInput) => (e: { currentTarget: { value: string } }) => {
    const v = e.currentTarget.value;
    setF((s) => ({ ...s, [k]: v }));
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.addVendor')}>
      <Stack gap="xs">
        <TextInput label={t('webMore.vendors.company')} required value={f.company} onChange={set('company')} />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label={t('webMore.vendors.contactName')} value={f.contactName} onChange={set('contactName')} />
          <TextInput label={t('webMore.vendors.phone')} description={t('webMore.vendors.phoneHelp')} value={f.phone} onChange={set('phone')} />
          <TextInput label={t('webMore.vendors.city')} value={f.city} onChange={set('city')} />
          <TextInput label={t('webMore.vendors.country')} value={f.country} onChange={set('country')} />
        </SimpleGrid>
        <TextInput label={t('webMore.vendors.website')} value={f.website} onChange={set('website')} />
        <Textarea label={t('webMore.vendors.whatTheySell')} description={t('webMore.vendors.mainProductsHelp')} autosize minRows={2} value={f.mainProducts} onChange={set('mainProducts')} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button loading={add.isPending} disabled={!f.company.trim()} onClick={() => add.mutate()}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Vendor suite switches + daily limits (owner / admin edit; others read). */
export function VendorSettingsModal({ opened, onClose, canEdit }: { opened: boolean; onClose: () => void; canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['vendors', 'settings'], queryFn: () => VendorsService.settings(), enabled: opened });
  const save = useMutation({
    mutationFn: (patch: UpdateVendorSuiteSettingsInput) => VendorsService.updateSettings(patch),
    onSuccess: (s) => {
      qc.setQueryData(['vendors', 'settings'], s);
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webMore.vendors.settingsSaved') });
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.settingsTitle')}>
      {isLoading || !data ? (
        <Loader size="sm" />
      ) : (
        <Stack gap="md">
          {!canEdit && (
            <Alert color="info" variant="light">
              {t('webMore.vendors.settingsAdminOnly')}
            </Alert>
          )}
          <Switch
            label={t('webMore.vendors.setAi')}
            description={t('webMore.vendors.setAiHelp')}
            checked={data.aiProcessing}
            disabled={!canEdit}
            onChange={(e) => save.mutate({ aiProcessing: e.currentTarget.checked })}
          />
          <Switch
            label={t('webMore.vendors.setPhotoMatch')}
            description={t('webMore.vendors.setPhotoMatchHelp')}
            checked={data.photoMatch}
            disabled={!canEdit}
            onChange={(e) => save.mutate({ photoMatch: e.currentTarget.checked })}
          />
          <Switch
            label={t('webMore.vendors.setVendorMatches')}
            description={t('webMore.vendors.setVendorMatchesHelp')}
            checked={data.vendorMatches}
            disabled={!canEdit || !data.photoMatch}
            onChange={(e) => save.mutate({ vendorMatches: e.currentTarget.checked })}
          />
          <SimpleGrid cols={2}>
            <NumberInput
              label={t('webMore.vendors.setPhotoLimit')}
              description={t('webMore.vendors.usedToday', { n: data.usedToday.photos })}
              min={0}
              max={5000}
              defaultValue={data.dailyPhotoLimit}
              disabled={!canEdit}
              onBlur={(e) => {
                const n = Math.min(5000, Math.max(0, Number(e.currentTarget.value) || 0));
                if (n !== data.dailyPhotoLimit) save.mutate({ dailyPhotoLimit: n });
              }}
            />
            <NumberInput
              label={t('webMore.vendors.setPageLimit')}
              description={t('webMore.vendors.usedToday', { n: data.usedToday.pages })}
              min={0}
              max={2000}
              defaultValue={data.dailyPageLimit}
              disabled={!canEdit}
              onBlur={(e) => {
                const n = Math.min(2000, Math.max(0, Number(e.currentTarget.value) || 0));
                if (n !== data.dailyPageLimit) save.mutate({ dailyPageLimit: n });
              }}
            />
          </SimpleGrid>
          <SimpleGrid cols={2}>
            <NumberInput
              label={t('webMore.vendors.setMarginPct')}
              description={t('webMore.vendors.setMarginHelp')}
              min={0}
              max={1000}
              decimalScale={2}
              suffix="%"
              defaultValue={data.defaultMarginPct}
              disabled={!canEdit}
              onBlur={(e) => {
                const n = Math.min(1000, Math.max(0, Number(e.currentTarget.value.replace(/[^\d.]/g, '')) || 0));
                if (n !== data.defaultMarginPct) save.mutate({ defaultMarginPct: n });
              }}
            />
            <NumberInput
              label={t('webMore.vendors.setMarginFixed')}
              min={0}
              decimalScale={2}
              defaultValue={data.defaultMarginFixed}
              disabled={!canEdit}
              onBlur={(e) => {
                const n = Math.max(0, Number(e.currentTarget.value.replace(/[^\d.]/g, '')) || 0);
                if (n !== data.defaultMarginFixed) save.mutate({ defaultMarginFixed: n });
              }}
            />
          </SimpleGrid>
          <Switch
            label={t('webMore.vendors.setGroupAutoCatalog')}
            description={t('webMore.vendors.setGroupAutoCatalogHelp')}
            checked={!!data.groupAutoCatalog}
            disabled={!canEdit}
            onChange={(e) => save.mutate({ groupAutoCatalog: e.currentTarget.checked })}
          />
          <Switch
            label={t('webMore.vendors.setAutoAskRates')}
            description={t('webMore.vendors.setAutoAskRatesHelp')}
            checked={data.autoAskRates !== false}
            disabled={!canEdit}
            onChange={(e) => save.mutate({ autoAskRates: e.currentTarget.checked })}
          />
        </Stack>
      )}
    </Modal>
  );
}

/** Profiles sharing a phone or a chat; a manager picks the one to keep and merges the rest into it. */
export function DuplicatesModal({ opened, onClose, onOpenVendor }: { opened: boolean; onClose: () => void; onOpenVendor: (id: string) => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['vendors', 'duplicates'], queryFn: () => VendorsService.duplicates(), enabled: opened });
  const [keep, setKeep] = useState<Record<string, string>>({});
  const merge = useMutation({
    mutationFn: ({ target, sources }: { target: string; sources: string[] }) => VendorsService.merge(target, sources),
    onSuccess: (r) => {
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webMore.vendors.mergedMsg', { n: r.merged, products: r.offeringsMoved, photos: r.mediaMoved }) });
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });
  const groups = data?.groups ?? [];
  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.duplicatesTitle')} size="lg">
      {isLoading ? (
        <Loader size="sm" />
      ) : groups.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.noDuplicates')}
        </Text>
      ) : (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.duplicatesHelp')}
          </Text>
          {groups.map((g) => {
            const target = keep[g.key] ?? g.vendors[0]?.id;
            return (
              <Paper key={g.key} withBorder p="sm" radius="md">
                <Radio.Group value={target} onChange={(v) => setKeep((k) => ({ ...k, [g.key]: v }))}>
                  <Stack gap={6}>
                    {g.vendors.map((v) => (
                      <Group key={v.id} justify="space-between" wrap="nowrap">
                        <Radio
                          value={v.id}
                          label={[v.name || t('webMore.vendors.unknownVendor'), v.phone, v.city, t('webMore.vendors.productsN', { n: v.offeringCount }), t('webMore.vendors.photosN', { n: v.photoCount })]
                            .filter(Boolean)
                            .join(' · ')}
                        />
                        <Anchor component="button" type="button" size="xs" onClick={() => onOpenVendor(v.id)}>
                          {t('webMore.vendors.open')}
                        </Anchor>
                      </Group>
                    ))}
                  </Stack>
                </Radio.Group>
                <Group justify="flex-end" mt="xs">
                  <Button
                    size="xs"
                    loading={merge.isPending && merge.variables?.target === target}
                    onClick={() => target && merge.mutate({ target, sources: g.vendors.filter((v) => v.id !== target).map((v) => v.id) })}
                  >
                    {t('webMore.vendors.mergeIntoChosen')}
                  </Button>
                </Group>
              </Paper>
            );
          })}
        </Stack>
      )}
    </Modal>
  );
}
