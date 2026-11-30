'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Code,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useHotkeys, useMediaQuery } from '@mantine/hooks';
import { Shortcut, useModKey } from './states';
import { useT } from '@/i18n/app';
import { PC_KEYS, platformControlApi, type TemplateArea } from './api';
import { AREA_GROUPS, areaLabel, groupLabel } from './labels';

type Payload = Record<string, unknown>;

const ICONS = ['robot', 'headset', 'clipboard', 'shield', 'chart', 'bell', 'search', 'star'];
const COLORS = ['primary', 'accent', 'success', 'warning', 'info', 'danger', 'neutral'];
const PRESETS = ['watcher', 'assistant', 'manager', 'bot_quality'];
// Face and personality (customize-onboard): offered once the AI employee tools take them.
const EYES = ['round', 'soft', 'focused', 'wide'];
const TRAITS = ['none', 'brows', 'glasses', 'freckle'];
const TONES = ['warm', 'crisp', 'cheerful', 'calm'];
const ENERGY = ['low', 'medium', 'high'];

/** The AI employee fields people set most, as a form (everything else stays in the JSON tab). */
function AiEmployeeForm({ value, onChange, fields }: { value: Payload; onChange: (v: Payload) => void; fields: string[] }) {
  const { t } = useT();
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v === '' || v === null ? undefined : v });
  const avatar = (value.avatar as { icon?: string; color?: string } | undefined) ?? {};
  const face = (value.face as { eyes?: string; trait?: string } | undefined) ?? {};
  const persona = (value.personality as { tone?: string; energy?: string; style?: string } | undefined) ?? {};
  const sub = (k: 'face' | 'personality', cur: Record<string, unknown>, key: string, v: unknown) => set(k, { ...cur, [key]: v ?? undefined });
  return (
    <Stack gap="xs" data-testid="ai-employee-form">
      <Group grow>
        <TextInput label={t('webPlatform.emp.name')} value={String(value.name ?? '')} onChange={(e) => set('name', e.currentTarget.value)} />
        <TextInput label={t('webPlatform.emp.title')} value={String(value.title ?? '')} onChange={(e) => set('title', e.currentTarget.value)} />
      </Group>
      <Textarea
        label={t('webPlatform.emp.job')}
        description={t('webPlatform.emp.jobHelp')}
        autosize
        minRows={4}
        value={String(value.job ?? '')}
        onChange={(e) => set('job', e.currentTarget.value)}
      />
      <Group grow>
        <Select label={t('webPlatform.emp.icon')} data={ICONS} value={avatar.icon ?? null} onChange={(v) => set('avatar', { ...avatar, icon: v ?? undefined })} clearable />
        <Select label={t('webPlatform.emp.color')} data={COLORS} value={avatar.color ?? null} onChange={(v) => set('avatar', { ...avatar, color: v ?? undefined })} clearable />
        <Select label={t('webPlatform.emp.preset')} data={PRESETS} value={(value.preset as string) ?? null} onChange={(v) => set('preset', v)} clearable />
        <NumberInput
          label={t('webPlatform.emp.budget')}
          min={0}
          max={5}
          step={0.05}
          decimalScale={2}
          value={typeof value.dailyBudgetUsd === 'number' ? value.dailyBudgetUsd : ''}
          onChange={(v) => set('dailyBudgetUsd', typeof v === 'number' ? v : undefined)}
        />
      </Group>
      {fields.includes('face') ? (
        <Group grow>
          <Select label={t('webPlatform.emp.eyes')} data={EYES} value={face.eyes ?? null} onChange={(v) => sub('face', face, 'eyes', v)} clearable />
          <Select label={t('webPlatform.emp.trait')} data={TRAITS} value={face.trait ?? null} onChange={(v) => sub('face', face, 'trait', v)} clearable />
        </Group>
      ) : null}
      {fields.includes('personality') ? (
        <>
          <Group grow>
            <Select label={t('webPlatform.emp.tone')} data={TONES} value={persona.tone ?? null} onChange={(v) => sub('personality', persona, 'tone', v)} clearable />
            <Select label={t('webPlatform.emp.energy')} data={ENERGY} value={persona.energy ?? null} onChange={(v) => sub('personality', persona, 'energy', v)} clearable />
          </Group>
          <TextInput label={t('webPlatform.emp.style')} maxLength={300} value={persona.style ?? ''} onChange={(e) => sub('personality', persona, 'style', e.currentTarget.value || undefined)} />
        </>
      ) : null}
      <Text size="xs" c="dimmed">
        {t('webPlatform.emp.dutiesHelp')}
      </Text>
    </Stack>
  );
}

