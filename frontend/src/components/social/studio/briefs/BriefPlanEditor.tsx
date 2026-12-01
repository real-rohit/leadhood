'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  Divider,
  Group,
  Modal,
  MultiSelect,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlayerPlay } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { fetchAvatarOptions } from '@/components/video-studio/avatar/api';
import { STUDIO_AVATAR_OPTIONS_KEY, StudioProductSearch } from '@/components/social/studio/NewProjectDialog';
import { STUDIO_PROJECTS_KEY } from '@/components/social/studio/StudioShell';
import { STUDIO_ASPECTS, type StudioAspect, type StudioConfig } from '@/services/video-studio.service';
import {
  newBriefPlanDraft,
  STUDIO_BRIEF_ALL_DAYS,
  STUDIO_BRIEF_COUNT_MAX,
  STUDIO_BRIEF_COUNT_MIN,
  STUDIO_BRIEF_INSTRUCTIONS_MAX,
  STUDIO_BRIEF_LANGUAGES,
  STUDIO_BRIEF_NAME_MAX,
  STUDIO_BRIEF_PLAN_MODES,
  STUDIO_BRIEF_PLANS_KEY,
  STUDIO_BRIEF_SECONDS_MAX,
  STUDIO_BRIEF_SECONDS_MIN,
  STUDIO_BRIEF_TONES,
  STUDIO_MORNING_BRIEF_KEY,
  type StudioBriefLanguage,
  type StudioBriefPlanView,
  type StudioBriefPlan,
  type StudioBriefPlanMode,
  type StudioBriefTone,
  videoStudioBriefsService,
} from '@/services/video-studio-briefs.service';
import { BriefRecipientsPicker } from './BriefRecipientsPicker';
import { BriefWhoGetsWhat, resolveBriefPeople } from './BriefWhoGetsWhat';
import { useBriefRefs, type BriefDraft } from './useBriefRefs';

/** The focus picker takes this many products (the backend caps the list too). */
const BRIEF_MAX_FOCUS_PRODUCTS = 20;
const LENGTH_MARKS = [15, 30, 45, 60, 90, 120];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EVERYONE = '__everyone__';

function draftFromPlan(plan: StudioBriefPlan | null, userId: string | null, config: StudioConfig): BriefDraft {
  const base = newBriefPlanDraft(userId, config.settings) as BriefDraft;
  if (!plan) return base;
  return {
    name: plan.name ?? '',
    enabled: plan.enabled ?? true,
    recipients: {
      userIds: plan.recipients?.userIds ?? [],
      teamIds: plan.recipients?.teamIds ?? [],
      workGroupIds: plan.recipients?.workGroupIds ?? [],
    },
    time: plan.time || base.time,
    days: plan.days ?? base.days,
    count: plan.count ?? base.count,
    mode: plan.mode ?? base.mode,
    instructions: plan.instructions ?? '',
    focus: {
      productIds: plan.focus?.productIds ?? [],
      categoryIds: plan.focus?.categoryIds ?? [],
      offerIds: plan.focus?.offerIds ?? [],
      useIdeas: plan.focus?.useIdeas ?? false,
      useNewStock: plan.focus?.useNewStock ?? false,
    },
    tone: plan.tone ?? null,
    language: plan.language ?? base.language,
    targetSeconds: plan.targetSeconds ?? base.targetSeconds,
    aspect: plan.aspect ?? base.aspect,
    notify: plan.notify ?? true,
  };
}

/**
 * Create / edit / view one morning brief plan: every plan key, the recipients picker (owner /
 * admin), "who gets what" and "Run now". A member's plan always has only themself as recipient.
 */
