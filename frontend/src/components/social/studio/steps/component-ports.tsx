'use client';

import type { ComponentType, ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { Alert, Center, FileButton, Button, List, Loader, Stack, Text } from '@mantine/core';
import { IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type {
  StudioAsset,
  StudioBrollKind,
  StudioOrgSettings,
  StudioRecordingChecks,
  StudioVideoProviderId,
  TimelineV1,
} from '@/services/video-studio.service';
import type { StudioReviewApi } from '@/services/video-studio-review.service';

/**
 * Ports for the two Studio components that are built on their own branches and merged later:
 * the web recorder (vs-web-recorder) and the timeline editor (vs-editor). This file is the only
 * place that names their module paths. Until a branch is merged its import fails and a small
 * built-in stand-in is shown, so the Record and Edit steps work either way.
 */

// ---------------- Recorder port ----------------

export interface StudioRecorderTake {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  checks: StudioRecordingChecks;
}

export interface StudioRecorderProps {
  /** The project the takes are uploaded to. */
  projectId: string;
  /** The approved script; `lines` is what the teleprompter scrolls. */
  script: { lines: Array<{ id: string; text: string }>; title?: string; language?: string };
  /** Takes the person may still record in this session. */
  maxTakes: number;
  settings: { teleprompter: StudioOrgSettings['teleprompter'] };
  /** The person finished recording and kept these takes. */
  onTakesReady(takes: StudioRecorderTake[]): void;
  /** Sends one take to the server; `onProgress` gets 0..1. Rejects with a readable error. */
  uploadTake(take: StudioRecorderTake, onProgress: (fraction: number) => void): Promise<void>;
  /** Each new value (above 0) starts a take ("Record now" on the step's card). */
  startSignal?: number;
  /** The video is upright (9:16): ask the camera for an upright picture. */
  portrait?: boolean;
}

// ---------------- Editor port ----------------

export interface StudioEditorSwapInput {
  kind: StudioBrollKind;
  productId?: string;
  assetId?: string;
  prompt?: string;
}
export interface StudioEditorRegenerateInput {
  prompt?: string;
  provider?: StudioVideoProviderId;
  model?: string;
}
export interface StudioEditorProductMedia {
  productId: string;
  productName: string;
  kind: 'image' | 'video';
  url: string;
}
export interface StudioEditorMusicTrack {
  trackKey: string;
  title: string;
  previewUrl?: string | null;
}

export interface StudioEditorActions {
  /** Saves right now (the step also saves by itself a moment after every `onChange`). */
  save(timeline: TimelineV1): Promise<void>;
  /** Puts other media in a B-roll clip. Resolves with the timeline as the server now holds it. */
  swapBroll(brollId: string, input: StudioEditorSwapInput): Promise<TimelineV1 | null>;
  /**
   * Makes an AI or showcase clip again. A paid clip first shows its cost and asks the person;
   * resolves with null when they say no. The new clip arrives later through `timeline`.
   */
  regenerateBroll(brollId: string, input?: StudioEditorRegenerateInput): Promise<StudioAsset | null>;
  /** Renders a low-resolution preview and resolves with a playable link. */
  renderPreview(): Promise<string>;
  /**
   * "Import from Flow": a clip the person downloaded from Google Flow goes on this B-roll clip
   * (0 cost, no extension needed). Resolves with the timeline as the server now holds it.
   */
  importFlowClip?(brollId: string, file: File): Promise<TimelineV1 | null>;
  listProductMedia?(): Promise<StudioEditorProductMedia[]>;
  listMusic?(): Promise<StudioEditorMusicTrack[]>;
  /** "Swap tool": open the "Generate with" picker for this B-roll clip. */
  openGenerateWith?(brollId: string): void;
}

/** Turns on the review loop (comments, Apply comments, versions, approve) around the editor. */
export interface StudioEditorReview {
  api: StudioReviewApi;
  projectId: string;
  skillIds?: string[];
  currentUserId?: string | null;
  /** "Post" after approve: open the Publish step. */
  onPost?(): void;
  /** A new version landed or one was restored: reload the project. */
  onTimelineChanged?(): void;
  /** Save the editor's pending edits now (before a version is saved from them). */
  flush?(): Promise<void>;
}

export interface StudioEditorProps {
  timeline: TimelineV1;
  onChange(timeline: TimelineV1): void;
  /** Playable link for a Timeline media key (`mediaKey`, `takeKey`, `trackKey`). */
  mediaResolver(key: string): Promise<string>;
  actions: StudioEditorActions;
  /** This video's B-roll clips (the swap picker offers the ready ones). */
  assets?: StudioAsset[];
  review?: StudioEditorReview;
  /** Extra controls at the top of the Captions panel (the caption writing). */
  captionsExtra?: ReactNode;
  /** Preview only: caption word → how it is drawn in the chosen writing. */
  captionDisplay?: Record<string, string>;
}

// ---------------- Stand-ins (shown until the branches are merged) ----------------

function RecorderStandIn({ uploadTake, onTakesReady }: StudioRecorderProps) {
  const { t } = useT();
  const pick = (file: File | null) => {
    if (!file) return;
    const take: StudioRecorderTake = { blob: file, mimeType: file.type, durationMs: 0, checks: {} };
    uploadTake(take, () => undefined).then(
      () => onTakesReady([take]),
      () => undefined, // the Record step already shows the error and a way to continue
    );
  };
  return (
    <Alert color="primary" variant="light">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{t('webStudioSteps.record.placeholderNote')}</Text>
        <FileButton onChange={pick} accept="video/*">
          {(props) => (
            <Button {...props} size="xs" leftSection={<IconUpload size={14} />}>
              {t('webStudioSteps.record.placeholderUpload')}
            </Button>
          )}
        </FileButton>
      </Stack>
    </Alert>
  );
}

const sec = (ms: number) => (Math.max(0, ms) / 1000).toFixed(1);

/** Length of a timeline in ms: the furthest end of any A-roll or B-roll clip. */
export function studioTimelineEndMs(timeline: TimelineV1): number {
  const aroll = timeline.aroll.map((clip) => clip.atMs + Math.round((clip.srcOutMs - clip.srcInMs) / (clip.speed || 1)));
  const broll = timeline.broll.map((clip) => clip.atMs + clip.durMs);
  return Math.max(0, ...aroll, ...broll);
}

function EditorStandIn({ timeline }: StudioEditorProps) {
  const { t } = useT();
  return (
    <Stack gap="xs">
      <Alert color="primary" variant="light">
        <Text size="sm">{t('webStudioSteps.edit.placeholderNote')}</Text>
      </Alert>
      <List size="sm" spacing={4}>
        <List.Item>
          {t('webStudioSteps.edit.sum.length', { sec: sec(studioTimelineEndMs(timeline)), aspect: timeline.aspect })}
        </List.Item>
        <List.Item>{t('webStudioSteps.edit.sum.aroll', { count: timeline.aroll.length })}</List.Item>
        <List.Item>
          {t('webStudioSteps.edit.sum.broll', { count: timeline.broll.length })}
          {timeline.broll.length > 0 && (
            <List withPadding size="sm">
              {timeline.broll.map((clip) => (
                <List.Item key={clip.id}>
                  {t('webStudioSteps.edit.sum.brollRow', {
                    kind: t(`webStudioSteps.edit.kind.${clip.kind}`),
                    at: sec(clip.atMs),
                    dur: sec(clip.durMs),
                  })}
                </List.Item>
              ))}
            </List>
          )}
        </List.Item>
        <List.Item>
          {timeline.captions?.words.length
            ? t('webStudioSteps.edit.sum.captionsOn', { count: timeline.captions.words.length })
            : t('webStudioSteps.edit.sum.captionsOff')}
        </List.Item>
        <List.Item>
          {timeline.audio.music ? t('webStudioSteps.edit.sum.musicOn') : t('webStudioSteps.edit.sum.musicOff')}
        </List.Item>
        <List.Item>{t('webStudioSteps.edit.sum.look', { look: timeline.look.preset })}</List.Item>
        <List.Item>{t('webStudioSteps.edit.sum.overlays', { count: timeline.overlays.length })}</List.Item>
      </List>
    </Stack>
  );
}

// ---------------- Lazy loaders ----------------

function PortLoading() {
  return (
    <Center mih={160}>
      <Loader size="sm" />
    </Center>
  );
}

/** A missing module is the normal "not merged yet" case; anything else is a real load error worth a log line. */
function noteLoadError(name: string, err: unknown) {
  const e = err as { code?: string; message?: string } | null;
  const missing = e?.code === 'MODULE_NOT_FOUND' || /cannot find module|module not found/i.test(e?.message ?? '');
  if (!missing) console.warn(`Video Studio ${name} could not be loaded; showing the simple version.`, err);
}

// The recorder and editor are loaded on demand (camera / canvas code stays out of the page
// bundle); a load error falls back to the simple stand-in.

async function loadRecorder(): Promise<ComponentType<StudioRecorderProps>> {
  try {
    const mod = await import('./RecorderAdapter');
    return mod.default;
  } catch (err) {
    noteLoadError('recorder', err);
    return RecorderStandIn;
  }
}

async function loadEditor(): Promise<ComponentType<StudioEditorProps>> {
  try {
    const mod = await import('./EditorAdapter');
    return mod.default;
  } catch (err) {
    noteLoadError('editor', err);
    return EditorStandIn;
  }
}

/** The web recorder when its branch is merged, else the upload stand-in. Client only (camera APIs). */
export const StudioRecorderPort = dynamic<StudioRecorderProps>(loadRecorder, { ssr: false, loading: PortLoading });

/** The timeline editor when its branch is merged, else the read-only summary. Client only. */
export const StudioEditorPort = dynamic<StudioEditorProps>(loadEditor, { ssr: false, loading: PortLoading });
