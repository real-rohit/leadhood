'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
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
import { IconPlayerPlayFilled, IconSearch, IconSend } from '@tabler/icons-react';
import {
  MarketingMaterialsService,
  type MarketingMaterial,
} from '@/services/marketing-materials.service';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { useT } from '@/i18n/app';

/**
 * Inbox chat: send one photo/video from the marketing library into the current conversation.
 * Mirrors mobile MarketingPickerSheet.
 */
export function InboxMarketingPickerModal({
  opened,
  onClose,
  onSent,
  conversationId,
  providerInstanceId,
}: {
  opened: boolean;
  onClose: () => void;
  onSent?: () => void;
  conversationId: string;
  providerInstanceId?: string | null;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setSelectedId(null);
    setMessage('');
    setSending(false);
  }, [opened, conversationId]);

  const { data: materials = [], isLoading, isError } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
    enabled: opened,
  });

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? materials.filter((m) =>
          [m.name, m.description, ...(m.tags || [])].join(' ').toLowerCase().includes(q),
        )
      : materials;
    // Active items first; the switch only controls the AI, agents can still send hidden ones.
    return [...list].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  }, [materials, search]);

  const selected = materials.find((m) => m.id === selectedId) || null;

  const handleSend = async () => {
    if (!selected) return;
    setSending(true);
    try {
      await MarketingMaterialsService.send(selected.id, {
        conversationId,
        message,
        providerInstanceId,
      });
      notifications.show({ title: t('webWork.inboxUi.sent'), message: t('webWork.inboxUi.nameSent', { name: selected.name }), color: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['marketing-materials'] });
      onSent?.();
      onClose();
    } catch (err: any) {
      notifications.show({
        title: t('webWork.inboxUi.couldNotSend'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
        color: 'danger',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webWork.inboxUi.sendMarketing')} size="lg" radius="md">
      <Stack gap="sm">
        <TextInput
          placeholder={t('webWork.inboxUi.searchNameDescTag')}
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />

        <ScrollArea.Autosize mah={380} type="auto">
          {isLoading ? (
            <Group justify="center" py="xl"><Loader size="sm" /></Group>
          ) : isError ? (
            <Text c="dimmed" size="sm" ta="center" py="xl">{t('webWork.inboxUi.marketingLoadFailed')}</Text>
          ) : materials.length === 0 ? (
            <Text c="dimmed" size="sm" ta="center" py="xl">
              {t('webWork.inboxUi.noMarketingYet')}
            </Text>
          ) : shown.length === 0 ? (
            <Text c="dimmed" size="sm" ta="center" py="xl">{t('webWork.inboxUi.nothingMatches', { q: search })}</Text>
          ) : (
            <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
              {shown.map((m) => (
                <MaterialTile
                  key={m.id}
                  material={m}
                  selected={m.id === selectedId}
                  onSelect={() => setSelectedId(m.id === selectedId ? null : m.id)}
                />
              ))}
            </SimpleGrid>
          )}
        </ScrollArea.Autosize>

        {selected && (
          <Textarea
            label={t('webWork.inboxUi.messageOptional')}
            description={t(selected.mediaType === 'video' ? 'webWork.inboxUi.sentBeforeVideo' : 'webWork.inboxUi.sentBeforePhoto', { name: selected.name })}
            placeholder={t('webWork.inboxUi.marketingMessageHint')}
            autosize
            minRows={2}
            maxLength={4000}
            value={message}
            onChange={(e) => setMessage(e.currentTarget.value)}
          />
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button leftSection={<IconSend size={16} />} disabled={!selected} loading={sending} onClick={handleSend}>
            {t('app.send')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function MaterialTile({
  material: m,
  selected,
  onSelect,
}: {
  material: MarketingMaterial;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useT();
  const src = resolvePublicMediaUrl(m.url);
  return (
    <UnstyledButton
      onClick={onSelect}
      aria-pressed={selected}
      style={{
        borderRadius: 8,
        overflow: 'hidden',
        border: `2px solid ${selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
      }}
    >
      <Box style={{ position: 'relative', aspectRatio: '1 / 1', background: 'var(--mantine-color-default-hover)' }}>
        {m.mediaType === 'video' ? (
          <>
            <video
              src={src ? `${src}#t=0.5` : undefined}
              muted
              playsInline
              preload="metadata"
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
            <Box style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
              <IconPlayerPlayFilled size={28} color="var(--color-overlay-on-media)" style={{ filter: 'drop-shadow(0 1px 4px color-mix(in srgb, var(--color-overlay-media) 60%, transparent))' }} />
            </Box>
          </>
        ) : (
          <img
            src={src}
            alt={m.name}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        )}
        {!m.isActive && (
          <Badge size="xs" color="neutral" variant="filled" style={{ position: 'absolute', top: 6, left: 6 }}>
            {t('webWork.inboxUi.aiOff')}
          </Badge>
        )}
      </Box>
      <Box p={6}>
        <Text size="xs" fw={600} lineClamp={1}>{m.name}</Text>
        {m.description && <Text size="xs" c="dimmed" lineClamp={1}>{m.description}</Text>}
      </Box>
    </UnstyledButton>
  );
}
