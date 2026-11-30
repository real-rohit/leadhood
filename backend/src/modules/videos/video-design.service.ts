import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { videoDesignSettings } from '../../core/database/schema/video_design_settings.js';
import { LOOK_SPECS, VIDEO_LOOKS, lookForContent, type VideoLook, type VideoTemplate } from './video-plan.util.js';

/** What a video is about: its template and the words of its products / headline. */
export type LookContent = { template: VideoTemplate; text: string };

/** Looks used when an org never saved its design settings: the five ready-made ones. */
export const DEFAULT_LOOKS = Object.keys(LOOK_SPECS) as VideoLook[];
const HEX = /^#[0-9a-f]{6}$/i;

export interface VideoDesign {
  looks: VideoLook[];
  /** smart = match the content (offer → Bold Pop, marble → Marble Luxe…), else rotate. */
  mode: 'smart' | 'rotate' | 'single';
  singleLook: VideoLook | null;
  brandColors: { bg1: string | null; bg2: string | null; accent: string | null };
  /** Card behind the logo: colour and transparency %, 100 = no card (the logo as it is). */
  logoCard: { color: string; transparency: number };
  /** WhatsApp number on the end card (digits with country code); null = owner's number, then website's. */
  ctaWhatsappNumber: string | null;
}

export interface VideoDesignPatch {
  looks?: string[];
  mode?: string;
  singleLook?: string | null;
  brandBg1?: string | null;
  brandBg2?: string | null;
  brandAccent?: string | null;
  logoCardColor?: string | null;
  logoCardTransparency?: number;
  ctaWhatsappNumber?: string | null;
}

const isLook = (v: unknown): v is VideoLook => typeof v === 'string' && (VIDEO_LOOKS as readonly string[]).includes(v);

/**
 * Product video looks per org: which designs to use, rotate through them (automatic videos never
 * look the same twice in a row) or always one. Owner/admin change it; anyone making a video
 * can still pick another look for that one video.
 */
