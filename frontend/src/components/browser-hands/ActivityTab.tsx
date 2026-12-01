'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Group, Loader, Modal, Select, Stack, Table, Text, TextInput, Textarea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlayerStop, IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BROWSER_HANDS_KEYS, BrowserHandsService, type BrowserTask } from '@/services/browser-hands.service';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { MemberFilter, StatusBadge, memberName, tryT, useWhen, type Member } from './shared';

const STATUSES = ['awaiting_start', 'running', 'done', 'failed', 'stopped', 'declined', 'expired'] as const;
const DAYS = [1, 7, 30] as const;
const STOPPABLE = new Set(['awaiting_start', 'running']);

/**
 * What the browser helper did: one row per panel task (a v2 run), newest first, up to 30 days.
 * A task can also be asked for from here; it waits for the person's Start in the side panel (1 h).
 */
export function ActivityTab({
  isAdmin,
  members,
  myUserId,
  usable,
}: {
  isAdmin: boolean;
  members?: Member[];
  myUserId: string | null;
  usable: boolean;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const when = useWhen();
  const [status, setStatus] = useState<string | null>(null);
  const [days, setDays] = useState<number>(7);
  const [userId, setUserId] = useState<string | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const q = useQuery({
    queryKey: BROWSER_HANDS_KEYS.tasks(status, days, userId),
    queryFn: () => BrowserHandsService.tasks({ status, days, userId }),
    refetchInterval: (query) =>
      (query.state.data?.tasks ?? []).some((x) => STOPPABLE.has(String(x.status))) ? 5_000 : 30_000,
  });

  const stop = useMutation({
    mutationFn: (task: BrowserTask) => BrowserHandsService.stopTask(task.taskId),
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webBrowserHands.activity.stopped') });
      qc.invalidateQueries({ queryKey: ['browser-hands', 'tasks'] });
      qc.invalidateQueries({ queryKey: ['browser-hands', 'task'] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const tasks = q.data?.tasks ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div>
            <Title order={4}>{t('webBrowserHands.activity.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webBrowserHands.activity.intro')}
            </Text>
          </div>
          <Button leftSection={<IconPlus size={16} />} onClick={() => setAsking(true)} disabled={!usable}>
            {t('webBrowserHands.ask.button')}
          </Button>
        </Group>

        <Group gap="sm" align="flex-end" wrap="wrap">
          <Select
            label={t('webBrowserHands.activity.status')}
            placeholder={t('webBrowserHands.activity.anyStatus')}
            data={STATUSES.map((s) => ({ value: s, label: t(`webBrowserHands.status.${s}`) }))}
            value={status}
            onChange={setStatus}
            clearable
            w={200}
          />
          <Select
            label={t('webBrowserHands.activity.period')}
            data={DAYS.map((d) => ({ value: String(d), label: t(`webBrowserHands.activity.days.${d}`) }))}
            value={String(days)}
            onChange={(v) => setDays(Number(v) || 7)}
            allowDeselect={false}
            w={160}
          />
          {isAdmin && <MemberFilter members={members} value={userId} onChange={setUserId} />}
        </Group>

        {q.isLoading ? (
          <Loader size="sm" />
        ) : q.isError ? (
          <Text c="danger">{(q.error as Error).message}</Text>
        ) : !tasks.length ? (
          <Text size="sm" c="dimmed">
            {t('webBrowserHands.activity.none')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webBrowserHands.activity.when')}</Table.Th>
                  {isAdmin && <Table.Th>{t('webBrowserHands.member')}</Table.Th>}
                  <Table.Th>{t('webBrowserHands.activity.goal')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.activity.askedBy')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.activity.status')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {tasks.map((task) => (
                  <Table.Tr key={task.taskId}>
                    <Table.Td>
                      <Text size="sm">{when(task.createdAt)}</Text>
                    </Table.Td>
                    {isAdmin && (
                      <Table.Td>
                        <Text size="sm">{task.userId === myUserId ? t('webBrowserHands.you') : memberName(members, task.userId, t)}</Text>
                      </Table.Td>
                    )}
                    <Table.Td maw={380}>
                      <Text size="sm" lineClamp={2}>
                        {task.goal}
                      </Text>
                      {task.resultText && (
                        <Text size="xs" c="dimmed" lineClamp={1}>
                          {task.resultText}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {tryT(t, `webBrowserHands.by.${task.requestedByKind}`, undefined, task.requestedByKind)}
                        {task.requestedByUserId && task.requestedByUserId !== task.userId
                          ? ` · ${memberName(members, task.requestedByUserId, t)}`
                          : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <StatusBadge status={String(task.status)} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap" justify="flex-end">
                        <Button size="xs" variant="subtle" onClick={() => setOpenTask(task.taskId)}>
                          {t('webBrowserHands.activity.details')}
                        </Button>
                        {STOPPABLE.has(String(task.status)) && (
                          <Button
                            size="xs"
                            variant="light"
                            color="danger"
                            leftSection={<IconPlayerStop size={14} />}
                            loading={stop.isPending && stop.variables?.taskId === task.taskId}
                            onClick={() => stop.mutate(task)}
                          >
                            {t('webBrowserHands.activity.stop')}
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>

      <TaskDetailDrawer taskId={openTask} onClose={() => setOpenTask(null)} members={members} />
      <RequestTaskModal opened={asking} onClose={() => setAsking(false)} isAdmin={isAdmin} members={members} />
    </Card>
  );
}

/** Ask a browser (own, or a member's for owner / admin) to do something; the person presses Start. */
function RequestTaskModal({
  opened,
  onClose,
  isAdmin,
  members,
}: {
  opened: boolean;
  onClose: () => void;
  isAdmin: boolean;
  members?: Member[];
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [goal, setGoal] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [userId, setUserId] = useState<string | null>(null);

  const ask = useMutation({
    mutationFn: () =>
      BrowserHandsService.requestTask({
        goal: goal.trim(),
        startUrl: startUrl.trim() || undefined,
        userId: userId ?? undefined,
      }),
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webBrowserHands.ask.sent') });
      qc.invalidateQueries({ queryKey: ['browser-hands', 'tasks'] });
      setGoal('');
      setStartUrl('');
      setUserId(null);
      onClose();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  return (
    <Modal opened={opened} onClose={onClose} title={t('webBrowserHands.ask.title')} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webBrowserHands.ask.help')}
        </Text>
        <Textarea
          label={t('webBrowserHands.ask.goal')}
          placeholder={t('webBrowserHands.ask.goalPlaceholder')}
          value={goal}
          onChange={(e) => setGoal(e.currentTarget.value)}
          autosize
          minRows={3}
          maxLength={1000}
          required
        />
        <TextInput
          label={t('webBrowserHands.ask.startUrl')}
          placeholder="https://"
          value={startUrl}
          onChange={(e) => setStartUrl(e.currentTarget.value)}
        />
        {isAdmin && (
          <MemberFilter
            members={members}
            value={userId}
            onChange={setUserId}
            label={t('webBrowserHands.ask.whose')}
            placeholder={t('webBrowserHands.ask.myBrowser')}
          />
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('webBrowserHands.cancel')}
          </Button>
          <Button onClick={() => ask.mutate()} loading={ask.isPending} disabled={!goal.trim()}>
            {t('webBrowserHands.ask.send')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
