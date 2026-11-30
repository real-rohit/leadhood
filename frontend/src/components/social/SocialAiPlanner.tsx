'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  List,
  Loader,
  MultiSelect,
  NumberInput,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBrandFacebook,
  IconBrandInstagram,
  IconDownload,
  IconPencil,
  IconSparkles,
  IconTrash,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import {
  ContentProfile,
  ContentProfileUpdate,
  ContentStrategy,
  SocialService,
} from '@/services/social.service';
import { SocialIdeasCard, SocialLearningCard } from './SocialGrowthCards';
import { SocialOffersCard } from './SocialOffersCard';
import { SocialCompetitorsCard } from './SocialCompetitorsCard';
import { PlannerHowItWorks } from './PlannerHowItWorks';
import { TimeChips, to12h } from './TimeChips';
import { CONTENT_LANGUAGES } from './contentLanguage';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { CreditCapInput } from '@/components/billing/CreditCapInput';
import { cssVar } from '@/theme/tokens.generated';
import { getSocket } from '@/utils/socket';

dayjs.extend(relativeTime);

const PROFILE_KEY = ['social-ai-profile'];

type Props = {
  approver: boolean;
  /** Called when a planner run finishes so the post lists refresh. */
  onDraftsCreated: () => void;
  /** Open the composer with "Write with AI" pre-filled (post ideas from customer questions). */
  onWritePost?: (brief: string) => void;
};

type FormState = {
  postsPerWeek: number;
  formats: string[];
  postingTimes: string[];
  language: string;
  voiceNotes: string;
  currentOffers: string;
  hashtags: string[];
  bannedPhrases: string[];
  maxHashtags: number;
  maxEmoji: number;
  monthlyBudgetUsd: number;
  autoPlan: boolean;
};

function toForm(p: ContentProfile): FormState {
  return {
    postsPerWeek: p.strategy.postsPerWeek,
    formats: p.strategy.formats,
    // Weekday-specific times are kept as-is on save; the form edits the every-day ones.
    postingTimes: p.strategy.postingTimes.filter((pt) => pt.weekday === undefined).map((pt) => pt.time),
    language: p.strategy.language,
    voiceNotes: p.strategy.voiceNotes,
    currentOffers: p.strategy.currentOffers,
    hashtags: p.strategy.hashtags,
    bannedPhrases: p.bannedPhrases,
    maxHashtags: p.strategy.maxHashtags,
    maxEmoji: p.strategy.maxEmoji,
    monthlyBudgetUsd: p.monthlyBudgetUsd,
    autoPlan: p.autoPlan,
  };
}

const SOURCE_ICON = {
  instagram: <IconBrandInstagram size={14} color={cssVar.brand.instagram} />,
  facebook: <IconBrandFacebook size={14} color={cssVar.brand.facebook} />,
  manual: <IconPencil size={14} />,
};