function parseJson(text: string): Payload | null {
  try {
    const v = JSON.parse(text || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Payload) : null;
  } catch {
    return null;
  }
}

/**
 * Create a template, or save a new version of one (templateId set). The payload is the area's own
 * fields (the arguments of its MCP tools); a tenant that is set up well can be the starting point.
 */
export function TemplateEditor({
  opened,
  onClose,
  areas,
  templateId,
  initial,
  onSaved,
}: {
  opened: boolean;
  onClose: () => void;
  areas: TemplateArea[];
  templateId?: string;
  initial?: { area: string; name: string; description?: string | null; payload: Payload };
  onSaved?: (id: string) => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [area, setArea] = useState<string | null>(initial?.area ?? null);
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [note, setNote] = useState('');
  const [payload, setPayload] = useState<Payload>(initial?.payload ?? {});
  const [json, setJson] = useState(JSON.stringify(initial?.payload ?? {}, null, 2));
  const [view, setView] = useState<string | null>('form');
  const [captureOrg, setCaptureOrg] = useState<string | null>(null);
  const [captureId, setCaptureId] = useState('');

  useEffect(() => {
    if (!opened) return;
    setArea(initial?.area ?? null);
    setName(initial?.name ?? '');
    setDescription(initial?.description ?? '');
    setNote('');
    setPayload(initial?.payload ?? {});
    setJson(JSON.stringify(initial?.payload ?? {}, null, 2));
    setView(initial?.area === 'ai_employee' || !initial ? 'form' : 'json');
    // Reset only when the modal opens: `initial` is a fresh object on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const spec = areas.find((a) => a.key === area);
  // Only AI employees have a form; every other area edits its fields as JSON.
  useEffect(() => {
    if (area && area !== 'ai_employee') setView('json');
  }, [area]);
  const tenants = useQuery({ queryKey: PC_KEYS.tenants, queryFn: () => platformControlApi.tenants(), enabled: opened, staleTime: 60_000 });
  const areaOptions = useMemo(
    () =>
      AREA_GROUPS.map((g) => ({
        group: groupLabel(t, g),
        items: areas.filter((a) => a.group === g).map((a) => ({ value: a.key, label: areaLabel(t, a.key) })),
      })).filter((g) => g.items.length),
    [areas, t],
  );

  const updatePayload = (next: Payload) => {
    setPayload(next);
    setJson(JSON.stringify(next, null, 2));
  };
  const jsonValue = parseJson(json);

  const capture = useMutation({
    mutationFn: () => platformControlApi.capture({ area: area!, organizationId: captureOrg!, targetId: captureId.trim() || undefined }),
    onSuccess: (res) => {
      updatePayload(res.payload);
      notifications.show({ color: 'success', message: t('webPlatform.editor.captured') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const save = useMutation({
    mutationFn: () => {
      const body = jsonValue ?? payload;
      return templateId
        ? platformControlApi.saveVersion(templateId, { payload: body, note: note || undefined, name: name || undefined, description: description || undefined })
        : platformControlApi.create({ area: area!, name, description: description || undefined, payload: body, note: note || undefined });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: PC_KEYS.all });
      notifications.show({
        color: 'success',
        message: res.ignoredFields?.length
          ? t('webPlatform.editor.savedIgnored', { v: res.version, fields: res.ignoredFields.join(', ') })
          : t('webPlatform.editor.saved', { v: res.version }),
      });
      onSaved?.(res.templateId);
      onClose();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const canSave = !!spec && !!jsonValue && (!!templateId || !!name.trim());
  const mod = useModKey();
  const phone = useMediaQuery('(max-width: 36em)') ?? false;
  // [] = also while typing (a modifier combo never types text).
  useHotkeys([['mod+Enter', () => opened && canSave && !save.isPending && save.mutate()]], []);

  return (
    <Modal opened={opened} onClose={onClose} size="xl" fullScreen={phone} title={templateId ? t('webPlatform.editor.newVersion') : t('webPlatform.editor.newTemplate')}>
      <Stack gap="sm">
        <Group grow align="flex-start">
          <Select
            label={t('webPlatform.editor.area')}
            data={areaOptions}
            value={area}
            onChange={setArea}
            disabled={!!templateId}
            searchable
            data-testid="template-area"
          />
          <TextInput label={t('webPlatform.editor.name')} value={name} onChange={(e) => setName(e.currentTarget.value)} required={!templateId} data-testid="template-name" />
        </Group>
        <TextInput label={t('webPlatform.editor.description')} value={description ?? ''} onChange={(e) => setDescription(e.currentTarget.value)} />
        {spec ? (
          <>
            <Group align="flex-end" gap="xs">
              <Select
                label={t('webPlatform.editor.captureFrom')}
                data={(tenants.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name }))}
                value={captureOrg}
                onChange={setCaptureOrg}
                searchable
                clearable
                w={260}
              />
              {spec.kind === 'item' ? (
                <TextInput label={t('webPlatform.editor.captureId')} value={captureId} onChange={(e) => setCaptureId(e.currentTarget.value)} w={260} />
              ) : null}
              <Button variant="light" disabled={!captureOrg || (spec.kind === 'item' && !captureId.trim())} loading={capture.isPending} onClick={() => capture.mutate()}>
                {t('webPlatform.editor.capture')}
              </Button>
            </Group>
            <Tabs value={view} onChange={setView}>
              <Tabs.List>
                {spec.key === 'ai_employee' ? <Tabs.Tab value="form">{t('webPlatform.editor.form')}</Tabs.Tab> : null}
                <Tabs.Tab value="json">{t('webPlatform.editor.json')}</Tabs.Tab>
              </Tabs.List>
              {spec.key === 'ai_employee' ? (
                <Tabs.Panel value="form" pt="sm">
                  <AiEmployeeForm value={jsonValue ?? payload} onChange={updatePayload} fields={spec.fields} />
                </Tabs.Panel>
              ) : null}
              <Tabs.Panel value="json" pt="sm">
                <Textarea
                  autosize
                  minRows={10}
                  maxRows={24}
                  styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }}
                  value={json}
                  onChange={(e) => setJson(e.currentTarget.value)}
                  error={jsonValue ? undefined : t('webPlatform.editor.badJson')}
                  data-testid="template-json"
                />
                <Text size="xs" c="dimmed" mt={4}>
                  {t('webPlatform.editor.fields')} <Code>{spec.fields.join(', ')}</Code>
                </Text>
              </Tabs.Panel>
            </Tabs>
            <TextInput label={t('webPlatform.editor.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          </>
        ) : (
          <Alert color="info">{t('webPlatform.editor.pickArea')}</Alert>
        )}
        <Group justify="flex-end" gap="xs">
          <Shortcut keys={[mod, 'Enter']} />
          <Button variant="subtle" onClick={onClose}>
            {t('webPlatform.cancel')}
          </Button>
          <Button
            onClick={() => save.mutate()}
            loading={save.isPending}
            disabled={!canSave}
            data-testid="template-save"
          >
            {templateId ? t('webPlatform.editor.saveVersion') : t('webPlatform.editor.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
