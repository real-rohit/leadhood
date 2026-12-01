'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Modal,
  MultiSelect,
  NumberInput,
  PasswordInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCoins, IconInfoCircle, IconKey, IconRocket, IconSparkles } from '@tabler/icons-react';
import api from '@/utils/api';
import { ConfirmModal, ErrorBlock, LoadingBlock, PageHeader } from '../components/ui';
import { AiSettingsEndpointsProvider, ProviderKeysCard, ServiceModelsCard } from '@/components/ai/AiKeysAndServices';
import {
  OnboardingCostsReportView,
  OnboardingCreditSettingsCard,
  type OnboardingCreditSettings,
} from '@/components/billing/OnboardingCosts';
import { VendorPricesTab } from './VendorPricesTab';
import { StudioTiersTab } from './StudioTiersTab';
import { EditQualityTab } from './EditQualityTab';
import { PlatformBrandWords } from './PlatformBrandWords';

type ByokMode = 'off' | 'optional' | 'required';
type PlanKey = 'trial' | 'starter' | 'growth' | 'business' | 'custom';
type Pack = { id: string; priceInr: number; credits: number };
type PackUsd = { id: string; priceUsd: number; credits: number };
type PaidPlan = 'starter' | 'growth' | 'business';
const PAID_PLANS: PaidPlan[] = ['starter', 'growth', 'business'];
type MediaPrice = { usdPer1kChars?: number; usdPerSecond?: number; usdPerCall?: number };
type Credits = {
  enabled: boolean;
  onboarding: OnboardingCreditSettings;
  margin: number;
  usdInr: number;
  creditsPerRupee: number;
  planCredits: Record<PlanKey, number>;
  /** Plans sold in US dollars (workspaces outside India). */
  planCreditsUsd: Record<PaidPlan, number>;
  orgGrants: Record<string, number>;
  exemptOrgIds: string[];
  warnPct: number;
  topupPacks: Pack[];
  topupPacksUsd: PackUsd[];
  topupPlans: PlanKey[];
  topupValidityDays: number;
  mediaPrices: Record<string, MediaPrice>;
};
type View = {
  enabled: boolean;
  /** FR-24: avatar presenter clips on Leadhood's HeyGen account for workspaces without their own. */
  heygenPlatform?: boolean;
  byokMode: ByokMode;
  byokOrgs: Record<string, ByokMode>;
  aiSettings: any;
  models: { mediaKeys: Record<string, { saved: boolean; hint: string | null }>; mediaModels: Record<string, any> };
  credits: Credits;
  creditDefaults: Credits;
};
type UsageRow = {
  organizationId: string;
  name: string;
  plan: PlanKey;
  exempt: boolean;
  byokMode: ByokMode;
  byokOverride: ByokMode | null;
  hasOwnKey: boolean;
  credits: { allowance: number; used: number; topupLeft: number; left: number; usedPct: number };
  warning: boolean;
  exhausted: boolean;
  last30: { calls: number; usd: number; inr: number; creditsAtMargin: number };
  topups: { rupees: number; dollars?: number; credits: number; left: number } | null;
};

const PLAN_LABEL: Record<PlanKey, string> = {
  trial: 'Trial (once)',
  starter: 'Starter',
  growth: 'Growth',
  business: 'Business',
  custom: 'Custom',
};
const PLANS: PlanKey[] = ['trial', 'starter', 'growth', 'business', 'custom'];
const BYOK_OPTIONS = [
  { value: 'off', label: 'Off — platform keys only' },
  { value: 'optional', label: 'Optional — may add own keys (no credits used)' },
  { value: 'required', label: 'Required — must add own keys' },
];
const MEDIA_VENDORS = ['elevenlabs', 'kling', 'runway', 'luma', 'fal', 'replicate', 'higgsfield', 'heygen'] as const;
const VENDOR_NAME: Record<string, string> = {
  elevenlabs: 'ElevenLabs (voice)',
  kling: 'Kling (video)',
  runway: 'Runway (video)',
  luma: 'Luma (video)',
  fal: 'fal.ai (video)',
  replicate: 'Replicate (video)',
  higgsfield: 'Higgsfield (video, KEY_ID:SECRET)',
  heygen: 'HeyGen (avatar presenter, Leadhood business account)',
};
const QK = ['admin-ai-platform'];
const n = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });

