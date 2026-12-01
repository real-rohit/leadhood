/*
 * Every product-image number in one place. All values are measured on the current files in
 * frontend/public/marketing/. Rects, rings and points are percentages of the NATURAL image
 * (x/w of its width, y/h of its height). Never mirror these in RTL: screenshots are always LTR.
 */

export type ImgDef = { readonly src: string; readonly w: number; readonly h: number };

export const IMG = {
  agentFilmPoster: { src: '/marketing/ventaiq-ai-agent-poster.jpg', w: 1280, h: 720 },
  mark: { src: '/marketing/ventaiq-mark.webp', w: 456, h: 362 },
} as const satisfies Record<string, ImgDef>;

/** % of the natural image. */
export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

/** The whole image — `<Crop rect={FULL_RECT}>` gives an uncropped image with ring space. */
export const FULL_RECT: Rect = { x: 0, y: 0, w: 100, h: 100 };

/** Width / height of a rect of an image (what `.mkt-crop` uses as its aspect-ratio). */
export function cropAspect(img: ImgDef, rect: Rect): number {
  return (img.w * rect.w) / (img.h * rect.h);
}
