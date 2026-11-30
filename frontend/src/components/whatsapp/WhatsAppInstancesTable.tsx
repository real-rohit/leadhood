import {
  Anchor,
  Badge,
  ActionIcon,
  Text,
  Menu,
  Select,
  Group,
  Switch,
  Modal,
  Button,
  Stack,
  Card,
  Box,
  SimpleGrid,
  Divider,
  Alert,
  Tooltip,
} from '@mantine/core';
import { whatsappProviderLabel } from '@/utils/whatsapp-provider-label';
import {
  IconDots,
  IconTrash,
  IconRobotFace,
  IconQrcode,
  IconEdit,
  IconUser,
  IconMessage,
  IconTemplate,
  IconHeartbeat,
  IconBrandWhatsapp,
  IconAlertTriangle,
} from '@tabler/icons-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useAuthStore } from '@/store/auth.store';
import api from '@/utils/api';
import { MetaNumberHealthModal, limitLabel, qualityColor, qualityLabel } from './MetaNumberHealthModal';
import { DoubletickTemplatesModal } from './DoubletickTemplatesModal';
import { useT } from '@/i18n/app';

function InfoBlock({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Box style={{ flex: 1, minWidth: 0 }}>
      <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={4}>
        {label}
      </Text>
      {children}
    </Box>
  );
}

