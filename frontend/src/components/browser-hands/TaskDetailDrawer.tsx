'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Badge, Card, Divider, Drawer, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { BROWSER_HANDS_KEYS, BrowserHandsService } from '@/services/browser-hands.service';
import { ScreenshotThumb, StatusBadge, memberName, textRefLabel, toolLabel, tryT, useWhen, type Member } from './shared';

/**
 * One browser task: its goal and result, every device command (the steps, with origin, outcome and
 * the blurred screenshot) and the holds with their decisions. Read-only: holds are decided in the
 * side panel or on Approvals, never here.
 */
export function TaskDetailDrawer({
  taskId,
  onClose,
  members,
}: {
  taskId: string | null;
  onClose: () => void;
  members?: Member[];
}) {
  const { t } = useT();
  const when = useWhen();
  const q = useQuery({
    queryKey: BROWSER_HANDS_KEYS.task(taskId ?? ''),
    queryFn: () => BrowserHandsService.task(taskId!),
    enabled: !!taskId,
    refetchInterval: (query) => {
      const s = String(query.state.data?.task.status ?? '');
      return s === 'running' || s === 'awaiting_start' ? 4_000 : false;
    },
  });
  const d = q.data;
  // Commands are the device's view of each step; probes are the checks before an acting step.
  const commands = (d?.commands ?? []).filter((c) => c.kind !== 'control');
  const holdById = new Map((d?.holds ?? []).map((h) => [h.id, h]));

  return (
    <Drawer opened={!!taskId} onClose={onClose} position="right" size="xl" title={t('webBrowserHands.task.title')}>
      {q.isLoading ? (
        <Loader size="sm" />
      ) : q.isError ? (
        <Text c="danger">{(q.error as Error).message}</Text>
      ) : !d ? null : (
        <Stack gap="md">
          <Card withBorder radius="md" p="md">
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Text fw={600}>{d.task.goal}</Text>
                <StatusBadge status={String(d.task.status)} />
              </Group>
              <Text size="xs" c="dimmed">
                {t('webBrowserHands.task.meta', {
                  when: when(d.task.createdAt),
                  who: memberName(members, d.task.userId, t),
                  by: tryT(t, `webBrowserHands.by.${d.task.requestedByKind}`, undefined, d.task.requestedByKind),
                })}
              </Text>
              {d.task.startUrl && (
                <Anchor href={d.task.startUrl} target="_blank" rel="noopener noreferrer" size="xs">
                  {d.task.startUrl}
                </Anchor>
              )}
              {d.task.status === 'awaiting_start' && (
                <Text size="sm" c="warning">
                  {t('webBrowserHands.task.waitingStart', { when: when(d.task.expiresAt) })}
                </Text>
              )}
              {d.task.resultText && (
                <>
                  <Divider my={4} />
                  <Text size="sm" fw={500}>
                    {t('webBrowserHands.task.result')}
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                    {d.task.resultText}
                  </Text>
                </>
              )}
            </Stack>
          </Card>

          <div>
            <Title order={5} mb="xs">
              {t('webBrowserHands.task.steps')}
            </Title>
            {!commands.length ? (
              <Text size="sm" c="dimmed">
                {t('webBrowserHands.task.noSteps')}
              </Text>
            ) : (
              <Stack gap="xs">
                {commands.map((c) => {
                  const hold = c.holdId ? holdById.get(c.holdId) : undefined;
                  return (
                    <Card key={c.idemKey} withBorder radius="sm" p="sm">
                      <Group justify="space-between" wrap="nowrap" align="flex-start">
                        <Stack gap={2} style={{ minWidth: 0 }}>
                          <Group gap={6}>
                            <Text size="sm" fw={500}>
                              {c.kind === 'probe' ? t('webBrowserHands.task.check', { tool: toolLabel(t, c.tool) }) : toolLabel(t, c.tool)}
                            </Text>
                            {c.stepNo != null && (
                              <Text size="xs" c="dimmed">
                                {t('webBrowserHands.task.stepNo', { n: c.stepNo })}
                              </Text>
                            )}
                            {hold && (
                              <Badge size="xs" variant="outline" color="warning">
                                {t('webBrowserHands.task.approvedHold')}
                              </Badge>
                            )}
                          </Group>
                          {c.origin && (
                            <Text size="xs" c="dimmed" truncate>
                              {c.origin}
                            </Text>
                          )}
                          {c.error && (
                            <Text size="xs" c="danger">
                              {tryT(t, `webBrowserHands.err.${c.error}`, undefined, c.error)}
                            </Text>
                          )}
                          <Text size="xs" c="dimmed">
                            {when(c.createdAt)}
                          </Text>
                        </Stack>
                        <Group gap="sm" wrap="nowrap" align="flex-start">
                          {c.screenshotId && <ScreenshotThumb screenshotId={c.screenshotId} />}
                          <StatusBadge status={c.status} />
                        </Group>
                      </Group>
                    </Card>
                  );
                })}
              </Stack>
            )}
          </div>

          <div>
            <Title order={5} mb="xs">
              {t('webBrowserHands.task.holds')}
            </Title>
            {!d.holds.length ? (
              <Text size="sm" c="dimmed">
                {t('webBrowserHands.task.noHolds')}
              </Text>
            ) : (
              <Stack gap="xs">
                {d.holds.map((h) => (
                  <Card key={h.id} withBorder radius="sm" p="sm">
                    <Group justify="space-between" wrap="nowrap" align="flex-start">
                      <Stack gap={2}>
                        <Text size="sm" fw={500}>
                          {textRefLabel(t, h.preview, toolLabel(t, h.tool))}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {t('webBrowserHands.task.holdMeta', { tool: toolLabel(t, h.tool), tier: String(h.tier), when: when(h.createdAt) })}
                        </Text>
                        {h.decidedAt && (
                          <Text size="xs" c="dimmed">
                            {t('webBrowserHands.task.decided', {
                              who: memberName(members, h.decidedBy, t),
                              when: when(h.decidedAt),
                            })}
                          </Text>
                        )}
                      </Stack>
                      <StatusBadge status={h.status} />
                    </Group>
                  </Card>
                ))}
              </Stack>
            )}
            <Text size="xs" c="dimmed" mt="xs">
              {t('webBrowserHands.task.holdsHelp')}
            </Text>
          </div>
        </Stack>
      )}
    </Drawer>
  );
}