function useNotifyError(title: string) {
  return (e: Error) => notifications.show({ color: 'danger', title, message: e.message });
}

/** System Console → AI platform: keys every workspace runs on, BYOK, credits and usage per workspace. */
export default function AiPlatformPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: QK, queryFn: () => api.get<View>('/admin/ai-platform') });
  if (isLoading) return <LoadingBlock />;
  if (error || !data) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconSparkles size={22} />}
        title="AI platform"
        description="The AI keys and models every workspace runs on, bring-your-own-key (BYOK), and AI credits per plan. Customers only ever see credits."
      />
      <Group gap="xs">
        <Badge color={data.enabled ? 'success' : 'gray'} variant="light">
          Platform keys {data.enabled ? 'on' : 'off'}
        </Badge>
        <Badge color={data.credits.enabled ? 'success' : 'gray'} variant="light">
          Credits {data.credits.enabled ? 'enforced' : 'not enforced (metered only)'}
        </Badge>
        <Badge variant="light">BYOK {data.byokMode}</Badge>
      </Group>
      <Tabs defaultValue="keys" keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="keys" leftSection={<IconKey size={16} />}>Keys & models</Tabs.Tab>
          <Tabs.Tab value="credits" leftSection={<IconCoins size={16} />}>Credits</Tabs.Tab>
          <Tabs.Tab value="vendor-prices">Vendor prices</Tabs.Tab>
          <Tabs.Tab value="studio-tiers">Studio tiers</Tabs.Tab>
          <Tabs.Tab value="edit-quality">Edit quality</Tabs.Tab>
          <Tabs.Tab value="usage">Workspaces</Tabs.Tab>
          <Tabs.Tab value="onboarding" leftSection={<IconRocket size={16} />}>Onboarding</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="keys" pt="md">
          <KeysTab view={data} />
        </Tabs.Panel>
        <Tabs.Panel value="credits" pt="md">
          <CreditsTab credits={data.credits} />
        </Tabs.Panel>
        <Tabs.Panel value="vendor-prices" pt="md">
          <VendorPricesTab />
        </Tabs.Panel>
        <Tabs.Panel value="studio-tiers" pt="md">
          <StudioTiersTab />
        </Tabs.Panel>
        <Tabs.Panel value="edit-quality" pt="md">
          <EditQualityTab />
        </Tabs.Panel>
        <Tabs.Panel value="usage" pt="md">
          <UsageTab view={data} />
        </Tabs.Panel>
        <Tabs.Panel value="onboarding" pt="md">
          <Stack gap="lg">
            <OnboardingCreditSettingsCard
              value={data.credits.onboarding}
              defaults={data.creditDefaults.onboarding}
              realInrPerCredit={1 / ((data.credits.creditsPerRupee || 1) * (data.credits.margin || 1))}
              queryKey={QK}
            />
            <Card padding="lg">
              <OnboardingCostsReportView basePath="/admin/ai-platform/onboarding-costs" />
            </Card>
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function KeysTab({ view }: { view: View }) {
  const qc = useQueryClient();
  const [copyOrg, setCopyOrg] = useState<string | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [confirmEnable, setConfirmEnable] = useState<boolean | null>(null);
  const orgs = useQuery({
    queryKey: ['admin-ai-platform-usage'],
    queryFn: () => api.get<{ orgs: UsageRow[] }>('/admin/ai-platform/usage'),
  });
  const savePlatform = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<View>('/admin/ai-platform/settings', body),
    onSuccess: (res) => {
      qc.setQueryData(QK, res);
      setConfirmEnable(null);
      notifications.show({ color: 'success', title: 'Saved', message: 'AI platform settings updated.' });
    },
    onError: useNotifyError('Could not save'),
  });
  const copy = useMutation({
    mutationFn: (dryRun: boolean) =>
      api.post<any>('/admin/ai-platform/copy-from-org', { organizationId: copyOrg, dryRun }),
    onSuccess: (res) => {
      if (res.dryRun) setPreview(res);
      else {
        setPreview(null);
        void qc.invalidateQueries({ queryKey: QK });
        notifications.show({ color: 'success', title: 'Copied', message: `Copied: ${res.copied.join(', ')}` });
      }
    },
    onError: useNotifyError('Could not copy'),
  });
  return (
    <Stack gap="lg">
      <Card padding="lg">
        <Stack gap="sm">
          <Switch
            checked={view.enabled}
            onChange={(e) => setConfirmEnable(e.currentTarget.checked)}
            label="Use platform keys for every workspace"
            description="On: every workspace without BYOK runs on the keys and models below (their own saved keys are kept, not used). Off: each workspace uses its own keys, as before."
          />
          <Switch
            checked={view.heygenPlatform === true}
            disabled={savePlatform.isPending}
            onChange={(e) => savePlatform.mutate({ heygenPlatform: e.currentTarget.checked })}
            label="HeyGen platform account for avatar presenters"
            description="On: workspaces that have not connected HeyGen make real-looking presenter clips on Leadhood's HeyGen business account (key below), charged in credits. Customers never see the provider's name. A workspace's own HeyGen connection always wins. Off by default."
          />
          <Select
            label="BYOK for all workspaces"
            description="Per-workspace overrides are on the Workspaces tab."
            data={BYOK_OPTIONS}
            value={view.byokMode}
            allowDeselect={false}
            onChange={(v) => v && savePlatform.mutate({ byokMode: v })}
            w={420}
          />
        </Stack>
      </Card>
      <PlatformBrandWords />
      <Card padding="lg">
        <Text fw={600} mb="xs">Copy from a workspace</Text>
        <Text size="sm" c="dimmed" mb="sm">
          Copies that workspace&apos;s AI keys and models here (e.g. Stone eXpert&apos;s for everyone). You see what is copied
          first; the replaced platform value is kept for undo.
        </Text>
        <Group align="flex-end">
          <Select
            label="Workspace"
            searchable
            w={360}
            data={(orgs.data?.orgs || []).filter((o) => o.hasOwnKey).map((o) => ({ value: o.organizationId, label: o.name }))}
            value={copyOrg}
            onChange={setCopyOrg}
          />
          <Button variant="default" disabled={!copyOrg} loading={copy.isPending} onClick={() => copy.mutate(true)}>
            Show what would be copied
          </Button>
        </Group>
      </Card>
      <AiSettingsEndpointsProvider
        value={{ save: 'admin/ai-platform/models', listModels: 'admin/ai-platform/models/list', settingsQueryKey: QK[0] }}
      >
        <ProviderKeysCard aiSettings={view.aiSettings} />
        <ServiceModelsCard aiSettings={view.aiSettings} />
      </AiSettingsEndpointsProvider>
      <PlatformMediaStatusCard />
      <MediaKeysCard view={view} />
      <Modal opened={!!preview} onClose={() => setPreview(null)} title="Copy these AI settings to the platform?" size="lg">
        <Stack>
          <Text size="sm">Fields: {preview?.wouldCopy?.join(', ')}</Text>
          <ScrollArea h={260}>
            <Code block>{JSON.stringify(preview?.settings ?? {}, null, 2)}</Code>
          </ScrollArea>
          <Text size="sm" c="dimmed">Keys are shown as saved / not saved only.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPreview(null)}>Cancel</Button>
            <Button loading={copy.isPending} onClick={() => copy.mutate(false)}>Copy to platform</Button>
          </Group>
        </Stack>
      </Modal>
      <ConfirmModal
        opened={confirmEnable !== null}
        onClose={() => setConfirmEnable(null)}
        title={confirmEnable ? 'Switch every workspace to the platform keys?' : 'Switch platform keys off?'}
        confirmLabel={confirmEnable ? 'Switch on' : 'Switch off'}
        loading={savePlatform.isPending}
        onConfirm={() => savePlatform.mutate({ enabled: !!confirmEnable })}
      >
        <Text size="sm">
          {confirmEnable
            ? 'All AI calls of workspaces without BYOK will use the keys and models on this page from now on.'
            : 'Every workspace goes back to its own saved keys. Workspaces without keys stop using AI.'}
        </Text>
      </ConfirmModal>
    </Stack>
  );
}

