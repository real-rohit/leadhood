'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Collapse,
  CopyButton,
  Grid,
  Group,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { useRouter } from 'next/navigation';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconCopy,
  IconExternalLink,
  IconPlugConnected,
} from '@tabler/icons-react';
import { ConnectWhatsAppModal } from '@/components/whatsapp/ConnectWhatsAppModal';
import { WhatsAppRechargeSuggestion } from '@/components/whatsapp/WhatsAppBalanceCard';
import { McpConnectPanel } from '@/components/mcp/McpConnectPanel';
import { OnboardingService, type OnboardingStep } from '@/services/onboarding.service';
import {
  ONBOARDING_AGENT_KEY,
  OnboardingAgentService,
  type OnboardingAgentAction,
  type OnboardingAgentView,
} from '@/services/onboarding-agent.service';
import { OnboardingAgentPanel } from '@/components/onboarding/OnboardingAgentPanel';
import { useAuthStore } from '@/store/auth.store';
import { browserTimeZone, timeZoneSelectData } from '@/utils/timezones';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { LanguageSwitch } from '@/components/task-engine/LanguageSwitch';
import { applyChecklist, useOnboardingUi } from '@/components/platform-onboarding/useOnboardingUi';
import { SetupChecklistV2 } from '@/components/onboarding/SetupChecklistV2';

const TIMEZONES = timeZoneSelectData(browserTimeZone());

/** Step title / description in the reader's language; the backend's English text is the fallback. */
function stepText(t: AppT, step: OnboardingStep) {
  const pick = (key: string, fallback: string) => {
    const text = t(key as AppKey);
    return text === key ? fallback : text;
  };
  return {
    title: pick(step.titleKey || `webOnboarding.steps.${step.id}.title`, step.title),
    desc: pick(step.descKey || `webOnboarding.steps.${step.id}.desc`, step.description),
  };
}

function StepHeader({
  index,
  title,
  done,
  subtitle,
}: {
  index: number;
  title: string;
  done: boolean;
  subtitle?: string;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <ThemeIcon radius="xl" size="lg" color={done ? 'success' : 'neutral'} variant={done ? 'filled' : 'light'}>
        {done ? <IconCheck size={18} /> : <Text fw={700} size="sm">{index}</Text>}
      </ThemeIcon>
      <div>
        <Text fw={700}>{title}</Text>
        {subtitle && (
          <Text size="sm" c="dimmed">
            {subtitle}
          </Text>
        )}
      </div>
    </Group>
  );
}

/** Clicks on a card (not on its inputs or buttons) move the onboarding agent to that step. */
type CardGoto = (stepId: string) => { onClick?: (e: MouseEvent) => void; style?: CSSProperties };

const INTERACTIVE = 'input, textarea, button, a, select, label, [role="combobox"], [role="option"], [role="listbox"]';

