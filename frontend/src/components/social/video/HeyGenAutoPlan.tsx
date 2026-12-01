'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Chip,
  Group,
  Image,
  Loader,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { TimePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconPencil, IconSparkles, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { CAPTIONS_KEY, CaptionsService } from '@/services/videos.service';
import { captionStyleLabel } from './CaptionStyleCards';

type TopicSource = 'new_products' | 'tag' | 'topics' | 'offers';
type Language = 'hinglish' | 'hindi' | 'english';
type Aspect = '9:16' | '16:9' | '1:1';

type Plan = {
  id: string | null;
  enabled: boolean;
  days: number[];
  time: string;
  timezone: string | null;
  videosPerRun: number;
  topicSource: TopicSource;
  tag: string | null;
  topics: string[];
  lookId: string | null;
  voiceId: string | null;
  language: Language;
  seconds: number;
  aspect: Aspect;
  titlePrefix: string | null;
  instructions: string | null;
  approvalMode: 'approve' | 'auto';
  monthlyMaxVideos: number;
  lastRunAt: string | null;
  lastRunError: string | null;
};

type PlanResponse = {
  plan: Plan;
  orgTimezone: string;
  nextRunAt: string | null;
  usage: { madeThisMonth: number; pending: number; monthlyMaxVideos: number };
  maxPendingDrafts: number;
};

type DraftStatus = 'pending' | 'approved' | 'rejected' | 'made' | 'failed';
type Draft = {
  id: string;
  topicSource: TopicSource;
  topic: string;
  title: string;
  script: string;
  estimatedSeconds: number;
  unverifiedNumbers: string[];
  status: DraftStatus;
  error: string | null;
  videoStatus: 'queued' | 'rendering' | 'done' | 'failed' | null;
  videoError: string | null;
  createdAt: string;
  decidedAt: string | null;
};

type Options = {
  looks: Array<{ id: string; name: string; own: boolean; defaultVoiceId: string | null; previewImageUrl?: string | null }>;
  credits?: { unit: 'credits' | 'usd'; value: number | null } | null;
  usage?: { minutesThisMonth: number; monthlyMinuteCap: number | null };
  voices: Array<{ id: string; name: string; own: boolean; language: string | null }>;
};

const PLAN_KEY = ['heygen-plan'];
const DRAFTS_KEY = ['heygen-plan-drafts'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DRAFT_COLOR: Record<DraftStatus, string> = {
  pending: 'warning',
  approved: 'info',
  rejected: 'neutral',
  made: 'success',
  failed: 'danger',
};
const MAX_INSTRUCTIONS = 2000;

const errMsg = (e: unknown) => (e as Error)?.message || '';
/** Same pace as the server's estimate (2.5 words a second, at least 3 seconds). */
const estimateSeconds = (script: string) =>
  Math.max(3, Math.ceil(script.trim().split(/\s+/).filter(Boolean).length / 2.5));
const minutesOf = (seconds: number) => Math.round((seconds / 60) * 10) / 10;

/**
 * HeyGen auto video plan: on the chosen days the CRM writes avatar video scripts (from new
 * products, a tag, your topics or live offers, following your instructions). You approve each
 * draft, or in auto mode the video is made right away. Approved videos land in the library.
 */
/**
 * One read-only line: auto videos follow the Caption settings (one place to configure captions).
 * "Change" opens the Captions tab.
 */
function CaptionsLine({ onOpen }: { onOpen?: () => void }) {
  const { t } = useT();
  const { data } = useQuery({ queryKey: CAPTIONS_KEY, queryFn: () => CaptionsService.settings(), staleTime: 30_000 });
  if (!data) return null;
  const c = data.settings;
  const state = c.autoCaptions
    ? [
        t('webVideoPlan.captions.on'),
        t(captionStyleLabel(c.style)),
        t(c.position === 'bottom' ? 'webVideo.cap.position.bottom' : 'webVideo.cap.position.middle'),
        c.showLogo ? t('webVideoPlan.captions.logoOn') : t('webVideoPlan.captions.logoOff'),
      ].join(' · ')
    : t('webVideoPlan.captions.off');
  return (
    <div>
      <Group gap="xs" wrap="wrap">
        <Text size="sm">{t('webVideoPlan.captions.line', { state })}</Text>
        {onOpen && (
          <Anchor component="button" type="button" size="sm" onClick={onOpen}>
            {t('webVideoPlan.captions.change')}
          </Anchor>
        )}
      </Group>
      <Text size="xs" c="dimmed">{t('webVideoPlan.captions.help')}</Text>
    </div>
  );
}

export function HeyGenAutoPlan({ onOpenCaptions }: { onOpenCaptions?: () => void } = {}) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: PLAN_KEY,
    queryFn: () => api.get<PlanResponse>('heygen-videos/plan'),
  });
  const { data: options, error: optionsError } = useQuery({
    queryKey: ['heygen-options'],
    queryFn: () => api.get<Options>('heygen-videos/options'),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const { data: drafts } = useQuery({
    queryKey: DRAFTS_KEY,
    queryFn: () => api.get<Draft[]>('heygen-videos/plan/drafts', { limit: 40 }),
  });

  const [plan, setPlan] = useState<Plan | null>(null);
  // Unsaved edits: a refetch (after a run or the on/off switch) must not wipe them.
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (data?.plan && !dirty) setPlan(data.plan);
  }, [data?.plan, dirty]);
  const set = <K extends keyof Plan>(key: K, value: Plan[K]) => {
    setDirty(true);
    setPlan((p) => (p ? { ...p, [key]: value } : p));
  };
  const isPhone = useMediaQuery('(max-width: 36em)');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: PLAN_KEY });
    qc.invalidateQueries({ queryKey: DRAFTS_KEY });
  };
  const save = useMutation({
    // Only plan fields go to the API (ids, run times and counts are not accepted).
    mutationFn: (p: Plan) =>
      api.put<PlanResponse>('heygen-videos/plan', {
        enabled: p.enabled,
        days: p.days,
        time: p.time,
        timezone: p.timezone?.trim() || null,
        videosPerRun: p.videosPerRun,
        topicSource: p.topicSource,
        tag: p.tag?.trim() || null,
        topics: p.topics,
        lookId: p.lookId,
        voiceId: p.voiceId,
        language: p.language,
        seconds: p.seconds,
        aspect: p.aspect,
        titlePrefix: p.titlePrefix?.trim() || null,
        instructions: p.instructions?.trim() || null,
        approvalMode: 'approve',
        monthlyMaxVideos: Math.min(60, Math.max(1, Number(p.monthlyMaxVideos) || 1)),
      }),
    onSuccess: (fresh) => {
      setDirty(false);
      qc.setQueryData(PLAN_KEY, fresh);
      notifications.show({ color: 'success', message: t('webVideoPlan.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  // The on/off switch saves only itself, never half-typed edits.
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.put<PlanResponse>('heygen-videos/plan', { enabled }),
    onSuccess: (fresh) => {
      qc.setQueryData(PLAN_KEY, fresh);
      setPlan((p) => (p ? { ...p, enabled: fresh.plan.enabled } : p));
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  const runNow = useMutation({
    mutationFn: () => api.post<{ drafts: Draft[]; note: string | null }>('heygen-videos/plan/run-now'),
    onSuccess: (r) => {
      refresh();
      notifications.show({
        color: r.drafts.length ? 'success' : 'warning',
        message: r.drafts.length
          ? t('webVideoPlan.runNow.done', { n: r.drafts.length }) + (r.note ? ` ${r.note}` : '')
          : r.note || t('webVideoPlan.runNow.none'),
      });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const lookOptions = useMemo(
    () =>
      [
        { group: t('webVideoPlan.yourAvatars'), items: (options?.looks || []).filter((l) => l.own).map((l) => ({ value: l.id, label: l.name })) },
        { group: t('webVideoPlan.stockAvatars'), items: (options?.looks || []).filter((l) => !l.own).map((l) => ({ value: l.id, label: l.name })) },
      ].filter((g) => g.items.length),
    [options, t],
  );
  const voiceOptions = useMemo(
    () =>
      [
        { group: t('webVideoPlan.yourVoices'), items: (options?.voices || []).filter((v) => v.own).map((v) => ({ value: v.id, label: v.name })) },
        {
          group: t('webVideoPlan.stockVoices'),
          items: (options?.voices || [])
            .filter((v) => !v.own)
            .map((v) => ({ value: v.id, label: [v.name, v.language].filter(Boolean).join(' · ') })),
        },
      ].filter((g) => g.items.length),
    [options, t],
  );

  if (isLoading || (!plan && !error)) return <Loader size="sm" />;
  if (error || !data || !plan) {
    return (
      <Alert color="danger">
        <Text size="sm">{errMsg(error) || t('webVideoPlan.loadError')}</Text>
      </Alert>
    );
  }

  const isZone = (z?: string | null) => {
    if (!z) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: z });
      return true;
    } catch {
      return false;
    }
  };
  const typedZone = plan.timezone?.trim();
  const zone = isZone(typedZone) ? typedZone! : isZone(data.plan?.timezone) ? data.plan!.timezone! : data.orgTimezone;
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone });
  const pending = (drafts || []).filter((d) => d.status === 'pending' || d.status === 'failed' || d.status === 'approved');
  const decided = (drafts || []).filter((d) => d.status === 'made' || d.status === 'rejected');
  const lookGone = plan.lookId && options && !options.looks.some((l) => l.id === plan.lookId);
  const sourceHelp: Record<TopicSource, string> = {
    new_products: t('webVideoPlan.source.newProductsHelp'),
    tag: t('webVideoPlan.source.tagHelp'),
    topics: t('webVideoPlan.source.topicsHelp'),
    offers: t('webVideoPlan.source.offersHelp'),
  };

  return (
    <Stack gap="md">
      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <div style={{ flex: '1 1 260px' }}>
            <Title order={4}>{t('webVideoPlan.title')}</Title>
            <Text size="sm" c="dimmed">{t('webVideoPlan.subtitle')}</Text>
          </div>
          <Switch
            label={t('webVideoPlan.enabled')}
            checked={plan.enabled}
            disabled={save.isPending || toggle.isPending}
            onChange={(e) => {
              const enabled = e.currentTarget.checked;
              const prev = plan.enabled;
              setPlan((p) => (p ? { ...p, enabled } : p));
              // Put the switch back if the server refused (e.g. no avatar yet).
              toggle.mutate(enabled, { onError: () => setPlan((p) => (p ? { ...p, enabled: prev } : p)) });
            }}
          />
        </Group>

        <Group gap="xs" mt="xs" wrap="wrap">
          <Badge variant="light" color={plan.enabled ? 'success' : 'neutral'}>
            {plan.enabled && data.nextRunAt ? t('webVideoPlan.nextRun', { when: fmt(data.nextRunAt) }) : t('webVideoPlan.off')}
          </Badge>
          <Badge variant="light" color="info">
            {t('webVideoPlan.madeThisMonth', { made: data.usage.madeThisMonth, max: data.usage.monthlyMaxVideos })}
          </Badge>
          {data.usage.pending > 0 && (
            <Badge variant="light" color="warning">{t('webVideoPlan.waiting', { n: data.usage.pending })}</Badge>
          )}
        </Group>
        <Stack gap={2} mt="xs">
          <CaptionsLine onOpen={onOpenCaptions} />
        </Stack>
        {data.plan.lastRunError && (
          <Alert color="warning" p="xs" mt="xs">
            <Text size="sm">{t('webVideoPlan.lastRunNote', { note: data.plan.lastRunError })}</Text>
          </Alert>
        )}
        {optionsError && (
          <Alert color="warning" p="xs" mt="xs">
            <Text size="sm">{errMsg(optionsError) || t('webVideoPlan.heygenNotReady')}</Text>
            <Anchor component={Link} href="/dashboard/settings/organization/connected-apps" size="sm">
              {t('webVideoPlan.openConnectedApps')}
            </Anchor>
          </Alert>
        )}

        <Stack gap="sm" mt="md">
          <Text size="sm" fw={600}>{t('webVideoPlan.section.when')}</Text>
          <div>
            <Text size="sm" fw={500}>{t('webVideoPlan.days')}</Text>
            <Chip.Group multiple value={plan.days.map(String)} onChange={(v) => set('days', v.map(Number).sort())}>
              <Group gap={6} mt={6}>
                {DAY_KEYS.map((d, i) => (
                  <Chip key={d} value={String(i)} size="xs">
                    {t(`webVideoPlan.day.${d}` as any)}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          </div>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing="sm">
            <TimePicker
              format="12h"
              withDropdown
              label={t('webVideoPlan.time')}
              description={t('webVideoPlan.timeHelp', { zone })}
              value={plan.time}
              // The picker gives "HH:mm:ss"; the plan keeps "HH:mm".
              onChange={(v) => v && set('time', v.slice(0, 5))}
            />
            <TextInput
              label={t('webVideoPlan.timezone')}
              description={t('webVideoPlan.timezoneHelp')}
              placeholder={data.orgTimezone}
              value={plan.timezone || ''}
              onChange={(e) => set('timezone', e.currentTarget.value || null)}
            />
            <div>
              <Text size="sm" fw={500}>{t('webVideoPlan.videosPerRun')}</Text>
              <SegmentedControl
                mt={4}
                fullWidth
                value={String(plan.videosPerRun)}
                onChange={(v) => set('videosPerRun', Number(v))}
                data={['1', '2', '3']}
              />
            </div>
          </SimpleGrid>

          <Text size="sm" fw={600} mt="xs">{t('webVideoPlan.section.what')}</Text>
          <Select
            label={t('webVideoPlan.source')}
            description={sourceHelp[plan.topicSource]}
            allowDeselect={false}
            value={plan.topicSource}
            onChange={(v) => v && set('topicSource', v as TopicSource)}
            data={[
              { value: 'new_products', label: t('webVideoPlan.source.newProducts') },
              { value: 'tag', label: t('webVideoPlan.source.tag') },
              { value: 'topics', label: t('webVideoPlan.source.topics') },
              { value: 'offers', label: t('webVideoPlan.source.offers') },
            ]}
          />
          {plan.topicSource === 'tag' && (
            <TextInput
              label={t('webVideoPlan.tag')}
              placeholder={t('webVideoPlan.tagPh')}
              maxLength={80}
              value={plan.tag || ''}
              onChange={(e) => set('tag', e.currentTarget.value)}
            />
          )}
          {plan.topicSource === 'topics' && (
            <TagsInput
              label={t('webVideoPlan.topics')}
              description={t('webVideoPlan.topicsHelp')}
              placeholder={t('webVideoPlan.topicsPh')}
              value={plan.topics}
              onChange={(v) => set('topics', v)}
              maxTags={50}
              clearable
            />
          )}
          <Textarea
            label={t('webVideoPlan.instructions')}
            description={t('webVideoPlan.instructionsHelp')}
            placeholder={t('webVideoPlan.instructionsPh')}
            value={plan.instructions || ''}
            onChange={(e) => set('instructions', e.currentTarget.value)}
            maxLength={MAX_INSTRUCTIONS}
            autosize
            minRows={3}
            maxRows={10}
          />
          <Text size="xs" c="dimmed" ta="right" mt={-6}>
            {t('webVideoPlan.charsLeft', { n: MAX_INSTRUCTIONS - (plan.instructions || '').length })}
          </Text>

          <Text size="sm" fw={600} mt="xs">{t('webVideoPlan.section.how')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label={t('webVideoPlan.avatar')}
              placeholder={t('webVideoPlan.pickAvatar')}
              data={lookOptions}
              value={plan.lookId}
              onChange={(v) => set('lookId', v)}
              searchable
              error={lookGone ? t('webVideoPlan.avatarGone') : undefined}
            />
            <Select
              label={t('webVideoPlan.voice')}
              placeholder={t('webVideoPlan.defaultVoice')}
              data={voiceOptions}
              value={plan.voiceId}
              onChange={(v) => set('voiceId', v)}
              searchable
              clearable
            />
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <div>
              <Text size="sm" fw={500}>{t('webVideoPlan.language')}</Text>
              <SegmentedControl
                mt={4}
                fullWidth
                size="xs"
                value={plan.language}
                onChange={(v) => set('language', v as Language)}
                data={[
                  { value: 'hinglish', label: t('webVideoPlan.lang.hinglish') },
                  { value: 'hindi', label: t('webVideoPlan.lang.hindi') },
                  { value: 'english', label: t('webVideoPlan.lang.english') },
                ]}
              />
            </div>
            <div>
              <Text size="sm" fw={500}>{t('webVideoPlan.length')}</Text>
              <SegmentedControl
                mt={4}
                fullWidth
                size="xs"
                value={String(plan.seconds)}
                onChange={(v) => set('seconds', Number(v))}
                data={[15, 30, 60].map((n) => ({ value: String(n), label: t('webVideoPlan.secs', { n }) }))}
              />
            </div>
            <div>
              <Text size="sm" fw={500}>{t('webVideoPlan.aspect')}</Text>
              <SegmentedControl
                mt={4}
                fullWidth
                size="xs"
                value={plan.aspect}
                onChange={(v) => set('aspect', v as Aspect)}
                data={[
                  { value: '9:16', label: t('webVideoPlan.aspect.reel') },
                  { value: '16:9', label: t('webVideoPlan.aspect.wide') },
                  { value: '1:1', label: t('webVideoPlan.aspect.square') },
                ]}
              />
            </div>
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label={t('webVideoPlan.titlePrefix')}
              description={t('webVideoPlan.titlePrefixHelp')}
              maxLength={40}
              value={plan.titlePrefix || ''}
              onChange={(e) => set('titlePrefix', e.currentTarget.value)}
            />
            <NumberInput
              label={t('webVideoPlan.monthlyMax')}
              description={t('webVideoPlan.monthlyMaxHelp')}
              min={1}
              max={60}
              allowDecimal={false}
              clampBehavior="blur"
              value={plan.monthlyMaxVideos ?? ''}
              onChange={(v) => set('monthlyMaxVideos', (v === '' ? undefined : Number(v)) as number)}
            />
          </SimpleGrid>
          <Alert color="info" variant="light" p="xs">
            <Text size="sm">{t('webVideoPlan.mode.alwaysApprove')}</Text>
          </Alert>
          <Group justify="flex-end" gap="sm" wrap="wrap">
            <Button variant="light" leftSection={<IconSparkles size={16} />} loading={runNow.isPending || save.isPending}
              disabled={!plan.id}
              onClick={async () => {
                // Drafts follow what is on screen: save unsaved edits first.
                if (dirty) {
                  try {
                    await save.mutateAsync(plan);
                  } catch {
                    return;
                  }
                }
                runNow.mutate();
              }}
            >
              {t('webVideoPlan.runNow')}
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate(plan)}>
              {t('webVideoPlan.save')}
            </Button>
          </Group>
          <Text size="xs" c="dimmed" ta="right">{t('webVideoPlan.runNowHelp')}</Text>
        </Stack>
      </Card>

      <Card withBorder radius="md" p="md">
        <Title order={5}>{t('webVideoPlan.drafts.title')}</Title>
        <Text size="sm" c="dimmed">{t('webVideoPlan.drafts.subtitle')}</Text>
        <Stack gap="sm" mt="sm">
          {pending.length === 0 && <Text size="sm" c="dimmed">{t('webVideoPlan.drafts.empty')}</Text>}
          {pending.map((d) => (
            <DraftCard
              key={d.id}
              draft={d}
              onDone={refresh}
              look={options?.looks.find((l) => l.id === data?.plan.lookId) ?? null}
              credits={options?.credits ?? null}
              minuteUsage={options?.usage ?? null}
            />
          ))}
        </Stack>
      </Card>

      {decided.length > 0 && (
        <Card withBorder radius="md" p="md">
          <Title order={5}>{t('webVideoPlan.recent.title')}</Title>
          <Stack gap={6} mt="sm">
            {decided.map((d) => (
              <Group key={d.id} justify="space-between" wrap="wrap" gap="xs">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <Text size="sm" fw={500} truncate>{d.title}</Text>
                  <Text size="xs" c="dimmed">{fmt(d.decidedAt || d.createdAt)}</Text>
                </div>
                <Group gap={6}>
                  <Badge variant="light" color={DRAFT_COLOR[d.status]}>{t(`webVideoPlan.status.${d.status}` as any)}</Badge>
                  {d.status === 'made' && d.videoStatus && (
                    <Badge variant="outline" color={d.videoStatus === 'done' ? 'success' : d.videoStatus === 'failed' ? 'danger' : 'info'}>
                      {t(`webVideoPlan.video.${d.videoStatus}` as any)}
                    </Badge>
                  )}
                </Group>
                {d.videoStatus === 'failed' && d.videoError && (
                  <Text size="xs" c="danger" w="100%">{d.videoError}</Text>
                )}
              </Group>
            ))}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

function DraftCard({
  draft,
  onDone,
  look,
  credits,
  minuteUsage,
}: {
  draft: Draft;
  onDone: () => void;
  look: Options['looks'][number] | null;
  credits: Options['credits'] | null;
  minuteUsage: Options['usage'] | null;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(draft.title);
  const [script, setScript] = useState(draft.script);
  useEffect(() => {
    setTitle(draft.title);
    setScript(draft.script);
  }, [draft.title, draft.script]);

  const busy = draft.status === 'approved';
  const seconds = estimateSeconds(script);
  const minutes = minutesOf(seconds);
  // Keep warning about a flagged number only while it is still in the script.
  const unverified = draft.unverifiedNumbers.filter((n) => script.toLowerCase().includes(n.toLowerCase()));

  const approve = useMutation({
    mutationFn: () =>
      api.post(`heygen-videos/plan/drafts/${draft.id}/approve`, {
        ...(title.trim() !== draft.title ? { title: title.trim() } : {}),
        ...(script.trim() !== draft.script ? { script: script.trim() } : {}),
      }),
    onSuccess: () => {
      onDone();
      qc.invalidateQueries({ queryKey: ['marketing-videos'] });
      qc.invalidateQueries({ queryKey: ['heygen-options'] });
      notifications.show({ color: 'success', message: t('webVideoPlan.draft.started') });
    },
    onError: (e) => {
      onDone();
      notifications.show({ color: 'danger', message: errMsg(e) });
    },
  });
  const reject = useMutation({
    mutationFn: () => api.post(`heygen-videos/plan/drafts/${draft.id}/reject`),
    onSuccess: () => onDone(),
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  return (
    <Card withBorder radius="sm" p="sm">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <Group gap={6} wrap="wrap">
            <Badge variant="light" color={DRAFT_COLOR[draft.status]}>{t(`webVideoPlan.status.${draft.status}` as any)}</Badge>
            <Badge variant="outline" color="neutral">{t(`webVideoPlan.topicKind.${draft.topicSource}` as any)}</Badge>
            <Text size="xs" c="dimmed" truncate>{draft.topic}</Text>
          </Group>
          {!editing && <Text size="sm" fw={600} mt={4}>{title}</Text>}
        </div>
        {!editing && !busy && (
          <Button size="xs" variant="subtle" leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)}>
            {t('webVideoPlan.draft.edit')}
          </Button>
        )}
      </Group>
      <Group gap="sm" mt="xs" wrap="nowrap" align="center">
        {look?.previewImageUrl ? (
          <Image src={look.previewImageUrl} w={56} h={56} radius="md" fit="cover" alt="" />
        ) : (
          <Box w={56} h={56} style={{ borderRadius: 8, background: 'var(--mantine-color-default-hover)' }} />
        )}
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Text size="xs" c="dimmed" truncate>
            {t('webVideoPlan.draft.avatar', { name: look?.name || t('webVideoPlan.draft.noAvatar') })}
          </Text>
          <Text size="xs">
            {t('webVideoPlan.draft.length', { seconds, minutes })}
            {minuteUsage?.monthlyMinuteCap != null &&
              ` · ${t('webVideoPlan.draft.minutesLeft', { left: Math.max(0, Math.round((minuteUsage.monthlyMinuteCap - minuteUsage.minutesThisMonth) * 10) / 10) })}`}
          </Text>
          {credits?.value != null && (
            <Text size="xs" c="dimmed">
              {t('webVideoPlan.draft.creditsLeft', { value: credits.unit === 'usd' ? `$${credits.value}` : String(credits.value) })}
            </Text>
          )}
        </Stack>
      </Group>
      {editing ? (
        <Stack gap="xs" mt="xs">
          <TextInput label={t('webVideoPlan.draft.videoTitle')} value={title} maxLength={120} onChange={(e) => setTitle(e.currentTarget.value)} />
          <Textarea
            label={t('webVideoPlan.draft.script')}
            value={script}
            onChange={(e) => setScript(e.currentTarget.value)}
            maxLength={5000}
            autosize
            minRows={4}
          />
        </Stack>
      ) : (
        <Text size="sm" mt="xs" style={{ whiteSpace: 'pre-wrap' }}>{script}</Text>
      )}
      {unverified.length > 0 && (
        <Alert color="warning" p="xs" mt="xs">
          <Text size="sm">{t('webVideoPlan.draft.unverified', { numbers: unverified.join(', ') })}</Text>
        </Alert>
      )}
      {draft.status === 'failed' && draft.error && (
        <Alert color="danger" p="xs" mt="xs">
          <Text size="sm">{t('webVideoPlan.draft.failed', { error: draft.error })}</Text>
        </Alert>
      )}
      {busy ? (
        <Group gap="xs" mt="sm">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">{t('webVideoPlan.draft.starting')}</Text>
        </Group>
      ) : (
        <Group justify="flex-end" gap="sm" mt="sm" wrap="wrap">
          <Button
            variant="light"
            color="danger"
            leftSection={<IconX size={16} />}
            loading={reject.isPending}
            disabled={approve.isPending}
            onClick={() => reject.mutate()}
          >
            {t('webVideoPlan.draft.reject')}
          </Button>
          <Button
            leftSection={<IconCheck size={16} />}
            loading={approve.isPending}
            disabled={reject.isPending || !script.trim()}
            onClick={() => approve.mutate()}
          >
            {draft.status === 'failed'
              ? t('webVideoPlan.draft.tryAgain', { minutes })
              : t('webVideoPlan.draft.approve', { minutes })}
          </Button>
        </Group>
      )}
    </Card>
  );
}