export function BriefPlanEditor({
  opened,
  plan,
  canEdit,
  isAdmin,
  userId,
  config,
  onClose,
}: {
  opened: boolean;
  /** null = a new plan. */
  plan: StudioBriefPlanView | null;
  canEdit: boolean;
  isAdmin: boolean;
  userId: string | null;
  config: StudioConfig;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const refs = useBriefRefs({ isAdmin, focus: opened });
  const [draft, setDraft] = useState<BriefDraft>(() => draftFromPlan(plan, userId, config));
  const [savedId, setSavedId] = useState<string | null>(plan?.id ?? null);
  /** The last saved plan as the server sent it (its `members` are the people it reaches now). */
  const [savedView, setSavedView] = useState<StudioBriefPlanView | null>(plan);
  const [tried, setTried] = useState(false);
  const [runFor, setRunFor] = useState<string>(EVERYONE);

  useEffect(() => {
    if (!opened) return;
    setDraft(draftFromPlan(plan, userId, config));
    setSavedId(plan?.id ?? null);
    setSavedView(plan);
    setTried(false);
    setRunFor(EVERYONE);
  }, [opened, plan, userId, config]);

  const { data: avatarOptions } = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    enabled: opened,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const facelessOn = config.settings.faceless?.enabled === true;
  const avatarOn = avatarOptions?.enabled === true;
  const modeAllowed = (m: StudioBriefPlanMode) =>
    m === 'on_camera' || m === 'pure_ai' || ((m === 'faceless' || m === 'mixed') && facelessOn) || (m === 'avatar' && avatarOn);

  const set = <K extends keyof BriefDraft>(key: K, value: BriefDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setFocus = <K extends keyof BriefDraft['focus']>(key: K, value: BriefDraft['focus'][K]) =>
    setDraft((d) => ({ ...d, focus: { ...d.focus, [key]: value } }));

  const recipientCount =
    draft.recipients.userIds.length + draft.recipients.teamIds.length + draft.recipients.workGroupIds.length;
  const errors = {
    name: draft.name.trim() ? null : t('webStudioBriefs.editor.nameRequired'),
    recipients: recipientCount > 0 ? null : t('webStudioBriefs.editor.recipientsRequired'),
    days: draft.days.length > 0 ? null : t('webStudioBriefs.editor.daysRequired'),
    time: TIME_RE.test(draft.time) ? null : t('webStudioBriefs.editor.timeInvalid'),
  };
  const valid = !errors.name && !errors.recipients && !errors.days && !errors.time;

  // The server's resolved list while the recipients are the saved ones (it also knows work-group doers).
  const serverMembers = useMemo(() => {
    if (!savedView?.members) return null;
    const a = savedView.recipients;
    const b = draft.recipients;
    const same = (x: string[] = [], y: string[] = []) => x.length === y.length && x.every((id) => y.includes(id));
    return same(a?.userIds, b.userIds) && same(a?.teamIds, b.teamIds) && same(a?.workGroupIds, b.workGroupIds)
      ? savedView.members
      : null;
  }, [savedView, draft.recipients]);
  const people = useMemo(() => resolveBriefPeople(t, draft.recipients, refs), [t, draft.recipients, refs]);
  const runPeople = serverMembers
    ? serverMembers.map((m) => ({ id: m.userId, name: m.name || t('webStudioBriefs.preview.member') }))
    : people;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...draft,
        name: draft.name.trim(),
        instructions: draft.instructions.trim(),
        // A member's plan is always "only me" (the server checks it too).
        recipients: isAdmin ? draft.recipients : { userIds: userId ? [userId] : [], teamIds: [], workGroupIds: [] },
        days: [...new Set(draft.days)].sort((a, b) => a - b),
      };
      return savedId ? videoStudioBriefsService.updatePlan(savedId, body) : videoStudioBriefsService.createPlan(body);
    },
    onSuccess: (saved) => {
      if (saved?.id) {
        setSavedId(saved.id);
        setSavedView(saved);
      }
      void queryClient.invalidateQueries({ queryKey: STUDIO_BRIEF_PLANS_KEY });
      notifications.show({ color: 'success', message: t('webStudioBriefs.plans.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const run = useMutation({
    mutationFn: () => videoStudioBriefsService.runPlan(savedId as string, runFor === EVERYONE ? undefined : runFor),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_MORNING_BRIEF_KEY });
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      const n = typeof res?.made === 'number' ? res.made : null;
      notifications.show({
        color: 'success',
        message: n === null ? t('webStudioBriefs.run.started') : t('webStudioBriefs.run.done', { n }),
      });
      // Per-member notes in plain English from the server (already made, failed, no budget …).
      const notes = (res?.results ?? [])
        .filter((r) => r.note)
        .map((r) => {
          const name = runPeople.find((p) => p.id === r.userId)?.name ?? refs.memberName(r.userId);
          return name ? `${name}: ${r.note}` : (r.note as string);
        });
      if (notes.length) {
        notifications.show({ color: 'warning', autoClose: 12000, message: t('webStudioBriefs.run.notes', { list: notes.join('; ') }) });
      }
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const readOnly = !canEdit;
  const busy = save.isPending || run.isPending;
  const title = !plan && !savedId
    ? t('webStudioBriefs.editor.titleNew')
    : readOnly
      ? t('webStudioBriefs.editor.titleView')
      : t('webStudioBriefs.editor.titleEdit');

  return (
    <Modal opened={opened} onClose={onClose} title={title} size="xl" closeOnClickOutside={!busy}>
      <Stack gap="md">
        {readOnly && <Alert color="info" p="xs">{t('webStudioBriefs.editor.readOnlyNote')}</Alert>}

        <Group align="flex-end" gap="md" wrap="wrap">
          <TextInput
            label={t('webStudioBriefs.field.name')}
            placeholder={t('webStudioBriefs.field.namePh')}
            value={draft.name}
            maxLength={STUDIO_BRIEF_NAME_MAX}
            onChange={(e) => set('name', e.currentTarget.value)}
            error={tried ? errors.name : null}
            disabled={readOnly}
            style={{ flex: 1 }}
            miw={220}
          />
          <Switch
            label={t('webStudioBriefs.field.enabled')}
            checked={draft.enabled}
            onChange={(e) => set('enabled', e.currentTarget.checked)}
            disabled={readOnly}
            mb={8}
          />
        </Group>

        <BriefRecipientsPicker
          value={draft.recipients}
          onChange={(r) => set('recipients', r)}
          refs={refs}
          isAdmin={isAdmin}
          disabled={readOnly}
          error={tried ? errors.recipients : null}
        />

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <TextInput
            type="time"
            label={t('webStudioBriefs.field.time')}
            value={draft.time}
            onChange={(e) => set('time', e.currentTarget.value)}
            error={tried ? errors.time : null}
            disabled={readOnly}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('webStudioBriefs.field.count')}</Text>
            <SegmentedControl
              value={String(draft.count)}
              onChange={(v) => set('count', Number(v))}
              disabled={readOnly}
              data={Array.from({ length: STUDIO_BRIEF_COUNT_MAX - STUDIO_BRIEF_COUNT_MIN + 1 }, (_, i) => String(i + STUDIO_BRIEF_COUNT_MIN))}
            />
          </Stack>
        </SimpleGrid>

        <Stack gap={4}>
          <Text size="sm" fw={500}>{t('webStudioBriefs.field.days')}</Text>
          <Chip.Group multiple value={draft.days.map(String)} onChange={(v) => set('days', v.map(Number))}>
            <Group gap={6}>
              {STUDIO_BRIEF_ALL_DAYS.map((d) => (
                <Chip key={d} value={String(d)} size="xs" disabled={readOnly}>
                  {t(`webStudioBriefs.day.${d}` as Parameters<typeof t>[0])}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
          {tried && errors.days && <Text size="xs" c="danger">{errors.days}</Text>}
        </Stack>

        <Stack gap={4}>
          <Text size="sm" fw={500}>{t('webStudioBriefs.field.mode')}</Text>
          <SegmentedControl
            value={draft.mode}
            onChange={(v) => set('mode', v as StudioBriefPlanMode)}
            disabled={readOnly}
            data={STUDIO_BRIEF_PLAN_MODES.map((m) => ({
              value: m,
              label: m === 'mixed' ? t('webStudioBriefs.mode.mixed') : t(`webStudio.mode.${m}` as Parameters<typeof t>[0]),
              disabled: !modeAllowed(m) && draft.mode !== m,
            }))}
          />
          <Text size="xs" c="dimmed">
            {draft.mode === 'mixed'
              ? t('webStudioBriefs.mode.mixedHelp')
              : t(`webStudio.mode.${draft.mode}Help` as Parameters<typeof t>[0])}
            {(!facelessOn || !avatarOn) && ` ${t('webStudioBriefs.mode.notOn')}`}
          </Text>
        </Stack>

        <Textarea
          label={t('webStudioBriefs.field.instructions')}
          placeholder={t('webStudioBriefs.field.instructionsPh')}
          description={t('webStudioBriefs.field.instructionsCount', { n: draft.instructions.length, max: STUDIO_BRIEF_INSTRUCTIONS_MAX })}
          value={draft.instructions}
          maxLength={STUDIO_BRIEF_INSTRUCTIONS_MAX}
          onChange={(e) => set('instructions', e.currentTarget.value)}
          autosize
          minRows={3}
          maxRows={8}
          disabled={readOnly}
        />

        <Stack gap="xs">
          <Stack gap={0}>
            <Text size="sm" fw={500}>{t('webStudioBriefs.field.focus')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioBriefs.field.focusHelp')}</Text>
          </Stack>
          <StudioProductSearch
            value={draft.focus.productIds}
            onChange={(ids) => setFocus('productIds', ids)}
            max={BRIEF_MAX_FOCUS_PRODUCTS}
            label={t('webStudioBriefs.field.products')}
            description={t('webStudioBriefs.field.productsHelp', { n: draft.focus.productIds.length })}
            disabled={readOnly}
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <MultiSelect
              label={t('webStudioBriefs.field.categories')}
              placeholder={t('webStudioBriefs.field.pickPh')}
              data={refs.categoryOptions}
              value={draft.focus.categoryIds}
              onChange={(v) => setFocus('categoryIds', v)}
              searchable
              clearable
              disabled={readOnly}
            />
            <MultiSelect
              label={t('webStudioBriefs.field.offers')}
              placeholder={t('webStudioBriefs.field.pickPh')}
              data={refs.offerOptions}
              value={draft.focus.offerIds}
              onChange={(v) => setFocus('offerIds', v)}
              searchable
              clearable
              disabled={readOnly}
            />
          </SimpleGrid>
          <Checkbox
            label={t('webStudioBriefs.field.useIdeas')}
            checked={draft.focus.useIdeas}
            onChange={(e) => setFocus('useIdeas', e.currentTarget.checked)}
            disabled={readOnly}
          />
          <Checkbox
            label={t('webStudioBriefs.field.useNewStock')}
            checked={draft.focus.useNewStock}
            onChange={(e) => setFocus('useNewStock', e.currentTarget.checked)}
            disabled={readOnly}
          />
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <Select
            label={t('webStudioBriefs.field.tone')}
            value={draft.tone ?? ''}
            onChange={(v) => set('tone', v ? (v as StudioBriefTone) : null)}
            allowDeselect={false}
            disabled={readOnly}
            data={[
              { value: '', label: t('webStudioBriefs.tone.brand') },
              ...STUDIO_BRIEF_TONES.map((v) => ({ value: v, label: t(`webStudio.tone.${v}`) })),
            ]}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('webStudioBriefs.field.language')}</Text>
            <SegmentedControl
              value={draft.language}
              onChange={(v) => set('language', v as StudioBriefLanguage)}
              disabled={readOnly}
              data={STUDIO_BRIEF_LANGUAGES.map((v) => ({ value: v, label: t(`webStudio.lang.${v}`) }))}
            />
          </Stack>
        </SimpleGrid>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('webStudioBriefs.field.length', { n: draft.targetSeconds })}</Text>
            <Slider
              min={STUDIO_BRIEF_SECONDS_MIN}
              max={STUDIO_BRIEF_SECONDS_MAX}
              step={5}
              value={draft.targetSeconds}
              onChange={(v) => set('targetSeconds', v)}
              marks={LENGTH_MARKS.map((v) => ({ value: v, label: t('webStudio.unit.seconds', { n: v }) }))}
              disabled={readOnly}
              mb="md"
            />
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('webStudio.field.aspect')}</Text>
            <SegmentedControl
              value={draft.aspect}
              onChange={(v) => set('aspect', v as StudioAspect)}
              disabled={readOnly}
              data={STUDIO_ASPECTS.map((a) => ({ value: a, label: t(`webStudio.aspect.${a}`) }))}
            />
          </Stack>
        </SimpleGrid>

        <Switch
          label={t('webStudioBriefs.field.notify')}
          checked={draft.notify}
          onChange={(e) => set('notify', e.currentTarget.checked)}
          disabled={readOnly}
        />

        <BriefWhoGetsWhat draft={draft} refs={refs} serverMembers={serverMembers} />

        {canEdit && (
          <>
            <Divider />
            <Group align="flex-end" gap="sm" wrap="wrap">
              {isAdmin && (
                <Select
                  label={t('webStudioBriefs.run.who')}
                  value={runFor}
                  onChange={(v) => setRunFor(v ?? EVERYONE)}
                  allowDeselect={false}
                  disabled={!savedId || busy}
                  data={[
                    { value: EVERYONE, label: t('webStudioBriefs.run.everyone') },
                    ...runPeople.map((p) => ({ value: p.id, label: p.name })),
                  ]}
                  miw={220}
                />
              )}
              <Button
                variant="light"
                leftSection={<IconPlayerPlay size={16} />}
                disabled={!savedId || busy}
                loading={run.isPending}
                onClick={() => {
                  void askConfirm(t('webStudioBriefs.run.confirm')).then((ok) => ok && run.mutate());
                }}
              >
                {t('webStudioBriefs.run.button')}
              </Button>
              {!savedId && <Text size="xs" c="dimmed">{t('webStudioBriefs.run.saveFirst')}</Text>}
            </Group>
          </>
        )}

        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {readOnly ? t('webStudioBriefs.editor.close') : t('webStudio.action.cancel')}
          </Button>
          {canEdit && (
            <Button
              loading={save.isPending}
              disabled={run.isPending}
              onClick={() => {
                setTried(true);
                if (valid) save.mutate();
              }}
            >
              {t('webStudioBriefs.editor.save')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
