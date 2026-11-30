'use client';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';
import { PlanLimitNotice, usePlanLimits } from '@/components/billing/PlanLimitNotice';
import {
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconBrandWhatsapp,
  IconCheck,
  IconChevronRight,
  IconPhone,
  IconPhoneOff,
  IconSearch,
  IconShieldCheck,
  IconTarget,
  IconTemplate,
  IconUsersPlus,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { AgentSendViaSelect } from '@/components/team/AgentSendViaSelect';
import { InviteUserModal } from '@/components/team/InviteUserModal';
import { QuickAddMembersModal } from '@/components/team/QuickAddMembersModal';
import type { TeamMember, TemplateSummary } from '@/components/team/member-config/types';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';
import { memberContact } from '@/utils/member-contact';
import { isNavRestricted } from '@/utils/nav-sections';
import { Permission } from '@/utils/permissions';
import { useT, type AppKey } from '@/i18n/app';

const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

type RoleFilter = 'all' | 'agent' | 'manager' | 'admin';

type FoundUser = { id: string; name: string; email: string; alreadyMember: boolean };

/**
 * Settings → Team & Roles: everyone in the org at a glance. A row opens the
 * full-screen member page (setup + live phone preview); templates apply one
 * setup to many people.
 */
export default function TeamSettingsPage() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const router = useRouter();
  const { t } = useT();
  const roleText = (role: string) =>
    ROLE_KEYS.includes(role) ? t(`webSettings.role.${role}` as AppKey) : role;
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const isOwner = userProfile?.role === 'owner' || !!userProfile?.isSuperAdmin;
  const isAdmin = userProfile?.role === 'admin';
  const canManageFull = hasPermission(Permission.MANAGE_SETTINGS);
  const canAssignSendVia = canManageFull || userProfile?.role === 'manager';

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [templateFilter, setTemplateFilter] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  const [addOpen, setAddOpen] = useState(false);
  const { data: planLimits } = usePlanLimits();
  const [addEmail, setAddEmail] = useState('');
  const [addName, setAddName] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [addRole, setAddRole] = useState('agent');
  const [addReportsTo, setAddReportsTo] = useState<string | null>(null);
  const [addTemplate, setAddTemplate] = useState<string | null>(null);
  // "Existing user" tab: someone who already has a login (e.g. in another
  // org) is found by exact email and joins with their own name/password.
  const [addMode, setAddMode] = useState<'new' | 'existing'>('new');
  const [findEmail, setFindEmail] = useState('');
  const [pickedUser, setPickedUser] = useState<FoundUser | null>(null);
  const [debouncedFindEmail] = useDebouncedValue(findEmail.trim().toLowerCase(), 400);
  const lookupReady = addMode === 'existing' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(debouncedFindEmail);
  const { data: lookup, isFetching: lookingUp } = useQuery({
    queryKey: ['member-lookup', organizationId, debouncedFindEmail],
    queryFn: () =>
      api.get<{ user: FoundUser | null }>(
        `/organizations/members/lookup?email=${encodeURIComponent(debouncedFindEmail)}`,
      ),
    enabled: !!organizationId && lookupReady,
  });
  const foundUser = lookupReady ? lookup?.user ?? null : null;

  const { data: members = [], isLoading } = useQuery({
    queryKey: ['organization-members', organizationId],
    queryFn: () => api.get<TeamMember[]>('/organizations/members'),
    enabled: !!organizationId && canAssignSendVia,
  });
  const { data: templates = [] } = useQuery({
    queryKey: ['member-templates'],
    queryFn: () => api.get<TemplateSummary[]>('/organizations/member-templates'),
    enabled: !!organizationId && canManageFull,
  });
  const templateName = useMemo(
    () => Object.fromEntries(templates.map((tpl) => [tpl.id, tpl.name])),
    [templates],
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter(
      (m) =>
        (roleFilter === 'all' || m.role === roleFilter) &&
        (!templateFilter ||
          (templateFilter === 'none'
            ? !m.configTemplate
            : m.configTemplate?.id === templateFilter)) &&
        (!q ||
          m.name.toLowerCase().includes(q) ||
          m.email?.toLowerCase().includes(q) ||
          (m.whatsappNumber ?? '').includes(q)),
    );
  }, [members, search, roleFilter, templateFilter]);

  const fail = (e: Error) =>
    notifications.show({ title: t('app.failed'), message: e?.message || t('app.tryAgain'), color: 'danger' });

  const applyTemplate = useMutation({
    mutationFn: ({ templateId, userIds }: { templateId: string; userIds: string[] }) =>
      api.post<{ applied: { name: string }[]; failed: { name: string; error: string }[] }>(
        `/organizations/member-templates/${templateId}/apply`,
        { userIds },
      ),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['organization-members'] });
      queryClient.invalidateQueries({ queryKey: ['member-templates'] });
      setSelected([]);
      notifications.show({
        title: t('webSettings.team.applied'),
        message:
          t('webSettings.team.nUpdated', { n: res.applied.length }) +
          (res.failed.length ? ` · ${res.failed.map((f) => `${f.name}: ${f.error}`).join('; ')}` : ''),
        color: res.failed.length ? 'caution' : 'success',
      });
    },
    onError: fail,
  });

  const closeAdd = () => {
    setAddOpen(false);
    setAddMode('new');
    setFindEmail('');
    setPickedUser(null);
  };

  const addMember = useMutation({
    mutationFn: () =>
      api.post<{ existingAccount?: boolean; userId?: string }>('/organizations/members', {
        ...(addMode === 'existing' && pickedUser
          ? { email: pickedUser.email, name: pickedUser.name }
          : {
              email: addEmail,
              name: addName,
              password: addPassword || undefined,
              whatsappNumber: addPhone,
            }),
        role: addRole,
        reportsToUserId: addReportsTo || undefined,
      }),
    onSuccess: async (res) => {
      if (addTemplate && res?.userId) {
        await applyTemplate
          .mutateAsync({ templateId: addTemplate, userIds: [res.userId] })
          .catch(() => undefined);
      }
      notifications.show({
        title: t('webSettings.team.added'),
        message: res?.existingAccount
          ? t('webSettings.team.addedExisting')
          : t('webSettings.team.addedNew'),
        color: 'success',
      });
      queryClient.invalidateQueries({ queryKey: ['organization-members'] });
      closeAdd();
      void queryClient.invalidateQueries({ queryKey: ['plan-limits'] });
      setAddEmail('');
      setAddName('');
      setAddPassword('');
      setAddPhone('');
      setAddRole('agent');
      setAddReportsTo(null);
      setAddTemplate(null);
    },
    onError: fail,
  });

  if (!canAssignSendVia) {
    return <div>{t('app.noPermission')}</div>;
  }

  // Managers only pick which WhatsApp numbers their agents send from.
  if (!canManageFull) {
    return (
      <Stack gap="lg">
        <div>
          <Title order={2}>{t('webSettings.team.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webSettings.team.managerHelp')}
          </Text>
        </div>
        {members
          .filter((m) => m.role === 'agent')
          .map((m) => (
            <Card key={m.id} withBorder radius="md" padding="md">
              <Text fw={600} mb="xs">
                {m.name}
              </Text>
              {organizationId ? (
                <AgentSendViaSelect organizationId={organizationId} userId={m.id} agentName={m.name} />
              ) : null}
            </Card>
          ))}
      </Stack>
    );
  }

  const parentOptions = (role: string) =>
    members
      .filter((m) => m.role === (role === 'agent' ? 'manager' : 'admin'))
      .map((m) => ({ value: m.id, label: m.name }));
  const selectable = shown.filter((m) => m.role !== 'owner' && m.id !== userProfile?.id);
  const allSelected = selectable.length > 0 && selectable.every((m) => selected.includes(m.id));

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Title order={2}>{t('webSettings.team.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webSettings.team.subtitle', { n: members.length })}
          </Text>
        </div>
        <Group gap="xs">
          <DoItWithAgentButton size="sm" playbooks={['team_members']} />
          <Button
            variant="light"
            component={Link}
            href="/dashboard/team/templates"
            leftSection={<IconTemplate size={16} />}
          >
            {t('webSettings.team.templates')}
            {templates.length ? ` · ${templates.length}` : ''}
          </Button>
          <Button
            variant="light"
            leftSection={<IconBrandWhatsapp size={16} />}
            onClick={() => setInviteOpen(true)}
            disabled={planLimits ? !planLimits.canAddUser : false}
          >
            {t('webSettings.team.inviteWhatsapp')}
          </Button>
          <Button
            variant="light"
            leftSection={<IconUsersPlus size={16} />}
            onClick={() => setQuickOpen(true)}
            disabled={planLimits ? !planLimits.canAddUser : false}
          >
            {t('webSettings.team.quickAdd')}
          </Button>
          <Button onClick={() => setAddOpen(true)} disabled={planLimits ? !planLimits.canAddUser : false}>
            {t('webSettings.team.add')}
          </Button>
        </Group>
      </Group>
      <PlanLimitNotice kind="users" info={planLimits} />

      <Card withBorder padding="sm" radius="md">
        <Text size="sm">
          {t('webSettings.team.routingNote')}{' '}
          <Anchor component={Link} href="/dashboard/settings/lead-routing">
            {t('webSettings.team.routingLink')}
          </Anchor>
          . {t('webSettings.team.modulesNote')}{' '}
          <Anchor component={Link} href="/dashboard/settings/organization/modules">
            {t('webSettings.team.modulesLink')}
          </Anchor>
          .
        </Text>
      </Card>

      <Group gap="sm" wrap="wrap">
        <TextInput
          leftSection={<IconSearch size={16} />}
          placeholder={t('webSettings.team.searchPh')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={280}
        />
        <SegmentedControl
          value={roleFilter}
          onChange={(v) => setRoleFilter(v as RoleFilter)}
          data={[
            { value: 'all', label: t('app.all') },
            { value: 'agent', label: t('webSettings.team.agents') },
            { value: 'manager', label: t('webSettings.team.managers') },
            { value: 'admin', label: t('webSettings.team.admins') },
          ]}
        />
        {templates.length ? (
          <Select
            clearable
            placeholder={t('webSettings.team.anyTemplate')}
            value={templateFilter}
            onChange={setTemplateFilter}
            data={[
              { value: 'none', label: t('webSettings.team.noTemplate') },
              ...templates.map((tpl) => ({ value: tpl.id, label: tpl.name })),
            ]}
            w={200}
          />
        ) : null}
      </Group>

      {selected.length ? (
        <Card withBorder radius="md" padding="sm">
          <Group justify="space-between" wrap="wrap">
            <Text size="sm" fw={600}>
              {t('webSettings.team.nSelected', { n: selected.length })}
            </Text>
            <Group gap="xs">
              <Select
                placeholder={templates.length ? t('webSettings.team.applyPh') : t('webSettings.team.makeFirst')}
                data={templates.map((tpl) => ({ value: tpl.id, label: tpl.name }))}
                disabled={!templates.length || applyTemplate.isPending}
                value={null}
                onChange={(v) => v && applyTemplate.mutate({ templateId: v, userIds: selected })}
                w={220}
              />
              <Button variant="subtle" color="gray" onClick={() => setSelected([])}>
                {t('app.clear')}
              </Button>
            </Group>
          </Group>
        </Card>
      ) : null}

      {isLoading ? (
        <Text>{t('app.loading')}</Text>
      ) : (
        <Card withBorder radius="md" padding={0}>
          <Table.ScrollContainer minWidth={760}>
            <Table highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={40}>
                    <Checkbox
                      aria-label={t('app.selectAll')}
                      checked={allSelected}
                      indeterminate={!allSelected && selected.length > 0}
                      onChange={() => setSelected(allSelected ? [] : selectable.map((m) => m.id))}
                    />
                  </Table.Th>
                  <Table.Th>{t('webSettings.team.colMember')}</Table.Th>
                  <Table.Th>{t('webSettings.phoneNumbers.role')}</Table.Th>
                  <Table.Th>{t('webSettings.team.colTemplate')}</Table.Th>
                  <Table.Th>{t('webSettings.team.colApp')}</Table.Th>
                  <Table.Th w={30} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((m) => {
                  const canSelect = m.role !== 'owner' && m.id !== userProfile?.id;
                  const app = m.appConfig;
                  return (
                    <Table.Tr
                      key={m.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => router.push(`/dashboard/team/${m.id}`)}
                    >
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={t('webSettings.team.selectName', { name: m.name })}
                          disabled={!canSelect}
                          checked={selected.includes(m.id)}
                          onChange={(e) => {
                            const on = e.currentTarget.checked;
                            setSelected((s) => (on ? [...s, m.id] : s.filter((x) => x !== m.id)));
                          }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <Text fw={600} size="sm">
                          {m.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {m.designation ? `${m.designation} · ` : ''}
                          {memberContact(m)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          <Badge variant="light" color={m.role === 'owner' ? 'primary' : 'info'}>
                            {roleText(m.role)}
                          </Badge>
                          {m.blocked ? (
                            <Badge variant="filled" color="warning" size="xs">
{t('webSettings.team.blocked')}                            </Badge>
                          ) : null}
                          {m.isDefaultEscalationAgent ? (
                            <Badge variant="light" color="warning" size="xs">
{t('webSettings.team.escalation')}                            </Badge>
                          ) : null}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        {m.configTemplate ? (
                          <Text size="sm">
                            {templateName[m.configTemplate.id] ?? t('webSettings.team.colTemplate')}
                            {m.configTemplate.customized.length ? (
                              <Text span size="xs" c="dimmed">
                                {' '}
                                · {t('webSettings.team.nChanged', { n: m.configTemplate.customized.length })}
                              </Text>
                            ) : null}
                          </Text>
                        ) : (
                          <Text size="sm" c="dimmed">
                            —
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Group gap={4}>
                          {app ? (
                            app.captureCalls ? (
                              <Badge size="xs" variant="light" color="success" leftSection={<IconPhone size={10} />}>
{t('webSettings.team.calls')}                              </Badge>
                            ) : (
                              <Badge size="xs" variant="light" color="gray" leftSection={<IconPhoneOff size={10} />}>
{t('webSettings.team.noCalls')}                              </Badge>
                            )
                          ) : null}
                          {app?.healthGate ? (
                            <Tooltip label={t('webSettings.team.gateTip')}>
                              <Badge size="xs" variant="light" leftSection={<IconShieldCheck size={10} />}>
{t('webSettings.team.gate')}                              </Badge>
                            </Tooltip>
                          ) : null}
                          {app?.dailyTarget ? (
                            <Tooltip label={t('webSettings.team.targetTip')}>
                              <Badge size="xs" variant="light" leftSection={<IconTarget size={10} />}>
{t('webSettings.team.target')}                              </Badge>
                            </Tooltip>
                          ) : null}
                          <Badge size="xs" variant="outline" color="gray" c="var(--color-text-secondary)">
                            {isNavRestricted(m.allowedNavSections)
                              ? t('webSettings.team.nSections', { n: m.allowedNavSections.length })
                              : t('webSettings.team.allSections')}
                          </Badge>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <IconChevronRight size={16} />
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {!shown.length ? (
            <Box p="lg">
              <Text c="dimmed" ta="center" size="sm">
{t('webSettings.team.nobody')}              </Text>
            </Box>
          ) : null}
        </Card>
      )}

      <InviteUserModal
        opened={inviteOpen}
        onClose={() => {
          setInviteOpen(false);
          void queryClient.invalidateQueries({ queryKey: ['organization-members'] });
        }}
      />

      <QuickAddMembersModal
        opened={quickOpen}
        onClose={() => setQuickOpen(false)}
        members={members}
        canPickAdmin={isOwner}
      />

      <Modal opened={addOpen} onClose={closeAdd} title={t('webSettings.team.add')}>
        <Stack gap="md">
          <SegmentedControl
            fullWidth
            value={addMode}
            onChange={(v) => setAddMode(v as 'new' | 'existing')}
            data={[
              { value: 'new', label: t('webSettings.team.tabNew') },
              { value: 'existing', label: t('webSettings.team.tabExisting') },
            ]}
          />
          {addMode === 'new' ? (
            <>
              <TextInput label={t('webSettings.team.fullName')} value={addName} onChange={(e) => setAddName(e.currentTarget.value)} required />
              <TextInput label={t('webSettings.team.email')} value={addEmail} onChange={(e) => setAddEmail(e.currentTarget.value)} required />
              <TextInput
                label={t('webSettings.team.password')}
                type="password"
                required
                value={addPassword}
                onChange={(e) => setAddPassword(e.currentTarget.value)}
              />
              <TextInput
                label={t('webSettings.team.waNumber')}
                placeholder="+91…"
                value={addPhone}
                onChange={(e) => setAddPhone(e.currentTarget.value)}
              />
            </>
          ) : (
            <>
              <TextInput
                label={t('webSettings.team.email')}
                description={t('webSettings.team.existingHelp')}
                placeholder="name@company.com"
                leftSection={<IconSearch size={16} />}
                value={findEmail}
                onChange={(e) => {
                  setFindEmail(e.currentTarget.value);
                  setPickedUser(null);
                }}
                autoFocus
              />
              {lookupReady && lookingUp ? (
                <Text size="sm" c="dimmed">
                  {t('webSettings.team.searching')}
                </Text>
              ) : foundUser ? (
                <Card withBorder radius="md" padding="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <div style={{ minWidth: 0 }}>
                      <Text fw={600} size="sm" truncate>
                        {foundUser.name}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {foundUser.email}
                      </Text>
                    </div>
                    {foundUser.alreadyMember ? (
                      <Badge variant="light" color="gray">
                        {t('webSettings.team.alreadyHere')}
                      </Badge>
                    ) : pickedUser?.id === foundUser.id ? (
                      <Badge variant="light" color="success" leftSection={<IconCheck size={12} />}>
                        {t('webSettings.team.selectedUser')}
                      </Badge>
                    ) : (
                      <Button size="xs" variant="light" onClick={() => setPickedUser(foundUser)}>
                        {t('webSettings.team.select')}
                      </Button>
                    )}
                  </Group>
                </Card>
              ) : lookupReady && lookup ? (
                <Text size="sm" c="dimmed">
                  {t('webSettings.team.noLogin')}
                </Text>
              ) : null}
            </>
          )}
          <Select
            label={t('webSettings.phoneNumbers.role')}
            allowDeselect={false}
            data={[
              { value: 'agent', label: t('webSettings.role.agent') },
              { value: 'manager', label: t('webSettings.role.manager') },
              { value: 'admin', label: t('webSettings.role.admin') },
            ]}
            value={addRole}
            onChange={(v) => {
              setAddRole(v || 'agent');
              setAddReportsTo(null);
            }}
          />
          {(addRole === 'agent' || (addRole === 'manager' && isOwner)) && parentOptions(addRole).length ? (
            <Select
              label={addRole === 'agent' ? t('webSettings.team.reportsManager') : t('webSettings.team.reportsAdmin')}
              clearable={isOwner || isAdmin}
              data={parentOptions(addRole)}
              value={addReportsTo}
              onChange={setAddReportsTo}
            />
          ) : null}
          {templates.length ? (
            <Select
              label={t('webSettings.team.colTemplate')}
              description={t('webSettings.team.templateHelp')}
              clearable
              placeholder={t('app.none')}
              data={templates.map((tpl) => ({ value: tpl.id, label: tpl.name }))}
              value={addTemplate}
              onChange={setAddTemplate}
            />
          ) : null}
          <Group justify="flex-end" mt="md">
            <Button variant="light" onClick={closeAdd}>
              {t('app.cancel')}
            </Button>
            <Button
              onClick={() => addMember.mutate()}
              loading={addMember.isPending}
              disabled={addMode === 'existing' ? !pickedUser : !addEmail || !addName || !addPassword}
            >
              {t('webSettings.team.add')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
