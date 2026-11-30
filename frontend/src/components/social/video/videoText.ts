import type { AppKey, AppT } from '@/i18n/app';
import type {
  MarketingVideo,
  VideoAspect,
  VideoStyle,
  VideoTemplate,
  VideoTransition,
} from '@/services/videos.service';

/** i18n keys for each template's name, one-line description and title field label. */
export const TEMPLATE_TEXT: Record<VideoTemplate, { name: AppKey; desc: AppKey; headline: AppKey }> = {
  product_spotlight: {
    name: 'webVideo.tpl.productSpotlight',
    desc: 'webVideo.tpl.productSpotlightDesc',
    headline: 'webVideo.text.headline',
  },
  new_arrivals: {
    name: 'webVideo.tpl.newArrivals',
    desc: 'webVideo.tpl.newArrivalsDesc',
    headline: 'webVideo.tpl.newArrivalsHeadline',
  },
  catalogue: {
    name: 'webVideo.tpl.catalogue',
    desc: 'webVideo.tpl.catalogueDesc',
    headline: 'webVideo.tpl.catalogueHeadline',
  },
  offer: {
    name: 'webVideo.tpl.offer',
    desc: 'webVideo.tpl.offerDesc',
    headline: 'webVideo.tpl.offerHeadline',
  },
  testimonial: {
    name: 'webVideo.tpl.testimonial',
    desc: 'webVideo.tpl.testimonialDesc',
    headline: 'webVideo.text.headline',
  },
  showcase: {
    name: 'webVideo.tpl.showcase',
    desc: 'webVideo.tpl.showcaseDesc',
    headline: 'webVideo.tpl.showcaseHeadline',
  },
  before_after: {
    name: 'webVideo.tpl.beforeAfter',
    desc: 'webVideo.tpl.beforeAfterDesc',
    headline: 'webVideo.text.headline',
  },
};

export const ASPECT_LABEL: Record<VideoAspect, AppKey> = {
  '9:16': 'webVideo.aspect.reels',
  '1:1': 'webVideo.aspect.square',
  '4:5': 'webVideo.aspect.portrait',
  '16:9': 'webVideo.aspect.wide',
};

export const STYLE_LABEL: Record<VideoStyle, AppKey> = {
  bold: 'webVideo.style.bold',
  elegant: 'webVideo.style.elegant',
  minimal: 'webVideo.style.minimal',
};

export const TRANSITION_LABEL: Record<VideoTransition, AppKey> = {
  wipe: 'webVideo.transition.wipe',
  slide: 'webVideo.transition.slide',
  zoom: 'webVideo.transition.zoom',
  fade: 'webVideo.transition.fade',
  mix: 'webVideo.transition.mix',
};

/** Shown name of a template; an id the frontend doesn't know yet reads as words. */
export function templateName(t: AppT, id: string): string {
  const text = TEMPLATE_TEXT[id as VideoTemplate];
  return text ? t(text.name) : id.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function templateDesc(t: AppT, id: string): string {
  const text = TEMPLATE_TEXT[id as VideoTemplate];
  return text ? t(text.desc) : '';
}

/** Title shown on a library card. */
export function videoTitle(t: AppT, v: MarketingVideo): string {
  if (v.template === 'heygen') return v.options.heygen?.title || t('webVideo.lib.kindAvatar');
  // A captioned copy is named "<title> (captions)" in Marketing Materials.
  if (v.template === 'heygen_captions') return v.name || t('webVideo.lib.kindCaptions');
  return v.options.headline?.trim() || templateName(t, v.template);
}
