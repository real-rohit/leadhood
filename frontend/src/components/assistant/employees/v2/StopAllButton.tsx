'use client';

import { useState } from 'react';
import { ActionIcon, Button, Group, Modal, Stack, Text, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconHandStop, IconPlayerPlay } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMotionMs } from '@/components/assistant/motion';
import { AiEmployeesV2Service } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { useV2Status } from './v2Util';

/**
 * Kill switch (plan §2): Stop all in the Settings and Agent headers. Stops runs before their next
 * tool call and cancels queued work, wake-ups and holds. Owner / admin; Resume all is owner only.
 */
export function StopAllButton({ size = 'sm', fullWidth = false, iconOnly = false }: { size?: 'xs' | 'sm' | 'compact-sm'; fullWidth?: boolean; /** Icon with a tooltip (the AI Agent panel's collapsed rail). */ iconOnly?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const ms = useMotionMs('standard');
  const { status, on } = useV2Status();
  const [open, setOpen] = useState(false);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['ai-employees-v2'] });
    void qc.invalidateQueries({ queryKey: ['ai-employees'] });
    setOpen(false);
  };
  const fail = (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
  const stop = useMutation({
    mutationFn: () => AiEmployeesV2Service.stopAll(),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webEmployeesV2.stopAll.done', { runs: r.runs, holds: r.holds, wakeups: r.wakeups }) });
      done();
    },
    onError: fail,
  });
  const resume = useMutation({
    mutationFn: () => AiEmployeesV2Service.resumeAll(),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webEmployeesV2.resumeAll.done', { n: r.resumed }) });
      done();
    },
    onError: fail,
  });

  if (!on || !status?.canManage) return null;
  return (
    <>
      {iconOnly ? (
        <Tooltip label={t('webEmployeesV2.stopAll')} position="left" withArrow>
          <ActionIcon size="lg" color="danger" variant="light" mx="auto" onClick={() => setOpen(true)} aria-label={t('webEmployeesV2.stopAll')}>
            <IconHandStop size={18} />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Button size={size} fullWidth={fullWidth} color="danger" variant="light" leftSection={<IconHandStop size={16} />} onClick={() => setOpen(true)}>
          {t('webEmployeesV2.stopAll')}
        </Button>
      )}
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webEmployeesV2.stopAll.title')} transitionProps={{ duration: ms }}>
        <Stack gap="md">
          <Text size="sm">{t('webEmployeesV2.stopAll.body')}</Text>
          <Group justify="space-between">
            {status.isOwner ? (
              <Button variant="default" leftSection={<IconPlayerPlay size={16} />} loading={resume.isPending} onClick={() => resume.mutate()}>
                {t('webEmployeesV2.resumeAll')}
              </Button>
            ) : (
              <span />
            )}
            <Group gap="sm">
              <Button variant="default" onClick={() => setOpen(false)}>
                {t('webEmployees.cancel')}
              </Button>
              <Button color="danger" loading={stop.isPending} onClick={() => stop.mutate()}>
                {t('webEmployeesV2.stopAll.confirm')}
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
