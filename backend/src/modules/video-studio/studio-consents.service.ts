import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { studioConsents } from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { canEditStudioSettings } from './studio-settings.util.js';
import { isStudioKeyOfOrg, isUuid } from './studio-upload.util.js';
import {
  CONSENT_ERRORS,
  CONSENT_FILE_MAX_BYTES,
  cleanConsentInput,
  consentFileExtension,
  consentFileMime,
  consentFileProblem,
  consentUnusable,
  type ConsentSubjectKind,
} from './studio-consent.util.js';
import type { StudioActor } from './video-studio.service.js';
import { fetchRemoteMedia } from '../products/remote-media-fetch.util.js';

export type StudioConsentRow = typeof studioConsents.$inferSelect;

export interface StudioConsentView {
  id: string;
  subjectKind: string;
  personName: string;
  purpose: string;
  consentedAt: string | Date;
  recordedBy: string | null;
  recordedByName: string | null;
  hasFile: boolean;
  fileMime: string | null;
  /** GET path of the consent file (recorder, owner, admin). */
  filePath: string | null;
  revokedAt: string | Date | null;
}

/**
 * FR-29: consent of a real person before an avatar or digital twin of them is made. A member
 * records it (name, purpose, the consent photo / video / voice note); a new photo / 3D avatar or
 * twin must name a usable record (POST /video-studio/avatars, heygen-videos/twins: 400 without).
 * Files sit under the private `studio/{org}/consents/` prefix. Applies to every org.
 */
