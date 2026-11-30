'use client';

import { CatalogAnalyticsService } from '@/services/catalog-analytics.service';
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Box,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { IconBooks } from '@tabler/icons-react';
import api from '@/utils/api';
import {
  catalogShareMessage,
  catalogShareUrl,
} from '@/components/catalogs/catalog-theme';
import { useT } from '@/i18n/app';

type CatalogRow = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isPublic: boolean;
  isActive: boolean;
  productCount: number;
};

export function InboxCatalogShareModal({
  opened,
  onClose,
  onInsert,
  conversationId,
}: {
  opened: boolean;
  onClose: () => void;
  /** Gets the catalogue text; the page puts it in the message box (never sends it). */
  onInsert: (text: string) => void;
  conversationId: string;
}) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setSendingId(null);
  }, [opened, conversationId]);

  const { data: catalogs = [], isLoading } = useQuery<CatalogRow[]>({
    queryKey: ['catalogs'],
    queryFn: () => api.get('/catalogs'),
    enabled: opened,
  });

  const visible = catalogs.filter((c) => {
    if (!c.isPublic || !c.isActive) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q)
    );
  });

  // A tap puts the catalogue text in the message box; the member reads it and presses Send.
  const handleSend = async (catalog: CatalogRow) => {
    if (sendingId) return;
    setSendingId(catalog.id);
    // A tracked link (?r=) ties opens to this lead. If it fails, the plain link is used.
    let link = catalogShareUrl(catalog.slug);
    try {
      const tracked = await CatalogAnalyticsService.shareLink(catalog.id, { conversationId, source: 'inbox' });
      if (tracked?.url) link = tracked.url;
    } catch {
      /* fall back to the plain link */
    }
    onInsert(catalogShareMessage(catalog.name, link));
    setSendingId(null);
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconBooks size={18} />
          <Text fw={600}>{t('webWork.inboxUi.sendCatalogue')}</Text>
        </Group>
      }
      size="md"
      centered
      radius="md"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('webWork.inboxUi.catalogueHint')}
        </Text>
        <TextInput
          placeholder={t('webWork.inboxUi.searchCatalogues')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />

        {isLoading ? (
          <Box py="xl" style={{ textAlign: 'center' }}>
            <Loader color="primary" size="sm" />
          </Box>
        ) : visible.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" py="md">
            {catalogs.length === 0
              ? t('webWork.inboxUi.noCataloguesYet')
              : t('webWork.inboxUi.noCatalogueMatch')}
          </Text>
        ) : (
          <ScrollArea h={360}>
            <Stack gap="xs">
              {visible.map((catalog) => {
                const sending = sendingId === catalog.id;
                return (
                  <UnstyledButton
                    key={catalog.id}
                    onClick={() => handleSend(catalog)}
                    disabled={!!sendingId}
                    style={{
                      display: 'block',
                      width: '100%',
                      opacity: sendingId && !sending ? 0.55 : 1,
                    }}
                  >
                    <Box
                      p="sm"
                      style={{
                        background: 'var(--color-bg-subtle, var(--color-bg-card))',
                        border: sending
                          ? '1px solid var(--mantine-color-primary-6)'
                          : '1px solid var(--color-border-default)',
                        borderRadius: 8,
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="sm" fw={600} truncate>
                            {catalog.name}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={2}>
                            {catalog.description || t('webWork.inboxUi.tapToSendLink')}
                          </Text>
                          <Badge size="xs" variant="light" color="info" mt={6}>
                            {t('webWork.inboxUi.nItems', { n: catalog.productCount })}
                          </Badge>
                        </Box>
                        {sending ? (
                          <Loader size="sm" color="primary" />
                        ) : (
                          <Text size="xs" c="primary" fw={600}>
                            {t('app.send')}
                          </Text>
                        )}
                      </Group>
                    </Box>
                  </UnstyledButton>
                );
              })}
            </Stack>
          </ScrollArea>
        )}
      </Stack>
    </Modal>
  );
}
