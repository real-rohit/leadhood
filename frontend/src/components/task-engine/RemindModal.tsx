'use client';

import React, { useState } from 'react';
import { Alert, Badge, Button, Center, Group, Loader, Modal, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import { TaskEngineAdmin, type WhatsAppOutcome } from '@/services/task-engine.service';
import { useTe, type TeKey } from '@/i18n/task-engine';

const OUTCOME_COLOUR: Record<WhatsAppOutcome, string> = {
  ready: 'primary',
  queued: 'primary',
  no_phone: 'neutral',
  no_notifier: 'warning',
  daily_cap: 'warning',
  test_mode: 'neutral',
  failed: 'danger',
};

/**
 * "Remind on WhatsApp": first a preview (who gets which late work, and whether
 * WhatsApp reaches them), then one bell + WhatsApp each on Send. userIds limits
 * it to some people (the drawer passes one doer).
 */
export function RemindModal({
  opened,
  userIds,
  onClose,
  onSent,
}: {
  opened: boolean;
  userIds?: string[];
  onClose: () => void;
  onSent?: () => void;
}) {
  const { t } = useTe();
  const [sending, setSending] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-remind-preview', userIds ?? 'all'],
    queryFn: () => TaskEngineAdmin.remindOverdue({ userIds }),
    enabled: opened,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const send = async () => {
    setSending(true);
    try {
      const res = await TaskEngineAdmin.remindOverdue({ userIds, send: true });
      notifications.show({ color: 'success', message: t('remind.sentToast', { n: res.people.length }) });
      onSent?.();
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('remind.title')} centered size="lg">
      {isLoading ? (
        <Center h={120}>
          <Loader />
        </Center>
      ) : error || !data ? (
        <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
      ) : !data.people.length ? (
        <Text c="dimmed" ta="center" py="md">
          {t('remind.nobody')}
        </Text>
      ) : (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('remind.intro')}
          </Text>
          {data.people.map((p) => (
            <Paper key={p.userId} withBorder radius="md" p="sm">
              <Group justify="space-between" wrap="nowrap" mb={4}>
                <Text fw={700}>
                  {p.name ?? '—'}{' '}
                  <Text span size="sm" c="danger.7" fw={600}>
                    · {t('remind.nLate', { n: p.overdue })}
                  </Text>
                </Text>
                <Badge color={OUTCOME_COLOUR[p.whatsapp]} variant="light" style={{ flexShrink: 0 }}>
                  {t(`remind.wa.${p.whatsapp}` as TeKey)}
                </Badge>
              </Group>
              <Stack gap={0}>
                {p.tasks.map((task) => (
                  <Text key={task.taskId} size="sm" c="dimmed" lineClamp={1}>
                    {task.title} — {task.late}
                  </Text>
                ))}
                {p.overdue > p.tasks.length && (
                  <Text size="xs" c="dimmed">
                    {t('board.more', { n: p.overdue - p.tasks.length })}
                  </Text>
                )}
              </Stack>
            </Paper>
          ))}
          {data.sharedLeftOut > 0 && (
            <Alert color="neutral" variant="light" p="xs">
              <Text size="sm">{t('remind.shared', { n: data.sharedLeftOut })}</Text>
            </Alert>
          )}
          <Button
            color="primary"
            leftSection={<IconBrandWhatsapp size={18} />}
            loading={sending}
            onClick={() => void send()}
          >
            {t('remind.send', { n: data.people.length })}
          </Button>
        </Stack>
      )}
    </Modal>
  );
}
