'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import {
  Title,
  Text,
  Group,
  Stack,
  Card,
  Badge,
  Button,
  Tabs,
  Switch,
  NumberInput,
  SimpleGrid,
  Divider,
  Box,
  Alert,
  Chip,
  Select,
  SegmentedControl,
  TagsInput,
} from '@mantine/core';
import {
  IconGitBranch,
  IconChecklist,
  IconClockHour4,
  IconMessageForward,
  IconInfoCircle,
  IconCurrencyRupee,
  IconAlertTriangle,
  IconArrowsExchange,
  IconShieldCheck,
  IconTrendingUp,
  IconCoin,
  IconSpeakerphone,
  IconUsers,
  IconBuildingStore,
  IconBook2,
  IconMessages,
  IconListDetails,
  IconPhoto,
  IconPhotoShare,
  IconSearch,
  IconBug,
} from '@tabler/icons-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { BudgetControls, type SpendCapStatus } from '@/components/ai-orchestration/settings/BudgetControls';
import { SalesGuardsSettings } from '@/components/ai-orchestration/settings/SalesGuardsSettings';
import { useT, type AppT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { CreditLimitInput } from '@/components/billing/CreditLimitInput';
import { FollowupCampaignsPanel } from '@/components/followups/FollowupCampaignsPanel';
import { FollowupSendLimitsTable } from '@/components/ai-orchestration/FollowupSendLimitsTable';
import { FollowupBucketsCard } from '@/components/ai-orchestration/FollowupBucketsCard';
import { MissedTaskFallbackCard } from '@/components/ai-orchestration/MissedTaskFallbackCard';
import { FollowupsV3Card } from '@/components/ai-orchestration/FollowupsV3Card';
import { NotOnWhatsappCard } from '@/components/ai-orchestration/NotOnWhatsappCard';
import { TeamLateTakeoverCard } from '@/components/ai-orchestration/TeamLateTakeoverCard';
import { PromiseTaskCard } from '@/components/ai-orchestration/PromiseTaskCard';
import { LeadMemoryCard } from '@/components/ai-orchestration/LeadMemoryCard';
import AiBrainPage from '@/components/ai-orchestration/settings/BehaviorRulesSettings';
import AiMistakesPage from '@/components/ai-orchestration/settings/AiMistakesSettings';
import BusinessProfilePage from '@/components/ai-orchestration/settings/BusinessIdentitySettings';
import BattlecardsPage from '@/components/ai-orchestration/settings/BattlecardsSettings';
import ProjectsPage from '@/components/ai-orchestration/settings/PastProjectsSettings';
import ReviewsPage from '@/components/ai-orchestration/settings/CustomerReviewsSettings';
import { NurtureVocabulary } from '@/components/ai-orchestration/NurtureVocabulary';
import NurtureChannelsPage from '@/components/ai-orchestration/settings/NurtureChannelsSettings';
import NurturePlaybooksPage from '@/components/ai-orchestration/settings/NurturePlaybooksSettings';
import FollowupRulesPage from '@/components/ai-orchestration/settings/FollowupRulesSettings';
import PricingRulesPage from '@/components/ai-orchestration/settings/PricingSettings';
import NegotiationPage from '@/components/ai-orchestration/settings/NegotiationSettings';
import EscalationRulesPage from '@/components/ai-orchestration/settings/EscalationSettings';
import ObjectionPlaybooksPage from '@/components/ai-orchestration/settings/ObjectionPlaybooksSettings';
import IntentScoringPage from '@/components/ai-orchestration/settings/BuyingSignalsSettings';
import { ProductPhotosSettings } from '@/components/ai-orchestration/ProductPhotosSettings';
import { ProductSharingSettings } from '@/components/ai-orchestration/ProductSharingSettings';
import { ProductDiscoverySettings } from '@/components/ai-orchestration/ProductDiscoverySettings';
import { ReplyTimingCard } from '@/components/ai-orchestration/ReplyTimingCard';
import { CustomerTypesPanel } from '@/components/ai-orchestration/CustomerTypesPanel';
import { LeadFieldsPanel } from '@/components/ai-orchestration/LeadFieldsPanel';
import { AiStopLabelsCard } from '@/components/ai-orchestration/AiStopLabelsCard';
import { PausedReplyIgnoreWordsCard } from '@/components/ai-orchestration/PausedReplyIgnoreWordsCard';
import { ReopenGuardCard } from '@/components/ai-orchestration/ReopenGuardCard';
import { RuleImprovementCard } from '@/components/ai-orchestration/RuleImprovementCard';
import { SegmentClassificationCard } from '@/components/ai-orchestration/SegmentClassificationCard';
import { PipelinePanel } from '@/components/ai-orchestration/PipelinePanel';
import { TemplateOffersPanel } from '@/components/ai-orchestration/TemplateOffersPanel';
import { AiTuneupBanner } from '@/components/ai-tuneup/AiTuneupBanner';

interface ExitCriterion {
  key: string;
  label: string;
}

interface Stage {
  id: string;
  name: string;
  color: string;
  order: number;
  exitCriteria?: ExitCriterion[];
  handoffToHuman?: boolean;
}

interface FollowupPolicy {
  intervalMinutes: number;
  maxAttempts: number;
  channels: string[];
  autoEscalateOnSilence: boolean;
  escalateAfterSilenceHours: number;
  silentTaskEnabled: boolean;
  silentTaskAfterMinutes: number;
  neverRepliedTaskAfterHours: number;
  bucketsEnabled: boolean;
  hotWithinDays: number;
  coldAfterDays: number;
  // Don't disturb the customer (follow-up-fix 2026-10-05)
  cadence: 'ladder' | 'interval';
  scheduleHours: number[];
  maxPerDay: number;
  agentContactPauseHours: number;
  customerWaitingToAgent: boolean;
  followupsOnHandedOverChats: boolean;
  productMode: 'discussed' | 'similar' | 'off';
  campaignSkipActiveDays: number;
  // Missed task → DoubleTick fallback (PRD 2026-10-25)
  missedTaskFallbackEnabled: boolean;
  fallbackAfterHours: number;
  fallbackInstanceId: string | null;
  fallbackMaxPerDay: number;
  fallbackRepeatDays: number;
  fallbackScope: 'personal_only' | 'all_chats';
  fallbackDefaultTemplateId: string | null;
  // Not in WhatsApp auto-tag (2026-10-29)
  notOnWhatsappAutoTag: boolean;
  notOnWhatsappCheckerInstanceId: string | null;
  // Team late → AI takes the chat back (2026-10-30)
  teamLateTakeoverEnabled: boolean;
  teamLateTakeoverMinutes: number;
  teamLateTakeoverValidateMinutes: number;
  teamLateTakeoverNewMessageMinutes: number;
  teamLateTakeoverMaxPerDay: number;
  teamLateTakeoverBusinessHoursOnly: boolean;
  teamLateTakeoverOnPassive: boolean;
  // "Promise detected" task (2026-10-31)
  promiseTaskEnabled: boolean;
  promiseTaskMinutes: number;
  memoryRefreshOnMessages: boolean;
  taskBriefAutoRefresh: boolean;
}

const DEFAULT_FOLLOWUP_POLICY: FollowupPolicy = {
  intervalMinutes: 90,
  maxAttempts: 5,
  channels: ['whatsapp', 'instagram', 'messenger'],
  autoEscalateOnSilence: true,
  escalateAfterSilenceHours: 24,
  silentTaskEnabled: true,
  silentTaskAfterMinutes: 60,
  neverRepliedTaskAfterHours: 24,
  bucketsEnabled: true,
  hotWithinDays: 7,
  coldAfterDays: 30,
  cadence: 'ladder',
  scheduleHours: [3, 24, 72, 168],
  maxPerDay: 1,
  agentContactPauseHours: 24,
  customerWaitingToAgent: true,
  followupsOnHandedOverChats: false,
  productMode: 'discussed',
  campaignSkipActiveDays: 3,
  missedTaskFallbackEnabled: false,
  fallbackAfterHours: 48,
  fallbackInstanceId: null,
  fallbackMaxPerDay: 50,
  fallbackRepeatDays: 7,
  fallbackScope: 'personal_only',
  fallbackDefaultTemplateId: null,
  notOnWhatsappAutoTag: false,
  notOnWhatsappCheckerInstanceId: null,
  teamLateTakeoverEnabled: false,
  teamLateTakeoverMinutes: 20,
  teamLateTakeoverValidateMinutes: 10,
  teamLateTakeoverNewMessageMinutes: 30,
  teamLateTakeoverMaxPerDay: 2,
  teamLateTakeoverBusinessHoursOnly: false,
  teamLateTakeoverOnPassive: true,
  promiseTaskEnabled: true,
  promiseTaskMinutes: 60,
  memoryRefreshOnMessages: true,
  taskBriefAutoRefresh: true,
};

const formatGap = (h: number, t: AppT) =>
  h >= 24 && h % 24 === 0 ? t('webAi.page.gapDays', { n: h / 24 }) : `${h}h`;

const FOLLOWUP_CHANNEL_OPTIONS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'messenger', label: 'Messenger' },
];


