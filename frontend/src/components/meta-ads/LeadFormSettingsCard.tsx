'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type AutoReply = {
  enabled: boolean;
  whatsappInstanceId: string | null;
  templateId: string | null;
  templateName: string | null;
  templateLanguage: string | null;
  templateBodyVars: string[];
  text: string | null;
};

type Kind = 'doubletick_template' | 'meta_template' | 'text';

type SettingsView = {
  settings: { createLeads: boolean; autoReply: AutoReply; serviceAreas?: string[] };
  pageId: string | null;
  webhook: { ok: boolean; at: string; error?: string } | null;
  last7Days: Record<string, number>;
  lastReceivedAt: string | null;
  instances: { id: string; name: string; phoneNumber: string | null; provider: string; connected: boolean; kind: Kind }[];
  placeholders: string[];
};

type TemplatesView = {
  kind: Kind;
  templates: { id: string | null; name: string; language: string; bodyText: string; variables: number }[];
};

type ImportResult =
  | { ok: false; error: string }
  | {
      ok: true;
      dryRun: boolean;
      days: number;
      found: number;
      checked: number;
      note?: string;
      counts: Record<string, number>;
    };

const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '—';

/** Meta Ads settings → form submissions become CRM leads in seconds + the first WhatsApp message. */
export function LeadFormSettingsCard({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/lead-form-settings`;
  const key = ['meta-lead-form-settings', organizationId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<SettingsView>(base) });
  const [draft, setDraft] = useState<AutoReply | null>(null);
  const [days, setDays] = useState<number>(7);
  const [result, setResult] = useState<ImportResult | null>(null);
  useEffect(() => {
    if (data) setDraft(data.settings.autoReply);
  }, [data]);

  const instanceId = draft?.whatsappInstanceId ?? null;
  const instance = data?.instances.find((i) => i.id === instanceId) ?? null;
  const templates = useQuery({
    queryKey: ['meta-lead-form-templates', organizationId, instanceId],
    queryFn: () => api.get<TemplatesView>(`${base}/templates?instanceId=${instanceId}`),
    enabled: !!instanceId && !!instance && instance.kind !== 'text',
    retry: false,
  });

  const set = (v: SettingsView) => qc.setQueryData(key, v);
  const save = useMutation({
    mutationFn: (patch: { createLeads?: boolean; serviceAreas?: string[]; autoReply?: Partial<AutoReply> }) => api.patch<SettingsView>(base, patch),
    onSuccess: (v) => {
      set(v);
      notifications.show({ color: 'success', message: t('webSettings.metaLeadForms.saved') });
    },
    onError,
  });
  const subscribe = useMutation({ mutationFn: () => api.post<SettingsView>(`${base}/subscribe`, {}), onSuccess: set, onError });
  const runImport = useMutation({
    mutationFn: (dryRun: boolean) => api.post<ImportResult>(`${base}/import`, { days, dryRun }),
    onSuccess: (r) => {
      setResult(r);
      if (r.ok && !r.dryRun) qc.invalidateQueries({ queryKey: key });
    },
    onError,
  });

  if (!data || !draft) return null;
  const s = data.settings;
  const patch = (p: Partial<AutoReply>) => setDraft((d) => ({ ...(d as AutoReply), ...p }));
  const kind: Kind | null = instance?.kind ?? null;
  const list = templates.data?.templates ?? [];
  const chosen =
    kind === 'doubletick_template'
      ? list.find((x) => x.id === draft.templateId)
      : kind === 'meta_template'
        ? list.find((x) => x.name === draft.templateName && x.language === (draft.templateLanguage ?? x.language))
        : undefined;
  const templateValue = chosen ? (kind === 'doubletick_template' ? chosen.id! : `${chosen.name}|${chosen.language}`) : null;
  const vars = kind === 'meta_template' ? (chosen?.variables ?? draft.templateBodyVars.length) : 0;
  const c = result && result.ok ? result.counts : null;
  // The text shows the literal {{name}} / {{city}} the owner can type.
  const placeholdersHelp = t('webSettings.metaLeadForms.placeholders', { name: '{name}', city: '{city}' });

  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" mb={4}>
        <Title order={4}>{t('webSettings.metaLeadForms.title')}</Title>
        <Switch
          checked={s.createLeads}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ createLeads: e.currentTarget.checked })}
          label={t('webSettings.metaLeadForms.createLeads')}
        />
      </Group>
      <Text size="sm" c="dimmed" mb="md">{t('webSettings.metaLeadForms.help')}</Text>
      <TagsInput
        mb="md"
        label={t('webSettings.metaLeadForms.serviceAreas')}
        description={t('webSettings.metaLeadForms.serviceAreasHelp')}
        placeholder={t('webSettings.metaLeadForms.serviceAreasPlaceholder')}
        value={s.serviceAreas ?? []}
        disabled={save.isPending}
        maxTags={50}
        onChange={(v) => save.mutate({ serviceAreas: v })}
      />

      <Group gap="xs" mb="xs">
        {data.webhook?.ok ? (
          <Badge color="success" variant="light">{t('webSettings.metaLeadForms.realtimeOn')}</Badge>
        ) : (
          <Badge color="gray" variant="light">{t('webSettings.metaLeadForms.realtimeOff')}</Badge>
        )}
        <Badge variant="light">
          {t('webSettings.metaLeadForms.last7', {
            created: data.last7Days.created ?? 0,
            merged: data.last7Days.merged ?? 0,
            skipped: data.last7Days.skipped ?? 0,
          })}
        </Badge>
        <Text size="xs" c="dimmed">{t('webSettings.metaLeadForms.lastLead', { when: when(data.lastReceivedAt) })}</Text>
        <Button size="compact-xs" variant="subtle" loading={subscribe.isPending} onClick={() => subscribe.mutate()}>
          {t('webSettings.metaLeadForms.connectRealtime')}
        </Button>
      </Group>
      {!data.pageId && <Alert color="warning" mb="xs">{t('webSettings.metaLeadForms.noPage')}</Alert>}
      {data.webhook && !data.webhook.ok && (
        <Alert color="warning" mb="xs">{t('webSettings.metaLeadForms.realtimeError', { error: data.webhook.error ?? '' })}</Alert>
      )}

      <Divider my="md" />
      <Group justify="space-between" mb={4}>
        <Text fw={600}>{t('webSettings.metaLeadForms.autoReplyTitle')}</Text>
        <Switch checked={draft.enabled} onChange={(e) => patch({ enabled: e.currentTarget.checked })} label={t('webSettings.metaLeadForms.autoReplyOn')} />
      </Group>
      <Text size="sm" c="dimmed" mb="sm">{t('webSettings.metaLeadForms.autoReplyHelp')}</Text>
      <Stack gap="sm" maw={560}>
        <Select
          label={t('webSettings.metaLeadForms.number')}
          placeholder={t('webSettings.metaLeadForms.numberPick')}
          data={data.instances.map((i) => ({
            value: i.id,
            label: `${i.name}${i.phoneNumber ? ` · ${i.phoneNumber}` : ''}${i.connected ? '' : ` (${t('webSettings.metaLeadForms.notConnected')})`}`,
          }))}
          value={draft.whatsappInstanceId}
          onChange={(v) => patch({ whatsappInstanceId: v, templateId: null, templateName: null, templateLanguage: null, templateBodyVars: [] })}
        />
        {kind && kind !== 'text' && (
          <Select
            label={t('webSettings.metaLeadForms.template')}
            description={t('webSettings.metaLeadForms.templateHelp')}
            placeholder={templates.isLoading ? t('webSettings.metaLeadForms.loading') : t('webSettings.metaLeadForms.templatePick')}
            nothingFoundMessage={t('webSettings.metaLeadForms.noTemplates')}
            searchable
            data={list.map((x) => ({
              value: kind === 'doubletick_template' ? x.id! : `${x.name}|${x.language}`,
              label: `${x.name} (${x.language})`,
            }))}
            value={templateValue}
            onChange={(v) => {
              const picked = list.find((x) => (kind === 'doubletick_template' ? x.id === v : `${x.name}|${x.language}` === v));
              if (!picked) return patch({ templateId: null, templateName: null, templateLanguage: null, templateBodyVars: [] });
              if (kind === 'doubletick_template') return patch({ templateId: picked.id, templateName: null, templateLanguage: null, templateBodyVars: [] });
              patch({
                templateId: null,
                templateName: picked.name,
                templateLanguage: picked.language,
                templateBodyVars: Array.from({ length: picked.variables }, (_, i) => draft.templateBodyVars[i] ?? (i === 0 ? '{{name}}' : '')),
              });
            }}
          />
        )}
        {templates.isError && <Text size="xs" c="danger">{(templates.error as Error).message}</Text>}
        {chosen?.bodyText && <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>{chosen.bodyText}</Text>}
        {kind === 'meta_template' &&
          Array.from({ length: vars }, (_, i) => (
            <TextInput
              key={i}
              label={t('webSettings.metaLeadForms.variable', { n: i + 1 })}
              description={i === 0 ? placeholdersHelp : undefined}
              value={draft.templateBodyVars[i] ?? ''}
              onChange={(e) => {
                const next = Array.from({ length: vars }, (_, k) => draft.templateBodyVars[k] ?? '');
                next[i] = e.currentTarget.value;
                patch({ templateBodyVars: next });
              }}
            />
          ))}
        {kind === 'text' && (
          <Textarea
            label={t('webSettings.metaLeadForms.text')}
            description={placeholdersHelp}
            autosize
            minRows={2}
            maxLength={1000}
            value={draft.text ?? ''}
            onChange={(e) => patch({ text: e.currentTarget.value })}
          />
        )}
        <Group>
          <Button loading={save.isPending} onClick={() => save.mutate({ autoReply: { ...draft, text: draft.text?.trim() ? draft.text : null } })}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>

      <Divider my="md" />
      <Text fw={600} mb={4}>{t('webSettings.metaLeadForms.importTitle')}</Text>
      <Text size="sm" c="dimmed" mb="sm">{t('webSettings.metaLeadForms.importHelp')}</Text>
      <Group align="flex-end">
        <NumberInput label={t('webSettings.metaLeadForms.importDays')} min={1} max={90} w={140} value={days} onChange={(v) => { setDays(Number(v) || 7); setResult(null); }} />
        <Button variant="light" loading={runImport.isPending && runImport.variables === true} onClick={() => runImport.mutate(true)}>
          {t('webSettings.metaLeadForms.importCheck')}
        </Button>
        {c && result?.ok && result.dryRun && (c.create ?? 0) + (c.merge ?? 0) > 0 && (
          <Button
            loading={runImport.isPending && runImport.variables === false}
            onClick={() => void askConfirm(t('webSettings.metaLeadForms.importConfirm', { create: c.create ?? 0, merge: c.merge ?? 0 })).then((ok) => ok && runImport.mutate(false))}
          >
            {t('webSettings.metaLeadForms.importNow')}
          </Button>
        )}
      </Group>
      {result && !result.ok && <Alert color="danger" mt="sm">{result.error}</Alert>}
      {c && result?.ok && (
        <Alert color={result.dryRun ? 'info' : 'success'} mt="sm">
          {t(result.dryRun ? 'webSettings.metaLeadForms.importPreview' : 'webSettings.metaLeadForms.importDone', {
            found: result.checked,
            create: c.create ?? 0,
            merge: c.merge ?? 0,
            skip: c.skip ?? 0,
            done: c.alreadyDone ?? 0,
            failed: c.failed ?? 0,
          })}
          {result.note ? ` ${result.note}` : ''}
        </Alert>
      )}
    </Paper>
  );
}
