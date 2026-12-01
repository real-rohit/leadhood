'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert, Anchor, Badge, Button, Group, Modal, Paper, Select, SimpleGrid, Stack, Text, TextInput, Textarea, type TextInputProps } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconExternalLink, IconGitMerge, IconRefresh, IconRobot, IconX } from '@tabler/icons-react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VendorsService, type UpdateVendorInput, type VendorDetail } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import {
  VERDICT_COLOR,
  catalogueStatusLabel,
  errText,
  formatDate,
  kindOptions,
  profileStatusLabel,
  sourceLabel,
  timeAgo,
  verdictLabel,
} from './vendor-format';

type FormFields = 'company' | 'contactName' | 'phone' | 'city' | 'state' | 'country' | 'website' | 'notes' | 'aiSummary';
type Form = Record<FormFields, string>;

const fromVendor = (v: VendorDetail): Form => ({
  company: v.company ?? '',
  contactName: v.contactName ?? '',
  phone: v.phone ?? '',
  city: v.city ?? '',
  state: v.state ?? '',
  country: v.country ?? '',
  website: v.website ?? '',
  notes: v.notes ?? '',
  aiSummary: v.aiSummary ?? '',
});

export function VendorProfileTab({ vendor, canDecide }: { vendor: VendorDetail; canDecide: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => fromVendor(vendor));
  // Re-sync after a save or refetch (the old page kept stale notes).
  useEffect(() => setForm(fromVendor(vendor)), [vendor]);
  const [confirmNotVendor, setConfirmNotVendor] = useState(false);
  const [mergeIds, setMergeIds] = useState<string[] | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendors'] });
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
  };
  const ok = (message: string) => notifications.show({ color: 'success', title: t('app.saved'), message });
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });

  const original = useMemo(() => fromVendor(vendor), [vendor]);
  // Only the fields a person changed are sent (partial update).
  const changes = useMemo(() => {
    const out: UpdateVendorInput = {};
    (Object.keys(form) as FormFields[]).forEach((k) => {
      if (form[k] !== original[k]) (out as unknown as Record<string, string | null>)[k] = form[k].trim() ? form[k].trim() : null;
    });
    return out;
  }, [form, original]);
  const dirty = Object.keys(changes).length > 0;

  const update = useMutation({
    mutationFn: (input: UpdateVendorInput) => VendorsService.update(vendor.id, input),
    onSuccess: () => {
      ok(t('webMore.vendors.vendorUpdated'));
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
  const reprofile = useMutation({
    mutationFn: () => VendorsService.reprofile(vendor.id, true),
    onSuccess: (r) => {
      notifications.show({
        color: r.queued ? 'success' : 'caution',
        title: r.queued ? t('webMore.vendors.reprofileQueued') : t('webMore.vendors.reprofileOff'),
        message: r.queued ? t('webMore.vendors.reprofileQueuedMsg') : t('webMore.vendors.reprofileOffMsg'),
      });
      refresh();
    },
    onError: onErr,
  });
  const decide = useMutation({
    mutationFn: (decision: 'not_vendor' | 'keep') =>
      VendorsService.decide(vendor.id, decision, decision === 'not_vendor' ? { clearLeadCustomerType: true } : {}),
    onSuccess: (_d, decision) => {
      setConfirmNotVendor(false);
      ok(decision === 'keep' ? t('webMore.vendors.keptMsg', { name: vendor.company || '' }) : t('webMore.vendors.removedMsg'));
      refresh();
    },
    onError: onErr,
  });
  const merge = useMutation({
    mutationFn: (ids: string[]) => VendorsService.merge(vendor.id, ids),
    onSuccess: (r) => {
      setMergeIds(null);
      ok(t('webMore.vendors.mergedMsg', { n: r.merged, products: r.offeringsMoved, photos: r.mediaMoved }));
      refresh();
    },
    onError: onErr,
  });

  const field = (k: FormFields, label: string, extra: Partial<TextInputProps> = {}) => (
    <TextInput label={label} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.currentTarget.value }))} {...extra} />
  );

  return (
    <Stack gap="md">
      <Paper withBorder p="sm" radius="md">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={4} style={{ flex: 1, minWidth: 240 }}>
            <Group gap={6}>
              <Text size="sm" fw={600}>
                {t('webMore.vendors.vendorCheck')}
              </Text>
              {vendor.verdict ? (
                <Badge size="sm" variant="light" color={VERDICT_COLOR[vendor.verdict]}>
                  {verdictLabel(vendor.verdict, t)}
                  {vendor.verdictConfidence != null ? ` · ${Math.round(vendor.verdictConfidence * 100)}%` : ''}
                </Badge>
              ) : (
                <Badge size="sm" variant="outline" color="neutral">
                  {t('webMore.vendors.notChecked')}
                </Badge>
              )}
              <Badge size="sm" variant="outline" color="neutral">
                {profileStatusLabel(vendor.status, t)}
              </Badge>
            </Group>
            {vendor.verdictReason && <Text size="sm">{vendor.verdictReason}</Text>}
            <Text size="xs" c="dimmed">
              {[
                vendor.source ? t('webMore.vendors.addedFrom', { source: sourceLabel(vendor.source, t) }) : null,
                vendor.verdictAt ? t('webMore.vendors.checkedWhen', { when: timeAgo(vendor.verdictAt, t) }) : null,
                vendor.profiledAt ? t('webMore.vendors.profiledWhen', { when: timeAgo(vendor.profiledAt, t) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {vendor.profileError && (
              <Text size="xs" c="danger">
                {t('webMore.vendors.profileError', { error: vendor.profileError })}
              </Text>
            )}
          </Stack>
          <Group gap={6}>
            <Button size="xs" variant="light" leftSection={<IconRobot size={14} />} loading={check.isPending} onClick={() => check.mutate()}>
              {t('webMore.vendors.checkNow')}
            </Button>
            <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} loading={reprofile.isPending} onClick={() => reprofile.mutate()}>
              {t('webMore.vendors.reprofile')}
            </Button>
            <Button
              size="xs"
              variant={vendor.verifiedAt ? 'light' : 'filled'}
              color="success"
              leftSection={<IconCheck size={14} />}
              loading={update.isPending && update.variables?.verified !== undefined}
              onClick={() => update.mutate({ verified: !vendor.verifiedAt })}
            >
              {vendor.verifiedAt ? t('webMore.vendors.verifiedClear') : t('webMore.vendors.markVerified')}
            </Button>
            {canDecide && vendor.status !== 'removed' && (
              <>
                {vendor.status !== 'active' && (
                  <Button size="xs" color="success" variant="light" loading={decide.isPending && decide.variables === 'keep'} onClick={() => decide.mutate('keep')}>
                    {t('webMore.vendors.keepVendor')}
                  </Button>
                )}
                <Button size="xs" color="danger" variant="subtle" leftSection={<IconX size={14} />} onClick={() => setConfirmNotVendor(true)}>
                  {t('webMore.vendors.notAVendor')}
                </Button>
              </>
            )}
            {canDecide && vendor.status === 'removed' && (
              <Button size="xs" color="success" variant="light" loading={decide.isPending} onClick={() => decide.mutate('keep')}>
                {t('webMore.vendors.restoreVendor')}
              </Button>
            )}
          </Group>
        </Group>
      </Paper>

      <Textarea
        label={t('webMore.vendors.aiSummary')}
        description={vendor.aiSummaryEditedAt ? t('webMore.vendors.aiSummaryEdited') : t('webMore.vendors.aiSummaryHelp')}
        autosize
        minRows={2}
        maxLength={1000}
        value={form.aiSummary}
        onChange={(e) => setForm((f) => ({ ...f, aiSummary: e.currentTarget.value }))}
      />

      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="sm">
        {field('company', t('webMore.vendors.company'))}
        {field('contactName', t('webMore.vendors.contactName'))}
        {field('phone', t('webMore.vendors.phone'), { description: t('webMore.vendors.phoneHelp') })}
        {field('city', t('webMore.vendors.city'))}
        {field('state', t('webMore.vendors.state'))}
        {field('country', t('webMore.vendors.country'))}
        {field('website', t('webMore.vendors.website'), {
          rightSection: vendor.website ? (
            <Anchor size="xs" href={vendor.website.startsWith('http') ? vendor.website : `https://${vendor.website}`} target="_blank" rel="noreferrer" pr={8} aria-label={t('webMore.vendors.openWebsite')}>
              <IconExternalLink size={14} />
            </Anchor>
          ) : undefined,
        })}
        <Select
          label={t('webMore.vendors.kind')}
          data={kindOptions(t)}
          value={vendor.vendorKind}
          allowDeselect={false}
          onChange={(v) => v && v !== vendor.vendorKind && update.mutate({ vendorKind: v as VendorDetail['vendorKind'] })}
        />
        <Select
          label={t('webMore.vendors.catalogue')}
          data={(['none', 'requested', 'received'] as const).map((s) => ({ value: s, label: catalogueStatusLabel(s, t) }))}
          value={vendor.catalogueStatus}
          allowDeselect={false}
          onChange={(v) => v && v !== vendor.catalogueStatus && update.mutate({ catalogueStatus: v as VendorDetail['catalogueStatus'] })}
        />
        {(vendor.status === 'active' || vendor.status === 'needs_check') && (
          <Select
            label={t('webMore.vendors.reviewStatus')}
            data={[
              { value: 'active', label: profileStatusLabel('active', t) },
              { value: 'needs_check', label: profileStatusLabel('needs_check', t) },
            ]}
            value={vendor.status}
            allowDeselect={false}
            onChange={(v) => v && v !== vendor.status && update.mutate({ status: v as 'active' | 'needs_check' })}
          />
        )}
      </SimpleGrid>
      <Textarea
        label={t('webMore.vendors.internalNotes')}
        placeholder={t('webMore.vendors.notesPh')}
        autosize
        minRows={2}
        maxLength={4000}
        value={form.notes}
        onChange={(e) => setForm((f) => ({ ...f, notes: e.currentTarget.value }))}
      />
      <Group justify="flex-end">
        <Button variant="default" disabled={!dirty} onClick={() => setForm(original)}>
          {t('app.cancel')}
        </Button>
        <Button disabled={!dirty} loading={update.isPending} onClick={() => update.mutate(changes)}>
          {t('app.save')}
        </Button>
      </Group>

      {(vendor.duplicates.length > 0 || vendor.mergedFrom.length > 0) && (
        <Paper withBorder p="sm" radius="md">
          {vendor.duplicates.length > 0 && (
            <Stack gap={6}>
              <Text size="sm" fw={600}>
                {t('webMore.vendors.possibleDuplicates')}
              </Text>
              {vendor.duplicates.map((d) => (
                <Group key={d.id} justify="space-between" wrap="nowrap">
                  <Anchor component={Link} href={`/dashboard/vendors/${d.id}`} size="sm">
                    {[d.name || t('webMore.vendors.unknownVendor'), d.phone, d.city].filter(Boolean).join(' · ')}
                  </Anchor>
                  {canDecide && (
                    <Button size="compact-xs" variant="light" leftSection={<IconGitMerge size={12} />} onClick={() => setMergeIds([d.id])}>
                      {t('webMore.vendors.mergeHere')}
                    </Button>
                  )}
                </Group>
              ))}
            </Stack>
          )}
          {vendor.mergedFrom.length > 0 && (
            <Text size="xs" c="dimmed" mt={vendor.duplicates.length ? 'sm' : 0}>
              {t('webMore.vendors.mergedFrom', { names: vendor.mergedFrom.map((m) => m.name || '—').join(', ') })}
            </Text>
          )}
        </Paper>
      )}
      <Text size="xs" c="dimmed">
        {t('webMore.vendors.createdOn', { date: formatDate(vendor.createdAt) })}
      </Text>

      <Modal opened={confirmNotVendor} onClose={() => setConfirmNotVendor(false)} title={t('webMore.vendors.removeQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.notVendorWarn')}</Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setConfirmNotVendor(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={decide.isPending} onClick={() => decide.mutate('not_vendor')}>
              {t('webMore.vendors.notAVendor')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={!!mergeIds} onClose={() => setMergeIds(null)} title={t('webMore.vendors.mergeQ')} size="sm">
        <Stack gap="sm">
          <Alert color="caution" variant="light">
            {t('webMore.vendors.mergeWarn')}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setMergeIds(null)}>
              {t('app.cancel')}
            </Button>
            <Button size="xs" loading={merge.isPending} onClick={() => mergeIds && merge.mutate(mergeIds)}>
              {t('webMore.vendors.mergeHere')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
