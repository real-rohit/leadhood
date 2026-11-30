'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Group,
  List,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Switch,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import {
  VendorOutreachApi,
  VendorsService,
  type VendorOutreachFilter,
  type VendorOutreachGoal,
  type VendorOutreachPick,
} from '@/services/vendors.service';
import { useT } from '@/i18n/app';
import { errText, kindOptions, skipReasonLabel, sourceOptions } from './vendor-format';

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Vendors picked on the list; empty = pick by filter. */
  vendorIds: string[];
  /** The list's current filters, offered as the starting filter. */
  initialFilter?: VendorOutreachFilter;
  onCreated?: (campaignId: string) => void;
}

interface Member {
  id: string;
  name: string;
}

function inDays(n: number): string {
  const d = new Date(Date.now() + n * 86400000);
  return d.toISOString().slice(0, 10);
}

/** "Ask for catalogue" campaign: pick vendors, split them over agents, set a due date and message. */
export function OutreachWizardModal({ opened, onClose, vendorIds, initialFilter, onCreated }: Props) {
  const { t } = useT();
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'selection' | 'filter'>('filter');
  const [filter, setFilter] = useState<VendorOutreachFilter>({ hasCatalogue: false });
  const [assignees, setAssignees] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<VendorOutreachGoal>('catalogue');
  const [template, setTemplate] = useState('');
  const [due, setDue] = useState<string | null>(inDays(3));
  const [repeat, setRepeat] = useState(false);
  const [repeatDays, setRepeatDays] = useState<number>(90);

  useEffect(() => {
    if (!opened) return;
    setStep(0);
    setMode(vendorIds.length ? 'selection' : 'filter');
    // Unset keys must not wipe the defaults (hasCatalogue: undefined would turn "no catalogue yet" off).
    const given = Object.fromEntries(Object.entries(initialFilter ?? {}).filter(([, v]) => v !== undefined)) as VendorOutreachFilter;
    setFilter({ hasCatalogue: false, ...given });
    setAssignees([]);
    setName('');
    setGoal('catalogue');
    setTemplate('');
    setDue(inDays(3));
    setRepeat(false);
    setRepeatDays(90);
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const { data: members = [] } = useQuery<Member[]>({
    queryKey: ['orgMembersForVendorOutreach'],
    queryFn: async () => {
      const res = await api.get<unknown>('/organizations/members');
      const raw = res as { members?: unknown[]; data?: unknown[] } | unknown[];
      const rows = (Array.isArray(raw) ? raw : raw?.members || raw?.data || []) as Array<Record<string, any>>;
      return rows
        .map((m) => ({ id: String(m.userId || m.id || m.user?.id || ''), name: String(m.name || m.user?.name || m.email || m.user?.email || '') }))
        .filter((m) => m.id && m.name);
    },
    enabled: opened,
    staleTime: 5 * 60_000,
  });
  const { data: categories } = useQuery({
    queryKey: ['vendors', 'categories'],
    queryFn: () => VendorsService.categories(),
    enabled: opened,
    staleTime: 5 * 60_000,
  });
  const { data: filterOptions } = useQuery({
    queryKey: ['vendors', 'filters'],
    queryFn: () => VendorsService.filters(),
    enabled: opened,
    staleTime: 5 * 60_000,
  });

  const pick: VendorOutreachPick = useMemo(
    () => (mode === 'selection' ? { vendorIds, assigneeIds: assignees } : { filter, assigneeIds: assignees }),
    [mode, vendorIds, filter, assignees],
  );

  const preview = useMutation({ mutationFn: () => VendorOutreachApi.preview(pick) });
  const create = useMutation({
    mutationFn: () =>
      VendorOutreachApi.create({
        ...pick,
        name: name.trim(),
        goal,
        messageTemplate: template.trim() || undefined,
        dueAt: new Date(`${due}T18:00:00`).toISOString(),
        repeatDays: repeat ? repeatDays : undefined,
      }),
    onSuccess: (r) => {
      notifications.show({
        color: 'success',
        title: t('webMore.vendors.campaignCreated'),
        message: t('webMore.vendors.campaignCreatedMsg', { n: r.tasksCreated, skipped: r.skipped.length }),
      });
      qc.invalidateQueries({ queryKey: ['vendor-outreach'] });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      onCreated?.(r.campaign.id);
      onClose();
    },
    onError: (err) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(err, t) }),
  });

  const memberName = (id: string) => members.find((m) => m.id === id)?.name ?? id;
  const defaultTemplate =
    goal === 'rates' ? t('webMore.vendors.tplRates') : goal === 'custom' ? t('webMore.vendors.tplCustom') : t('webMore.vendors.tplCatalogue');
  const setF = (patch: Partial<VendorOutreachFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const canNext0 = mode === 'selection' ? vendorIds.length > 0 : true;
  const canNext1 = assignees.length > 0 && !!name.trim() && !!due;

  const goPreview = () => {
    setStep(2);
    preview.mutate();
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('webMore.vendors.outreachTitle')} size="lg">
      <Stepper active={step} onStepClick={(s) => s < step && setStep(s)} size="sm">
        <Stepper.Step label={t('webMore.vendors.stepVendors')}>
          <Stack gap="sm" mt="sm">
            {vendorIds.length > 0 && (
              <SegmentedControl
                value={mode}
                onChange={(v) => setMode(v as 'selection' | 'filter')}
                data={[
                  { value: 'selection', label: t('webMore.vendors.pickSelected', { n: vendorIds.length }) },
                  { value: 'filter', label: t('webMore.vendors.pickByFilter') },
                ]}
              />
            )}
            {mode === 'filter' ? (
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Select
                  label={t('webMore.vendors.category')}
                  placeholder={t('app.all')}
                  clearable
                  searchable
                  data={(categories?.items ?? []).map((c) => ({ value: c.key, label: `${c.label} (${c.count})` }))}
                  value={filter.category ?? null}
                  onChange={(v) => setF({ category: v || undefined })}
                />
                <Select
                  label={t('webMore.vendors.city')}
                  placeholder={t('webMore.vendors.allCities')}
                  clearable
                  searchable
                  data={(filterOptions?.cities ?? []).map((c) => ({ value: c.value, label: `${c.value} (${c.count})` }))}
                  value={filter.city ?? null}
                  onChange={(v) => setF({ city: v || undefined })}
                />
                <Select
                  label={t('webMore.vendors.kind')}
                  placeholder={t('app.all')}
                  clearable
                  data={kindOptions(t)}
                  value={filter.kind ?? null}
                  onChange={(v) => setF({ kind: (v as VendorOutreachFilter['kind']) || undefined })}
                />
                <Select
                  label={t('webMore.vendors.source')}
                  placeholder={t('app.all')}
                  clearable
                  data={sourceOptions(t)}
                  value={filter.source ?? null}
                  onChange={(v) => setF({ source: (v as VendorOutreachFilter['source']) || undefined })}
                />
                <Switch
                  label={t('webMore.vendors.onlyNoCatalogue')}
                  checked={filter.hasCatalogue === false}
                  onChange={(e) => setF({ hasCatalogue: e.currentTarget.checked ? false : undefined })}
                />
                <Switch
                  label={t('webMore.vendors.onlyNoPhotos')}
                  checked={filter.hasPhotos === false}
                  onChange={(e) => setF({ hasPhotos: e.currentTarget.checked ? false : undefined })}
                />
                <Switch
                  label={t('webMore.vendors.onlyNoChat')}
                  checked={filter.noChat === true}
                  onChange={(e) => setF({ noChat: e.currentTarget.checked ? true : undefined })}
                />
              </SimpleGrid>
            ) : (
              <Text size="sm">{t('webMore.vendors.selectedVendorsN', { n: vendorIds.length })}</Text>
            )}
            <Group justify="flex-end">
              <Button disabled={!canNext0} onClick={() => setStep(1)}>
                {t('webMore.vendors.next')}
              </Button>
            </Group>
          </Stack>
        </Stepper.Step>
        <Stepper.Step label={t('webMore.vendors.stepDetails')}>
          <Stack gap="sm" mt="sm">
            <TextInput label={t('webMore.vendors.campaignName')} required value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={200} />
            <MultiSelect
              label={t('webMore.vendors.agents')}
              description={t('webMore.vendors.agentsHelp')}
              required
              searchable
              data={members.map((m) => ({ value: m.id, label: m.name }))}
              value={assignees}
              onChange={setAssignees}
              maxValues={20}
            />
            <SegmentedControl
              value={goal}
              onChange={(v) => setGoal(v as VendorOutreachGoal)}
              data={[
                { value: 'catalogue', label: t('webMore.vendors.goalCatalogue') },
                { value: 'rates', label: t('webMore.vendors.goalRates') },
                { value: 'custom', label: t('webMore.vendors.goalCustom') },
              ]}
            />
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <DateInput
                label={t('webMore.vendors.dueDate')}
                required
                value={due}
                onChange={(v) => setDue(v ? String(v).slice(0, 10) : null)}
                valueFormat="D MMM YYYY"
                minDate={new Date()}
              />
              <Stack gap={4}>
                <Switch label={t('webMore.vendors.repeat')} checked={repeat} onChange={(e) => setRepeat(e.currentTarget.checked)} mt={24} />
                {repeat && (
                  <NumberInput
                    size="xs"
                    min={30}
                    max={365}
                    value={repeatDays}
                    onChange={(v) => setRepeatDays(Math.min(365, Math.max(30, Number(v) || 90)))}
                    suffix={` ${t('webMore.vendors.days')}`}
                  />
                )}
              </Stack>
            </SimpleGrid>
            <Textarea
              label={t('webMore.vendors.messageText')}
              description={t('webMore.vendors.templateHelp')}
              placeholder={defaultTemplate}
              autosize
              minRows={3}
              maxLength={2000}
              value={template}
              onChange={(e) => setTemplate(e.currentTarget.value)}
            />
            <Group justify="space-between">
              <Button variant="default" onClick={() => setStep(0)}>
                {t('webMore.vendors.back')}
              </Button>
              <Button disabled={!canNext1} onClick={goPreview}>
                {t('webMore.vendors.previewBtn')}
              </Button>
            </Group>
          </Stack>
        </Stepper.Step>
        <Stepper.Step label={t('webMore.vendors.stepConfirm')}>
          <Stack gap="sm" mt="sm">
            {preview.isPending && <Text size="sm">{t('webMore.vendors.counting')}</Text>}
            {preview.isError && (
              <Alert color="danger" variant="light">
                {errText(preview.error, t)}
              </Alert>
            )}
            {preview.data && (
              <>
                <Text size="sm" fw={600}>
                  {t('webMore.vendors.previewCount', { n: preview.data.vendorCount })}
                </Text>
                <List size="sm">
                  {preview.data.perAgent.map((a) => (
                    <List.Item key={a.userId}>{t('webMore.vendors.perAgentLine', { name: memberName(a.userId), n: a.count })}</List.Item>
                  ))}
                </List>
                {preview.data.skipped.length > 0 && (
                  <Alert color="caution" variant="light" title={t('webMore.vendors.skippedN', { n: preview.data.skipped.length })}>
                    <Text size="xs">
                      {Object.entries(
                        preview.data.skipped.reduce<Record<string, number>>((acc, s) => {
                          acc[s.reason] = (acc[s.reason] ?? 0) + 1;
                          return acc;
                        }, {}),
                      )
                        .map(([reason, n]) => `${skipReasonLabel(reason, t)}: ${n}`)
                        .join(' · ')}
                    </Text>
                  </Alert>
                )}
                <Text size="xs" c="dimmed">
                  {t('webMore.vendors.ownerStays')}
                </Text>
              </>
            )}
            <Group justify="space-between">
              <Button variant="default" onClick={() => setStep(1)}>
                {t('webMore.vendors.back')}
              </Button>
              <Button loading={create.isPending} disabled={!preview.data?.vendorCount} onClick={() => create.mutate()}>
                {t('webMore.vendors.createTasks', { n: preview.data?.vendorCount ?? 0 })}
              </Button>
            </Group>
          </Stack>
        </Stepper.Step>
      </Stepper>
    </Modal>
  );
}
