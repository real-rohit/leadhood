'use client';

/**
 * System Console → AI platform → Edit quality (Super Admin only; the API answers 403 to anyone
 * else). Customers pick "High quality", "Medium quality" or "Fast & low cost" before the AI edit
 * and never see a model name; here Leadhood sets which AI models each quality uses: the text model
 * for the script, the text model for the edit plan (take pick, scenes, checks), the picture model
 * and the AI video engine for scenes. Empty = the workspace's normal model.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Autocomplete, Badge, Button, Card, Group, Radio, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { ErrorBlock, LoadingBlock } from '../components/ui';

type QualityId = 'high' | 'medium' | 'fast';
interface QualityTier {
  id: QualityId;
  enabled: boolean;
  scriptModel: string | null;
  planningModel: string | null;
  imageModel: string | null;
  video: string | null;
}
interface QualityConfig {
  defaultQuality: QualityId;
  tiers: QualityTier[];
}
interface QualityView {
  config: QualityConfig;
  labels: Record<QualityId, string>;
  videoOptions: Array<{ value: string; label: string; usdPerSecond: number | null }>;
}

const KEY = ['admin', 'ai-platform', 'edit-quality'];

/** Suggestions only: any Claude, Gemini or OpenAI text model id can be typed. */
const TEXT_MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'gemini-3.1-pro-preview',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gpt-5-mini',
  'gpt-4o',
  'gpt-4o-mini',
];
const IMAGE_MODELS = ['gemini-3-pro-image-preview', 'gemini-3.1-flash-image-preview'];

const providerOf = (m: string | null) =>
  !m ? null : m.startsWith('claude-') ? 'Claude' : m.startsWith('gemini-') ? 'Gemini' : /^(gpt-|o\d)/.test(m) ? 'ChatGPT' : null;

function ModelField({
  label,
  help,
  value,
  data,
  onChange,
}: {
  label: string;
  help: string;
  value: string | null;
  data: string[];
  onChange: (v: string | null) => void;
}) {
  const provider = providerOf(value);
  return (
    <Autocomplete
      label={label}
      description={help}
      placeholder="Workspace default"
      data={data}
      value={value ?? ''}
      onChange={(v) => onChange(v.trim() ? v.trim() : null)}
      rightSection={provider ? <Badge size="xs" variant="light">{provider}</Badge> : null}
      rightSectionWidth={provider ? 70 : undefined}
    />
  );
}

export function EditQualityTab() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: KEY,
    queryFn: () => api.get<QualityView>('/admin/ai-platform/edit-quality'),
  });
  const [draft, setDraft] = useState<QualityConfig | null>(null);
  useEffect(() => {
    if (data && !draft) setDraft(data.config);
  }, [data, draft]);
  const save = useMutation({
    mutationFn: (config: QualityConfig) => api.put<QualityView>('/admin/ai-platform/edit-quality', config),
    onSuccess: (res) => {
      qc.setQueryData(KEY, res);
      setDraft(res.config);
      notifications.show({ color: 'teal', message: 'Edit quality saved' });
    },
    onError: (e: Error) => notifications.show({ color: 'red', message: e.message }),
  });

  if (isLoading) return <LoadingBlock />;
  if (isError || !data) return <ErrorBlock error={error as Error} />;
  const config = draft ?? data.config;
  const change = (id: QualityId, patch: Partial<QualityTier>) =>
    setDraft({ ...config, tiers: config.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const videoData = [
    { value: '', label: 'No AI video scenes (pictures and product photos only)' },
    ...data.videoOptions.map((o) => ({
      value: o.value,
      label: o.usdPerSecond ? `${o.label} · $${o.usdPerSecond.toFixed(2)}/s` : o.label,
    })),
  ];

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Title order={4}>Edit quality</Title>
        <Text size="sm" c="dimmed">
          Before the AI edit, customers pick one of these. They only see the quality name, never the models. Leave a
          model empty to use the workspace&apos;s normal model. Changes apply to the next AI edit.
        </Text>
      </Stack>
      <Radio.Group
        label="Picked first for a new video"
        value={config.defaultQuality}
        onChange={(v) => setDraft({ ...config, defaultQuality: v as QualityId })}
      >
        <Group mt={4}>
          {config.tiers.map((t) => (
            <Radio key={t.id} value={t.id} label={data.labels[t.id]} disabled={!t.enabled} />
          ))}
        </Group>
      </Radio.Group>
      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        {config.tiers.map((t) => (
          <Card key={t.id} withBorder radius="md" p="md">
            <Stack gap="sm">
              <Group justify="space-between" wrap="nowrap">
                <Text fw={700}>{data.labels[t.id]}</Text>
                <Switch
                  checked={t.enabled}
                  onChange={(e) => change(t.id, { enabled: e.currentTarget.checked })}
                  label={t.enabled ? 'On' : 'Off'}
                />
              </Group>
              <ModelField
                label="Script model"
                help="Writes the script and captions"
                value={t.scriptModel}
                data={TEXT_MODELS}
                onChange={(v) => change(t.id, { scriptModel: v })}
              />
              <ModelField
                label="Edit plan model"
                help="Picks the best take, plans scenes, checks the cut"
                value={t.planningModel}
                data={TEXT_MODELS}
                onChange={(v) => change(t.id, { planningModel: v })}
              />
              <ModelField
                label="Picture model"
                help="AI pictures for scenes (Gemini image models)"
                value={t.imageModel}
                data={IMAGE_MODELS}
                onChange={(v) => change(t.id, { imageModel: v })}
              />
              <Select
                label="AI video scenes"
                description="Provider model (e.g. Higgsfield) or a Studio tier"
                data={videoData}
                value={t.video ?? ''}
                onChange={(v) => change(t.id, { video: v ? v : null })}
                searchable
                allowDeselect={false}
              />
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
      <Group justify="flex-end" gap="xs">
        <Button variant="default" disabled={save.isPending} onClick={() => setDraft(data.config)}>
          Reset
        </Button>
        <Button loading={save.isPending} onClick={() => save.mutate(config)}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}
