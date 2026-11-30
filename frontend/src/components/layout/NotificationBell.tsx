import React from 'react';
import { ActionIcon, Indicator, Popover, Text, Stack, Group, Button, Box, ScrollArea, Badge } from '@mantine/core';
import { IconBell, IconCheck } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/utils/api';
import {
  ESCALATION_CATEGORY_COLORS,
  ESCALATION_CATEGORY_LABELS,
  EscalationCategory,
} from '@/types/escalation';
import { getSocket } from '@/utils/socket';
import { getActiveOrgId } from '@/utils/active-org';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export function NotificationBell() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t, locale } = useT();
  const [mounted, setMounted] = React.useState(false);
  // The socket is rebuilt on an org switch: re-subscribe on the new one.
  const organizationId = useAuthStore((state) => state.userProfile?.organizationId);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  // Fetch unread notifications from DB
  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<any[]>('/notifications'),
    enabled: mounted,
  });

  // Listen to socket events for real-time updates
  React.useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    // Coalesce bursts (e.g. a bulk reassign) into one refetch.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleUpdate = (payload?: { organizationId?: string | null }) => {
      // Rooms are org-scoped server-side; still ignore anything tagged for another org.
      const eventOrgId = payload && typeof payload === 'object' ? payload.organizationId : null;
      const activeOrgId = getActiveOrgId();
      if (eventOrgId && activeOrgId && eventOrgId !== activeOrgId) return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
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
  }, [queryClient, organizationId]);

  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => api.put(`/notifications/${id}/read`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => api.put('/notifications/read-all'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const count = mounted ? notifications.length : 0;

  const handleGoToActionCard = (id: string, actionCardUrl?: string) => {
    markAsReadMutation.mutate(id);
    if (actionCardUrl) {
      window.open(actionCardUrl, '_blank');
    }
  };

  const handleGoToInbox = (id: string, conversationId: string) => {
    markAsReadMutation.mutate(id);
    router.push(`/dashboard/inbox?conversationId=${conversationId}`);
  };

  const handleGoToOps = (id: string) => {
    markAsReadMutation.mutate(id);
    router.push(`/dashboard/operations/forms`);
  };

  const handleGoToEscalations = (id: string) => {
    markAsReadMutation.mutate(id);
    router.push('/dashboard/escalations');
  };

  return (
    <Popover width={320} position="bottom-end" withArrow shadow="md">
      <Popover.Target>
        <Indicator
          color="danger"
          size={16}
          label={count > 99 ? '99+' : count}
          disabled={count === 0}
          offset={4}
          processing={count > 0}
        >
          <ActionIcon
            size="lg"
            radius="xl"
            variant="default"
            style={{ border: 'none', background: 'var(--color-bg-subtle)' }}
            className={count > 0 ? 'wobble-animation' : ''}
            aria-label={t('webWork.shell.notifications')}
            data-testid="notification-bell"
          >
            <IconBell size={20} stroke={1.5} />
          </ActionIcon>
        </Indicator>
      </Popover.Target>

      <Popover.Dropdown p={0}>
        <Box p="md" style={{ borderBottom: '1px solid var(--color-border-default)' }}>
          <Group justify="space-between">
            <Text fw={600} size="sm">{t('webWork.shell.notifications')}</Text>
            {mounted && notifications.length > 0 && (
              <Group gap="xs">
                <ActionIcon 
                  variant="subtle" 
                  color="neutral" 
                  size="sm" 
                  onClick={() => markAllAsReadMutation.mutate()} 
                  loading={markAllAsReadMutation.isPending}
                  title={t('webWork.shell.markAllRead')}
                >
                  <IconCheck size={16} />
                </ActionIcon>
              </Group>
            )}
          </Group>
        </Box>

        {!mounted || notifications.length === 0 ? (
          <Box p="xl" ta="center">
            <Text c="dimmed" size="sm">{t('webWork.shell.noNotifications')}</Text>
          </Box>
        ) : (
          <ScrollArea h={300}>
            <Stack gap={0}>
              {notifications.map((notification) => (
                <Box
                  key={notification.id}
                  p="sm"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--mantine-color-danger-6) 5%, transparent)',
                    borderBottom: '1px solid var(--color-border-default)',
                  }}
                >
                  <Group justify="space-between" align="flex-start" wrap="nowrap">
                    <Stack gap="xs" style={{ flex: 1 }}>
                      <Text size="xs" c="dimmed">
                        {new Date(notification.createdAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                      <Text size="sm" fw={600} lh={1.3}>
                        {notification.metadata?.title ||
                          t(
                            notification.metadata?.reviewRequired
                              ? 'webWork.shell.leadNeedsReview'
                              : 'webWork.shell.leadNeedsAttention',
                            { name: notification.metadata?.leadName || t('webWork.shell.lead') },
                          )}
                      </Text>
                      {notification.metadata?.category && (
                        <Badge
                          size="xs"
                          color={ESCALATION_CATEGORY_COLORS[notification.metadata.category as EscalationCategory] || 'danger'}
                          variant="light"
                        >
                          {ESCALATION_CATEGORY_LABELS[notification.metadata.category as EscalationCategory] || notification.metadata.category}
                        </Badge>
                      )}
                      <Text size="xs" c="dimmed" lineClamp={2}>
                        {notification.metadata?.humanSummary || notification.metadata?.reason || notification.content}
                      </Text>
                    </Stack>
                  </Group>
                  {(notification.metadata?.reviewRequired || notification.metadata?.cta === 'reviews') ? (
                    <Group gap="xs" mt="sm" grow>
                      <Button
                        variant="light"
                        size="xs"
                        color="warning"
                        loading={
                          markAsReadMutation.isPending &&
                          markAsReadMutation.variables === notification.id
                        }
                        onClick={() => handleGoToEscalations(notification.id)}
                      >
                        {t('webWork.shell.openEscalations')} →
                      </Button>
                      {notification.metadata?.actionCardUrl && (
                        <Button
                          variant="light"
                          size="xs"
                          color="primary"
                          onClick={() =>
                            handleGoToActionCard(
                              notification.id,
                              notification.metadata.actionCardUrl,
                            )
                          }
                        >
                          {t('webWork.shell.actionCard')} →
                        </Button>
                      )}
                      {notification.metadata?.conversationId && (
                        <Button
                          variant="light"
                          size="xs"
                          color="danger"
                          onClick={() =>
                            handleGoToInbox(
                              notification.id,
                              notification.metadata.conversationId,
                            )
                          }
                        >
                          {t('webWork.shell.inbox')} →
                        </Button>
                      )}
                    </Group>
                  ) : (
                    <Group gap="xs" mt="sm" grow>
                      {(notification.metadata?.opsRecordId ||
                        notification.metadata?.recordId) && (
                        <Button
                          variant="light"
                          size="xs"
                          color="primary"
                          fullWidth={
                            !notification.metadata?.actionCardUrl &&
                            !notification.metadata?.conversationId
                          }
                          onClick={() =>
                            handleGoToOps(notification.id)
                          }
                        >
                          {t('webWork.shell.openJob')} →
                        </Button>
                      )}
                      {notification.metadata?.actionCardUrl && (
                        <Button
                          variant="light"
                          size="xs"
                          color="primary"
                          fullWidth
                          loading={
                            markAsReadMutation.isPending &&
                            markAsReadMutation.variables === notification.id
                          }
                          onClick={() =>
                            handleGoToActionCard(
                              notification.id,
                              notification.metadata.actionCardUrl,
                            )
                          }
                        >
                          {t('webWork.shell.openActionCard')} →
                        </Button>
                      )}
                      {notification.metadata?.conversationId && (
                        <Button
                          variant="light"
                          size="xs"
                          color="danger"
                          fullWidth={!notification.metadata?.actionCardUrl}
                          onClick={() =>
                            handleGoToInbox(
                              notification.id,
                              notification.metadata.conversationId,
                            )
                          }
                        >
                          {t('webWork.shell.goToInbox')} →
                        </Button>
                      )}
                    </Group>
                  )}
                </Box>
              ))}
            </Stack>
          </ScrollArea>
        )}

        <Box p="xs" style={{ borderTop: '1px solid var(--color-border-default)', textAlign: 'center' }}>
          <Button 
            variant="subtle" 
            size="xs" 
            fullWidth 
            onClick={() => router.push('/dashboard/notifications')}
          >
            {t('webWork.shell.viewAllNotifications')}
          </Button>
        </Box>
      </Popover.Dropdown>
    </Popover>
  );
}
