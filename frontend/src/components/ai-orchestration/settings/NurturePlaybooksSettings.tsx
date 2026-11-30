'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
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
  Select,
  MultiSelect,
  NumberInput,
  Textarea,
  Switch,
  ActionIcon,
  Table,
  Loader,
  Center,
  Divider,
  Alert,
  Paper,
  List,
  ThemeIcon,
  Code,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconPlus,
  IconEdit,
  IconTrash,
  IconPlayerPlay,
  IconInfoCircle,
  IconFlask,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey, type AppT } from '@/i18n/app';

const STRATEGY_OPTIONS: { value: string; label: AppKey; hint: AppKey }[] = [
  { value: 'session_keeper_cta', label: 'webAi.playbooks.stSessionKeeper', hint: 'webAi.playbooks.stSessionKeeperHint' },
  { value: 'soft_checkin', label: 'webAi.playbooks.stSoftCheckin', hint: 'webAi.playbooks.stSoftCheckinHint' },
  { value: 'send_related_catalog', label: 'webAi.playbooks.stCatalog', hint: 'webAi.playbooks.stCatalogHint' },
  { value: 'share_link', label: 'webAi.playbooks.stShareLink', hint: 'webAi.playbooks.stShareLinkHint' },
  { value: 'ask_meeting', label: 'webAi.playbooks.stMeeting', hint: 'webAi.playbooks.stMeetingHint' },
  { value: 'custom_message', label: 'webAi.playbooks.stCustom', hint: 'webAi.playbooks.stCustomHint' },
  { value: 'assign_human', label: 'webAi.playbooks.stHuman', hint: 'webAi.playbooks.stHumanHint' },
];

type Step = {
  id: string;
  order: number;
  after_silent_hours: number;
  match_engagement_status_slugs: string[];
  match_attempt_min: number;
  match_attempt_max: number | null;
  strategy: string;
  strategy_config: Record<string, any>;
  caption_hint?: string;
};

function newStep(order: number): Step {
  return {
    id: crypto.randomUUID(),
    order,
    after_silent_hours: order === 1 ? 2 : 48,
    match_engagement_status_slugs: [],
    match_attempt_min: 0,
    match_attempt_max: null,
    strategy: 'soft_checkin',
    strategy_config: {},
    caption_hint: '',
  };
}

function strategyHint(t: AppT, value: string) {
  const hint = STRATEGY_OPTIONS.find((s) => s.value === value)?.hint;
  return hint ? t(hint, { name: '{{name}}', topic: '{{last_topic}}' }) : undefined;
}

