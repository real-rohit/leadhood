import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { StudioConsentsService } from './studio-consents.service.js';
import { CONSENT_ERRORS, avatarNeedsConsent } from './studio-consent.util.js';
import { studioAvatars } from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { canEditStudioSettings } from './studio-settings.util.js';
import { isStudioKeyOfOrg, isUuid } from './studio-upload.util.js';
import {
  MAX_AVATARS_PER_MEMBER,
  avatarFileExtension,
  avatarFileMime,
  avatarFileProblem,
  cleanAvatarRequest,
  cleanItemPatch,
  cleanLandmarks,
  defaultFirst,
  nextDefaultId,
  sniffAvatarMime,
  type StudioAvatarKind,
  type StudioAvatarLandmarks,
  type StudioCreateAvatarInput,
} from './studio-avatar.util.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import type { StudioActor } from './video-studio.service.js';

export type StudioAvatarRow = typeof studioAvatars.$inferSelect;

/** Same key as AVATAR_MODULE_KEY (avatar/avatar.service.ts): the avatar mode's Super Admin switch. */
const AVATAR_MODULE = 'videoStudioAvatar';

export interface StudioSavedAvatar {
  id: string;
  userId: string;
  userName: string | null;
  name: string;
  kind: StudioAvatarKind;
  stockId: string | null;
  landmarks: StudioAvatarLandmarks | null;
  mimeType: string | null;
  sizeBytes: number | null;
  /** stock: always; photo / vrm: once the file is stored. */
  ready: boolean;
  /** The member's default avatar (one per member). */
  isDefault: boolean;
  /** The caller may rename, set as default or delete it (own avatar; owner / admin any). */
  canManage: boolean;
  /** GET path of the file (photo / vrm), relative to the API. */
  filePath: string | null;
  /** FR-29: the consent record of the person shown (photo / 3D avatars). */
  consentId: string | null;
  consentAt: string | Date | null;
  /** FR-23: moved to this member from another ("Take it in my name"). */
  transferredFrom: string | null;
  transferredAt: string | Date | null;
  /** The caller may take it into their own name (owner / admin, someone else's avatar). */
  canTransfer: boolean;
  createdAt: string | Date;
}

/**
 * Members' saved avatars for the Video Studio's avatar mode: a named stock presenter, a selfie
 * ("make my avatar", with the eye / mouth points the browser found) or a VRM model. A member keeps
 * several (up to MAX_AVATARS_PER_MEMBER) with one default; every member of the org may pick any
 * ready avatar for a video. Files sit under the private `studio/{org}/avatars/` prefix and are
 * served only through GET /video-studio/avatars/:id/file (same permission as the Studio).
 */
@Injectable()
export class StudioAvatarsService {
  private readonly logger = new Logger(StudioAvatarsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Optional() private readonly consents?: StudioConsentsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** 403 unless the Studio and its avatar mode are on for the org. */
  async assertEnabled(orgId: string): Promise<void> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(settings);
    if (!isModuleOn(settings, AVATAR_MODULE)) {
      throw new ForbiddenException(
        'Avatar video is not turned on for this organization. A Leadhood Super Admin can turn on the Video Studio and its avatar mode.',
      );
    }
  }

  // ================================================================ list / create / file / change / delete

