'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  Center,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Title,
  Avatar,
} from '@mantine/core';
import { IconArrowLeft, IconRefresh, IconRobot, IconSearch, IconUsersGroup } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useDebouncedValue, useElementSize, useMediaQuery } from '@mantine/hooks';
import api from '@/utils/api';
import getSocket from '@/utils/socket';
import { UNOFFICIAL_WHATSAPP_API_LABEL } from '@/utils/whatsapp-provider-label';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { GroupActionsModal, type GroupActionConfig } from '@/components/whatsapp-groups/GroupActionsModal';
import { StoredMedia } from '@/components/media/StoredMedia';
import { MediaLightbox, downloadMedia, type LightboxItem } from '@/components/media/MediaLightbox';
import { IconDownload, IconFile, IconMaximize } from '@tabler/icons-react';
import { useT, type AppT } from '@/i18n/app';

type WhatsappGroup = {
  id: string;
  subject: string;
  description?: string | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  unreadCount: number;
  participantCount: number;
  instanceName?: string | null;
  instancePhone?: string | null;
  aiConnected: boolean;
  actionConfig?: GroupActionConfig;
};

function actionLabel(t: AppT, cfg?: GroupActionConfig): string {
  if (!cfg || cfg.type === 'none') return t('webMore.groups.aiOff');
  if (cfg.type === 'create_task') return t('webMore.groups.aiTasks');
  if (cfg.type === 'make_packing_list') return t('webMore.groups.aiPacking');
  if (cfg.type === 'save_call_recording') return t('webMore.groups.aiRecordings');
  if (cfg.type === 'vendor_intake') return t('webMore.groups.aiVendors');
  if (cfg.type === 'em_meeting') return t('webMore.groups.aiEmMeeting');
  if (cfg.type === 'provide_support') return t('webSupportDesk.groupAction.badge');
  if (cfg.type === 'bot_review') return t('webBotReviewGroup.badge');
  return cfg.type === 'create_product' ? t('webMore.groups.aiProduct') : t('webMore.groups.aiForm');
}

type GroupMessage = {
  id: string;
  content: string;
  messageType: string;
  fromMe: boolean;
  senderName?: string | null;
  senderPhone?: string | null;
  mediaUrl?: string | null;
  storageKey?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  transcript?: string | null;
  createdAt: string;
};

function formatWhen(value?: string | null) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  });
}

