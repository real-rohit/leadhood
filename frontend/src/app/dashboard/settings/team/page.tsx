'use client';

import { useState } from 'react';
import { Title, Group, Button, Table, Badge, Menu, ActionIcon, Text, Card } from '@mantine/core';
import { IconDots, IconUserEdit, IconUserOff, IconMailFast } from '@tabler/icons-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { TeamService, User } from '@/services/team.service';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { InviteUserModal } from '@/components/team/InviteUserModal';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';

const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

export default function TeamPage() {
  const [inviteModalOpened, setInviteModalOpened] = useState(false);
  const { hasPermission } = usePermissions();
  const queryClient = useQueryClient();
  const { t } = useT();

  const canManageTeam = hasPermission(Permission.MANAGE_TEAM);
  const canSuspendUsers = hasPermission(Permission.SUSPEND_USERS);

  const { data: users } = useQuery({
    queryKey: ['team'],
    queryFn: TeamService.listUsers,
  });

  const suspendMutation = useMutation({
    mutationFn: (userId: string) => TeamService.suspendUser(userId),
    onSuccess: () => {
      notifications.show({ title: t('app.done'), message: t('webSettings.team.suspended'), color: 'success' });
      queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const getRoleColor = (role: string) => {
    switch (role) {
      case 'owner': return 'primary';
      case 'admin': return 'danger';
      case 'manager': return 'info';
      default: return 'neutral';
    }
  };

  const getStatusColor = (status: string) => {
    return status === 'active' ? 'success' : 'danger';
  };

  return (
    <div>
      <Group justify="space-between" mb="lg">
        <div>
          <Title order={2}>{t('webSettings.nav.team')}</Title>
          <Text c="dimmed" size="sm">{t('webSettings.team.rolesHelp')}</Text>
        </div>
        {hasPermission(Permission.INVITE_USERS) && (
          <Button leftSection={<IconMailFast size={18} />} onClick={() => setInviteModalOpened(true)}>
{t('webSettings.team.invite')}          </Button>
        )}
      </Group>

      <Card withBorder padding="md" radius="md">
        <Table.ScrollContainer minWidth={560} type="native">
          <Table verticalSpacing="sm" striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('app.name')}</Table.Th>
                <Table.Th>{t('webSettings.team.email')}</Table.Th>
                <Table.Th>{t('webSettings.phoneNumbers.role')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {users?.map((user: User) => (
                <Table.Tr key={user.id}>
                  <Table.Td fw={500}>{user.name}</Table.Td>
                  <Table.Td>{user.email || user.phone || '—'}</Table.Td>
                  <Table.Td>
                    <Badge color={getRoleColor(user.role)} variant="light">
                      {ROLE_KEYS.includes(user.role) ? t(`webSettings.role.${user.role}` as AppKey) : user.role}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Badge color={getStatusColor(user.status)} variant="outline">
                      {user.status === 'suspended'
                        ? t('webSettings.team.statusSuspended')
                        : !user.status || user.status === 'active'
                          ? t('webSettings.team.statusActive')
                          : user.status}
                    </Badge>
                  </Table.Td>
                  <Table.Td align="right">
                    {(canManageTeam || canSuspendUsers) && (
                      <Menu position="bottom-end" withArrow>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="neutral">
                            <IconDots size={16} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          {canManageTeam && (
                            <Menu.Item leftSection={<IconUserEdit size={14} />}>
  {t('webSettings.team.changeRole')}                          </Menu.Item>
                          )}
                          {canSuspendUsers && user.status !== 'suspended' && (
                            <Menu.Item 
                              color="danger" 
                              leftSection={<IconUserOff size={14} />}
                              onClick={() => suspendMutation.mutate(user.id)}
                            >
  {t('webSettings.team.suspend')}                          </Menu.Item>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>

      <InviteUserModal 
        opened={inviteModalOpened} 
        onClose={() => setInviteModalOpened(false)} 
      />
    </div>
  );
}
