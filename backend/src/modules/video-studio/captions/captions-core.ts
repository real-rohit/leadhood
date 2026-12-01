/**
 * The caption core (frontend/src/components/video-studio/captions/core), loaded from the
 * generated bundle into a Node vm sandbox. Its pure functions (resolveCaptionSpec) run here
 * exactly as they run in the browser and in the render page, so the zoom / SFX cues the
 * backend hands to ffmpeg always match what the page draws.
 */
import { createContext, runInContext } from 'node:vm';
import {
  CAPTIONS_RUNTIME_HASH,
  CAPTIONS_RUNTIME_JS,
} from './captions-runtime.generated.js';

export type CaptionAspect = '9:16' | '1:1' | '16:9' | '4:5';

/** Timeline v1, the fields this layer reads (others pass through untouched). */
export interface CaptionTimeline {
  version?: 1;
  aspect: CaptionAspect;
  fps?: number;
  durationMs?: number;
  captions?: {
    styleId: string;
    words: { text: string; startMs: number; endMs: number }[];
    keywords?: string[];
    options?: Record<string, unknown>;
  };
  overlays?: {
    kind: 'logo' | 'lower_third' | 'cta' | 'text';
    atMs: number;
    durMs: number;
    props?: Record<string, unknown>;
  }[];
  brand?: {
    primary?: string;
    accent?: string;
    logoSrc?: string;
    name?: string;
  };
  [key: string]: unknown;
}

export interface ZoomCue {
  atMs: number;
  durMs: number;
  scale: number;
}
export type SfxName = 'whoosh' | 'pop' | 'swoosh_soft' | 'sting';
export interface SfxCue {
  atMs: number;
  name: SfxName;
  gain: number;
}

/** The parts of ResolvedCaptionSpec the backend reads (the page reads all of it). */
export interface ResolvedCaptionSpec {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  presetId: string;
  font: {
    id: string;
    family: string;
    files: { family: string; weight: string; file: string }[];
  };
  pages: {
    startMs: number;
    endMs: number;
    lines: { words: { text: string; emphasis: boolean }[] }[];
  }[];
  overlays: {
    kind: string;
    atMs: number;
    durMs: number;
    props: Record<string, unknown>;
  }[];
  zoomCues: ZoomCue[];
  sfxCues: SfxCue[];
  brand: { logoSrc?: string; name?: string };
  [key: string]: unknown;
}

interface CaptionsCore {
  resolveCaptionSpec(
    input: CaptionTimeline,
    size?: { width?: number; height?: number },
  ): ResolvedCaptionSpec;
  PRESET_IDS: string[];
  FAMILY_IDS: string[];
  LOOK_IDS: string[];
  PRESETS: Record<string, { label: string; entrance: string; highlight: string }>;
  CAPTIONS_RUNTIME_VERSION: number;
}

let core: CaptionsCore | null = null;

export function captionsCore(): CaptionsCore {
  if (core) return core;
  // Only pure code runs here (no DOM); Intl is passed for the grapheme splitter.
  const sandbox: Record<string, unknown> = {
    Intl,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
  };
  sandbox.globalThis = sandbox;
  const ctx = createContext(sandbox);
  runInContext(CAPTIONS_RUNTIME_JS, ctx, {
    filename: `captions-runtime-${CAPTIONS_RUNTIME_HASH}.js`,
    timeout: 2000,
  });
  const loaded = sandbox.VentaCaptions as CaptionsCore | undefined;
  if (!loaded?.resolveCaptionSpec)
    throw new Error('Caption runtime did not load');
  core = loaded;
  return core;
}

/**
 * Resolves a timeline. The result crosses the vm boundary as JSON so callers get plain objects
 * of this realm (deepEqual, instanceof Array etc. behave).
 */
export function resolveCaptions(
  timeline: CaptionTimeline,
  size?: { width?: number; height?: number },
): ResolvedCaptionSpec {
  return JSON.parse(
    JSON.stringify(captionsCore().resolveCaptionSpec(timeline, size)),
  ) as ResolvedCaptionSpec;
}

export function captionPresetIds(): string[] {
  return [...captionsCore().PRESET_IDS];
}

/** The caption style catalog for MCP: animation families, colour looks and every style id. */
export function captionStyleCatalog(filter: { family?: string; look?: string } = {}) {
  const c = captionsCore();
  const families = c.FAMILY_IDS.map((id) => ({
    id,
    name: c.PRESETS[id].label,
    entrance: c.PRESETS[id].entrance,
    highlight: c.PRESETS[id].highlight,
  }));
  const looks = [...c.LOOK_IDS];
  const styles = c.PRESET_IDS.map((id) => {
    const [family, look = 'classic'] = id.split('__');
    return { id, family, look };
  }).filter(
    (s) =>
      (!filter.family || s.family === filter.family) &&
      (!filter.look || s.look === filter.look),
  );
  return { total: c.PRESET_IDS.length, families, looks, count: styles.length, styles };
}