type SharedHeygen = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string | null;
  connected: boolean;
  status: string | null;
  enabled: boolean;
  accountName: string | null;
  accountEmail: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
};
type MediaStatus = {
  higgsfield: { platformKey: boolean; envKey: boolean };
  heygen: { platformKey: boolean; envKey: boolean; platformMode: boolean; shared: SharedHeygen | null };
};

/** Higgsfield and HeyGen are platform-only (no BYOK): where each one runs for every workspace. */
function PlatformMediaStatusCard() {
  const status = useQuery({
    queryKey: [...QK, 'media-status'],
    queryFn: () => api.get<MediaStatus>('/admin/ai-platform/media-status'),
  });
  const s = status.data;
  const shared = s?.heygen.shared ?? null;
  const sharedLive = !!shared?.connected && shared.enabled && shared.status === 'active';
  const higgsReady = !!s && (s.higgsfield.platformKey || s.higgsfield.envKey);
  return (
    <Card padding="lg">
      <Text fw={600}>Higgsfield and HeyGen (platform only)</Text>
      <Text size="sm" c="dimmed" mb="sm">
        Both run only on Leadhood&apos;s accounts for every workspace and are charged in credits. Workspaces cannot add their own keys.
      </Text>
      {status.isLoading ? (
        <Text size="sm" c="dimmed">Loading…</Text>
      ) : !s ? (
        <Text size="sm" c="danger">Could not load the status.</Text>
      ) : (
        <Stack gap="sm">
          <Group gap="xs">
            <Text size="sm" fw={600} w={110}>Higgsfield</Text>
            <Badge color={higgsReady ? 'success' : 'danger'}>
              {s.higgsfield.platformKey ? 'Platform key saved' : s.higgsfield.envKey ? 'Server key (env)' : 'No key: off for everyone'}
            </Badge>
            {!higgsReady ? <Text size="xs" c="dimmed">Paste the KEY_ID:SECRET key below.</Text> : null}
          </Group>
          <Group gap="xs" align="flex-start" wrap="nowrap">
            <Text size="sm" fw={600} w={110}>HeyGen</Text>
            <Stack gap={4}>
              {shared ? (
                <Group gap="xs">
                  <Badge color={sharedLive ? 'success' : 'orange'}>
                    {sharedLive ? 'Shared connection active' : shared.connected ? `Shared connection ${shared.status ?? 'unknown'}` : 'Shared connection missing'}
                  </Badge>
                  <Text size="xs">
                    {shared.organizationName || shared.organizationSlug || shared.organizationId}
                    {shared.accountName ? ` · HeyGen account: ${shared.accountName}` : ''}
                    {shared.accountEmail ? ` (${shared.accountEmail})` : ''}
                  </Text>
                </Group>
              ) : (
                <Badge color="gray">No shared HeyGen connection</Badge>
              )}
              {shared?.lastError ? <Text size="xs" c="danger">Last error: {shared.lastError}</Text> : null}
              <Group gap="xs">
                <Badge variant="light" color={s.heygen.platformKey ? 'success' : 'gray'}>
                  {s.heygen.platformKey ? 'HeyGen API key saved' : 'No HeyGen API key'}
                </Badge>
                <Badge variant="light" color={s.heygen.platformMode ? 'success' : 'gray'}>
                  {s.heygen.platformMode ? 'API-key mode on' : 'API-key mode off'}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                Workspaces without their own HeyGen connection use the shared connection above. Each workspace sees only the avatars made for it.
              </Text>
            </Stack>
          </Group>
        </Stack>
      )}
    </Card>
  );
}

