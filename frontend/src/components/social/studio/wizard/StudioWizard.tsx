'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Group, Modal, Stack, Text, ThemeIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconConfetti } from '@tabler/icons-react';
import Link from 'next/link';
import { useT } from '@/i18n/app';
import { askConfirm } from '@/components/common/ConfirmHost';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  studioBuildOf,
  studioProjectPipeline,
  videoStudioService,
  type StudioAspect,
  type StudioAvatarClipStatus,
  type StudioConfig,
  type StudioProject,
  type StudioProjectDetail,
  type StudioStep,
} from '@/services/video-studio.service';
import { videoStudioReviewService } from '@/services/video-studio-review.service';
import { studioLibraryService } from '@/services/video-studio-library.service';
import { RecordStep } from '../steps/RecordStep';
import { VoiceStep } from '../steps/VoiceStep';
import { AvatarStep } from '../steps/AvatarStep';
import { EditStep } from '../steps/EditStep';
import { AiEditPanel } from '../process/AiEditPanel';
import { EditQualityPicker, projectEditQuality } from '../process/EditQualityPicker';
import { BrandingPick } from '../process/BrandingPick';
import { PublishPanel } from '../process/PublishPanel';
import { CaptionWordFix } from '../trust/CaptionWordFix';
import { WhatsappShareCard } from '../trust/WhatsappShareCard';
import { StudioSoundStep } from '../build/StudioBuildCard';
import { StudioScriptStep } from '../storyboard/StudioScriptStep';
import { costToConfirm, confirmAmount } from '../process/process.util';
import { StudioQaCard } from '../review/QaCard';
import { latestVersion } from '../review/review.utils';
import { StudioIssueCards, loose, type StudioIssueActions } from './StudioErrorCard';
import { WizardFrame, type WizardNext, type WizardStripItem } from './WizardFrame';
import { WizardPreview } from './WizardPreview';
import { EditLevelPanel, HeardScriptPanel, StudioSkillPick, UploadVideoPanel } from './UploadSteps';
import { AvatarPickPanel, AvatarPreviewPanel, ListenPanel, PasteScriptPanel, startFullAvatarClip } from './AvatarSteps';
import { FaceLookCard } from './FaceLookCard';
import { StudioBackgroundCard } from '../background/StudioBackgroundCard';
import {
  AboutForm,
  CostPanel,
  DecoratePanel,
  EnginePanel,
  MethodPicker,
  PrecheckPanel,
  ScenesPanel,
  engineOfTool,
  toolForEngine,
  type AboutValue,
  type PrecheckState,
  type WizardEngine,
} from './WizardSteps';
import {
  WIZARD_METHOD_INFO,
  editLevelOf,
  markVisited,
  savedAvatarPick,
  detectScriptLanguageCode,
  scriptFromPasted,
  scriptText,
  splitPastedBrief,
  rememberMethod,
  visitedSteps,
  wizardCurrentStep,
  wizardIssues,
  wizardLanguageOf,
  wizardMethodOf,
  wizardPresentOf,
  wizardStepDone,
  wizardStepHasError,
  wizardStepKey,
  wizardStepsFor,
  type WizardEditLevel,
  type WizardMethod,
  type WizardStep,
} from './wizard.util';

/** The presenter clip is still being made (the same states the preview panel polls on). */
const AVATAR_CLIP_BUSY: StudioAvatarClipStatus['status'][] = ['queued', 'voicing', 'rendering', 'waiting', 'saving'];
const PRECHECK_KEY = (id: string) => `studio.wizard.precheck.${id}`;


/** A pasted text still holds a brief's directions (Scene, SFX…): saved again, they leave the script. */
function hasDirections(text: string): boolean {
  return !!splitPastedBrief(text).directions;
}

/**
 * Saves a pasted script: only the spoken words become lines; a brief's directions (Scene, SFX,
 * Transition, "create a 30-second video…") become the video's instructions, which guide the scenes.
 */
async function savePastedScript(project: StudioProject, text: string, language: string): Promise<void> {
  await videoStudioService.updateProject(project.id, { script: scriptFromPasted(text, language, project.script), language });
  const { directions } = splitPastedBrief(text);
  if (!directions) return;
  const had = (project.source?.instructions ?? '').trim();
  if (had.includes(directions.slice(0, 200))) return;
  await studioLibraryService.setBrief(project.id, { instructions: (had ? `${had}\n${directions}` : directions).slice(0, 2000) });
}

/**
 * The step-by-step flow of one Studio video (owner's canvas): way → topic → script → scenes →
 * who makes the AI clips → record / avatar / voice → cost → AI edit → style → check → post. The
 * existing step screens do the heavy work inside; every step shows its own error cards from the
 * project's `issues` (the same list the AI Employee reads), and one primary button says what
 * comes next. The chat stays one click away for fine-tuning.
 */
