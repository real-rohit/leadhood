/**
 * Entry for the render page bundle (scripts/video-studio/build-captions-runtime.mjs): exposes the
 * core as `globalThis.VentaCaptions`. Pure functions (resolveCaptionSpec) also run in Node's vm,
 * so the backend computes zoom / SFX cues with exactly this code.
 */
import * as core from './index';

(globalThis as unknown as { VentaCaptions: typeof core }).VentaCaptions = core;
