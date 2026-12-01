import { StudioAutoEditService } from './auto-edit/studio-auto-edit.service.js';
import {
  StudioBackgroundService,
  type StudioBackgroundJobData,
} from './background/studio-background.service.js';
import { StudioGuidanceService } from './studio-guidance.service.js';
import { usesExplainerLayout } from './skills/studio-skill-starters.js';
import { PRESENTER_LAYOUT_EXPLAINER } from './background/studio-background.util.js';
import { StudioDictionaryService } from './studio-dictionary.service.js';
import {
  StudioReferencesService,
  type StudioReferenceJobData,
} from './references/studio-references.service.js';
import {
  isKeepEdit,
  keepEditCuts,
  keepEditPlan,
  provisionalScript,
  scriptFromTranscript,
} from './translate/studio-keep-edit.util.js';
import {
  StudioTranslationService,
  type StudioTranslationJobData,
} from './translate/studio-translation.service.js';
import {
  StudioAvatarClipService,
  type StudioAvatarClipJobData,
} from './avatar/studio-avatar-clip.service.js';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  HttpException,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  type Type,
} from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { products } from '../../core/database/schema/products.js';
import { studioTakes } from '../../core/database/schema/video_studio.js';
import { extractStorageKeyFromUrl } from '../../infrastructure/storage/media-url.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { VideoMusicService } from '../videos/video-music.service.js';
import { VideosService } from '../videos/videos.service.js';
import { StudioBrollService } from './studio-broll.service.js';
import { StudioReviewService } from './review/studio-review.service.js';
import {
  studioSlotsFor,
  resolveBrollSettings,
} from './studio-broll-plan.util.js';
import {
  StudioNarrationError,
  StudioNarrationService,
} from './studio-narrate.service.js';
import { syntheticTakePlan } from './tts/tts.util.js';
import {
  brollAudioVolume,
  isSilentVoice,
  musicIsTheSound,
  projectPipeline,
  silentNarration,
} from './studio-build.util.js';
import {
  buildArollCuts,
  markFillers,
  remapWords,
  type StudioArollCut,
} from './studio-cut.util.js';
import {
  StudioRenderError,
  StudioRenderService,
} from './studio-render.service.js';
import {
  resolveSettings,
  type StudioResolvedSettings,
} from './studio-settings.util.js';
import {
  planTakes,
  scoreTake,
  takeCanRetry,
  takesFailedMessage,
  transcriptMissing,
} from './studio-takes.util.js';
import {
  buildTimelineV1,
  lineOutputTimesMs,
  validateTimelineV1,
  type StudioTimelineAssetInput,
  type StudioTimelineGrade,
} from './studio-timeline.util.js';
import {
  StudioTakeError,
  StudioTranscribeService,
} from './studio-transcribe.service.js';
import type { StudioSttRecord } from './studio-issues.util.js';
import {
  STUDIO_JOBS,
  STUDIO_QUEUE,
  STUDIO_SYNTHETIC_TAKE_DEVICES,
  studioAiDryRun,
  type StudioAspect,
  type StudioAssetKind,
  type StudioAssetStatus,
  type StudioProjectMode,
  type StudioProjectStatus,
  type StudioProjectVoice,
  type StudioRecordingChecks,
  type StudioScript,
  type StudioStep,
  type StudioTakePlan,
  type StudioTakeScore,
  type StudioTimelineMeta,
  type StudioTranscript,
  type StudioWord,
  type TimelineFaceBox,
  type TimelineV1,
} from './studio.types.js';
import { VIDEO_STUDIO_NOT_ENABLED } from './video-studio-flags.js';
import {
  STUDIO_POLL_DELAY_DRY_RUN_MS,
  STUDIO_POLL_DELAY_MS,
  STUDIO_PROCESS_STEPS,
  STUDIO_USABLE_TAKE_STATUSES,
  VideoStudioService,
  type StudioAssetJobData,
  type StudioProcessJobData,
  type StudioProjectRow,
  type StudioRenderJobData,
  type StudioTakeRow,
} from './video-studio.service.js';

export const STUDIO_NO_MUSIC_NOTE =
  'Music is on, but this organization has no music tracks yet, so the video has no music. Add a track in Social Media → Videos → Video design → Music, then run the AI edit again.';

/** An AI clip is waited for this long; after that its `poll-asset` job stops being re-queued. */
export const STUDIO_POLL_MAX_MS = 10 * 60 * 1000;
/** A project the queue has not touched for this long is taken as stuck. */
export const STUDIO_STALE_MS = 20 * 60 * 1000;

/** Fixed sentence on a video whose paid run the sweeper stopped (its credits are given back). */
export const STUDIO_STUCK_STOPPED =
  'This took too long and was stopped. Your credits for it were given back. Start it again.';
/**
 * The worker renews its job lock every LOCK_MS / 2 while the job runs (ffmpeg and AI calls run
 * outside the event loop, so the renewal keeps ticking). When the backend restarts (every deploy)
 * the lock lapses within LOCK_MS and BullMQ runs the job again (up to STALLED_RETRIES times):
 * a video in the middle of its edit or render resumes in a couple of minutes instead of hanging
 * until the 30-minute sweeper fails it. It used to be 20 minutes.
 */
export const LOCK_MS = 3 * 60 * 1000;
export const STALLED_RETRIES = 2;
const GENERIC_ERROR =
  'Something went wrong while editing this video. Try again.';

/** Fixed sentences (translated in the apps) for an unexpected failure at each step. */
export const STUDIO_STEP_FAILED: Partial<Record<StudioStep, string>> = {
  narrate: 'The AI voice step failed. Run the AI edit again.',
  proxy: 'Your recording could not be prepared. Run the AI edit again, or upload the take as an MP4.',
  transcribe: 'Your recording could not be turned into text. Run the AI edit again.',
  pick: 'The best take could not be picked. Run the AI edit again.',
  cut: 'The pauses and fillers could not be cut. Run the AI edit again.',
  grade: 'The colour and sound clean-up failed. Run the AI edit again.',
  broll: 'The scene plan could not be made. Run the AI edit again.',
  generate: 'The AI pictures and clips could not be made. Run the AI edit again.',
  timeline: 'The edit could not be put together. Run the AI edit again.',
};