export default function NurturePlaybooksPage() {
  const { t } = useT();
  const [loading, setLoading] = useState(true);
  const [playbooks, setPlaybooks] = useState<any[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [statuses, setStatuses] = useState<any[]>([]);
  const [modalOpened, setModalOpened] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [previewLeadId, setPreviewLeadId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');
  const [debouncedLeadSearch] = useDebouncedValue(leadSearch, 300);
  const [leadOptions, setLeadOptions] = useState<{ value: string; label: string }[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(false);

  const form = useForm({
    initialValues: {
      name: '',
      segmentId: '',
      isActive: true,
      steps: [newStep(1)] as Step[],
    },
  });

  const load = async () => {
    setLoading(true);
    try {
      const [pb, segs, stats] = await Promise.all([
        api.get('/v1/nurture/playbooks'),
        api.get('/v1/nurture/vocab/segments'),
        api.get('/v1/nurture/vocab/engagement-statuses'),
      ]);
      setPlaybooks(pb as any[]);
      setSegments((segs as any[]).filter((s) => s.isActive !== false));
      setStatuses((stats as any[]).filter((s) => s.isActive !== false));
    } catch {
      notifications.show({
        title: t('webAi.playbooks.error'),
        message: t('webAi.playbooks.loadFailed'),
        color: 'danger',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const loadLeadsForPreview = async (search: string) => {
    setLeadsLoading(true);
    try {
      const res = await api.get<{ items?: any[] } | any[]>('/leads', {
        search: search || undefined,
        limit: 30,
        page: 1,
        sortBy: 'updatedAt',
        sortOrder: 'desc',
      });
      const items = Array.isArray(res) ? res : res?.items || [];
      setLeadOptions(
        items.map((l: any) => ({
          value: l.id,
          label: [l.name || t('webAi.playbooks.unnamed'), l.phone, l.company].filter(Boolean).join(' · '),
        })),
      );
    } catch {
      setLeadOptions([]);
    } finally {
      setLeadsLoading(false);
    }
  };

  useEffect(() => {
    if (!modalOpened) return;
    loadLeadsForPreview(debouncedLeadSearch);
  }, [modalOpened, debouncedLeadSearch]);

  const openCreate = () => {
    setEditing(null);
    form.setValues({
      name: '',
      segmentId: segments[0]?.id || '',
      isActive: true,
      steps: [newStep(1)],
    });
    setPreviewLeadId(null);
    setPreviewResult(null);
    setLeadSearch('');
    setModalOpened(true);
  };

  const openEdit = (pb: any) => {
    setEditing(pb);
    form.setValues({
      name: pb.name,
      segmentId: pb.segmentId,
      isActive: pb.isActive,
      steps: (pb.steps?.length ? pb.steps : [newStep(1)]).map(
        (s: Step, i: number) => ({
          ...s,
          id: s.id || crypto.randomUUID(),
          order: s.order ?? i + 1,
          match_engagement_status_slugs: s.match_engagement_status_slugs || [],
        }),
      ),
    });
    setPreviewLeadId(null);
    setPreviewResult(null);
    setLeadSearch('');
    setModalOpened(true);
  };

  const save = async (values: typeof form.values) => {
    try {
      const payload = {
        name: values.name,
        segmentId: values.segmentId,
        isActive: values.isActive,
        steps: values.steps.map((s, i) => ({ ...s, order: i + 1 })),
      };
      if (editing) {
        await api.put(`/v1/nurture/playbooks/${editing.id}`, payload);
      } else {
        await api.post('/v1/nurture/playbooks', payload);
      }
      notifications.show({ title: t('app.saved'), message: t('webAi.playbooks.saved'), color: 'success' });
      setModalOpened(false);
      load();
    } catch (err: any) {
      notifications.show({
        title: t('webAi.playbooks.error'),
        message: err?.response?.data?.message || t('webAi.playbooks.saveFailed'),
        color: 'danger',
      });
    }
  };

  const remove = async (id: string) => {
    if (!(await askConfirm(t('webAi.playbooks.confirmDelete'), { danger: true }))) return;
    try {
      await api.delete(`/v1/nurture/playbooks/${id}`);
      load();
    } catch {
      notifications.show({ title: t('webAi.playbooks.error'), message: t('webAi.playbooks.deleteFailed'), color: 'danger' });
    }
  };

  const runPreview = async () => {
    if (!previewLeadId) {
      notifications.show({
        title: t('webAi.playbooks.pickLeadFirst'),
        message: t('webAi.playbooks.pickLeadFirstMsg'),
        color: 'caution',
      });
      return;
    }
    setPreviewLoading(true);
    try {
      const res = await api.post('/v1/nurture/playbooks/preview', {
        leadId: previewLeadId,
        playbookId: editing?.id || undefined,
        // Always send current form steps so dry-run tests THIS playbook draft
        steps: form.values.steps.map((s, i) => ({ ...s, order: i + 1 })),
      });
      setPreviewResult(res);
    } catch (err: any) {
      notifications.show({
        title: t('webAi.playbooks.previewFailed'),
        message:
          err?.response?.data?.message ||
          t('webAi.playbooks.previewFailedMsg'),
        color: 'danger',
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  const updateStep = (index: number, patch: Partial<Step>) => {
    const steps = [...form.values.steps];
    steps[index] = { ...steps[index], ...patch };
    form.setFieldValue('steps', steps);
  };

  const statusOptions = statuses.map((s) => ({
    value: s.slug,
    label: s.label,
  }));

  if (loading) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="xl">
      <div>
        <Title order={2}>{t('webAi.playbooks.title')}</Title>
        <Text c="dimmed" maw={760}>
          {t('webAi.playbooks.intro')}
        </Text>
      </div>

      <Alert icon={<IconInfoCircle size={16} />} color="primary" variant="light" title={t('webAi.playbooks.howChosen')}>
        <Text size="sm">
          {t('webAi.playbooks.howChosenBody')}
        </Text>
      </Alert>

      <Group justify="space-between">
        <Title order={4}>{t('webAi.playbooks.playbooks')}</Title>
        <Button leftSection={<IconPlus size={16} />} onClick={openCreate} size="sm">
          {t('webAi.playbooks.addPlaybook')}
        </Button>
      </Group>

      <Card withBorder radius="md" p={0}>
        <Table striped verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('app.name')}</Table.Th>
              <Table.Th>{t('webAi.playbooks.segment')}</Table.Th>
              <Table.Th>{t('webAi.playbooks.rules')}</Table.Th>
              <Table.Th>{t('app.status')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {playbooks.length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={5} ta="center" py="xl" c="dimmed">
                  {t('webAi.playbooks.empty')}
                </Table.Td>
              </Table.Tr>
            ) : (
              playbooks.map((pb) => (
                <Table.Tr key={pb.id}>
                  <Table.Td fw={500}>{pb.name}</Table.Td>
                  <Table.Td>
                    <Badge variant="light">{pb.segmentLabel || pb.segmentSlug}</Badge>
                  </Table.Td>
                  <Table.Td>{pb.steps?.length || 0}</Table.Td>
                  <Table.Td>
                    <Badge color={pb.isActive ? 'success' : 'neutral'}>
                      {pb.isActive ? t('webAi.playbooks.active') : t('webAi.playbooks.inactive')}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      <ActionIcon variant="subtle" onClick={() => openEdit(pb)}>
                        <IconEdit size={16} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="danger" onClick={() => remove(pb.id)}>
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))
            )}
          </Table.Tbody>
        </Table>
      </Card>

      <Modal
        opened={modalOpened}
        onClose={() => setModalOpened(false)}
        title={editing ? t('webAi.playbooks.editTitle') : t('webAi.playbooks.createTitle')}
        size="xl"
      >
        <form onSubmit={form.onSubmit(save)}>
          <Stack gap="md">
            <TextInput
              label={t('app.name')}
              description={t('webAi.playbooks.nameDesc')}
              required
              {...form.getInputProps('name')}
            />
            <Select
              label={t('webAi.playbooks.segment')}
              description={t('webAi.playbooks.segmentDesc')}
              required
              data={segments.map((s) => ({ value: s.id, label: s.label }))}
              {...form.getInputProps('segmentId')}
            />
            <Switch
              label={t('webAi.playbooks.active')}
              description={t('webAi.playbooks.activeDesc')}
              {...form.getInputProps('isActive', { type: 'checkbox' })}
            />

            <Divider
              label={t('webAi.playbooks.rulesDivider')}
              labelPosition="center"
            />
            <Text size="sm" c="dimmed">
              {t('webAi.playbooks.rulesHelp')}
            </Text>

            {form.values.steps.map((step, index) => (
              <Card key={step.id} withBorder padding="md" radius="md">
                <Group justify="space-between" mb="sm">
                  <div>
                    <Text fw={600}>
                      {t('webAi.playbooks.ruleN', { n: index + 1 })}{' '}
                      <Text span size="xs" c="dimmed" fw={400}>
                        {t('webAi.playbooks.priorityN', { n: index + 1 })}
                      </Text>
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t('webAi.playbooks.matchesSilence', { h: step.after_silent_hours })}
                      {step.match_attempt_max != null
                        ? t('webAi.playbooks.matchesAttemptsRange', { min: step.match_attempt_min, max: step.match_attempt_max })
                        : t('webAi.playbooks.matchesAttemptsMin', { min: step.match_attempt_min })}
                      {step.match_engagement_status_slugs?.length
                        ? t('webAi.playbooks.matchesStatusIn', { list: step.match_engagement_status_slugs.join(', ') })
                        : t('webAi.playbooks.matchesAnyStatus')}
                    </Text>
                  </div>
                  <ActionIcon
                    color="danger"
                    variant="subtle"
                    disabled={form.values.steps.length <= 1}
                    onClick={() =>
                      form.setFieldValue(
                        'steps',
                        form.values.steps.filter((_, i) => i !== index),
                      )
                    }
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
                <Stack gap="sm">
                  <NumberInput
                    label={t('webAi.playbooks.afterSilent')}
                    description={t('webAi.playbooks.afterSilentDesc')}
                    min={0}
                    value={step.after_silent_hours}
                    onChange={(v) =>
                      updateStep(index, { after_silent_hours: Number(v) || 0 })
                    }
                  />
                  <Alert color="neutral" variant="light" p="xs">
                    <Text size="xs">
                      {t('webAi.playbooks.attemptsHelp')}
                    </Text>
                  </Alert>
                  <Group grow align="flex-start">
                    <NumberInput
                      label={t('webAi.playbooks.minAttempts')}
                      description={t('webAi.playbooks.minAttemptsDesc')}
                      min={0}
                      value={step.match_attempt_min}
                      onChange={(v) =>
                        updateStep(index, { match_attempt_min: Number(v) || 0 })
                      }
                    />
                    <NumberInput
                      label={t('webAi.playbooks.maxAttempts')}
                      description={t('webAi.playbooks.maxAttemptsDesc')}
                      min={0}
                      value={step.match_attempt_max ?? undefined}
                      onChange={(v) =>
                        updateStep(index, {
                          match_attempt_max: v === '' || v === undefined ? null : Number(v),
                        })
                      }
                    />
                  </Group>
                  <MultiSelect
                    label={t('webAi.playbooks.onlyStatus')}
                    description={t('webAi.playbooks.onlyStatusDesc')}
                    data={statusOptions}
                    searchable
                    clearable
                    placeholder={
                      statusOptions.length
                        ? t('webAi.playbooks.anyStatusPlaceholder')
                        : t('webAi.playbooks.noStatuses')
                    }
                    value={step.match_engagement_status_slugs || []}
                    onChange={(vals) =>
                      updateStep(index, { match_engagement_status_slugs: vals })
                    }
                  />
                  <Select
                    label={t('webAi.playbooks.strategy')}
                    description={strategyHint(t, step.strategy)}
                    data={STRATEGY_OPTIONS.map(({ value, label }) => ({ value, label: t(label) }))}
                    value={step.strategy}
                    onChange={(v) =>
                      updateStep(index, {
                        strategy: v || 'soft_checkin',
                        strategy_config: {},
                      })
                    }
                  />
                  {step.strategy === 'share_link' && (
                    <TextInput
                      label={t('webAi.playbooks.url')}
                      description={t('webAi.playbooks.urlDesc')}
                      placeholder="https://…"
                      value={step.strategy_config.url || ''}
                      onChange={(e) =>
                        updateStep(index, {
                          strategy_config: { ...step.strategy_config, url: e.target.value },
                        })
                      }
                    />
                  )}
                  {step.strategy === 'custom_message' && (
                    <Textarea
                      label={t('webAi.playbooks.messageTemplate')}
                      description={t('webAi.playbooks.messageTemplateDesc', { name: '{{name}}', topic: '{{last_topic}}' })}
                      minRows={3}
                      value={step.strategy_config.template || ''}
                      onChange={(e) =>
                        updateStep(index, {
                          strategy_config: {
                            ...step.strategy_config,
                            template: e.target.value,
                          },
                        })
                      }
                    />
                  )}
                  {step.strategy === 'send_related_catalog' && (
                    <NumberInput
                      label={t('webAi.playbooks.maxItems')}
                      description={t('webAi.playbooks.maxItemsDesc')}
                      min={1}
                      max={5}
                      value={step.strategy_config.max_items || 3}
                      onChange={(v) =>
                        updateStep(index, {
                          strategy_config: {
                            ...step.strategy_config,
                            max_items: Number(v) || 3,
                            match_from: 'last_interest',
                            fallback_strategy: 'soft_checkin',
                          },
                        })
                      }
                    />
                  )}
                  <TextInput
                    label={t('webAi.playbooks.captionHint')}
                    description={t('webAi.playbooks.captionHintDesc')}
                    placeholder={t('webAi.playbooks.captionHintPlaceholder')}
                    value={step.caption_hint || ''}
                    onChange={(e) => updateStep(index, { caption_hint: e.target.value })}
                  />
                </Stack>
              </Card>
            ))}
            <Button
              variant="light"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                form.setFieldValue('steps', [
                  ...form.values.steps,
                  newStep(form.values.steps.length + 1),
                ])
              }
            >
              {t('webAi.playbooks.addRule')}
            </Button>

            <Divider label={t('webAi.playbooks.dryRunDivider')} labelPosition="center" />
            <Paper withBorder p="md" radius="md">
              <Group gap="sm" mb="xs">
                <ThemeIcon variant="light" color="primary" size="sm">
                  <IconFlask size={14} />
                </ThemeIcon>
                <Text fw={600} size="sm">
                  {t('webAi.playbooks.dryRun')}
                </Text>
              </Group>
              <Text size="sm" c="dimmed" mb="sm">
                {t('webAi.playbooks.dryRunHelp')}
              </Text>
              <List size="sm" spacing={4} mb="md" c="dimmed">
                <List.Item>
                  {t('webAi.playbooks.dryRunTip1')}
                </List.Item>
                <List.Item>
                  {t('webAi.playbooks.dryRunTip2')}
                </List.Item>
                <List.Item>
                  {t('webAi.playbooks.dryRunTip3')}
                </List.Item>
              </List>
              <Group align="flex-end">
                <Select
                  style={{ flex: 1 }}
                  label={t('webAi.playbooks.testLead')}
                  description={t('webAi.playbooks.testLeadDesc')}
                  placeholder={t('webAi.playbooks.typeNamePhone')}
                  searchable
                  clearable
                  nothingFoundMessage={leadsLoading ? t('app.loading') : t('webAi.playbooks.noLeads')}
                  data={leadOptions}
                  value={previewLeadId}
                  onChange={(v) => {
                    setPreviewLeadId(v);
                    setPreviewResult(null);
                  }}
                  onSearchChange={setLeadSearch}
                  searchValue={leadSearch}
                  filter={({ options }) => options}
                  rightSection={leadsLoading ? <Loader size={14} /> : undefined}
                />
                <Button
                  leftSection={<IconPlayerPlay size={14} />}
                  variant="filled"
                  color="primary"
                  loading={previewLoading}
                  onClick={runPreview}
                >
                  {t('webAi.playbooks.runDryRun')}
                </Button>
              </Group>

              {previewResult && (
                <Card withBorder mt="md" padding="md">
                  <Text size="xs" tt="uppercase" fw={700} c="dimmed" mb={4}>
                    {t('webAi.playbooks.dryRunResult')}
                  </Text>

                  {previewResult.diagnostics && (
                    <Stack gap={4} mb="sm">
                      <Group gap="xs">
                        <Badge variant="light" color="neutral">
                          {t('webAi.playbooks.silenceH', { h: previewResult.diagnostics.silentHours })}
                        </Badge>
                        <Badge variant="light" color="neutral">
                          {t('webAi.playbooks.attemptsN', { n: previewResult.diagnostics.attemptCount })}
                        </Badge>
                        <Badge variant="light" color="neutral">
                          {t('webAi.playbooks.statusIs', {
                            status:
                              previewResult.diagnostics.engagementStatusLabel ||
                              previewResult.diagnostics.engagementStatusSlug ||
                              t('webAi.playbooks.none'),
                          })}
                        </Badge>
                        <Badge
                          variant="light"
                          color={
                            previewResult.diagnostics.leadHasSegment ? 'primary' : 'caution'
                          }
                        >
                          {t('webAi.playbooks.segmentIs', {
                            segment: previewResult.diagnostics.segmentLabel || t('webAi.playbooks.notTagged'),
                          })}
                        </Badge>
                      </Group>
                      {previewResult.diagnostics.warning && (
                        <Alert
                          color="caution"
                          variant="light"
                          icon={<IconInfoCircle size={14} />}
                          p="xs"
                        >
                          <Text size="xs">{previewResult.diagnostics.warning}</Text>
                        </Alert>
                      )}
                    </Stack>
                  )}

                  <Group gap="xs" mb="xs">
                    <Badge color="primary" variant="light">
                      {previewResult.strategy}
                    </Badge>
                    {previewResult.assignHuman && (
                      <Badge color="warning">{t('webAi.playbooks.wouldAssign')}</Badge>
                    )}
                    {previewResult.step?.order != null && (
                      <Badge variant="outline">
                        {t('webAi.playbooks.matchedStep', { n: previewResult.step.order })}
                      </Badge>
                    )}
                  </Group>
                  <Text size="sm" mb="xs">
                    <Text span fw={600}>
                      {t('webAi.playbooks.why')}{' '}
                    </Text>
                    {previewResult.reason}
                  </Text>
                  <Text size="sm" fw={600} mb={4}>
                    {t('webAi.playbooks.draftNotSent')}
                  </Text>
                  <Code block style={{ whiteSpace: 'pre-wrap' }}>
                    {previewResult.body ||
                      t('webAi.playbooks.assignNoMessage')}
                  </Code>
                  {previewResult.policy && (
                    <Text size="sm" mt="sm">
                      <Text span fw={600}>
                        {t('webAi.playbooks.policyNow')}{' '}
                      </Text>
                      <Badge variant="light" color="neutral">
                        {previewResult.policy.decision}
                      </Badge>
                      {previewResult.policy.reason ? (
                        <Text span size="sm" c="dimmed">
                          {' '}
                          — {previewResult.policy.reason}
                        </Text>
                      ) : null}
                    </Text>
                  )}
                </Card>
              )}
            </Paper>

            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setModalOpened(false)}>
                {t('app.cancel')}
              </Button>
              <Button type="submit">{t('webAi.playbooks.savePlaybook')}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
