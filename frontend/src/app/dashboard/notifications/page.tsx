'use client';

import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  Badge,
  Card,
  Box,
  Loader,
  Tabs,
  ActionIcon,
  Center,
  Divider,
} from '@mantine/core';
import {
  IconBell,
  IconCheck,
  IconInbox,
  IconExternalLink,
  IconAlertTriangle,
} from '@tabler/icons-react';
import { notifications as mantineNotifications } from '@mantine/notifications';
import { api } from '@/utils/api';
import { getSocket } from '@/utils/socket';
import {
  ESCALATION_CATEGORY_COLORS,
  ESCALATION_CATEGORY_LABELS,
  type EscalationCategory,
} from '@/types/escalation';
import { useT } from '@/i18n/app';
import { useTe } from '@/i18n/task-engine';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

export default function NotificationsHistoryPage() {
  const { t: te } = useTe();
  const queryClient = useQueryClient();
  const { t, locale } = useT();
  const [activeTab, setActiveTab] = useState<string>('all');
  useMcpHintsTab(activeTab);

  // Fetch all notifications from database
  const { data: notificationsList = [], isLoading, refetch } = useQuery({
    queryKey: ['notifications-all'],
    queryFn: () => api.get<any[]>('/notifications', { all: 'true' }),
  });

  // Listen to socket events for real-time updates on this history page
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    // Coalesce bursts (e.g. a bulk reassign) into one refetch.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleUpdate = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        refetch();
        queryClient.invalidateQueries({ queryKey: ['notifications'] });
      }, 1000);
    };

    socket.on('notification_created', handleUpdate);
    socket.on('ai_escalation', handleUpdate);
    socket.on('lead_review_required', handleUpdate);
    socket.on('notification_updated', handleUpdate);
    socket.on('notifications_all_read', handleUpdate);

    return () => {
      if (timer) clearTimeout(timer);
      socket.off('notification_created', handleUpdate);
      socket.off('ai_escalation', handleUpdate);
      socket.off('lead_review_required', handleUpdate);
      socket.off('notification_updated', handleUpdate);
      socket.off('notifications_all_read', handleUpdate);
    };
  }, [refetch, queryClient]);

  // Mutations
  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => api.put(`/notifications/${id}/read`),
    onSuccess: () => {
      refetch();
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: any) => {
      mantineNotifications.show({
        title: t('app.failed'),
        message: err.message || t('webWork.shell.markReadFailed'),
        color: 'danger',
      });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => api.put('/notifications/read-all'),
    onSuccess: () => {
      refetch();
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      mantineNotifications.show({
        title: t('app.done'),
        message: t('webWork.shell.allMarkedRead'),
        color: 'success',
      });
    },
    onError: (err: any) => {
      mantineNotifications.show({
        title: t('app.failed'),
        message: err.message || t('webWork.shell.markAllReadFailed'),
        color: 'danger',
      });
    },
  });

  const filteredNotifications = notificationsList.filter((notif) => {
    if (activeTab === 'unread') return !notif.readAt;
    if (activeTab === 'read') return !!notif.readAt;
    return true;
  });

  const handleAction = (notif: any, targetUrl?: string) => {
    if (!notif.readAt) {
      markAsReadMutation.mutate(notif.id);
    }
    if (targetUrl) {
      window.open(targetUrl, '_blank');
    }
  };

  const formatTimestamp = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleString(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  return (
    <Box p="md" style={{ maxWidth: 800, margin: '0 auto' }}>
      <Stack gap="lg">
        <Group justify="space-between" align="center">
          <Group gap="sm">
            <IconBell size={28} stroke={1.5} color="var(--color-action-primary)" />
            <div>
              <Title order={2}>{t('webWork.shell.notificationsHistory')}</Title>
              <Text size="xs" c="dimmed">
                {t('webWork.shell.notificationsHistoryHint')}
              </Text>
            </div>
          </Group>

          {notificationsList.some((n) => !n.readAt) && (
            <Button
              variant="light"
              color="primary"
              size="xs"
              leftSection={<IconCheck size={14} />}
              onClick={() => markAllAsReadMutation.mutate()}
              loading={markAllAsReadMutation.isPending}
            >
              {t('webWork.shell.markAllRead')}
            </Button>
          )}
        </Group>

        <Divider />

        <Tabs value={activeTab} onChange={(val) => setActiveTab(val || 'all')}>
          <Tabs.List>
            <Tabs.Tab value="all" rightSection={
              <Badge size="xs" color="neutral" variant="light">
                {notificationsList.length}
              </Badge>
            }>
              {t('app.all')}
            </Tabs.Tab>
            <Tabs.Tab value="unread" rightSection={
              <Badge size="xs" color="danger" variant="light">
                {notificationsList.filter((n) => !n.readAt).length}
              </Badge>
            }>
              {t('webWork.shell.unread')}
            </Tabs.Tab>
            <Tabs.Tab value="read" rightSection={
              <Badge size="xs" color="success" variant="light">
                {notificationsList.filter((n) => !!n.readAt).length}
              </Badge>
            }>
              {t('webWork.shell.read')}
            </Tabs.Tab>
          </Tabs.List>
        </Tabs>

        {isLoading ? (
          <Center p="xl">
            <Loader size="lg" />
          </Center>
        ) : filteredNotifications.length === 0 ? (
          <Card withBorder p="xl" radius="md" style={{ textAlign: 'center' }}>
            <Text c="dimmed" size="sm">
              {t('webWork.shell.noNotificationsInView')}
            </Text>
          </Card>
        ) : (
          <Stack gap="md">
            {filteredNotifications.map((notif) => {
              const isUnread = !notif.readAt;
              const meta = notif.metadata || {};
              const title = meta.title || notif.title;
              const content = meta.humanSummary || meta.reason || notif.content;

              return (
                <Card
                  key={notif.id}
                  withBorder
                  radius="md"
                  p="md"
                  style={{
                    borderLeftWidth: isUnread ? 5 : 1,
                    borderLeftColor: isUnread ? 'var(--color-action-primary)' : undefined,
                    backgroundColor: isUnread
                      ? 'color-mix(in srgb, var(--mantine-color-primary-6) 2%, transparent)'
                      : undefined,
                    transition: 'all 0.2s ease',
                  }}
                >
                  <Group justify="space-between" align="flex-start" wrap="nowrap">
                    <Stack gap="xs" style={{ flex: 1 }}>
                      <Group gap="xs">
                        <Text size="xs" c="dimmed">
                          {formatTimestamp(notif.createdAt)}
                        </Text>
                        {isUnread && (
                          <Badge size="xs" color="danger" variant="filled">
                            {t('webWork.shell.new')}
                          </Badge>
                        )}
                        {meta.category && (
                          <Badge
                            size="xs"
                            color={
                              ESCALATION_CATEGORY_COLORS[
                                meta.category as EscalationCategory
                              ] || 'danger'
                            }
                            variant="light"
                          >
                            {ESCALATION_CATEGORY_LABELS[
                              meta.category as EscalationCategory
                            ] || meta.category}
                          </Badge>
                        )}
                      </Group>

                      <Text size="sm" fw={isUnread ? 700 : 500} lh={1.4}>
                        {title}
                      </Text>

                      <Text size="xs" c={isUnread ? 'default' : 'dimmed'} lh={1.5}>
                        {content}
                      </Text>

                      {/* CTA Buttons */}
                      <Group gap="xs" mt="xs">
                        {meta.actionCardUrl && (
                          <Button
                            variant="light"
                            size="xs"
                            color="primary"
                            leftSection={<IconExternalLink size={14} />}
                            onClick={() => handleAction(notif, meta.actionCardUrl)}
                          >
                            {t('webWork.shell.openActionCard')}
                          </Button>
                        )}
                        {meta.conversationId && (
                          <Button
                            variant="light"
                            size="xs"
                            color="danger"
                            leftSection={<IconInbox size={14} />}
                            component="a"
                            href={`/dashboard/inbox?conversationId=${meta.conversationId}`}
                            onClick={() => {
                              if (isUnread) markAsReadMutation.mutate(notif.id);
                            }}
                          >
                            {t('webWork.shell.goToInbox')}
                          </Button>
                        )}
                        {(meta.opsRecordId || meta.recordId) && (
                          <Button
                            variant="light"
                            size="xs"
                            color="primary"
                            component="a"
                            href={`/dashboard/operations/forms`}
                            onClick={() => {
                              if (isUnread) markAsReadMutation.mutate(notif.id);
                            }}
                          >
                            {t('webWork.shell.openOpsJob')}
                          </Button>
                        )}
                        {meta.kind === 'pitch_viewed' && meta.pitchId && (
                          <Button
                            variant="light"
                            size="xs"
                            color="primary"
                            component="a"
                            href={`/dashboard/pitches/${meta.pitchId}?tab=stats`}
                            onClick={() => {
                              if (isUnread) markAsReadMutation.mutate(notif.id);
                            }}
                          >
                            {t('webPitch.notif.open')}
                          </Button>
                        )}
                        {meta.event === 'task_engine.question' && (
                          <Button
                            variant="light"
                            size="xs"
                            color="primary"
                            component="a"
                            href="/dashboard/tasks?questions=1"
                            onClick={() => {
                              if (isUnread) markAsReadMutation.mutate(notif.id);
                            }}
                          >
                            {te('q.inbox.title')}
                          </Button>
                        )}
                        {(meta.reviewRequired || meta.cta === 'reviews') && (
                          <Button
                            variant="light"
                            size="xs"
                            color="warning"
                            leftSection={<IconAlertTriangle size={14} />}
                            component="a"
                            href="/dashboard/escalations"
                            onClick={() => {
                              if (isUnread) markAsReadMutation.mutate(notif.id);
                            }}
                          >
                            {t('webWork.shell.openEscalations')}
                          </Button>
                        )}
                      </Group>
                    </Stack>

                    {isUnread && (
                      <ActionIcon
                        variant="subtle"
                        color="neutral"
                        size="md"
                        onClick={() => markAsReadMutation.mutate(notif.id)}
                        loading={
                          markAsReadMutation.isPending &&
                          markAsReadMutation.variables === notif.id
                        }
                        title={t('webWork.shell.markRead')}
                      >
                        <IconCheck size={18} />
                      </ActionIcon>
                    )}
                  </Group>
                </Card>
              );
            })}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
