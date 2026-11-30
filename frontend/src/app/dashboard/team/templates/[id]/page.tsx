'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import {
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  Select,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconTrash } from '@tabler/icons-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MemberConfigForm, configProblem } from '@/components/team/member-config/MemberConfigForm';
import { PhonePreview } from '@/components/team/member-config/PhonePreview';
import { CardPreviewProvider, CardPreviewSide } from '@/components/team/member-config/CardPartsSection';
import { SetupTabs, useSetupTab, type SetupTab } from '@/components/team/member-config/SetupTabs';
import { SECTION_OF_KEY } from '@/components/team/member-config/MemberConfigForm';
import {
  EMPTY_CONFIG,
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

const ROLE_KEYS = ['owner', 'admin', 'manager', 'agent'];

type TemplateDetail = TemplateSummary & PreviewResponse;
type SyncResult = {
  sync?: { updated: { name: string }[]; failed: { name: string; error: string }[] } | null;
};

/** Create or edit one member template, with the phone it gives. */
const TEMPLATE_TABS: SetupTab[] = ['profile', 'pages', 'tasks', 'cards', 'app', 'uploads'];

export default function MemberTemplatePage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === 'new';
  const router = useRouter();
  const { t } = useT();
  const roleText = (role: string) =>
    ROLE_KEYS.includes(role) ? t(`webSettings.role.${role}` as AppKey) : role;
  const queryClient = useQueryClient();
  const { userProfile } = useAuthStore();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_SETTINGS);
  const isOwner = userProfile?.role === 'owner' || !!userProfile?.isSuperAdmin;
  const isAdmin = userProfile?.role === 'admin';

  const { data: template, isLoading } = useQuery({
    queryKey: ['member-template', id],
    queryFn: () => api.get<TemplateDetail>(`/organizations/member-templates/${id}`),
    enabled: canManage && !isNew,
  });
  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', userProfile?.organizationId],
    queryFn: () => api.get<TeamMember[]>('/organizations/members'),
    enabled: canManage,
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [config, setConfig] = useState<MemberConfig>(EMPTY_CONFIG);
  const [previewRole, setPreviewRole] = useState('agent');
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyIds, setApplyIds] = useState<string[]>([]);
  useEffect(() => {
    if (!template) return;
    setName(template.name);
    setDescription(template.description ?? '');
    setConfig({ ...EMPTY_CONFIG, ...template.config });
  }, [template]);

  const [tab, setTab] = useSetupTab(TEMPLATE_TABS);
  // Unsaved dots: keys that differ from the template as loaded.
  const loaded = template ? { ...EMPTY_CONFIG, ...template.config } : EMPTY_CONFIG;
  const dirtyKeys = (Object.keys(SECTION_OF_KEY) as ConfigKey[]).filter(
    (k) => JSON.stringify(loaded[k]) !== JSON.stringify(config[k]),
  );

  const [debounced] = useDebouncedValue(config, 250);
  const { data: preview, isFetching } = useQuery({
    queryKey: ['member-template-preview', debounced, previewRole],
    queryFn: () =>
      api.post<PreviewResponse>(`/organizations/member-templates/preview?role=${previewRole}`, {
        config: debounced,
      }),
    enabled: canManage,
    placeholderData: (prev) => prev,
  });

  const fail = (e: Error) =>
    notifications.show({ title: t('app.notSaved'), message: e?.message || t('app.tryAgain'), color: 'danger' });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['member-templates'] });
    queryClient.invalidateQueries({ queryKey: ['member-template', id] });
    queryClient.invalidateQueries({ queryKey: ['organization-members'] });
  };

  const save = useMutation({
    mutationFn: () =>
      isNew
        ? api.post<TemplateDetail>('/organizations/member-templates', { name, description, config })
        : api.put<TemplateDetail & SyncResult>(`/organizations/member-templates/${id}`, {
            name,
            description,
            config,
          }),
    onSuccess: (res) => {
      refresh();
      const sync = (res as Partial<SyncResult>).sync ?? null;
      notifications.show({
        title: t('webSettings.templates.saved'),
        message: sync
          ? t('webSettings.team.nUpdated', { n: sync.updated.length }) +
            (sync.failed.length
              ? ` · ${t('webSettings.templates.nNot', { n: sync.failed.length, error: sync.failed[0].error })}`
              : '')
          : t('webSettings.templates.applyToUse'),
        color: sync?.failed.length ? 'caution' : 'success',
      });
      if (isNew) router.replace(`/dashboard/team/templates/${res.id}`);
    },
    onError: fail,
  });
  const apply = useMutation({
    mutationFn: () =>
      api.post<{ applied: { name: string }[]; failed: { name: string; error: string }[] }>(
        `/organizations/member-templates/${id}/apply`,
        { userIds: applyIds },
      ),
    onSuccess: (res) => {
      refresh();
      setApplyOpen(false);
      setApplyIds([]);
      notifications.show({
        title: t('webSettings.team.applied'),
        message:
          t('webSettings.templates.nFollow', { n: res.applied.length }) +
          (res.failed.length ? ` · ${res.failed.map((f) => `${f.name}: ${f.error}`).join('; ')}` : ''),
        color: res.failed.length ? 'caution' : 'success',
      });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/organizations/member-templates/${id}`),
    onSuccess: () => {
      refresh();
      router.push('/dashboard/team/templates');
    },
    onError: fail,
  });

  if (!canManage) return <Text p="xl">{t('app.noPermission')}</Text>;
  if (!isNew && (isLoading || !template)) {
    return (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  }

  const following = template?.members ?? [];
  const candidates = members
    .filter((m) => m.role !== 'owner' && m.id !== userProfile?.id)
    .filter((m) => !following.some((f) => f.id === m.id))
    .map((m) => ({ value: m.id, label: `${m.name} (${roleText(m.role)})` }));

  return (
    <Box pb={96}>
      <Stack gap={4} mb="lg">
        <Anchor component={Link} href="/dashboard/team/templates" size="sm">
          <Group gap={4}>
            <IconArrowLeft size={14} /> {t('webSettings.team.templates')}
          </Group>
        </Anchor>
        <Title order={2}>{isNew ? t('webSettings.templates.new') : template?.name}</Title>
      </Stack>

      <SetupTabs
        tabs={TEMPLATE_TABS}
        value={tab}
        onChange={setTab}
        dirtyKeys={dirtyKeys}
        profileLabel="webSettings.setup.tab.details"
      />

      <CardPreviewProvider>
      <Box className="vq-member-layout">
        <Stack gap="lg" style={{ minWidth: 0 }}>
          {tab === 'profile' ? (
          <>
          <Card withBorder radius="md" padding="lg">
            <Stack>
              <TextInput
                label={t('app.name')}
                placeholder={t('webSettings.templates.namePh')}
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
                required
              />
              <Textarea
                label={t('webSettings.templates.purpose')}
                placeholder={t('webSettings.templates.purposePh')}
                autosize
                minRows={2}
                value={description}
                onChange={(e) => setDescription(e.currentTarget.value)}
              />
            </Stack>
          </Card>

          <Card withBorder radius="md" padding="lg">
            <Group justify="space-between" wrap="wrap" gap="sm">
              <Box>
                <Text fw={700}>{t('webSettings.templates.copyFrom')}</Text>
                <Text size="sm" c="dimmed">
{t('webSettings.templates.copyFromHelp')}                </Text>
              </Box>
              <Select
                searchable
                w={260}
                placeholder={t('webSettings.templates.pickMember')}
                data={members
                  .filter((m) => m.role !== 'owner')
                  .map((m) => ({ value: m.id, label: `${m.name} (${roleText(m.role)})` }))}
                value={null}
                onChange={async (v) => {
                  if (!v) return;
                  try {
                    const res = await api.get<MemberConfigResponse>(
                      `/organizations/members/${v}/config`,
                    );
                    setConfig({ ...EMPTY_CONFIG, ...res.config });
                    notifications.show({
                      title: t('app.copied'),
                      message: t('webSettings.templates.copiedBody', { name: members.find((m) => m.id === v)?.name ?? '' }),
                      color: 'success',
                    });
                  } catch (e) {
                    fail(e as Error);
                  }
                }}
              />
            </Group>
          </Card>

          {!isNew ? (
            <Card withBorder radius="md" padding="lg">
              <Group justify="space-between" mb="sm">
                <Text fw={700}>{t('webSettings.templates.following', { n: following.length })}</Text>
                <Button size="xs" variant="light" onClick={() => setApplyOpen(true)}>
{t('webSettings.templates.applyTo')}                </Button>
              </Group>
              {following.length ? (
                <Group gap={6}>
                  {following.map((m) => (
                    <Badge
                      key={m.id}
                      variant="light"
                      component={Link}
                      href={`/dashboard/team/${m.id}`}
                      style={{ cursor: 'pointer' }}
                      color={m.customized?.length ? 'caution' : 'primary'}
                    >
                      {m.name}
                      {m.customized?.length ? ` · ${t('webSettings.team.nChanged', { n: m.customized.length })}` : ''}
                    </Badge>
                  ))}
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  {t('webSettings.autoPool.nobody')}
                </Text>
              )}
            </Card>
          ) : null}

          </>
          ) : (
          <MemberConfigForm
            section={tab}
            config={config}
            onChange={(patch) => setConfig((c) => ({ ...c, ...patch }))}
            role={null}
            resolved={preview?.resolved}
            catalogue={preview?.catalogue}
            access={preview?.access}
            canEditSections
            canEditUploads={isOwner || isAdmin}
            canEditGate={isOwner}
            canEditApp={isOwner || isAdmin}
          />
          )}

          {!isNew && tab === 'profile' ? (
            <Group>
              <Button
                variant="subtle"
                color="danger"
                leftSection={<IconTrash size={14} />}
                loading={remove.isPending}
                onClick={async () => {
                  if (await askConfirm(t('webSettings.templates.confirmDelete'), { danger: true })) remove.mutate();
                }}
              >
{t('webSettings.templates.delete')}              </Button>
            </Group>
          ) : null}
        </Stack>

        <Box className="vq-member-preview">
          <Card withBorder radius="md" padding="lg">
            <Group justify="space-between" mb="md" wrap="nowrap">
              <Text fw={700}>{t(tab === 'cards' ? 'webSettings.setup.theirCards' : 'webSettings.templates.theirPhone')}</Text>
              <SegmentedControl
                size="xs"
                value={previewRole}
                onChange={setPreviewRole}
                data={[
                  { value: 'agent', label: t('webSettings.role.agent') },
                  { value: 'manager', label: t('webSettings.role.manager') },
                ]}
              />
            </Group>
            <CardPreviewSide
              mode={tab === 'cards' ? 'cards' : 'phone'}
              config={config}
              resolved={preview?.resolved}
              catalogue={preview?.catalogue}
              phone={
                <PhonePreview preview={preview?.preview} resolved={preview?.resolved} loading={isFetching} name={name || t('webSettings.team.colMember')} />
              }
            />
          </Card>
        </Box>
      </Box>
      </CardPreviewProvider>

      <Paper className="vq-save-bar" withBorder shadow="lg" radius="md" p="sm">
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" truncate>
            {isNew
              ? t('webSettings.templates.barNew')
              : t('webSettings.templates.barEdit', { n: following.length })}
          </Text>
          <Button loading={save.isPending} disabled={!name.trim() || !!configProblem(config)} onClick={() => save.mutate()}>
            {isNew ? t('webSettings.templates.create') : t('webSettings.templates.save')}
          </Button>
        </Group>
      </Paper>

      <Modal opened={applyOpen} onClose={() => setApplyOpen(false)} title={t('webSettings.templates.applyTo')}>
        <Stack>
          <Text size="sm" c="dimmed">
            {t('webSettings.templates.applyHelp')}
          </Text>
          <MultiSelect
            searchable
            data={candidates}
            value={applyIds}
            onChange={setApplyIds}
            placeholder={t('webSettings.templates.pickMembers')}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setApplyOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button loading={apply.isPending} disabled={!applyIds.length} onClick={() => apply.mutate()}>
              {t('webSettings.templates.apply')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Box>
  );
}