function SetupCard({
  step,
  aiConnected,
  onSkip,
  skipping,
  cardGoto,
}: {
  step: OnboardingStep;
  aiConnected: boolean;
  onSkip: () => void;
  skipping: boolean;
  cardGoto: CardGoto;
}) {
  const router = useRouter();
  const { t } = useT();
  const [showPrompt, setShowPrompt] = useState(false);
  const text = stepText(t, step);
  return (
    <Card withBorder padding="md" radius="md" {...cardGoto(step.id)}>
      <Stack gap="xs" h="100%">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Text fw={600}>{text.title}</Text>
          {step.done && (
            <Badge color="success" leftSection={<IconCheck size={12} />}>
              {t('app.done')}
            </Badge>
          )}
        </Group>
        <Text size="sm" c="dimmed" style={{ flex: 1 }}>
          {text.desc}
        </Text>
        {step.prompt && (
          <Group gap="xs">
            <CopyButton value={step.prompt}>
              {({ copied, copy }) => (
                <Button
                  size="xs"
                  variant={step.done ? 'light' : 'filled'}
                  disabled={!aiConnected}
                  onClick={() => {
                    copy();
                    notifications.show({
                      title: t('webSettings.onboarding.promptCopied'),
                      message: t('webSettings.onboarding.promptCopiedBody'),
                      color: 'success',
                    });
                  }}
                  leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                >
                  {copied ? t('app.copied') : t('webSettings.onboarding.copyPrompt')}
                </Button>
              )}
            </CopyButton>
            <Button
              size="xs"
              variant="subtle"
              rightSection={showPrompt ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
              onClick={() => setShowPrompt((v) => !v)}
            >
              {showPrompt ? t('webSettings.onboarding.hide') : t('webSettings.onboarding.seePrompt')}
            </Button>
          </Group>
        )}
        <Collapse expanded={showPrompt}>
          <Code block style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
            {step.prompt}
          </Code>
        </Collapse>
        <Group gap="xs">
          <Button
            size="compact-xs"
            variant="subtle"
            color="neutral"
            rightSection={<IconExternalLink size={12} />}
            onClick={() => router.push(step.href)}
          >
            {t('webSettings.onboarding.doInApp')}
          </Button>
          {!step.done && (
            <Button size="compact-xs" variant="subtle" color="neutral" onClick={onSkip} loading={skipping}>
              {t('webSettings.onboarding.notNeeded')}
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}

export default function OrgOnboardingPage() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const role = useAuthStore((s) => s.userProfile?.role);
  const [waOpen, setWaOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(true);
  const [companyName, setCompanyName] = useState('');
  // New org: default to the owner's own timezone.
  const [timezone, setTimezone] = useState(() => browserTimeZone());

  const ownerView = role !== 'agent' && role !== 'manager';
  // agentLedOnboarding: the session call fails (403) while the module is off, and the chat stays hidden.
  const agentQ = useQuery({
    queryKey: ONBOARDING_AGENT_KEY,
    queryFn: () => OnboardingAgentService.session(),
    enabled: ownerView,
    retry: false,
    staleTime: 30_000,
  });
  const agentView = agentQ.data;
  const agentOn = agentQ.isSuccess && !!agentView;

  const { data, isLoading } = useQuery({
    queryKey: ['onboarding-status'],
    queryFn: () => OnboardingService.getStatus(),
    // Cards turn green as the owner's AI saves through MCP, so keep checking while open.
    refetchInterval: 10_000,
  });

  // Fill the form once; the 10s status refresh must not overwrite what the owner is typing.
  const formFilled = useRef(false);
  useEffect(() => {
    if (!data || formFilled.current) return;
    formFilled.current = true;
    setCompanyName(data.companyName || '');
    setTimezone(data.timezone || browserTimeZone());
  }, [data]);

  // Super Admin → Onboarding flow → Screens → Checklist: hidden steps, order, title.
  const { ui: flowUi } = useOnboardingUi();
  const steps = useMemo(() => applyChecklist(data?.steps || [], flowUi?.checklist), [data?.steps, flowUi?.checklist]);
  const byId = useMemo(() => new Map(steps.map((s) => [s.id, s])), [steps]);
  const mcpStep = byId.get('mcp_connected');
  const companyStep = byId.get('company_profile');
  const waStep = byId.get('whatsapp_connected');
  const aiKeyStep = byId.get('ai_key');
  const setupSteps = steps.filter((s) => s.group === 'setup');
  const aiConnected = Boolean(mcpStep?.done);
  const doneCount = steps.filter((s) => s.done).length;

  useEffect(() => {
    if (aiConnected) setMcpOpen(false);
  }, [aiConnected]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['onboarding-status'] });
    await refreshProfile();
  };

  const skipMutation = useMutation({
    mutationFn: () => OnboardingService.skip(),
    onSuccess: async () => {
      await refresh();
      window.location.href = '/dashboard';
    },
  });

  const dismissStep = useMutation({
    mutationFn: (id: string) => OnboardingService.completeStep(id),
    onSuccess: refresh,
  });

  const changeSig = (v?: OnboardingAgentView) => (v?.changes ?? []).map((c) => `${c.id}:${c.undone}`).join(',');
  const agentTurn = useMutation({
    mutationFn: (body: { text?: string; action?: OnboardingAgentAction }) => OnboardingAgentService.turn(body),
    onSuccess: async (next) => {
      const before = queryClient.getQueryData<OnboardingAgentView>(ONBOARDING_AGENT_KEY);
      queryClient.setQueryData(ONBOARDING_AGENT_KEY, next);
      // A saved, confirmed or undone answer changes the forms: let them read it again.
      if (changeSig(before) !== changeSig(next)) formFilled.current = false;
      await refresh();
    },
    onError: (err: any) => {
      notifications.show({ title: t('webOnboarding.agent.error'), message: err?.message ?? '', color: 'danger' });
    },
  });
  const goto = (stepId: string) => agentTurn.mutate({ action: { type: 'goto_step', step: stepId } });
  const cardGoto: CardGoto = (stepId) => {
    if (!agentOn || !agentView?.steps.some((s) => s.id === stepId)) return {};
    const current = agentView.currentStep === stepId;
    return {
      onClick: (e) => {
        if ((e.target as HTMLElement).closest(INTERACTIVE) || agentTurn.isPending || current) return;
        goto(stepId);
      },
      style: {
        cursor: current ? undefined : 'pointer',
        borderColor: current ? 'var(--mantine-color-primary-filled)' : undefined,
        borderWidth: current ? 2 : undefined,
      },
    };
  };

  const saveCompany = useMutation({
    mutationFn: () => OnboardingService.saveCompanyProfile({ companyName, timezone }),
    onSuccess: async () => {
      notifications.show({ title: t('app.saved'), message: t('webSettings.onboarding.companyUpdated'), color: 'success' });
      await refresh();
      // The chat shows the saved values too.
      if (agentOn) await queryClient.invalidateQueries({ queryKey: ONBOARDING_AGENT_KEY });
    },
    onError: (err: any) => {
      notifications.show({ title: t('app.notSaved'), message: err.message, color: 'danger' });
    },
  });

  if (!ownerView) {
    return (
      <Stack>
        <Title order={2}>{t('webSettings.onboarding.allSet')}</Title>
        <Text c="dimmed" size="sm">
          {t('webSettings.onboarding.allSetBody')}
        </Text>
        <Button w="fit-content" onClick={() => (window.location.href = '/dashboard/inbox')}>
          {t('webSettings.onboarding.goInbox')}
        </Button>
      </Stack>
    );
  }

  const requiredLeft = steps.filter((s) => s.required && !s.done).length;

  const companyForm = (
    <Group align="flex-end" wrap="wrap">
      <TextInput
        label={t('webSettings.onboarding.companyName')}
        value={companyName}
        onChange={(e) => setCompanyName(e.currentTarget.value)}
        style={{ flex: 1, minWidth: 160 }}
      />
      <Select
        label={t('webSettings.onboarding.timezone')}
        data={TIMEZONES}
        value={timezone}
        onChange={(v) => setTimezone(v || browserTimeZone())}
        searchable
        style={{ minWidth: 200 }}
      />
      <Button onClick={() => saveCompany.mutate()} loading={saveCompany.isPending}>
        {t('app.save')}
      </Button>
    </Group>
  );

  const waModal = (
    <ConnectWhatsAppModal
      opened={waOpen}
      onClose={() => {
        setWaOpen(false);
        void refresh();
        void queryClient.invalidateQueries({ queryKey: ['whatsapp-balance'] });
        if (agentOn) void queryClient.invalidateQueries({ queryKey: ONBOARDING_AGENT_KEY });
      }}
    />
  );

  const footer = (
    <Group>
      <Button variant="default" onClick={() => skipMutation.mutate()} loading={skipMutation.isPending}>
        {t('webSettings.onboarding.skipForNow')}
      </Button>
      <Button variant="subtle" onClick={() => (window.location.href = '/dashboard')}>
        {t('webSettings.onboarding.goDashboard')}
      </Button>
    </Group>
  );

  // New workspaces (created after the round-3 release): grouped checklist with why + time per step.
  const v2 = data?.checklistVersion === 2 && data.groups ? data : null;
  const mainV2 = v2 ? (
    <Stack gap="lg" maw={1100}>
      <Card withBorder padding="md" radius="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Stack gap={2} style={{ flex: 1, minWidth: 220 }}>
            <Text fw={600}>{t('webOnboarding.language.title')}</Text>
            <Text size="sm" c="dimmed">
              {t('webOnboarding.language.desc')}
            </Text>
          </Stack>
          <LanguageSwitch size="sm" w={220} />
        </Group>
      </Card>
      {requiredLeft === 0 && (
        <Alert color="success" variant="light">
          {t('webSettings.onboarding.live')}
        </Alert>
      )}
      <SetupChecklistV2
        steps={steps}
        groups={v2.groups ?? []}
        trial={v2.trial}
        aiCredits={Boolean(aiKeyStep?.hidden)}
        onConnectWhatsApp={() => setWaOpen(true)}
        onDismiss={(id) => dismissStep.mutate(id)}
        dismissingId={dismissStep.isPending ? (dismissStep.variables ?? null) : null}
        companyForm={companyForm}
      />
      {waStep?.done && <WhatsAppRechargeSuggestion />}
      {footer}
      {waModal}
    </Stack>
  ) : null;

  const main = mainV2 ?? (
    <Stack gap="lg" maw={1100}>
      <Stack gap={4}>
        <Title order={2}>{flowUi?.checklist?.title || t('webSettings.onboarding.title')}</Title>
        <Text size="sm" c="dimmed">
          {flowUi?.checklist?.subtitle || t('webSettings.onboarding.subtitle')}
        </Text>
        {data?.subscription?.status === 'trial' && data.subscription.hoursRemaining != null && (
          <Text size="sm" fw={600}>
            {data.subscription.hoursRemaining <= 1
              ? t('webSettings.onboarding.trialUnderHour')
              : t('webSettings.onboarding.trialHours', { n: data.subscription.hoursRemaining })}
          </Text>
        )}
        {steps.length > 0 && (
          <Group gap="sm" mt="xs">
            <Progress value={(doneCount / steps.length) * 100} style={{ flex: 1, maxWidth: 360 }} />
            <Text size="xs" c="dimmed">
              {t('webSettings.onboarding.progress', { n: doneCount, total: steps.length })}
            </Text>
          </Group>
        )}
      </Stack>

      <Card withBorder padding="md" radius="md">
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Stack gap={2} style={{ flex: 1, minWidth: 240 }}>
            <Text fw={600}>{t('webOnboarding.language.title')}</Text>
            <Text size="sm" c="dimmed">
              {t('webOnboarding.language.desc')}
            </Text>
          </Stack>
          <LanguageSwitch size="sm" w={220} />
        </Group>
      </Card>

      {isLoading && <Text size="sm" c="dimmed">{t('app.loading')}</Text>}

      {data && requiredLeft === 0 && (
        <Alert color="success" variant="light">
          {t('webSettings.onboarding.live')}
        </Alert>
      )}

      {mcpStep && (
        <Card withBorder padding="lg" radius="md" {...cardGoto('mcp_connected')}>
          <Group justify="space-between" align="flex-start">
            <StepHeader
              index={1}
              title={stepText(t, mcpStep).title}
              done={mcpStep.done}
              subtitle={stepText(t, mcpStep).desc}
            />
            {!mcpStep.done && (
              <Button
                variant="subtle"
                color="neutral"
                size="xs"
                onClick={() => dismissStep.mutate('mcp_connected')}
                loading={dismissStep.isPending && dismissStep.variables === 'mcp_connected'}
              >
                {t('webOnboarding.notNeeded')}
              </Button>
            )}
            {aiConnected && (
              <Button
                variant="subtle"
                size="xs"
                leftSection={<IconPlugConnected size={14} />}
                onClick={() => setMcpOpen((v) => !v)}
              >
                {mcpOpen ? t('webSettings.onboarding.hide') : t('webSettings.mcp.details')}
              </Button>
            )}
          </Group>
          <Collapse expanded={mcpOpen}>
            <Stack mt="md">
              <McpConnectPanel />
            </Stack>
          </Collapse>
        </Card>
      )}

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {companyStep && (
          <Card withBorder padding="lg" radius="md" {...cardGoto('company_profile')}>
            <StepHeader index={2} title={stepText(t, companyStep).title} done={companyStep.done} subtitle={stepText(t, companyStep).desc} />
            <Stack mt="md">{companyForm}</Stack>
          </Card>
        )}
        {waStep && (
          <Card withBorder padding="lg" radius="md" {...cardGoto('whatsapp_connected')}>
            <StepHeader index={3} title={stepText(t, waStep).title} done={waStep.done} subtitle={stepText(t, waStep).desc} />
            {!waStep.done && (
              <Stack gap={6} mt="md">
                <Text size="xs" c="dimmed">
                  {t('webSettings.onboarding.waHelp')}
                </Text>
                <Button w="fit-content" onClick={() => setWaOpen(true)}>
                  {t('webSettings.onboarding.connectWa')}
                </Button>
              </Stack>
            )}
            {waStep.done && <WhatsAppRechargeSuggestion />}
          </Card>
        )}
        {aiKeyStep && (
          <Card withBorder padding="lg" radius="md" {...cardGoto('ai_key')}>
            <StepHeader index={4} title={stepText(t, aiKeyStep).title} done={aiKeyStep.done} subtitle={stepText(t, aiKeyStep).desc} />
            {!aiKeyStep.done && (
              <Button w="fit-content" mt="md" onClick={() => (window.location.href = aiKeyStep.href)}>
                {t('webSettings.onboarding.openAiSettings')}
              </Button>
            )}
          </Card>
        )}
      </SimpleGrid>

      {setupSteps.length > 0 && (
        <Stack gap="sm">
          <StepHeader
            index={5}
            title={t('webSettings.onboarding.setupWithAi')}
            done={setupSteps.every((s) => s.done)}
            subtitle={
              aiConnected
                ? t('webSettings.onboarding.setupWithAiOn')
                : t('webSettings.onboarding.setupWithAiOff')
            }
          />
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
            {setupSteps.map((step) => (
              <SetupCard
                key={step.id}
                step={step}
                aiConnected={aiConnected}
                onSkip={() => dismissStep.mutate(step.id)}
                skipping={dismissStep.isPending && dismissStep.variables === step.id}
                cardGoto={cardGoto}
              />
            ))}
          </SimpleGrid>
        </Stack>
      )}

      {footer}

      {waModal}
    </Stack>
  );

  if (!agentOn || !agentView) return main;
  return (
    <Grid gap="lg" align="flex-start">
      <Grid.Col span={{ base: 12, lg: 8 }}>{main}</Grid.Col>
      <Grid.Col span={{ base: 12, lg: 4 }} style={{ position: 'sticky', top: 16 }}>
        <OnboardingAgentPanel view={agentView} busy={agentTurn.isPending} onTurn={(body) => agentTurn.mutate(body)} />
      </Grid.Col>
    </Grid>
  );
}
