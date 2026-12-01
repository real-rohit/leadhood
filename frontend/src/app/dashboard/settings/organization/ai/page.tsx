'use client';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';

import { useState, useEffect } from 'react';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Title,
  Text,
  Paper,
  Stack,
  Group,
  Select,
  Button,
  Divider,
  Switch,
  Alert,
  Tabs,
  Badge,
  Skeleton,
  Modal,
  Progress,
  ActionIcon,
  ThemeIcon,
  PasswordInput,
} from '@mantine/core';
import {
  IconSparkles,
  IconInfoCircle,
  IconCheck,
  IconServerCog,
  IconAlertTriangle,
  IconRefresh,
  IconHistory,
  IconPlayerPlay,
  IconPlayerStop,
  IconPhoneCall,
  IconMessageDots,
  IconLanguage,
  IconKey,
  IconTrash,
  IconVideo,
} from '@tabler/icons-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';
import { spentCreditsForUsd, useCreditsPerUsd } from '@/utils/ai-credits-rate';
import { VastuModelSelect } from '@/components/vastu/VastuModelSelect';
import { ChatBrainV3Card } from '@/components/ai-settings/ChatBrainV3Card';
import { NewAiSetupCard } from '@/components/ai-settings/NewAiSetupCard';
import {
  ProviderKeysCard,
  ServiceModelsCard,
  PROVIDER_NAMES,
  type AiProviderId,
} from '@/components/ai/AiKeysAndServices';
import { APP_LANGUAGE_SELECT, isAppLanguage, type AppLanguage } from '@/i18n/languages';

type TaskBriefLanguage = AppLanguage;

/** English / Hinglish / Hindi read their own words; the rest show their own name. */
const TASK_BRIEF_LANGUAGES: Array<{ value: TaskBriefLanguage; label?: AppKey; name: string }> = APP_LANGUAGE_SELECT.map(
  (o) => ({
    value: o.value,
    name: o.label,
    label:
      o.value === 'english'
        ? 'webSettings.ai.langEnglish'
        : o.value === 'hinglish'
          ? 'webSettings.ai.langHinglish'
          : o.value === 'hindi'
            ? 'webSettings.ai.langHindi'
            : undefined,
  }),
);

const languageName = (value?: string | null) =>
  TASK_BRIEF_LANGUAGES.find((l) => l.value === value)?.name ?? 'English';

type BriefRegenStatus = {
  status: 'idle' | 'running' | 'done';
  language?: TaskBriefLanguage;
  total?: number;
  done?: number;
  failed?: number;
  startedAt?: string | null;
  finishedAt?: string | null;
};

