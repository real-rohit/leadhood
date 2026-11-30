'use client';

import React, { useEffect, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBuildingStore, IconSearch, IconSend } from '@tabler/icons-react';
import api from '@/utils/api';
import { CommerceService } from '@/services/commerce.service';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { useT } from '@/i18n/app';

type ProductRow = {
  id: string;
  name: string;
  basePrice?: string | number | null;
  currency?: string | null;
  images?: string[] | null;
  imageUrl?: string | null;
  categoryName?: string | null;
};

const MAX = 30;

/**
 * Inbox chat: send products from the WhatsApp catalog as product cards the customer can add to a
 * cart and order (1 product = single card, 2–30 = product list), or the whole catalog.
 * Works only on a WhatsApp Cloud API number with the catalog connected.
 */
export function InboxCatalogSendModal({
  opened,
  onClose,
  onSent,
  conversationId,
}: {
  opened: boolean;
  onClose: () => void;
  onSent?: () => void;
  conversationId: string;
}) {
  const { t } = useT();
  const [searchInput, setSearch] = useState('');
  const [search] = useDebouncedValue(searchInput, 300);
  const [selected, setSelected] = useState<Record<string, ProductRow>>({});
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState<'products' | 'catalog' | null>(null);

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setSelected({});
    setMessage('');
    setSending(null);
  }, [opened, conversationId]);

  const availability = useQuery({
    queryKey: ['commerce-availability', conversationId],
    queryFn: () => CommerceService.availability(conversationId),
    enabled: opened,
  });
  const canSend = availability.data?.available === true;

  const { data, isLoading } = useQuery({
    queryKey: ['products-for-catalog-send', search],
    queryFn: () => {
      const params: Record<string, unknown> = { page: 1, limit: 50, isActive: true, lite: false };
      if (search.trim()) params.search = search.trim();
      return api.get<{ items: ProductRow[]; total: number }>('/products', params);
    },
    enabled: opened && canSend,
  });
  const products = data?.items || [];
  const picked = Object.values(selected);

  const toggle = (p: ProductRow) =>
    setSelected((prev) => {
      const next = { ...prev };
      if (next[p.id]) delete next[p.id];
      else if (Object.keys(next).length < MAX) next[p.id] = p;
      return next;
    });

  const send = async (catalog: boolean) => {
    setSending(catalog ? 'catalog' : 'products');
    try {
      await CommerceService.send(conversationId, {
        ...(catalog ? { catalog: true } : { productIds: picked.map((p) => p.id) }),
        body: message.trim() || undefined,
      });
      notifications.show({ message: t(catalog ? 'webCommerce.send.catalogSent' : 'webCommerce.send.sent', { n: picked.length }), color: 'success' });
      onSent?.();
      onClose();
    } catch (err: any) {
      notifications.show({ title: t('webCommerce.send.failed'), message: err?.message || t('app.tryAgain'), color: 'danger' });
    } finally {
      setSending(null);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webCommerce.send.title')} size="lg" radius="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">{t('webCommerce.send.help')}</Text>
        {availability.isLoading ? (
          <Group justify="center" py="xl"><Loader size="sm" /></Group>
        ) : !canSend ? (
          <Alert color="warning" title={t('webCommerce.send.notAvailable')}>
            {availability.data?.reason || t('app.tryAgain')}
          </Alert>
        ) : (
          <>
            <TextInput
              placeholder={t('webCommerce.send.search')}
              leftSection={<IconSearch size={16} />}
              value={searchInput}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
            <ScrollArea.Autosize mah={340} type="auto">
              {isLoading ? (
                <Group justify="center" py="xl"><Loader size="sm" /></Group>
              ) : products.length === 0 ? (
                <Text c="dimmed" size="sm" ta="center" py="xl">{t('webCommerce.send.noProducts')}</Text>
              ) : (
                <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
                  {products.map((p) => {
                    const on = !!selected[p.id];
                    const src = resolvePublicMediaUrl(p.imageUrl || p.images?.[0]);
                    const price = Number(p.basePrice);
                    return (
                      <UnstyledButton
                        key={p.id}
                        onClick={() => toggle(p)}
                        aria-pressed={on}
                        style={{
                          borderRadius: 8,
                          overflow: 'hidden',
                          border: `2px solid ${on ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
                        }}
                      >
                        <Box style={{ aspectRatio: '1 / 1', background: 'var(--mantine-color-default-hover)' }}>
                          {src && (
                            <img src={src} alt={p.name} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                          )}
                        </Box>
                        <Box p={6}>
                          <Text size="xs" fw={600} lineClamp={1}>{p.name}</Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {Number.isFinite(price) && price > 0 ? `${p.currency || ''} ${price}`.trim() : t('webCommerce.send.noPrice')}
                          </Text>
                          {(!src || !(price > 0)) && (
                            <Badge size="xs" color="warning" variant="light">{t('webCommerce.send.notInCatalog')}</Badge>
                          )}
                        </Box>
                      </UnstyledButton>
                    );
                  })}
                </SimpleGrid>
              )}
            </ScrollArea.Autosize>
            <Textarea
              label={t('webCommerce.send.message')}
              placeholder={t('webCommerce.send.messageHint')}
              autosize
              minRows={2}
              maxLength={1024}
              value={message}
              onChange={(e) => setMessage(e.currentTarget.value)}
            />
            <Group justify="space-between">
              <Button
                variant="default"
                leftSection={<IconBuildingStore size={16} />}
                loading={sending === 'catalog'}
                disabled={sending !== null}
                onClick={() => void send(true)}
              >
                {t('webCommerce.send.wholeCatalog')}
              </Button>
              <Group gap="xs">
                <Text size="xs" c="dimmed">{t('webCommerce.send.picked', { n: picked.length, max: MAX })}</Text>
                <Button
                  leftSection={<IconSend size={16} />}
                  disabled={!picked.length || sending !== null}
                  loading={sending === 'products'}
                  onClick={() => void send(false)}
                >
                  {t('app.send')}
                </Button>
              </Group>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