export default function WhatsappGroupsPage() {
  const { t } = useT();
  // Read inside the stable load callbacks without re-creating them.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const [groups, setGroups] = useState<WhatsappGroup[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Narrow (phone, small desktop window): one pane at a time — the list, or the open chat with Back.
  const { ref: panesRef, width: panesWidth } = useElementSize();
  const phone = useMediaQuery('(max-width: 767px)') ?? false;
  const narrow = panesWidth > 0 ? panesWidth < 720 : phone;
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // Every photo / video in the open chat, for the full-screen viewer (← / → between them).
  const lightboxItems = useMemo<Array<LightboxItem & { id: string }>>(
    () =>
      messages
        .filter((m) => (m.messageType === 'image' || m.messageType === 'video') && (m.mediaUrl || m.storageKey))
        .map((m) => ({
          id: m.id,
          url: m.mediaUrl || '',
          type: m.messageType as 'image' | 'video',
          storageKey: m.storageKey,
          fileName: m.fileName || (m.messageType === 'image' ? 'photo.jpg' : 'video.mp4'),
          caption: m.content && !/^\[(image|video)\]$/.test(m.content) ? m.content : null,
        })),
    [messages],
  );
  const openMedia = (id: string) => {
    const i = lightboxItems.findIndex((x) => x.id === id);
    if (i >= 0) setLightboxIndex(i);
  };
  const { hasPermission } = usePermissions();
  const canManageActions = hasPermission(Permission.MANAGE_SETTINGS);

  const active = useMemo(
    () => groups.find((g) => g.id === activeId) || null,
    [groups, activeId],
  );

  const loadGroups = useCallback(async (q?: string) => {
    setLoading(true);
    try {
      const data = await api.get<{ items: WhatsappGroup[]; total?: number }>(
        '/whatsapp-groups',
        {
          search: q || undefined,
          limit: 300,
        },
      );
      setGroups(Array.isArray(data?.items) ? data.items : []);
      setTotal(Number(data?.total || 0));
    } catch (err) {
      console.error(err);
      notifications.show({
        color: 'danger',
        message: err instanceof Error ? err.message : tRef.current('webMore.groups.loadFailed'),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMessages = useCallback(async (groupId: string) => {
    setLoadingMsgs(true);
    try {
      const data = await api.get<{ items: GroupMessage[] }>(
        `/whatsapp-groups/${groupId}/messages`,
        { limit: 80 },
      );
      setMessages(Array.isArray(data?.items) ? data.items : []);
      await api.post(`/whatsapp-groups/${groupId}/read`, {});
      setGroups((prev) =>
        prev.map((g) => (g.id === groupId ? { ...g, unreadCount: 0 } : g)),
      );
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups(debouncedSearch);
  }, [debouncedSearch, loadGroups]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    void loadMessages(activeId);
  }, [activeId, loadMessages]);

  useEffect(() => {
    const socket = getSocket();
    const onUpdated = (payload: { group?: WhatsappGroup }) => {
      const next = payload?.group;
      if (!next?.id) return;
      setGroups((prev) => {
        const rest = prev.filter((g) => g.id !== next.id);
        return [next, ...rest];
      });
    };
    const onMessage = (payload: { groupId?: string; message?: GroupMessage }) => {
      if (!payload?.groupId || !payload.message) return;
      if (payload.groupId !== activeId) return;
      setMessages((prev) => {
        const next = payload.message!;
        const exists = prev.some((m) => m.id === next.id);
        return exists
          ? prev.map((m) => (m.id === next.id ? next : m))
          : [...prev, next];
      });
    };
    socket.on('whatsapp_group_updated', onUpdated);
    socket.on('whatsapp_group_message', onMessage);
    return () => {
      socket.off('whatsapp_group_updated', onUpdated);
      socket.off('whatsapp_group_message', onMessage);
    };
  }, [activeId]);

  const sync = async () => {
    setSyncing(true);
    try {
      const result = await api.post<{ synced: number; adminGroups: number }>(
        '/whatsapp-groups/sync',
        {},
        { timeout: 180_000 },
      );
      notifications.show({
        color: 'primary',
        message: t('webMore.groups.synced', { n: result.adminGroups, total: result.synced }),
      });
      await loadGroups(search);
    } catch (err) {
      notifications.show({
        color: 'danger',
        message: err instanceof Error ? err.message : t('webMore.whatsapp.syncFailed'),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Stack
      gap="md"
      style={{ height: 'var(--vq-fill-h, calc(100vh - 120px))', minHeight: 0 }}
    >
      <Group justify="space-between">
        <div>
          <Title order={3}>{t('webMore.groups.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webMore.groups.subtitle')}
            {total > 0 ? ` ${t('webMore.groups.nAdminGroups', { n: total })}` : ''}
          </Text>
        </div>
        <Button
          leftSection={<IconRefresh size={16} />}
          variant="light"
          loading={syncing}
          onClick={() => void sync()}
        >
          {t('webMore.groups.sync')}
        </Button>
      </Group>

      <div ref={panesRef} style={{ display: 'flex', gap: 16, flex: 1, minHeight: 0 }}>
        <div
          style={{
            width: narrow ? '100%' : 'clamp(260px, 30%, 340px)',
            flexShrink: 0,
            display: narrow && active ? 'none' : 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
          <Card shadow="xs" padding="md" radius="md" withBorder style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <TextInput
              placeholder={t('webMore.groups.searchPh')}
              leftSection={<IconSearch size={16} />}
              rightSection={
                loading && groups.length > 0 ? <Loader size={14} /> : undefined
              }
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadGroups(search);
              }}
              mb="sm"
            />
            <ScrollArea style={{ flex: 1 }} offsetScrollbars>
              {loading && groups.length === 0 && !search.trim() ? (
                <Center py="xl">
                  <Loader size="sm" />
                </Center>
              ) : groups.length === 0 ? (
                <Center py="xl">
                  <Stack align="center" gap={6}>
                    <IconUsersGroup size={28} opacity={0.5} />
                    <Text size="sm" c="dimmed" ta="center">
                      {search.trim()
                        ? t('webMore.groups.noMatch')
                        : t('webMore.groups.empty', { api: UNOFFICIAL_WHATSAPP_API_LABEL })}
                    </Text>
                  </Stack>
                </Center>
              ) : (
                <Stack gap={6}>
                  {groups.map((g) => (
                    <Box
                      key={g.id}
                      onClick={() => setActiveId(g.id)}
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        cursor: 'pointer',
                        background:
                          g.id === activeId
                            ? 'var(--mantine-color-primary-light)'
                            : 'transparent',
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap" align="flex-start">
                        <Stack gap={2} style={{ minWidth: 0 }}>
                          <Text fw={600} size="sm" truncate>
                            {g.subject || t('webMore.groups.untitled')}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {g.lastMessagePreview || t('webMore.groups.noMessagesYet')}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {g.instanceName || UNOFFICIAL_WHATSAPP_API_LABEL} · {g.participantCount === 1 ? t('webMore.groups.oneMember') : t('webMore.groups.nMembers', { n: g.participantCount })}
                          </Text>
                        </Stack>
                        <Stack gap={4} align="flex-end">
                          <Text size="xs" c="dimmed">
                            {formatWhen(g.lastMessageAt)}
                          </Text>
                          {g.unreadCount > 0 && (
                            <Badge size="xs" color="primary">
                              {g.unreadCount}
                            </Badge>
                          )}
                        </Stack>
                      </Group>
                    </Box>
                  ))}
                </Stack>
              )}
            </ScrollArea>
          </Card>
        </div>

        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: narrow && !active ? 'none' : 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
          <Card shadow="xs" padding="md" radius="md" withBorder style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {narrow && active && (
              <Button
                size="compact-sm"
                variant="subtle"
                leftSection={<IconArrowLeft size={14} />}
                onClick={() => setActiveId(null)}
                mb="xs"
                style={{ alignSelf: 'flex-start' }}
              >
                {t('app.back')}
              </Button>
            )}
            {!active ? (
              <Center style={{ flex: 1 }}>
                <Stack align="center" gap="xs">
                  <IconUsersGroup size={40} opacity={0.4} />
                  <Text c="dimmed">{t('webMore.groups.selectGroup')}</Text>
                </Stack>
              </Center>
            ) : (
              <>
                <Group justify="space-between" pb="sm">
                  <Group>
                    <Avatar color="primary" radius="xl">
                      {(active.subject || 'G').slice(0, 2).toUpperCase()}
                    </Avatar>
                    <Stack gap={0}>
                      <Text fw={600}>{active.subject}</Text>
                      <Text size="xs" c="dimmed">
                        {active.instanceName || UNOFFICIAL_WHATSAPP_API_LABEL} · {active.participantCount === 1 ? t('webMore.groups.oneMember') : t('webMore.groups.nMembers', { n: active.participantCount })}
                      </Text>
                    </Stack>
                  </Group>
                  <Group gap="xs">
                    <Badge color={active.actionConfig?.type && active.actionConfig.type !== 'none' ? 'primary' : 'neutral'} variant="light">
                      {actionLabel(t, active.actionConfig)}
                    </Badge>
                    {canManageActions && (
                      <Button size="xs" variant="light" leftSection={<IconRobot size={14} />} onClick={() => setActionsOpen(true)}>
                        {t('webMore.products.actions')}
                      </Button>
                    )}
                  </Group>
                </Group>
                <MediaLightbox
                  items={lightboxItems}
                  index={lightboxIndex ?? 0}
                  opened={lightboxIndex !== null}
                  onClose={() => setLightboxIndex(null)}
                  onIndexChange={setLightboxIndex}
                />
                <GroupActionsModal
                  groupId={active.id}
                  groupName={active.subject}
                  opened={actionsOpen}
                  onClose={() => setActionsOpen(false)}
                  onSaved={(updated) =>
                    setGroups((prev) => prev.map((g) => (g.id === updated?.id ? { ...g, ...updated } : g)))
                  }
                />
                <ScrollArea style={{ flex: 1 }} offsetScrollbars>
                  {loadingMsgs ? (
                    <Center py="xl">
                      <Loader size="sm" />
                    </Center>
                  ) : messages.length === 0 ? (
                    <Center py="xl">
                      <Text c="dimmed" size="sm">
                        {t('webMore.groups.noStored')}
                      </Text>
                    </Center>
                  ) : (
                    <Stack gap="sm" py="sm">
                      {messages.map((m) => (
                        <Box
                          key={m.id}
                          style={{
                            alignSelf: m.fromMe ? 'flex-end' : 'flex-start',
                            maxWidth: '78%',
                            background: m.fromMe
                              ? 'var(--mantine-color-primary-filled)'
                              : 'var(--mantine-color-default-hover)',
                            color: m.fromMe ? 'var(--color-text-on-primary)' : 'inherit',
                            padding: '8px 12px',
                            borderRadius: 12,
                          }}
                        >
                          {!m.fromMe && (
                            <Text size="xs" fw={600} mb={2} opacity={0.85}>
                              {m.senderName || m.senderPhone || t('webMore.groups.member')}
                            </Text>
                          )}
                          {m.messageType === 'audio' ? (
                            <Stack gap={6}>
                              {m.mediaUrl || m.storageKey ? (
                                <StoredMedia
                                  kind="audio"
                                  url={m.mediaUrl}
                                  storageKey={m.storageKey}
                                  style={{ width: '100%', maxWidth: 280 }}
                                />
                              ) : (
                                <Text size="sm">{t('webMore.groups.voiceNote')}</Text>
                              )}
                              {m.transcript ? (
                                <Box
                                  p={8}
                                  style={{
                                    background: m.fromMe
                                      ? 'color-mix(in srgb, var(--mantine-color-neutral-0) 12%, transparent)'
                                      : 'color-mix(in srgb, var(--mantine-color-ink-9) 5%, transparent)',
                                    borderRadius: 6,
                                    borderLeft: '3px solid var(--color-action-primary)',
                                  }}
                                >
                                  <Text size="xs" fw={600} mb={2} opacity={0.8}>
                                    {t('webMore.groups.transcript')}
                                  </Text>
                                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                                    {m.transcript}
                                  </Text>
                                </Box>
                              ) : (
                                <Text size="xs" opacity={0.7}>
                                  {m.content && m.content !== '[audio]'
                                    ? m.content
                                    : t('webMore.groups.voiceNote')}
                                </Text>
                              )}
                            </Stack>
                          ) : (m.messageType === 'image' || m.messageType === 'video') && (m.mediaUrl || m.storageKey) ? (
                            <Stack gap={6}>
                              <Box
                                style={{ position: 'relative', cursor: 'zoom-in', borderRadius: 8, overflow: 'hidden', maxWidth: 280 }}
                                onClick={() => openMedia(m.id)}
                              >
                                <StoredMedia
                                  kind={m.messageType === 'image' ? 'image' : 'video'}
                                  url={m.mediaUrl}
                                  storageKey={m.storageKey}
                                  style={{ width: '100%', maxHeight: 280, objectFit: 'cover', display: 'block', background: m.messageType === 'video' ? 'var(--color-overlay-media)' : undefined }}
                                />
                                <Box style={{ position: 'absolute', top: 6, right: 6, background: 'color-mix(in srgb, var(--color-overlay-media) 55%, transparent)', borderRadius: 6, padding: 3, lineHeight: 0 }}>
                                  <IconMaximize size={16} color="var(--color-overlay-on-media)" />
                                </Box>
                              </Box>
                              {m.content && !/^\[(image|video)\]$/.test(m.content) && (
                                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                                  {m.content}
                                </Text>
                              )}
                              <Button
                                size="compact-xs"
                                variant={m.fromMe ? 'white' : 'light'}
                                leftSection={<IconDownload size={12} />}
                                style={{ alignSelf: 'flex-start' }}
                                onClick={() => void downloadMedia(m.mediaUrl || '', m.fileName || (m.messageType === 'image' ? 'photo.jpg' : 'video.mp4'), m.storageKey, t)}
                              >
                                {t('webMore.media.download')}
                              </Button>
                            </Stack>
                          ) : m.messageType === 'document' && (m.mediaUrl || m.storageKey) ? (
                            <Group gap={8} wrap="nowrap">
                              <IconFile size={22} />
                              <Text size="sm" style={{ flex: 1 }} lineClamp={2}>
                                {m.fileName || (m.content !== '[document]' ? m.content : t('webMore.whatsapp.hDocument'))}
                              </Text>
                              <Button
                                size="compact-xs"
                                variant={m.fromMe ? 'white' : 'light'}
                                leftSection={<IconDownload size={12} />}
                                onClick={() => void downloadMedia(m.mediaUrl || '', m.fileName || 'document', m.storageKey, t)}
                              >
                                {t('webMore.media.download')}
                              </Button>
                            </Group>
                          ) : (
                            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                              {m.content || `[${m.messageType}]`}
                              {(m.messageType === 'image' || m.messageType === 'video' || m.messageType === 'document') && (
                                <Text span size="xs" opacity={0.6}>
                                  {' '}· {t('webMore.groups.loadingLower')}
                                </Text>
                              )}
                            </Text>
                          )}
                          <Text size="xs" opacity={0.7} ta="right" mt={4}>
                            {formatWhen(m.createdAt)}
                          </Text>
                        </Box>
                      ))}
                    </Stack>
                  )}
                </ScrollArea>
              </>
            )}
          </Card>
        </div>
      </div>
    </Stack>
  );
}