/** Org-wide language for the AI "Customer said / Do this" box on task cards. */
function TaskBriefLanguageCard() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const canRewrite =
    !!userProfile?.isSuperAdmin ||
    userProfile?.role === 'owner' ||
    userProfile?.role === 'admin';

  const [language, setLanguage] = useState<TaskBriefLanguage>('english');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [polling, setPolling] = useState(false);

  const { data: orgSettings } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
  });

  useEffect(() => {
    const saved = orgSettings?.taskBriefLanguage;
    if (isAppLanguage(saved)) {
      setLanguage(saved);
    }
  }, [orgSettings]);

  const saveLanguage = useMutation({
    mutationFn: (value: TaskBriefLanguage) =>
      api.patch('/organizations/settings', { taskBriefLanguage: value }),
    onSuccess: (_data, value) => {
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.ai.langSaved', { lang: languageName(value) }),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      void queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
    },
    onError: (err: any) => {
      const saved = orgSettings?.taskBriefLanguage;
      setLanguage(
        isAppLanguage(saved) ? saved : 'english',
      );
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('webSettings.ai.langSaveFailed'),
        color: 'danger',
      });
    },
  });

  const { data: regen } = useQuery({
    queryKey: ['task-brief-regenerate-status'],
    queryFn: () => api.get<BriefRegenStatus>('/tasks/briefs/regenerate'),
    enabled: canRewrite,
    refetchInterval: polling ? 3000 : false,
  });

  // Resume progress on page load if a run is still going; stop + refresh cards when done.
  useEffect(() => {
    if (!regen) return;
    if (regen.status === 'running') {
      setPolling(true);
    } else if (polling) {
      setPolling(false);
      if (regen.status === 'done') {
        void queryClient.invalidateQueries({ queryKey: ['escalationTasks'] });
      }
    }
  }, [regen, polling, queryClient]);

  const startRegen = useMutation({
    mutationFn: () => api.post<BriefRegenStatus>('/tasks/briefs/regenerate', {}),
    onSuccess: (data) => {
      setConfirmOpen(false);
      queryClient.setQueryData(['task-brief-regenerate-status'], data);
      if (data?.status === 'running') setPolling(true);
      else void queryClient.invalidateQueries({ queryKey: ['escalationTasks'] });
    },
    onError: (err: any) => {
      setConfirmOpen(false);
      notifications.show({
        title: t('webSettings.ai.rewriteFailed'),
        message: err?.message || t('webSettings.ai.rewriteFailedBody'),
        color: 'danger',
      });
    },
  });

  const total = regen?.total ?? 0;
  const done = regen?.done ?? 0;
  const failed = regen?.failed ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const isRunning = regen?.status === 'running';

  return (
    <Paper withBorder p="xl" radius="md">
      <Modal
        opened={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={t('webSettings.ai.rewriteTitle')}
      >
        <Stack gap="md">
          <Text size="sm">
            {t('webSettings.ai.rewriteBody', { lang: languageName(language) })}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="primary"
              loading={startRegen.isPending}
              onClick={() => startRegen.mutate()}
            >
{t('webSettings.ai.continue')}            </Button>
          </Group>
        </Stack>
      </Modal>

      <Stack gap="sm">
        <Group gap="xs">
          <ThemeIcon color="primary" variant="light" radius="md">
            <IconLanguage size={18} />
          </ThemeIcon>
          <Text fw={500} size="lg">
{t('webSettings.ai.briefLang')}          </Text>
        </Group>
        <Text c="dimmed" size="sm">
          {t('webSettings.ai.briefLangHelp')}
        </Text>

        {/* 12 languages: a dropdown, not a SegmentedControl that runs off a laptop window. */}
        <Select
          value={language}
          onChange={(value) => {
            const next = value as TaskBriefLanguage | null;
            if (!next || next === language) return;
            setLanguage(next);
            saveLanguage.mutate(next);
          }}
          data={TASK_BRIEF_LANGUAGES.map(({ value, label, name }) => ({ value, label: label ? t(label) : name }))}
          disabled={saveLanguage.isPending}
          allowDeselect={false}
          searchable
          aria-label={t('webSettings.ai.briefLang')}
          w={320}
          maw="100%"
          comboboxProps={{ withinPortal: true }}
        />

        {canRewrite && (
          <Group>
            <Button
              variant="light"
              color="primary"
              leftSection={<IconRefresh size={16} />}
              onClick={() => setConfirmOpen(true)}
              disabled={isRunning || saveLanguage.isPending}
            >
{t('webSettings.ai.rewriteNow')}            </Button>
          </Group>
        )}

        {canRewrite && isRunning && (
          <Stack gap={6}>
            <Group justify="space-between">
              <Text size="xs" fw={500} c="primary">
                {t('webSettings.ai.rewriting', { done, total })}
              </Text>
              {failed > 0 && (
                <Text size="xs" c="danger">
                  {t('webSettings.ai.nFailed', { n: failed })}
                </Text>
              )}
            </Group>
            <Progress value={percent} size="sm" radius="xl" color="primary" striped animated />
          </Stack>
        )}

        {canRewrite && regen?.status === 'done' && (
          <Alert color="primary" variant="light" py="xs" icon={<IconCheck size={14} />}>
            <Text size="xs">
              {t('webSettings.ai.rewriteDone', { done, total, lang: languageName(regen.language) })}
              {failed > 0 ? ` (${t('webSettings.ai.nFailed', { n: failed })})` : ''}
            </Text>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}

/** Main / fallback provider: whether its key is saved; keys are added on the API keys tab. */
function KeyNote({ provider, saved, hint }: { provider: string | null; saved: boolean; hint?: string | null }) {
  const { t } = useT();
  const name = PROVIDER_NAMES[(provider || '') as AiProviderId] || provider || '';
  return (
    <Alert
      variant="light"
      color={saved ? 'success' : 'warning'}
      icon={<IconKey size={16} />}
      w={{ base: '100%', sm: '50%' }}
    >
      {saved
        ? t('webSettings.aiKeys.noteSaved', { provider: name, hint: hint || '••••' })
        : t('webSettings.aiKeys.noteMissing', { provider: name })}
    </Alert>
  );
}

/** Companies that only make AI video clips (and, ElevenLabs, AI voices) for the Video Studio. Veo uses the Gemini key. */
const VIDEO_KEY_PROVIDERS = [
  { id: 'fal', name: 'fal.ai', help: 'webSettings.aiVideoKeys.falHelp' },
  { id: 'replicate', name: 'Replicate', help: 'webSettings.aiVideoKeys.replicateHelp' },
  { id: 'runway', name: 'Runway', help: 'webSettings.aiVideoKeys.runwayHelp' },
  { id: 'elevenlabs', name: 'ElevenLabs', help: 'webSettings.aiVideoKeys.elevenlabsHelp' },
] as const satisfies ReadonlyArray<{ id: string; name: string; help: AppKey }>;
type VideoKeyProviderId = (typeof VIDEO_KEY_PROVIDERS)[number]['id'];

/** Video Studio keys (fal.ai, Replicate, Runway, ElevenLabs). Write-only: only "saved ••••x9Kq" comes back. */
function VideoProviderKeysCard({ aiSettings }: { aiSettings: any }) {
  const { t } = useT();
  const status = (aiSettings?.providerKeyStatus || {}) as Record<
    string,
    { saved?: boolean; hint?: string | null } | undefined
  >;
  return (
    <Paper withBorder p="xl" radius="md">
      <Stack gap="md">
        <div>
          <Group gap="xs">
            <IconVideo size={18} />
            <Text fw={500} size="lg">{t('webSettings.aiVideoKeys.title')}</Text>
          </Group>
          <Text c="dimmed" size="sm">{t('webSettings.aiVideoKeys.help')}</Text>
        </div>
        {VIDEO_KEY_PROVIDERS.map((p) => (
          <VideoProviderKeyRow
            key={p.id}
            provider={p.id}
            name={p.name}
            help={p.help}
            removeBody={p.id === 'elevenlabs' ? 'webSettings.aiVideoKeys.removeBodyVoice' : 'webSettings.aiVideoKeys.removeBody'}
            saved={!!status[p.id]?.saved}
            hint={status[p.id]?.hint ?? null}
          />
        ))}
      </Stack>
    </Paper>
  );
}

function VideoProviderKeyRow({
  provider,
  name,
  help,
  removeBody,
  saved,
  hint,
}: {
  provider: VideoKeyProviderId;
  name: string;
  help: AppKey;
  removeBody: AppKey;
  saved: boolean;
  hint: string | null;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [key, setKey] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Same endpoint as the AI keys: the server tests a new key first and saves nothing if it is refused.
  const save = useMutation({
    mutationFn: (value: string | null) =>
      api.put<{ keyChecks?: Record<string, string> }>('ai/settings/models', {
        providerKeys: { [provider]: value },
      }),
    onSuccess: (res) => {
      const untested = Object.values(res?.keyChecks || {}).some((v) => v !== 'key works');
      notifications.show({
        title: t('app.saved'),
        message: untested ? t('webSettings.aiKeys.savedUntested') : t('webSettings.aiKeys.saved'),
        color: 'success',
        icon: <IconCheck size={16} />,
      });
      setKey('');
      setConfirmRemove(false);
      void queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.notSaved'),
        message: err?.message || t('webSettings.aiKeys.saveFailed'),
        color: 'danger',
      });
    },
  });

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <div>
            <Text fw={500}>{name}</Text>
            <Text c="dimmed" size="xs">{t(help)}</Text>
          </div>
          {saved ? (
            <Badge color="success" variant="light">
              {t('webSettings.aiKeys.keySaved', { hint: hint || '••••' })}
            </Badge>
          ) : (
            <Badge color="gray" variant="light">{t('webSettings.aiKeys.noKey')}</Badge>
          )}
        </Group>
        <Group align="flex-end" gap="sm" wrap="wrap">
          <PasswordInput
            style={{ flex: 1, minWidth: 220 }}
            label={saved ? t('webSettings.aiKeys.replaceKey') : t('webSettings.aiKeys.addKey')}
            placeholder={t('webSettings.aiKeys.keyPh')}
            autoComplete="new-password"
            value={key}
            onChange={(e) => setKey(e.currentTarget.value)}
          />
          <Button
            onClick={() => save.mutate(key.trim())}
            loading={save.isPending}
            disabled={!key.trim()}
          >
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
        title={t('webSettings.aiKeys.removeTitle', { provider: name })}
      >
        <Stack>
          <Text size="sm">{t(removeBody)}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmRemove(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={save.isPending} onClick={() => save.mutate(null)}>
              {t('webSettings.aiKeys.remove')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}

export default function AiSettingsPage() {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const [aiTab, setAiTab] = useState<string | null>('keys');
  useMcpHintsTab(aiTab);
  const { userProfile: brainV3Viewer } = useAuthStore();
  const canChangeBrainV3 =
    !!brainV3Viewer?.isSuperAdmin || brainV3Viewer?.role === 'owner' || brainV3Viewer?.role === 'admin';
  const [provider, setProvider] = useState<string | null>('openai');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState<string | null>('gpt-4o');
  const [fallbackEnabled, setFallbackEnabled] = useState(false);
  const [fallbackProvider, setFallbackProvider] = useState<string | null>('gemini');
  const [fallbackApiKey, setFallbackApiKey] = useState('');
  const [fallbackModel, setFallbackModel] = useState<string | null>('gemini-1.5-flash');
  const [lowEffortModel, setLowEffortModel] = useState<string | null>('');
  const [embeddingModel, setEmbeddingModel] = useState<string | null>('');
  const [imageModel, setImageModel] = useState<string | null>('');
  const [studioImageModel, setStudioImageModel] = useState<string | null>('');
  const [photoReadModel, setPhotoReadModel] = useState<string | null>('');
  const [assistantModel, setAssistantModel] = useState<string | null>('');
  const [savedEmbeddingModel, setSavedEmbeddingModel] = useState<string | null>('');
  const [transcriptionEnabled, setTranscriptionEnabled] = useState(true);
  const [transcriptionModel, setTranscriptionModel] = useState<string | null>('');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [embeddingModelSaved, setEmbeddingModelSaved] = useState(false); // true after Save is clicked
  const queryClient = useQueryClient();

  const { data: aiSettings, isLoading } = useQuery({
    queryKey: ['ai-settings'],
    queryFn: () => api.get<any>('ai/settings'),
  });
  /** Leadhood's platform keys and no BYOK: keys and models are read-only here. */
  const aiKeysManaged = aiSettings?.keyAccess?.canEditKeys === false;

  // The Video Studio is off unless a Super Admin turned it on: its keys and model stay hidden.
  const { data: orgSettings } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
  });
  const videoStudioOn =
    (orgSettings?.enabledModules as { videoStudio?: boolean } | undefined)?.videoStudio === true;

  const [debouncedApiKey] = useDebouncedValue(apiKey, 500);
  const [debouncedFallbackApiKey] = useDebouncedValue(fallbackApiKey, 500);

  // Keys are write-only (the server sends hasApiKey + a "••••x9Kq" hint, never the key). A
  // saved key counts while its provider is unchanged; model lists then use it server-side.
  const typedApiKey = debouncedApiKey.trim();
  const typedFallbackApiKey = debouncedFallbackApiKey.trim();
  const keyStatus = aiSettings?.providerKeyStatus || {};
  const savedApiKey = !!provider && !!keyStatus[provider]?.saved;
  const savedFallbackApiKey = !!fallbackProvider && !!keyStatus[fallbackProvider]?.saved;
  const hasApiKey = !!typedApiKey || savedApiKey;
  const hasFallbackApiKey = !!typedFallbackApiKey || savedFallbackApiKey;
  const canListModels = hasApiKey || provider === 'self_hosted';
  const canListFallbackModels =
    fallbackEnabled && (hasFallbackApiKey || fallbackProvider === 'self_hosted');

  const { data: dynamicModels, isLoading: isModelsLoading } = useQuery({
    queryKey: ['ai-models', provider, debouncedApiKey],
    queryFn: () =>
      api.post<any>('ai/models', { provider, apiKey: typedApiKey || undefined }),
    enabled: canListModels,
  });

  // AI photos always use a Gemini key (main or fallback), whatever the chat provider is.
  const hasGeminiKey = !!keyStatus.gemini?.saved || (provider === 'gemini' && hasApiKey);
  const { data: imageModels } = useQuery({
    queryKey: ['ai-models-image', provider === 'gemini' ? debouncedApiKey : ''],
    queryFn: () =>
      api.post<any>('ai/models', {
        provider: 'gemini',
        apiKey: provider === 'gemini' ? typedApiKey || undefined : undefined,
        purpose: 'image',
      }),
    enabled: hasGeminiKey,
  });
  // Gemini chat models, for the model that reads photos (always a Gemini key, like the photo model).
  const { data: photoReadModels } = useQuery({
    queryKey: ['ai-models-photo-read', provider === 'gemini' ? debouncedApiKey : ''],
    queryFn: () =>
      api.post<any>('ai/models', {
        provider: 'gemini',
        apiKey: provider === 'gemini' ? typedApiKey || undefined : undefined,
      }),
    enabled: hasGeminiKey,
  });

  const {
    data: transcriptionModels,
    isLoading: isTranscriptionModelsLoading,
    isError: isTranscriptionModelsError,
    isFetched: isTranscriptionModelsFetched,
  } = useQuery({
    queryKey: ['ai-models-transcription', provider, debouncedApiKey],
    queryFn: () =>
      api.post<any>('ai/models', {
        provider,
        apiKey: typedApiKey || undefined,
        purpose: 'transcription',
      }),
    enabled: hasApiKey && provider === 'gemini',
  });

  const { data: fallbackDynamicModels, isLoading: isFallbackModelsLoading } = useQuery({
    queryKey: ['ai-models-fallback', fallbackProvider, debouncedFallbackApiKey],
    queryFn: () =>
      api.post<any>('ai/models', {
        provider: fallbackProvider,
        apiKey: typedFallbackApiKey || undefined,
        keySlot: 'fallback',
      }),
    enabled: canListFallbackModels,
  });

  const withCurrentModel = (
    live: Array<{ value: string; label: string }> | undefined,
    current: string | null,
  ) => {
    const list = Array.isArray(live) ? live : [];
    if (current && !list.some((m) => m.value === current)) {
      return [{ value: current, label: current }, ...list];
    }
    return list;
  };

  const geminiFallbackList =
    fallbackDynamicModels?.length > 0
      ? fallbackDynamicModels
      : fallbackProvider === provider && dynamicModels?.length > 0
        ? dynamicModels
        : [];

  useEffect(() => {
    if (aiSettings) {
      setProvider(aiSettings.provider || 'openai');
      setApiKey('');
      setModel(aiSettings.model || 'gpt-4o');
      setFallbackEnabled(aiSettings.fallbackEnabled || false);
      setFallbackProvider(aiSettings.fallbackProvider || 'gemini');
      setFallbackApiKey('');
      setFallbackModel(aiSettings.fallbackModel || 'gemini-1.5-flash');
      setLowEffortModel(aiSettings.lowEffortModel || '');
      setImageModel(aiSettings.imageModel || '');
      setStudioImageModel(aiSettings.studioImageModel || '');
      setPhotoReadModel(aiSettings.photoReadModel || '');
      setAssistantModel(aiSettings.assistantModel || '');
      const savedEM = aiSettings.embeddingModel || '';
      setEmbeddingModel(savedEM);
      setSavedEmbeddingModel(savedEM);
      setTranscriptionEnabled(aiSettings.transcriptionEnabled !== false);
      setTranscriptionModel(aiSettings.transcriptionModel || '');
      setSettingsLoaded(true);
    }
  }, [aiSettings]);

  const reembedMutation = useMutation({
    mutationFn: () => api.post<any>('v1/knowledge-sources/reembed-all', {}),
    onMutate: () => {
      notifications.show({
        id: 'reembed-progress',
        title: t('webSettings.ai.reembedRunning'),
        message: t('webSettings.ai.reembedRunningBody'),
        color: 'info',
        loading: true,
        autoClose: false,
      });
    },
    onSuccess: (data: any) => {
      notifications.update({
        id: 'reembed-progress',
        title: t('webSettings.ai.reembedDone'),
        message: t('webSettings.ai.reembedDoneBody', { updated: data?.updated ?? 0, failed: data?.failed ?? 0 }),
        color: 'success',
        loading: false,
        autoClose: 5000,
        icon: <IconCheck size={16} />,
      });
      setSavedEmbeddingModel(embeddingModel);
      setEmbeddingModelSaved(false); // reset — warning disappears
    },
    onError: (err: any) => {
      notifications.update({
        id: 'reembed-progress',
        title: t('webSettings.ai.reembedFailed'),
        message: err?.message || t('webSettings.ai.reembedFailedBody'),
        color: 'danger',
        loading: false,
        autoClose: 5000,
      });
    },
  });

  const [backfillType, setBackfillType] = useState<string | null>('all');

  const {
    data: backfillStatus,
    refetch: refetchBackfillStatus,
    isFetching: isFetchingBackfill,
  } = useQuery({
    queryKey: ['transcription-backfill-status'],
    queryFn: () => api.get<any>('ai/transcription/backfill/status'),
    refetchInterval: (query) => {
      return query.state.data?.status === 'running' ? 2000 : 15000;
    },
  });

  const startBackfillMutation = useMutation({
    mutationFn: () =>
      api.post<any>('ai/transcription/backfill/start', {
        type: backfillType || 'all',
      }),
    onSuccess: () => {
      notifications.show({
        id: 'backfill-started',
        title: t('webSettings.ai.backfillStarted'),
        message: t('webSettings.ai.backfillStartedBody'),
        color: 'info',
        icon: <IconCheck size={16} />,
      });
      refetchBackfillStatus();
    },
    onError: (err: any) => {
      notifications.show({
        title: t('webSettings.ai.backfillStartFailed'),
        message: err?.message || t('webSettings.ai.backfillStartErr'),
        color: 'danger',
      });
    },
  });

  const cancelBackfillMutation = useMutation({
    mutationFn: () => api.post<any>('ai/transcription/backfill/cancel', {}),
    onSuccess: () => {
      notifications.show({
        title: t('webSettings.ai.backfillCancelled'),
        message: t('webSettings.ai.backfillCancelledBody'),
        color: 'warning',
      });
      refetchBackfillStatus();
    },
    onError: (err: any) => {
      notifications.show({
        title: t('webSettings.ai.backfillCancelFailed'),
        message: err?.message || t('webSettings.ai.backfillCancelErr'),
        color: 'danger',
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: (newSettings: any) => api.put('ai/settings', newSettings),
    onSuccess: () => {
      notifications.show({
        title: t('app.saved'),
        message: t('webSettings.ai.saved'),
        color: 'success',
      });
      setEmbeddingModelSaved(true); // unlock the Re-embed button
      setApiKey('');
      setFallbackApiKey('');
      queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.notSaved'),
        message: error.message || t('webSettings.messenger.saveFailed'),
        color: 'danger',
      });
    },
  });

  const handleSave = () => {
    saveMutation.mutate({
      provider,
      model,
      fallbackEnabled,
      fallbackProvider,
      fallbackModel,
      lowEffortModel: lowEffortModel || undefined,
      embeddingModel: embeddingModel || undefined,
      // null (not undefined) so clearing the box goes back to the default photo model.
      imageModel: imageModel || null,
      // Sent only while the Video Studio is on, so a hidden box never changes the saved model.
      ...(videoStudioOn ? { studioImageModel: studioImageModel || null } : {}),
      photoReadModel: photoReadModel || null,
      // null (not undefined) so clearing the box goes back to the default AI Agent model.
      assistantModel: assistantModel || null,
      transcriptionEnabled,
      transcriptionModel: transcriptionModel || undefined,
    });
  };

  if (isLoading) {
    return (
      <Stack gap="md">
        <Skeleton height={40} width={200} />
        <Skeleton height={400} radius="md" />
      </Stack>
    );
  }

  return (
    <Stack gap="xl">

      <div>
        <Title order={2}>{t('webSettings.nav.ai')}</Title>
        <Text c="dimmed" size="sm">
{t('webSettings.ai.subtitle')}        </Text>
      </div>

      <TaskBriefLanguageCard />

      <Tabs value={aiTab} onChange={setAiTab} variant="pills" radius="md">
        <Tabs.List mb="lg">
          <Tabs.Tab value="keys" leftSection={<IconKey size={16} />}>
            {t('webSettings.aiKeys.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="providers" leftSection={<IconSparkles size={16} />}>
{t('webSettings.ai.tabProviders')}          </Tabs.Tab>
          <Tabs.Tab value="advanced" leftSection={<IconServerCog size={16} />}>
{t('webSettings.ai.tabAdvanced')}          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="keys">
          <Stack gap="lg">
            <Group justify="flex-end">
              <DoItWithAgentButton size="sm" playbooks={['gemini_key', 'claude_key']} />
            </Group>
            {aiSettings?.keyAccess?.managedBy === 'byok' && aiSettings?.keyAccess?.byokMode !== 'off' ? (
              <Alert color={aiSettings?.keyAccess?.byokKeyMissing ? 'danger' : 'primary'} title={t(aiSettings?.keyAccess?.byokKeyMissing ? 'webAiCredits.byokMissingTitle' : 'webAiCredits.byokTitle')}>
                {t(aiSettings?.keyAccess?.byokMode === 'required' ? 'webAiCredits.byokRequired' : 'webAiCredits.byokOptional')}
              </Alert>
            ) : null}
            {aiKeysManaged ? (
              <Alert color="primary" title={t('webAiCredits.managedTitle')}>
                {t('webAiCredits.managedBody')}
              </Alert>
            ) : (
              <>
                {aiSettings?.keyAccess?.managedBy === 'platform' ? (
                  <Alert color="primary" title={t('webAiCredits.byokTitle')}>
                    {t('webAiCredits.byokOptional')}
                  </Alert>
                ) : null}
                <ProviderKeysCard aiSettings={aiSettings} />
                {videoStudioOn && <VideoProviderKeysCard aiSettings={aiSettings} />}
                <ServiceModelsCard aiSettings={aiSettings} />
              </>
            )}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="providers">
          {aiKeysManaged ? (
            <Alert color="primary" mb="md" title={t('webAiCredits.managedTitle')}>
              {t('webAiCredits.managedBody')}
            </Alert>
          ) : null}
          {/* Managed by Leadhood: the provider / model fields are shown read-only. */}
          <fieldset disabled={aiKeysManaged} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <Paper withBorder p="xl" radius="md">
            <Stack gap="lg">
              <div>
                <Text fw={500} size="lg">{t('webSettings.ai.primary')}</Text>
                <Text c="dimmed" size="sm" mb="md">
{t('webSettings.ai.primaryHelp')}                </Text>

                <KeyNote provider={provider} saved={savedApiKey} hint={keyStatus[provider || '']?.hint} />

                <Select
                  label={t('webSettings.ai.provider')}
                  description={t('webSettings.ai.providerHelp')}
                  data={[
                    { value: 'openai', label: 'OpenAI (Recommended)' },
                    { value: 'groq', label: 'Groq (Ultra-Fast LLaMA)' },
                    { value: 'gemini', label: 'Google Gemini' },
                    { value: 'claude', label: 'Anthropic Claude' },
                    { value: 'self_hosted', label: 'Self-Hosted (Local/vLLM)' },
                  ]}
                  value={provider}
                  onChange={setProvider}
                  w={{ base: '100%', sm: '50%' }}
                  mt="md"
                />
              </div>

              <Select
                label={t('webSettings.ai.model')}
                description={
                  !hasApiKey && provider !== 'self_hosted'
                    ? t('webSettings.ai.modelNeedKey')
                    : provider === 'gemini' &&
                      !isModelsLoading &&
                      !(dynamicModels?.length > 0)
                    ? t('webSettings.ai.geminiNotLoaded')
                    : t('webSettings.ai.modelHelp')
                }
                data={
                  provider === 'openai'
                    ? (dynamicModels?.length > 0 ? dynamicModels : [
                        { value: 'o1', label: 'o1 (Latest Reasoning)' },
                        { value: 'o1-mini', label: 'o1 Mini (Fastest Reasoning)' },
                        { value: 'o3-mini', label: 'o3 Mini' },
                        { value: 'gpt-4.5-preview', label: 'GPT-4.5 Preview' },
                        { value: 'gpt-4o', label: 'GPT-4o (Most Capable)' },
                        { value: 'gpt-4o-mini', label: 'GPT-4o Mini (Fastest/Cheapest)' },
                        { value: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
                      ])
                    : provider === 'gemini' || provider === 'claude' || provider === 'self_hosted'
                    ? withCurrentModel(dynamicModels, model)
                    : provider === 'groq'
                    ? (dynamicModels?.length > 0 ? dynamicModels : [
                        { value: 'llama3-8b-8192', label: 'LLaMA 3 8B' },
                        { value: 'llama3-70b-8192', label: 'LLaMA 3 70B' },
                        { value: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
                      ])
                    : []
                }
                value={model}
                onChange={setModel}
                w={{ base: '100%', sm: '50%' }}
                searchable
                disabled={!canListModels || isModelsLoading}
                placeholder={
                  !hasApiKey && provider !== 'self_hosted'
                    ? t('webSettings.ai.enterKeyFirst')
                    : isModelsLoading
                    ? t('webSettings.ai.loadingModels')
                    : undefined
                }
              />

              <Select
                label={t('webSettings.ai.lowModel')}
                description={t('webSettings.ai.lowModelHelp')}
                data={
                  provider === 'openai'
                    ? (dynamicModels?.length > 0 ? dynamicModels : [
                        { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
                        { value: 'o3-mini', label: 'o3 Mini' },
                        { value: 'gpt-4.5-mini', label: 'GPT-4.5 Mini' },
                      ])
                    : provider === 'gemini' || provider === 'claude' || provider === 'self_hosted'
                    ? withCurrentModel(dynamicModels, lowEffortModel)
                    : provider === 'groq'
                    ? (dynamicModels?.length > 0 ? dynamicModels : [
                        { value: 'llama3-8b-8192', label: 'LLaMA 3 8B' },
                      ])
                    : []
                }
                value={lowEffortModel}
                onChange={setLowEffortModel}
                w={{ base: '100%', sm: '50%' }}
                disabled={!canListModels}
                searchable
                clearable
                placeholder={
                  !hasApiKey && provider !== 'self_hosted'
                    ? t('webSettings.ai.enterKeyFirst')
                    : t('webSettings.ai.defaultModel', { model: provider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash' })
                }
              />

              <Select
                label={t('webSettings.ai.imageModel')}
                description={t('webSettings.ai.imageModelHelp')}
                data={withCurrentModel(
                  imageModels?.length > 0
                    ? imageModels
                    : [{ value: 'gemini-2.5-flash-image', label: 'gemini-2.5-flash-image' }],
                  imageModel,
                )}
                value={imageModel}
                onChange={setImageModel}
                w={{ base: '100%', sm: '50%' }}
                disabled={!hasGeminiKey}
                searchable
                clearable
                placeholder={
                  hasGeminiKey
                    ? t('webSettings.ai.defaultModel', {
                        // Same label as the list ("Nano Banana (gemini-2.5-flash-image)").
                        model:
                          (imageModels as Array<{ value: string; label: string }> | undefined)?.find(
                            (m) => m.value === 'gemini-2.5-flash-image',
                          )?.label || 'gemini-2.5-flash-image',
                      })
                    : t('webSettings.ai.imageModelNeedsGemini')
                }
              />

              {videoStudioOn && (
                <Select
                  label={t('webSettings.ai.studioImageModel')}
                  description={t('webSettings.ai.studioImageModelHelp')}
                  data={withCurrentModel(
                    imageModels?.length > 0
                      ? imageModels
                      : [{ value: 'gemini-2.5-flash-image', label: 'gemini-2.5-flash-image' }],
                    studioImageModel,
                  )}
                  value={studioImageModel}
                  onChange={setStudioImageModel}
                  w={{ base: '100%', sm: '50%' }}
                  disabled={!hasGeminiKey}
                  searchable
                  clearable
                  placeholder={
                    hasGeminiKey
                      ? t('webSettings.ai.defaultModel', {
                          model:
                            (imageModels as Array<{ value: string; label: string }> | undefined)?.find(
                              (m) => m.value === 'gemini-2.5-flash-image',
                            )?.label || 'gemini-2.5-flash-image',
                        })
                      : t('webSettings.ai.imageModelNeedsGemini')
                  }
                />
              )}

              <Select
                label={t('webSettings.ai.photoReadModel')}
                description={t('webSettings.ai.photoReadModelHelp')}
                data={withCurrentModel(
                  (Array.isArray(photoReadModels) ? photoReadModels : []).filter(
                    (m: { value?: string }) => m?.value && !/embedding|transcribe|tts|image/i.test(m.value),
                  ),
                  photoReadModel,
                )}
                value={photoReadModel}
                onChange={setPhotoReadModel}
                w={{ base: '100%', sm: '50%' }}
                disabled={!hasGeminiKey}
                searchable
                clearable
                placeholder={
                  hasGeminiKey
                    ? t('webSettings.ai.photoReadModelDefault', { model: lowEffortModel || 'gemini-3.1-flash-lite' })
                    : t('webSettings.ai.imageModelNeedsGemini')
                }
              />

              <Select
                label={t('webSettings.ai.assistantModel')}
                description={t('webSettings.ai.assistantModelHelp', { low: spentCreditsForUsd(0.002, creditRate) ?? '…', high: spentCreditsForUsd(0.004, creditRate) ?? '…' })}
                data={withCurrentModel(
                  (Array.isArray(photoReadModels) ? photoReadModels : []).filter(
                    (m: { value?: string }) => m?.value && !/embedding|transcribe|tts|image/i.test(m.value),
                  ),
                  assistantModel,
                )}
                value={assistantModel}
                onChange={setAssistantModel}
                w={{ base: '100%', sm: '50%' }}
                disabled={!hasGeminiKey}
                searchable
                clearable
                placeholder={
                  hasGeminiKey
                    ? t('webSettings.ai.assistantModelDefault', { model: 'gemini-3.1-flash-lite' })
                    : t('webSettings.ai.imageModelNeedsGemini')
                }
              />

              <VastuModelSelect />

              <Select
                label={t('webSettings.ai.embModel')}
                description={t('webSettings.ai.embModelHelp')}
                data={
                  provider === 'openai'
                    ? [
                        { value: 'text-embedding-3-large', label: 'text-embedding-3-large (Recommended — 3072D)' },
                        { value: 'text-embedding-3-small', label: 'text-embedding-3-small (Budget — 1536D)' },
                      ]
                    : provider === 'gemini'
                    ? [
                        { value: 'gemini-embedding-2', label: 'gemini-embedding-2 (Recommended — Latest)' },
                        { value: 'gemini-embedding-001', label: 'gemini-embedding-001 (Deprecated Jul 2025)' },
                      ]
                    : provider === 'groq'
                    ? [
                        { value: 'nomic-embed-text-v1.5', label: 'nomic-embed-text-v1.5 (Recommended)' },
                      ]
                    : []
                }
                value={embeddingModel}
                onChange={(val) => { setEmbeddingModel(val); setEmbeddingModelSaved(false); }}
                w={{ base: '100%', sm: '50%' }}
                disabled={
                  provider === 'claude' ||
                  provider === 'self_hosted' ||
                  (!hasApiKey && provider !== 'self_hosted')
                }
                clearable
                placeholder={t('webSettings.ai.defaultModel', {
                  model:
                    provider === 'openai'
                      ? 'text-embedding-3-small'
                      : provider === 'gemini'
                        ? 'gemini-embedding-2'
                        : 'nomic-embed-text-v1.5',
                })}
              />

              {/* Incompatibility warning when embedding model changes from saved value */}
              {settingsLoaded && embeddingModel !== savedEmbeddingModel && (
                <Alert
                  icon={<IconAlertTriangle size={16} />}
                  title={t('webSettings.ai.embChanged')}
                  color="warning"
                  variant="light"
                >
                  <Text size="sm" mb="sm">
                    {savedEmbeddingModel
                      ? t('webSettings.ai.embSwitch', { from: savedEmbeddingModel, to: embeddingModel })
                      : t('webSettings.ai.embSelected', { model: embeddingModel })
                    }{' '}
                    {!embeddingModelSaved
                      ? t('webSettings.ai.embSteps')
                      : t('webSettings.ai.embSaved')
                    }
                  </Text>
                  <Button
                    size="xs"
                    color="warning"
                    variant={embeddingModelSaved ? 'filled' : 'light'}
                    leftSection={<IconRefresh size={14} />}
                    loading={reembedMutation.isPending}
                    disabled={!embeddingModelSaved || saveMutation.isPending}
                    onClick={() => reembedMutation.mutate()}
                    title={!embeddingModelSaved ? t('webSettings.ai.saveFirstTip') : undefined}
                  >
                    {embeddingModelSaved ? t('webSettings.ai.reembedNow') : t('webSettings.ai.saveFirst')}
                  </Button>
                </Alert>
              )}

              <Divider my="sm" />

              <div>
                <Group justify="space-between" mb="xs">
                  <div>
                    <Text fw={500}>{t('webSettings.ai.transcribe')}</Text>
                    <Text c="dimmed" size="sm">
{t('webSettings.ai.transcribeHelp')}                    </Text>
                  </div>
                  <Switch
                    checked={transcriptionEnabled}
                    onChange={(event) => setTranscriptionEnabled(event.currentTarget.checked)}
                    size="md"
                  />
                </Group>

                {transcriptionEnabled && (
                  <>
                    <Select
                    mt="xs"
                    label={t('webSettings.ai.transModel')}
                    description={
                      provider === 'gemini' &&
                      (isTranscriptionModelsError ||
                        (isTranscriptionModelsFetched &&
                          !(transcriptionModels?.length > 0)))
                        ? t('webSettings.ai.geminiNotLoadedRefresh')
                        : t('webSettings.ai.transModelHelp')
                    }
                    data={
                      provider === 'gemini'
                        ? (() => {
                            const live = Array.isArray(transcriptionModels)
                              ? transcriptionModels
                              : [];
                            if (
                              transcriptionModel &&
                              !live.some((m: { value: string }) => m.value === transcriptionModel)
                            ) {
                              return [
                                { value: transcriptionModel, label: transcriptionModel },
                                ...live,
                              ];
                            }
                            return live;
                          })()
                        : provider === 'openai'
                        ? [
                            { value: 'whisper-1', label: 'whisper-1 (Recommended — OpenAI Whisper)' },
                            { value: 'gpt-4o-mini-audio-preview', label: 'gpt-4o-mini-audio-preview' },
                            { value: 'gpt-4o-audio-preview', label: 'gpt-4o-audio-preview' },
                          ]
                        : provider === 'groq'
                        ? [
                            { value: 'whisper-large-v3', label: 'whisper-large-v3 (Recommended — Groq Whisper)' },
                            { value: 'whisper-large-v3-turbo', label: 'whisper-large-v3-turbo' },
                            { value: 'distil-whisper-large-v3-en', label: 'distil-whisper-large-v3-en' },
                          ]
                        : []
                    }
                    value={transcriptionModel}
                    onChange={setTranscriptionModel}
                    w={{ base: '100%', sm: '50%' }}
                    disabled={
                      provider === 'claude' ||
                      provider === 'self_hosted' ||
                      !canListModels ||
                      (provider === 'gemini' && isTranscriptionModelsLoading)
                    }
                    clearable
                    placeholder={
                      provider === 'gemini' && isTranscriptionModelsLoading
                        ? t('webSettings.ai.loadingModels')
                        : t('webSettings.ai.defaultModel', {
                            model:
                              provider === 'gemini'
                                ? 'gemini-2.5-flash'
                                : provider === 'openai'
                                  ? 'whisper-1'
                                  : 'whisper-large-v3',
                          })
                    }
                  />

                  {/* Historical Audio Backfill Panel */}
                  <Paper
                    p="md"
                    mt="md"
                    radius="md"
                    withBorder
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--mantine-color-primary-6) 3%, transparent)',
                      borderColor: 'color-mix(in srgb, var(--mantine-color-primary-6) 20%, transparent)',
                    }}
                  >
                    <Stack gap="xs">
                      <Group justify="space-between" align="flex-start" wrap="nowrap">
                        <Group gap="xs" align="flex-start" wrap="nowrap">
                          <ThemeIcon color="primary" variant="light" size="lg" radius="md" mt={2}>
                            <IconHistory size={20} />
                          </ThemeIcon>
                          <div>
                            <Group gap="xs" align="center">
                              <Text fw={600} size="sm">
{t('webSettings.ai.hist')}                              </Text>
                              {backfillStatus?.status === 'running' && (
                                <Badge color="info" variant="filled" size="sm">
{t('webSettings.ai.running')}                                </Badge>
                              )}
                              {backfillStatus?.status === 'completed' && (
                                <Badge color="primary" variant="light" size="sm">
{t('webSettings.ai.completed')}                                </Badge>
                              )}
                              {backfillStatus?.status === 'cancelled' && (
                                <Badge color="warning" variant="light" size="sm">
{t('webSettings.ai.stopped')}                                </Badge>
                              )}
                            </Group>
                            <Text c="dimmed" size="xs">
{t('webSettings.ai.histHelp')}                            </Text>
                          </div>
                        </Group>

                        <Group gap="xs" wrap="nowrap">
                          {backfillStatus?.status === 'running' ? (
                            <Button
                              color="danger"
                              variant="light"
                              size="xs"
                              leftSection={<IconPlayerStop size={14} />}
                              onClick={() => cancelBackfillMutation.mutate()}
                              loading={cancelBackfillMutation.isPending}
                            >
{t('webSettings.ai.stopBackfill')}                            </Button>
                          ) : (
                            <Button
                              color="primary"
                              size="xs"
                              leftSection={<IconPlayerPlay size={14} />}
                              onClick={() => startBackfillMutation.mutate()}
                              loading={startBackfillMutation.isPending}
                              disabled={
                                (backfillStatus?.pendingCalls || 0) + (backfillStatus?.pendingChat || 0) === 0
                              }
                            >
{t('webSettings.ai.startBackfill')}                            </Button>
                          )}
                          <ActionIcon
                            variant="subtle"
                            color="neutral"
                            size="sm"
                            onClick={() => refetchBackfillStatus()}
                            loading={isFetchingBackfill}
                            title={t('webSettings.ai.refreshPending')}
                          >
                            <IconRefresh size={14} />
                          </ActionIcon>
                        </Group>
                      </Group>

                      {/* Pending Badges & Type Filter */}
                      <Group justify="space-between" wrap="wrap" mt={4}>
                        <Group gap="xs">
                          <Badge variant="outline" color="primary" size="sm" leftSection={<IconPhoneCall size={12} />}>
                            {t('webSettings.ai.callsPending', { n: backfillStatus?.pendingCalls ?? 0 })}
                          </Badge>
                          <Badge variant="outline" color="info" size="sm" leftSection={<IconMessageDots size={12} />}>
                            {t('webSettings.ai.notesPending', { n: backfillStatus?.pendingChat ?? 0 })}
                          </Badge>
                          <Badge variant="filled" color="primary" size="sm">
                            {t('webSettings.ai.total', { n: (backfillStatus?.pendingCalls ?? 0) + (backfillStatus?.pendingChat ?? 0) })}
                          </Badge>
                        </Group>

                        {backfillStatus?.status !== 'running' && (
                          <Select
                            size="xs"
                            w={160}
                            data={[
                              { value: 'all', label: t('webSettings.ai.allAudio') },
                              { value: 'calls', label: t('webSettings.ai.callsOnly') },
                              { value: 'chat', label: t('webSettings.ai.notesOnly') },
                            ]}
                            value={backfillType}
                            onChange={setBackfillType}
                          />
                        )}
                      </Group>

                      {/* Live Progress Bar when running */}
                      {backfillStatus?.status === 'running' && (
                        <Stack gap={6} mt="xs">
                          <Group justify="space-between">
                            <Text size="xs" fw={500} c="primary">
                              {backfillStatus?.currentTask || t('webSettings.ai.processing')}
                            </Text>
                            <Text size="xs" fw={600}>
                              {backfillStatus?.processed ?? 0} / {backfillStatus?.total ?? 0} ({backfillStatus?.percent ?? 0}%)
                            </Text>
                          </Group>
                          <Progress
                            value={backfillStatus?.percent ?? 0}
                            size="sm"
                            radius="xl"
                            color="primary"
                            striped
                            animated
                          />
                          <Group gap="md">
                            <Text size="11px" c="dimmed">
                              {t('webSettings.ai.remaining')} <strong>{backfillStatus?.remaining ?? 0}</strong>
                            </Text>
                            <Text size="11px" c="primary">
                              {t('webSettings.ai.succeeded')} <strong>{backfillStatus?.succeeded ?? 0}</strong>
                            </Text>
                            {(backfillStatus?.failed ?? 0) > 0 && (
                              <Text size="11px" c="danger">
                                {t('webSettings.ai.failedLabel')} <strong>{backfillStatus?.failed ?? 0}</strong>
                              </Text>
                            )}
                          </Group>
                        </Stack>
                      )}

                      {/* Completion Message */}
                      {backfillStatus?.status === 'completed' && (
                        <Alert color="primary" variant="light" py="xs" mt="xs" icon={<IconCheck size={14} />}>
                          <Text size="xs">
                            {backfillStatus?.currentTask || t('webSettings.ai.backfillDone')}
                          </Text>
                        </Alert>
                      )}
                    </Stack>
                  </Paper>
                </>
              )}
              </div>

              <Divider my="sm" />

              <div>
                <Group justify="space-between" mb="xs">
                  <div>
                    <Text fw={500}>{t('webSettings.ai.fallbackOn')}</Text>
                    <Text c="dimmed" size="sm">
{t('webSettings.ai.fallbackOnHelp')}                    </Text>
                  </div>
                  <Switch
                    checked={fallbackEnabled}
                    onChange={(event) => setFallbackEnabled(event.currentTarget.checked)}
                    size="md"
                  />
                </Group>
                
                {fallbackEnabled && (
                  <Alert icon={<IconInfoCircle size={16} />} title={t('webSettings.ai.fallbackSet')} color="info" mt="md" variant="light">
                    {t('webSettings.ai.fallbackSetBody', { provider: fallbackProvider, model: fallbackModel })}
                  </Alert>
                )}
              </div>

              <Group justify="flex-end" mt="md">
                <Button 
                  onClick={handleSave} 
                  loading={saveMutation.isPending}
                  leftSection={!saveMutation.isPending && <IconCheck size={18} />}
                >
                  {t('webSettings.ai.saveConfig')}
                </Button>
              </Group>
            </Stack>
          </Paper>
          </fieldset>
          <NewAiSetupCard canChange={canChangeBrainV3} />
          <ChatBrainV3Card canChange={canChangeBrainV3} />
        </Tabs.Panel>

        <Tabs.Panel value="advanced">
          <Paper withBorder p="xl" radius="md">
            <Stack gap="lg">
              <div>
                <Text fw={500} size="lg">{t('webSettings.ai.fallbackTitle')}</Text>
                <Text c="dimmed" size="sm" mb="md">
{t('webSettings.ai.fallbackHelp')}                </Text>

                <KeyNote
                  provider={fallbackProvider}
                  saved={savedFallbackApiKey}
                  hint={keyStatus[fallbackProvider || '']?.hint}
                />

                <Select
                  label={t('webSettings.ai.fbProvider')}
                  data={[
                    { value: 'openai', label: 'OpenAI' },
                    { value: 'groq', label: 'Groq (Ultra-Fast LLaMA)' },
                    { value: 'gemini', label: 'Google Gemini' },
                    { value: 'claude', label: 'Anthropic Claude' },
                    { value: 'self_hosted', label: 'Self-Hosted (Local/vLLM)' },
                  ]}
                  value={fallbackProvider}
                  onChange={setFallbackProvider}
                  w={{ base: '100%', sm: '50%' }}
                  mt="md"
                  disabled={!fallbackEnabled}
                />
              </div>

              <Select
                label={t('webSettings.ai.fbModel')}
                description={
                  !hasFallbackApiKey
                    ? t('webSettings.ai.fbNeedKey')
                    : fallbackProvider === 'gemini' &&
                      !isFallbackModelsLoading &&
                      geminiFallbackList.length === 0
                    ? t('webSettings.ai.fbGeminiNotLoaded')
                    : undefined
                }
                data={
                  fallbackProvider === 'openai'
                    ? (fallbackDynamicModels?.length > 0 ? fallbackDynamicModels : [
                        { value: 'o1', label: 'o1 (Latest Reasoning)' },
                        { value: 'o1-mini', label: 'o1 Mini (Fastest Reasoning)' },
                        { value: 'o3-mini', label: 'o3 Mini' },
                        { value: 'gpt-4.5-preview', label: 'GPT-4.5 Preview' },
                        { value: 'gpt-4o', label: 'GPT-4o (Most Capable)' },
                        { value: 'gpt-4o-mini', label: 'GPT-4o Mini (Fastest/Cheapest)' },
                        { value: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
                      ])
                    : fallbackProvider === 'gemini'
                    ? withCurrentModel(geminiFallbackList, fallbackModel)
                    : fallbackProvider === 'claude' || fallbackProvider === 'self_hosted'
                    ? withCurrentModel(fallbackDynamicModels, fallbackModel)
                    : fallbackProvider === 'groq'
                    ? (fallbackDynamicModels?.length > 0 ? fallbackDynamicModels : [
                        { value: 'llama3-8b-8192', label: 'LLaMA 3 8B' },
                        { value: 'llama3-70b-8192', label: 'LLaMA 3 70B' },
                        { value: 'mixtral-8x7b-32768', label: 'Mixtral 8x7B' },
                      ])
                    : []
                }
                value={fallbackModel}
                onChange={setFallbackModel}
                w={{ base: '100%', sm: '50%' }}
                disabled={
                  !fallbackEnabled ||
                  fallbackProvider === 'self_hosted' ||
                  !canListFallbackModels ||
                  isFallbackModelsLoading
                }
                placeholder={
                  !hasFallbackApiKey
                    ? t('webSettings.ai.fbEnterKey')
                    : isFallbackModelsLoading
                    ? t('webSettings.ai.loadingModels')
                    : undefined
                }
              />

              <Group justify="flex-end" mt="md">
                <Button
                  onClick={handleSave}
                  loading={saveMutation.isPending}
                  leftSection={!saveMutation.isPending && <IconCheck size={18} />}
                >
                  {t('webSettings.ai.saveConfig')}
                </Button>
              </Group>
            </Stack>
          </Paper>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
