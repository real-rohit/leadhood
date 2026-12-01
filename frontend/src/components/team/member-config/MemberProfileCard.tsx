'use client';

import {
  Badge,
  Box,
  Button,
  Card,
  Group,
  Modal,
  PasswordInput,
  Radio,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconEdit, IconKey, IconLock, IconLockOpen, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { AgentSendViaSelect } from '@/components/team/AgentSendViaSelect';
import { MemberMailboxSettings } from '@/components/email/MemberMailboxSettings';
import { ForwardingManager } from '@/components/email/ForwardingManager';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import type { TeamMember } from './types';

const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

type DeleteMode = 'soft' | 'hard';

/**
 * Who the member is and where they sit: name, email, WhatsApp, role,
 * manager, sourcing pool, send-via numbers, password and delete. Each change
 * saves right away (they have their own rules on the server).
 */
export function MemberProfileCard({
  member,
  members,
  organizationId,
  me,
}: {
  member: TeamMember;
  members: TeamMember[];
  organizationId: string;
  me: { id?: string; role?: string; isSuperAdmin?: boolean };
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { t } = useT();
  const isOwner = me.role === 'owner' || !!me.isSuperAdmin;
  const isAdmin = me.role === 'admin';
  const isSelf = member.id === me.id;
  const targetIsOwner = member.role === 'owner';
  const canEditProfile = isSelf || !targetIsOwner || isOwner;
  const canDelete = !isSelf && (!targetIsOwner || isOwner);
  const canEditRole = canDelete;

  const [editOpen, setEditOpen] = useState(false);
  const [name, setName] = useState(member.name);
  const [email, setEmail] = useState(member.email);
  const [phone, setPhone] = useState(member.whatsappNumber || '');
  const [designation, setDesignation] = useState(member.designation || '');
  const [extraPhones, setExtraPhones] = useState<string[]>(member.extraWhatsappNumbers || []);
  const extraChanged = extraPhones.join('|') !== (member.extraWhatsappNumbers || []).join('|');
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [deleteMode, setDeleteMode] = useState<DeleteMode>('soft');

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['organization-members'] });
    queryClient.invalidateQueries({ queryKey: ['member-config', member.id] });
  };
  const fail = (e: Error) =>
    notifications.show({ title: t('app.notSaved'), message: e?.message || t('app.tryAgain'), color: 'danger' });

  const update = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      api.patch(`/organizations/members/${member.id}`, data),
    onSuccess: () => {
      refresh();
      notifications.show({ title: t('app.saved'), message: t('webSettings.member.updated'), color: 'success' });
      setEditOpen(false);
    },
    onError: fail,
  });
  const changeRole = useMutation({
    mutationFn: (role: string) =>
      api.patch(`/organizations/members/${member.id}/role`, { role }),
    onSuccess: () => {
      refresh();
      notifications.show({
        title: t('webSettings.member.roleChanged'),
        message: t('webSettings.member.roleChangedBody'),
        color: 'success',
      });
    },
    onError: fail,
  });
  const resetPassword = useMutation({
    mutationFn: () => api.patch(`/organizations/members/${member.id}/password`, { password: pw }),
    onSuccess: () => {
      notifications.show({
        title: t('webSettings.member.pwUpdated'),
        message: t('webSettings.member.pwUpdatedBody', { name: member.name }),
        color: 'success',
      });
      setPwOpen(false);
      setPw('');
      setPw2('');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/organizations/members/${member.id}?mode=${deleteMode}`),
    onSuccess: () => {
      refresh();
      notifications.show({
        title: deleteMode === 'hard' ? t('webSettings.member.deleted') : t('webSettings.member.deactivated'),
        message: member.name,
        color: 'success',
      });
      router.push('/dashboard/settings/organization/team');
    },
    onError: fail,
  });

  const block = useMutation({
    mutationFn: () =>
      api.post(`/organizations/members/${member.id}/block`, { reason: blockReason.trim() || undefined }),
    onSuccess: () => {
      refresh();
      setBlockOpen(false);
      setBlockReason('');
      notifications.show({
        title: t('webSettings.member.blocked'),
        message: t('webSettings.member.blockedBody', { name: member.name }),
        color: 'warning',
      });
    },
    onError: fail,
  });
  const unblock = useMutation({
    mutationFn: () => api.post(`/organizations/members/${member.id}/unblock`, {}),
    onSuccess: () => {
      refresh();
      notifications.show({
        title: t('webSettings.member.restored'),
        message: t('webSettings.member.restoredBody', { name: member.name }),
        color: 'success',
      });
    },
    onError: fail,
  });
  const canBlock =
    !isSelf && !targetIsOwner && (isOwner || (isAdmin && (member.role === 'agent' || member.role === 'manager')));

  const roleOptions = [
    { value: 'agent', label: t('webSettings.role.agent') },
    { value: 'manager', label: t('webSettings.role.manager') },
    { value: 'admin', label: t('webSettings.role.admin') },
    ...(isOwner ? [{ value: 'owner', label: t('webSettings.role.owner') }] : []),
  ];
  const parentOptions = members
    .filter((m) => m.role === (member.role === 'agent' ? 'manager' : 'admin'))
    .map((m) => ({ value: m.id, label: m.name }));

  return (
    <Card withBorder radius="md" padding="lg">
      <Text fw={700} mb="md">
{t('webSettings.member.profile')}      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Field label={t('webSettings.phoneNumbers.role')}>
          {canEditRole ? (
            <Select
              allowDeselect={false}
              data={roleOptions}
              value={member.role}
              disabled={changeRole.isPending}
              onChange={(v) => v && v !== member.role && changeRole.mutate(v)}
            />
          ) : (
            <Tooltip
              label={
                isSelf
                  ? t('webSettings.member.ownRole')
                  : t('webSettings.member.ownerOnlyRole')
              }
            >
              <Badge variant="light">
                {ROLE_KEYS.includes(member.role) ? t(`webSettings.role.${member.role}` as AppKey) : member.role}
              </Badge>
            </Tooltip>
          )}
        </Field>

        <Field label={t('webSettings.team.designation')}>
          <Group gap="xs" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              value={designation}
              maxLength={80}
              placeholder={t('webSettings.team.designationPh')}
              onChange={(e) => setDesignation(e.currentTarget.value)}
            />
            <Button
              variant="light"
              disabled={designation.trim() === (member.designation || '') || update.isPending}
              onClick={() => update.mutate({ designation: designation.trim() || null })}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Field>

        <Field label={t('webSettings.member.waNumber')}>
          <Group gap="xs" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              value={phone}
              placeholder="+91…"
              onChange={(e) => setPhone(e.currentTarget.value)}
            />
            <Button
              variant="light"
              disabled={phone === (member.whatsappNumber || '') || update.isPending}
              onClick={() => update.mutate({ whatsappNumber: phone })}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Field>

        <Field label={t('webSettings.member.extraWaNumbers')}>
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <TagsInput
              style={{ flex: 1 }}
              value={extraPhones}
              maxTags={5}
              placeholder={extraPhones.length ? '' : '+91…'}
              description={t('webSettings.member.extraWaNumbersHelp')}
              splitChars={[',', ' ', ';']}
              onChange={setExtraPhones}
            />
            <Button
              variant="light"
              disabled={!extraChanged || update.isPending}
              onClick={() => update.mutate({ extraWhatsappNumbers: extraPhones })}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Field>

        {member.role === 'agent' || member.role === 'manager' ? (
          <Field
            label={
              member.role === 'agent'
                ? t('webSettings.member.reportsManager')
                : t('webSettings.member.reportsAdmin')
            }
          >
            <Select
              clearable={isOwner || (isAdmin && member.role === 'agent')}
              placeholder={t('webSettings.member.selectPh')}
              data={parentOptions}
              value={member.reportsToUserId || null}
              disabled={update.isPending || (!isOwner && member.role === 'manager')}
              onChange={(v) => update.mutate({ reportsToUserId: v || null })}
            />
          </Field>
        ) : null}

        <Field label={t('webSettings.member.sourcing')}>
          <Switch
            mt={6}
            checked={member.isSourcingAgent === true}
            disabled={update.isPending}
            onChange={(e) => update.mutate({ isSourcingAgent: e.currentTarget.checked })}
            label={t('webSettings.member.sourcingHelp')}
          />
        </Field>

        {isOwner && member.role === 'admin' ? (
          <Field label={t('webSettings.member.unassigned')}>
            <Switch
              mt={6}
              checked={member.canSeeUnassigned === true}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ canSeeUnassigned: e.currentTarget.checked })}
              label={t('webSettings.member.unassignedHelp')}
            />
          </Field>
        ) : null}
      </SimpleGrid>

      {me.isSuperAdmin ? (
        <MemberMailboxSettings userId={member.id} memberName={member.name || ''} canManage={isOwner} />
      ) : isOwner || isSelf ? (
        <Box mt="md">
          <ForwardingManager isOwner={isOwner} myUserId={me.id} onlyUserId={member.id} />
        </Box>
      ) : null}

      {member.role === 'agent' ? (
        <Box mt="md">
          <AgentSendViaSelect organizationId={organizationId} userId={member.id} agentName={member.name} />
        </Box>
      ) : null}

      <Group gap="xs" mt="lg">
        {canEditProfile ? (
          <Button variant="light" size="xs" leftSection={<IconEdit size={14} />} onClick={() => setEditOpen(true)}>
{t('webSettings.member.editName')}          </Button>
        ) : null}
        <Button variant="light" size="xs" color="warning" leftSection={<IconKey size={14} />} onClick={() => setPwOpen(true)}>
{t('webSettings.member.resetPw')}        </Button>
        {canBlock ? (
          member.blocked ? (
            <Button
              variant="light"
              size="xs"
              color="success"
              leftSection={<IconLockOpen size={14} />}
              loading={unblock.isPending}
              onClick={() => unblock.mutate()}
            >
{t('webSettings.member.unblock')}            </Button>
          ) : (
            <Button variant="light" size="xs" color="warning" leftSection={<IconLock size={14} />} onClick={() => setBlockOpen(true)}>
{t('webSettings.member.block')}            </Button>
          )
        ) : null}
        {canDelete ? (
          <Button variant="light" size="xs" color="danger" leftSection={<IconTrash size={14} />} onClick={() => setDeleteOpen(true)}>
            {t('app.delete')}
          </Button>
        ) : null}
      </Group>
      {member.blocked ? (
        <Text size="xs" c="dimmed" mt={6}>
          {t('webSettings.member.blockedAt', { when: dayjs(member.blocked.at).format('D MMM YYYY, h:mm A') })}
          {member.blocked.byId
            ? ` ${t('webSettings.member.blockedBy', { 
                name:
                  members.find((m) => m.id === member.blocked?.byId)?.name ??
                  t('webSettings.member.anAdmin'),
               })}`
            : ''}
          {member.blocked.reason ? ` — ${member.blocked.reason}` : ''}
        </Text>
      ) : null}

      <Modal opened={blockOpen} onClose={() => setBlockOpen(false)} title={t('webSettings.member.blockTitle', { name: member.name })}>
        <Stack>
          <Text size="sm">
            {t('webSettings.member.blockIntro', { name: member.name })}
          </Text>
          <Stack gap={4}>
            <Text size="sm">• {t('webSettings.member.block1')}</Text>
            <Text size="sm">• {t('webSettings.member.block2')}</Text>
            <Text size="sm">• {t('webSettings.member.block3')}</Text>
          </Stack>
          <TextInput
            label={t('webSettings.member.reason')}
            placeholder={t('webSettings.member.reasonPh')}
            value={blockReason}
            onChange={(e) => setBlockReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setBlockOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="warning" leftSection={<IconLock size={14} />} loading={block.isPending} onClick={() => block.mutate()}>
              {t('webSettings.member.block')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={editOpen} onClose={() => setEditOpen(false)} title={t('webSettings.member.editTitle')}>
        <Stack>
          <TextInput label={t('webSettings.team.fullName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <TextInput label={t('webSettings.team.email')} type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setEditOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={update.isPending}
              disabled={!name.trim() || !email.trim()}
              onClick={() => update.mutate({ name: name.trim(), email: email.trim() })}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={pwOpen} onClose={() => setPwOpen(false)} title={t('webSettings.member.pwTitle', { name: member.name })}>
        <Stack>
          <PasswordInput
            label={t('webSettings.member.newPw')}
            value={pw}
            onChange={(e) => setPw(e.currentTarget.value)}
            error={pw && pw.length < 8 ? t('webSettings.member.pwMin') : undefined}
          />
          <PasswordInput
            label={t('webSettings.member.confirmPw')}
            value={pw2}
            onChange={(e) => setPw2(e.currentTarget.value)}
            error={pw2 && pw !== pw2 ? t('webSettings.member.pwMismatch') : undefined}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setPwOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="warning"
              loading={resetPassword.isPending}
              disabled={pw.length < 8 || pw !== pw2}
              onClick={() => resetPassword.mutate()}
            >
{t('webSettings.member.updatePw')}            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('webSettings.member.deleteTitle', { name: member.name })}>
        <Stack>
          <Radio.Group value={deleteMode} onChange={(v) => setDeleteMode((v as DeleteMode) || 'soft')}>
            <Stack gap="sm">
              <Radio
                value="soft"
                label={t('webSettings.member.soft')}
                description={t('webSettings.member.softHelp')}
              />
              <Radio
                value="hard"
                label={t('webSettings.member.hard')}
                description={t('webSettings.member.hardHelp')}
              />
            </Stack>
          </Radio.Group>
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setDeleteOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
              {deleteMode === 'hard' ? t('webSettings.member.hardBtn') : t('webSettings.member.softBtn')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={4}>
        {label}
      </Text>
      {children}
    </Box>
  );
}