/** ffmpeg (or a step built on it) killed from outside, e.g. by the kernel when memory ran out. */
export function isKilledRender(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    if ((e as { killedBySignal?: unknown }).killedBySignal) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export function stepFailedMessage(step: StudioStep | null | undefined): string {
  return (step && STUDIO_STEP_FAILED[step]) || GENERIC_ERROR;
}

/** A failure with a message that can be shown to the person as it is. */
export class StudioPipelineError extends Error {}

/** Saved on a take whose words could not be heard (the AI call failed, not the recording). */
export const TAKE_NOT_HEARD =
  'The words in this take could not be heard this time. Run the AI edit again.';

/** Where each step starts on the progress bar (the next step's start is its end). */
const STEP_START: Record<StudioStep, number> = {
  narrate: 0,
  proxy: 2,
  transcribe: 20,
  pick: 45,
  cut: 52,
  grade: 56,
  broll: 60,
  generate: 66,
  timeline: 92,
  render: 0,
};

export interface StudioRunOptions {
  /** Run without Redis (local tests): nothing is put on the queue. */
  inline?: boolean;
}

/** Faceless / avatar: no proxy or transcription, so the narration and pick get the room. */
const SYNTHETIC_STEP_START: Record<StudioStep, number> = {
  ...STEP_START,
  narrate: 2,
  proxy: 40,
  transcribe: 40,
  pick: 40,
};

/** A take the AI made (faceless narration) or the avatar recorder made: clean timing already. */
export const isSyntheticTake = (t: Pick<StudioTakeRow, 'device'>): boolean =>
  (STUDIO_SYNTHETIC_TAKE_DEVICES as readonly string[]).includes(
    String(t.device ?? ''),
  );

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Longest call to action that fits the end card button. */
const END_CARD_BUTTON_CHARS = 24;
const END_CARD_DEFAULT_BUTTON = 'Message us';

/**
 * The work behind the `video-studio` queue jobs. It is a plain service (always registered), so the
 * same steps run from the queue worker and, in local tests without Redis, from
 * runStudioPipelineInline.
 *
 * `process`: proxy -> transcribe -> pick -> cut -> grade -> broll -> generate -> timeline, then the
 * project is `editing`. Each step saves what it made, so a later run can start further down.
 * Faceless starts with `narrate` (TTS -> the narration take); faceless and avatar takes skip
 * proxy and transcribe, and auto-cut leaves their fillers and pauses alone.
 */
@Injectable()
export class StudioPipelineService {
  private readonly logger = new Logger(StudioPipelineService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly studio: VideoStudioService,
    private readonly transcribe: StudioTranscribeService,
    private readonly broll: StudioBrollService,
    private readonly renders: StudioRenderService,
    private readonly videos: VideosService,
    private readonly narration: StudioNarrationService,
    @Optional() private readonly music?: VideoMusicService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly guidance?: StudioGuidanceService,
    @Optional() private readonly review?: StudioReviewService,
    @Optional() private readonly dictionary?: StudioDictionaryService,
    @Optional() private readonly autoEdit?: StudioAutoEditService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ================================================================ process

  async runProcess(
    data: StudioProcessJobData,
    opts: StudioRunOptions = {},
  ): Promise<{ status: string }> {
    const { orgId, projectId } = data;
    const project = await this.studio.findProject(orgId, projectId);
    if (!project) return { status: 'missing' };
    if (project.status !== 'processing') return { status: project.status };
    const runs = this.studio.runs;
    if (!(await this.studio.isEnabled(orgId))) {
      this.logger.warn(
        `Studio process job skipped: the studio is off for org ${orgId}`,
      );
      await this.studio.setState(orgId, projectId, {
        status: 'failed',
        error: VIDEO_STUDIO_NOT_ENABLED,
      });
      await runs?.finish(data.runId, 'failed', 'studio_off');
      return { status: 'skipped' };
    }
    // FR-27: a run cancelled while it waited does not start.
    if ((await runs?.markRunning(data.runId)) === null) return { status: 'cancelled' };
    void this.studio.emitQueuePositions();
    try {
      // Every AI charge of the edit carries the run id (estimate vs actual, refund on failure).
      // ...and runs on the AI models of the project's edit quality (High / Medium / Fast).
      await this.studio.inRun(orgId, data.runId, () =>
        this.studio.inQuality(project.settings, () => this.processSteps(project, data, opts)),
      );
      await runs?.finish(data.runId, 'done');
      return { status: 'editing' };
    } catch (err) {
      this.logger.error(
        `Studio AI edit failed for project ${projectId}: ${(err as Error)?.message}`,
        (err as Error)?.stack,
      );
      // An unexpected error names the step it stopped at, so the person (and support) know
      // whether the voice, the pictures or the cut broke instead of a general "went wrong".
      const at = await this.studio
        .findProject(orgId, projectId)
        .then((p) => p?.step as StudioStep | null | undefined)
        .catch(() => null);
      await this.studio.setState(orgId, projectId, {
        status: 'failed',
        error: readableError(err, stepFailedMessage(at)),
      });
      // FR-25: the failed run's credits come back as their own ledger line.
      await runs?.finish(data.runId, 'failed', `step_${at ?? 'unknown'}`).catch(() => null);
      await this.autoEdit?.afterRender(orgId, projectId, false);
      return { status: 'failed' };
    }
  }

  private async processSteps(
    project: StudioProjectRow,
    data: StudioProcessJobData,
    opts: StudioRunOptions,
  ): Promise<void> {
    const { orgId, projectId } = data;
    // "Edit my video": the person's own finished video, kept as it is (translate/).
    const keep = isKeepEdit(project);
    let script = project.script as StudioScript | null;
    if (!script?.lines?.length || data.listenOnly) {
      if (!keep && !data.listenOnly) throw new StudioPipelineError('Write the script first.');
      script = provisionalScript(project.title, project.language);
    }
    const orgSettings = await this.studio.orgSettings(orgId);
    const settings = resolveSettings(orgSettings.videoStudio, project.settings);
    // The pipeline follows the presenter: camera takes, an avatar clip, or a narration track
    // (an AI voice, or a silent one for music-only / Veo-sound / silent videos).
    const { build, pipeline: mode } = projectPipeline(project);
    // VideoStudioService.process always names the step; a job without one (the inline runner)
    // starts at the beginning: the narration for faceless, the proxy otherwise.
    const from = Math.max(
      0,
      STUDIO_PROCESS_STEPS.indexOf(
        data.fromStep ?? (mode === 'faceless' ? 'narrate' : 'proxy'),
      ),
    );
    const synthetic = mode === 'faceless' || mode === 'avatar';
    const starts = synthetic ? SYNTHETIC_STEP_START : STEP_START;
    const runs = (step: StudioStep) =>
      STUDIO_PROCESS_STEPS.indexOf(step) >= from;
    const at = (step: StudioStep, share = 0) => {
      const start = starts[step];
      const next =
        starts[STUDIO_PROCESS_STEPS[STUDIO_PROCESS_STEPS.indexOf(step) + 1]] ??
        100;
      return this.studio.bumpProgress(
        orgId,
        projectId,
        'processing',
        step,
        start + (next - start) * Math.max(0, Math.min(1, share)),
      );
    };

    // ---- narrate (faceless): TTS reads the script -> the narration take
    if (mode === 'faceless' && runs('narrate')) {
      await at('narrate');
      const voice = project.voice as StudioProjectVoice | null;
      if (!voice?.voiceId) {
        throw new StudioPipelineError('Pick a voice for the narration first.');
      }
      await this.narration.narrate(orgId, project, voice, {
        silent: silentNarration(build) || isSilentVoice(voice),
      });
      project.bestTakePlan = null;
    }

    // Camera takes an earlier run left out (file not read, words not heard) get another try.
    if (!synthetic && (runs('proxy') || runs('transcribe'))) {
      await this.retryFailedTakes(projectId);
    }
    let takes = await this.usableTakes(projectId);
    // Faceless uses only its narration, avatar only its avatar clip.
    if (synthetic) {
      const device = mode === 'faceless' ? 'tts' : 'avatar';
      takes = takes.filter((t) => t.device === device);
    }
    if (!takes.length) {
      throw new StudioPipelineError(
        mode === 'faceless'
          ? 'The narration is missing. Run the AI edit from the start.'
          : mode === 'avatar'
            ? 'Make the avatar clip first.'
            : 'Record or upload at least one take first.',
      );
    }

    // ---- proxy: the 720p editor copy + the take's length and size
    if (runs('proxy') && !synthetic) {
      await at('proxy');
      for (const [i, take] of takes.entries()) {
        if (isSyntheticTake(take)) continue;
        if (!take.proxyKey || !(Number(take.durationSec) > 0)) {
          try {
            const proxy = await this.transcribe.makeProxy(orgId, take);
            await this.saveTake(take.id, {
              proxyKey: proxy.proxyKey,
              durationSec: String(proxy.durationSec),
              width: proxy.width,
              height: proxy.height,
              error: null,
            });
          } catch (err) {
            await this.failTake(take, err);
          }
        }
        await at('proxy', (i + 1) / takes.length);
      }
      takes = await this.usableTakes(projectId);
      if (!takes.length) {
        // The take's own reason ("A take can be up to 3 minutes long.") says what to do.
        throw new StudioPipelineError(
          takesFailedMessage(
            await this.studio.takesOf(projectId),
            'None of the takes could be read. Record again or upload an MP4.',
          ),
        );
      }
    }

    // ---- transcribe: word timestamps of each take
    if (runs('transcribe') && !synthetic) {
      await at('transcribe');
      for (const [i, take] of takes.entries()) {
        if (isSyntheticTake(take)) continue;
        // A take whose last try heard no words is tried again too.
        if (transcriptMissing(take)) {
          await this.saveTake(take.id, { status: 'transcribing' });
          try {
            // The speech-to-text record goes on the take (checks.stt): the error card shows it.
            const onRecord = async (stt: StudioSttRecord) => {
              const fresh = (await this.studio.takesOf(projectId)).find((t) => t.id === take.id);
              const checks = ((fresh ?? take).checks ?? {}) as Record<string, unknown>;
              await this.saveTake(take.id, { checks: { ...checks, stt } as never });
            };
            const heardScript = script as StudioScript;
            const listen = () => this.transcribe.transcribeTake(orgId, take, heardScript, { onRecord });
            // A provider hiccup (busy, timeout) gets one more try before the take is left out.
            const transcript = await listen().catch(async (err) => {
              if (err instanceof StudioTakeError) throw err;
              await sleep(1500);
              return listen();
            });
            await this.saveTake(take.id, {
              transcript,
              status: 'ready',
              error: null,
            });
          } catch (err) {
            await this.failTake(take, err, TAKE_NOT_HEARD);
          }
        } else if (take.status !== 'ready') {
          await this.saveTake(take.id, { status: 'ready' });
        }
        await at('transcribe', (i + 1) / takes.length);
      }
      takes = await this.usableTakes(projectId);
    }
    takes = takes.filter((t) => !!t.transcript);
    if (!takes.length) {
      throw new StudioPipelineError(
        takesFailedMessage(
          await this.studio.takesOf(projectId),
          'The takes could not be transcribed. Record again in a quiet place.',
        ),
      );
    }
    if (data.listenOnly) {
      // "A video I already have": the newest upload's words become the script; the person checks
      // them (they are the captions) and picks the edit next. Nothing else runs.
      const newest = takes[takes.length - 1];
      const heard = scriptFromTranscript((newest.transcript as StudioTranscript).words ?? [], {
        title: project.title,
        language: project.language,
      });
      await this.studio.setState(orgId, projectId, {
        script: { ...heard, title: project.title || heard.title },
        status: 'recorded',
        step: null,
        progress: 0,
        error: null,
      });
      return;
    }
    if (keep) {
      // One video, used whole: the newest take; its words become the script lines.
      takes = [takes[takes.length - 1]];
      const words = (takes[0].transcript as StudioTranscript).words ?? [];
      const saved = project.script as StudioScript | null;
      // Words the person already fixed are kept; a fresh listen writes them again.
      if (!saved?.lines?.length || (runs('transcribe') && !saved.editedByUser)) {
        script = scriptFromTranscript(words, {
          title: project.title,
          language: project.language,
        });
        await this.studio.setState(orgId, projectId, { script });
      }
    }

    // ---- pick: score each take, then the best take / segment per line
    let plan = this.savedPlan(project, takes);
    if (keep) {
      await at('pick');
      plan = keepEditPlan(script, takes[0].id, Number(takes[0].durationSec) || 0);
      await this.studio.setState(orgId, projectId, { bestTakePlan: plan });
    } else if (synthetic && (runs('pick') || !plan)) {
      // One take that says exactly the script: every line is used as it was made.
      await at('pick');
      const take = takes[takes.length - 1];
      plan = syntheticTakePlan(
        script,
        (take.transcript as StudioTranscript).words ?? [],
        take.id,
        Number(take.durationSec) || 0,
      );
      if (!plan.lines.length) {
        throw new StudioPipelineError(
          mode === 'faceless'
            ? 'The narration came back empty. Run the AI edit again.'
            : 'The avatar clip has no speech. Make the clip again.',
        );
      }
      await this.studio.setState(orgId, projectId, { bestTakePlan: plan });
    } else if (runs('pick') || !plan) {
      await at('pick');
      for (const take of takes) {
        const score = scoreTake(
          take.transcript as StudioTranscript,
          script,
          Number(take.durationSec) || 0,
        );
        take.score = score;
        await this.saveTake(take.id, { score });
      }
      plan = planTakes(
        takes.map((t) => ({
          id: t.id,
          transcript: t.transcript as StudioTranscript,
          score: (t.score ?? null) as StudioTakeScore | null,
          durationSec: Number(t.durationSec) || 0,
          takeNumber: t.takeNumber,
        })),
        script,
      );
      if (!plan.lines.length) {
        throw new StudioPipelineError(
          'No clear speech was found in the takes. Record again a little closer to the microphone.',
        );
      }
      await this.studio.setState(orgId, projectId, { bestTakePlan: plan });
    }

    // ---- cut: fillers and long silences out
    await at('cut');
    const wordsByTake: Record<string, StudioWord[]> = {};
    for (const take of takes) {
      const words = (take.transcript as StudioTranscript).words ?? [];
      wordsByTake[take.id] =
        isSyntheticTake(take) || keep
          ? words
          : markFillers(words, project.language);
    }
    const cuts: StudioArollCut[] = keep
      ? // The person's own edit: the whole video, start to end, no cuts.
        keepEditCuts(
          takes[0].id,
          Number(takes[0].durationSec) || 0,
          wordsByTake[takes[0].id] ?? [],
          script.lines[0]?.id,
        )
      : buildArollCuts(
          plan,
          wordsByTake,
          // Synthetic speech has clean timing: no filler or pause cuts.
          synthetic
            ? { ...settings.autoCut, fillers: false, silences: false }
            : settings.autoCut,
          { language: project.language },
        );
    if (!cuts.length) {
      throw new StudioPipelineError(
        'Nothing usable was left after cutting the takes. Record again.',
      );
    }

    // ---- grade: nothing to analyse here; the look comes from the settings ('auto' = natural)
    await at('grade');
    const grade = this.gradeFor(settings, takes, plan);
    if (synthetic) grade.denoise = false;

    // ---- broll: plan the slots (product media first; AI only when allowed and within the caps)
    if (runs('broll') && !keep) {
      await at('broll');
      await this.broll.plan(orgId, projectId);
    }

    // ---- generate: make what the plan asks for
    if (runs('generate') && !keep) {
      await at('generate');
      await this.generateAssets(data, opts, (share) => at('generate', share));
    }

    // ---- timeline
    await at('timeline');
    const assets = (await this.studio.assetsOf(projectId)).filter(
      (a) => a.status !== 'skipped',
    );
    const takeKeys: Record<string, string> = {};
    const faceBoxes: Record<string, TimelineFaceBox | null> = {};
    for (const take of takes) {
      // The recording itself (best quality for the final render); the editor plays the 720p
      // copy of it through the media-url route.
      const key = take.storageKey || take.proxyKey;
      if (key) takeKeys[take.id] = key;
      faceBoxes[take.id] =
        ((take.checks ?? {}) as StudioRecordingChecks).faceBox ?? null;
    }
    const brand = await this.brandFor(orgId, script);
    const wantsMusic = !keep && (settings.music || musicIsTheSound(build));
    const musicKey = wantsMusic
      ? await this.musicKeyFor(orgId, projectId, project.source)
      : null;
    // FR-32: brand words + the Hinglish script rule (Hindi in Devanagari, English in Roman).
    const heardCaptionWords = remapWords(cuts, wordsByTake);
    const captionWords = this.dictionary
      ? await this.dictionary.fixWords(orgId, heardCaptionWords, project.language)
      : heardCaptionWords;
    const built = buildTimelineV1({
      aspect: project.aspect as StudioAspect,
      cuts,
      takeKeys,
      faceBoxes,
      captionWords,
      captionStyleId: null,
      slots: keep
        ? []
        : studioSlotsFor({
        project,
        lines: script.lines,
        slots: script.brollSlots ?? [],
        settings: resolveBrollSettings(
          orgSettings.videoStudio,
          project.settings,
          project.mode as StudioProjectMode,
        ),
      }),
      mode,
      // Recorded voices are cleaned up (level, EQ, de-ess, compression) unless the person
      // changed it in the editor before; TTS / avatar voices are already clean.
      voiceEnhance:
        (project.timeline as TimelineV1 | null)?.audio?.enhance ??
        (synthetic ? null : { preset: 'clear' }),
      brollAudio: brollAudioVolume(build),
      musicOnly: musicIsTheSound(build),
      lineTimesMs: lineOutputTimesMs(cuts),
      assets: assets.map((a): StudioTimelineAssetInput => ({
        id: a.id,
        slotId: a.slotId,
        kind: a.kind as StudioAssetKind,
        mediaKey: a.storageKey,
        durationMs:
          Number(a.durationSec) > 0
            ? Math.round(Number(a.durationSec) * 1000)
            : null,
        status: a.status as StudioAssetStatus,
      })),
      settings,
      grade,
      // A kept edit already has its own sound: no music and no end card are added.
      ...(keep ? { endCard: false } : {}),
      musicTrackKey: musicKey,
      brand,
      ctaLineIds: script.lines.filter((l) => l.role === 'cta').map((l) => l.id),
      titleCards: keep ? [] : (script.titleCards ?? []),
      stickyNotes: keep ? [] : (script.stickyNotes ?? []),
      // Product names first, then the power words the AI picked with the scenes (pops + zooms).
      captionKeywords: [
        ...(await this.productNamesFor(orgId, project.source)),
        ...(keep ? [] : (script.emphasisWords ?? [])),
      ],
      polish: settings.polish,
    });
    const problems = validateTimelineV1(built.timeline);
    if (problems.length) {
      this.logger.error(
        `Studio project ${projectId}: built timeline is not valid: ${problems.join(' | ')}`,
      );
      throw new StudioPipelineError(
        'The edit could not be put together. Try the AI edit again.',
      );
    }
    const oldMeta = (project.timelineMeta ?? {}) as Record<string, unknown>;
    const meta: StudioTimelineMeta & Record<string, unknown> = {
      ...oldMeta,
      ...built.meta,
    };
    // The explainer recipe (the default skill): the cut-out person on the right, pictures in a
    // panel on the left. The render applies it once the project has a new background.
    const layoutSkills =
      !keep && mode !== 'faceless' && project.aspect === '9:16' && this.guidance
        ? (await this.guidance.forPicks(orgId, (project.source ?? {}) as { skillIds?: string[] })).skills
        : [];
    if (usesExplainerLayout(layoutSkills)) meta.presenterLayout = PRESENTER_LAYOUT_EXPLAINER;
    else delete meta.presenterLayout;
    // An earlier preview no longer matches the new timeline.
    delete meta.previewKey;
    delete meta.previewAt;
    // A render the person already approved (the agent's "edit, then render" plan) starts now.
    const fresh = await this.studio.findProject(orgId, projectId);
    const queued = ((fresh?.timelineMeta ?? {}) as Record<string, unknown>).renderAfterEdit as
      | { quality?: string; by?: string | null }
      | undefined;
    delete meta.renderAfterEdit;
    // Music was asked for but the org has no track: say so instead of a silent video.
    if (wantsMusic && !musicKey) meta.musicMissing = STUDIO_NO_MUSIC_NOTE;
    else delete meta.musicMissing;
    await this.studio.setState(orgId, projectId, {
      timeline: built.timeline,
      timelineMeta: meta,
      status: 'editing',
      step: 'timeline',
      progress: 100,
      error: null,
    });
    await this.dropPreviousNarration(orgId, projectId);
    // "Auto edit with a skill": the new background and the final render follow on their own.
    await this.autoEdit?.afterEdit(orgId, projectId);
    if (queued) {
      try {
        await this.studio.render(
          orgId,
          { userId: queued.by ?? null },
          projectId,
          queued.quality === 'final' ? 'final' : 'preview',
        );
      } catch (err) {
        this.logger.warn(`Studio render after the edit did not start for ${projectId}: ${(err as Error).message}`);
      }
    }
    this.logger.log(
      `Studio AI edit done for project ${projectId}: ${built.timeline.aroll.length} cuts, ${built.timeline.broll.length} B-roll, ${built.timeline.captions?.words.length ?? 0} caption words`,
    );
  }

  /** Narration files of earlier AI edits, deleted once a new timeline is saved. */
  private async dropPreviousNarration(orgId: string, projectId: string) {
    const fresh = await this.studio.findProject(orgId, projectId);
    const voice = (fresh?.voice ?? null) as StudioProjectVoice | null;
    if (!voice?.previousKeys?.length) return;
    for (const key of voice.previousKeys) {
      if (!key.startsWith(`studio/${orgId}/`)) continue;
      await this.storage
        ?.delete(key)
        .catch((err) =>
          this.logger.warn(
            `Old narration file ${key} not deleted: ${(err as Error).message}`,
          ),
        );
    }
    await this.studio.setState(orgId, projectId, {
      voice: { ...voice, previousKeys: [] },
    });
  }

  /** Makes every planned clip and waits for AI clips (up to 10 minutes). */
  private async generateAssets(
    data: StudioProcessJobData,
    opts: StudioRunOptions,
    progress: (share: number) => Promise<void>,
  ): Promise<void> {
    const { orgId, projectId } = data;
    const generating = new Set<string>();
    // Two rounds: a clip that was refused or failed leaves a product photo row to place.
    for (let round = 0; round < 2; round += 1) {
      const planned = (await this.studio.assetsOf(projectId)).filter(
        (a) => a.status === 'planned',
      );
      if (!planned.length) break;
      for (const [i, asset] of planned.entries()) {
        try {
          const made = await this.broll.generate(orgId, asset.id, {
            confirmCostUsd: data.confirmCostUsd,
            onRefusal: 'fallback',
          });
          // A Google Flow clip waits for the person's OK in Chrome: it is finished when Chrome
          // reports back (StudioFlowService), so the edit does not wait for it here.
          if (made.status === 'generating' && made.provider !== 'flow')
            generating.add(made.id);
        } catch (err) {
          this.logger.warn(
            `Studio B-roll ${asset.id} not made: ${(err as Error).message}`,
          );
        }
        await progress(((i + 1) / planned.length) * 0.5);
      }
    }
    for (const asset of await this.studio.assetsOf(projectId)) {
      if (asset.status === 'generating' && asset.provider !== 'flow')
        generating.add(asset.id);
    }
    if (!generating.size) return;

    const startedAt = Date.now();
    const delay = studioAiDryRun()
      ? STUDIO_POLL_DELAY_DRY_RUN_MS
      : STUDIO_POLL_DELAY_MS;
    while (generating.size && Date.now() - startedAt < STUDIO_POLL_MAX_MS) {
      await sleep(delay);
      for (const id of [...generating]) {
        try {
          const row = await this.broll.poll(orgId, id);
          if (row.status !== 'generating') generating.delete(id);
        } catch (err) {
          this.logger.warn(
            `Studio clip ${id} poll failed: ${(err as Error).message}`,
          );
        }
      }
      await progress(
        0.5 + 0.5 * Math.min(1, (Date.now() - startedAt) / STUDIO_POLL_MAX_MS),
      );
    }
    // Still not done: the timeline is built without them; the poll job finishes them later.
    if (opts.inline) return;
    for (const assetId of generating) {
      await this.studio
        .enqueuePoll({ projectId, orgId, assetId, startedAt })
        .catch((err) =>
          this.logger.warn(
            `Studio clip ${assetId}: poll not queued: ${(err as Error).message}`,
          ),
        );
    }
  }

  // ================================================================ render

  async runRender(
    data: StudioRenderJobData,
    opts: { retriesLeft?: number } = {},
  ): Promise<{ status: string }> {
    const { orgId, projectId } = data;
    const quality = data.quality === 'preview' ? 'preview' : 'final';
    const back: StudioProjectStatus = data.prevStatus ?? 'editing';
    const project = await this.studio.findProject(orgId, projectId);
    if (!project) return { status: 'missing' };
    if (project.status !== 'rendering') return { status: project.status };
    const runs = this.studio.runs;
    if (!(await this.studio.isEnabled(orgId))) {
      this.logger.warn(
        `Studio render job skipped: the studio is off for org ${orgId}`,
      );
      await this.studio.setState(orgId, projectId, {
        status: back,
        error: VIDEO_STUDIO_NOT_ENABLED,
      });
      await runs?.finish(data.runId, 'failed', 'studio_off');
      return { status: 'skipped' };
    }
    if ((await runs?.markRunning(data.runId)) === null) return { status: 'cancelled' };
    void this.studio.emitQueuePositions();

    // Progress writes go one after another, and only every 4 points.
    let saved = 0;
    let writes: Promise<void> = Promise.resolve();
    const onProgress = (pct: number) => {
      if (pct < saved + 4 || pct >= 100) return;
      saved = pct;
      writes = writes
        .then(() =>
          this.studio.bumpProgress(
            orgId,
            projectId,
            'rendering',
            'render',
            pct,
          ),
        )
        .catch(() => undefined);
    };

    try {
      const result = await this.studio.inRun(orgId, data.runId, () =>
        this.renders.render(orgId, projectId, quality, onProgress),
      );
      await writes;
      await runs?.finish(data.runId, 'done');
      if (quality === 'final') {
        await this.studio.studioEvents?.firstVideoRendered(orgId, projectId, project.createdBy ?? null, project.createdAt);
      }
      if (quality === 'preview') {
        const meta = (project.timelineMeta ?? {}) as Record<string, unknown>;
        // One preview file per project: the one for the old timeline is removed, unless a saved
        // version still plays it (review loop). The new file is linked to the newest version.
        const oldKey =
          typeof meta.previewKey === 'string' ? meta.previewKey : null;
        const { deleteOld } = this.review
          ? await this.review.onPreviewRendered(
              orgId,
              projectId,
              project.timeline,
              result.previewKey ?? null,
              oldKey,
            )
          : { deleteOld: !!oldKey && oldKey !== result.previewKey };
        if (oldKey && deleteOld && this.storage) {
          await this.storage.delete(oldKey).catch(() => undefined);
        }
        await this.studio.setState(orgId, projectId, {
          status: back,
          step: 'render',
          progress: 100,
          error: null,
          timelineMeta: {
            ...meta,
            previewKey: result.previewKey ?? null,
            previewAt: new Date().toISOString(),
          },
        });
        return { status: back };
      }
      // The render service saved the video and set `rendered`.
      await this.studio.emitCurrent(orgId, projectId);
      await this.autoEdit?.afterRender(orgId, projectId, true);
      return { status: 'rendered' };
    } catch (err) {
      await writes;
      if (isKilledRender(err) && (opts.retriesLeft ?? 0) > 0) {
        // The server killed ffmpeg (memory, usually while a deploy builds on the same box):
        // the queue runs the render again in a little while; the video stays "rendering".
        this.logger.warn(
          `Studio ${quality} render of project ${projectId} was killed (${(err as { killedBySignal?: string }).killedBySignal}); trying again`,
        );
        await this.studio.bumpProgress(orgId, projectId, 'rendering', 'render', 0).catch(() => undefined);
        throw err;
      }
      this.logger.error(
        `Studio ${quality} render failed for project ${projectId}: ${(err as Error)?.message}`,
        (err as Error)?.stack,
      );
      await this.studio.setState(orgId, projectId, {
        // A failed preview leaves the edit as it was; a failed final render is shown as failed.
        status: quality === 'preview' ? back : 'failed',
        step: 'render',
        error: readableError(
          err,
          'The video could not be rendered. Try again.',
        ),
      });
      // A failed render gives back what it spent, so a retry never pays twice.
      await runs?.finish(data.runId, 'failed', 'render_failed').catch(() => null);
      if (quality === 'final') await this.autoEdit?.afterRender(orgId, projectId, false);
      return { status: 'failed' };
    }
  }

  // ================================================================ single clips

  /** `generate-asset`: one planned clip (a showcase, or a confirmed AI picture / clip). */
  async runGenerateAsset(
    data: StudioAssetJobData,
    opts: StudioRunOptions = {},
  ): Promise<{ status: string }> {
    const { orgId, projectId, assetId } = data;
    if (!(await this.studio.isEnabled(orgId))) return { status: 'skipped' };
    let status: string;
    try {
      const asset = await this.studio.inRun(orgId, data.runId, () =>
        this.broll.generate(orgId, assetId, {
          confirmCostUsd: data.confirmCostUsd,
        }),
      );
      status = asset.status;
      if (asset.status === 'generating' && !opts.inline) {
        await this.studio.enqueuePoll({
          projectId,
          orgId,
          assetId,
          startedAt: Date.now(),
          ...(data.runId ? { runId: data.runId } : {}),
        });
      }
    } catch (err) {
      this.logger.warn(
        `Studio B-roll ${assetId} not made: ${(err as Error).message}`,
      );
      status = 'refused';
    }
    await this.studio.runs?.settleClip(data.runId, status).catch(() => undefined);
    await this.studio.emitCurrent(orgId, projectId);
    return { status };
  }

  /** `poll-asset`: checks an AI clip; queued again every 15 s for at most 10 minutes. */
  async runPollAsset(data: StudioAssetJobData): Promise<{ status: string }> {
    const { orgId, projectId, assetId } = data;
    if (!(await this.studio.isEnabled(orgId))) return { status: 'skipped' };
    const startedAt = Number(data.startedAt) || Date.now();
    const asset = await this.studio.inRun(orgId, data.runId, () => this.broll.poll(orgId, assetId));
    if (asset.status === 'generating') {
      if (Date.now() - startedAt < STUDIO_POLL_MAX_MS) {
        await this.studio.enqueuePoll({ projectId, orgId, assetId, startedAt, ...(data.runId ? { runId: data.runId } : {}) });
      } else {
        this.logger.warn(
          `Studio clip ${assetId} still not done after ${Math.round(STUDIO_POLL_MAX_MS / 60000)} minutes: no more checks`,
        );
        await this.studio.runs?.finish(data.runId, 'failed', 'clip_timeout').catch(() => null);
      }
      return { status: asset.status };
    }
    await this.studio.runs?.settleClip(data.runId, asset.status).catch(() => undefined);
    await this.studio.emitCurrent(orgId, projectId);
    return { status: asset.status };
  }

  /** `recover-stale`: projects stuck in processing / rendering for over 20 minutes fail. */
  failStale(skipProjectIds: string[] = []): Promise<number> {
    return this.studio.failStale(STUDIO_STALE_MS, skipProjectIds);
  }

  /**
   * FR-25 sweeper (every 5 minutes): paid runs nobody moved for 20 minutes whose job is gone are
   * stopped and refunded (their video shows it failed); refunds that did not go through are retried.
   */
  /** A translation ended: its confirmed run is done, or failed and refunded. */
  async finishTranslationRun(orgId: string, translationId: string, outcome: 'done' | 'failed'): Promise<void> {
    await this.studio.runs?.finishFor(orgId, 'translation', translationId, outcome, outcome === 'failed' ? 'translation_failed' : null);
  }

  async sweepRuns(liveJobIds: string[]): Promise<number> {
    const runs = this.studio.runs;
    if (!runs) return 0;
    const stuck = await runs.sweep(liveJobIds).catch((err) => {
      this.logger.warn(`Studio run sweep failed: ${(err as Error).message}`);
      return [];
    });
    for (const run of stuck) {
      if ((run.kind === 'process' || run.kind === 'render') && run.projectId) {
        await this.studio.failStuckProject(run.organizationId, run.projectId, STUDIO_STUCK_STOPPED).catch(() => undefined);
      }
    }
    return stuck.length;
  }

  // ================================================================ helpers

  private async usableTakes(projectId: string): Promise<StudioTakeRow[]> {
    return (await this.studio.takesOf(projectId)).filter(
      (t) => STUDIO_USABLE_TAKE_STATUSES.includes(t.status) && !!t.storageKey,
    );
  }

  private async saveTake(
    takeId: string,
    set: Partial<typeof studioTakes.$inferInsert>,
  ): Promise<void> {
    await this.db
      .update(studioTakes)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(studioTakes.id, takeId)));
  }

  private async failTake(
    take: StudioTakeRow,
    err: unknown,
    fallback = 'This take could not be read.',
  ): Promise<void> {
    this.logger.warn(
      `Studio take ${take.id} left out: ${(err as Error)?.message}`,
    );
    await this.saveTake(take.id, {
      status: 'failed',
      error: readableError(err, fallback),
    });
  }

  /** Puts camera takes an earlier run left out back in line (see takeCanRetry). */
  private async retryFailedTakes(projectId: string): Promise<void> {
    for (const take of await this.studio.takesOf(projectId)) {
      if (!takeCanRetry(take)) continue;
      this.logger.log(`Studio take ${take.id}: trying the left-out take again`);
      await this.saveTake(take.id, { status: 'uploaded', error: null });
    }
  }

  /** The saved take plan, when every take it uses is still there. */
  private savedPlan(
    project: StudioProjectRow,
    takes: StudioTakeRow[],
  ): StudioTakePlan | null {
    const plan = project.bestTakePlan as StudioTakePlan | null;
    if (!plan?.lines?.length) return null;
    const ids = new Set(takes.map((t) => t.id));
    return plan.lines.every((l) => ids.has(l.takeId)) ? plan : null;
  }

  /**
   * The look for a first edit. 'auto' has no picture analysis yet, so it is the natural look at
   * the saved strength; noise clean-up stays on unless the recorder measured a quiet room.
   */
  private gradeFor(
    settings: StudioResolvedSettings,
    takes: StudioTakeRow[],
    plan: StudioTakePlan,
  ): StudioTimelineGrade {
    const best = takes.find((t) => t.id === plan.bestTakeId) ?? takes[0];
    const checks = ((best?.checks ?? {}) as StudioRecordingChecks) || {};
    const quiet =
      checks.noiseOk === true &&
      typeof checks.noiseDb === 'number' &&
      checks.noiseDb < -60;
    return {
      preset:
        settings.defaultLook === 'auto' ? 'natural' : settings.defaultLook,
      intensity: settings.lookIntensity,
      denoise: !quiet,
    };
  }

  /** Logo and end-card text. The logo is used only when it is one of the org's own stored files. */
  /** Names of the products the script is about (the captions light them up). */
  private async productNamesFor(
    orgId: string,
    source: unknown,
  ): Promise<string[]> {
    const raw = (source as { productIds?: unknown } | null)?.productIds;
    const ids = (Array.isArray(raw) ? raw : []).filter(
      (id): id is string =>
        typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id),
    );
    if (!ids.length) return [];
    const rows = await this.db
      .select({ name: products.name })
      .from(products)
      .where(
        and(eq(products.organizationId, orgId), inArray(products.id, ids)),
      );
    return rows.map((r) => r.name).filter(Boolean);
  }

  private async brandFor(orgId: string, script: StudioScript) {
    const brand = await this.videos.brand(orgId).catch((err) => {
      this.logger.warn(
        `Studio brand for org ${orgId} not loaded: ${(err as Error).message}`,
      );
      return null;
    });
    const key = extractStorageKeyFromUrl(brand?.logoUrl ?? null);
    // The end card button holds a few words; a longer call to action goes on the line under
    // the name (unless the org set a contact line), and the button gets a short default.
    const cta = (script.cta ?? '').trim();
    const contact = (brand?.contactLine ?? '').trim();
    const shortCta = cta.length > 0 && cta.length <= END_CARD_BUTTON_CHARS;
    // A long call to action: the button the script writer chose for it ("Try it free"), not
    // always "Message us".
    const button = (script.ctaButton ?? '').trim().slice(0, END_CARD_BUTTON_CHARS);
    return {
      logoKey: key && key.startsWith(`products/${orgId}/`) ? key : null,
      headline: (brand?.name ?? '').trim(),
      ctaText: shortCta ? cta : button || END_CARD_DEFAULT_BUTTON,
      contactLine: contact || (shortCta ? '' : cta),
    };
  }

  /** One of the org's music tracks (Video design -> Music); the same project keeps its track. */
  private async musicKeyFor(
    orgId: string,
    projectId: string,
    source?: unknown,
  ): Promise<string | null> {
    if (!this.music) return null;
    try {
      const view = await this.music.get(orgId);
      const keys = (view?.tracks ?? [])
        .map((t) => t.key)
        .filter(
          (k): k is string =>
            typeof k === 'string' && k.startsWith(`products/${orgId}/`),
        );
      if (!keys.length) {
        // Music is on but the org has no tracks yet: add the free CC0 starter tracks (Openverse,
        // one per mood) once, then pick from them. Nothing is paid.
        const filled = await this.music
          .addStarterTracks(orgId, { userId: null, role: 'owner' })
          .catch((err) => {
            this.logger.warn(`Studio music for org ${orgId}: starter tracks not added: ${(err as Error).message}`);
            return null;
          });
        for (const t of filled?.tracks ?? []) {
          if (typeof t.key === 'string' && t.key.startsWith(`products/${orgId}/`)) keys.push(t.key);
        }
        if (!keys.length) return null;
      }
      // Variety memory: a skill's last videos' tracks are skipped while others are left.
      const avoid = this.guidance
        ? (await this.guidance.forPicks(orgId, (source ?? {}) as { skillIds?: string[] })).avoidMusic
        : [];
      const fresh = keys.filter((k) => !avoid.includes(k));
      if (fresh.length) keys.splice(0, keys.length, ...fresh);
      let hash = 0;
      for (const ch of projectId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      return keys[hash % keys.length];
    } catch (err) {
      this.logger.warn(
        `Studio music for org ${orgId} not loaded: ${(err as Error).message}`,
      );
      return null;
    }
  }
}

