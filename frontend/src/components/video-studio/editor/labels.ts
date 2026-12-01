/** i18n keys for the ids in a timeline (looks, kinds, motions…). Unknown ids show as they are. */
import type { AppKey, AppT } from '@/i18n/app';

export const LOOK_LABEL: Record<string, AppKey> = {
  natural: 'webVideoEditor.look.natural',
  warm: 'webVideoEditor.look.warm',
  cool: 'webVideoEditor.look.cool',
  vivid: 'webVideoEditor.look.vivid',
  cinematic: 'webVideoEditor.look.cinematic',
  mono: 'webVideoEditor.look.mono',
};

export const CAPTION_STYLE_LABEL: Record<string, AppKey> = {
  bold_pop: 'webVideoEditor.captionStyle.bold_pop',
  clean: 'webVideoEditor.captionStyle.clean',
  karaoke: 'webVideoEditor.captionStyle.karaoke',
  boxed: 'webVideoEditor.captionStyle.boxed',
  // Animated presets (vs-captions)
  pop: 'webVideoStudio.preset.pop',
  bounce: 'webVideoStudio.preset.bounce',
  typewriter: 'webVideoStudio.preset.typewriter',
  slide_lines: 'webVideoStudio.preset.slide_lines',
  emoji_emphasis: 'webVideoStudio.preset.emoji_emphasis',
  hormozi: 'webVideoStudio.preset.hormozi',
  minimal: 'webVideoStudio.preset.minimal',
  neon_glow: 'webVideoStudio.preset.neon_glow',
  kinetic_slam: 'webVideoStudio.preset.kinetic_slam',
};

export const BROLL_KIND_LABEL: Record<string, AppKey> = {
  product_photo: 'webVideoEditor.kind.product_photo',
  product_video: 'webVideoEditor.kind.product_video',
  ai_video: 'webVideoEditor.kind.ai_video',
  ai_image: 'webVideoEditor.kind.ai_image',
  stock: 'webVideoEditor.kind.stock',
};

export const MOTION_LABEL: Record<string, AppKey> = {
  kenburns_in: 'webVideoEditor.motion.kenburns_in',
  kenburns_out: 'webVideoEditor.motion.kenburns_out',
  pan_left: 'webVideoEditor.motion.pan_left',
  pan_right: 'webVideoEditor.motion.pan_right',
  none: 'webVideoEditor.motion.none',
};

export const TRANSITION_LABEL: Record<string, AppKey> = {
  cut: 'webVideoEditor.transition.cut',
  fade: 'webVideoEditor.transition.fade',
  slide: 'webVideoEditor.transition.slide',
  zoom: 'webVideoEditor.transition.zoom',
};

export const OVERLAY_LABEL: Record<string, AppKey> = {
  logo: 'webVideoEditor.overlay.logo',
  lower_third: 'webVideoEditor.overlay.lower_third',
  cta: 'webVideoEditor.overlay.cta',
  text: 'webVideoEditor.overlay.text',
  sticker: 'webVideoPro.overlay.sticker',
  shape: 'webVideoPro.overlay.shape',
};

export const POSITION_LABEL: Record<string, AppKey> = {
  top_left: 'webVideoEditor.position.top_left',
  top_right: 'webVideoEditor.position.top_right',
  bottom_left: 'webVideoEditor.position.bottom_left',
  bottom_right: 'webVideoEditor.position.bottom_right',
  top: 'webVideoEditor.position.top',
  center: 'webVideoEditor.position.center',
  bottom: 'webVideoEditor.position.bottom',
};

/** Label for an id from one of the maps above, or the id itself. */
export function label(
  t: AppT,
  map: Record<string, AppKey>,
  id: string,
): string {
  const key = map[id];
  return key ? t(key) : id;
}
