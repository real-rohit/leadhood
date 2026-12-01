'use client';

import { useState } from 'react';
import { Anchor, Badge, Button, FileButton, Group, Loader, Paper, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconFileTypePdf, IconLink, IconPhoto, IconRefresh, IconUpload, IconWorld } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { VendorMediaApi, type VendorCatalogueView, type VendorDetail } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { CATALOGUE_RUN_COLOR, catalogueRunLabel, errText, formatDate } from './vendor-format';
import { isProtectedMediaLink, openVendorFile } from './VendorImage';

const MAX_BYTES = 25 * 1024 * 1024;

export function VendorCataloguesTab({ vendor }: { vendor: VendorDetail }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const list = useQuery({
    queryKey: ['vendor', vendor.id, 'catalogues'],
    queryFn: () => VendorMediaApi.catalogues(vendor.id),
    initialData: vendor.catalogues,
    // Poll while something is still being read.
    refetchInterval: (query) =>
      (query.state.data as VendorCatalogueView[] | undefined)?.some((c) => c.status === 'queued' || c.status === 'reading') ? 5000 : false,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
    qc.invalidateQueries({ queryKey: ['vendors'] });
  };
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });
  const queued = () => {
    notifications.show({ color: 'success', title: t('webMore.vendors.catalogueQueued'), message: t('webMore.vendors.catalogueQueuedMsg') });
    refresh();
  };

  const upload = useMutation({
    mutationFn: (file: File) => {
      if (file.size > MAX_BYTES) throw new Error(t('webMore.vendors.fileTooBig', { mb: 25 }));
      return VendorMediaApi.uploadCatalogue(vendor.id, file, { fileName: file.name, mimeType: file.type || 'application/pdf' });
    },
    onSuccess: queued,
    onError: onErr,
  });
  const addLink = useMutation({
    mutationFn: () => VendorMediaApi.addCatalogueLink(vendor.id, url.trim()),
    onSuccess: () => {
      setUrl('');
      queued();
    },
    onError: onErr,
  });
  const retry = useMutation({
    mutationFn: (id: string) => VendorMediaApi.retryCatalogue(id),
    onSuccess: queued,
    onError: onErr,
  });
  const validUrl = /^https?:\/\/\S+\.\S+/i.test(url.trim());
  const items = list.data ?? [];

  return (
    <Stack gap="sm">
      <Paper withBorder p="sm" radius="md">
        <Stack gap="xs">
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.cataloguesHelp')}
          </Text>
          <Group align="flex-end" wrap="wrap" gap="sm">
            <FileButton onChange={(f) => f && upload.mutate(f)} accept="application/pdf,image/png,image/jpeg,image/webp">
              {(props) => (
                <Button {...props} size="xs" leftSection={<IconUpload size={14} />} loading={upload.isPending}>
                  {t('webMore.vendors.uploadCatalogue')}
                </Button>
              )}
            </FileButton>
            <TextInput
              size="xs"
              leftSection={<IconLink size={12} />}
              placeholder={t('webMore.vendors.websitePh')}
              value={url}
              onChange={(e) => setUrl(e.currentTarget.value)}
              w={{ base: '100%', sm: 300 }}
            />
            <Button size="xs" variant="light" leftSection={<IconWorld size={14} />} disabled={!validUrl} loading={addLink.isPending} onClick={() => addLink.mutate()}>
              {t('webMore.vendors.readWebsite')}
            </Button>
          </Group>
        </Stack>
      </Paper>
      {list.isLoading ? (
        <Loader size="sm" />
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.noCatalogues')}
        </Text>
      ) : (
        items.map((c) => (
          <Paper key={c.id} withBorder p="sm" radius="md">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Group gap="sm" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
                {c.kind === 'pdf' ? <IconFileTypePdf size={20} /> : c.kind === 'website' ? <IconWorld size={20} /> : <IconPhoto size={20} />}
                <Stack gap={2} style={{ minWidth: 0 }}>
                  {c.url && isProtectedMediaLink(c.url) ? (
                    <Anchor
                      size="sm"
                      component="button"
                      type="button"
                      lineClamp={1}
                      ta="left"
                      onClick={() => {
                        if (c.url) openVendorFile(c.url).catch((err) => notifications.show({ color: 'danger', title: t('webMore.vendors.openFailed'), message: errText(err, t) }));
                      }}
                    >
                      {c.fileName || t('webMore.vendors.catalogue')}
                    </Anchor>
                  ) : c.url ? (
                    <Anchor size="sm" href={c.url} target="_blank" rel="noreferrer" lineClamp={1}>
                      {c.fileName || c.url}
                    </Anchor>
                  ) : (
                    <Text size="sm" lineClamp={1}>
                      {c.fileName || t('webMore.vendors.catalogue')}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed">
                    {[
                      formatDate(c.createdAt),
                      c.pages != null ? t('webMore.vendors.pagesN', { n: c.pages }) : null,
                      c.productsFound != null ? t('webMore.vendors.productsN', { n: c.productsFound }) : null,
                      c.photosFound != null ? t('webMore.vendors.photosN', { n: c.photosFound }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {c.error && (
                    <Text size="xs" c="danger">
                      {c.error}
                    </Text>
                  )}
                </Stack>
              </Group>
              <Group gap={6} wrap="nowrap">
                <Badge size="sm" variant="light" color={CATALOGUE_RUN_COLOR[c.status]} leftSection={c.status === 'reading' ? <Loader size={8} /> : undefined}>
                  {catalogueRunLabel(c.status, t)}
                </Badge>
                {(c.status === 'failed' || c.status === 'done') && (
                  <Button size="compact-xs" variant="subtle" leftSection={<IconRefresh size={12} />} loading={retry.isPending && retry.variables === c.id} onClick={() => retry.mutate(c.id)}>
                    {t('webMore.vendors.readAgain')}
                  </Button>
                )}
              </Group>
            </Group>
          </Paper>
        ))
      )}
    </Stack>
  );
}
