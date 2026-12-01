'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import {
  Autocomplete,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconCheck, IconKey, IconRoute, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

export type AiProviderId = 'gemini' | 'claude' | 'openai' | 'groq' | 'self_hosted';
type KeyStatus = Record<AiProviderId, { saved: boolean; hint: string | null }>;
/**
 * The AI services an org can route to a provider + model. Keep in step with AI_SERVICES in
 * backend/src/modules/ai/utils/ai-service-routing.util.ts (the backend rejects unknown ids).
 */
export const AI_SERVICE_IDS = [
  'replies',
  'checks',
  'decisions',
  'extraction',
  'tasks',
  'calls',
  'marketing',
  'video_scripts',
  'assistant',
  'web_capture',
] as const;
export type ServiceId = (typeof AI_SERVICE_IDS)[number];
type Effort = 'low' | 'medium' | 'high';
type Route = { provider: AiProviderId; model: string; effort?: Effort };

export const PROVIDER_NAMES: Record<AiProviderId, string> = {
  gemini: 'Google Gemini',
  claude: 'Anthropic Claude',
  openai: 'OpenAI',
  groq: 'Groq',
  self_hosted: 'OpenAI-compatible (OpenRouter, DeepSeek, Ollama)',
};

const PROVIDER_HELP: Record<AiProviderId, AppKey> = {
  gemini: 'webSettings.aiKeys.geminiHelp',
  claude: 'webSettings.aiKeys.claudeHelp',
  openai: 'webSettings.aiKeys.openaiHelp',
  groq: 'webSettings.aiKeys.groqHelp',
  self_hosted: 'webSettings.aiKeys.selfHostedHelp',
};

const SERVICE_TEXT: Record<ServiceId, { label: AppKey; help: AppKey }> = {
  replies: { label: 'webSettings.aiKeys.svcReplies', help: 'webSettings.aiKeys.svcRepliesHelp' },
  checks: { label: 'webSettings.aiKeys.svcChecks', help: 'webSettings.aiKeys.svcChecksHelp' },
  decisions: { label: 'webSettings.aiKeys.svcDecisions', help: 'webSettings.aiKeys.svcDecisionsHelp' },
  extraction: { label: 'webSettings.aiKeys.svcExtraction', help: 'webSettings.aiKeys.svcExtractionHelp' },
  tasks: { label: 'webSettings.aiKeys.svcTasks', help: 'webSettings.aiKeys.svcTasksHelp' },
  calls: { label: 'webSettings.aiKeys.svcCalls', help: 'webSettings.aiKeys.svcCallsHelp' },
  marketing: { label: 'webSettings.aiKeys.svcMarketing', help: 'webSettings.aiKeys.svcMarketingHelp' },
  video_scripts: { label: 'webSettings.aiKeys.svcVideoScripts', help: 'webSettings.aiKeys.svcVideoScriptsHelp' },
  assistant: { label: 'webSettings.aiKeys.svcAssistant', help: 'webSettings.aiKeys.svcAssistantHelp' },
  web_capture: { label: 'webSettings.aiKeys.svcWebCapture', help: 'webSettings.aiKeys.svcWebCaptureHelp' },
};

/** Rows of the "Models per service" card, in display order. */
export const SERVICES: ReadonlyArray<{ id: ServiceId; label: AppKey; help: AppKey }> = AI_SERVICE_IDS.map(
  (id) => ({ id, ...SERVICE_TEXT[id] }),
);

const MAIN = 'main';

/**
 * Where the cards read and save: the workspace's own settings (default) or, in System Console →
 * AI platform, the platform keys every workspace runs on.
 */
export type AiSettingsEndpoints = { save: string; listModels: string; settingsQueryKey: string };
const DEFAULT_ENDPOINTS: AiSettingsEndpoints = {
  save: 'ai/settings/models',
  listModels: 'ai/models',
  settingsQueryKey: 'ai-settings',
};
const EndpointsContext = createContext<AiSettingsEndpoints>(DEFAULT_ENDPOINTS);
export const AiSettingsEndpointsProvider = EndpointsContext.Provider;

function useSaveModels() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const endpoints = useContext(EndpointsContext);
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.put<{ keyChecks?: Record<string, string> }>(endpoints.save, body),
    onSuccess: (res) => {
      const untested = Object.values(res?.keyChecks || {}).some((v) => v !== 'key works');
      notifications.show({
        title: t('app.saved'),
        message: untested ? t('webSettings.aiKeys.savedUntested') : t('webSettings.aiKeys.saved'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      void queryClient.invalidateQueries({ queryKey: [endpoints.settingsQueryKey] });
      void queryClient.invalidateQueries({ queryKey: ['ai-service-models'] });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('webSettings.aiKeys.saveFailed'),
        color: 'danger',
      });
    },
  });
}