@Injectable()
export class StudioConsentsService {
  private readonly logger = new Logger(StudioConsentsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** A new consent record (the file follows with uploadFile). */
  async create(
    orgId: string,
    actor: StudioActor,
    input: unknown,
  ): Promise<StudioConsentView> {
    if (!actor?.userId)
      throw new ForbiddenException(
        'Only a signed-in member can record a consent.',
      );
    const checked = cleanConsentInput(input);
    if (!checked.value) throw new BadRequestException(checked.error);
    const [row] = await this.db
      .insert(studioConsents)
      .values({
        organizationId: orgId,
        subjectKind: checked.value.subjectKind,
        personName: checked.value.personName,
        purpose: checked.value.purpose,
        recordedBy: actor.userId,
      })
      .returning();
    this.logger.log(
      `Consent ${row.id} (${row.subjectKind}) recorded by ${actor.userId} in org ${orgId}`,
    );
    return this.view(row, null);
  }

  /** Stores the consent file (raw bytes). Only the member who recorded it, an owner or an admin. */
  async uploadFile(
    orgId: string,
    actor: StudioActor,
    consentId: string,
    body: unknown,
    mimeType: unknown,
  ): Promise<StudioConsentView> {
    const row = await this.row(orgId, consentId);
    this.assertMayManage(row, actor);
    const mime = consentFileMime(body, mimeType);
    const problem = consentFileProblem(body, mime);
    if (problem) throw new BadRequestException(problem);
    const bytes = body as Buffer;
    const key = this.storage.buildObjectKey(
      'studio',
      orgId,
      'consents',
      `${row.id}-${Date.now()}.${consentFileExtension(mime as string)}`,
    );
    await this.storage.uploadBuffer(key, bytes, mime as string);
    const [saved] = await this.db
      .update(studioConsents)
      .set({ assetKey: key, assetMime: mime, assetBytes: bytes.length })
      .where(eq(studioConsents.id, row.id))
      .returning();
    if (
      row.assetKey &&
      row.assetKey !== key &&
      isStudioKeyOfOrg(row.assetKey, orgId)
    ) {
      await this.storage.delete(row.assetKey).catch(() => undefined);
    }
    return this.view(saved ?? row, null);
  }

  /** MCP: a consent with its file from a public https link (at most 25 MB). */
  async createFromUrl(
    orgId: string,
    actor: StudioActor,
    input: {
      personName?: unknown;
      purpose?: unknown;
      subjectKind?: unknown;
      fileUrl?: unknown;
    },
  ): Promise<StudioConsentView> {
    const url = typeof input.fileUrl === 'string' ? input.fileUrl.trim() : '';
    if (!/^https:\/\/[^\s]+$/i.test(url)) {
      throw new BadRequestException(
        'The consent file must be a public https link.',
      );
    }
    const checked = cleanConsentInput(input);
    if (!checked.value) throw new BadRequestException(checked.error);
    let bytes: Buffer;
    let claimed: string | null = null;
    try {
      // The shared remote-media fetch: public hosts only, size-capped.
      const got = await fetchRemoteMedia(url, CONSENT_FILE_MAX_BYTES);
      claimed = got.mimeType;
      bytes = got.buffer;
    } catch {
      throw new BadRequestException(
        'The consent file could not be downloaded from that link.',
      );
    }
    const mime = consentFileMime(bytes, claimed);
    const problem = consentFileProblem(bytes, mime);
    if (problem) throw new BadRequestException(problem);
    const made = await this.create(orgId, actor, checked.value);
    return this.uploadFile(orgId, actor, made.id, bytes, mime);
  }

  /** The org's consent records, newest first (owner / admin all; a member their own). */
  async list(orgId: string, actor: StudioActor): Promise<StudioConsentView[]> {
    const admin = canEditStudioSettings(actor?.role);
    const rows = await this.db
      .select({ consent: studioConsents, userName: users.name })
      .from(studioConsents)
      .leftJoin(users, eq(users.id, studioConsents.recordedBy))
      .where(
        and(
          eq(studioConsents.organizationId, orgId),
          admin
            ? sql`true`
            : eq(
                studioConsents.recordedBy,
                actor?.userId ?? '00000000-0000-0000-0000-000000000000',
              ),
        ),
      )
      .orderBy(desc(studioConsents.createdAt))
      .limit(200);
    return rows.map((r) => this.view(r.consent, r.userName));
  }

  /** The consent file (recorder, owner, admin). */
  async file(
    orgId: string,
    actor: StudioActor,
    consentId: string,
  ): Promise<{
    buffer?: Buffer;
    path?: string;
    mimeType: string;
    name: string;
  }> {
    const row = await this.row(orgId, consentId);
    this.assertMayManage(row, actor);
    if (!row.assetKey || !isStudioKeyOfOrg(row.assetKey, orgId)) {
      throw new NotFoundException(CONSENT_ERRORS.noFile);
    }
    const obj = await this.storage.readObject(row.assetKey);
    if (!obj) throw new NotFoundException(CONSENT_ERRORS.noFile);
    return {
      ...obj,
      mimeType: row.assetMime || obj.mimeType,
      name: row.assetKey.split('/').pop() || row.id,
    };
  }

  /**
   * The usable consent record of a new avatar / twin, or a 400 with what is missing. Stores what it
   * was used for (meta.used), so the record shows where the person's likeness went.
   */
  async requireUsable(
    orgId: string,
    consentId: unknown,
    use: { kind: ConsentSubjectKind; targetId?: string | null },
  ): Promise<StudioConsentRow> {
    if (!isUuid(consentId))
      throw new BadRequestException(CONSENT_ERRORS.needed);
    const [row] = await this.db
      .select()
      .from(studioConsents)
      .where(
        and(
          eq(studioConsents.id, consentId),
          eq(studioConsents.organizationId, orgId),
        ),
      )
      .limit(1);
    const why = consentUnusable(row);
    if (why)
      throw new BadRequestException(
        why === CONSENT_ERRORS.notFound ? CONSENT_ERRORS.needed : why,
      );
    if (use.targetId)
      await this.noteUse(row.id, { kind: use.kind, id: use.targetId });
    return row;
  }

  /** Adds a line to the record's meta (used for / moved to). Never fails the caller. */
  async noteUse(
    consentId: string,
    entry: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.db
        .update(studioConsents)
        .set({
          meta: sql`jsonb_set(${studioConsents.meta}, '{log}', coalesce(${studioConsents.meta}->'log', '[]'::jsonb) || ${JSON.stringify([{ ...entry, at: new Date().toISOString() }])}::jsonb)`,
        })
        .where(eq(studioConsents.id, consentId));
    } catch (err) {
      this.logger.warn(
        `Consent ${consentId} log not saved: ${(err as Error).message}`,
      );
    }
  }

  private assertMayManage(row: StudioConsentRow, actor: StudioActor) {
    if (
      row.recordedBy !== actor?.userId &&
      !canEditStudioSettings(actor?.role)
    ) {
      throw new ForbiddenException(
        'Only the member who recorded it, an owner or an admin can see this consent.',
      );
    }
  }

  private async row(
    orgId: string,
    consentId: string,
  ): Promise<StudioConsentRow> {
    if (!isUuid(consentId))
      throw new NotFoundException(CONSENT_ERRORS.notFound);
    const [row] = await this.db
      .select()
      .from(studioConsents)
      .where(
        and(
          eq(studioConsents.id, consentId),
          eq(studioConsents.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException(CONSENT_ERRORS.notFound);
    return row;
  }

  view(
    row: StudioConsentRow,
    recordedByName: string | null,
  ): StudioConsentView {
    return {
      id: row.id,
      subjectKind: row.subjectKind,
      personName: row.personName,
      purpose: row.purpose,
      consentedAt: row.consentedAt,
      recordedBy: row.recordedBy,
      recordedByName,
      hasFile: !!row.assetKey,
      fileMime: row.assetMime,
      filePath: row.assetKey ? `/video-studio/consents/${row.id}/file` : null,
      revokedAt: row.revokedAt,
    };
  }
}