export default function AiOrchestrationPage() {
  const { t, locale } = useT();
  const { spent: creditSpent } = useCreditText();
  const queryClient = useQueryClient();
  // ?tab=followups etc. deep-links into a tab (used by the settings pages' "send limits" links).
  const [activeTab, setActiveTab] = useState('business-identity');
  useMcpHintsTab(activeTab);
  // AI Mistakes cluster to open (?tab=ai-mistakes&cluster=… or a link on an AI Brain proposal).
  const [mistakeCluster, setMistakeCluster] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab) setActiveTab(tab);
    const cluster = params.get('cluster');
    if (cluster) setMistakeCluster(cluster);
  }, []);
  const openMistakeCluster = useCallback((clusterKey: string) => {
    setMistakeCluster(clusterKey);
    setActiveTab('ai-mistakes');
  }, []);
  const clearMistakeCluster = useCallback(() => setMistakeCluster(null), []);

  const { data: stages = [], isLoading: stagesLoading } = useQuery<Stage[]>({
    queryKey: ['leadStages'],
    queryFn: async () => {
      const res: any = await api.get('/lead-stages');
      return Array.isArray(res) ? res : res?.data || [];
    },
  });

  const updateStageMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) =>
      api.put(`/lead-stages/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leadStages'] });
      notifications.show({ message: t('app.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('app.notSaved'),
        color: 'danger',
      });
    },
  });

  // --- High-value threshold (reuses the same GET/PUT ai/settings the AI Settings page already uses) ---
  const { data: aiSettings } = useQuery<any>({
    queryKey: ['aiSettings'],
    queryFn: () => api.get('/ai/settings'),
  });
  const [threshold, setThreshold] = useState(0);
  useEffect(() => {
    if (aiSettings) {
      setThreshold(typeof aiSettings.highValueDealThreshold === 'number' ? aiSettings.highValueDealThreshold : 0);
    }
  }, [aiSettings]);
  const saveThresholdMutation = useMutation({
    mutationFn: (val: number) => api.put('/ai/settings', { highValueDealThreshold: val }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
      notifications.show({ message: t('webAi.page.thresholdSaved'), color: 'success' });
    },
  });

  // --- AI draft PI: the AI makes a draft proforma from the chat; the team checks and sends it ---
  const saveDraftProformaMutation = useMutation({
    mutationFn: (on: boolean) => api.put('/ai/settings', { aiDraftProforma: on }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      notifications.show({ message: t('app.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message, color: 'danger' });
    },
  });

  // --- AI sends catalog products: WhatsApp product cards the customer can order from ---
  const saveCatalogCardsMutation = useMutation({
    mutationFn: (on: boolean) => api.put('/ai/settings', { aiSendCatalogProducts: on }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      notifications.show({ message: t('app.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.notSaved'), message: error.message, color: 'danger' });
    },
  });

  // --- Follow-up policy (attempts / interval / channels / escalate-on-silence) — §10i ---
  const [followupPolicy, setFollowupPolicy] = useState<FollowupPolicy>(DEFAULT_FOLLOWUP_POLICY);
  useEffect(() => {
    if (aiSettings?.followupPolicy) {
      setFollowupPolicy({ ...DEFAULT_FOLLOWUP_POLICY, ...aiSettings.followupPolicy });
    }
  }, [aiSettings]);
  const saveFollowupPolicyMutation = useMutation({
    mutationFn: (policy: FollowupPolicy) => api.put('/ai/settings', { followupPolicy: policy }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      queryClient.invalidateQueries({ queryKey: ['followup-buckets'] });
      notifications.show({ message: t('webAi.page.policySaved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.page.policySaveFailed'),
        color: 'danger',
      });
    },
  });

  // --- Daily AI spend cap (real Cloud Function billing auto-cutoff punch-list item, post-incident) ---
  const {
    data: spendCapStatus,
    isLoading: spendCapLoading,
  } = useQuery<SpendCapStatus>({
    queryKey: ['aiSpendCapStatus'],
    queryFn: () => api.get('/ai/settings/spend-cap-status'),
    refetchInterval: 30000,
  });
  const [spendCapInput, setSpendCapInput] = useState<number>(0);
  useEffect(() => {
    if (spendCapStatus) {
      setSpendCapInput(spendCapStatus.dailySpendCapCredits ?? 0);
    }
  }, [spendCapStatus]);
  const saveSpendCapMutation = useMutation({
    mutationFn: (val: number) =>
      // In credits: the server keeps this number and checks it in USD at the day's rate.
      api.put('/ai/settings', { dailySpendCapCredits: val > 0 ? val : null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSpendCapStatus'] });
      notifications.show({ message: t('webAi.page.capSaved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.page.capSaveFailed'),
        color: 'danger',
      });
    },
  });
  const resumeAfterCapMutation = useMutation({
    mutationFn: () => api.put('/ai/settings', { spendCapPausedAt: null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSpendCapStatus'] });
      notifications.show({ message: t('webAi.page.aiResumed'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({
        title: t('app.failed'),
        message: error.message || t('webAi.page.resumeFailed'),
        color: 'danger',
      });
    },
  });

  return (
    <Box p="md">
      <Title order={2}>{t('webAi.page.title')}</Title>
      <Text c="dimmed" size="sm" mb="lg">
        {t('webAi.page.intro')}
      </Text>

      <AiTuneupBanner />

      <Tabs value={activeTab} onChange={(v) => v && setActiveTab(v)} variant="pills" radius="md">
        <Tabs.List mb="lg">
          <Tabs.Tab value="business-identity" leftSection={<IconBuildingStore size={16} />}>
            {t('webAi.page.tabBusiness')}
          </Tabs.Tab>
          <Tabs.Tab value="lead-fields" leftSection={<IconListDetails size={16} />}>
            {t('webAi.page.tabLeadFields')}
          </Tabs.Tab>
          <Tabs.Tab value="exit-criteria" leftSection={<IconChecklist size={16} />}>
            {t('webAi.page.tabPipeline')}
          </Tabs.Tab>
          <Tabs.Tab value="customer-types" leftSection={<IconUsers size={16} />}>
            {t('webAi.page.tabCustomerTypes')}
          </Tabs.Tab>
          <Tabs.Tab value="followups" leftSection={<IconClockHour4 size={16} />}>
            {t('webAi.page.tabFollowups')}
          </Tabs.Tab>
          <Tabs.Tab value="behavior-rules" leftSection={<IconMessageForward size={16} />}>
            {t('webAi.page.tabBehavior')}
          </Tabs.Tab>
          <Tabs.Tab value="ai-mistakes" leftSection={<IconBug size={16} />}>
            {t('webAi.page.tabMistakes')}
          </Tabs.Tab>
          <Tabs.Tab value="pricing" leftSection={<IconCurrencyRupee size={16} />}>
            {t('webAi.page.tabPricing')}
          </Tabs.Tab>
          <Tabs.Tab value="negotiation" leftSection={<IconArrowsExchange size={16} />}>
            {t('webAi.page.tabNegotiation')}
          </Tabs.Tab>
          <Tabs.Tab value="escalation" leftSection={<IconAlertTriangle size={16} />}>
            {t('webAi.page.tabEscalation')}
          </Tabs.Tab>
          <Tabs.Tab value="playbooks" leftSection={<IconShieldCheck size={16} />}>
            {t('webAi.page.tabObjections')}
          </Tabs.Tab>
          <Tabs.Tab value="intent-scoring" leftSection={<IconTrendingUp size={16} />}>
            {t('webAi.page.tabSignals')}
          </Tabs.Tab>
          <Tabs.Tab value="template-offers" leftSection={<IconSpeakerphone size={16} />}>
            {t('webAi.page.tabTemplateOffers')}
          </Tabs.Tab>
          <Tabs.Tab value="knowledge" leftSection={<IconBook2 size={16} />}>
            {t('webAi.page.tabKnowledge')}
          </Tabs.Tab>
          <Tabs.Tab value="nurture" leftSection={<IconMessages size={16} />}>
            {t('webAi.page.tabNurture')}
          </Tabs.Tab>
          <Tabs.Tab value="product-discovery" leftSection={<IconSearch size={16} />}>
            {t('webDiscovery.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="product-sharing" leftSection={<IconPhotoShare size={16} />}>
            {t('webSettings.nav.productSharing')}
          </Tabs.Tab>
          <Tabs.Tab value="product-photos" leftSection={<IconPhoto size={16} />}>
            {t('webAi.page.tabPhotos')}
          </Tabs.Tab>
          <Tabs.Tab value="cost-controls" leftSection={<IconCoin size={16} />}>
            {t('webAi.page.tabCost')}
          </Tabs.Tab>
          <Tabs.Tab value="handoff" leftSection={<IconGitBranch size={16} />}>
            {t('webAi.page.tabHandoff')}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="product-discovery">
          <ProductDiscoverySettings />
        </Tabs.Panel>

        <Tabs.Panel value="product-sharing">
          <ProductSharingSettings />
        </Tabs.Panel>

        <Tabs.Panel value="product-photos">
          <ProductPhotosSettings />
        </Tabs.Panel>

        <Tabs.Panel value="handoff">
          <Stack gap="lg">
            <ReplyTimingCard />
            <Card withBorder radius="md" p="lg">
              <Text fw={600} mb={4}>{t('webAi.page.thresholdTitle')}</Text>
              <Text size="sm" c="dimmed" mb="md">
                {t('webAi.page.thresholdHelp')}
              </Text>
              <Group align="flex-end" gap="md">
                <NumberInput
                  value={threshold}
                  onChange={(val) => setThreshold(typeof val === 'number' && val >= 0 ? val : 0)}
                  min={0}
                  step={10000}
                  thousandSeparator
                  prefix="₹ "
                  w={{ base: '100%', sm: 300 }}
                />
                <Button
                  onClick={() => saveThresholdMutation.mutate(threshold)}
                  loading={saveThresholdMutation.isPending}
                >
                  {t('app.save')}
                </Button>
              </Group>
            </Card>

            <Card withBorder radius="md" p="lg">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div>
                  <Text fw={600} mb={4}>{t('webAi.page.draftPiTitle')}</Text>
                  <Text size="sm" c="dimmed">{t('webAi.page.draftPiHelp')}</Text>
                </div>
                <Switch
                  checked={aiSettings?.aiDraftProforma === true}
                  disabled={!aiSettings || saveDraftProformaMutation.isPending}
                  onChange={(e) => saveDraftProformaMutation.mutate(e.currentTarget.checked)}
                  aria-label={t('webAi.page.draftPiTitle')}
                />
              </Group>
            </Card>

            <Card withBorder radius="md" p="lg">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div>
                  <Text fw={600} mb={4}>{t('webCommerce.ai.title')}</Text>
                  <Text size="sm" c="dimmed">{t('webCommerce.ai.help')}</Text>
                </div>
                <Switch
                  checked={aiSettings?.aiSendCatalogProducts === true}
                  disabled={!aiSettings || saveCatalogCardsMutation.isPending}
                  onChange={(e) => saveCatalogCardsMutation.mutate(e.currentTarget.checked)}
                  aria-label={t('webCommerce.ai.title')}
                />
              </Group>
            </Card>

            <Card withBorder radius="md" p="lg">
              <Text fw={600} mb={4}>{t('webAi.page.handoffTitle')}</Text>
              <Text size="sm" c="dimmed" mb="md">
                {t('webAi.page.handoffHelp')}
              </Text>
              <Stack gap="xs">
                {stages.map((stage) => (
                  <Group key={stage.id} justify="space-between" py={6}>
                    <Group gap="xs">
                      <Badge color={stage.color || 'neutral'} variant="dot">
                        {stage.name}
                      </Badge>
                    </Group>
                    <Switch
                      checked={!!stage.handoffToHuman}
                      onChange={(e) =>
                        updateStageMutation.mutate({
                          id: stage.id,
                          data: { handoffToHuman: e.currentTarget.checked },
                        })
                      }
                    />
                  </Group>
                ))}
                {!stagesLoading && stages.length === 0 && (
                  <Text size="sm" c="dimmed">{t('webAi.page.noStages')}</Text>
                )}
              </Stack>
            </Card>

            <AiStopLabelsCard />
            <PausedReplyIgnoreWordsCard />
            <ReopenGuardCard />
            <RuleImprovementCard />
            <SegmentClassificationCard />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="lead-fields">
          <LeadFieldsPanel />
        </Tabs.Panel>

        <Tabs.Panel value="customer-types">
          <CustomerTypesPanel />
        </Tabs.Panel>

        <Tabs.Panel value="exit-criteria">
          <PipelinePanel />
        </Tabs.Panel>

        <Tabs.Panel value="followups">
          <Stack gap="lg">
            <Card withBorder radius="md" p="lg">
              <Text fw={600} mb={4}>{t('webAi.page.policyTitle')}</Text>
              <Text size="sm" c="dimmed" mb="md">
                {t('webAi.page.policyHelp')}
              </Text>
              <Stack gap="md">
                <Card withBorder radius="md" p="md" bg="var(--mantine-color-default-hover)">
                  <Text fw={600} mb={4}>{t('webAi.page.dndTitle')}</Text>
                  <Text size="xs" c="dimmed" mb="sm">
                    {t('webAi.page.dndHelp')}
                  </Text>
                  <Stack gap="sm">
                    <Group grow align="flex-start">
                      <NumberInput
                        label={t('webAi.page.agentPauseLabel')}
                        description={t('webAi.page.agentPauseDesc')}
                        value={followupPolicy.agentContactPauseHours}
                        onChange={(val) =>
                          setFollowupPolicy((p) => ({
                            ...p,
                            agentContactPauseHours: typeof val === 'number' && val >= 0 ? val : p.agentContactPauseHours,
                          }))
                        }
                        min={0}
                        max={336}
                        suffix={t('webAi.page.hrsSuffix')}
                      />
                      <NumberInput
                        label={t('webAi.page.maxPerDayLabel')}
                        description={t('webAi.page.maxPerDayDesc')}
                        value={followupPolicy.maxPerDay}
                        onChange={(val) =>
                          setFollowupPolicy((p) => ({
                            ...p,
                            maxPerDay: typeof val === 'number' && val >= 1 ? Math.round(val) : p.maxPerDay,
                          }))
                        }
                        min={1}
                        max={10}
                      />
                    </Group>
                    <Switch
                      label={t('webAi.page.waitingLabel')}
                      description={t('webAi.page.waitingDesc')}
                      checked={followupPolicy.customerWaitingToAgent}
                      onChange={(e) =>
                        setFollowupPolicy((p) => ({ ...p, customerWaitingToAgent: e.currentTarget.checked }))
                      }
                    />
                    <Switch
                      label={t('webAi.page.handedOverLabel')}
                      description={t('webAi.page.handedOverDesc')}
                      checked={followupPolicy.followupsOnHandedOverChats}
                      onChange={(e) =>
                        setFollowupPolicy((p) => ({ ...p, followupsOnHandedOverChats: e.currentTarget.checked }))
                      }
                    />
                    <Select
                      label={t('webAi.page.productModeLabel')}
                      description={t('webAi.page.productModeDesc')}
                      data={[
                        { value: 'discussed', label: t('webAi.page.productDiscussed') },
                        { value: 'similar', label: t('webAi.page.productSimilar') },
                        { value: 'off', label: t('webAi.page.productOff') },
                      ]}
                      value={followupPolicy.productMode}
                      onChange={(val) =>
                        val && setFollowupPolicy((p) => ({ ...p, productMode: val as FollowupPolicy['productMode'] }))
                      }
                      allowDeselect={false}
                    />
                    <NumberInput
                      label={t('webAi.page.campaignSkipLabel')}
                      description={t('webAi.page.campaignSkipDesc')}
                      value={followupPolicy.campaignSkipActiveDays}
                      onChange={(val) =>
                        setFollowupPolicy((p) => ({
                          ...p,
                          campaignSkipActiveDays: typeof val === 'number' && val >= 0 ? val : p.campaignSkipActiveDays,
                        }))
                      }
                      min={0}
                      max={60}
                      suffix={t('webAi.buckets.daysSuffix')}
                    />
                  </Stack>
                </Card>

                <Box>
                  <Text size="sm" fw={500} mb={4}>{t('webAi.page.whenTitle')}</Text>
                  <SegmentedControl
                    value={followupPolicy.cadence}
                    onChange={(val) => setFollowupPolicy((p) => ({ ...p, cadence: val as FollowupPolicy['cadence'] }))}
                    data={[
                      { value: 'ladder', label: t('webAi.page.cadenceLadder') },
                      { value: 'interval', label: t('webAi.page.cadenceInterval') },
                    ]}
                    mb="xs"
                  />
                  {followupPolicy.cadence === 'ladder' && (
                    <TagsInput
                      description={t('webAi.page.ladderDesc', {
                        now: followupPolicy.scheduleHours.map((h) => formatGap(h, t)).join(' → '),
                      })}
                      value={followupPolicy.scheduleHours.map(String)}
                      onChange={(vals) => {
                        const hours = vals.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);
                        setFollowupPolicy((p) => ({ ...p, scheduleHours: hours.length ? hours : p.scheduleHours }));
                      }}
                      splitChars={[',', ' ']}
                      placeholder={t('webAi.page.ladderPlaceholder')}
                    />
                  )}
                </Box>

                <Group grow align="flex-start">
                  <NumberInput
                    disabled={followupPolicy.cadence === 'ladder'}
                    label={t('webAi.page.intervalLabel')}
                    description={t('webAi.page.intervalDesc')}
                    value={followupPolicy.intervalMinutes}
                    onChange={(val) =>
                      setFollowupPolicy((p) => ({
                        ...p,
                        intervalMinutes: typeof val === 'number' && val > 0 ? val : p.intervalMinutes,
                      }))
                    }
                    min={1}
                    suffix={t('webAi.page.minSuffix')}
                  />
                  <NumberInput
                    label={t('webAi.page.maxAttemptsLabel')}
                    description={t('webAi.page.maxAttemptsDesc')}
                    value={followupPolicy.maxAttempts}
                    onChange={(val) =>
                      setFollowupPolicy((p) => ({
                        ...p,
                        maxAttempts: typeof val === 'number' && val > 0 ? val : p.maxAttempts,
                      }))
                    }
                    min={1}
                  />
                </Group>

                <Box>
                  <Text size="sm" fw={500} mb={4}>{t('webAi.page.channels')}</Text>
                  <Text size="xs" c="dimmed" mb={8}>
                    {t('webAi.page.channelsHelp')}
                  </Text>
                  <Chip.Group
                    multiple
                    value={followupPolicy.channels}
                    onChange={(val) => setFollowupPolicy((p) => ({ ...p, channels: val }))}
                  >
                    <Group gap="xs">
                      {FOLLOWUP_CHANNEL_OPTIONS.map((opt) => (
                        <Chip key={opt.value} value={opt.value} size="sm">
                          {opt.label}
                        </Chip>
                      ))}
                    </Group>
                  </Chip.Group>
                </Box>

                <Divider />

                <Group justify="space-between" align="flex-start">
                  <Box>
                    <Text size="sm" fw={500}>{t('webAi.page.escalateTitle')}</Text>
                    <Text size="xs" c="dimmed">
                      {t('webAi.page.escalateHelp')}
                    </Text>
                  </Box>
                  <Switch
                    checked={followupPolicy.autoEscalateOnSilence}
                    onChange={(e) =>
                      setFollowupPolicy((p) => ({
                        ...p,
                        autoEscalateOnSilence: e.currentTarget.checked,
                      }))
                    }
                  />
                </Group>
                <NumberInput
                  label={t('webAi.page.waitAfterLabel')}
                  description={t('webAi.page.waitAfterDesc')}
                  value={followupPolicy.escalateAfterSilenceHours}
                  onChange={(val) =>
                    setFollowupPolicy((p) => ({
                      ...p,
                      escalateAfterSilenceHours:
                        typeof val === 'number' && val > 0 ? val : p.escalateAfterSilenceHours,
                    }))
                  }
                  min={1}
                  suffix={t('webAi.page.hrsSuffix')}
                  disabled={!followupPolicy.autoEscalateOnSilence}
                  w={{ base: '100%', sm: 300 }}
                />

                <Divider />

                <Group justify="space-between" align="flex-start">
                  <Box>
                    <Text size="sm" fw={500}>{t('webAi.page.silentTaskTitle')}</Text>
                    <Text size="xs" c="dimmed">
                      {t('webAi.page.silentTaskHelp')}
                    </Text>
                  </Box>
                  <Switch
                    checked={followupPolicy.silentTaskEnabled}
                    onChange={(e) =>
                      setFollowupPolicy((p) => ({ ...p, silentTaskEnabled: e.currentTarget.checked }))
                    }
                  />
                </Group>
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <NumberInput
                    label={t('webAi.page.wentQuietLabel')}
                    description={t('webAi.page.wentQuietDesc')}
                    value={followupPolicy.silentTaskAfterMinutes}
                    onChange={(val) =>
                      setFollowupPolicy((p) => ({
                        ...p,
                        silentTaskAfterMinutes:
                          typeof val === 'number' && val > 0 ? val : p.silentTaskAfterMinutes,
                      }))
                    }
                    min={5}
                    suffix={t('webAi.page.minSuffix')}
                    disabled={!followupPolicy.silentTaskEnabled}
                  />
                  <NumberInput
                    label={t('webAi.page.neverRepliedLabel')}
                    description={t('webAi.page.neverRepliedDesc')}
                    value={followupPolicy.neverRepliedTaskAfterHours}
                    onChange={(val) =>
                      setFollowupPolicy((p) => ({
                        ...p,
                        neverRepliedTaskAfterHours:
                          typeof val === 'number' && val > 0 ? val : p.neverRepliedTaskAfterHours,
                      }))
                    }
                    min={1}
                    suffix={t('webAi.page.hrsSuffix')}
                    disabled={!followupPolicy.silentTaskEnabled}
                  />
                </SimpleGrid>

                <Group justify="flex-end">
                  <Button
                    onClick={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
                    loading={saveFollowupPolicyMutation.isPending}
                  >
                    {t('webAi.page.savePolicy')}
                  </Button>
                </Group>
              </Stack>
            </Card>

            <Alert icon={<IconInfoCircle size={16} />} color="info" variant="light">
              {t('webAi.page.windowNote')}
            </Alert>

            <FollowupBucketsCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            {/* Chat brain v3 P14: follow-ups, hand-overs and win-back from the customer file (own settings, off by default). */}
            <FollowupsV3Card />

            <MissedTaskFallbackCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            <TeamLateTakeoverCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            <PromiseTaskCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            <LeadMemoryCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            <NotOnWhatsappCard
              policy={followupPolicy}
              onChange={(patch) => setFollowupPolicy((p) => ({ ...p, ...patch }))}
              onSave={() => saveFollowupPolicyMutation.mutate(followupPolicy)}
              saving={saveFollowupPolicyMutation.isPending}
            />

            <FollowupSendLimitsTable />

            <FollowupCampaignsPanel />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="behavior-rules">
          <AiBrainPage onOpenMistakeCluster={openMistakeCluster} />
        </Tabs.Panel>

        <Tabs.Panel value="ai-mistakes">
          <AiMistakesPage initialCluster={mistakeCluster} onInitialClusterUsed={clearMistakeCluster} />
        </Tabs.Panel>

        <Tabs.Panel value="pricing">
          <PricingRulesPage />
        </Tabs.Panel>

        <Tabs.Panel value="negotiation">
          <NegotiationPage />
          <SalesGuardsSettings />
        </Tabs.Panel>

        <Tabs.Panel value="escalation">
          <EscalationRulesPage />
        </Tabs.Panel>

        <Tabs.Panel value="playbooks">
          <ObjectionPlaybooksPage />
        </Tabs.Panel>

        <Tabs.Panel value="intent-scoring">
          <IntentScoringPage />
        </Tabs.Panel>

        <Tabs.Panel value="business-identity">
          <BusinessProfilePage />
        </Tabs.Panel>

        <Tabs.Panel value="knowledge">
          <Tabs defaultValue="battlecards" variant="outline" keepMounted={false}>
            <Tabs.List mb="md">
              <Tabs.Tab value="battlecards">{t('webAi.page.tabBattlecards')}</Tabs.Tab>
              <Tabs.Tab value="projects">{t('webAi.page.tabProjects')}</Tabs.Tab>
              <Tabs.Tab value="reviews">{t('webAi.page.tabReviews')}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="battlecards"><BattlecardsPage /></Tabs.Panel>
            <Tabs.Panel value="projects"><ProjectsPage /></Tabs.Panel>
            <Tabs.Panel value="reviews"><ReviewsPage /></Tabs.Panel>
          </Tabs>
        </Tabs.Panel>

        <Tabs.Panel value="nurture">
          <Tabs defaultValue="vocab" variant="outline" keepMounted={false}>
            <Tabs.List mb="md">
              <Tabs.Tab value="vocab">{t('webAi.page.tabVocab')}</Tabs.Tab>
              <Tabs.Tab value="channels">{t('webAi.page.channels')}</Tabs.Tab>
              <Tabs.Tab value="playbooks">{t('webAi.page.tabPlaybooks')}</Tabs.Tab>
              <Tabs.Tab value="followup-rules">{t('webAi.page.tabFollowupRules')}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="vocab"><NurtureVocabulary hideSegments /></Tabs.Panel>
            <Tabs.Panel value="channels"><NurtureChannelsPage /></Tabs.Panel>
            <Tabs.Panel value="playbooks"><NurturePlaybooksPage /></Tabs.Panel>
            <Tabs.Panel value="followup-rules"><FollowupRulesPage /></Tabs.Panel>
          </Tabs>
        </Tabs.Panel>

        <Tabs.Panel value="template-offers">
          <TemplateOffersPanel />
        </Tabs.Panel>

        <Tabs.Panel value="cost-controls">
          <Stack gap="lg">
            {spendCapStatus?.pausedAt && (
              <Alert icon={<IconAlertTriangle size={16} />} color="danger" variant="light">
                <Group justify="space-between" align="center" wrap="nowrap">
                  <Box>
                    <Text fw={600} size="sm">
                      {t(spendCapStatus.pausedScope === 'month' ? 'webAi.page.pausedTitleMonth' : 'webAi.page.pausedTitle')}
                    </Text>
                    {(spendCapStatus.pausedScope === 'month'
                      ? spendCapStatus.monthlySpendCapCredits
                      : spendCapStatus.dailySpendCapCredits) ? (
                      <Text size="sm">
                        {t(spendCapStatus.pausedScope === 'month' ? 'webAi.page.pausedLimitMonth' : 'webAi.page.pausedLimitDay', {
                          n: (
                            (spendCapStatus.pausedScope === 'month'
                              ? spendCapStatus.monthlySpendCapCredits
                              : spendCapStatus.dailySpendCapCredits) ?? 0
                          ).toLocaleString('en-IN'),
                        })}
                      </Text>
                    ) : null}
                    <Text size="xs" c="dimmed">
                      {t('webAi.page.pausedAt', { at: new Date(spendCapStatus.pausedAt).toLocaleString(locale) })}
                    </Text>
                  </Box>
                  <Button
                    color="danger"
                    size="xs"
                    onClick={() => resumeAfterCapMutation.mutate()}
                    loading={resumeAfterCapMutation.isPending}
                  >
                    {t('webAi.page.resumeAi')}
                  </Button>
                </Group>
              </Alert>
            )}

            <Card withBorder radius="md" p="lg">
              <Text fw={600} mb={4}>{t('webAi.page.capTitle')}</Text>
              <Text size="sm" c="dimmed" mb="md">
                {t('webAi.page.capHelp')}
              </Text>
              <Group align="flex-end" gap="md" mb="md">
                <CreditLimitInput
                  credits={spendCapInput}
                  onCreditsChange={setSpendCapInput}
                  w={{ base: '100%', sm: 220 }}
                />
                <Button
                  onClick={() => saveSpendCapMutation.mutate(spendCapInput)}
                  loading={saveSpendCapMutation.isPending}
                >
                  {t('app.save')}
                </Button>
              </Group>
              <Divider mb="md" />
              <Group justify="space-between">
                <Text size="sm" c="dimmed">{t('webAi.page.spentToday')}</Text>
                <Text size="sm" fw={600}>
                  {spendCapLoading
                    ? '…'
                    : spendCapStatus?.spentTodayCredits !== undefined
                      ? t('webAiCredits.credits', { n: spendCapStatus.spentTodayCredits.toLocaleString('en-IN', { maximumFractionDigits: 4 }) })
                      : creditSpent(spendCapStatus?.spentTodayUsd ?? 0)}
                  {spendCapStatus?.dailySpendCapCredits
                    ? ` / ${t('webAiCredits.credits', { n: spendCapStatus.dailySpendCapCredits.toLocaleString('en-IN') })}`
                    : ''}
                </Text>
              </Group>
            </Card>

            <BudgetControls />

            <Alert icon={<IconInfoCircle size={16} />} color="info" variant="light">
              {t('webAi.page.capNote')}
            </Alert>
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Box>
  );
}
