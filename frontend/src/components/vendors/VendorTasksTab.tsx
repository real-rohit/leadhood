'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Group, Menu, Modal, Paper, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconChevronDown, IconSend } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VENDOR_OUTREACH_OUTCOMES, VendorOutreachApi, type VendorDetail, type VendorOutreachOutcome, type VendorTaskRow } from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { errText, formatDate, outcomeLabel } from './vendor-format';

const OPEN = new Set(['todo', 'in_progress', 'blocked', 'on_hold']);

/** Open tasks and the last done ones on the vendor's lead; outreach tasks get outcome + "send request". */
export function VendorTasksTab({ vendor }: { vendor: VendorDetail }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [sending, setSending] = useState<VendorTaskRow | null>(null);
  const [text, setText] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['vendor', vendor.id] });
    qc.invalidateQueries({ queryKey: ['vendors'] });
    qc.invalidateQueries({ queryKey: ['vendor-outreach'] });
  };
  const onErr = (err: unknown) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) });

  const outcome = useMutation({
    mutationFn: ({ taskId, value }: { taskId: string; value: VendorOutreachOutcome }) => VendorOutreachApi.outcome(taskId, value),
    onSuccess: (r) => {
      notifications.show({ color: 'success', title: t('app.saved'), message: outcomeLabel(r.outcome, t) });
      refresh();
    },
    onError: onErr,
  });
  const send = useMutation({
    mutationFn: () => {
      if (!sending) throw new Error('no task');
      return VendorOutreachApi.sendRequest(sending.id, text.trim() || undefined);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', title: t('webMore.vendors.requestSent'), message: '' });
      setSending(null);
      setText('');
      refresh();
    },
    onError: onErr,
  });

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.tasksHelp')}
        </Text>
        <Button component={Link} href={`/dashboard/leads/${vendor.leadId}`} size="xs" variant="light">
          {t('webMore.vendors.openLeadForTask')}
        </Button>
      </Group>
      {vendor.tasks.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webMore.vendors.noTasks')}
        </Text>
      ) : (
        vendor.tasks.map((task) => {
          const isOpen = OPEN.has(task.status);
          const isOutreach = task.taskType === 'vendor_outreach';
          return (
            <Paper key={task.id} withBorder p="sm" radius="md">
              <Group justify="space-between" wrap="wrap" align="flex-start">
                <Stack gap={2} style={{ flex: 1, minWidth: 200 }}>
                  <Text size="sm" fw={500}>
                    {task.title}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {[task.assigneeName, task.dueAt ? t('webMore.vendors.dueOn', { date: formatDate(task.dueAt) }) : null].filter(Boolean).join(' · ')}
                  </Text>
                </Stack>
                <Group gap={6}>
                  {isOutreach && (
                    <Badge size="xs" variant="light" color="primary">
                      {t('webMore.vendors.outreachTask')}
                    </Badge>
                  )}
                  <Badge size="xs" variant="outline" color={isOpen ? 'caution' : 'success'}>
                    {isOpen ? t('webMore.vendors.taskOpen') : t('webMore.vendors.taskDone')}
                  </Badge>
                  {task.outcome && (
                    <Badge size="xs" variant="light" color="neutral">
                      {outcomeLabel(task.outcome, t)}
                    </Badge>
                  )}
                  {isOutreach && isOpen && (
                    <>
                      <Button size="compact-xs" variant="light" leftSection={<IconSend size={12} />} onClick={() => setSending(task)}>
                        {t('webMore.vendors.sendRequest')}
                      </Button>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <Button size="compact-xs" variant="default" rightSection={<IconChevronDown size={12} />} loading={outcome.isPending && outcome.variables?.taskId === task.id}>
                            {t('webMore.vendors.setOutcome')}
                          </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {VENDOR_OUTREACH_OUTCOMES.map((o) => (
                            <Menu.Item key={o} onClick={() => outcome.mutate({ taskId: task.id, value: o })}>
                              {outcomeLabel(o, t)}
                            </Menu.Item>
                          ))}
                        </Menu.Dropdown>
                      </Menu>
                    </>
                  )}
                </Group>
              </Group>
            </Paper>
          );
        })
      )}
      <Modal opened={!!sending} onClose={() => setSending(null)} title={t('webMore.vendors.sendRequest')}>
        <Stack gap="sm">
          <Textarea
            label={t('webMore.vendors.messageText')}
            description={t('webMore.vendors.messageTextHelp')}
            autosize
            minRows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setSending(null)}>
              {t('app.cancel')}
            </Button>
            <Button leftSection={<IconSend size={14} />} loading={send.isPending} onClick={() => send.mutate()}>
              {t('webMore.vendors.send')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
