'use client';

import React, { useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconTrash } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin, type RoleFlag, type TeamRole } from '@/services/task-engine.service';

/** Role switches as table columns, in this order. */
const FLAGS: { k: RoleFlag; label: string }[] = [
  { k: 'getsWork', label: 'teams.roleGetsWork' },
  { k: 'seesTeamWork', label: 'teams.roleSeesWork' },
  { k: 'canReassign', label: 'teams.roleCanReassign' },
  { k: 'canDecide', label: 'teams.roleCanDecide' },
  { k: 'canFillForTeam', label: 'teams.roleCanFill' },
  { k: 'toldWhenLate', label: 'teams.roleToldLate' },
  { k: 'canEditTeam', label: 'teams.roleCanEdit' },
];

/** Roles inside teams: what each does (gets work, told when late, can change the team); add your own. */
export function RolesModal({
  opened,
  roles,
  onClose,
  onSaved,
}: {
  opened: boolean;
  roles: TeamRole[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTe();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onSaved();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setBusy(false);
    }
  };
  const flag = (
    r: TeamRole,
    k: RoleFlag,
  ) => (
    <Checkbox
      checked={r[k]}
      disabled={busy}
      onChange={(e) => {
        const v = e.currentTarget.checked;
        void run(() => TaskEngineAdmin.saveTeamRole(r.id, { [k]: v }));
      }}
      aria-label={k}
    />
  );
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="xl"
      title={<Text fw={700}>{t('teams.rolesTitle')}</Text>}
    >
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('teams.rolesHint')}
        </Text>
        <Table verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('teams.role')}</Table.Th>
              {FLAGS.map((f) => (
                <Table.Th key={f.k} ta="center" fz="xs">
                  {t(f.label as any)}
                </Table.Th>
              ))}
              <Table.Th w={36} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {roles.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Group gap={6}>
                    <TextInput
                      size="xs"
                      defaultValue={r.name}
                      onBlur={(e) => {
                        const v = e.currentTarget.value.trim();
                        if (v && v !== r.name)
                          void run(() =>
                            TaskEngineAdmin.saveTeamRole(r.id, { name: v }),
                          );
                      }}
                      w={150}
                    />
                    {r.builtIn && (
                      <Badge size="xs" variant="light" color="gray">
                        built-in
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                {FLAGS.map((f) => (
                  <Table.Td key={f.k}>
                    <Group justify="center">{flag(r, f.k)}</Group>
                  </Table.Td>
                ))}
                <Table.Td>
                  {!r.builtIn && (
                    <ActionIcon
                      variant="subtle"
                      color="danger"
                      onClick={() =>
                        void run(() => TaskEngineAdmin.deleteTeamRole(r.id))
                      }
                      aria-label="delete"
                    >
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Group align="flex-end">
          <TextInput
            label={t('teams.roleName')}
            placeholder="Checker"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            style={{ flex: 1 }}
          />
          <Button
            loading={busy}
            disabled={!name.trim()}
            onClick={() =>
              void run(async () => {
                await TaskEngineAdmin.saveTeamRole(null, { name: name.trim() });
                setName('');
              })
            }
          >
            {t('teams.roleAdd')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
