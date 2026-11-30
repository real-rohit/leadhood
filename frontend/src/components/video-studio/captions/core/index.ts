/** Caption + motion layer core (framework-free). See ../README.md. */
export * from './types';
export { FONTS, FONT_IDS, fontFor } from './fonts';
export { DEFAULT_PALETTE, resolvePalette, safeColor, withAlpha } from './palette';
export { PRESETS, FAMILY_IDS } from './presets';
export { CAPTION_STYLE_IDS as PRESET_IDS } from './styles';
export { CAPTION_LOOKS, CAPTION_STYLE_IDS, LOOK_IDS, getPreset, parseStyleId, presetIdFor, styleIdOf } from './styles';
export { emphasisMask, emojiFor, isNumberish, normalizeToken } from './keywords';
export { breakLines, frameSize, groupWords, normalizeWords, safeAreaFor, wordWidthEm } from './layout';
export { resolveCaptionSpec, normalizeOverlays, planSfx, planZooms, resolvePolish, safeImageSrc } from './spec';
export { mountCaptions, graphemes, type GsapLike, type GsapTimeline, type MountOptions, type MountedCaptions } from './runtime';

/** Bumped when the runtime's output changes in a way a stored render should know about. */
export const CAPTIONS_RUNTIME_VERSION = 1;