  /**
   * The org's saved avatars: every member's ready ones (any member may use them in a video) and the
   * caller's own unfinished ones. The caller's own come first, their default on top.
   */
  async list(
    orgId: string,
    actor: StudioActor,
    opts: { mine?: boolean } = {},
  ): Promise<StudioSavedAvatar[]> {
    await this.assertEnabled(orgId);
    const rows = await this.db
      .select({ avatar: studioAvatars, userName: users.name })
      .from(studioAvatars)
      .leftJoin(users, eq(users.id, studioAvatars.userId))
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          isNull(studioAvatars.deletedAt),
          // FR-23 "Mine": only the caller's own avatars.
          ...(opts.mine && actor?.userId
            ? [eq(studioAvatars.userId, actor.userId)]
            : []),
        ),
      )
      .orderBy(desc(studioAvatars.createdAt))
      .limit(500);
    const views = rows
      .map((r) => this.view(r.avatar, r.userName, actor))
      .filter((v) => v.ready || v.userId === actor?.userId);
    const mine = defaultFirst(views.filter((v) => v.userId === actor?.userId));
    const team = views.filter((v) => v.userId !== actor?.userId);
    return [...mine, ...team];
  }

  /**
   * A new avatar of the caller. A stock avatar is ready at once; a photo / VRM avatar waits for its
   * file (PUT /avatars/:id/file). The member's unfinished photo / VRM attempts go first.
   */
  async create(
    orgId: string,
    actor: StudioActor,
    input: StudioCreateAvatarInput,
  ): Promise<StudioSavedAvatar> {
    await this.assertEnabled(orgId);
    if (!actor?.userId) {
      throw new ForbiddenException(
        'Only a signed-in member can save an avatar.',
      );
    }
    const checked = cleanAvatarRequest(input);
    if (!checked.value) throw new BadRequestException(checked.error);
    const value = checked.value;
    // FR-29: a photo / 3D avatar shows a real person: a usable consent record is required (400).
    let consent: { id: string; consentedAt: Date } | null = null;
    if (avatarNeedsConsent(value.kind)) {
      if (!this.consents) throw new BadRequestException(CONSENT_ERRORS.needed);
      const row = await this.consents.requireUsable(orgId, input?.consentId, {
        kind: 'avatar',
      });
      consent = { id: row.id, consentedAt: row.consentedAt };
    }
    const stale = await this.db
      .select()
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          eq(studioAvatars.userId, actor.userId),
          isNull(studioAvatars.deletedAt),
          isNull(studioAvatars.fileKey),
          inArray(studioAvatars.kind, ['photo', 'vrm']),
        ),
      );
    for (const row of stale) await this.removeRow(orgId, row);
    const [{ live }] = await this.db
      .select({ live: sql<number>`count(*)::int` })
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          eq(studioAvatars.userId, actor.userId),
          isNull(studioAvatars.deletedAt),
        ),
      );
    if (Number(live) >= MAX_AVATARS_PER_MEMBER) {
      throw new BadRequestException(
        'You can keep up to 20 avatars. Delete one you no longer use first.',
      );
    }
    const [row] = await this.db
      .insert(studioAvatars)
      .values({
        organizationId: orgId,
        userId: actor.userId,
        name: value.name,
        kind: value.kind,
        stockId: value.stockId,
        landmarks: value.landmarks ?? {},
        consentAt: consent?.consentedAt ?? (value.consent ? new Date() : null),
        consentId: consent?.id ?? null,
      })
      .returning();
    if (consent) {
      await this.consents?.noteUse(consent.id, {
        kind: 'avatar',
        id: row.id,
        by: actor.userId,
      });
    }
    this.logger.log(
      `Studio avatar ${row.id} (${row.kind}) saved by ${actor.userId} in org ${orgId}`,
    );
    const def =
      value.kind === 'stock'
        ? await this.ensureDefault(orgId, actor.userId)
        : null;
    return this.view(def?.id === row.id ? def : row, null, actor);
  }

  /** Stores the photo / VRM file of the caller's avatar (raw bytes); the avatar is then ready. */
  async uploadFile(
    orgId: string,
    actor: StudioActor,
    avatarId: string,
    body: unknown,
    mimeType: unknown,
  ): Promise<StudioSavedAvatar> {
    await this.assertEnabled(orgId);
    const row = await this.row(orgId, avatarId);
    if (!actor?.userId || row.userId !== actor.userId) {
      throw new ForbiddenException(
        'Only the member can add the file of their own avatar.',
      );
    }
    const kind = row.kind as StudioAvatarKind;
    // The bytes name the type first; the browser's name for it is only a fallback.
    const mime = sniffAvatarMime(kind, body) ?? avatarFileMime(kind, mimeType);
    const problem = avatarFileProblem(kind, body, mime);
    if (problem) throw new BadRequestException(problem);
    const bytes = body as Buffer;
    const key = this.storage.buildObjectKey(
      'studio',
      orgId,
      'avatars',
      `${row.id}-${Date.now()}.${avatarFileExtension(kind, mime as string)}`,
    );
    await this.storage.uploadBuffer(key, bytes, mime as string);
    const [saved] = await this.db
      .update(studioAvatars)
      .set({
        fileKey: key,
        mimeType: mime,
        sizeBytes: bytes.length,
        updatedAt: new Date(),
      })
      .where(and(eq(studioAvatars.id, row.id), isNull(studioAvatars.deletedAt)))
      .returning();
    if (!saved) {
      await this.deleteFile(orgId, key);
      throw new BadRequestException('This avatar was deleted meanwhile.');
    }
    if (row.fileKey && row.fileKey !== key)
      await this.deleteFile(orgId, row.fileKey);
    const def = await this.ensureDefault(orgId, row.userId);
    return this.view(def?.id === saved.id ? def : saved, null, actor);
  }

  /** The avatar's photo / VRM file, for any member of the org (they may pick it for a video). */
  async file(
    orgId: string,
    avatarId: string,
  ): Promise<{
    buffer?: Buffer;
    path?: string;
    mimeType: string;
    name: string;
  }> {
    await this.assertEnabled(orgId);
    const row = await this.row(orgId, avatarId);
    if (!row.fileKey || !isStudioKeyOfOrg(row.fileKey, orgId)) {
      throw new NotFoundException('This avatar has no file.');
    }
    const obj = await this.storage.readObject(row.fileKey);
    if (!obj) throw new NotFoundException('The avatar file was not found.');
    return {
      ...obj,
      mimeType: row.mimeType || obj.mimeType,
      name: row.fileKey.split('/').pop() || `${row.id}`,
    };
  }

  /** Renames an avatar and/or makes it the member's default. Own avatar; owner / admin any. */
  async update(
    orgId: string,
    actor: StudioActor,
    avatarId: string,
    input: unknown,
  ): Promise<StudioSavedAvatar> {
    await this.assertEnabled(orgId);
    const patch = cleanItemPatch(input);
    if (!patch.value) throw new BadRequestException(patch.error);
    const row = await this.row(orgId, avatarId);
    this.assertCanManage(row, actor);
    if (patch.value.isDefault && !isReady(row)) {
      throw new BadRequestException(
        'Add the photo or model first, then make it the default.',
      );
    }
    let out = row;
    if (patch.value.name) {
      const [saved] = await this.db
        .update(studioAvatars)
        .set({ name: patch.value.name, updatedAt: new Date() })
        .where(eq(studioAvatars.id, row.id))
        .returning();
      out = saved ?? row;
    }
    if (patch.value.isDefault) {
      await this.markDefault(orgId, row.userId, row.id);
      out = { ...out, isDefault: true };
    }
    return this.view(out, null, actor);
  }

  /** Deletes an avatar (row soft-deleted, file removed). Videos already made with it stay. */
  async remove(
    orgId: string,
    actor: StudioActor,
    avatarId: string,
  ): Promise<{ deleted: true; id: string }> {
    await this.assertEnabled(orgId);
    const row = await this.row(orgId, avatarId);
    this.assertCanManage(row, actor);
    await this.removeRow(orgId, row);
    if (row.isDefault) await this.ensureDefault(orgId, row.userId);
    return { deleted: true, id: row.id };
  }

  /**
   * FR-23 "Take it in my name": an owner / admin moves a member's avatar to themselves (or to
   * `toUserId`, a member of the org). The consent record goes with it; the move is written on it.
   * It stops being the old member's default; the new owner's default is kept.
   */
  async transfer(
    orgId: string,
    actor: StudioActor,
    avatarId: string,
    input: { toUserId?: unknown } = {},
  ): Promise<StudioSavedAvatar> {
    await this.assertEnabled(orgId);
    if (!actor?.userId || !canEditStudioSettings(actor.role)) {
      throw new ForbiddenException(
        'Only an owner or an admin can move an avatar to another name.',
      );
    }
    const to = isUuid(input.toUserId) ? input.toUserId : actor.userId;
    const row = await this.row(orgId, avatarId);
    if (row.userId === to) {
      throw new BadRequestException('This avatar is already in that name.');
    }
    const [member] = await this.db
      .select({ id: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, to),
        ),
      )
      .limit(1);
    if (!member)
      throw new BadRequestException(
        'That person is not a member of this organization.',
      );
    const [{ live }] = await this.db
      .select({ live: sql<number>`count(*)::int` })
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          eq(studioAvatars.userId, to),
          isNull(studioAvatars.deletedAt),
        ),
      );
    if (Number(live) >= MAX_AVATARS_PER_MEMBER) {
      throw new BadRequestException(
        'You can keep up to 20 avatars. Delete one you no longer use first.',
      );
    }
    const from = row.userId;
    const [saved] = await this.db
      .update(studioAvatars)
      .set({
        userId: to,
        isDefault: false,
        transferredFrom: from,
        transferredAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(studioAvatars.id, row.id), isNull(studioAvatars.deletedAt)))
      .returning();
    if (!saved) throw new NotFoundException('Avatar not found');
    if (row.consentId) {
      await this.consents?.noteUse(row.consentId, {
        kind: 'transfer',
        id: row.id,
        from,
        to,
        by: actor.userId,
      });
    }
    this.logger.log(
      `Studio avatar ${row.id} moved from ${from} to ${to} by ${actor.userId} in org ${orgId}`,
    );
    if (row.isDefault) await this.ensureDefault(orgId, from);
    const def = await this.ensureDefault(orgId, to);
    return this.view(def?.id === saved.id ? def : saved, null, actor);
  }

  // ================================================================ used by projects

  /** A ready avatar of the org by id, or null. */
  async readyAvatar(
    orgId: string,
    avatarId: unknown,
  ): Promise<StudioAvatarRow | null> {
    if (!isUuid(avatarId)) return null;
    const [row] = await this.db
      .select()
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.id, avatarId),
          eq(studioAvatars.organizationId, orgId),
          isNull(studioAvatars.deletedAt),
        ),
      )
      .limit(1);
    return row && isReady(row) ? row : null;
  }

  // ================================================================ helpers

  view(
    row: StudioAvatarRow,
    userName: string | null,
    actor: StudioActor | null,
  ): StudioSavedAvatar {
    const landmarks = cleanLandmarks(row.landmarks);
    return {
      id: row.id,
      userId: row.userId,
      userName: userName ?? null,
      name: row.name,
      kind: row.kind as StudioAvatarKind,
      stockId: row.stockId,
      landmarks,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      ready: isReady(row),
      isDefault: !!row.isDefault,
      canManage:
        !!actor &&
        (row.userId === actor.userId || canEditStudioSettings(actor.role)),
      filePath: row.fileKey ? `/video-studio/avatars/${row.id}/file` : null,
      consentId: row.consentId ?? null,
      consentAt: row.consentAt ?? null,
      transferredFrom: row.transferredFrom ?? null,
      transferredAt: row.transferredAt ?? null,
      canTransfer:
        !!actor?.userId &&
        row.userId !== actor.userId &&
        canEditStudioSettings(actor.role),
      createdAt: row.createdAt,
    };
  }

  private assertCanManage(row: StudioAvatarRow, actor: StudioActor) {
    if (row.userId !== actor?.userId && !canEditStudioSettings(actor?.role)) {
      throw new ForbiddenException(
        'Only the member, an owner or an admin can change this avatar.',
      );
    }
  }

  private async row(orgId: string, avatarId: string): Promise<StudioAvatarRow> {
    if (!isUuid(avatarId)) throw new NotFoundException('Avatar not found');
    const [row] = await this.db
      .select()
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.id, avatarId),
          eq(studioAvatars.organizationId, orgId),
          isNull(studioAvatars.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Avatar not found');
    return row;
  }

  /** Makes `avatarId` the member's only default, in one statement. */
  private async markDefault(orgId: string, userId: string, avatarId: string) {
    await this.db
      .update(studioAvatars)
      .set({
        isDefault: sql`${studioAvatars.id} = ${avatarId}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          eq(studioAvatars.userId, userId),
          isNull(studioAvatars.deletedAt),
        ),
      );
  }

  /** Keeps exactly one default among the member's ready avatars (the marked one, else the newest). */
  private async ensureDefault(
    orgId: string,
    userId: string,
  ): Promise<StudioAvatarRow | null> {
    const rows = await this.db
      .select()
      .from(studioAvatars)
      .where(
        and(
          eq(studioAvatars.organizationId, orgId),
          eq(studioAvatars.userId, userId),
          isNull(studioAvatars.deletedAt),
        ),
      );
    const id = nextDefaultId(rows.map((r) => ({ ...r, usable: isReady(r) })));
    if (!id) return null;
    const current = rows.find((r) => r.id === id) as StudioAvatarRow;
    const others = rows.filter((r) => r.isDefault && r.id !== id);
    if (current.isDefault && !others.length) return current;
    await this.markDefault(orgId, userId, id);
    return { ...current, isDefault: true };
  }

  private async removeRow(orgId: string, row: StudioAvatarRow): Promise<void> {
    const gone = row.fileKey ? await this.deleteFile(orgId, row.fileKey) : true;
    await this.db
      .update(studioAvatars)
      .set({
        isDefault: false,
        deletedAt: new Date(),
        updatedAt: new Date(),
        ...(gone ? { fileKey: null } : {}),
      })
      .where(eq(studioAvatars.id, row.id));
  }

  private async deleteFile(orgId: string, key: string): Promise<boolean> {
    if (!isStudioKeyOfOrg(key, orgId)) return true;
    try {
      await this.storage.delete(key);
      return true;
    } catch (err) {
      this.logger.warn(
        `Avatar file ${key} not deleted: ${(err as Error).message}`,
      );
      return false;
    }
  }
}

/** A stock avatar is always ready; a photo / VRM avatar once its file is stored. */
export function isReady(
  row: Pick<StudioAvatarRow, 'kind' | 'stockId' | 'fileKey'>,
): boolean {
  return row.kind === 'stock' ? !!row.stockId : !!row.fileKey;
}
