/**
 * Types for the Video Studio web recorder. The recorder never talks to the backend itself:
 * the host passes `uploadTake` (and gets `onTakesReady`), so the same UI runs with a mock.
 */

/** One teleprompter line. A plain string is fine too (the recorder gives it an id). */
export interface ScriptLine {
  /** Stable id from the script (kept in line marks so auto-cut can find the line). */
  id?: string;
  text: string;
  /** Optional short note shown above the line (e.g. "smile", "show the product"). */
  cue?: string;
}

export type ScriptInput = ReadonlyArray<ScriptLine | string>;

/** Why a line mark was written. `voice` marks come from speech and are the most exact. */
export type LineMarkSource = 'voice' | 'scroll' | 'manual' | 'start';

/** "Line N started at T ms into the take", written while recording. Auto-cut uses these. */
export interface LineMark {
  lineIndex: number;
  lineId: string;
  /** Milliseconds since the take started recording. */
  atMs: number;
  source: LineMarkSource;
}

/** What `uploadTake` gets with each chunk. */
export interface UploadChunkMeta {
  takeId: string;
  /** 1-based take number as the user sees it. */
  takeNumber: number;
  /** Id the upload function returned for an earlier chunk of this take (null for the first chunk). */
  uploadId: string | null;
  chunkIndex: number;
  chunkCount: number;
  /** Byte offset of this chunk in the whole take. */
  offset: number;
  totalBytes: number;
  isLast: boolean;
  mimeType: string;
  fileName: string;
  durationMs: number;
  marks: LineMark[];
  /** Aborted when the user cancels or the recorder unmounts. */
  signal: AbortSignal;
}

/** What `uploadTake` may return. All fields optional. */
export interface UploadChunkResult {
  /** Upload session id; passed back as `meta.uploadId` for the next chunks. */
  uploadId?: string;
  /** Anything the backend wants to hand back on the last chunk (asset id, url…). */
  assetId?: string;
  url?: string;
}

/**
 * Uploads one chunk of a take. Throw (or reject) to fail the chunk: the hook retries it, then
 * stops and lets the user resume from that chunk. Must be idempotent per (uploadId, chunkIndex).
 */
export type UploadTake = (chunk: Blob, meta: UploadChunkMeta) => Promise<UploadChunkResult | void>;

export type UploadStatus = 'idle' | 'uploading' | 'paused' | 'failed' | 'done';

export interface UploadState {
  status: UploadStatus;
  /** 0..1 */
  progress: number;
  uploadedBytes: number;
  totalBytes: number;
  /** Chunks the upload function has accepted (resume starts at the first missing one). */
  doneChunks: number;
  chunkCount: number;
  uploadId: string | null;
  error: string | null;
  result: UploadChunkResult | null;
}

/** A take as the recorder holds it. */
export interface RecordedTake {
  id: string;
  number: number;
  blob: Blob;
  /** Object URL for playback (revoked when the take is dropped or the recorder unmounts). */
  url: string;
  mimeType: string;
  durationMs: number;
  marks: LineMark[];
  createdAt: number;
  state: 'review' | 'kept';
}

/** A kept, uploaded take handed to `onTakesReady`. */
export interface ReadyTake {
  id: string;
  number: number;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
  marks: LineMark[];
  uploadId: string | null;
  result: UploadChunkResult | null;
  blob: Blob;
}

export type PrompterPlacement = 'overlay' | 'above';

export interface FaceDetectionOptions {
  /** Folder with the MediaPipe vision wasm files. Defaults to the jsDelivr copy of the installed version. */
  wasmBaseUrl?: string;
  /** Face detector model (.tflite). Defaults to Google's BlazeFace short range model. */
  modelAssetPath?: string;
}

export interface StudioRecorderProps {
  /** Teleprompter lines, in order. */
  script: ScriptInput;
  /** Uploads one chunk of a kept take (see `UploadTake`). */
  uploadTake: UploadTake;
  /** Called once with every kept take after all of them finished uploading and the user pressed "Use these takes". */
  onTakesReady: (takes: ReadyTake[]) => void;
  /** How many takes can be recorded (1 to 3). Default 3. */
  maxTakes?: number;
  /** Chunk size for uploads in bytes. Default 5 MB. */
  chunkSizeBytes?: number;
  /** Speech recognition language for voice-follow. Default `en-IN`. */
  speechLang?: string;
  /** Countdown before recording, in seconds (0 = none). Default 3. */
  countdownSeconds?: number;
  /** Longest take in seconds; recording stops by itself after it. Default 600. */
  maxTakeSeconds?: number;
  /** Video bitrate for MediaRecorder. Default 5 Mbps. */
  videoBitsPerSecond?: number;
  /** MediaPipe face detection settings, or `false` to turn face hints off. */
  faceDetection?: FaceDetectionOptions | false;
  /** Starting teleprompter settings. */
  initialPrompter?: Partial<PrompterSettings>;
  /** Called when the user cancels / leaves (optional "Close" button). */
  onCancel?: () => void;
  /**
   * A take the person removed or re-recorded (its id is the `meta.takeId` its chunks carried), so
   * the host can drop what it already stored for it.
   */
  onTakeDropped?: (takeId: string) => void;
  /**
   * Each new value (above 0) starts a take, as if Record was pressed: the recorder scrolls into
   * view and starts as soon as the camera is on. A blocked camera shows its error on the stage.
   */
  startSignal?: number;
  /** Ask the camera for an upright (9:16) picture, for a Reel / Short. */
  portrait?: boolean;
}

export interface PrompterSettings {
  /** Fixed scrolling speed in words per minute. */
  wpm: number;
  fontSize: number;
  mirror: boolean;
  highlight: boolean;
  voiceFollow: boolean;
  placement: PrompterPlacement;
  countdown: boolean;
  guide: boolean;
}

/** Normalised face box in the camera frame (not mirrored): 0..1 of width / height. */
export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Eye line (0..1 of height) when the detector gives eye keypoints. */
  eyeY?: number;
}

export type FramingHintKey =
  | 'noFace'
  | 'moveLeft'
  | 'moveRight'
  | 'comeCloser'
  | 'moveBack'
  | 'eyesLow'
  | 'eyesHigh'
  | 'tooDark'
  | 'tooBright'
  | 'tooNoisy'
  | 'micSilent'
  | 'good';
