'use client';

import {
  Alert,
  SegmentedControl,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  Paper,
  Select,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconLock, IconTemplate } from '@tabler/icons-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { AgentPerformance } from '@/components/team/AgentPerformance';
import { parseDayKey } from '@/components/team/teamRange';
import { MemberConfigForm, configProblem } from '@/components/team/member-config/MemberConfigForm';
import { MemberProfileCard } from '@/components/team/member-config/MemberProfileCard';
import { PhonePreview } from '@/components/team/member-config/PhonePreview';
import { CardPreviewProvider, CardPreviewSide } from '@/components/team/member-config/CardPartsSection';
import { SetupTabs, useSetupTab, type SetupTab } from '@/components/team/member-config/SetupTabs';
import {
  CONFIG_KEYS,
  CONFIG_KEY_LABELS,
  type ConfigKey,
  type MemberConfig,
  type MemberConfigResponse,
  type PreviewResponse,
  type TeamMember,
  type TemplateSummary,
} from '@/components/team/member-config/types';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';
import { Permission } from '@/utils/permissions';
import { useT, type AppKey } from '@/i18n/app';
import { memberContact } from '@/utils/member-contact';

const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type MemberView = 'performance' | 'setup';

/** Performance (Team app) ⇄ Setup (Settings → Team) switch on a member's page. */
function ViewSwitch({ view }: { view: MemberView }) {
  const { t } = useT();
  const router = useRouter();
  const params = useSearchParams();
  return (
    <SegmentedControl
      value={view}
      onChange={(v) => {
        const q = new URLSearchParams(params.toString());
        q.set('view', v);
        router.replace(`?${q.toString()}`, { scroll: false });
      }}
      data={[
        { value: 'performance', label: t('webTeamApp.performance') },
        { value: 'setup', label: t('webTeamApp.setup') },
      ]}
      data-testid="member-view"
    />
  );
}

/**
 * A member's page. Performance (from the Team app): phone setup, targets, activity and event log.
 * Setup (from Settings → Team): profile, sections, upload access and the mobile app, previewed live.
 */
function MemberPageInner() {
  const { userId } = useParams<{ userId: string }>();
  const params = useSearchParams();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_SETTINGS);
  const view: MemberView = params.get('view') === 'performance' || !canManage ? 'performance' : 'setup';
  if (view === 'performance') {
    return (
      <AgentPerformance
        userId={userId}
        initialFrom={parseDayKey(params.get('from'))}
        initialTo={parseDayKey(params.get('to'))}
        setupTab={canManage ? <ViewSwitch view="performance" /> : null}
      />
    );
  }
  return <MemberSetup />;
}

export default function MemberPage() {
  return (
    <Suspense fallback={null}>
      <MemberPageInner />
    </Suspense>
  );
}

/**
 * One member, full screen: profile, the sections they see, upload access and
 * everything the mobile app does — with their phone previewed live while you
 * edit, and the template they follow.
 */
