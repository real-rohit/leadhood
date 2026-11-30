'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState, useEffect } from 'react';
import {
  Title,
  Text,
  Stack,
  Card,
  Button,
  Group,
  Badge,
  Modal,
  TextInput,
  Textarea,
  Switch,
  ActionIcon,
  Table,
  Loader,
  Center,
  Tabs,
  SimpleGrid,
  ThemeIcon,
  Alert,
  NumberInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconPlus,
  IconTrash,
  IconEdit,
  IconChecklist,
  IconUpload,
  IconTags,
  IconActivity,
  IconMessage,
  IconInfoCircle,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

type VocabTab = 'segments' | 'intents' | 'statuses';

type TabHelp = { title: string; body: string; labelExample: string; slugExample: string; descExample: string };

const tabHelpFor = (t: AppT, tab: VocabTab): TabHelp => {
  if (tab === 'intents') {
    return {
      title: t('webAi.vocab.intentsTitle'),
      body: t('webAi.vocab.intentsBody'),
      labelExample: t('webAi.vocab.intentsLabelEx'),
      slugExample: 'e.g. pricing_inquiry',
      descExample: t('webAi.vocab.intentsDescEx'),
    };
  }
  if (tab === 'statuses') {
    return {
      title: t('webAi.vocab.statusesTitle'),
      body: t('webAi.vocab.statusesBody'),
      labelExample: t('webAi.vocab.statusesLabelEx'),
      slugExample: 'e.g. waiting_customer',
      descExample: t('webAi.vocab.statusesDescEx'),
    };
  }
  return {
    title: t('webAi.vocab.segmentsTitle'),
    body: t('webAi.vocab.segmentsBody'),
    labelExample: t('webAi.vocab.segmentsLabelEx'),
    slugExample: 'e.g. home_buyer',
    descExample: t('webAi.vocab.segmentsDescEx'),
  };
};

/**
 * Nurture vocabulary — segments (customer types), intents and engagement statuses the classifier
 * uses. In AI Orchestration the segments are edited in the Customer Types tab (§10bb), so that tab
 * passes `hideSegments` and this shows intents + engagement statuses only.
 */
export function NurtureVocabulary({ hideSegments = false }: { hideSegments?: boolean }) {
  const { t } = useT();
  const [activeTab, setActiveTab] = useState<string | null>(hideSegments ? 'intents' : 'segments');
  const tabKey = (activeTab || 'segments') as VocabTab;
  const tabHelp = tabHelpFor(t, tabKey);
  const typeLabel =
    activeTab === 'segments'
      ? t('webAi.vocab.segment')
      : activeTab === 'intents'
        ? t('webAi.vocab.intent')
        : t('webAi.vocab.status');
  const [segments, setSegments] = useState<any[]>([]);
  const [intents, setIntents] = useState<any[]>([]);
  const [statuses, setStatuses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpened, setModalOpened] = useState(false);
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [templateModalOpened, setTemplateModalOpened] = useState(false);

  const form = useForm({
    initialValues: {
      slug: '',
      label: '',
      description: '',
      isTerminal: false,
      isActive: true,
      sortOrder: 0,
    },
    validate: {
      slug: (val) =>
        editingItem || /^[a-z0-9_-]+$/.test(val)
          ? null
          : t('webAi.vocab.slugInvalid'),
      label: (val) => (val ? null : t('webAi.vocab.labelRequired')),
    },
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const [segRes, intRes, statRes] = await Promise.all([
        api.get('/v1/nurture/vocab/segments'),
        api.get('/v1/nurture/vocab/intents'),
        api.get('/v1/nurture/vocab/engagement-statuses'),
      ]);
      setSegments(segRes as any[]);
      setIntents(intRes as any[]);
      setStatuses(statRes as any[]);
    } catch (err) {
      notifications.show({
        title: t('app.loadFailed'),
        message: t('webAi.vocab.fetchFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const openCreateModal = () => {
    setEditingItem(null);
    form.reset();
    setModalOpened(true);
  };

  const openEditModal = (item: any) => {
    setEditingItem(item);
    form.setValues({
      slug: item.slug || '',
      label: item.label || '',
      description: item.description || '',
      isTerminal: !!item.isTerminal,
      isActive: item.isActive !== false,
      sortOrder: item.sortOrder ?? 0,
    });
    setModalOpened(true);
  };

  const handleSave = async (values: typeof form.values) => {
    try {
      if (editingItem) {
        const patch = {
          label: values.label,
          description: values.description,
          isActive: values.isActive,
          sortOrder: values.sortOrder,
          ...(activeTab === 'statuses' ? { isTerminal: values.isTerminal } : {}),
        };
        if (activeTab === 'segments') {
          await api.patch(`/v1/nurture/vocab/segments/${editingItem.id}`, patch);
        } else if (activeTab === 'intents') {
          await api.patch(`/v1/nurture/vocab/intents/${editingItem.id}`, patch);
        } else if (activeTab === 'statuses') {
          await api.patch(
            `/v1/nurture/vocab/engagement-statuses/${editingItem.id}`,
            patch,
          );
        }
        notifications.show({
          title: t('app.saved'),
          message: t('webAi.vocab.updated', { type: typeLabel }),
          color: 'success',
        });
      } else {
        if (activeTab === 'segments') {
          await api.post('/v1/nurture/vocab/segments', values);
        } else if (activeTab === 'intents') {
          await api.post('/v1/nurture/vocab/intents', values);
        } else if (activeTab === 'statuses') {
          await api.post('/v1/nurture/vocab/engagement-statuses', values);
        }
        notifications.show({
          title: t('app.saved'),
          message: t('webAi.vocab.created'),
          color: 'success',
        });
      }
      setModalOpened(false);
      setEditingItem(null);
      fetchData();
    } catch (err: any) {
      notifications.show({
        title: t('app.notSaved'),
        message:
          err.response?.data?.message ||
          (editingItem ? t('webAi.vocab.updateFailed') : t('webAi.vocab.createFailed')),
        color: 'danger',
      });
    }
  };

  const handleDelete = async (id: string) => {
    if (!(await askConfirm(t('webAi.vocab.confirmDelete'), { danger: true }))) return;
    try {
      if (activeTab === 'segments') {
        await api.delete(`/v1/nurture/vocab/segments/${id}`);
      } else if (activeTab === 'intents') {
        await api.delete(`/v1/nurture/vocab/intents/${id}`);
      } else if (activeTab === 'statuses') {
        await api.delete(`/v1/nurture/vocab/engagement-statuses/${id}`);
      }
      notifications.show({
        title: t('app.done'),
        message: t('webAi.vocab.deleted'),
        color: 'success',
      });
      fetchData();
    } catch (err) {
      notifications.show({
        title: t('app.failed'),
        message: t('webAi.vocab.deleteFailed'),
        color: 'danger',
      });
    }
  };

  const handleImportStarter = async (templateId: string) => {
    try {
      await api.post('/v1/nurture/vocab/import-starter', { templateId });
      notifications.show({
        title: t('app.done'),
        message: t('webAi.vocab.imported', {
          name: templateId === 'generic_retail' ? t('webAi.vocab.retail') : t('webAi.vocab.b2b'),
        }),
        color: 'success',
      });
      setTemplateModalOpened(false);
      fetchData();
    } catch (err) {
      notifications.show({
        title: t('app.failed'),
        message: t('webAi.vocab.importFailed'),
        color: 'danger',
      });
    }
  };

  const renderRowActions = (item: any) => (
    <Group gap={4} justify="flex-end" wrap="nowrap">
      <ActionIcon
        color="primary"
        variant="subtle"
        onClick={() => openEditModal(item)}
        aria-label={t('app.edit')}
      >
        <IconEdit size={16} />
      </ActionIcon>
      <ActionIcon
        color="danger"
        variant="subtle"
        onClick={() => handleDelete(item.id)}
        aria-label={t('app.delete')}
      >
        <IconTrash size={16} />
      </ActionIcon>
    </Group>
  );

  return (
    <Stack gap="lg">
      <Card withBorder radius="md" p="lg" shadow="sm">
        <Group justify="space-between" align="center">
          <div>
            <Title order={3} mb="xs">
              {t('webAi.vocab.title')}
            </Title>
            <Text c="dimmed" size="sm" maw={720}>
              {t('webAi.vocab.intro')}
            </Text>
          </div>
          <Group>
            <Button
              variant="outline"
              color="primary"
              leftSection={<IconUpload size={16} />}
              onClick={() => setTemplateModalOpened(true)}
            >
              {t('webAi.vocab.importStarter')}
            </Button>
            <Button
              color="primary"
              leftSection={<IconPlus size={16} />}
              onClick={openCreateModal}
            >
              {t('webAi.vocab.createNew')}
            </Button>
          </Group>
        </Group>
      </Card>

      {hideSegments && (
        <Text size="sm" c="dimmed" mb="sm">
          {t('webAi.vocab.segmentsElsewhere')}
        </Text>
      )}
      <Tabs value={activeTab} onChange={setActiveTab} color="primary" variant="outline">
        <Tabs.List>
          {!hideSegments && (
          <Tabs.Tab value="segments" leftSection={<IconTags size={16} />}>
            {t('webAi.vocab.segmentsTab', { n: segments.length })}
          </Tabs.Tab>
          )}
          <Tabs.Tab value="intents" leftSection={<IconMessage size={16} />}>
            {t('webAi.vocab.intentsTab', { n: intents.length })}
          </Tabs.Tab>
          <Tabs.Tab value="statuses" leftSection={<IconActivity size={16} />}>
            {t('webAi.vocab.statusesTab', { n: statuses.length })}
          </Tabs.Tab>
        </Tabs.List>

        <Alert
          mt="md"
          icon={<IconInfoCircle size={16} />}
          color="primary"
          variant="light"
          title={tabHelp.title}
        >
          <Text size="sm">{tabHelp.body}</Text>
        </Alert>

        {!hideSegments && (
        <Tabs.Panel value="segments" pt="md">
          <Card withBorder radius="md" p={0}>
            {loading ? (
              <Center p="xl">
                <Loader color="primary" type="dots" />
              </Center>
            ) : segments.length === 0 ? (
              <Center p="xl">
                <Text c="dimmed">{t('webAi.vocab.segmentsEmpty')}</Text>
              </Center>
            ) : (
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAi.vocab.colLabel')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colSlug')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colDescription')}</Table.Th>
                    <Table.Th>{t('app.status')}</Table.Th>
                    <Table.Th style={{ width: 90 }}></Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {segments.map((item) => (
                    <Table.Tr key={item.id}>
                      <Table.Td fw={500}>{item.label}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color="info" radius="sm">
                          {item.slug}
                        </Badge>
                      </Table.Td>
                      <Table.Td style={{ maxWidth: 300 }}>{item.description || '-'}</Table.Td>
                      <Table.Td>
                        <Badge color={item.isActive ? 'success' : 'danger'}>
                          {item.isActive ? t('webAi.pricing.active') : t('webAi.pricing.inactive')}
                        </Badge>
                      </Table.Td>
                      <Table.Td>{renderRowActions(item)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Tabs.Panel>
        )}

        <Tabs.Panel value="intents" pt="md">
          <Card withBorder radius="md" p={0}>
            {loading ? (
              <Center p="xl">
                <Loader color="primary" type="dots" />
              </Center>
            ) : intents.length === 0 ? (
              <Center p="xl">
                <Text c="dimmed">{t('webAi.vocab.intentsEmpty')}</Text>
              </Center>
            ) : (
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAi.vocab.colLabel')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colSlug')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colDescription')}</Table.Th>
                    <Table.Th>{t('app.status')}</Table.Th>
                    <Table.Th style={{ width: 90 }}></Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {intents.map((item) => (
                    <Table.Tr key={item.id}>
                      <Table.Td fw={500}>{item.label}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color="purple" radius="sm">
                          {item.slug}
                        </Badge>
                      </Table.Td>
                      <Table.Td style={{ maxWidth: 300 }}>{item.description || '-'}</Table.Td>
                      <Table.Td>
                        <Badge color={item.isActive ? 'success' : 'danger'}>
                          {item.isActive ? t('webAi.pricing.active') : t('webAi.pricing.inactive')}
                        </Badge>
                      </Table.Td>
                      <Table.Td>{renderRowActions(item)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value="statuses" pt="md">
          <Card withBorder radius="md" p={0}>
            {loading ? (
              <Center p="xl">
                <Loader color="primary" type="dots" />
              </Center>
            ) : statuses.length === 0 ? (
              <Center p="xl">
                <Text c="dimmed">{t('webAi.vocab.statusesEmpty')}</Text>
              </Center>
            ) : (
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAi.vocab.colLabel')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colSlug')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colDescription')}</Table.Th>
                    <Table.Th>{t('webAi.vocab.colType')}</Table.Th>
                    <Table.Th>{t('app.status')}</Table.Th>
                    <Table.Th style={{ width: 90 }}></Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {statuses.map((item) => (
                    <Table.Tr key={item.id}>
                      <Table.Td fw={500}>{item.label}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color="primary" radius="sm">
                          {item.slug}
                        </Badge>
                      </Table.Td>
                      <Table.Td style={{ maxWidth: 300 }}>{item.description || '-'}</Table.Td>
                      <Table.Td>
                        {item.isTerminal ? (
                          <Badge color="warning" variant="filled">
                            {t('webAi.vocab.terminalBadge')}
                          </Badge>
                        ) : (
                          <Badge color="info" variant="outline">
                            {t('webAi.vocab.ongoingBadge')}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Badge color={item.isActive ? 'success' : 'danger'}>
                          {item.isActive ? t('webAi.pricing.active') : t('webAi.pricing.inactive')}
                        </Badge>
                      </Table.Td>
                      <Table.Td>{renderRowActions(item)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Tabs.Panel>
      </Tabs>

      <Modal
        opened={modalOpened}
        onClose={() => {
          setModalOpened(false);
          setEditingItem(null);
        }}
        title={
          editingItem
            ? t('webAi.vocab.editTitle', { type: typeLabel })
            : t('webAi.vocab.createTitle', { type: typeLabel })
        }
        centered
        radius="md"
      >
        <form onSubmit={form.onSubmit(handleSave)}>
          <Stack gap="md">
            <Alert color="neutral" variant="light" p="xs">
              <Text size="xs">
                {tabHelp.title}. {t('webAi.vocab.descMostImportant')}
              </Text>
            </Alert>
            <TextInput
              label={t('webAi.vocab.colLabel')}
              description={t('webAi.vocab.labelHint')}
              placeholder={tabHelp.labelExample}
              required
              {...form.getInputProps('label')}
            />
            <TextInput
              label={t('webAi.vocab.colSlug')}
              description={
                editingItem
                  ? t('webAi.vocab.slugHintLocked')
                  : t('webAi.vocab.slugHintNew')
              }
              placeholder={tabHelp.slugExample}
              required
              disabled={!!editingItem}
              {...form.getInputProps('slug')}
            />
            <Textarea
              label={t('webAi.vocab.colDescription')}
              description={t('webAi.vocab.descHint')}
              placeholder={tabHelp.descExample}
              minRows={4}
              {...form.getInputProps('description')}
            />
            <NumberInput
              label={t('webAi.vocab.sortOrder')}
              description={t('webAi.vocab.sortOrderHint')}
              min={0}
              {...form.getInputProps('sortOrder')}
            />
            {activeTab === 'statuses' && (
              <Switch
                label={t('webAi.vocab.terminal')}
                description={t('webAi.vocab.terminalHint')}
                {...form.getInputProps('isTerminal', { type: 'checkbox' })}
              />
            )}
            <Switch
              label={t('webAi.pricing.active')}
              description={t('webAi.vocab.activeHint')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />
            <Button type="submit" color="primary" fullWidth mt="md">
              {editingItem ? t('webAi.pricing.saveChanges') : t('webAi.vocab.createItem')}
            </Button>
          </Stack>
        </form>
      </Modal>

      <Modal
        opened={templateModalOpened}
        onClose={() => setTemplateModalOpened(false)}
        title={t('webAi.vocab.importTitle')}
        centered
        size="md"
        radius="md"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webAi.vocab.importIntro')}
          </Text>

          <SimpleGrid cols={2} spacing="md">
            <Card
              withBorder
              p="md"
              radius="md"
              style={{ cursor: 'pointer' }}
              onClick={() => handleImportStarter('generic_retail')}
            >
              <ThemeIcon variant="light" color="primary" size="lg" mb="sm">
                <IconChecklist size={20} />
              </ThemeIcon>
              <Text fw={600} size="md">
                {t('webAi.vocab.retailTitle')}
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                {t('webAi.vocab.retailBody')}
              </Text>
            </Card>

            <Card
              withBorder
              p="md"
              radius="md"
              style={{ cursor: 'pointer' }}
              onClick={() => handleImportStarter('generic_b2b')}
            >
              <ThemeIcon variant="light" color="primary" size="lg" mb="sm">
                <IconActivity size={20} />
              </ThemeIcon>
              <Text fw={600} size="md">
                {t('webAi.vocab.b2b')}
              </Text>
              <Text size="xs" c="dimmed" mt={4}>
                {t('webAi.vocab.b2bBody')}
              </Text>
            </Card>
          </SimpleGrid>
        </Stack>
      </Modal>
    </Stack>
  );
}
