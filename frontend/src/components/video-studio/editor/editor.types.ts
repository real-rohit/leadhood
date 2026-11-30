/** Props and callbacks of <StudioEditor>. Backend calls come in through these, so the editor has no API code. */
import type { ReactNode, Ref } from 'react';
import type { BrollClip, BrollKind, Timeline } from './timeline.types';

/** What a media key is used for, so the resolver can look in the right place. */
export type MediaRefKind = 'take' | 'broll' | 'music' | 'overlay';

export interface MediaRef {
  kind: MediaRefKind;
  key: string;
}

export interface ResolvedMedia {
  /** Playable / showable URL (signed URLs are fine). Empty string = nothing to play (e.g. music in a demo). */
  url: string;
  type: 'video' | 'image' | 'audio';
  /** Small picture for the timeline and pickers. Falls back to `url` for images. */
  thumbUrl?: string;
  /** Full length of the source, if known. For takes it limits how far a clip end can be trimmed. */
  durationMs?: number;
  /** Human name shown in panels (e.g. a music track title). */
  label?: string;
  /** Audio peaks if already known (skips decoding the file for the waveform). */
  peaks?: { peaks: number[]; durationMs: number };
}

/**
 * Turns a media key from the timeline into something the browser can show. Called often
 * while playing, so keep it synchronous and cheap (pre-fetch signed URLs and look them up).
 * Return null while a key is unknown or still generating: the editor shows a placeholder.
 */
export type MediaResolver = (ref: MediaRef) => ResolvedMedia | null;

/** What a picker returns for a B-roll slot. */
export interface PickedMedia {
  mediaKey: string;
  kind: BrollKind;
  /** Suggested length; the slot keeps its own length when omitted. */
  durMs?: number;
}

export interface MusicOption {
  trackKey: string;
  label: string;
}

export interface StudioEditorActions {
  /** Open the product photos / videos picker for a B-roll slot. Resolve null when cancelled. */
  pickMedia?: (req: {
    slot: BrollClip | null;
    accept: Array<'image' | 'video'>;
  }) => Promise<PickedMedia | null>;
  /**
   * Make new AI media for a slot from a prompt. Resolve the fields to change (usually mediaKey,
   * kind 'ai_video' / 'ai_image' and prompt), or null/void when the parent updates the timeline
   * itself later (e.g. after a Veo job finishes).
   */
  regenerateBroll?: (
    slot: BrollClip,
    prompt: string,
  ) => Promise<Partial<Omit<BrollClip, 'id'>> | null | void>;
  /** Pick a music track (when `musicOptions` is not enough). */
  pickMusic?: () => Promise<MusicOption | null>;
  /** Pick a logo image for a logo overlay; resolve its media key. */
  pickLogo?: () => Promise<string | null>;
  /** Quick low-res render to check the cut. */
  previewRender?: (timeline: Timeline) => Promise<unknown>;
  /** Full-quality render (then publish to social happens outside the editor). */
  finalRender?: (timeline: Timeline) => Promise<unknown>;
  /** "Swap tool": open the "Generate with" picker for a scene (the parent shows it). */
  swapTool?: (slot: BrollClip) => void;
}

/** A review comment as the editor draws it (marker on the timeline, pin on the frame). */
export interface EditorComment {
  id: string;
  startMs: number;
  endMs: number;
  /** Frame pin, 0–1 of the width / height. */
  x?: number | null;
  y?: number | null;
  status: 'open' | 'resolved';
  /** Short label on the marker / pin (usually its number). */
  label: string;
  /** Hover text. */
  title?: string;
}

/** A comment being written: where the pin / range sits before it is saved. */
export interface EditorCommentDraft {
  startMs: number;
  endMs: number;
  x?: number | null;
  y?: number | null;
}

/** Turns on the review layer: comments row, pins on the preview, a side panel tab and phone view. */
export interface EditorReviewProps {
  comments: EditorComment[];
  activeCommentId?: string | null;
  draft?: EditorCommentDraft | null;
  onSelectComment?: (id: string) => void;
  /** The person tapped the preview: drop a pin there (the editor pauses first). */
  onPinFrame?: (pin: { x: number; y: number; timeMs: number }) => void;
  /** The person dragged across the comments row (or tapped it: start = end). */
  onRangeComment?: (range: { startMs: number; endMs: number }) => void;
  /** Content of the side panel's review tab (comments, versions). */
  panel: ReactNode;
  /** Name of that tab. */
  panelLabel: string;
  /** Primary action for this moment (Apply comments / Approve / Post), shown in the toolbar or the phone's bottom bar. */
  primary?: ReactNode;
  /** Open the review tab when this changes (e.g. after a pin is dropped). */
  focusKey?: string | number;
}

/** Imperative handle for the parent (seek to a comment, read the playhead to time a new comment). */
export interface StudioEditorHandle {
  seek: (ms: number) => void;
  pause: () => void;
  playheadMs: () => number;
}

export interface StudioEditorProps {
  /** The Timeline v1 being edited (controlled). */
  timeline: Timeline;
  /** Called with the next timeline after every edit (one call per finished drag). */
  onChange: (next: Timeline) => void;
  mediaResolver: MediaResolver;
  actions?: StudioEditorActions;
  /** Music tracks to offer in the Audio panel. */
  musicOptions?: MusicOption[];
  /** Look preset ids to offer (default LOOK_PRESETS). Unknown ids show as their id. */
  lookPresets?: readonly string[];
  /** Caption style ids to offer (default CAPTION_STYLES). */
  captionStyles?: readonly string[];
  /** Disable editing (e.g. while a final render runs). */
  readOnly?: boolean;
  /** Minimum pixel height of the timeline area. */
  timelineHeight?: number;
  /** Review layer (comments, pins, safe zones, phone view). */
  review?: EditorReviewProps;
  /** Parent handle (seek, pause, read the playhead). */
  handleRef?: Ref<StudioEditorHandle>;
  /** Extra controls at the top of the Captions panel (e.g. the caption writing). */
  captionsExtra?: ReactNode;
  /**
   * Preview only: caption word (as saved) → how it is drawn (e.g. Hinglish in Roman letters).
   * The saved timeline keeps its words.
   */
  captionDisplay?: Record<string, string>;
}
