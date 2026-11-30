'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Divider,
  Drawer,
  Grid,
  Group,
  Loader,
  Select,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowLeft, IconArrowUp, IconGripVertical, IconInbox, IconPlus, IconTrash } from '@tabler/icons-react';
import styles from '@/components/site/site.module.css';
import { SiteForm } from '@/components/site/SiteClient';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { isSocialApprover } from '@/services/social.service';
import { LeadFieldsService } from '@/services/lead-fields.service';
import {
  FormRoutingOptions,
  SiteFormsService,
  type SiteForm as SiteFormRow,
  type SiteFormField,
  type SiteFormFieldType,
  type SiteFormInput,
} from '@/services/site-forms.service';

const FIELD_TYPES: SiteFormFieldType[] = ['text', 'textarea', 'email', 'phone', 'number', 'select', 'checkbox', 'date'];
const COLUMNS = ['name', 'phone', 'email', 'company', 'message', 'none'];

const keyOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/(^_+|_+$)/g, '')
    .slice(0, 40);

/** Workstream D: the website's lead forms — list with conversion, builder with live preview. */
export default function SiteFormsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const approver = isSocialApprover(role);
  const { data, isLoading, error } = useQuery({ queryKey: ['site-forms'], queryFn: () => SiteFormsService.list() });
  const [editing, setEditing] = useState<SiteFormRow | 'new' | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['site-forms'] });
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const remove = useMutation({
    mutationFn: (id: string) => SiteFormsService.remove(id),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'green', message: t('webSiteForms.deleted') });
    },
    onError,
  });

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Group justify="space-between" align="flex-start" mb="md" wrap="wrap">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webSiteForms.title')}</Title>
          <Text c="dimmed">{t('webSiteForms.subtitle')}</Text>
        </div>
        <Group gap="xs">
          <Button component={Link} href="/dashboard/website/submissions" variant="default" leftSection={<IconInbox size={16} />}>
            {t('webSiteForms.submissionsNav')}
          </Button>
          <Button leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
            {t('webSiteForms.new')}
          </Button>
        </Group>
      </Group>

      {isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : error ? (
        <Alert color="red">{(error as Error).message}</Alert>
      ) : !data?.forms.length ? (
        <Card withBorder radius="md" p="xl">
          <Stack align="center" gap="xs">
            <Text fw={600}>{t('webSiteForms.emptyTitle')}</Text>
            <Text c="dimmed" ta="center" maw={520}>
              {t('webSiteForms.emptyHelp')}
            </Text>
            <Button mt="sm" leftSection={<IconPlus size={16} />} onClick={() => setEditing('new')}>
              {t('webSiteForms.new')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Card withBorder radius="md" p={0}>
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSiteForms.colName')}</Table.Th>
                  <Table.Th>{t('webSiteForms.colPlaced')}</Table.Th>
                  <Table.Th ta="right">{t('webSiteForms.colViews')}</Table.Th>
                  <Table.Th ta="right">{t('webSiteForms.colSubmissions')}</Table.Th>
                  <Table.Th ta="right">{t('webSiteForms.colRate')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.forms.map((f) => (
                  <Table.Tr key={f.id} style={{ cursor: 'pointer' }} onClick={() => setEditing(f)}>
                    <Table.Td>
                      <Group gap="xs">
                        <Text fw={600}>{f.name}</Text>
                        {f.status === 'archived' && <Badge color="gray">{t('webSiteForms.archived')}</Badge>}
                      </Group>
                      <Text size="xs" c="dimmed">
                        {t('webSiteForms.fieldsCount', { n: f.fields.length })}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {f.stats?.pages.length ? (
                        <Text size="sm">{f.stats.pages.join(', ')}</Text>
                      ) : (
                        <Text size="sm" c="dimmed">
                          {t('webSiteForms.notPlaced')}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="right">{f.stats?.views ?? 0}</Table.Td>
                    <Table.Td ta="right">{f.stats?.submissions ?? 0}</Table.Td>
                    <Table.Td ta="right">{(f.stats?.rate ?? 0).toFixed(1)}%</Table.Td>
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      {approver && (
                        <Tooltip label={t('webSiteForms.delete')}>
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            aria-label={t('webSiteForms.delete')}
                            loading={remove.isPending && remove.variables === f.id}
                            onClick={async () => {
                              if (await askConfirm(t('webSiteForms.deleteConfirm', { name: f.name }), { danger: true })) remove.mutate(f.id);
                            }}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      <Text size="xs" c="dimmed" mt="sm">
        {t('webSiteForms.statsNote', { days: data?.days ?? 30 })}
      </Text>

      <Drawer
        opened={editing !== null}
        onClose={() => setEditing(null)}
        position="right"
        size="min(1100px, 100%)"
        title={editing === 'new' ? t('webSiteForms.new') : editing ? editing.name : ''}
      >
        {editing !== null && (
          <FormBuilder
            key={editing === 'new' ? 'new' : editing.id}
            form={editing === 'new' ? null : editing}
            onSaved={() => {
              refresh();
              setEditing(null);
            }}
          />
        )}
      </Drawer>
    </Box>
  );
}

const STARTER: SiteFormField[] = [
  { key: 'name', label: 'Your name', type: 'text', required: true, mapTo: 'name' },
  { key: 'phone', label: 'Phone / WhatsApp', type: 'phone', required: true, mapTo: 'phone' },
  { key: 'message', label: 'What do you need?', type: 'textarea', required: false, mapTo: 'message' },
];

function FormBuilder({ form, onSaved }: { form: SiteFormRow | null; onSaved: () => void }) {
  const { t } = useT();
  const [name, setName] = useState(form?.name ?? '');
  const [fields, setFields] = useState<SiteFormField[]>(form?.fields ?? STARTER);
  const [settings, setSettings] = useState(form?.settings ?? {});
  const [routing, setRouting] = useState(form?.routing ?? { assign: 'rules' as const });
  const [archived, setArchived] = useState(form?.status === 'archived');
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const { data: leadFields } = useQuery({ queryKey: ['lead-fields'], queryFn: () => LeadFieldsService.get() });
  const { data: stages = [] } = useQuery({ queryKey: ['lead-stages-list'], queryFn: () => FormRoutingOptions.stages() });
  const { data: agents = [] } = useQuery({ queryKey: ['assignable-agents'], queryFn: () => FormRoutingOptions.agents() });
  useEffect(() => {
    if (!form) setName(t('webSiteForms.defaultName'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mapOptions = [
    ...COLUMNS.map((c) => ({ value: c, label: t(`webSiteForms.map.${c}` as AppKey) })),
    ...(leadFields?.fields ?? [])
      .filter((f) => f.storage === 'facts')
      .map((f) => ({ value: `field:${f.key}`, label: t('webSiteForms.map.leadField', { name: f.label }) })),
  ];
  const setField = (i: number, patch: Partial<SiteFormField>) => setFields((list) => list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (from: number, to: number) =>
    setFields((list) => {
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [f] = next.splice(from, 1);
      next.splice(to, 0, f);
      return next;
    });

  const hasContact = fields.some((f) => f.mapTo === 'phone' || f.mapTo === 'email');
  const save = useMutation({
    mutationFn: () => {
      const input: SiteFormInput = {
        name,
        fields: fields.map((f) => ({ ...f, key: f.key || keyOf(f.label) })),
        settings,
        routing,
        status: archived ? 'archived' : 'active',
      };
      return form ? SiteFormsService.update(form.id, input) : SiteFormsService.create(input);
    },
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webSiteForms.saved') });
      onSaved();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Grid gap="lg">
      <Grid.Col span={{ base: 12, md: 7 }}>
        <Stack gap="md">
          <TextInput label={t('webSiteForms.name')} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={120} required />

          <div>
            <Title order={5}>{t('webSiteForms.fieldsTitle')}</Title>
            <Text size="xs" c="dimmed" mb="xs">
              {t('webSiteForms.fieldsHelp')}
            </Text>
            <Stack gap="xs">
              {fields.map((f, i) => (
                <Card
                  key={i}
                  withBorder
                  radius="md"
                  p="xs"
                  draggable
                  onDragStart={() => setDragFrom(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragFrom !== null) move(dragFrom, i);
                    setDragFrom(null);
                  }}
                  style={{ opacity: dragFrom === i ? 0.5 : 1 }}
                >
                  <Group gap="xs" align="flex-end" wrap="wrap">
                    <IconGripVertical size={16} style={{ cursor: 'grab', marginBottom: 8 }} aria-hidden />
                    <TextInput
                      label={t('webSiteForms.fieldLabel')}
                      value={f.label}
                      onChange={(e) => setField(i, { label: e.currentTarget.value, ...(form ? {} : { key: keyOf(e.currentTarget.value) }) })}
                      style={{ flex: '1 1 180px' }}
                      maxLength={80}
                    />
                    <Select
                      label={t('webSiteForms.fieldType')}
                      w={140}
                      allowDeselect={false}
                      data={FIELD_TYPES.map((v) => ({ value: v, label: t(`webSiteForms.type.${v}` as AppKey) }))}
                      value={f.type}
                      onChange={(v) => setField(i, { type: (v as SiteFormFieldType) || 'text' })}
                    />
                    <Select
                      label={t('webSiteForms.fieldMap')}
                      w={180}
                      allowDeselect={false}
                      data={mapOptions}
                      value={f.mapTo}
                      onChange={(v) => setField(i, { mapTo: v || 'none' })}
                    />
                    <Switch label={t('webSiteForms.required')} checked={f.required} onChange={(e) => setField(i, { required: e.currentTarget.checked })} mb={8} />
                    <Group gap={2} mb={4}>
                      <ActionIcon variant="subtle" color="gray" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={t('webMore.website.moveUp')}>
                        <IconArrowUp size={14} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="gray" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} aria-label={t('webMore.website.moveDown')}>
                        <IconArrowDown size={14} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="red" onClick={() => setFields((l) => l.filter((_, j) => j !== i))} aria-label={t('webSiteForms.removeField')}>
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Group>
                  </Group>
                  <Group gap="xs" mt={6} wrap="wrap">
                    <TextInput
                      size="xs"
                      placeholder={t('webSiteForms.placeholderPh')}
                      value={f.placeholder ?? ''}
                      onChange={(e) => setField(i, { placeholder: e.currentTarget.value })}
                      style={{ flex: '1 1 160px' }}
                    />
                    <TextInput
                      size="xs"
                      placeholder={t('webSiteForms.helpPh')}
                      value={f.help ?? ''}
                      onChange={(e) => setField(i, { help: e.currentTarget.value })}
                      style={{ flex: '1 1 160px' }}
                    />
                    {f.type === 'select' && (
                      <TagsInput
                        size="xs"
                        placeholder={t('webSiteForms.optionsPh')}
                        value={f.options ?? []}
                        onChange={(options) => setField(i, { options })}
                        style={{ flex: '1 1 100%' }}
                      />
                    )}
                  </Group>
                </Card>
              ))}
            </Stack>
            <Button
              mt="xs"
              variant="light"
              size="xs"
              leftSection={<IconPlus size={14} />}
              disabled={fields.length >= 20}
              onClick={() => setFields((l) => [...l, { key: `field_${l.length + 1}`, label: t('webSiteForms.newField'), type: 'text', required: false, mapTo: 'none' }])}
            >
              {t('webSiteForms.addField')}
            </Button>
            {!hasContact && (
              <Alert color="yellow" mt="xs">
                {t('webSiteForms.needContact')}
              </Alert>
            )}
          </div>

          <Divider label={t('webSiteForms.afterTitle')} labelPosition="left" />
          <TextInput
            label={t('webSiteForms.submitLabel')}
            placeholder={t('webSiteForms.submitLabelPh')}
            value={settings.submitLabel ?? ''}
            onChange={(e) => setSettings({ ...settings, submitLabel: e.currentTarget.value })}
            maxLength={40}
          />
          <Textarea
            label={t('webSiteForms.thankYou')}
            placeholder={t('webSiteForms.thankYouPh')}
            autosize
            minRows={2}
            value={settings.thankYouMessage ?? ''}
            onChange={(e) => setSettings({ ...settings, thankYouMessage: e.currentTarget.value })}
          />
          <TextInput
            label={t('webSiteForms.redirect')}
            description={t('webSiteForms.redirectHelp')}
            placeholder="/thank-you"
            value={settings.redirectUrl ?? ''}
            onChange={(e) => setSettings({ ...settings, redirectUrl: e.currentTarget.value })}
          />

          <Divider label={t('webSiteForms.routingTitle')} labelPosition="left" />
          <Group grow wrap="wrap">
            <Select
              label={t('webSiteForms.source')}
              allowDeselect={false}
              data={[
                { value: 'website', label: t('webSiteForms.src.website') },
                { value: 'own_website', label: t('webSiteForms.src.own_website') },
                { value: 'manual', label: t('webSiteForms.src.manual') },
              ]}
              value={routing.source ?? 'website'}
              onChange={(v) => setRouting({ ...routing, source: (v as 'website') || 'website' })}
            />
            <TextInput
              label={t('webSiteForms.sourceLabel')}
              placeholder={t('webSiteForms.sourceLabelPh')}
              value={routing.sourceLabel ?? ''}
              onChange={(e) => setRouting({ ...routing, sourceLabel: e.currentTarget.value })}
            />
          </Group>
          <TagsInput label={t('webSiteForms.tags')} description={t('webSiteForms.tagsHelp')} value={routing.tags ?? []} onChange={(tags) => setRouting({ ...routing, tags })} />
          <Group grow wrap="wrap">
            <Select
              label={t('webSiteForms.stage')}
              placeholder={t('webSiteForms.stageDefault')}
              clearable
              data={stages.map((s) => ({ value: s.id, label: s.name }))}
              value={routing.stageId ?? null}
              onChange={(v) => setRouting({ ...routing, stageId: v || undefined })}
            />
            <Select
              label={t('webSiteForms.assign')}
              allowDeselect={false}
              data={[
                { value: 'rules', label: t('webSiteForms.assignRules') },
                ...agents.map((a) => ({ value: a.id, label: a.name || a.id.slice(0, 8) })),
              ]}
              value={routing.assign === 'agent' && routing.agentId ? routing.agentId : 'rules'}
              onChange={(v) => setRouting(v && v !== 'rules' ? { ...routing, assign: 'agent', agentId: v } : { ...routing, assign: 'rules', agentId: undefined })}
            />
          </Group>
          <Text size="xs" c="dimmed">
            {t('webSiteForms.assignHelp')}
          </Text>
          <Card withBorder radius="md" p="sm">
            <Switch
              label={t('webSiteForms.autoWa')}
              checked={Boolean(routing.autoWhatsapp?.enabled)}
              onChange={(e) => setRouting({ ...routing, autoWhatsapp: { text: routing.autoWhatsapp?.text ?? t('webSiteForms.autoWaDefault'), enabled: e.currentTarget.checked } })}
            />
            {routing.autoWhatsapp?.enabled && (
              <Textarea
                mt="xs"
                autosize
                minRows={2}
                value={routing.autoWhatsapp.text ?? ''}
                onChange={(e) => setRouting({ ...routing, autoWhatsapp: { enabled: true, text: e.currentTarget.value } })}
              />
            )}
            <Switch
              mt="sm"
              label={t('webSiteForms.autoEmail')}
              checked={Boolean(routing.autoEmail?.enabled)}
              onChange={(e) =>
                setRouting({
                  ...routing,
                  autoEmail: {
                    subject: routing.autoEmail?.subject ?? t('webSiteForms.autoEmailSubjectDefault'),
                    text: routing.autoEmail?.text ?? t('webSiteForms.autoWaDefault'),
                    enabled: e.currentTarget.checked,
                  },
                })
              }
            />
            {routing.autoEmail?.enabled && (
              <Stack gap="xs" mt="xs">
                <TextInput
                  label={t('webSiteForms.emailSubject')}
                  value={routing.autoEmail.subject ?? ''}
                  onChange={(e) => setRouting({ ...routing, autoEmail: { ...routing.autoEmail!, subject: e.currentTarget.value } })}
                />
                <Textarea
                  autosize
                  minRows={3}
                  value={routing.autoEmail.text ?? ''}
                  onChange={(e) => setRouting({ ...routing, autoEmail: { ...routing.autoEmail!, text: e.currentTarget.value } })}
                />
              </Stack>
            )}
            <Text size="xs" c="dimmed" mt="xs">
              {t('webSiteForms.autoHelp')}
            </Text>
          </Card>
          {form && <Switch label={t('webSiteForms.archive')} description={t('webSiteForms.archiveHelp')} checked={archived} onChange={(e) => setArchived(e.currentTarget.checked)} />}
          <Group>
            <Button loading={save.isPending} disabled={!name.trim() || !fields.length || !hasContact} onClick={() => save.mutate()}>
              {t('webSiteForms.save')}
            </Button>
          </Group>
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Box pos="sticky" top={0}>
          <Text fw={600} mb="xs">
            {t('webSiteForms.preview')}
          </Text>
          <Card withBorder radius="md" p={0}>
            <div className={styles.site} data-theme="classic" style={{ padding: 16 }}>
              <SiteForm
                subdomain="preview"
                path="/"
                preview
                form={{
                  id: form?.id ?? '00000000-0000-0000-0000-000000000000',
                  name,
                  fields: fields.map((f) => ({ ...f, key: f.key || keyOf(f.label) })),
                  submitLabel: settings.submitLabel || 'Send',
                  thankYouMessage: settings.thankYouMessage || null,
                  redirectUrl: null,
                }}
              />
            </div>
          </Card>
          <Text size="xs" c="dimmed" mt="xs">
            {t('webSiteForms.previewHelp')}
          </Text>
        </Box>
      </Grid.Col>
    </Grid>
  );
}