/** One key per provider. Keys are write-only: only "saved ••••x9Kq" ever comes back. */
export function ProviderKeysCard({ aiSettings }: { aiSettings: any }) {
  const { t } = useT();
  const status: KeyStatus | undefined = aiSettings?.providerKeyStatus;
  return (
    <Paper withBorder p="xl" radius="md">
      <Stack gap="md">
        <div>
          <Group gap="xs">
            <IconKey size={18} />
            <Text fw={500} size="lg">{t('webSettings.aiKeys.title')}</Text>
          </Group>
          <Text c="dimmed" size="sm">{t('webSettings.aiKeys.help')}</Text>
        </div>
        {(Object.keys(PROVIDER_NAMES) as AiProviderId[]).map((p) => (
          <ProviderKeyRow
            key={p}
            provider={p}
            saved={!!status?.[p]?.saved}
            hint={status?.[p]?.hint ?? null}
            baseUrl={aiSettings?.baseUrl || aiSettings?.fallbackBaseUrl || ''}
          />
        ))}
      </Stack>
    </Paper>
  );
}

function ProviderKeyRow({
  provider,
  saved,
  hint,
  baseUrl,
}: {
  provider: AiProviderId;
  saved: boolean;
  hint: string | null;
  baseUrl: string;
}) {
  const { t } = useT();
  const [key, setKey] = useState('');
  const [url, setUrl] = useState(baseUrl);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const save = useSaveModels();
  useEffect(() => setUrl(baseUrl), [baseUrl]);

  const isSelfHosted = provider === 'self_hosted';
  const urlChanged = isSelfHosted && url.trim() !== baseUrl;
  const submit = () => {
    const body: Record<string, unknown> = {};
    if (key.trim()) body.providerKeys = { [provider]: key.trim() };
    if (urlChanged) body.baseUrl = url.trim();
    save.mutate(body, { onSuccess: () => setKey('') });
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <div>
            <Text fw={500}>{PROVIDER_NAMES[provider]}</Text>
            <Text c="dimmed" size="xs">{t(PROVIDER_HELP[provider])}</Text>
          </div>
          {saved ? (
            <Badge color="success" variant="light">
              {t('webSettings.aiKeys.keySaved', { hint: hint || '••••' })}
            </Badge>
          ) : (
            <Badge color="gray" variant="light">{t('webSettings.aiKeys.noKey')}</Badge>
          )}
        </Group>
        {isSelfHosted && (
          <TextInput
            label={t('webSettings.ai.baseUrl')}
            description={t('webSettings.aiKeys.baseUrlHelp')}
            placeholder="https://openrouter.ai/api/v1"
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
        )}
        <Group align="flex-end" gap="sm" wrap="wrap">
          <PasswordInput
            style={{ flex: 1, minWidth: 220 }}
            label={saved ? t('webSettings.aiKeys.replaceKey') : t('webSettings.aiKeys.addKey')}
            placeholder={t('webSettings.aiKeys.keyPh')}
            autoComplete="new-password"
            value={key}
            onChange={(e) => setKey(e.currentTarget.value)}
          />
          <Button onClick={submit} loading={save.isPending} disabled={!key.trim() && !urlChanged}>
            {t('webSettings.aiKeys.testSave')}
          </Button>
          {saved && (
            <Button
              variant="subtle"
              color="danger"
              leftSection={<IconTrash size={14} />}
              onClick={() => setConfirmRemove(true)}
            >
              {t('webSettings.aiKeys.remove')}
            </Button>
          )}
        </Group>
      </Stack>
      <Modal
        opened={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t('webSettings.aiKeys.removeTitle', { provider: PROVIDER_NAMES[provider] })}
      >
        <Stack>
          <Text size="sm">{t('webSettings.aiKeys.removeBody')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmRemove(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="danger"
              loading={save.isPending}
              onClick={() =>
                save.mutate(
                  { providerKeys: { [provider]: null } },
                  { onSuccess: () => setConfirmRemove(false) },
                )
              }
            >
              {t('webSettings.aiKeys.remove')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}

/** Which provider + model each group of AI jobs runs on. Photos / audio / embeddings stay on Gemini. */
export function ServiceModelsCard({ aiSettings }: { aiSettings: any }) {
  const { t } = useT();
  const save = useSaveModels();
  const status: KeyStatus | undefined = aiSettings?.providerKeyStatus;
  const savedRoutes: Partial<Record<ServiceId, Route>> = aiSettings?.serviceModels || {};
  const [routes, setRoutes] = useState<Partial<Record<ServiceId, Route>>>(savedRoutes);
  useEffect(() => setRoutes(aiSettings?.serviceModels || {}), [aiSettings?.serviceModels]);

  const keyed = (Object.keys(PROVIDER_NAMES) as AiProviderId[]).filter((p) => status?.[p]?.saved);
  // A service with no saved row runs on Claude Haiku when a Claude key is saved (owner rule:
  // text on Claude, Gemini only for photos and audio); else on the main model.
  const mainLabel = status?.claude?.saved
    ? t('webSettings.aiKeys.defaultClaude')
    : t('webSettings.aiKeys.mainModel', { model: aiSettings?.model || '—' });
  const isChanged = (id: ServiceId) =>
    (routes[id]?.provider || '') !== (savedRoutes[id]?.provider || '') ||
    (routes[id]?.model || '') !== (savedRoutes[id]?.model || '') ||
    (routes[id]?.effort || '') !== (savedRoutes[id]?.effort || '');
  const changed = SERVICES.some((s) => isChanged(s.id));
  const incomplete = SERVICES.some((s) => routes[s.id] && !routes[s.id]!.model.trim());

  const submit = () => {
    // Only the rows that changed: the backend merges serviceModels by service.
    const serviceModels: Record<string, Route | null> = {};
    for (const s of SERVICES) {
      if (!isChanged(s.id)) continue;
      const r = routes[s.id];
      serviceModels[s.id] =
        r && r.model.trim()
          ? {
              provider: r.provider,
              model: r.model.trim(),
              ...(r.provider === 'claude' && r.effort ? { effort: r.effort } : {}),
            }
          : null;
    }
    save.mutate({ serviceModels });
  };

  return (
    <Paper withBorder p="xl" radius="md">
      <Stack gap="md">
        <div>
          <Group gap="xs">
            <IconRoute size={18} />
            <Text fw={500} size="lg">{t('webSettings.aiKeys.servicesTitle')}</Text>
          </Group>
          <Text c="dimmed" size="sm">{t('webSettings.aiKeys.servicesHelp')}</Text>
        </div>
        {SERVICES.map((s) => (
          <ServiceRow
            key={s.id}
            label={t(s.label)}
            help={t(s.help)}
            route={routes[s.id] || null}
            providers={keyed}
            mainLabel={mainLabel}
            onChange={(r) => setRoutes((prev) => ({ ...prev, [s.id]: r || undefined }))}
          />
        ))}
        <Text c="dimmed" size="xs">{t('webSettings.aiKeys.geminiOnly')}</Text>
        <Group justify="flex-end">
          <Button onClick={submit} loading={save.isPending} disabled={!changed || incomplete}>
            {t('webSettings.aiKeys.saveServices')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

function ServiceRow({
  label,
  help,
  route,
  providers,
  mainLabel,
  onChange,
}: {
  label: string;
  help: string;
  route: Route | null;
  providers: AiProviderId[];
  mainLabel: string;
  onChange: (r: Route | null) => void;
}) {
  const { t } = useT();
  const provider = route?.provider || null;
  const endpoints = useContext(EndpointsContext);
  const { data: models, isFetching } = useQuery({
    queryKey: ['ai-service-models', endpoints.listModels, provider],
    queryFn: () => api.post<Array<{ value: string; label: string }>>(endpoints.listModels, { provider }),
    enabled: !!provider,
    staleTime: 5 * 60 * 1000,
  });
  const options = Array.isArray(models) ? models.map((m) => m.value) : [];

  const providerOptions = [
    { value: MAIN, label: mainLabel },
    ...providers.map((p) => ({ value: p, label: PROVIDER_NAMES[p] })),
    // A saved route whose key was removed still shows, so it can be changed.
    ...(provider && !providers.includes(provider)
      ? [{ value: provider, label: `${PROVIDER_NAMES[provider]} (${t('webSettings.aiKeys.noKey')})` }]
      : []),
  ];

  return (
    <Group align="flex-end" gap="sm" wrap="wrap">
      <div style={{ flex: '1 1 220px' }}>
        <Text fw={500} size="sm">{label}</Text>
        <Text c="dimmed" size="xs">{help}</Text>
      </div>
      <Select
        style={{ flex: '1 1 180px' }}
        label={t('webSettings.ai.provider')}
        data={providerOptions}
        value={provider || MAIN}
        allowDeselect={false}
        onChange={(v) =>
          onChange(!v || v === MAIN ? null : { provider: v as AiProviderId, model: '' })
        }
      />
      <Autocomplete
        style={{ flex: '1 1 220px' }}
        label={t('webSettings.ai.model')}
        placeholder={
          !provider
            ? mainLabel
            : isFetching
              ? t('webSettings.ai.loadingModels')
              : t('webSettings.aiKeys.modelPh')
        }
        disabled={!provider}
        data={options}
        limit={50}
        value={route?.model || ''}
        onChange={(m) => provider && onChange({ ...route, provider, model: m })}
      />
      {provider === 'claude' && (
        <Select
          style={{ flex: '0 1 150px' }}
          label={t('webSettings.aiKeys.effort')}
          description={t('webSettings.aiKeys.effortHelp')}
          data={[
            { value: 'low', label: t('webSettings.aiKeys.effortLow') },
            { value: 'medium', label: t('webSettings.aiKeys.effortMedium') },
            { value: 'high', label: t('webSettings.aiKeys.effortHigh') },
          ]}
          value={route?.effort || 'low'}
          allowDeselect={false}
          onChange={(v) => route && onChange({ ...route, effort: (v as Effort) || 'low' })}
        />
      )}
    </Group>
  );
}