export function SocialAiPlanner({ approver, onDraftsCreated, onWritePost }: Props) {
  const { t } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);
  const [newExample, setNewExample] = useState('');
  const wasRunning = useRef(false);

  // Hours that brought the most reach on this account's own posts (same data as the Learning card).
  const { data: learning } = useQuery({ queryKey: ['social-learning'], queryFn: () => SocialService.learning() });
  const bestTimes = (learning?.bestHours ?? [])
    .slice(0, 3)
    .map((h) => `${String(h.hour).padStart(2, '0')}:00`)
    .sort();
  const { data: profile, isLoading } = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => SocialService.ai.profile(),
    // Poll while a plan is being written.
    refetchInterval: (q) => (q.state.data?.lastRun?.status === 'running' ? 3000 : false),
  });

  // Seed the form once the profile first loads.
  useEffect(() => {
    if (profile && !form) setForm(toForm(profile));
  }, [profile, form]);

  // Tell the page (and the user) when a run finishes.
  useEffect(() => {
    const status = profile?.lastRun?.status;
    if (status === 'running') {
      wasRunning.current = true;
      return;
    }
    if (wasRunning.current && status) {
      wasRunning.current = false;
      onDraftsCreated();
      notifications.show({
        color: status === 'done' ? 'green' : 'red',
        message:
          status === 'done'
            ? t('webMore.social.draftsWaiting', { n: profile?.lastRun?.created ?? 0 })
            : t('webMore.social.planningFailed', { reason: profile?.lastRun?.error }),
      });
    }
  }, [profile?.lastRun?.status, profile?.lastRun?.created, profile?.lastRun?.error, onDraftsCreated, t]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onAi = () => {
      queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
    };
    socket.on('social:ai:updated', onAi);
    return () => {
      socket.off('social:ai:updated', onAi);
    };
  }, [queryClient]);

  const setProfile = (p: ContentProfile) => queryClient.setQueryData(PROFILE_KEY, p);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });

  const plan = useMutation({
    mutationFn: () => SocialService.ai.plan({ days: 7 }),
    onSuccess: () => {
      // A fast run can finish before the first poll sees it running; announce it either way.
      wasRunning.current = true;
      queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
    },
    onError,
  });

  const save = useMutation({
    mutationFn: (f: FormState) => {
      const keepWeekly = (profile?.strategy.postingTimes || []).filter((pt) => pt.weekday !== undefined);
      const strategy: Partial<ContentStrategy> = {
        postsPerWeek: f.postsPerWeek,
        formats: f.formats,
        postingTimes: [...f.postingTimes.map((time) => ({ time })), ...keepWeekly],
        language: f.language,
        voiceNotes: f.voiceNotes,
        hashtags: f.hashtags,
        maxHashtags: f.maxHashtags,
        maxEmoji: f.maxEmoji,
      };
      const update: ContentProfileUpdate = {
        strategy,
        bannedPhrases: f.bannedPhrases,
        monthlyBudgetUsd: f.monthlyBudgetUsd,
        autoPlan: f.autoPlan,
      };
      return SocialService.ai.updateProfile(update);
    },
    onSuccess: (p) => {
      setProfile(p);
      setForm(toForm(p));
      notifications.show({ color: 'green', message: t('webMore.social.aiSettingsSaved') });
    },
    onError,
  });

  const addExample = useMutation({
    mutationFn: (text: string) => SocialService.ai.addVoiceExample(text),
    onSuccess: (p) => {
      setProfile(p);
      setNewExample('');
    },
    onError,
  });
  const removeExample = useMutation({
    mutationFn: (index: number) => SocialService.ai.removeVoiceExample(index),
    onSuccess: setProfile,
    onError,
  });
  const importVoice = useMutation({
    mutationFn: () => SocialService.ai.importVoice(),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
      notifications.show({
        color: r.errors.length && !r.added ? 'orange' : 'green',
        message: `${t('webMore.social.importedN', { n: r.added })}${r.errors.length ? ` — ${r.errors.join('; ')}` : ''}`,
      });
    },
    onError,
  });

  if (isLoading || !profile || !form) {
    return (
      <Group justify="center" h={200}>
        <Loader />
      </Group>
    );
  }

  const run = profile.lastRun;
  const running = run?.status === 'running';
  const spentPct = profile.monthlyBudgetUsd > 0
    ? Math.min(100, (profile.spentThisMonthUsd / profile.monthlyBudgetUsd) * 100)
    : 100;
  const budgetLeft = profile.monthlyBudgetUsd - profile.spentThisMonthUsd;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  return (
    <Stack gap="md" maw={980}>
      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start">
          <Box style={{ flex: 1 }}>
            <Title order={4}>{t('webMore.social.planTitle')}</Title>
            <Text size="sm" c="dimmed">
              {t('webMore.social.planHelp', { n: profile.strategy.postsPerWeek })}
            </Text>
          </Box>
          <Button
            leftSection={<IconSparkles size={16} />}
            loading={plan.isPending || running}
            disabled={budgetLeft <= 0 || profile.strategy.postsPerWeek === 0}
            onClick={() => plan.mutate()}
          >
            {running ? t('webMore.social.writingDrafts') : t('webMore.social.planWeek')}
          </Button>
        </Group>

        <Box mt="md">
          <Group justify="space-between" mb={4}>
            <Text size="xs" c="dimmed">
              {t('webMore.social.aiSpend')}
            </Text>
            <Text size="xs">
              {t('webMore.social.spentOf', {
                spent: creditSpent(profile.spentThisMonthUsd),
                budget: creditCap(profile.monthlyBudgetUsd),
              })}
            </Text>
          </Group>
          <Progress value={spentPct} color={spentPct >= 90 ? 'red' : spentPct >= 70 ? 'orange' : 'teal'} size="sm" />
        </Box>

        {run && run.status !== 'running' && (
          <Alert mt="md" color={run.status === 'done' ? 'teal' : 'red'} variant="light">
            <Text size="sm" fw={500}>
              {t('webMore.social.lastRun', { when: dayjs(run.finishedAt || run.startedAt).fromNow() })}{' '}
              {run.status === 'done'
                ? t('webMore.social.draftsSaved', { n: run.created ?? 0, total: run.requested })
                : t('webMore.social.runFailed', { reason: run.error })}
              {run.costUsd !== undefined && ` · ${t('webMore.social.cost', { cost: creditSpent(run.costUsd) })}`}
            </Text>
            {run.dropped && run.dropped.length > 0 && (
              <>
                <Text size="xs" mt={4} c="dimmed">
                  {t('webMore.social.thrownAway')}
                </Text>
                <List size="xs" spacing={2}>
                  {run.dropped.map((d, i) => (
                    <List.Item key={i}>
                      {profile.formats.find((f) => f.id === d.format)?.label ?? d.format}: {d.reason}
                    </List.Item>
                  ))}
                </List>
              </>
            )}
          </Alert>
        )}
      </Card>

      <PlannerHowItWorks profile={profile} />

      <SocialLearningCard formatLabels={Object.fromEntries(profile.formats.map((f) => [f.id, f.label]))} />

      <SocialOffersCard />

      <SocialCompetitorsCard />

      {onWritePost && <SocialIdeasCard onWritePost={onWritePost} />}

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" mb="sm">
          <Title order={4}>{t('webMore.social.strategyTitle')}</Title>
          {!approver && (
            <Badge color="gray" variant="light">
              {t('webMore.social.onlyOwner')}
            </Badge>
          )}
        </Group>
        <fieldset disabled={!approver} style={{ border: 0, padding: 0, margin: 0 }}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <NumberInput
              label={t('webMore.social.postsPerWeek')}
              min={0}
              max={14}
              value={form.postsPerWeek}
              onChange={(v) => set('postsPerWeek', Number(v) || 0)}
            />
            <TimeChips
              label={t('webMore.social.postingTimes')}
              description={t('webMore.social.postingTimesHelp')}
              value={form.postingTimes}
              onChange={(v) => set('postingTimes', v)}
              disabled={!approver}
            />
            {bestTimes.length > 0 && bestTimes.join() !== [...form.postingTimes].sort().join() && (
              <Alert color="info" variant="light" p="xs" style={{ gridColumn: '1 / -1' }}>
                <Group justify="space-between" gap="xs" wrap="wrap">
                  <Text size="sm">
                    {t('webMore.social.bestTimesHint', { times: bestTimes.map(to12h).join(', ') })}
                  </Text>
                  <Button
                    size="xs"
                    variant="light"
                    loading={save.isPending}
                    disabled={!approver}
                    onClick={() => {
                      const next = { ...form, postingTimes: bestTimes };
                      setForm(next);
                      save.mutate(next);
                    }}
                  >
                    {t('webMore.social.useBestTimes')}
                  </Button>
                </Group>
              </Alert>
            )}
            <MultiSelect
              label={t('webMore.social.postFormats')}
              description={t('webMore.social.postFormatsHelp')}
              data={profile.formats.map((f) => ({
                value: f.id,
                label: f.available ? f.label : `${f.label} (${t('webMore.social.needsData')})`,
              }))}
              value={form.formats}
              onChange={(v) => set('formats', v)}
              clearable
            />
            <Select
              label={t('webMore.social.contentLanguage')}
              description={t('webMore.social.languageHelp')}
              allowDeselect={false}
              data={[
                ...CONTENT_LANGUAGES.map((l) => ({ value: l.value, label: t(l.label) })),
                // An older free-text language stays selectable until changed.
                ...(form.language && !CONTENT_LANGUAGES.some((l) => l.value === form.language)
                  ? [{ value: form.language, label: form.language }]
                  : []),
              ]}
              value={form.language}
              onChange={(v) => v && set('language', v)}
            />
            <Textarea
              label={t('webMore.social.howYouTalk')}
              description={t('webMore.social.howYouTalkHelp')}
              autosize
              minRows={2}
              value={form.voiceNotes}
              onChange={(e) => set('voiceNotes', e.currentTarget.value)}
            />
            <TagsInput
              label={t('webMore.social.brandHashtags')}
              value={form.hashtags}
              onChange={(v) => set('hashtags', v)}
            />
            <TagsInput
              label={t('webMore.social.neverSay')}
              description={t('webMore.social.neverSayHelp')}
              value={form.bannedPhrases}
              onChange={(v) => set('bannedPhrases', v)}
            />
            <Group grow>
              <NumberInput
                label={t('webMore.social.maxHashtags')}
                min={0}
                max={30}
                value={form.maxHashtags}
                onChange={(v) => set('maxHashtags', Number(v) || 0)}
              />
              <NumberInput
                label={t('webMore.social.maxEmoji')}
                min={0}
                max={10}
                value={form.maxEmoji}
                onChange={(v) => set('maxEmoji', Number(v) || 0)}
              />
            </Group>
            <CreditCapInput
              label={t('webMore.social.monthlyBudget')}
              description={t('webMore.social.monthlyBudgetHelp')}
              usd={form.monthlyBudgetUsd}
              onUsdChange={(v) => set('monthlyBudgetUsd', v ?? 0)}
            />
          </SimpleGrid>
          <Switch
            mt="md"
            checked={form.autoPlan}
            onChange={(e) => set('autoPlan', e.currentTarget.checked)}
            label={t('webMore.social.autoPlan')}
            description={t('webMore.social.autoPlanHelp')}
          />
          {approver && (
            <Group justify="flex-end" mt="md">
              <Button variant="default" onClick={() => setForm(toForm(profile))}>
                {t('webMore.social.reset')}
              </Button>
              <Button loading={save.isPending} onClick={() => save.mutate(form)}>
                {t('app.save')}
              </Button>
            </Group>
          )}
        </fieldset>
      </Card>

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" mb={4}>
          <Box>
            <Title order={4}>{t('webMore.social.voiceExamples')}</Title>
            <Text size="sm" c="dimmed">
              {t('webMore.social.voiceExamplesHelp')}
            </Text>
          </Box>
          {approver && (
            <Button
              variant="light"
              size="xs"
              leftSection={<IconDownload size={14} />}
              loading={importVoice.isPending}
              onClick={() => importVoice.mutate()}
            >
              {t('webMore.social.importFb')}
            </Button>
          )}
        </Group>
        <Stack gap="xs" mt="sm">
          {profile.voiceExamples.length === 0 && (
            <Text size="sm" c="dimmed">
              {t('webMore.social.noExamples')}
            </Text>
          )}
          {profile.voiceExamples.map((ex, i) => (
            <Group key={`${i}-${ex.addedAt}`} wrap="nowrap" align="flex-start" gap="xs">
              <Box pt={3}>{SOURCE_ICON[ex.source]}</Box>
              <Text size="sm" style={{ flex: 1, whiteSpace: 'pre-wrap' }} lineClamp={3}>
                {ex.text}
              </Text>
              {approver && (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={t('webMore.social.removeExample')}
                  onClick={() => removeExample.mutate(i)}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              )}
            </Group>
          ))}
          {approver && (
            <Group align="flex-end" gap="xs">
              <Textarea
                style={{ flex: 1 }}
                autosize
                minRows={2}
                placeholder={t('webMore.social.examplePh')}
                value={newExample}
                onChange={(e) => setNewExample(e.currentTarget.value)}
              />
              <Button
                variant="default"
                disabled={newExample.trim().length < 20}
                loading={addExample.isPending}
                onClick={() => addExample.mutate(newExample)}
              >
                {t('app.add')}
              </Button>
            </Group>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
