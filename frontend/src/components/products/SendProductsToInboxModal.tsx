'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Image as MantineImage,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSearch, IconSend } from '@tabler/icons-react';
import {
  InboxSendService,
  buildProductCaption,
  normalizeConversationList,
  productPhotoUrls,
  resolveProductImageRefs,
  type ProductSendItem,
} from '@/services/inbox-send.service';
import { useT } from '@/i18n/app';

type ConversationRow = {
  id: string;
  customerPhone?: string | null;
  assigneeName?: string | null;
  lastMessageAt?: string | null;
  lastMessage?: { content?: string | null } | null;
  customer?: { name?: string | null } | null;
  lead?: { name?: string | null } | null;
};

function displayName(c: ConversationRow, unknown: string): string {
  return c.lead?.name || c.customer?.name || c.customerPhone || unknown;
}

export function SendProductsToInboxModal({
  opened,
  onClose,
  onSent,
  products,
}: {
  opened: boolean;
  onClose: () => void;
  onSent?: () => void;
  products: ProductSendItem[];
}) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [selectedConvIds, setSelectedConvIds] = useState<Set<string>>(
    new Set(),
  );
  const [includeDetails, setIncludeDetails] = useState(false);
  const [includeName, setIncludeName] = useState(false);
  const [chosenImages, setChosenImages] = useState<Record<string, string[]>>(
    {},
  );
  const [sending, setSending] = useState(false);

  const isMultiProduct = products.length > 1;
  const singleProduct = products.length === 1 ? products[0] : null;
  const singlePhotos = singleProduct ? productPhotoUrls(singleProduct) : [];

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setSelectedConvIds(new Set());
    setIncludeDetails(false);
    setIncludeName(false);
    setSending(false);

    // Single product: all photos selected by default (can deselect).
    // Multi product: first photo each (no picker).
    const initial: Record<string, string[]> = {};
    if (products.length === 1) {
      initial[products[0].id] = productPhotoUrls(products[0]);
    }
    setChosenImages(initial);
  }, [opened, products]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['inbox-open-conversations-for-send', debouncedSearch],
    queryFn: () =>
      InboxSendService.listOpenConversations(40, debouncedSearch.trim()),
    enabled: opened,
    placeholderData: (prev) => prev,
  });

  const conversations = useMemo(
    () => normalizeConversationList(data) as ConversationRow[],
    [data],
  );

  const toggleConv = (id: string) => {
    setSelectedConvIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleImage = (url: string) => {
    if (!singleProduct) return;
    setChosenImages((prev) => {
      const current = prev[singleProduct.id] || [];
      const next = current.includes(url)
        ? current.filter((u) => u !== url)
        : [...current, url];
      return { ...prev, [singleProduct.id]: next };
    });
  };

  const handleSend = async () => {
    if (selectedConvIds.size === 0 || products.length === 0 || sending) return;

    setSending(true);
    let ok = 0;
    let fail = 0;
    const productIds = products.map((p) => p.id);

    try {
      for (const convId of selectedConvIds) {
        for (const product of products) {
          try {
            const imageRefs = resolveProductImageRefs(
              product,
              productIds,
              chosenImages,
            );
            await InboxSendService.sendProductMessage(convId, {
              caption: buildProductCaption(product, includeDetails, includeName),
              imageRefs,
              productId: product.id,
            });
            ok++;
          } catch {
            fail++;
          }
        }
      }

      if (ok > 0) {
        notifications.show({
          color: 'primary',
          title: t('webMore.productParts.productsSent'),
          message:
            t('webMore.productParts.sentNtoM', { n: ok, m: selectedConvIds.size }) +
            (fail ? ` · ${t('webMore.products.nFailed', { n: fail })}` : ''),
        });
        onSent?.();
        onClose();
      } else {
        notifications.show({
          color: 'danger',
          title: t('webMore.productParts.sendFailed'),
          message: t('webMore.productParts.sendFailedMsg'),
        });
      }
    } finally {
      setSending(false);
    }
  };

  const showLoader = isLoading || (isFetching && conversations.length === 0);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconSend size={18} />
          <Text fw={600}>
            {t('webMore.productParts.sendNToInbox', { n: products.length })}
          </Text>
        </Group>
      }
      size="lg"
      centered
      radius="md"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {isMultiProduct
            ? t('webMore.productParts.multiHelp')
            : t('webMore.productParts.singleHelp')}
        </Text>

        <Checkbox
          label={t('webMore.productParts.includeName')}
          checked={includeName}
          onChange={(e) => setIncludeName(e.currentTarget.checked)}
        />
        <Checkbox
          label={t('webMore.productParts.includeDetails')}
          checked={includeDetails}
          onChange={(e) => setIncludeDetails(e.currentTarget.checked)}
        />

        {singleProduct && singlePhotos.length > 0 && (
          <Stack gap="xs">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              {t('webMore.productParts.photosFor', { name: singleProduct.name })}
            </Text>
            <SimpleImagePicker
              urls={singlePhotos}
              selected={chosenImages[singleProduct.id] || []}
              onToggle={toggleImage}
            />
          </Stack>
        )}

        {isMultiProduct && (
          <Stack gap={6}>
            {products.map((p) => {
              const photos = productPhotoUrls(p);
              return (
                <Group key={p.id} gap="sm" wrap="nowrap">
                  <MantineImage
                    src={photos[0] || 'https://placehold.co/64x64?text=No+Image'}
                    w={40}
                    h={40}
                    radius="sm"
                    fallbackSrc="https://placehold.co/64x64?text=Err"
                  />
                  <Box style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm" fw={600} lineClamp={1}>
                      {p.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {photos.length
                        ? t('webMore.productParts.sendsFirstOf', { n: photos.length })
                        : t('webMore.productParts.nameDetailsOnly')}
                    </Text>
                  </Box>
                </Group>
              );
            })}
          </Stack>
        )}

        <TextInput
          placeholder={t('webMore.productParts.searchContacts')}
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          rightSection={isFetching && !showLoader ? <Loader size={14} /> : null}
        />

        <ScrollArea h={280} type="auto">
          {showLoader ? (
            <Group justify="center" py="xl">
              <Loader size="sm" />
            </Group>
          ) : conversations.length === 0 ? (
            <Text size="sm" c="dimmed" ta="center" py="xl">
              {t('webMore.productParts.noOpenConversations')}
            </Text>
          ) : (
            <Stack gap={4}>
              {conversations.map((c) => {
                const checked = selectedConvIds.has(c.id);
                return (
                  <UnstyledButton
                    key={c.id}
                    onClick={() => toggleConv(c.id)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: checked
                        ? '1px solid var(--color-action-primary)'
                        : '1px solid var(--color-border-default)',
                      background: checked
                        ? 'color-mix(in srgb, var(--mantine-color-primary-6) 12%, transparent)'
                        : 'var(--color-bg-subtle)',
                    }}
                  >
                    <Group justify="space-between" wrap="nowrap">
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Text size="sm" fw={600} lineClamp={1}>
                          {displayName(c, t('webMore.productParts.unknownContact'))}
                        </Text>
                        <Text size="xs" c="dimmed" lineClamp={1}>
                          {c.customerPhone || '—'}
                          {c.assigneeName ? ` · ${c.assigneeName}` : ''}
                        </Text>
                      </Box>
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleConv(c.id)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </Group>
                  </UnstyledButton>
                );
              })}
            </Stack>
          )}
        </ScrollArea>

        <Group justify="space-between">
          <Badge variant="light" color="neutral">
            {t('webMore.productParts.nContactsSelected', { n: selectedConvIds.size })}
          </Badge>
          <Group>
            <Button variant="default" onClick={onClose} disabled={sending}>
              {t('app.cancel')}
            </Button>
            <Button
              leftSection={<IconSend size={16} />}
              loading={sending}
              disabled={selectedConvIds.size === 0}
              onClick={() => void handleSend()}
            >
              {t('app.send')}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

function SimpleImagePicker({
  urls,
  selected,
  onToggle,
}: {
  urls: string[];
  selected: string[];
  onToggle: (url: string) => void;
}) {
  return (
    <Group gap="sm">
      {urls.map((url) => {
        const checked = selected.includes(url);
        return (
          <UnstyledButton
            key={url}
            onClick={() => onToggle(url)}
            style={{
              position: 'relative',
              borderRadius: 8,
              overflow: 'hidden',
              border: checked
                ? '2px solid var(--color-action-primary)'
                : '2px solid transparent',
            }}
          >
            <MantineImage
              src={url}
              w={72}
              h={72}
              fit="cover"
              fallbackSrc="https://placehold.co/72x72?text=Err"
            />
            <Checkbox
              checked={checked}
              readOnly
              style={{
                position: 'absolute',
                top: 4,
                right: 4,
                pointerEvents: 'none',
              }}
            />
          </UnstyledButton>
        );
      })}
    </Group>
  );
}