export function StudioWizard({
  detail,
  config,
  onChanged,
  onAsk,
  askName,
  topRight,
  height,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
  /** Open the chat with the AI Employee (optionally with a prefilled message). */
  onAsk: (prefill?: string) => void;
  askName: string;
  topRight?: React.ReactNode;
  height?: number | null;
}) {
  const { t } = useT();
  const tk = loose(t);
  const { cost } = useCreditText();
  const { project } = detail;
  const id = project.id;
  const build = studioBuildOf(project);
  const pipeline = studioProjectPipeline(project);

  const [method, setMethod] = useState<WizardMethod>(() => wizardMethodOf(detail));
  const present = wizardPresentOf(detail, method);
  // The steps follow the way picked (each way has its own), at once when it changes.
  const steps = wizardStepsFor(method);
  const [, setPickTick] = useState(0);
  const [visited, setVisited] = useState(() => visitedSteps(id));
  const visit = (s: WizardStep) => {
    markVisited(id, s);
    setVisited(visitedSteps(id));
    void videoStudioService.trackEvent('step_done', { projectId: id, step: s });
  };
  const current = wizardCurrentStep(detail, present, visited);
  const [active, setActive] = useState<WizardStep>(current);
  const lastCurrent = useRef(current);
  useEffect(() => {
    if (lastCurrent.current !== current) {
      // Follow the video forward only where the server moves it (AI edit running → done → style,
      // check, post), never backwards and never past a step the person has not seen yet (a
      // default voice must not skip the Voice step).
      const followable: WizardStep[] = ['ai', 'decorate', 'check', 'post'];
      if (followable.includes(current) && steps.indexOf(current) > steps.indexOf(lastCurrent.current)) setActive(current);
      lastCurrent.current = current;
    }
  }, [current, steps]);
  const go = (s: WizardStep) => setActive(s);
  // FR-31 analytics: which step the person opened (the Super Admin funnel).
  useEffect(() => {
    void videoStudioService.trackEvent('step_opened', { projectId: id, step: active });
  }, [id, active]);
  // A step this way does not have (the way changed): show the step the video waits on.
  const shown = steps.includes(active) ? active : steps.includes(current) ? current : steps[0];
  const idx = steps.indexOf(shown);
  const reachIdx = Math.max(0, steps.indexOf(current));

  // ---- data the steps share ----
  const approved = !!project.script?.lines?.length && project.status !== 'draft';
  const hasSource = pipeline === 'faceless' || detail.takes.length > 0;
  const editLevel = editLevelOf(project.settings);
  const estimateQuery = useQuery({
    queryKey: ['video-studio', 'estimate', id, project.status, detail.takes.length, project.script?.brollSlots?.map((s) => s.kind).join(','), build.sceneTool, editLevel, projectEditQuality(project.settings)],
    queryFn: () => videoStudioService.estimate(id),
    enabled: approved && (hasSource || active === 'scenes' || active === 'cost') && !((present === 'upload' || present === 'avatar' || present === 'record') && !editLevel),
    retry: false,
    staleTime: 20_000,
  });
  const estimate = estimateQuery.data;
  const toolsQuery = useQuery({
    queryKey: ['video-studio', 'generate-tools', 'wizard', id],
    queryFn: () => videoStudioService.generateTools({ projectId: id }),
    enabled: active === 'engine' || active === 'ai',
    staleTime: 60_000,
    retry: false,
  });
  const tools = toolsQuery.data?.tools ?? [];
  const reviewVersions = useQuery({
    queryKey: ['video-studio', 'wizard-versions', id, project.videoId],
    queryFn: () => videoStudioReviewService.listVersions(id),
    enabled: active === 'check' || active === 'post',
    retry: false,
  });
  const versions = reviewVersions.data?.versions ?? [];
  const latest = latestVersion(versions);
  // Approved: the newest version is approved and nothing was edited after it.
  const isApproved = !!latest && (latest.status === 'approved' || reviewVersions.data?.approvedVersion === latest.number) && !reviewVersions.data?.unsaved;

  // ---- step-local choices ----
  // Avatar videos: the pasted script (null = what the project has) and a language picked by hand.
  const [paste, setPaste] = useState<string | null>(null);
  const [about, setAbout] = useState<AboutValue>(() => ({
    // A video that already has a script opens on "I have a script" with that script in the box.
    mode: project.script?.lines?.length ? 'paste' : 'write',
    script: '',
    topic: project.source?.topic || project.title || '',
    productId: project.source?.productIds?.[0] ?? null,
    offer: '',
    seconds: project.source?.targetSeconds ?? config.settings.targetSeconds ?? 30,
    language: wizardLanguageOf(project.language),
    aspect: project.aspect,
  }));
  const [engine, setEngine] = useState<WizardEngine>(() => engineOfTool(build.sceneTool));
  const [pre, setPre] = useState<PrecheckState>(() => {
    try {
      return { upright: false, mic: false, lang: false, ...JSON.parse(localStorage.getItem(PRECHECK_KEY(id)) || '{}') };
    } catch {
      return { upright: false, mic: false, lang: false };
    }
  });
  const savePre = (v: PrecheckState) => {
    setPre(v);
    try {
      localStorage.setItem(PRECHECK_KEY(id), JSON.stringify(v));
    } catch {
      // ignore
    }
  };
  // Record mode: the 3 checks gate the recorder (a video with takes skips them).
  const checksDone = (pre.upright && pre.mic && pre.lang) || detail.takes.length > 0;
  // "Record now" / "Upload a video" on the No take yet card, handed to the Record step.
  const [recordCmd, setRecordCmd] = useState<{ kind: 'record' | 'upload'; n: number } | null>(null);
  // Upload needs no checks: the card's Upload opens the Record step's file picker straight away.
  const [skipChecks, setSkipChecks] = useState(false);
  const precheckRef = useRef<HTMLDivElement>(null);
  const recordCommand = (kind: 'record' | 'upload') => {
    if (present !== 'record') {
      go('present');
      return;
    }
    if (kind === 'record' && !checksDone) {
      // The button says "Do the 3 checks first"; take the person to them.
      go('present');
      requestAnimationFrame(() => precheckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      return;
    }
    if (kind === 'upload') setSkipChecks(true);
    go('present');
    setRecordCmd((c) => ({ kind, n: (c?.n ?? 0) + 1 }));
  };
  const [editorOpen, setEditorOpen] = useState(false);
  const [scriptFull, setScriptFull] = useState(false);
  const [busyFix, setBusyFix] = useState<string | null>(null);

  // ---- server calls ----
  const fail = (e: unknown) => notifications.show({ color: 'danger', message: (e as Error)?.message || String(e) });
  const setBuild = useMutation({
    mutationFn: (m: WizardMethod) => videoStudioService.setProjectBuild(id, { preset: WIZARD_METHOD_INFO[m].preset }),
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const write = useMutation({
    mutationFn: () =>
      videoStudioService.generateScript(id, {
        ...project.source,
        topic: about.topic.trim() || project.source?.topic || null,
        productIds: about.productId ? [about.productId] : project.source?.productIds ?? [],
        targetSeconds: about.seconds,
        ...(about.offer.trim() ? { brief: `${project.source?.brief ?? ''}\nOffer to mention: ${about.offer.trim()}`.trim() } : {}),
      }),
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const saveAbout = async () => {
    const lang = wizardLanguageOf(project.language);
    const patch: { language?: string; aspect?: typeof about.aspect } = {};
    if (about.language !== lang) patch.language = about.language;
    if (about.aspect !== project.aspect && !detail.takes.length) patch.aspect = about.aspect;
    if (Object.keys(patch).length) await videoStudioService.updateProject(id, patch);
    const topicChanged = (about.topic.trim() && about.topic.trim() !== (project.source?.topic || '').trim()) || !!about.offer.trim();
    // A new topic or language before the script is approved: write the script again.
    if (!approved && (topicChanged || patch.language || !project.script?.lines?.length)) await write.mutateAsync();
    onChanged();
  };
  const approve = useMutation({ mutationFn: () => videoStudioService.approveScript(id), onError: fail });
  const saveTool = useMutation({
    mutationFn: (toolId: string) => videoStudioService.setProjectBuild(id, { sceneTool: toolId }),
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const run = useMutation({
    mutationFn: async (input: { fromStep?: StudioStep; usd?: number }) => {
      try {
        return await videoStudioService.process(id, { ...(input.fromStep ? { fromStep: input.fromStep } : {}), ...(input.usd ? { confirmCostUsd: input.usd } : {}) });
      } catch (e) {
        const need = costToConfirm(e);
        if (need === null) throw e;
        const ok = await askConfirm(t('webStudioWizard.cost.yes', { cost: cost(need) }));
        if (!ok) return null;
        return videoStudioService.process(id, { ...(input.fromStep ? { fromStep: input.fromStep } : {}), confirmCostUsd: need });
      }
    },
    onSuccess: (r) => {
      if (r) notifications.show({ color: 'success', message: t('webStudioWizard.cost.started') });
      onChanged();
    },
    onError: fail,
  });
  const listen = useMutation({
    mutationFn: () => videoStudioService.listen(id),
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const [picking, setPicking] = useState<WizardEditLevel | null>(null);
  const setLevel = useMutation({
    mutationFn: (level: WizardEditLevel) => {
      setPicking(level);
      return videoStudioService.setEditLevel(id, level);
    },
    onSuccess: () => onChanged(),
    onError: fail,
    onSettled: () => setPicking(null),
  });
  const renderPreview = useMutation({
    mutationFn: () => videoStudioService.render(id, 'preview'),
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const approveVideo = useMutation({
    mutationFn: async () => {
      // Approve the newest version; a fresh edit (or no version yet) is saved as one first.
      const v = latest && !reviewVersions.data?.unsaved ? latest : await videoStudioReviewService.saveVersion(id, {});
      return videoStudioReviewService.approveVersion(v.id);
    },
    onSuccess: () => {
      void reviewVersions.refetch();
      visit('check');
      onChanged();
    },
    onError: fail,
  });

  const withBusy = (key: string, job: () => Promise<unknown>) => {
    setBusyFix(key);
    job()
      .then(() => onChanged())
      .catch(fail)
      .finally(() => setBusyFix(null));
  };
  const remake = async (slotId: string) => {
    try {
      await videoStudioService.regenerateBroll(id, slotId, {});
    } catch (e) {
      const need = costToConfirm(e);
      if (need === null) throw e;
      if (!(await askConfirm(t('webStudioWizard.cost.yes', { cost: cost(need) })))) return;
      await videoStudioService.regenerateBroll(id, slotId, { confirmCostUsd: need });
    }
  };
  const actions: StudioIssueActions = {
    busy: busyFix,
    rerun: (fromStep) => run.mutate({ fromStep: fromStep as StudioStep | undefined, usd: confirmAmount(estimate) || undefined }),
    setLanguage: (lang) =>
      withBusy('setLanguage', async () => {
        await videoStudioService.updateProject(id, { language: lang });
        await run.mutateAsync({ fromStep: 'transcribe' });
      }),
    playTake: (takeId) => withBusy('playTake', async () => window.open(await videoStudioService.takeUrl(takeId), '_blank', 'noopener')),
    deleteTake: (takeId) => withBusy('recordAgain', () => videoStudioService.deleteTake(takeId)),
    keepTake: (takeId, what) => withBusy('keep', () => videoStudioService.keepTake(takeId, what)),
    remakeScene: (slotId) => withBusy('remake', () => remake(slotId)),
    productPhoto: (slotId) => withBusy('productPhoto', () => videoStudioService.swapBroll(id, slotId, { kind: 'product_photo' })),
    useVentaiq: (slotId) =>
      withBusy('useVentaiq', async () => {
        // A Leadhood-made clip: the Good quality tier (Smart Mix when Good is off).
        const list = toolsQuery.data?.tools ?? (await videoStudioService.generateTools({ projectId: id })).tools;
        const tier = toolForEngine('good', list) ?? toolForEngine('smart_mix', list);
        if (tier) await videoStudioService.setProjectBuild(id, { sceneTool: tier });
        if (slotId) await remake(slotId);
      }),
    render: () => renderPreview.mutate(),
    goStep: go,
    record: () => recordCommand('record'),
    upload: () => recordCommand('upload'),
    recordNeedsChecks: present === 'record' && !checksDone,
    ask: (prefill) => onAsk(prefill),
    refresh: onChanged,
  };

  // ---- the strip ----
  const stepLabel = (s: WizardStep) => tk(`webStudioWizard.step.${wizardStepKey(s, present)}`);
  const strip: WizardStripItem[] = steps.map((s, i) => {
    const err = wizardStepHasError(s, detail);
    const done = wizardStepDone(s, detail, present, visited);
    const reachable = i <= reachIdx || done;
    return {
      key: s,
      label: stepLabel(s),
      active: s === shown,
      state: err ? 'error' : s === shown ? 'now' : done ? 'done' : 'later',
      onClick: reachable ? () => go(s) : undefined,
    };
  });

  // ---- what the Next button does on this step ----
  const nextStep = steps[idx + 1] ?? null;
  const nextLabel = nextStep ? t('webStudioWizard.next', { step: stepLabel(nextStep) }) : '';
  const advance = () => {
    visit(shown);
    if (nextStep) go(nextStep);
  };
  const busyNow = project.status === 'processing' || project.status === 'rendering';
  // Avatar videos: the presenter clip (the video itself). The person may go on to the edit and
  // the cost while the full clip is made; the AI edit itself waits for the clip.
  const avatarClipReady = detail.takes.some((x) => x.device === 'avatar' && x.status !== 'failed' && x.status !== 'uploading');
  const avatarClipQuery = useQuery({
    queryKey: ['video-studio', 'avatar-clip', id],
    queryFn: () => videoStudioService.getAvatarClip(id),
    enabled: pipeline === 'avatar',
    retry: false,
    refetchInterval: (q) => (AVATAR_CLIP_BUSY.includes(q.state.data?.status ?? 'none') ? 5000 : false),
  });
  const avatarClipStatus = avatarClipQuery.data?.status ?? 'none';
  const avatarClipMaking = AVATAR_CLIP_BUSY.includes(avatarClipStatus) && !avatarClipQuery.data?.testSeconds;
  const lastClipStatus = useRef(avatarClipStatus);
  useEffect(() => {
    // The clip landed while the person was on a later step: reload so the edit can start.
    if (avatarClipStatus === 'done' && AVATAR_CLIP_BUSY.includes(lastClipStatus.current)) onChanged();
    lastClipStatus.current = avatarClipStatus;
  }, [avatarClipStatus, onChanged]);
  // "Next" on Preview with no clip yet: start the full video, then go on to the edit.
  const startClip = useMutation({
    mutationFn: () => startFullAvatarClip(id, (project.script?.lines ?? []).filter((l) => l.text.trim()).length, t),
    onSuccess: (r) => {
      if (!r) return;
      void avatarClipQuery.refetch();
      onChanged();
      advance();
    },
    onError: fail,
  });
  // The cost step: the clip failed or was never started — make it again from there (no step change).
  const remakeClip = useMutation({
    mutationFn: () => startFullAvatarClip(id, (project.script?.lines ?? []).filter((l) => l.text.trim()).length, t),
    onSuccess: (r) => {
      if (!r) return;
      void avatarClipQuery.refetch();
      onChanged();
    },
    onError: fail,
  });
  // As soon as the AI edit is done, the free preview renders by itself: the next steps can show the
  // real video instead of asking the person to press "Make a preview video".
  const autoPreviewed = useRef<string | null>(null);
  const hasPreview = Boolean(((project.timelineMeta ?? {}) as unknown as Record<string, unknown>).previewKey) || Boolean(project.videoId);
  useEffect(() => {
    if (project.status !== 'editing' || !project.timeline || hasPreview || renderPreview.isPending) return;
    if (autoPreviewed.current === id) return;
    autoPreviewed.current = id;
    renderPreview.mutate();
  }, [project.status, project.timeline, hasPreview, renderPreview, id]);
  const takesLocked = detail.takes.length > 0;
  const issues = wizardIssues(shown, detail);
  const takeBlocked = issues.some((i) => i.step === 'record' && i.takeId);

  let next: WizardNext | null = { label: nextLabel, onClick: advance };
  let body: React.ReactNode = null;
  switch (shown) {
    case 'method':
      body = (
        <MethodPicker
          value={method}
          locked={takesLocked}
          onPick={(m) => {
            setMethod(m);
            rememberMethod(id, m);
            if (WIZARD_METHOD_INFO[m].preset !== build.preset) setBuild.mutate(m);
          }}
        />
      );
      next = { ...next, loading: setBuild.isPending };
      break;
    case 'about':
      body = <AboutForm value={about} onChange={setAbout} lockAspect={takesLocked} />;
      next = {
        label: approved ? nextLabel : t('webStudioWizard.next', { step: t('webStudioWizard.about.create') }),
        onClick: () => {
          void saveAbout()
            .then(() => advance())
            .catch(fail);
        },
        loading: write.isPending,
        disabled: !about.topic.trim() && !project.script?.lines?.length,
        blockReason: t('webStudioWizard.block.topic'),
      };
      break;
    case 'script':
      if (present === 'avatar' || present === 'record') {
        const text = paste ?? scriptText(project.script);
        // The language is read from the script itself (any language; only its name is shown).
        const lang = detectScriptLanguageCode(text);
        const shape = present === 'record' && !detail.takes.length;
        body = (
          <PasteScriptPanel
            projectId={id}
            text={text}
            onText={setPaste}
            own={method === 'myavatar'}
            sceneAvatars={present === 'avatar'}
            {...(shape
              ? {
                  aspect: project.aspect,
                  onAspect: (a: StudioAspect) => void videoStudioService.updateProject(id, { aspect: a }).then(onChanged).catch(fail),
                }
              : {})}
          />
        );
        next = {
          label: nextLabel,
          disabled: !text.trim() || approve.isPending,
          blockReason: t('webStudioWizard.block.paste'),
          loading: approve.isPending,
          onClick: () => {
            void (async () => {
              const changed = text.trim() !== scriptText(project.script).trim() || lang !== project.language || hasDirections(text);
              if (changed) {
                await savePastedScript(project, text, lang);
              }
              if (project.status === 'draft' || changed) await approve.mutateAsync();
              setPaste(null);
              onChanged();
              advance();
            })().catch(fail);
          },
        };
        break;
      }
      if (present === 'upload') {
        const listening = project.status === 'processing' && !project.timeline;
        body = <HeardScriptPanel detail={detail} onChanged={onChanged} onListen={() => listen.mutate()} listenBusy={listen.isPending} />;
        next = {
          label: nextLabel,
          onClick: advance,
          disabled: !project.script?.lines?.length || listening,
          blockReason: t('webStudioWizard.block.heard'),
        };
        break;
      }
      {
        // The same screen as "New video" step 2: the script in the box to edit, or a line for the AI.
        const savedText = scriptText(project.script);
        const scriptValue: AboutValue = { ...about, script: paste ?? savedText };
        const pasteLang = detectScriptLanguageCode(scriptValue.script);
        body = (
          <Stack gap="sm">
            {write.isPending && <Text size="sm" c="dimmed">{t('webStudioWizard.about.creating')}</Text>}
            <AboutForm
              value={scriptValue}
              onChange={(v) => {
                setAbout(v);
                if (v.script !== scriptValue.script) setPaste(v.script);
              }}
              lockAspect={takesLocked}
            />
            {!!project.script?.lines?.length && (
              <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => setScriptFull(true)}>{t('webStudioWizard.openFull')}</Button>
            )}
          </Stack>
        );
        const saveAspect = async () => {
          if (about.aspect !== project.aspect && !takesLocked) await videoStudioService.updateProject(id, { aspect: about.aspect });
        };
        next =
          about.mode === 'write'
            ? {
                label: t('webStudioWizard.next', { step: t('webStudioWizard.about.create') }),
                disabled: !about.topic.trim() || write.isPending,
                blockReason: t('webStudioWizard.block.topic'),
                loading: write.isPending,
                onClick: () => {
                  void (async () => {
                    await saveAspect();
                    if (about.language !== wizardLanguageOf(project.language)) await videoStudioService.updateProject(id, { language: about.language });
                    await write.mutateAsync();
                    // Show the new script in the box to read and edit before going on.
                    setPaste(null);
                    setAbout((a) => ({ ...a, mode: 'paste' }));
                    onChanged();
                  })().catch(fail);
                },
              }
            : {
                label: nextLabel,
                disabled: !scriptValue.script.trim() || approve.isPending,
                blockReason: t('webStudioWizard.block.paste'),
                loading: approve.isPending,
                onClick: () => {
                  void (async () => {
                    await saveAspect();
                    const changed = scriptValue.script.trim() !== savedText.trim() || pasteLang !== project.language || hasDirections(scriptValue.script);
                    if (changed) {
                      await savePastedScript(project, scriptValue.script, pasteLang);
                    }
                    if (project.status === 'draft' || changed) await approve.mutateAsync();
                    setPaste(null);
                    onChanged();
                    advance();
                  })().catch(fail);
                },
              };
      }
      break;
    case 'scenes':
      body = <ScenesPanel detail={detail} estimate={estimate} askName={askName} onAsk={(p) => onAsk(p)} onChanged={onChanged} onOpenFull={() => setScriptFull(true)} />;
      break;
    case 'engine': {
      const toolId = toolForEngine(engine, tools);
      body = (
        <EnginePanel
          detail={detail}
          tools={tools}
          value={engine}
          onPick={setEngine}
        />
      );
      next = {
        label: nextLabel,
        disabled: !toolId,
        blockReason: t('webStudioWizard.block.engine'),
        loading: saveTool.isPending,
        onClick: () => {
          if (toolId && toolId !== build.sceneTool) saveTool.mutate(toolId, { onSuccess: advance });
          else advance();
        },
      };
      break;
    }
    case 'present': {
      const cards = <StudioIssueCards issues={issues} actions={actions} askName={askName} />;
      if (present === 'upload') {
        body = <Stack gap="sm">{cards}<UploadVideoPanel detail={detail} onChanged={onChanged} /></Stack>;
        next = {
          label: nextLabel,
          onClick: advance,
          disabled: !wizardStepDone('present', detail, present, visited) || takeBlocked,
          blockReason: takeBlocked ? t('webStudioWizard.block.takeIssue') : t('webStudioWizard.block.take'),
        };
      } else if (present === 'record') {
        body = (
          <Stack gap="sm">
            {cards}
            {!checksDone && !skipChecks ? (
              <div ref={precheckRef}>
                <PrecheckPanel
                  value={pre}
                  onChange={savePre}
                  aspect={project.aspect}
                  languageName={tk(`webStudioWizard.lang.${wizardLanguageOf(project.language)}`)}
                  onChangeLanguage={() => go('script')}
                />
              </div>
            ) : (
              <RecordStep detail={detail} config={config} onChanged={onChanged} command={recordCmd} />
            )}
          </Stack>
        );
        next = {
          label: nextLabel,
          onClick: advance,
          disabled: !checksDone || !detail.takes.length || takeBlocked || !wizardStepDone('present', detail, present, visited),
          blockReason: !checksDone ? t('webStudioWizard.block.checks') : takeBlocked ? t('webStudioWizard.block.takeIssue') : t('webStudioWizard.block.take'),
        };
      } else if (present === 'voice') {
        body = <Stack gap="sm">{cards}<VoiceStep detail={detail} config={config} onChanged={onChanged} autoPick /></Stack>;
        next = { label: nextLabel, onClick: advance, disabled: !project.voice, blockReason: t('webStudioWizard.block.voice') };
      } else if (present === 'avatar') {
        body = <Stack gap="sm">{cards}<AvatarStep detail={detail} onChanged={onChanged} /></Stack>;
        next = { label: nextLabel, onClick: advance, disabled: !wizardStepDone('present', detail, present, visited), blockReason: t('webStudioWizard.block.avatar') };
      } else {
        body = <StudioSoundStep build={build} onContinue={advance} />;
      }
      break;
    }
    case 'avatar':
      body = <AvatarPickPanel projectId={id} own={method === 'myavatar'} onPicked={() => setPickTick((n) => n + 1)} />;
      next = { label: nextLabel, onClick: advance, disabled: !savedAvatarPick(id), blockReason: t('webStudioWizard.avatar.pickFirst') };
      break;
    case 'listen':
      body = <ListenPanel detail={detail} config={config} onChanged={onChanged} onEditScript={() => go('script')} />;
      next = { label: nextLabel, onClick: advance, disabled: busyNow, blockReason: t('webStudioWizard.preview.block') };
      break;
    case 'preview': {
      // The full clip is the video itself, but nobody has to wait for it here: once it is being
      // made, the person can go on to the edit and the cost; the AI edit starts after it lands.
      body = (
        <Stack gap="sm">
          <StudioIssueCards issues={wizardIssues('present', detail)} actions={actions} askName={askName} />
          <AvatarPreviewPanel detail={detail} config={config} onChanged={onChanged} onChangeAvatar={() => go('avatar')} onEditScript={() => go('script')} />
        </Stack>
      );
      // No preview made: "Next" makes the full video itself (after the credits question) and goes
      // on, so nobody has to press "Make the preview" first (Problem & Solution group 2026-11-19).
      const needsClip = !(avatarClipReady || avatarClipMaking);
      next = {
        label: needsClip ? t('webStudioWizard.preview.makeAndNext') : nextLabel,
        onClick: needsClip ? () => startClip.mutate() : advance,
        disabled: busyNow || startClip.isPending,
        loading: startClip.isPending,
        blockReason: t('webStudioWizard.block.aiRunning'),
      };
      break;
    }
    case 'level':
      body = (
        <EditLevelPanel
          detail={detail}
          picking={picking}
          onPick={(level) => setLevel.mutate(level)}
          estimate={estimate}
          estimateLoading={estimateQuery.isFetching}
        />
      );
      next = {
        label: nextLabel,
        onClick: advance,
        disabled: !editLevel || setLevel.isPending,
        blockReason: t('webStudioWizard.block.level'),
      };
      break;
    case 'cost': {
      const made = !!project.timeline;
      const usd = confirmAmount(estimate);
      // An avatar video whose presenter clip is still being made: the AI edit needs that clip.
      const clipPending = pipeline === 'avatar' && !avatarClipReady;
      // Only a clip really being made is "still being made": a failed clip (HeyGen refused, e.g. no
      // HeyGen credits) or one never started says so, with a way out (Problem & Solution group
      // 2026-11-24: the button stayed grey for 15 min while the clip had failed in 2 s).
      const clipFailed = clipPending && !avatarClipMaking && avatarClipStatus === 'failed';
      const clipMissing = clipPending && !avatarClipMaking && !clipFailed && !avatarClipQuery.isLoading;
      body = (
        <Stack gap="sm">
          <StudioIssueCards issues={issues} actions={actions} askName={askName} />
          {(clipFailed || clipMissing) && (
            <Alert color="danger" p="sm" data-testid="studio-clip-failed">
              <Stack gap={8}>
                <Text size="sm">
                  {clipFailed
                    ? t('webStudioWizard.cost.clipFailed', { error: avatarClipQuery.data?.error || t('webStudioWizard.cost.clipFailedUnknown') })
                    : t('webStudioWizard.cost.clipMissing')}
                </Text>
                <Group gap="xs">
                  <Button size="xs" loading={remakeClip.isPending} disabled={busyNow} onClick={() => remakeClip.mutate()}>
                    {t('webStudioWizard.cost.clipAgain')}
                  </Button>
                  <Button size="xs" variant="default" onClick={() => go('listen')}>
                    {t('webStudioWizard.cost.changeVoice')}
                  </Button>
                </Group>
              </Stack>
            </Alert>
          )}
          {/* The quality is picked before the first AI edit, so the edit and its cost follow it. */}
          {(hasSource || pipeline === 'avatar') && <EditQualityPicker detail={detail} disabled={busyNow || run.isPending} onSaved={onChanged} />}
          {/* The edit style (skill) next to the quality: both shape the AI's scenes before the edit. */}
          {editLevel === 'full' && <StudioSkillPick detail={detail} disabled={busyNow || run.isPending} onSaved={onChanged} />}
          {/* Logo + end card for this one video (the org's logo is not always wanted). */}
          <BrandingPick detail={detail} config={config} disabled={busyNow || run.isPending} onSaved={onChanged} />
          <CostPanel estimate={estimate} engineLabel={tk(`webStudioWizard.engine.${engineOfTool(build.sceneTool)}`)} avatar={pipeline === 'avatar'} loading={estimateQuery.isLoading} />
          {made && <Text size="xs" c="dimmed">{t('webStudioWizard.cost.already')}</Text>}
          {estimate && !estimate.withinCap && (
            <Button size="xs" variant="default" w="fit-content" onClick={() => go('scenes')}>{t('webStudioWizard.cost.changeScenes')}</Button>
          )}
        </Stack>
      );
      next = made
        ? { label: nextLabel, onClick: advance }
        : {
            label: usd > 0 ? t('webStudioWizard.cost.yes', { cost: cost(usd) }) : t('webStudioWizard.cost.yesFree'),
            disabled: !estimate || !estimate.withinCap || busyNow || clipPending,
            blockReason: busyNow
              ? t('webStudioWizard.block.aiRunning')
              : clipPending
                ? t(clipFailed ? 'webStudioWizard.cost.clipFailedBlock' : clipMissing ? 'webStudioWizard.cost.clipMissing' : 'webStudioWizard.cost.clipMaking')
                : t('webStudioWizard.block.cost'),
            loading: run.isPending,
            onClick: () =>
              run.mutate(
                { usd: usd || undefined },
                {
                  onSuccess: (r) => {
                    if (r) advance();
                  },
                },
              ),
          };
      break;
    }
    case 'ai':
      body = (
        <Stack gap="sm">
          <StudioIssueCards issues={issues} actions={actions} askName={askName} />
          <AiEditPanel detail={detail} config={config} onChanged={onChanged} onOpenEditor={() => go('decorate')} />
        </Stack>
      );
      next = {
        label: nextLabel,
        onClick: advance,
        disabled: !project.timeline || busyNow || project.status === 'failed',
        blockReason: project.status === 'failed' ? t('webStudioWizard.block.aiError') : t('webStudioWizard.block.aiRunning'),
      };
      break;
    case 'decorate':
      body = (
        <Stack gap="sm">
          {(present === 'record' || present === 'upload') && project.timeline && (
            <>
              {/* A video you speak in: face filter and brightness, then the background behind you. */}
              <FaceLookCard detail={detail} onChanged={onChanged} />
              <StudioBackgroundCard projectId={id} onDone={onChanged} />
            </>
          )}
          {/* An avatar video can change the background behind the presenter too (AI cut-out). */}
          {present === 'avatar' && project.timeline && <StudioBackgroundCard projectId={id} onDone={onChanged} />}
          <DecoratePanel detail={detail} onOpenEditor={() => setEditorOpen(true)} />
          <Group gap="xs">
            <Button size="xs" variant="default" onClick={() => setEditorOpen(true)}>{t('webStudioWizard.style.openEditor')}</Button>
            <Button size="xs" variant="light" loading={renderPreview.isPending || project.status === 'rendering'} disabled={busyNow || !project.timeline} onClick={() => renderPreview.mutate()}>
              {project.status === 'rendering' ? t('webStudioWizard.style.previewing') : t('webStudioWizard.style.preview')}
            </Button>
          </Group>
          <StudioIssueCards issues={wizardIssues('ai', detail).filter((i) => i.code === 'RENDER_FAILED')} actions={actions} askName={askName} />
        </Stack>
      );
      next = { label: nextLabel, onClick: advance, disabled: !project.timeline };
      break;
    case 'check':
      body = (
        <Stack gap="sm">
          {!hasPreview && <Text size="sm" c="dimmed">{t('webStudioWizard.review.notYet')}</Text>}
          {!hasPreview && (
            <Button size="xs" variant="light" w="fit-content" loading={renderPreview.isPending || project.status === 'rendering'} disabled={busyNow} onClick={() => renderPreview.mutate()}>
              {t('webStudioWizard.style.preview')}
            </Button>
          )}
          <StudioQaCard api={videoStudioReviewService} projectId={id} onFixed={() => onChanged()} />
          <CaptionWordFix detail={detail} onChanged={onChanged} />
          <Group gap="xs">
            <Button
              leftSection={isApproved ? <IconCheck size={16} /> : undefined}
              color={isApproved ? 'success' : undefined}
              variant={isApproved ? 'light' : 'filled'}
              disabled={isApproved || !project.timeline}
              loading={approveVideo.isPending}
              onClick={() => approveVideo.mutate()}
              data-testid="studio-wizard-approve"
            >
              {isApproved ? t('webStudioWizard.review.approved') : t('webStudioWizard.review.approve')}
            </Button>
            <Button variant="subtle" size="xs" onClick={() => onAsk()}>{t('webStudioWizard.review.comment', { name: askName })}</Button>
          </Group>
        </Stack>
      );
      next = { label: nextLabel, onClick: advance, disabled: !isApproved, blockReason: t('webStudioWizard.block.approve') };
      break;
    case 'post':
      body = (
        <Stack gap="sm">
          <StudioIssueCards issues={issues} actions={actions} askName={askName} />
          {project.socialPostId && (
            <Group gap="sm" wrap="nowrap" data-testid="studio-wizard-done">
              <ThemeIcon size={36} radius="xl" color="success"><IconConfetti size={20} /></ThemeIcon>
              <Box>
                <Text fw={700}>{t('webStudioWizard.done.title')}</Text>
                <Text size="sm" c="dimmed">{t('webStudioWizard.done.body')}</Text>
              </Box>
            </Group>
          )}
          <PublishPanel detail={detail} onChanged={onChanged} onOpenEditor={() => setEditorOpen(true)} />
          <WhatsappShareCard detail={detail} />
          {project.socialPostId && (
            <Button component={Link} href="/dashboard/social/studio/new" variant="light" w="fit-content">{t('webStudioWizard.done.new')}</Button>
          )}
        </Stack>
      );
      next = null;
      break;
  }

  const title = tk(`webStudioWizard.step.${wizardStepKey(shown, present)}.title`);
  const help = tk(`webStudioWizard.step.${wizardStepKey(shown, present)}.help`);
  const lines = useMemo(() => project.script?.lines.map((l) => l.text) ?? [], [project.script]);

  return (
    <>
      <WizardFrame
        strip={strip}
        title={title}
        help={help}
        preview={<WizardPreview detail={detail} lines={lines.length ? undefined : []} />}
        next={next}
        onBack={idx > 0 ? () => go(steps[idx - 1]) : null}
        topRight={topRight}
        height={height}
      >
        {body}
      </WizardFrame>
      {/* Long work opens in a dialog (rule 16): the full editor and the full script tools. */}
      <Modal opened={editorOpen} onClose={() => { setEditorOpen(false); onChanged(); }} fullScreen title={t('webStudioWizard.style.editorTitle')} keepMounted={false}>
        {editorOpen && <EditStep detail={detail} config={config} onChanged={onChanged} onContinue={() => { setEditorOpen(false); go('check'); }} />}
      </Modal>
      <Modal opened={scriptFull} onClose={() => { setScriptFull(false); onChanged(); }} size="xl" title={tk(`webStudioWizard.step.script`)} keepMounted={false}>
        {scriptFull && <StudioScriptStep detail={detail} config={config} onChanged={onChanged} />}
      </Modal>
    </>
  );
}
