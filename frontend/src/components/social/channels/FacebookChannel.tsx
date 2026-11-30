'use client';
import { askConfirm } from '@/components/common/ConfirmHost';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';

import { env } from '@/config/env.config';
import { useState, useEffect, useRef } from 'react';
import {
  Anchor,
  Title,
  Text,
  Paper,
  TextInput,
  Button,
  Stack,
  Group,
  Badge,
  Code,
  CopyButton,
  ActionIcon,
  Tooltip,
  Alert,
  Select,
  Table,
  Modal,
  Menu,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconCopy,
  IconCheck,
  IconBrandFacebook,
  IconInfoCircle,
  IconDots,
  IconTrash,
  IconRobotFace,
  IconPlus,
  IconKey,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export function FacebookChannel() {
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const { t } = useT();

  const [loading, setLoading] = useState(true);
  const [instances, setInstances] = useState<any[]>([]);
  const [webhookUrl, setWebhookUrl] = useState<string>('');

  const [modalOpened, setModalOpened] = useState(false);
  const [selectedInstance, setSelectedInstance] = useState<any>(null);
  // Form validators are created once, so they read the edited instance from a ref.
  const selectedRef = useRef<any>(null);
  const [webhookModalOpened, setWebhookModalOpened] = useState(false);

  const form = useForm({
    initialValues: {
      name: '',
      appId: '',
      appSecret: '',
      pageId: '',
      pageAccessToken: '',
    },
    validate: {
      name: (val) => (val ? null : t('webSettings.messenger.nameReq')),
      pageId: (val) => (val ? null : t('webSettings.messenger.pageIdReq')),
      // Secrets come back masked; blank on save keeps the token saved for that page.
      pageAccessToken: (val, values) =>
        val ||
        (selectedRef.current?.hasAccessToken &&
          selectedRef.current?.pageId === values.pageId)
          ? null
          : t('webSettings.messenger.tokenReq'),
    },
  });

  const fetchInstances = async () => {
    if (!organizationId) return;
    try {
      setLoading(true);
      const instancesData = await api.get<any[]>(
        `/organizations/${organizationId}/messenger-instances`,
      );
      if (instancesData) setInstances(instancesData);
    } catch (error) {
      console.error('Failed to fetch Messenger settings', error);
      notifications.show({
        title: t('app.failed'),
        message: t('webSettings.messenger.loadFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Generate Webhook URL
    if (typeof window !== 'undefined') {
      const envWebhook = process.env.NEXT_PUBLIC_WEBHOOK_URL;
      if (envWebhook) {
        setWebhookUrl(`${envWebhook}/messenger`);
      } else {
        const origin = window.location.origin;
        const baseUrl =
          env.NEXT_PUBLIC_API_URL || origin.replace('3000', '4000');
        setWebhookUrl(`${baseUrl}/webhooks/messenger`);
      }
    }

    if (organizationId) {
      fetchInstances();
    }
  }, [organizationId]);

  const handleSave = async (values: typeof form.values) => {
    try {
      await api.post(
        `/organizations/${organizationId}/messenger-instances`,
        values,
      );
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.messenger.saved'),
        color: 'success',
      });
      setModalOpened(false);
      form.reset();
      fetchInstances();
    } catch (error: any) {
      notifications.show({
        title: t('app.notSaved'),
        message: error.response?.data?.message || t('webSettings.messenger.saveFailed'),
        color: 'danger',
      });
    }
  };

  const handleAddClick = () => {
    setSelectedInstance(null);
    selectedRef.current = null;
    form.reset();
    setModalOpened(true);
  };

  const handleEditClick = (instance: any) => {
    setSelectedInstance(instance);
    selectedRef.current = instance;
    form.setValues({
      name: instance.name || '',
      appId: instance.appId || '',
      appSecret: '',
      pageId: instance.pageId || '',
      pageAccessToken: '',
    });
    setModalOpened(true);
  };

  const handleDeleteClick = async (id: string) => {
    if (!(await askConfirm(t('webSettings.messenger.confirmDelete'), { danger: true })))
      return;
    try {
      await api.delete(
        `/organizations/${organizationId}/messenger-instances/${id}`,
      );
      notifications.show({
        title: t('app.done'),
        message: t('webSettings.messenger.deleted'),
        color: 'success',
      });
      fetchInstances();
    } catch {
      notifications.show({
        title: t('app.failed'),
        message: t('webSettings.messenger.deleteFailed'),
        color: 'danger',
      });
    }
  };

  const handleAiModeChange = async (id: string, val: string | null) => {
    if (!val) return;
    try {
      await api.patch(
        `/organizations/${organizationId}/messenger-instances/${id}/ai-mode`,
        { aiMode: val },
      );
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.messenger.aiModeSaved'),
        color: 'success',
      });
      fetchInstances();
    } catch {
      notifications.show({
        title: t('app.failed'),
        message: t('webSettings.messenger.aiModeFailed'),
        color: 'danger',
      });
    }
  };

  const handleWebhookClick = (instance: any) => {
    setSelectedInstance(instance);
    setWebhookModalOpened(true);
  };

  const handleRotateVerifyToken = async (id: string) => {
    try {
      const res: any = await api.post(
        `/organizations/${organizationId}/messenger-instances/${id}/generate-verify-token`,
      );
      if (res && res[0]) {
        if (selectedInstance && selectedInstance.id === id) {
          setSelectedInstance(res[0]);
        }
        notifications.show({
          title: t('app.done'),
          message: t('webSettings.messenger.tokenNew'),
          color: 'success',
        });
        fetchInstances();
      }
    } catch {
      notifications.show({
        title: t('app.failed'),
        message: t('webSettings.messenger.tokenFailed'),
        color: 'danger',
      });
    }
  };

  if (loading) {
    return <Text>{t('app.loading')}</Text>;
  }

  return (
    <Stack gap="xl" maw={1000}>
      <Group justify="space-between" align="center">
        <div>
          <Group mb="xs" gap="xs">
            <IconBrandFacebook size={32} color="var(--color-brand-facebook)" />
            <Title order={3}>Facebook Messenger</Title>
          </Group>
          <Text c="dimmed">
{t('webSettings.messenger.subtitle')}          </Text>
        </div>
        <Group gap="xs">
          <DoItWithAgentButton size="sm" playbooks={['ig_fb_page', 'fb_feed_guide']} />
          <Button leftSection={<IconPlus size={16} />} onClick={handleAddClick}>
{t('webSettings.messenger.connect')}          </Button>
        </Group>
      </Group>

      {instances.length === 0 ? (
        <Paper withBorder p="xl" radius="md" style={{ textAlign: 'center' }}>
          <IconBrandFacebook size={48} color="var(--mantine-color-neutral-3)" style={{ marginBottom: 12 }} />
          <Text fw={500} c="dimmed">{t('webSettings.messenger.empty')}</Text>
          <Text size="sm" c="dimmed" mb="md">
{t('webSettings.messenger.emptyHelp')}          </Text>
          <Button variant="outline" onClick={handleAddClick}>
{t('webSettings.messenger.connectFirst')}          </Button>
        </Paper>
      ) : (
        <Paper withBorder radius="md">
          <Table verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('app.name')}</Table.Th>
                <Table.Th>Page ID</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th>{t('webSettings.messenger.aiMode')}</Table.Th>
                <Table.Th>{t('webSettings.messenger.actions')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {instances.map((inst) => (
                <Table.Tr key={inst.id}>
                  <Table.Td fw={500}>{inst.name}</Table.Td>
                  <Table.Td>
                    <Code>{inst.pageId}</Code>
                  </Table.Td>
                  <Table.Td>
                    <Badge
                      color={inst.status === 'CONNECTED' ? 'success' : 'danger'}
                      variant="light"
                    >
                      {inst.status === 'CONNECTED' ? t('webSettings.messenger.connected') : inst.status}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Select
                      data={[
                        { value: 'active', label: t('webSettings.messenger.modeActive') },
                        { value: 'passive', label: t('webSettings.messenger.modePassive') },
                        { value: 'disabled', label: t('webSettings.messenger.modeOff') },
                      ]}
                      value={inst.aiMode || 'active'}
                      onChange={(val) => handleAiModeChange(inst.id, val)}
                      size="xs"
                      w={170}
                      leftSection={<IconRobotFace size={14} />}
                    />
                  </Table.Td>
                  <Table.Td>
                    <Menu position="bottom-end" shadow="sm">
                      <Menu.Target>
                        <ActionIcon variant="subtle" color="neutral">
                          <IconDots size={16} />
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          leftSection={<IconKey size={14} />}
                          onClick={() => handleWebhookClick(inst)}
                        >
{t('webSettings.messenger.webhookInfo')}                        </Menu.Item>
                        <Menu.Item
                          leftSection={<IconDots size={14} />}
                          onClick={() => handleEditClick(inst)}
                        >
{t('webSettings.messenger.editCreds')}                        </Menu.Item>
                        <Menu.Item
                          color="danger"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => handleDeleteClick(inst.id)}
                        >
                          {t('app.delete')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}

      {instances.length > 0 && (
        <Paper withBorder p="md" radius="md">
          <Title order={4}>{t('webSettings.messenger.autoFu')}</Title>
          <Text size="sm" c="dimmed">
              {t('webSettings.messenger.autoFuBody', { on: instances.filter((i) => i.followupsEnabled !== false).length, total: instances.length })}{' '}
              <Anchor href="/dashboard/ai-orchestration?tab=followups" size="sm">
                {t('webSettings.messenger.autoFuLink')}
              </Anchor>
              .
            </Text>
        </Paper>
      )}

      {/* Add / Edit Connection Modal */}
      <Modal
        opened={modalOpened}
        onClose={() => setModalOpened(false)}
        title={
          <Text fw={600}>{selectedInstance ? t('webSettings.messenger.editCreds') : t('webSettings.messenger.connectFb')}</Text>
        }
        size="md"
      >
        <form onSubmit={form.onSubmit(handleSave)}>
          <Stack gap="md">
            <Alert icon={<IconInfoCircle size={16} />} color="info">
{t('webSettings.messenger.setupHelp')}            </Alert>

            <TextInput
              label={t('webSettings.messenger.intName')}
              placeholder={t('webSettings.messenger.intNamePh')}
              required
              {...form.getInputProps('name')}
            />

            <TextInput
              label={t('webSettings.messenger.appId')}
              placeholder={t('webSettings.messenger.appIdPh')}
              {...form.getInputProps('appId')}
            />

            <TextInput
              label={t('webSettings.messenger.appSecret')}
              type="password"
              placeholder={
                selectedInstance?.hasAppSecret
                  ? t('webSettings.messenger.secretSaved', { hint: selectedInstance.appSecret })
                  : t('webSettings.messenger.appSecretPh')
              }
              {...form.getInputProps('appSecret')}
            />

            <TextInput
              label={t('webSettings.messenger.pageId')}
              placeholder={t('webSettings.messenger.pageIdPh')}
              required
              {...form.getInputProps('pageId')}
            />

            <TextInput
              label={t('webSettings.messenger.token')}
              description={t('webSettings.messenger.tokenHelp')}
              type="password"
              required={!selectedInstance?.hasAccessToken}
              placeholder={
                selectedInstance?.hasAccessToken
                  ? t('webSettings.messenger.secretSaved', { hint: selectedInstance.pageAccessToken })
                  : undefined
              }
              {...form.getInputProps('pageAccessToken')}
            />

            <Group justify="flex-end" mt="md">
              <Button variant="subtle" onClick={() => setModalOpened(false)}>
                {t('app.cancel')}
              </Button>
              <Button type="submit">{t('webSettings.escalations.save')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      {/* Webhook Modal */}
      <Modal
        opened={webhookModalOpened}
        onClose={() => setWebhookModalOpened(false)}
        title={<Text fw={600}>{t('webSettings.messenger.webhookTitle')}</Text>}
        size="md"
      >
        {selectedInstance && (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
{t('webSettings.messenger.webhookHelp')}            </Text>

            <div>
              <Text fw={500} size="sm" mb={4}>{t('webSettings.messenger.callback')}</Text>
              <Group gap="xs">
                <Code block style={{ flex: 1 }}>{webhookUrl}</Code>
                <CopyButton value={webhookUrl} timeout={2000}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? t('app.copied') : t('app.copy')} withArrow position="right">
                      <ActionIcon color={copied ? 'primary' : 'neutral'} onClick={copy} variant="subtle">
                        {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
            </div>

            <div>
              <Text fw={500} size="sm" mb={4}>{t('webSettings.messenger.verify')}</Text>
              <Group gap="xs">
                <Code block style={{ flex: 1 }}>{selectedInstance.verifyToken}</Code>
                <CopyButton value={selectedInstance.verifyToken} timeout={2000}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? t('app.copied') : t('app.copy')} withArrow position="right">
                      <ActionIcon color={copied ? 'primary' : 'neutral'} onClick={copy} variant="subtle">
                        {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>
            </div>

            <Group mt="xs" justify="space-between">
              <Button
                variant="light"
                size="xs"
                onClick={() => handleRotateVerifyToken(selectedInstance.id)}
              >
{t('webSettings.messenger.rotate')}              </Button>
              <Button variant="subtle" size="xs" onClick={() => setWebhookModalOpened(false)}>
                {t('app.close')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
