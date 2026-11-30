import {
  escapeHtml as e,
  type SceneOverlay,
  type VideoAspect,
  videoSize,
} from './video-plan.util.js';

export interface OverlayStyle {
  primary: string;
  accent: string;
  /** True when a photo sits under the overlay (adds a readability scrim). */
  onPhoto: boolean;
  /** CSS background behind the logo; null/undefined = no card (the logo as it is). */
  logoCard?: string | null;
}

/** Noto covers Devanagari, Bengali, Tamil, Arabic etc. (fonts-noto-core in the image). */
const FONT_STACK =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', 'Noto Sans Arabic', 'Liberation Sans', sans-serif";

/**
 * One transparent overlay frame. Text stays inside the platform-safe area (Reels/Status put
 * UI over the top ~12% and bottom ~18% of a 9:16 frame).
 */
export function overlayHtml(
  overlay: SceneOverlay,
  aspect: VideoAspect,
  style: OverlayStyle,
): string {
  const { width: W, height: H } = videoSize(aspect);
  const tall = aspect === '9:16';
  const padTop = tall ? 230 : 90;
  const padBottom = tall ? 360 : 110;
  const titleSize =
    overlay.title.length > 60 ? 62 : overlay.title.length > 30 ? 76 : 92;

  const scrim = style.onPhoto
    ? overlay.layout === 'product' || overlay.layout === 'caption'
      ? 'linear-gradient(to bottom, rgba(0,0,0,0.25) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.78) 100%)'
      : 'rgba(0,0,0,0.55)'
    : 'transparent';

  const centered = ['intro', 'quote', 'offer', 'outro'].includes(
    overlay.layout,
  );
  const body = (() => {
    switch (overlay.layout) {
      case 'product':
      case 'caption':
        return `
          ${overlay.badge ? `<div class="badge">${e(overlay.badge)}</div>` : ''}
          <h1 style="font-size:${titleSize}px">${e(overlay.title)}</h1>
          ${overlay.price ? `<div class="price">${e(overlay.price)}</div>` : ''}
          ${overlay.subtitle ? `<p class="sub clamp3">${e(overlay.subtitle)}</p>` : ''}`;
      case 'quote':
        return `
          <div class="mark">“</div>
          <p class="quote clamp6">${e(overlay.title)}</p>
          ${overlay.subtitle ? `<p class="author">— ${e(overlay.subtitle)}</p>` : ''}`;
      case 'offer':
        return `
          <div class="badge big">${e(overlay.badge || 'Offer')}</div>
          <h1 style="font-size:${titleSize}px">${e(overlay.title)}</h1>
          ${overlay.subtitle ? `<p class="sub clamp4">${e(overlay.subtitle)}</p>` : ''}`;
      case 'outro':
        return `
          ${overlay.logoUrl ? `<img class="logo" src="${e(overlay.logoUrl)}" alt="">` : ''}
          <h1 style="font-size:${Math.min(titleSize, 84)}px">${e(overlay.title)}</h1>
          ${overlay.subtitle ? `<div class="cta">${e(overlay.subtitle)}</div>` : ''}
          ${overlay.footer ? `<p class="sub">${e(overlay.footer)}</p>` : ''}`;
      default:
        return `
          ${overlay.badge ? `<div class="badge">${e(overlay.badge)}</div>` : ''}
          <h1 style="font-size:${titleSize}px">${e(overlay.title)}</h1>
          ${overlay.subtitle ? `<p class="sub clamp4">${e(overlay.subtitle)}</p>` : ''}`;
    }
  })();

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
    body { font-family: ${FONT_STACK}; color: #fff; -webkit-font-smoothing: antialiased; }
    .frame { position: absolute; inset: 0; background: ${scrim}; display: flex; flex-direction: column;
      justify-content: ${centered ? 'center' : 'flex-end'}; align-items: ${centered ? 'center' : 'flex-start'};
      text-align: ${centered ? 'center' : 'left'}; padding: ${padTop}px 84px ${padBottom}px; gap: 22px; }
    .brand { position: absolute; top: ${tall ? 150 : 48}px; left: 84px; font-size: 30px; font-weight: 700;
      letter-spacing: 0.02em; opacity: 0.95; text-shadow: 0 2px 8px rgba(0,0,0,0.35); }
    h1 { font-weight: 800; line-height: 1.08; letter-spacing: -0.01em; text-shadow: 0 3px 18px rgba(0,0,0,0.35); max-width: 100%; overflow-wrap: anywhere; }
    .sub { font-size: 40px; line-height: 1.3; opacity: 0.94; max-width: 100%; }
    .clamp3, .clamp4, .clamp6 { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
    .clamp3 { -webkit-line-clamp: 3; } .clamp4 { -webkit-line-clamp: 4; } .clamp6 { -webkit-line-clamp: 6; }
    .badge { background: ${style.accent}; color: #111; font-weight: 800; font-size: 30px; padding: 10px 24px;
      border-radius: 999px; text-transform: uppercase; letter-spacing: 0.06em; }
    .badge.big { font-size: 40px; padding: 14px 34px; }
    .price { background: ${style.primary}; color: #fff; font-weight: 800; font-size: 52px; padding: 12px 30px; border-radius: 18px; }
    .mark { font-size: 220px; line-height: 0.6; color: ${style.accent}; font-family: Georgia, serif; }
    .quote { font-size: 58px; line-height: 1.3; font-weight: 600; max-width: 100%; }
    .author { font-size: 38px; opacity: 0.9; }
    .logo { max-width: 360px; max-height: 220px; object-fit: contain; border-radius: 18px;
      ${style.logoCard ? `background: ${style.logoCard}; padding: 16px;` : 'filter: drop-shadow(0 2px 6px rgba(0,0,0,0.35));'} }
    .cta { background: ${style.onPhoto ? style.primary : '#fff'}; color: ${style.onPhoto ? '#fff' : style.primary};
      font-weight: 800; font-size: 46px; padding: 22px 46px; border-radius: 999px; }
  </style></head><body>
    <div class="frame">${body}</div>
    ${overlay.footer && overlay.layout !== 'outro' ? `<div class="brand">${e(overlay.footer)}</div>` : ''}
  </body></html>`;
}