@Injectable()
export class VideoDesignService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async get(organizationId: string): Promise<VideoDesign> {
    const [row] = await this.db
      .select()
      .from(videoDesignSettings)
      .where(eq(videoDesignSettings.organizationId, organizationId))
      .limit(1);
    const looks = (row?.looks ?? []).filter(isLook);
    return {
      looks: looks.length ? looks : DEFAULT_LOOKS,
      mode: row?.mode === 'single' ? 'single' : row?.mode === 'rotate' ? 'rotate' : 'smart',
      singleLook: isLook(row?.singleLook) ? row!.singleLook as VideoLook : null,
      brandColors: { bg1: row?.brandBg1 ?? null, bg2: row?.brandBg2 ?? null, accent: row?.brandAccent ?? null },
      logoCard: { color: row?.logoCardColor || '#ffffff', transparency: row?.logoCardTransparency ?? 100 },
      ctaWhatsappNumber: row?.ctaWhatsappNumber || null,
    };
  }

  async update(organizationId: string, actor: { userId: string | null; role: string }, patch: VideoDesignPatch) {
    if (!['owner', 'admin', 'super_admin'].includes(actor.role)) {
      throw new ForbiddenException('Only the owner or an admin can change the video design');
    }
    const set: Partial<typeof videoDesignSettings.$inferInsert> = {};
    if (patch.looks !== undefined) {
      if (!Array.isArray(patch.looks)) throw new BadRequestException('looks must be a list');
      const looks = [...new Set(patch.looks)];
      const bad = looks.find((l) => !isLook(l));
      if (bad) throw new BadRequestException(`Unknown look "${bad}" — use: ${VIDEO_LOOKS.join(', ')}`);
      if (!looks.length) throw new BadRequestException('Pick at least one look');
      set.looks = looks;
    }
    if (patch.mode !== undefined) {
      if (patch.mode !== 'smart' && patch.mode !== 'rotate' && patch.mode !== 'single') {
        throw new BadRequestException("mode must be 'smart', 'rotate' or 'single'");
      }
      set.mode = patch.mode;
    }
    if (patch.singleLook !== undefined) {
      if (patch.singleLook !== null && !isLook(patch.singleLook)) {
        throw new BadRequestException(`Unknown look "${patch.singleLook}"`);
      }
      set.singleLook = patch.singleLook;
    }
    for (const [key, col] of [
      ['brandBg1', 'brandBg1'],
      ['brandBg2', 'brandBg2'],
      ['brandAccent', 'brandAccent'],
    ] as const) {
      const v = patch[key];
      if (v === undefined) continue;
      const clean = v === null || v === '' ? null : String(v).trim();
      if (clean !== null && !HEX.test(clean)) throw new BadRequestException(`${key} must be a colour like #1f6feb`);
      set[col] = clean ? clean.toLowerCase() : null;
    }
    if (patch.logoCardColor !== undefined) {
      const c = (patch.logoCardColor || '#ffffff').trim().toLowerCase();
      if (!HEX.test(c)) throw new BadRequestException('logoCardColor must be a colour like #ffffff');
      set.logoCardColor = c;
    }
    if (patch.ctaWhatsappNumber !== undefined) {
      const digits = String(patch.ctaWhatsappNumber ?? '').replace(/\D/g, '');
      // 10 digits = an Indian number without the country code.
      const full = digits.length === 10 ? `91${digits}` : digits;
      if (full && (full.length < 11 || full.length > 15)) {
        throw new BadRequestException('Write the WhatsApp number with its country code, e.g. 919252101111');
      }
      set.ctaWhatsappNumber = full || null;
    }
    if (patch.logoCardTransparency !== undefined) {
      const n = Math.round(Number(patch.logoCardTransparency));
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new BadRequestException('logoCardTransparency must be 0 to 100');
      set.logoCardTransparency = n;
    }
    const current = await this.get(organizationId);
    const mode = set.mode ?? current.mode;
    const single = set.singleLook !== undefined ? set.singleLook : current.singleLook;
    if (mode === 'single' && !single) throw new BadRequestException('Pick the look to use for every video');
    await this.db
      .insert(videoDesignSettings)
      .values({ organizationId, ...set, updatedBy: actor.userId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: videoDesignSettings.organizationId,
        set: { ...set, updatedBy: actor.userId, updatedAt: new Date() },
      });
    return this.get(organizationId);
  }

  /** The look the next video would get, without moving the rotation (for the preview). */
  async peek(organizationId: string, content?: LookContent): Promise<VideoLook> {
    const design = await this.get(organizationId);
    if (design.mode === 'single' && design.singleLook) return design.singleLook;
    const matched = this.matched(design, content);
    if (matched) return matched;
    const [row] = await this.db
      .select({ next: videoDesignSettings.nextIndex })
      .from(videoDesignSettings)
      .where(eq(videoDesignSettings.organizationId, organizationId))
      .limit(1);
    return design.looks[(row?.next ?? 0) % design.looks.length];
  }

  /** The look for a new video with none chosen: the fixed one, or the next in the rotation. */
  async pick(organizationId: string, content?: LookContent): Promise<VideoLook> {
    const design = await this.get(organizationId);
    if (design.mode === 'single' && design.singleLook) return design.singleLook;
    // Match the content first; nothing fits → the rotation below.
    const matched = this.matched(design, content);
    if (matched) return matched;
    // Atomic pointer bump, so two videos queued together still get different looks.
    const [row] = await this.db
      .insert(videoDesignSettings)
      .values({ organizationId, nextIndex: 1 })
      .onConflictDoUpdate({
        target: videoDesignSettings.organizationId,
        set: { nextIndex: sql`${videoDesignSettings.nextIndex} + 1` },
      })
      .returning({ next: videoDesignSettings.nextIndex });
    const i = Math.max(0, (row?.next ?? 1) - 1);
    return design.looks[i % design.looks.length];
  }

  private matched(design: VideoDesign, content?: LookContent): VideoLook | null {
    if (design.mode !== 'smart' || !content) return null;
    return lookForContent(content.template, content.text, design.looks);
  }
}
