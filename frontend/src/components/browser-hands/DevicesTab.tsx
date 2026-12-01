'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Group, Loader, Stack, Switch, Table, Text, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { BROWSER_HANDS_KEYS, BrowserHandsService, type BrowserDevice } from '@/services/browser-hands.service';
import { MemberFilter, StatusBadge, memberName, tryT, useAgo, useWhen, type Member } from './shared';

/**
 * Connected browsers (paired Leadhood Capture installs). Members see their own; owner / admin see
 * everyone's. Disconnect = the web kill switch: the device is revoked, its commands are cancelled and
 * the extension deletes its key.
 */
export function DevicesTab({ isAdmin, members, myUserId }: { isAdmin: boolean; members?: Member[]; myUserId: string | null }) {
  const { t } = useT();
  const qc = useQueryClient();
  const when = useWhen();
  const ago = useAgo();
  const [userId, setUserId] = useState<string | null>(null);
  const [includeRevoked, setIncludeRevoked] = useState(false);

  const q = useQuery({
    queryKey: BROWSER_HANDS_KEYS.devices(userId, includeRevoked),
    queryFn: () => BrowserHandsService.devices({ userId, includeRevoked }),
    refetchInterval: 30_000,
  });

  const disconnect = useMutation({
    mutationFn: (d: BrowserDevice) => BrowserHandsService.disconnectDevice(d.id),
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webBrowserHands.devices.disconnected') });
      qc.invalidateQueries({ queryKey: ['browser-hands', 'devices'] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const devices = q.data?.devices ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div>
            <Title order={4}>{t('webBrowserHands.devices.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webBrowserHands.devices.intro')}
            </Text>
          </div>
          <Group gap="sm" align="flex-end">
            {isAdmin && <MemberFilter members={members} value={userId} onChange={setUserId} />}
            <Switch
              label={t('webBrowserHands.devices.showDisconnected')}
              checked={includeRevoked}
              onChange={(e) => setIncludeRevoked(e.currentTarget.checked)}
            />
          </Group>
        </Group>

        {q.isLoading ? (
          <Loader size="sm" />
        ) : q.isError ? (
          <Text c="danger">{(q.error as Error).message}</Text>
        ) : !devices.length ? (
          <Text size="sm" c="dimmed">
            {t('webBrowserHands.devices.none')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  {isAdmin && <Table.Th>{t('webBrowserHands.member')}</Table.Th>}
                  <Table.Th>{t('webBrowserHands.devices.name')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.devices.version')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.devices.state')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.devices.debugger')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.devices.lastSeen')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.devices.connectedAt')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {devices.map((d) => {
                  const mine = d.userId === myUserId;
                  return (
                    <Table.Tr key={d.id}>
                      {isAdmin && <Table.Td>{mine ? t('webBrowserHands.you') : memberName(members, d.userId, t)}</Table.Td>}
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {d.name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{d.extVersion}</Text>
                      </Table.Td>
                      <Table.Td>
                        {d.revokedAt ? (
                          <Tooltip label={tryT(t, `webBrowserHands.revoke.${d.revokeReason}`, undefined, d.revokeReason ?? '')}>
                            <Badge color="neutral" variant="outline">
                              {t('webBrowserHands.devices.disconnectedAt', { when: when(d.revokedAt) })}
                            </Badge>
                          </Tooltip>
                        ) : (
                          <Tooltip label={t(`webBrowserHands.devices.stateHelp.${d.state}`)}>
                            <span>
                              <StatusBadge status={d.state} />
                            </span>
                          </Tooltip>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{d.capabilities?.debugger ? t('webBrowserHands.yes') : t('webBrowserHands.no')}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{ago(d.lastSeenAt ?? d.lastPullAt)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{when(d.createdAt)}</Text>
                      </Table.Td>
                      <Table.Td>
                        {!d.revokedAt && (mine || isAdmin) && (
                          <Button
                            size="xs"
                            variant="light"
                            color="danger"
                            leftSection={<IconPlugConnectedX size={14} />}
                            loading={disconnect.isPending && disconnect.variables?.id === d.id}
                            onClick={async () => {
                              if (await askConfirm(t('webBrowserHands.devices.confirmDisconnect', { name: d.name }), { danger: true }))
                                disconnect.mutate(d);
                            }}
                          >
                            {t('webBrowserHands.devices.disconnect')}
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}

        <Text size="xs" c="dimmed">
          {t('webBrowserHands.devices.howToConnect')}
        </Text>
      </Stack>
    </Card>
  );
}