function MemberSetup() {
  const { userId } = useParams<{ userId: string }>();
  const router = useRouter();
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const { hasPermission } = usePermissions();
  const queryClient = useQueryClient();
  const organizationId = userProfile?.organizationId;
  const canManage = hasPermission(Permission.MANAGE_SETTINGS);
  const isOwner = userProfile?.role === 'owner' || !!userProfile?.isSuperAdmin;
  const isAdmin = userProfile?.role === 'admin';

  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', organizationId],
    queryFn: () => api.get<TeamMember[]>('/organizations/members'),
    enabled: !!organizationId && canManage,
  });
  const member = members.find((m) => m.id === userId);

  const { data: saved, isLoading } = useQuery({
    queryKey: ['member-config', userId],
    queryFn: () => api.get<MemberConfigResponse>(`/organizations/members/${userId}/config`),
    enabled: !!organizationId && canManage && !!userId,
  });
  const { data: templates = [] } = useQuery({
    queryKey: ['member-templates'],
    queryFn: () => api.get<TemplateSummary[]>('/organizations/member-templates'),
    enabled: !!organizationId && canManage,
  });

  const [draft, setDraft] = useState<MemberConfig | null>(null);
  useEffect(() => {
    if (saved) setDraft(saved.config);
  }, [saved]);

  const dirtyKeys = useMemo(
    () =>
      saved && draft ? CONFIG_KEYS.filter((k) => !same(saved.config[k], draft[k])) : [],
    [saved, draft],
  );
  const [debouncedDraft] = useDebouncedValue(draft, 250);
  const { data: livePreview, isFetching: previewing } = useQuery({
    queryKey: ['member-preview', userId, debouncedDraft],
    queryFn: () =>
      api.post<PreviewResponse>(`/organizations/members/${userId}/app-preview`, {
        config: debouncedDraft,
      }),
    enabled: !!debouncedDraft && dirtyKeys.length > 0,
    placeholderData: (prev) => prev,
  });
  const shown = dirtyKeys.length && livePreview ? livePreview : saved;
  // Upload access only applies to managers and agents.
  const setupTabs: SetupTab[] =
    saved?.role === 'agent' || saved?.role === 'manager'
      ? ['profile', 'pages', 'tasks', 'cards', 'app', 'uploads']
      : ['profile', 'pages', 'tasks', 'cards', 'app'];
  const [tab, setTab] = useSetupTab(setupTabs);
  const problem = draft ? configProblem(draft) : null;

  const afterSave = (res: MemberConfigResponse) => {
    queryClient.setQueryData(['member-config', userId], res);
    queryClient.invalidateQueries({ queryKey: ['organization-members'] });
    queryClient.invalidateQueries({ queryKey: ['member-templates'] });
  };
  const fail = (e: Error) =>
    notifications.show({ title: t('app.notSaved'), message: e?.message || t('app.tryAgain'), color: 'danger' });

  const save = useMutation({
    mutationFn: () =>
      api.put<MemberConfigResponse>(`/organizations/members/${userId}/config`, {
        config: draft,
      }),
    onSuccess: (res) => {
      afterSave(res);
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.member.phoneUpdates', { name: member?.name ?? t('webSettings.team.colMember') }),
        color: 'success',
      });
    },
    onError: fail,
  });
  const applyTemplate = useMutation({
    mutationFn: (templateId: string) =>
      api.post<{ applied: unknown[]; failed: { error: string }[] }>(
        `/organizations/member-templates/${templateId}/apply`,
        { userIds: [userId] },
      ),
    onSuccess: async (res) => {
      if (res.failed.length) {
        fail(new Error(res.failed[0].error));
        return;
      }
      afterSave(await api.get<MemberConfigResponse>(`/organizations/members/${userId}/config`));
      notifications.show({
        title: t('webSettings.team.applied'),
        message: t('webSettings.member.followsNow'),
        color: 'success',
      });
    },
    onError: fail,
  });
  const detach = useMutation({
    mutationFn: () =>
      api.post<MemberConfigResponse>(`/organizations/members/${userId}/config/detach`, {}),
    onSuccess: afterSave,
    onError: fail,
  });
  const saveAsTemplate = useMutation({
    mutationFn: (name: string) =>
      api.post<{ id: string }>('/organizations/member-templates', { name, fromUserId: userId }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['member-templates'] });
      router.push(`/dashboard/team/templates/${created.id}`);
    },
    onError: fail,
  });
  const resetKey = useMutation({
    mutationFn: (keys?: string[]) =>
      api.post<MemberConfigResponse>(`/organizations/members/${userId}/config/reset`, { keys }),
    onSuccess: afterSave,
    onError: fail,
  });

  if (!canManage) {
    return <Text p="xl">{t('app.noPermission')}</Text>;
  }
  if (isLoading || !draft || !saved) {
    return (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  }

  const isSelf = userId === userProfile?.id;
  const role = saved.role;
  const template = saved.template;

  return (
    <Box pb={96}>
      <Group justify="space-between" align="flex-start" mb="lg" wrap="wrap">
        <Stack gap={4}>
          <Anchor component={Link} href="/dashboard/settings/organization/team" size="sm">
            <Group gap={4}>
              <IconArrowLeft size={14} /> {t('webSettings.team.title')}
            </Group>
          </Anchor>
          <Group gap="sm">
            <Title order={2}>{member?.name ?? t('webSettings.team.colMember')}</Title>
            <Badge variant="light">
              {ROLE_KEYS.includes(role) ? t(`webSettings.role.${role}` as AppKey) : role}
            </Badge>
          </Group>
          <Text c="dimmed" size="sm">
            {member ? memberContact(member) : ''}
          </Text>
        </Stack>

        <ViewSwitch view="setup" />

        <Paper withBorder radius="md" p="sm" miw={300}>
          <Group gap="xs" mb={6}>
            <IconTemplate size={16} />
            <Text size="sm" fw={600}>
              {t('webSettings.team.colTemplate')}
            </Text>
          </Group>
          {template ? (
            <Stack gap={6}>
              <Text size="sm">
                {t('webSettings.member.follows')} <b>{template.name}</b>
                {template.customized.length
                  ? ` · ${t('webSettings.member.nChangedHere', { n: template.customized.length })}`
                  : ` · ${t('webSettings.member.fully')}`}
              </Text>
              <Group gap="xs">
                {template.customized.length ? (
                  <Button size="compact-xs" variant="light" loading={resetKey.isPending} onClick={() => resetKey.mutate(undefined)}>
{t('webSettings.member.useAll')}                  </Button>
                ) : null}
                <Button size="compact-xs" variant="subtle" color="gray" loading={detach.isPending} onClick={() => detach.mutate()}>
{t('webSettings.member.stopFollowing')}                </Button>
              </Group>
            </Stack>
          ) : (
            <Group gap="xs" wrap="nowrap">
              <Select
                size="xs"
                placeholder={templates.length ? t('webSettings.member.applyPh') : t('webSettings.member.noTemplates')}
                data={templates.map((tpl) => ({ value: tpl.id, label: tpl.name }))}
                disabled={!templates.length || applyTemplate.isPending}
                onChange={(v) => v && applyTemplate.mutate(v)}
                value={null}
              />
              <Anchor component={Link} href="/dashboard/team/templates" size="xs">
{t('webSettings.member.manage')}              </Anchor>
            </Group>
          )}
          <Button
            mt={8}
            size="compact-xs"
            variant="subtle"
            disabled={dirtyKeys.length > 0}
            title={dirtyKeys.length ? t('webSettings.member.saveFirst') : undefined}
            loading={saveAsTemplate.isPending}
            onClick={() => {
              const name = window.prompt(
                t('webSettings.member.namePrompt', { name: member?.name ?? t('webSettings.member.thisMember') }),
              );
              if (name?.trim()) saveAsTemplate.mutate(name.trim());
            }}
          >
{t('webSettings.member.saveAsTemplate')}          </Button>
        </Paper>
      </Group>

      {member?.blocked ? (
        <Alert color="warning" variant="light" mb="lg" icon={<IconLock size={18} />} title={t('webSettings.member.blocked')}>
          {t('webSettings.member.blockedAlert', { name: member.name })}
          {member.blocked.reason
            ? ` ${t('webSettings.member.reasonIs', { reason: member.blocked.reason })}`
            : ''}
        </Alert>
      ) : null}

      <SetupTabs tabs={setupTabs} value={tab} onChange={setTab} dirtyKeys={dirtyKeys} />

      <CardPreviewProvider>
      <Box className="vq-member-layout">
        <Stack gap="lg" style={{ minWidth: 0 }}>
          {tab === 'profile' && member && organizationId ? (
            <MemberProfileCard
              member={member}
              members={members}
              organizationId={organizationId}
              me={{ id: userProfile?.id, role: userProfile?.role, isSuperAdmin: userProfile?.isSuperAdmin }}
            />
          ) : null}
          {tab !== 'profile' ? (
          <MemberConfigForm
            section={tab}
            config={draft}
            onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
            role={role}
            resolved={shown?.resolved}
            catalogue={shown?.catalogue}
            access={shown?.access}
            customized={template?.customized}
            onResetKey={(key: ConfigKey) => resetKey.mutate([key])}
            canEditSections={!isSelf}
            sectionsLockedReason={
              isSelf
                ? t('webSettings.member.selfLock')
                : undefined
            }
            canEditUploads={(isOwner || isAdmin) && !isSelf && (role === 'agent' || role === 'manager')}
            canEditGate={isOwner}
            canEditApp={isOwner || isAdmin}
            memberUserId={userId}
          />
          ) : null}
        </Stack>

        <Box className="vq-member-preview">
          <Card withBorder radius="md" padding="lg">
            <Group justify="space-between" mb="md">
              <Text fw={700}>{t(tab === 'cards' ? 'webSettings.setup.theirCards' : 'webSettings.templates.theirPhone')}</Text>
              {dirtyKeys.length ? (
                <Badge size="sm" color="caution" variant="light">
{t('webSettings.member.unsavedPreview')}                </Badge>
              ) : (
                <Badge size="sm" color="success" variant="light">
{t('webSettings.member.asSaved')}                </Badge>
              )}
            </Group>
            <CardPreviewSide
              mode={tab === 'cards' ? 'cards' : 'phone'}
              config={draft}
              resolved={shown?.resolved}
              catalogue={shown?.catalogue}
              phone={
                <PhonePreview
                  preview={shown?.preview}
                  resolved={shown?.resolved}
                  loading={previewing}
                  name={member?.name}
                />
              }
            />
          </Card>
        </Box>
      </Box>
      </CardPreviewProvider>

      {dirtyKeys.length ? (
        <Paper className="vq-save-bar" withBorder shadow="lg" radius="md" p="sm">
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" truncate>
              {t('webSettings.member.unsaved', { list: dirtyKeys.map((k) => t(CONFIG_KEY_LABELS[k])).join(', ') })}
              {template ? ` — ${t('webSettings.member.willStop')}` : ''}
            </Text>
            <Group gap="xs" wrap="nowrap">
              <Button variant="subtle" color="gray" onClick={() => setDraft(saved.config)}>
{t('webSettings.member.discard')}              </Button>
              <Tooltip label={problem ? t(problem) : ''} disabled={!problem}>
                <Button loading={save.isPending} disabled={!!problem} onClick={() => save.mutate()}>
                  {t('app.save')}
                </Button>
              </Tooltip>
            </Group>
          </Group>
        </Paper>
      ) : null}
    </Box>
  );
}