function MediaKeysCard({ view }: { view: View }) {
  const qc = useQueryClient();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [tts, setTts] = useState<string>(view.models.mediaModels?.tts || '');
  const [videoProvider, setVideoProvider] = useState<string | null>(view.models.mediaModels?.videoGen?.provider || null);
  const [videoModel, setVideoModel] = useState<string>(view.models.mediaModels?.videoGen?.model || '');
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<any>('/admin/ai-platform/models', body),
    onSuccess: () => {
      setKeys({});
      void qc.invalidateQueries({ queryKey: QK });
      notifications.show({ color: 'success', title: 'Saved', message: 'Voice and video settings saved.' });
    },
    onError: useNotifyError('Could not save'),
  });
  const typed = Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim()));
  return (
    <Card padding="lg">
      <Text fw={600}>Voice and video (Video Studio)</Text>
      <Text size="sm" c="dimmed" mb="sm">Keys are write-only. ElevenLabs keys are tested before saving.</Text>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {MEDIA_VENDORS.map((v) => {
          const st = view.models.mediaKeys?.[v];
          return (
            <Group key={v} align="flex-end" gap="xs" wrap="nowrap">
              <PasswordInput
                style={{ flex: 1 }}
                label={VENDOR_NAME[v]}
                placeholder={st?.saved ? `Saved ${st.hint ?? ''}` : 'Paste key'}
                value={keys[v] || ''}
                onChange={(e) => setKeys((k) => ({ ...k, [v]: e.currentTarget.value }))}
              />
              {st?.saved ? (
                <Button variant="subtle" color="danger" onClick={() => save.mutate({ mediaKeys: { [v]: null } })}>
                  Remove
                </Button>
              ) : null}
            </Group>
          );
        })}
      </SimpleGrid>
      <SimpleGrid cols={{ base: 1, md: 3 }} mt="md">
        <TextInput label="Voice model (ElevenLabs)" placeholder="eleven_multilingual_v2" value={tts} onChange={(e) => setTts(e.currentTarget.value)} />
        <Select
          label="AI video provider"
          clearable
          data={[{ value: 'gemini', label: 'Google Veo' }, ...MEDIA_VENDORS.filter((v) => v !== 'elevenlabs').map((v) => ({ value: v, label: VENDOR_NAME[v] }))]}
          value={videoProvider}
          onChange={setVideoProvider}
        />
        <TextInput label="AI video model" placeholder="veo-3-fast" value={videoModel} onChange={(e) => setVideoModel(e.currentTarget.value)} />
      </SimpleGrid>
      <Group justify="flex-end" mt="md">
        <Button
          loading={save.isPending}
          onClick={() =>
            save.mutate({
              ...(Object.keys(typed).length ? { mediaKeys: typed } : {}),
              mediaModels: {
                tts: tts.trim() || null,
                videoGen: videoProvider || videoModel.trim() ? { provider: videoProvider || undefined, model: videoModel.trim() || undefined } : null,
              },
            })
          }
        >
          Save voice and video
        </Button>
      </Group>
    </Card>
  );
}