/** The message a person can read, or a general one (the real error is in the log). */
export function readableError(err: unknown, fallback = GENERIC_ERROR): string {
  if (
    err instanceof StudioPipelineError ||
    err instanceof StudioTakeError ||
    err instanceof StudioRenderError ||
    err instanceof StudioNarrationError ||
    err instanceof AiSpendCapExceededError
  ) {
    return (err.message || fallback).slice(0, 500);
  }
  if (err instanceof HttpException) {
    const body = err.getResponse();
    const message =
      typeof body === 'string'
        ? body
        : (body as { message?: string | string[] })?.message;
    const text = Array.isArray(message) ? message[0] : message;
    return (text || err.message || fallback).slice(0, 500);
  }
  return fallback;
}

/**
 * Queue `video-studio`: one job at a time (ffmpeg and AI clips are heavy), 20-minute lock.
 * Registered only when background workers are on (video-studio.module.ts).
 */
@Injectable()
@Processor(STUDIO_QUEUE, {
  concurrency: 1,
  lockDuration: LOCK_MS,
  maxStalledCount: STALLED_RETRIES,
  stalledInterval: 30_000,
})
export class VideoStudioProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(VideoStudioProcessor.name);

  constructor(
    private readonly pipeline: StudioPipelineService,
    @InjectQueue(STUDIO_QUEUE) private readonly queue: Queue,
    private readonly references: StudioReferencesService,
    @Optional() private readonly translations?: StudioTranslationService,
    @Optional() private readonly avatarClips?: StudioAvatarClipService,
    @Optional() private readonly backgrounds?: StudioBackgroundService,
    @Optional() private readonly autoEdit?: StudioAutoEditService,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        STUDIO_JOBS.recoverStale,
        {},
        {
          repeat: { pattern: '*/5 * * * *' },
          jobId: 'studio-recover-stale',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register the studio recovery job: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Projects whose job is still in the queue (waiting, delayed or running). With one job at a
   * time a video can wait behind others for a while: that is not "stuck".
   */
  private async liveJobs(): Promise<{ projectIds: string[]; jobIds: string[] } | null> {
    try {
      const jobs = await this.queue.getJobs(['active', 'waiting', 'delayed', 'prioritized', 'paused']);
      return {
        projectIds: [
          ...new Set(
            jobs
              .map((j) => (j?.data as { projectId?: unknown } | undefined)?.projectId)
              .filter((id): id is string => typeof id === 'string' && !!id),
          ),
        ],
        jobIds: jobs.map((j) => String(j?.id ?? '')).filter(Boolean),
      };
    } catch (err) {
      this.logger.warn(`Studio queue not read for the stale check: ${(err as Error).message}`);
      return null;
    }
  }

  async process(job: Job) {
    switch (job.name) {
      case STUDIO_JOBS.process:
        return this.pipeline.runProcess(job.data as StudioProcessJobData);
      case STUDIO_JOBS.render:
        return this.pipeline.runRender(job.data as StudioRenderJobData, {
          retriesLeft: Math.max(0, (job.opts?.attempts ?? 1) - (job.attemptsMade ?? 0) - 1),
        });
      case STUDIO_JOBS.generateAsset:
        return this.pipeline.runGenerateAsset(job.data as StudioAssetJobData);
      case STUDIO_JOBS.pollAsset:
        return this.pipeline.runPollAsset(job.data as StudioAssetJobData);
      case STUDIO_JOBS.recoverStale: {
        const live = await this.liveJobs();
        // Without the queue's list nothing is called stuck (a waiting video is not stuck).
        if (!live) return { failed: 0, stuckRuns: 0 };
        const stuckRuns = await this.pipeline.sweepRuns(live.jobIds);
        return { failed: await this.pipeline.failStale(live.projectIds), stuckRuns };
      }
      case STUDIO_JOBS.analyzeReference:
        return this.references.runAnalysis(job.data as StudioReferenceJobData);
      case STUDIO_JOBS.translate:
        if (!this.translations) {
          this.logger.warn('Translation job skipped: the translation service is not loaded');
          return null;
        }
        return this.translations.runJob(job.data as StudioTranslationJobData).then(async (r) => {
          // FR-25: a translation that failed gives its credits back; a finished one closes its run.
          const d = job.data as StudioTranslationJobData;
          if (r?.status === 'failed' || r?.status === 'done') {
            await this.pipeline
              .finishTranslationRun(d.orgId, d.translationId, r.status === 'done' ? 'done' : 'failed')
              .catch(() => undefined);
          }
          return r;
        });
      case STUDIO_JOBS.avatarClip:
      case STUDIO_JOBS.avatarClipPoll:
        if (!this.avatarClips) {
          this.logger.warn('Presenter clip job skipped: the avatar clip service is not loaded');
          return null;
        }
        return job.name === STUDIO_JOBS.avatarClip
          ? this.avatarClips.runMake(job.data as StudioAvatarClipJobData)
          : this.avatarClips.runPoll(job.data as StudioAvatarClipJobData);
      case STUDIO_JOBS.background:
        if (!this.backgrounds) {
          this.logger.warn('Background job skipped: the background service is not loaded');
          return null;
        }
        {
          const data = job.data as StudioBackgroundJobData;
          const out = await this.backgrounds.runJob(data);
          await this.autoEdit?.afterBackground(data.orgId, data.projectId, out.status);
          return out;
        }
      default:
        this.logger.warn(`Unknown video-studio job: ${job.name}`);
        return null;
    }
  }
}

/** Anything that hands out providers: a ModuleRef or the Nest application itself. */
export interface StudioProviderSource {
  get<T>(token: Type<T>, options?: { strict?: boolean }): T;
}

export interface StudioInlineInput {
  orgId: string;
  projectId: string;
  /** Also run the final render after the AI edit. */
  render?: boolean;
  fromStep?: StudioStep;
  confirmCostUsd?: number;
}

/**
 * Runs the AI edit (and, with `render`, the final render) right here, without Redis or a queue
 * worker: the same steps the `process` and `render` jobs run. For local tests with
 * DISABLE_BACKGROUND_WORKERS=true and VIDEO_STUDIO_AI_DRY_RUN=true. Returns the project row.
 */
export async function runStudioPipelineInline(
  moduleRef: StudioProviderSource,
  input: StudioInlineInput,
): Promise<StudioProjectRow | null> {
  const studio = moduleRef.get(VideoStudioService, { strict: false });
  const pipeline = moduleRef.get(StudioPipelineService, { strict: false });
  const { orgId, projectId } = input;

  const before = await studio.findProject(orgId, projectId);
  if (!before) return null;
  await studio.setState(orgId, projectId, {
    status: 'processing',
    step:
      input.fromStep ??
      (projectPipeline(before).pipeline === 'faceless' ? 'narrate' : 'proxy'),
    progress: 0,
    error: null,
  });
  const processed = await pipeline.runProcess(
    {
      orgId,
      projectId,
      fromStep: input.fromStep,
      confirmCostUsd: input.confirmCostUsd,
    },
    { inline: true },
  );
  if (input.render && processed.status === 'editing') {
    await studio.setState(orgId, projectId, {
      status: 'rendering',
      step: 'render',
      progress: 0,
      error: null,
    });
    await pipeline.runRender({
      orgId,
      projectId,
      quality: 'final',
      prevStatus: 'editing',
    });
  }
  return studio.findProject(orgId, projectId);
}
