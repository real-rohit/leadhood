import type { AvatarFrame } from '../core/types';
import type { PresenterLayout } from '../core/layout';

/**
 * Every avatar engine draws onto the same 2D canvas, over the background. A WebGL engine (VRM) renders
 * to its own canvas and copies it in, so recording and compositing stay in one place.
 */
export interface AvatarRenderer {
  readonly kind: 'stock' | 'photo' | 'vrm';
  load(): Promise<void>;
  draw(ctx: CanvasRenderingContext2D, frame: AvatarFrame, layout: PresenterLayout): void;
  dispose(): void;
}

/** Colours a canvas avatar is painted with. These are artwork data, not UI colours (no design tokens). */
export interface StockAvatarLook {
  skin: string;
  skinShade: string;
  hair: string;
  hairStyle: 'short' | 'long' | 'bun' | 'curly' | 'bald' | 'side';
  eyes: string;
  lips: string;
  outfit: string;
  outfitAccent: string;
  beard?: boolean;
  glasses?: boolean;
  /** Dupatta / scarf over one shoulder. */
  scarf?: string;
}

export interface StockAvatar {
  id: string;
  /** i18n key of the display name. */
  nameKey: string;
  look: StockAvatarLook;
}