function CreditsTab({ credits }: { credits: Credits }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Credits>(credits);
  const [prices, setPrices] = useState(JSON.stringify(credits.mediaPrices, null, 2));
  const [confirmEnable, setConfirmEnable] = useState<boolean | null>(null);
  useEffect(() => {
    setForm(credits);
    setPrices(JSON.stringify(credits.mediaPrices, null, 2));
  }, [credits]);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<View>('/admin/ai-platform/credits', body),
    onSuccess: (res) => {
      qc.setQueryData(QK, res);
      setConfirmEnable(null);
      notifications.show({ color: 'success', title: 'Saved', message: 'Credit settings saved.' });
    },
    onError: useNotifyError('Could not save'),
  });
  const set = <K extends keyof Credits>(k: K, v: Credits[K]) => setForm((f) => ({ ...f, [k]: v }));
  const rupeesPerCredit = 1 / (form.creditsPerRupee || 1);
  const realInrPerCredit = rupeesPerCredit / (form.margin || 1);
  const saveAll = () => {
    let mediaPrices: unknown;
    try {
      mediaPrices = JSON.parse(prices);
    } catch {
      notifications.show({ color: 'danger', title: 'Price table', message: 'The voice / video price table is not valid JSON.' });
      return;
    }
    // Onboarding has its own save on the Onboarding tab.
    // enabled / orgGrants / onboarding are left out of the save on purpose.
    const { enabled, orgGrants, onboarding, ...rest } = form;
    void enabled; void orgGrants; void onboarding;
    save.mutate({ ...rest, mediaPrices });
  };
  return (
    <Stack gap="lg">
      <Card padding="lg">
        <Switch
          checked={credits.enabled}
          onChange={(e) => setConfirmEnable(e.currentTarget.checked)}
          label="Enforce credits"
          description="On: a workspace that runs out of credits stops AI (replies, drafts, follow-ups, AI Employees) until it upgrades, buys credits or the month resets. Off: credits are written to the usage log only."
        />
      </Card>
      <Card padding="lg">
        <Text fw={600} mb="xs">Conversion (internal, customers never see it)</Text>
        <SimpleGrid cols={{ base: 1, md: 4 }}>
          <NumberInput label="Margin" description="One margin for text, voice and video" min={0.1} step={0.1} decimalScale={2} value={form.margin} onChange={(v) => set('margin', Number(v) || 0)} />
          <NumberInput label="₹ per US$" min={1} decimalScale={2} value={form.usdInr} onChange={(v) => set('usdInr', Number(v) || 0)} />
          <NumberInput label="Credits per ₹1 of list value" min={0.01} decimalScale={2} value={form.creditsPerRupee} onChange={(v) => set('creditsPerRupee', Number(v) || 0)} />
          <NumberInput label="Warning at %" min={1} max={99} value={form.warnPct} onChange={(v) => set('warnPct', Number(v) || 80)} />
        </SimpleGrid>
        <Text size="sm" c="dimmed" mt="sm">
          1 credit = ₹{n(rupeesPerCredit)} list value = ₹{n(realInrPerCredit)} of real AI cost. Credits for a call = real cost
          (US$) × {n(form.usdInr)} × {n(form.margin)} × {n(form.creditsPerRupee)}.
        </Text>
      </Card>
      <Card padding="lg">
        <Text fw={600} mb="xs">Credits per month for each plan (India, rupee prices)</Text>
        <SimpleGrid cols={{ base: 1, md: 5 }}>
          {PLANS.map((p) => (
            <NumberInput
              key={p}
              label={PLAN_LABEL[p]}
              min={0}
              allowDecimal={false}
              thousandSeparator=","
              value={form.planCredits[p]}
              onChange={(v) => set('planCredits', { ...form.planCredits, [p]: Number(v) || 0 })}
              description={`Covers ≈ ₹${n(Math.round((form.planCredits[p] || 0) * realInrPerCredit))} real cost`}
            />
          ))}
        </SimpleGrid>
      </Card>
      <Card padding="lg">
        <Text fw={600} mb="xs">Credits per month for each plan (outside India, US dollar prices)</Text>
        <SimpleGrid cols={{ base: 1, md: 3 }}>
          {PAID_PLANS.map((p) => (
            <NumberInput
              key={p}
              label={PLAN_LABEL[p]}
              min={0}
              allowDecimal={false}
              thousandSeparator=","
              value={form.planCreditsUsd?.[p] ?? 0}
              onChange={(v) => set('planCreditsUsd', { ...form.planCreditsUsd, [p]: Number(v) || 0 })}
              description={`Covers ≈ $${n(Math.round(((form.planCreditsUsd?.[p] || 0) * realInrPerCredit) / (form.usdInr || 1)))} real cost`}
            />
          ))}
        </SimpleGrid>
        <Text size="sm" c="dimmed" mt="sm">
          Trial and custom plans use the numbers above in every country. Saving is refused when a plan&apos;s credits
          would cost more than 60% of its price (prices are in Plans).
        </Text>
      </Card>
      <Card padding="lg">
        <Text fw={600} mb="xs">Top-up packs outside India (US dollars, no GST added)</Text>
        <Stack gap="xs">
          {(form.topupPacksUsd ?? []).map((p, i) => (
            <Group key={i} align="flex-end">
              <TextInput label="Id" w={120} value={p.id} onChange={(e) => set('topupPacksUsd', form.topupPacksUsd.map((x, j) => (j === i ? { ...x, id: e.currentTarget.value } : x)))} />
              <NumberInput label="Price US$" w={180} min={1} allowDecimal={false} value={p.priceUsd} onChange={(v) => set('topupPacksUsd', form.topupPacksUsd.map((x, j) => (j === i ? { ...x, priceUsd: Number(v) || 0 } : x)))} />
              <NumberInput
                label="Credits"
                w={160}
                min={1}
                allowDecimal={false}
                value={p.credits}
                onChange={(v) => set('topupPacksUsd', form.topupPacksUsd.map((x, j) => (j === i ? { ...x, credits: Number(v) || 0 } : x)))}
                description={`Real cost ≈ $${n(Math.round(((p.credits || 0) * realInrPerCredit * 100) / (form.usdInr || 1)) / 100)}`}
              />
              <Button variant="subtle" color="danger" disabled={form.topupPacksUsd.length < 2} onClick={() => set('topupPacksUsd', form.topupPacksUsd.filter((_, j) => j !== i))}>
                Remove
              </Button>
            </Group>
          ))}
          <Group>
            <Button variant="default" onClick={() => set('topupPacksUsd', [...(form.topupPacksUsd ?? []), { id: `u${(form.topupPacksUsd?.length ?? 0) + 1}`, priceUsd: 25, credits: 2500 }])}>
              Add pack
            </Button>
          </Group>
          <Text size="sm" c="dimmed">
            A pack that sells credits below their real AI cost (plus 5% for foreign card fees) is refused.
          </Text>
        </Stack>
      </Card>
      <Card padding="lg">
        <Text fw={600} mb="xs">Top-up packs in India (rupees)</Text>
        <Stack gap="xs">
          {form.topupPacks.map((p, i) => (
            <Group key={i} align="flex-end">
              <TextInput label="Id" w={120} value={p.id} onChange={(e) => set('topupPacks', form.topupPacks.map((x, j) => (j === i ? { ...x, id: e.currentTarget.value } : x)))} />
              <NumberInput label="Price ₹ (before GST)" w={180} min={1} allowDecimal={false} value={p.priceInr} onChange={(v) => set('topupPacks', form.topupPacks.map((x, j) => (j === i ? { ...x, priceInr: Number(v) || 0 } : x)))} />
              <NumberInput label="Credits" w={160} min={1} allowDecimal={false} value={p.credits} onChange={(v) => set('topupPacks', form.topupPacks.map((x, j) => (j === i ? { ...x, credits: Number(v) || 0 } : x)))} />
              <Button variant="subtle" color="danger" disabled={form.topupPacks.length < 2} onClick={() => set('topupPacks', form.topupPacks.filter((_, j) => j !== i))}>
                Remove
              </Button>
            </Group>
          ))}
          <Group>
            <Button variant="default" onClick={() => set('topupPacks', [...form.topupPacks, { id: `p${form.topupPacks.length + 1}`, priceInr: 2000, credits: 3000 }])}>
              Add pack
            </Button>
          </Group>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <MultiSelect
              label="Plans that may buy packs"
              description="Smaller plans are asked to upgrade first"
              data={PLANS.map((p) => ({ value: p, label: PLAN_LABEL[p] }))}
              value={form.topupPlans}
              onChange={(v) => set('topupPlans', v as PlanKey[])}
            />
            <NumberInput label="Pack valid for (days)" min={1} allowDecimal={false} value={form.topupValidityDays} onChange={(v) => set('topupValidityDays', Number(v) || 365)} />
          </SimpleGrid>
        </Stack>
      </Card>
      <Card padding="lg">
        <Text fw={600}>Voice / video price table (real vendor price, US$)</Text>
        <Text size="sm" c="dimmed" mb="xs">
          Keys: &quot;vendor:model&quot; or &quot;vendor:*&quot;. Fields: usdPer1kChars, usdPerSecond, usdPerCall. Check against the vendor price pages.
        </Text>
        <textarea
          value={prices}
          onChange={(e) => setPrices(e.currentTarget.value)}
          rows={12}
          style={{ width: '100%', fontFamily: 'monospace', fontSize: 13, padding: 8, borderRadius: 8, border: '1px solid var(--color-border-default)', background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' }}
        />
      </Card>
      <Group justify="flex-end">
        <Button variant="default" onClick={() => setForm(credits)}>Undo changes</Button>
        <Button loading={save.isPending} onClick={saveAll}>Save credit settings</Button>
      </Group>
      <ConfirmModal
        opened={confirmEnable !== null}
        onClose={() => setConfirmEnable(null)}
        title={confirmEnable ? 'Enforce AI credits?' : 'Stop enforcing credits?'}
        confirmLabel={confirmEnable ? 'Enforce' : 'Stop'}
        loading={save.isPending}
        onConfirm={() => save.mutate({ enabled: !!confirmEnable })}
      >
        <Text size="sm">
          {confirmEnable
            ? 'Workspaces that are out of credits stop AI right away. Check the Workspaces tab first.'
            : 'AI keeps working for every workspace whatever its credits.'}
        </Text>
      </ConfirmModal>
    </Stack>
  );
}

function UsageTab({ view }: { view: View }) {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-ai-platform-usage'],
    queryFn: () => api.get<{ margin: number; usdInr: number; orgs: UsageRow[] }>('/admin/ai-platform/usage'),
  });
  const [adjust, setAdjust] = useState<UsageRow | null>(null);
  const [amount, setAmount] = useState<number>(0);
  const [reason, setReason] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin-ai-platform-usage'] });
    void qc.invalidateQueries({ queryKey: QK });
  };
  const byok = useMutation({
    mutationFn: ({ id, mode }: { id: string; mode: string }) => api.put(`/admin/ai-platform/orgs/${id}/byok`, { mode }),
    onSuccess: refresh,
    onError: useNotifyError('Could not change BYOK'),
  });
  const exempt = useMutation({
    mutationFn: (ids: string[]) => api.put('/admin/ai-platform/credits', { exemptOrgIds: ids }),
    onSuccess: refresh,
    onError: useNotifyError('Could not change the exempt list'),
  });
  const doAdjust = useMutation({
    mutationFn: () => api.post(`/admin/ai-platform/orgs/${adjust!.organizationId}/adjust`, { credits: amount, reason }),
    onSuccess: () => {
      setAdjust(null);
      setAmount(0);
      setReason('');
      refresh();
      notifications.show({ color: 'success', title: 'Credits changed', message: 'Saved with the reason.' });
    },
    onError: useNotifyError('Could not change credits'),
  });
  if (isLoading) return <LoadingBlock />;
  if (error || !data) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  const exemptIds = view.credits.exemptOrgIds;
  return (
    <Stack gap="md">
      <Alert variant="light" color="info" icon={<IconInfoCircle size={18} />}>
        Last 30 days real AI cost per workspace, and what the same usage would cost in credits at today&apos;s margin
        ({n(data.margin)}×, ₹{n(data.usdInr)}/$). Compare with the plan credits before enforcing credits.
      </Alert>
      <ScrollArea>
        <Table striped highlightOnHover miw={1100}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Workspace</Table.Th>
              <Table.Th>Plan</Table.Th>
              <Table.Th>This month (used / allowance)</Table.Th>
              <Table.Th>Top-ups left</Table.Th>
              <Table.Th>30 days real cost</Table.Th>
              <Table.Th>30 days in credits</Table.Th>
              <Table.Th>Exempt</Table.Th>
              <Table.Th>BYOK</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.orgs.map((o) => (
              <Table.Tr key={o.organizationId}>
                <Table.Td>
                  <Text size="sm" fw={500}>{o.name}</Text>
                  {o.exhausted ? <Badge color="danger" size="xs">Used up</Badge> : o.warning ? <Badge color="caution" size="xs">Low</Badge> : null}
                </Table.Td>
                <Table.Td>{PLAN_LABEL[o.plan]}</Table.Td>
                <Table.Td>
                  {n(Math.round(o.credits.used))} / {n(o.credits.allowance)} ({o.credits.usedPct}%)
                </Table.Td>
                <Table.Td>{n(Math.round(o.credits.topupLeft))}</Table.Td>
                <Table.Td>
                  ${n(o.last30.usd)} · ₹{n(o.last30.inr)} · {n(o.last30.calls)} calls
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {n(o.last30.creditsAtMargin)}
                    {!o.exempt && o.last30.creditsAtMargin > o.credits.allowance ? (
                      <IconAlertTriangle size={14} color="var(--color-status-caution-fg)" />
                    ) : null}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Switch
                    size="xs"
                    checked={exemptIds.includes(o.organizationId)}
                    onChange={(e) =>
                      exempt.mutate(
                        e.currentTarget.checked
                          ? [...exemptIds, o.organizationId]
                          : exemptIds.filter((id) => id !== o.organizationId),
                      )
                    }
                  />
                </Table.Td>
                <Table.Td>
                  <Select
                    size="xs"
                    w={130}
                    allowDeselect={false}
                    data={[{ value: 'inherit', label: `Default (${view.byokMode})` }, { value: 'off', label: 'Off' }, { value: 'optional', label: 'Optional' }, { value: 'required', label: 'Required' }]}
                    value={o.byokOverride ?? 'inherit'}
                    onChange={(v) => v && byok.mutate({ id: o.organizationId, mode: v })}
                  />
                </Table.Td>
                <Table.Td>
                  <Button size="xs" variant="default" onClick={() => setAdjust(o)}>Add / remove credits</Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      <Modal opened={!!adjust} onClose={() => setAdjust(null)} title={`Credits for ${adjust?.name ?? ''} (this month)`}>
        <Stack>
          <NumberInput label="Credits" description="Positive adds, negative removes" value={amount} onChange={(v) => setAmount(Number(v) || 0)} />
          <TextInput label="Reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAdjust(null)}>Cancel</Button>
            <Button disabled={!amount || !reason.trim()} loading={doAdjust.isPending} onClick={() => doAdjust.mutate()}>Save</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