export function WhatsAppInstancesTable({
  onReconnect,
  onEdit,
}: {
  onReconnect?: (instance: {
    id: string;
    providerInstanceId: string;
    name: string;
    provider: string;
  }) => void;
  onEdit?: (instance: any) => void;
}) {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const queryClient = useQueryClient();

  const [deleteModalOpened, setDeleteModalOpened] = useState(false);
  const [healthFor, setHealthFor] = useState<{ id: string; name: string } | null>(null);
  const [dtTemplatesFor, setDtTemplatesFor] = useState<{ id: string; name: string; provider?: string } | null>(null);
  const [selectedDeleteInstance, setSelectedDeleteInstance] = useState<any>(null);
  const [dependencies, setDependencies] = useState<{
    leadsCount: number;
    messagesCount: number;
  } | null>(null);
  const [isCheckingDependencies, setIsCheckingDependencies] = useState(false);
  const [targetInstanceId, setTargetInstanceId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [relinkTarget, setRelinkTarget] = useState<any>(null);

  // Deaf-number watchdog said "needs re-link": log out on the server, then show the QR.
  const relinkMutation = useMutation({
    mutationFn: (instance: any) =>
      api.post(`/organizations/${organizationId}/whatsapp-instances/${instance.id}/relink`),
    onSuccess: (_res, instance: any) => {
      setRelinkTarget(null);
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances', organizationId] });
      onReconnect?.({
        id: instance.id,
        providerInstanceId: instance.providerInstanceId,
        name: instance.name,
        provider: instance.provider,
      });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error?.response?.data?.message || t('webMore.whatsappSafety.relinkFailed'),
        color: 'danger',
      });
    },
  });

  const { data: instances = [], isLoading } = useQuery({
    queryKey: ['whatsapp-instances', organizationId],
    queryFn: async () => {
      return api.get<any[]>(`/organizations/${organizationId}/whatsapp-instances`);
    },
    enabled: !!organizationId,
  });

  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', organizationId],
    queryFn: async () => {
      return api.get<any[]>(`/organizations/members`);
    },
    enabled: !!organizationId,
  });

  const handleDeleteClick = async (instance: any) => {
    setSelectedDeleteInstance(instance);
    setIsCheckingDependencies(true);
    setTargetInstanceId(null);
    setDependencies(null);
    try {
      const data = await api.get<{ leadsCount: number; messagesCount: number }>(
        `/organizations/${organizationId}/whatsapp-instances/${instance.id}/dependencies`,
      );
      setDependencies(data);
      setDeleteModalOpened(true);
    } catch {
      notifications.show({
        title: t('app.failed'),
        message: t('webMore.whatsapp.depsFailed'),
        color: 'danger',
      });
    } finally {
      setIsCheckingDependencies(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedDeleteInstance) return;
    setIsDeleting(true);
    try {
      const queryParams = targetInstanceId ? `?migrateToId=${targetInstanceId}` : '';
      await api.delete(
        `/organizations/${organizationId}/whatsapp-instances/${selectedDeleteInstance.id}${queryParams}`,
      );
      notifications.show({
        title: t('app.done'),
        message: t('webMore.whatsapp.instanceDeleted'),
        color: 'success',
      });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setDeleteModalOpened(false);
    } catch (error: any) {
      notifications.show({
        title: t('app.failed'),
        message: error.response?.data?.message || t('webMore.whatsapp.instanceDeleteFailed'),
        color: 'danger',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const updateAiModeMutation = useMutation({
    mutationFn: async ({ id, aiMode }: { id: string; aiMode: string }) => {
      await api.patch(`/organizations/${organizationId}/whatsapp-instances/${id}/ai-mode`, {
        aiMode,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      notifications.show({ title: t('app.saved'), message: t('webMore.whatsapp.aiModeUpdated'), color: 'success' });
    },
    onError: () => {
      notifications.show({ title: t('app.failed'), message: t('webMore.whatsapp.aiModeFailed'), color: 'danger' });
    },
  });

  // "Status only" numbers: the CRM only posts WhatsApp Status, never reads or answers their chats.
  const [purposeTarget, setPurposeTarget] = useState<{ id: string; name: string; purpose: 'full' | 'status_only' } | null>(null);
  const updatePurposeMutation = useMutation({
    mutationFn: async ({ id, purpose }: { id: string; purpose: 'full' | 'status_only' }) =>
      api.patch<{ webhookUpdated?: boolean }>(`/organizations/${organizationId}/whatsapp-instances/${id}/purpose`, { purpose }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      setPurposeTarget(null);
      notifications.show({
        title: t('app.saved'),
        message: res?.webhookUpdated === false ? t('webMore.whatsapp.purposeSavedNoWebhook') : t('webMore.whatsapp.purposeSaved'),
        color: res?.webhookUpdated === false ? 'warning' : 'success',
      });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.failed'), message: error?.message || t('webMore.whatsapp.purposeFailed'), color: 'danger' });
    },
  });

  // Extract Only numbers: team-late backup reply override (null = follow the org setting).
  const updateTeamLateBackupMutation = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean | null }) => {
      await api.patch(`/organizations/${organizationId}/whatsapp-instances/${id}/team-late-backup`, {
        enabled,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      notifications.show({ title: t('app.saved'), message: t('webMore.whatsapp.teamLateBackupUpdated'), color: 'success' });
    },
    onError: () => {
      notifications.show({ title: t('app.failed'), message: t('webMore.whatsapp.teamLateBackupFailed'), color: 'danger' });
    },
  });

  const updateOwnerMutation = useMutation({
    mutationFn: async ({ id, ownedByUserId }: { id: string; ownedByUserId: string | null }) => {
      await api.patch(`/organizations/${organizationId}/whatsapp-instances/${id}/owner`, {
        ownedByUserId,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      notifications.show({ title: t('app.saved'), message: t('webMore.whatsapp.ownerUpdated'), color: 'success' });
    },
    onError: () => {
      notifications.show({ title: t('app.failed'), message: t('webMore.whatsapp.ownerFailed'), color: 'danger' });
    },
  });

  // Number roles (plan 9.3): sales / operations notifications (= default notifier) / OTP sender.
  const updateRolesMutation = useMutation({
    mutationFn: async ({
      id,
      roles,
    }: {
      id: string;
      roles: { sales?: boolean; operations?: boolean; otpSender?: boolean };
    }) => api.patch(`/organizations/${organizationId}/whatsapp-instances/${id}/roles`, roles),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      notifications.show({ title: t('app.saved'), message: t('webSuperAdminGate.roles.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error?.response?.data?.message || t('webSuperAdminGate.roles.failed'),
        color: 'danger',
      });
    },
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'CONNECTED':
        return <Badge color="success">{t('webMore.whatsapp.stConnected')}</Badge>;
      case 'CONNECTING':
        return <Badge color="caution">{t('webMore.whatsapp.stConnecting')}</Badge>;
      case 'DISCONNECTED':
        return <Badge color="danger">{t('webMore.whatsapp.stDisconnected')}</Badge>;
      case 'QR_REQUIRED':
        return <Badge color="info">{t('webMore.whatsapp.stQrRequired')}</Badge>;
      default:
        return <Badge color="neutral">{status}</Badge>;
    }
  };

  const getProviderBadge = (provider: string) => (
    <Badge
      color={provider === 'doubletick' ? 'primary' : provider === 'meta_cloud' ? 'success' : 'info'}
      variant="light"
    >
      {whatsappProviderLabel(provider)}
    </Badge>
  );

  if (isLoading) return <Text>{t('app.loading')}</Text>;
  if (instances.length === 0) {
    return (
      <Card withBorder padding="xl" radius="md">
        <Text c="dimmed" ta="center">
          {t('webMore.whatsapp.noneConnected')}
        </Text>
      </Card>
    );
  }

  return (
    <>
      <Stack gap="md">
        {instances.map((instance: any) => (
          <Card key={instance.id} withBorder padding="md" radius="md">
            <Group justify="space-between" align="flex-start" wrap="nowrap" mb="sm">
              <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                <Group gap="xs" wrap="wrap">
                  <Text fw={700} size="lg" truncate>
                    {instance.name}
                  </Text>
                  {getProviderBadge(instance.provider)}
                  {getStatusBadge(instance.status)}
                  {instance.status === 'CONNECTED' && (instance.ackHealth === 'deaf' || instance.ackHealth === 'needs_relink') && (
                    <Tooltip
                      multiline
                      w={280}
                      label={instance.ackHealth === 'deaf' ? t('webMore.whatsappSafety.deafTip') : t('webMore.whatsappSafety.relinkTip')}
                    >
                      <Badge color="danger" variant="filled" leftSection={<IconAlertTriangle size={12} />}>
                        {instance.ackHealth === 'deaf' ? t('webMore.whatsappSafety.deafBadge') : t('webMore.whatsappSafety.relinkBadge')}
                      </Badge>
                    </Tooltip>
                  )}
                  {instance.status !== 'CONNECTED' && instance.metadata?.wrongNumber && (
                    <Badge color="danger" variant="filled" leftSection={<IconAlertTriangle size={12} />}>
                      {t('webMore.whatsappSafety.wrongNumberBadge')}
                    </Badge>
                  )}
                  {instance.purpose === 'status_only' && (
                    <Badge color="info" variant="light" leftSection={<IconBrandWhatsapp size={12} />}>
                      {t('webMore.whatsapp.statusOnlyBadge')}
                    </Badge>
                  )}
                  {instance.purpose !== 'status_only' && instance.followupsEnabled === false && (
                    <Badge color="warning" variant="light">
                      {t('webMore.whatsapp.followupsOff')}
                    </Badge>
                  )}
                </Group>
                <Text size="sm" c="dimmed">
                  {instance.phoneNumber || t('webMore.whatsapp.noPhone')}
                </Text>
              </Stack>
              <Menu position="bottom-end" shadow="sm">
                <Menu.Target>
                  <ActionIcon variant="subtle" color="neutral" aria-label={t('webMore.whatsapp.instanceActions')}>
                    <IconDots size={16} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {instance.status !== 'CONNECTED' && (
                    <Menu.Item
                      leftSection={<IconQrcode size={14} />}
                      onClick={() =>
                        onReconnect?.({
                          id: instance.id,
                          providerInstanceId: instance.providerInstanceId,
                          name: instance.name,
                          provider: instance.provider,
                        })
                      }
                    >
                      {t('webMore.whatsapp.reconnectShowQr')}
                    </Menu.Item>
                  )}
                  {instance.provider === 'evolution' && (
                    <Menu.Item
                      leftSection={<IconBrandWhatsapp size={14} />}
                      onClick={() =>
                        setPurposeTarget({
                          id: instance.id,
                          name: instance.name,
                          purpose: instance.purpose === 'status_only' ? 'full' : 'status_only',
                        })
                      }
                    >
                      {instance.purpose === 'status_only' ? t('webMore.whatsapp.makeFull') : t('webMore.whatsapp.makeStatusOnly')}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    leftSection={<IconEdit size={14} />}
                    onClick={() => onEdit?.(instance)}
                  >
                    {t('app.edit')}
                  </Menu.Item>
                  <Menu.Item
                    color="danger"
                    leftSection={<IconTrash size={14} />}
                    onClick={() => handleDeleteClick(instance)}
                    disabled={isCheckingDependencies}
                  >
                    {t('app.delete')}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>

            {instance.purpose === 'status_only' && (
              <Text size="sm" c="dimmed" mb="md">
                {t('webMore.whatsapp.statusOnlyInfo')}
              </Text>
            )}
            {instance.purpose !== 'status_only' && (
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mb="md">
              <InfoBlock label={t('webMore.whatsapp.aiMode')}>
                <Select
                  data={[
                    { value: 'active', label: t('webMore.whatsapp.aiActive') },
                    { value: 'passive', label: t('webMore.whatsapp.aiPassive') },
                    { value: 'disabled', label: t('webMore.whatsapp.aiDisabled') },
                  ]}
                  value={instance.aiMode || 'active'}
                  onChange={(val) => {
                    if (val) updateAiModeMutation.mutate({ id: instance.id, aiMode: val });
                  }}
                  size="xs"
                  leftSection={<IconRobotFace size={14} />}
                  disabled={updateAiModeMutation.isPending}
                />
                {instance.aiMode === 'passive' && (
                  <Select
                    mt="xs"
                    size="xs"
                    label={t('webMore.whatsapp.teamLateBackup')}
                    description={t('webMore.whatsapp.teamLateBackupDesc')}
                    data={[
                      { value: 'default', label: t('webMore.whatsapp.teamLateBackupDefault') },
                      { value: 'on', label: t('webMore.whatsapp.teamLateBackupOn') },
                      { value: 'off', label: t('webMore.whatsapp.teamLateBackupOff') },
                    ]}
                    value={
                      typeof instance.metadata?.teamLateTakeoverOnPassive === 'boolean'
                        ? instance.metadata.teamLateTakeoverOnPassive
                          ? 'on'
                          : 'off'
                        : 'default'
                    }
                    onChange={(val) => {
                      if (!val) return;
                      updateTeamLateBackupMutation.mutate({
                        id: instance.id,
                        enabled: val === 'default' ? null : val === 'on',
                      });
                    }}
                    disabled={updateTeamLateBackupMutation.isPending}
                  />
                )}
              </InfoBlock>

              <InfoBlock label={t('webMore.whatsapp.instanceOwner')}>
                <Select
                  data={members.map((member: any) => ({ value: member.id, label: member.name }))}
                  value={instance.ownedByUserId}
                  onChange={(val) => {
                    updateOwnerMutation.mutate({ id: instance.id, ownedByUserId: val });
                  }}
                  size="xs"
                  clearable
                  placeholder={t('webMore.whatsapp.noOwner')}
                  leftSection={<IconUser size={14} />}
                  disabled={updateOwnerMutation.isPending}
                />
              </InfoBlock>

              <InfoBlock label={t('webSuperAdminGate.roles.title')}>
                <Stack gap={4} mt={4}>
                  <Switch
                    size="xs"
                    label={t('webSuperAdminGate.roles.sales')}
                    checked={instance.isSalesNumber !== false}
                    onChange={(event) =>
                      updateRolesMutation.mutate({ id: instance.id, roles: { sales: event.currentTarget.checked } })
                    }
                    disabled={updateRolesMutation.isPending}
                  />
                  <Switch
                    size="xs"
                    label={t('webSuperAdminGate.roles.operations')}
                    checked={instance.isDefaultAgentNotifier || false}
                    onChange={(event) =>
                      updateRolesMutation.mutate({ id: instance.id, roles: { operations: event.currentTarget.checked } })
                    }
                    disabled={updateRolesMutation.isPending}
                  />
                  <Switch
                    size="xs"
                    label={t('webSuperAdminGate.roles.otpSender')}
                    checked={instance.isOtpSender || false}
                    onChange={(event) =>
                      updateRolesMutation.mutate({ id: instance.id, roles: { otpSender: event.currentTarget.checked } })
                    }
                    disabled={updateRolesMutation.isPending}
                  />
                  <Text size="xs" c="dimmed">
                    {t('webSuperAdminGate.roles.help')}
                  </Text>
                </Stack>
              </InfoBlock>
            </SimpleGrid>
            )}

            <Divider my="sm" />

            <Group gap="sm" wrap="wrap">
              <IconMessage size={16} />
              <Text size="sm">
                {t('webMore.whatsapp.autoFollowupsState', {
                  state: instance.followupsEnabled !== false ? t('webMore.whatsapp.on') : t('webMore.whatsapp.off'),
                })}
              </Text>
              <Anchor href="/dashboard/ai-orchestration?tab=followups" size="sm">
                {t('webMore.whatsapp.sendLimitsLink')}
              </Anchor>
            </Group>

            {instance.status === 'CONNECTED' && (instance.ackHealth === 'deaf' || instance.ackHealth === 'needs_relink') && (
              <Alert color="danger" variant="light" mt="sm" icon={<IconAlertTriangle size={16} />}
                title={instance.ackHealth === 'deaf' ? t('webMore.whatsappSafety.deafTitle') : t('webMore.whatsappSafety.relinkTitle')}>
                <Stack gap="xs">
                  <Text size="sm">
                    {instance.ackHealth === 'deaf' ? t('webMore.whatsappSafety.deafBody') : t('webMore.whatsappSafety.relinkBody')}
                  </Text>
                  {instance.ackHealth === 'needs_relink' && instance.provider === 'evolution' && (
                    <Group>
                      <Button size="xs" color="danger" leftSection={<IconQrcode size={14} />} onClick={() => setRelinkTarget(instance)}>
                        {t('webMore.whatsappSafety.relinkButton')}
                      </Button>
                    </Group>
                  )}
                </Stack>
              </Alert>
            )}

            {instance.status !== 'CONNECTED' && instance.metadata?.wrongNumber && (
              <Alert color="danger" variant="light" mt="sm" icon={<IconAlertTriangle size={16} />}
                title={t('webMore.whatsappSafety.wrongNumberTitle')}>
                <Text size="sm">
                  {t('webMore.whatsappSafety.wrongNumberBody', {
                    linked: `+${instance.metadata.wrongNumber.linked}`,
                    expected: `+${instance.metadata.wrongNumber.expected}`,
                  })}
                </Text>
              </Alert>
            )}

            <Divider mb="sm" mt="md" />

            <Group gap="xs" wrap="wrap">
              {instance.status !== 'CONNECTED' && (
                <Button
                  size="xs"
                  variant="light"
                  color="primary"
                  leftSection={<IconQrcode size={14} />}
                  onClick={() =>
                    onReconnect?.({
                      id: instance.id,
                      providerInstanceId: instance.providerInstanceId,
                      name: instance.name,
                      provider: instance.provider,
                    })
                  }
                >
                  {t('webMore.whatsapp.reconnect')}
                </Button>
              )}
              {(instance.provider === 'doubletick' || instance.provider === 'meta_cloud') && (
                <Button
                  size="xs"
                  variant="light"
                  color="success"
                  leftSection={<IconTemplate size={14} />}
                  onClick={() => setDtTemplatesFor({ id: instance.id, name: instance.name, provider: instance.provider })}
                >
                  {t('webMore.whatsapp.templates')}
                </Button>
              )}
              {instance.provider === 'meta_cloud' && (
                <Button
                  size="xs"
                  variant="light"
                  color={qualityColor(instance.health?.qualityRating)}
                  leftSection={<IconHeartbeat size={14} />}
                  onClick={() => setHealthFor({ id: instance.id, name: instance.name })}
                >
                  {t('webWaCloud.health.button')}
                </Button>
              )}
              {instance.provider === 'meta_cloud' && instance.health?.qualityRating && (
                <Badge variant="light" color={qualityColor(instance.health.qualityRating)}>
                  {t('webWaCloud.health.qualityShort', { rating: qualityLabel(t, instance.health.qualityRating) })}
                </Badge>
              )}
              {instance.provider === 'meta_cloud' && limitLabel(instance.health?.messagingLimitTier) && (
                <Badge variant="light" color="neutral">
                  {t('webWaCloud.health.limitShort', { limit: limitLabel(instance.health?.messagingLimitTier) || '' })}
                </Badge>
              )}
              {instance.provider === 'evolution' && (
                <Button
                  size="xs"
                  variant="light"
                  color={instance.purpose === 'status_only' ? 'neutral' : 'info'}
                  leftSection={<IconBrandWhatsapp size={14} />}
                  onClick={() =>
                    setPurposeTarget({
                      id: instance.id,
                      name: instance.name,
                      purpose: instance.purpose === 'status_only' ? 'full' : 'status_only',
                    })
                  }
                >
                  {instance.purpose === 'status_only' ? t('webMore.whatsapp.makeFull') : t('webMore.whatsapp.makeStatusOnly')}
                </Button>
              )}
              <Button
                size="xs"
                variant="light"
                leftSection={<IconEdit size={14} />}
                onClick={() => onEdit?.(instance)}
              >
                {t('app.edit')}
              </Button>
              <Button
                size="xs"
                variant="light"
                color="danger"
                leftSection={<IconTrash size={14} />}
                onClick={() => handleDeleteClick(instance)}
                loading={isCheckingDependencies}
              >
                {t('app.delete')}
              </Button>
            </Group>
          </Card>
        ))}
      </Stack>

      <Modal
        opened={deleteModalOpened}
        onClose={() => setDeleteModalOpened(false)}
        title={<Text fw={600}>{t('webMore.whatsapp.deleteTitle')}</Text>}
        centered
      >
        <Stack gap="md">
          {dependencies && (dependencies.leadsCount > 0 || dependencies.messagesCount > 0) ? (
            <>
              <Text size="sm" c="danger" fw={500}>
                {t('webMore.whatsapp.hasConnections')}
              </Text>
              <Stack
                gap="xs"
                style={{
                  background: 'var(--color-bg-subtle)',
                  padding: '12px',
                  borderRadius: '6px',
                  border: '1px solid var(--color-border-default)',
                }}
              >
                <Text size="xs" fw={500}>
                  • {t('webMore.whatsapp.connectedLeads', { n: dependencies.leadsCount })}
                </Text>
                <Text size="xs" fw={500}>
                  • {t('webMore.whatsapp.connectedMessages', { n: dependencies.messagesCount })}
                </Text>
              </Stack>

              <Text size="xs" c="dimmed">
                {t('webMore.whatsapp.migrateHelp')}
              </Text>

              <Select
                label={t('webMore.whatsapp.migrateTo')}
                placeholder={t('webMore.whatsapp.selectActive')}
                data={instances
                  .filter(
                    (inst: any) =>
                      inst.id !== selectedDeleteInstance?.id && inst.status === 'CONNECTED',
                  )
                  .map((inst: any) => ({ value: inst.id, label: inst.name }))}
                value={targetInstanceId}
                onChange={setTargetInstanceId}
                required
              />

              <Group justify="flex-end" mt="md">
                <Button variant="default" onClick={() => setDeleteModalOpened(false)} size="sm">
                  {t('app.cancel')}
                </Button>
                <Button
                  color="danger"
                  onClick={handleConfirmDelete}
                  loading={isDeleting}
                  disabled={!targetInstanceId}
                  size="sm"
                >
                  {t('webMore.whatsapp.migrateDelete')}
                </Button>
              </Group>
            </>
          ) : (
            <>
              <Text size="sm">
                {t('webMore.whatsapp.deleteConfirm', { name: selectedDeleteInstance?.name })}
              </Text>
              <Group justify="flex-end" mt="md">
                <Button variant="default" onClick={() => setDeleteModalOpened(false)} size="sm">
                  {t('app.cancel')}
                </Button>
                <Button color="danger" onClick={handleConfirmDelete} loading={isDeleting} size="sm">
                  {t('app.delete')}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Modal>
      <MetaNumberHealthModal
        instance={healthFor}
        canManage={userProfile?.role !== 'agent'}
        onClose={() => setHealthFor(null)}
      />
      <DoubletickTemplatesModal instance={dtTemplatesFor} onClose={() => setDtTemplatesFor(null)} />
      <Modal
        opened={!!purposeTarget}
        onClose={() => setPurposeTarget(null)}
        title={purposeTarget?.purpose === 'status_only' ? t('webMore.whatsapp.makeStatusOnly') : t('webMore.whatsapp.makeFull')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {purposeTarget?.purpose === 'status_only'
              ? t('webMore.whatsapp.makeStatusOnlyConfirm', { name: purposeTarget?.name ?? '' })
              : t('webMore.whatsapp.makeFullConfirm', { name: purposeTarget?.name ?? '' })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPurposeTarget(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={updatePurposeMutation.isPending}
              onClick={() => purposeTarget && updatePurposeMutation.mutate({ id: purposeTarget.id, purpose: purposeTarget.purpose })}
            >
              {t('webMore.whatsapp.purposeConfirmBtn')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={!!relinkTarget} onClose={() => setRelinkTarget(null)} title={t('webMore.whatsappSafety.relinkConfirmTitle')}>
        <Stack>
          <Text size="sm">{t('webMore.whatsappSafety.relinkConfirmBody')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRelinkTarget(null)}>{t('app.cancel')}</Button>
            <Button color="danger" loading={relinkMutation.isPending} onClick={() => relinkTarget && relinkMutation.mutate(relinkTarget)}>
              {t('webMore.whatsappSafety.relinkButton')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
