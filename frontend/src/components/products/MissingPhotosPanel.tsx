'use client';

import React, { useState } from 'react';
import {
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { IconWand } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import api from '@/utils/api';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { useProductMediaSettings } from './ProductTypedPhotos';
import { AiPhotoGenerateModal, useCanGeneratePhotos } from './AiPhotoStudio';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';

type MissingItem = {
  id: string;
  name: string;
  categoryName: string | null;
  have: number;
  referencePhotoUrl: string | null;
  editable: boolean;
};

type MissingPage = { kind: string; total: number; hasMore: boolean; offset: number; items: MissingItem[] };

const PAGE = 25;

/**
 * Work list: products with fewer than N photos of a type (GET /media/missing — the same list MCP
 * clients read through list_products_missing_media).
 */
export function MissingPhotosPanel() {
  const { t } = useT();
  const { data: settings } = useProductMediaSettings();
  const [kind, setKind] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const [minCount, setMinCount] = useState<number>(1);
  const [offset, setOffset] = useState(0);
  const activeKind = kind || settings?.kinds[0]?.key || null;
  // Owner / admin with AI photos switched on.
  const canGenerate = useCanGeneratePhotos();
  const [bulkOpen, setBulkOpen] = useState(false);

  const { data, isFetching } = useQuery<MissingPage>({
    queryKey: ['product-media-missing', activeKind, tag.trim().toLowerCase(), minCount, offset],
    queryFn: () => {
      const q = new URLSearchParams({ kind: activeKind!, minCount: String(minCount), limit: String(PAGE), offset: String(offset) });
      if (tag.trim()) q.set('tag', tag.trim());
      return api.get<MissingPage>(`/media/missing?${q.toString()}`);
    },
    enabled: !!activeKind,
  });

  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();

  if (!settings) return <Loader size="sm" />;
  if (settings.kinds.length === 0) {
    return <Text size="sm" c="dimmed">{t('webMore.productParts.addPhotoTypeFirst')}</Text>;
  }
  const scenes = settings.kinds.find((k) => k.key === activeKind)?.scenes || [];

  return (
    <Stack gap="sm">
      {photoViewer}
      <Group align="flex-end" gap="sm" wrap="wrap">
        <Select
          label={t('webMore.productParts.photoType')}
          data={settings.kinds.map((k) => ({ value: k.key, label: k.label }))}
          value={activeKind}
          onChange={(v) => { setKind(v); setOffset(0); }}
          allowDeselect={false}
          w={200}
        />
        <TextInput
          label={t('webMore.productParts.sceneOptional')}
          placeholder={scenes.length ? t('webMore.productParts.egList', { list: scenes[0] }) : t('webMore.productParts.any')}
          value={tag}
          onChange={(e) => { setTag(e.currentTarget.value); setOffset(0); }}
          w={180}
        />
        <NumberInput label={t('webMore.productParts.wantedPerProduct')} min={1} max={20} value={minCount} onChange={(v) => { setMinCount(Number(v) || 1); setOffset(0); }} w={150} />
        {isFetching && <Loader size="xs" mb={10} />}
        {canGenerate && activeKind && (data?.total ?? 0) > 0 && (
          <Button variant="light" color="grape" leftSection={<IconWand size={14} />} onClick={() => setBulkOpen(true)}>
            {t('webMore.productParts.makeWithAi')}
          </Button>
        )}
      </Group>
      {bulkOpen && (
        <AiPhotoGenerateModal onClose={() => setBulkOpen(false)} />
      )}
      <Text size="sm" c="dimmed">
        {data
          ? t('webMore.productParts.nNeedMore', {
              n: data.total,
              type: `${settings.kinds.find((k) => k.key === activeKind)?.label.toLowerCase()}${tag.trim() ? ` (${tag.trim()})` : ''}`,
            })
          : ' '}
      </Text>
      {data && data.items.length > 0 && (
        <Table striped highlightOnHover verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={64}>{t('webMore.media.photo')}</Table.Th>
              <Table.Th>{t('webMore.products.product')}</Table.Th>
              <Table.Th>{t('webMore.products.category')}</Table.Th>
              <Table.Th>{t('webMore.productParts.has')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.items.map((p) => (
              <Table.Tr key={p.id}>
                <Table.Td>
                  {p.referencePhotoUrl ? (
                    <ZoomableImage src={resolvePublicMediaUrl(p.referencePhotoUrl)} w={48} h={48} radius="sm" fit="cover" onZoom={() => openPhoto([p.referencePhotoUrl!])} />
                  ) : (
                    <Text size="xs" c="dimmed">—</Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Anchor component={Link} href={`/dashboard/products/${p.id}`} size="sm">{p.name}</Anchor>
                  {!p.editable && <Badge size="xs" ml={6} variant="light" color="gray">{t('webMore.productParts.synced')}</Badge>}
                </Table.Td>
                <Table.Td><Text size="sm">{p.categoryName || '—'}</Text></Table.Td>
                <Table.Td><Text size="sm">{p.have}</Text></Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {data && (data.offset > 0 || data.hasMore) && (
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="default" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('webMore.media.previous')}</Button>
          <Button size="xs" variant="default" disabled={!data.hasMore} onClick={() => setOffset(offset + PAGE)}>{t('app.next')}</Button>
        </Group>
      )}
    </Stack>
  );
}
