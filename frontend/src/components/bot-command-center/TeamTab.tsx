'use client';

import React, { useState } from 'react';
import { Badge, Button, Group, Loader, Menu, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { get, post, type TeamMember } from './api';
import s from './fixbot/fx.module.css';

type Action = 'remove_super_admin' | 'make_super_admin' | 'suspend' | 'activate' | 'delete';

/** The platform owner manages super admin (developer) accounts. */
export function TeamTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['bcc', 'team'], queryFn: () => get<TeamMember[]>('/team') });
  const [confirm, setConfirm] = useState<{ user: TeamMember; action: Action } | null>(null);
  const act = useMutation({
    mutationFn: (v: { id: string; action: Action }) => post(`/team/${v.id}/${v.action}`),
    onSuccess: () => {
      setConfirm(null);
      qc.invalidateQueries({ queryKey: ['bcc', 'team'] });
      notifications.show({ color: 'green', message: t('webBotCenter.saved') });
    },
    onError: (e) => notifications.show({ color: 'red', message: (e as Error)?.message || t('webBotCenter.failed') }),
  });
  if (q.isLoading) return <Loader />;
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>{t('webBotCenter.teamTitle')}</div>
      <Text size="sm" c="dimmed" px="sm" pt="sm">{t('webBotCenter.teamHelp')}</Text>
      <Stack gap={0} mt="sm">
        {(q.data ?? []).map((u) => (
          <Group key={u.id} justify="space-between" className={s.jobCard} wrap="wrap">
            <div style={{ minWidth: 0 }}>
              <Text fw={600} truncate>{u.name}</Text>
              <Text size="xs" c="dimmed" truncate>{u.email}</Text>
            </div>
            <Group gap={6}>
              {u.isPlatformOwner ? <Badge color="cyan">{t('webBotCenter.owner')}</Badge> : null}
              {u.isSuperAdmin ? <Badge variant="light">{t('webBotCenter.superAdmin')}</Badge> : null}
              {u.status !== 'active' ? <Badge color="red" variant="light">{u.status}</Badge> : null}
              {!u.isPlatformOwner ? (
                <Menu position="bottom-end">
                  <Menu.Target>
                    <Button size="compact-sm" variant="light">{t('webBotCenter.manage')}</Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    {u.isSuperAdmin ? (
                      <Menu.Item onClick={() => setConfirm({ user: u, action: 'remove_super_admin' })}>{t('webBotCenter.act.remove_super_admin')}</Menu.Item>
                    ) : (
                      <Menu.Item onClick={() => setConfirm({ user: u, action: 'make_super_admin' })}>{t('webBotCenter.act.make_super_admin')}</Menu.Item>
                    )}
                    {u.status === 'active' ? (
                      <Menu.Item onClick={() => setConfirm({ user: u, action: 'suspend' })}>{t('webBotCenter.act.suspend')}</Menu.Item>
                    ) : (
                      <Menu.Item onClick={() => setConfirm({ user: u, action: 'activate' })}>{t('webBotCenter.act.activate')}</Menu.Item>
                    )}
                    <Menu.Divider />
                    <Menu.Item color="red" onClick={() => setConfirm({ user: u, action: 'delete' })}>{t('webBotCenter.act.delete')}</Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              ) : null}
            </Group>
          </Group>
        ))}
      </Stack>
      <Modal opened={!!confirm} onClose={() => setConfirm(null)} title={confirm ? t(`webBotCenter.act.${confirm.action}`) : ''}>
        {confirm ? (
          <Stack>
            <Text size="sm">{t(`webBotCenter.confirm.${confirm.action}`, { name: confirm.user.name })}</Text>
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setConfirm(null)}>{t('webBotCenter.cancel')}</Button>
              <Button color={confirm.action === 'delete' ? 'red' : undefined} loading={act.isPending} onClick={() => act.mutate({ id: confirm.user.id, action: confirm.action })}>
                {t('webBotCenter.confirmBtn')}
              </Button>
            </Group>
          </Stack>
        ) : null}
      </Modal>
    </section>
  );
}
