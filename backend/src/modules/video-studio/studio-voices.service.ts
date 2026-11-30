import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { studioVoices } from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  canEditStudioSettings,
  resolveSettings,
} from './studio-settings.util.js';
import { isStudioKeyOfOrg, isUuid } from './studio-upload.util.js';
import {
  MAX_VOICES_PER_MEMBER,
  cleanItemPatch,
  nextDefaultId,
} from './studio-avatar.util.js';
import {
  cleanVoiceRequest,
  voiceSampleExtension,
  voiceSampleMime,
  voiceSampleProblem,
  type StudioCreateVoiceInput,
} from './studio-voice.util.js';
import type {
  StudioMemberVoice,
  StudioTtsProviderId,
  StudioTtsVoice,
  StudioVoiceStatus,
} from './studio.types.js';
import {
  discardTtsAudio,
  makeTtsTempDir,
} from './tts/tts-provider.interface.js';
import { ttsModels } from './tts/tts-price-table.js';

/** What a stock voice says when someone presses play on it (one shared file per voice). */
const VOICE_SAMPLE_TEXT =
  'Hello! This is how I will sound in your video. Clear, friendly and easy to follow.';
import { isTtsProviderId, StudioTtsRegistry } from './tts/tts.registry.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import type { StudioActor } from './video-studio.service.js';

export type StudioVoiceRow = typeof studioVoices.$inferSelect;

/**
 * Members' cloned voices (faceless narration). A member keeps several voices (up to
 * MAX_VOICES_PER_MEMBER), each with its own name; one of them is the member's default (used when a
 * video has no voice picked). Deleting a voice removes it at the provider, soft-deletes the row and
 * the sample file. The sample sits under the private `studio/{org}/voices/` prefix. Recording the
 * sample and ticking the consent box happen on the device only; the consent text is stored.
 */
@Injectable()
export class StudioVoicesService {
  private readonly logger = new Logger(StudioVoicesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly tts: StudioTtsRegistry,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async orgSettings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(settings);
    return settings;
  }

  // ================================================================ list / create / delete

  /** The caller's own voices; an owner / admin sees every member's (with the member's name). */
  async list(orgId: string, actor: StudioActor): Promise<StudioMemberVoice[]> {
    await this.orgSettings(orgId);
    const all = canEditStudioSettings(actor?.role);
    if (!all && !actor?.userId) return [];
    const rows = await this.db
      .select({ voice: studioVoices, userName: users.name })
      .from(studioVoices)
      .leftJoin(users, eq(users.id, studioVoices.userId))
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          isNull(studioVoices.deletedAt),
          all ? undefined : eq(studioVoices.userId, actor.userId as string),
        ),
      )
      .orderBy(desc(studioVoices.createdAt))
      .limit(200);
    return rows.map((r) => this.view(r.voice, r.userName));
  }

  /** A new voice of the caller (no file yet): the sample comes with uploadSample. */
  async create(
    orgId: string,
    actor: StudioActor,
    input: StudioCreateVoiceInput,
  ): Promise<StudioMemberVoice> {
    const settings = resolveSettings(
      (await this.orgSettings(orgId)).videoStudio,
    );
    if (!actor?.userId) {
      throw new ForbiddenException('Only a signed-in member can save a voice.');
    }
    const checked = cleanVoiceRequest(input, {
      minSeconds: settings.faceless.voiceSampleMinSeconds,
      maxSeconds: settings.faceless.voiceSampleMaxSeconds,
    });
    if (!checked.value) throw new BadRequestException(checked.error);
    // Unfinished earlier attempts of this member go; a ready voice stays until the new one is ready.
    const stale = await this.db
      .select()
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.userId, actor.userId),
          isNull(studioVoices.deletedAt),
          ne(studioVoices.status, 'ready'),
          // A clone still running is left alone; it finishes (or fails) by itself.
          ne(studioVoices.status, 'cloning'),
        ),
      );
    for (const row of stale) await this.removeRow(orgId, row, false);
    const [{ live }] = await this.db
      .select({ live: sql<number>`count(*)::int` })
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.userId, actor.userId),
          isNull(studioVoices.deletedAt),
          inArray(studioVoices.status, ['ready', 'cloning']),
        ),
      );
    if (Number(live) >= MAX_VOICES_PER_MEMBER) {
      throw new BadRequestException(
        `You can keep up to ${MAX_VOICES_PER_MEMBER} voices. Delete one you no longer use first.`,
      );
    }
    const [row] = await this.db
      .insert(studioVoices)
      .values({
        organizationId: orgId,
        userId: actor.userId,
        provider: settings.faceless.ttsProvider,
        name: checked.value.name,
        status: 'sample_uploaded',
        sampleSeconds: String(checked.value.durationSec),
        checks: checked.value.checks,
        consentAt: new Date(),
        consentText: checked.value.consentText,
      })
      .returning();
    this.logger.log(
      `Studio voice ${row.id} started by ${actor.userId} in org ${orgId} (consent stored)`,
    );
    return this.view(row, null);
  }

  /**
   * Stores the sample and clones the voice. Answers after the clone ran: `ready`, or `failed`
   * with `error`. The member's other voices stay; the first ready voice becomes the default.
   */
  async uploadSample(
    orgId: string,
    actor: StudioActor,
    voiceId: string,
    body: unknown,
    mimeType: unknown,
  ): Promise<StudioMemberVoice> {
    const settings = resolveSettings(
      (await this.orgSettings(orgId)).videoStudio,
    );
    const row = await this.row(orgId, voiceId);
    if (!actor?.userId || row.userId !== actor.userId) {
      throw new ForbiddenException(
        'Only the member can record their own voice.',
      );
    }
    if (row.status !== 'sample_uploaded' && row.status !== 'failed') {
      throw new BadRequestException(
        'This voice already has its sample. Record a new voice to replace it.',
      );
    }
    // Claim the row in one statement, so two uploads sent together cannot both clone.
    const [claimed] = await this.db
      .update(studioVoices)
      .set({ status: 'cloning', error: null, updatedAt: new Date() })
      .where(
        and(
          eq(studioVoices.id, row.id),
          inArray(studioVoices.status, ['sample_uploaded', 'failed']),
          isNull(studioVoices.deletedAt),
        ),
      )
      .returning({ id: studioVoices.id });
    if (!claimed) {
      throw new BadRequestException(
        'This voice is already being made. Wait a moment, then reload.',
      );
    }
    const release = () =>
      this.save(row.id, { status: row.status, error: row.error ?? null });
    const mime = voiceSampleMime(mimeType);
    const problem = voiceSampleProblem(body, mime);
    if (problem) {
      await release();
      throw new BadRequestException(problem);
    }
    const bytes = body as Buffer;
    const providerId: StudioTtsProviderId = isTtsProviderId(row.provider)
      ? row.provider
      : settings.faceless.ttsProvider;
    const provider = this.tts.get(providerId);
    if (!(await this.tts.available(provider, orgId))) {
      await release();
      throw new BadRequestException(
        providerId === 'mock'
          ? 'The test voice works in a dry run only. Pick ElevenLabs in the Studio settings.'
          : `Add an ${provider.label} API key in Settings → AI to clone a voice.`,
      );
    }

    const key = this.storage.buildObjectKey(
      'studio',
      orgId,
      'voices',
      `${row.id}-${Date.now()}.${voiceSampleExtension(mime as string)}`,
    );
    await this.storage.uploadBuffer(key, bytes, mime as string);
    if (row.sampleKey && row.sampleKey !== key)
      await this.deleteFile(orgId, row.sampleKey);
    await this.save(row.id, {
      sampleKey: key,
      status: 'cloning',
      provider: providerId,
      error: null,
    });

    const dir = await makeTtsTempDir();
    try {
      const samplePath = path.join(
        dir,
        `sample.${voiceSampleExtension(mime as string)}`,
      );
      await fsp.writeFile(samplePath, bytes);
      const clone = await provider.cloneVoice(orgId, {
        name: row.name,
        samplePath,
        mime: mime as string,
        ref: row.id,
      });
      // Only a row that still exists becomes ready; a voice deleted meanwhile loses its new clone.
      const [ready] = await this.db
        .update(studioVoices)
        .set({
          status: 'ready',
          providerVoiceId: clone.providerVoiceId,
          dryRun: clone.dryRun,
          error: null,
          updatedAt: new Date(),
        })
        .where(and(eq(studioVoices.id, row.id), isNull(studioVoices.deletedAt)))
        .returning();
      if (!ready) {
        await provider
          .deleteVoice(orgId, clone.providerVoiceId)
          .catch((e) =>
            this.logger.warn(
              `Studio voice ${row.id}: clone ${clone.providerVoiceId} of a deleted voice not removed: ${(e as Error).message}`,
            ),
          );
        throw new BadRequestException(
          'This voice was deleted while it was being made.',
        );
      }
      // The member's other voices stay. A member with no default yet gets this one.
      const def = await this.ensureDefault(orgId, row.userId);
      this.logger.log(
        `Studio voice ${row.id} cloned with ${provider.label}${clone.dryRun ? ' (dry run)' : ''}`,
      );
      return this.view(def?.id === ready.id ? def : ready, null);
    } catch (err) {
      this.logger.warn(
        `Studio voice ${row.id} not cloned: ${(err as Error)?.message || err}`,
      );
      const failed = await this.save(row.id, {
        status: 'failed',
        error: readable(err),
      });
      return this.view(failed, null);
    } finally {
      await fsp
        .rm(dir, { recursive: true, force: true })
        .catch(() => undefined);
    }
  }

  /** Deletes a voice at the provider, soft-deletes the row and removes the sample. Own voice; owner / admin any. */
  async remove(
    orgId: string,
    actor: StudioActor,
    voiceId: string,
  ): Promise<{ deleted: true; id: string }> {
    await this.orgSettings(orgId);
    const row = await this.row(orgId, voiceId);
    if (row.userId !== actor?.userId && !canEditStudioSettings(actor?.role)) {
      throw new ForbiddenException(
        'Only the member, an owner or an admin can delete this voice.',
      );
    }
    await this.removeRow(orgId, row, true);
    // The default went: the member's newest ready voice takes over.
    if (row.isDefault) await this.ensureDefault(orgId, row.userId);
    return { deleted: true, id: row.id };
  }

  /**
   * Renames a voice and/or makes it the member's default (only a ready voice can be the default).
   * The member's own voice; an owner / admin any. The name is Leadhood's label only (the clone at
   * the provider keeps its first name).
   */
  async update(
    orgId: string,
    actor: StudioActor,
    voiceId: string,
    input: unknown,
  ): Promise<StudioMemberVoice> {
    await this.orgSettings(orgId);
    const patch = cleanItemPatch(input);
    if (!patch.value) throw new BadRequestException(patch.error);
    const row = await this.row(orgId, voiceId);
    if (row.userId !== actor?.userId && !canEditStudioSettings(actor?.role)) {
      throw new ForbiddenException(
        'Only the member, an owner or an admin can change this voice.',
      );
    }
    if (patch.value.isDefault && (row.status !== 'ready' || !row.providerVoiceId)) {
      throw new BadRequestException(
        'Only a ready voice can be the default. Wait until it is made.',
      );
    }
    let out = row;
    if (patch.value.name) out = await this.save(row.id, { name: patch.value.name });
    if (patch.value.isDefault) {
      await this.markDefault(orgId, row.userId, row.id);
      out = { ...out, isDefault: true };
    }
    return this.view(out, null);
  }

  /** Makes `voiceId` the member's only default, in one statement. */
  private async markDefault(orgId: string, userId: string, voiceId: string) {
    await this.db
      .update(studioVoices)
      .set({
        isDefault: sql`${studioVoices.id} = ${voiceId}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.userId, userId),
          isNull(studioVoices.deletedAt),
        ),
      );
  }

  /**
   * Keeps exactly one default among the member's ready voices when they have any: the marked one,
   * else the newest. Returns the default row (or null when the member has no ready voice).
   */
  private async ensureDefault(
    orgId: string,
    userId: string,
  ): Promise<StudioVoiceRow | null> {
    const rows = await this.db
      .select()
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.userId, userId),
          isNull(studioVoices.deletedAt),
        ),
      );
    const id = nextDefaultId(
      rows.map((r) => ({
        ...r,
        usable: r.status === 'ready' && !!r.providerVoiceId,
      })),
    );
    if (!id) return null;
    const current = rows.find((r) => r.id === id) as StudioVoiceRow;
    const others = rows.filter((r) => r.isDefault && r.id !== id);
    if (current.isDefault && !others.length) return current;
    await this.markDefault(orgId, userId, id);
    return { ...current, isDefault: true };
  }

  // ================================================================ voices to pick

  /**
   * Stock voices of the provider, after the org's ready clones (`kind: 'cloned'`): the caller's
   * own first, then the team's (a voice owner's consent covers the team's videos for the org).
   */
  /**
   * A short sample of a stock voice that has no sample of its own (Gemini voices), so a person can
   * hear it before picking. Made once with the caller's key and kept for everyone under
   * `studio/voice-samples/`; later presses only sign a link.
   */
  async voiceSample(
    orgId: string,
    providerRaw: string,
    voiceIdRaw: string,
  ): Promise<{ url: string }> {
    if (!isTtsProviderId(providerRaw))
      throw new BadRequestException('Unknown voice provider.');
    const provider = this.tts.get(providerRaw);
    const voiceId = String(voiceIdRaw ?? '').trim();
    const stock = await provider.listVoices(orgId).catch(() => []);
    const voice = stock.find((v) => v.id === voiceId);
    if (!voice) throw new NotFoundException('This voice was not found.');
    if (voice.previewUrl) return { url: voice.previewUrl };
    const key = `studio/voice-samples/${provider.id}/${voiceId.replace(/[^A-Za-z0-9_-]/g, '_')}.mp3`;
    const link = async () =>
      (await this.storage.signedDownloadUrl(key, {
        fileName: `${voiceId}.mp3`,
        contentType: 'audio/mpeg',
        expiresInSeconds: 6 * 3600,
        inline: true,
      })) ?? this.storage.resolveProxyMediaUrl(key);
    if (await this.storage.statObject(key)) return { url: await link() };
    if (!(await this.tts.available(provider, orgId)))
      throw new BadRequestException('This voice is not available right now.');
    const model = ttsModels(provider.id)[0]?.id ?? '';
    let audioPath: string | null = null;
    try {
      const speech = await provider.synthesize(orgId, {
        text: VOICE_SAMPLE_TEXT,
        voiceId,
        model,
        language: 'en',
      });
      audioPath = speech.audioPath;
      await this.storage.uploadFile(key, speech.audioPath, speech.mime || 'audio/mpeg');
    } catch (err) {
      this.logger.warn(
        `Voice sample ${provider.id}/${voiceId} failed: ${(err as Error).message}`,
      );
      throw new BadRequestException(
        'The voice sample could not be made. Try again in a minute.',
      );
    } finally {
      await discardTtsAudio(audioPath);
    }
    return { url: await link() };
  }

  async ttsVoices(
    orgId: string,
    providerRaw?: string,
    userId?: string | null,
  ): Promise<StudioTtsVoice[]> {
    const settings = resolveSettings(
      (await this.orgSettings(orgId)).videoStudio,
    );
    const providerId = providerRaw
      ? providerRaw
      : settings.faceless.ttsProvider;
    const provider = this.tts.get(providerId);
    const clones = await this.db
      .select({ voice: studioVoices, userName: users.name })
      .from(studioVoices)
      .leftJoin(users, eq(users.id, studioVoices.userId))
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          // Voice tiers: the members' clones of every engine (older ones were saved per engine).
          provider.id === 'tier'
            ? inArray(studioVoices.provider, ['tier', 'elevenlabs'])
            : eq(studioVoices.provider, provider.id),
          eq(studioVoices.status, 'ready'),
          isNull(studioVoices.deletedAt),
        ),
      )
      .orderBy(desc(studioVoices.createdAt));
    // The caller's own voices first (their default on top), then the team's.
    const mine = clones.filter((c) => c.voice.userId === userId);
    const mineFirst = [
      ...mine.filter((c) => c.voice.isDefault),
      ...mine.filter((c) => !c.voice.isDefault),
      ...clones.filter((c) => c.voice.userId !== userId),
    ];
    const cloned: StudioTtsVoice[] = mineFirst
      .filter((c) => !!c.voice.providerVoiceId)
      .map((c) => ({
        id:
          provider.id === 'tier' && c.voice.provider !== 'tier'
            ? `${c.voice.provider}:${c.voice.providerVoiceId}`
            : (c.voice.providerVoiceId as string),
        name: c.userName ? `${c.voice.name} (${c.userName})` : c.voice.name,
        kind: 'cloned',
        previewUrl: null,
        studioVoiceId: c.voice.id,
        isDefault: c.voice.isDefault,
        userId: c.voice.userId,
      }));
    let stock: StudioTtsVoice[] = [];
    if (await this.tts.available(provider, orgId)) {
      stock = await provider.listVoices(orgId).catch((err) => {
        this.logger.warn(
          `${provider.label} voices not listed for org ${orgId}: ${(err as Error).message}`,
        );
        return [];
      });
    }
    return [...cloned, ...stock];
  }

  /**
   * The org's clone row (any status, also deleted) named by its studio id or its provider voice
   * id, or null when the voice is not a clone of this org.
   */
  async cloneFor(
    orgId: string,
    studioVoiceId: unknown,
    providerVoiceId: unknown,
  ): Promise<StudioVoiceRow | null> {
    const byId = isUuid(studioVoiceId)
      ? eq(studioVoices.id, studioVoiceId)
      : null;
    const byProvider =
      typeof providerVoiceId === 'string' && providerVoiceId.trim()
        ? eq(studioVoices.providerVoiceId, providerVoiceId.trim())
        : null;
    const match =
      byId && byProvider ? or(byId, byProvider) : (byId ?? byProvider);
    if (!match) return null;
    const [row] = await this.db
      .select()
      .from(studioVoices)
      .where(and(eq(studioVoices.organizationId, orgId), match))
      .orderBy(desc(studioVoices.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** A ready voice of the org by its studio_voices id, or null. */
  async readyVoice(
    orgId: string,
    voiceId: unknown,
  ): Promise<StudioVoiceRow | null> {
    if (!isUuid(voiceId)) return null;
    const [row] = await this.db
      .select()
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.id, voiceId),
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.status, 'ready'),
          isNull(studioVoices.deletedAt),
        ),
      )
      .limit(1);
    return row && row.providerVoiceId ? row : null;
  }

  /** The member's default ready voice (else their newest ready one), or null. */
  async memberVoice(
    orgId: string,
    userId: string | null | undefined,
  ): Promise<StudioVoiceRow | null> {
    if (!isUuid(userId)) return null;
    const [row] = await this.db
      .select()
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.organizationId, orgId),
          eq(studioVoices.userId, userId),
          eq(studioVoices.status, 'ready'),
          isNull(studioVoices.deletedAt),
        ),
      )
      .orderBy(desc(studioVoices.isDefault), desc(studioVoices.createdAt))
      .limit(1);
    return row && row.providerVoiceId ? row : null;
  }

  // ================================================================ helpers

  view(row: StudioVoiceRow, userName: string | null): StudioMemberVoice {
    return {
      id: row.id,
      userId: row.userId,
      userName: userName ?? null,
      name: row.name,
      // White label (FR-07): every clone is a 'tier' voice (\own\); the engine is in the id.
      provider: 'tier',
      providerVoiceId:
        row.providerVoiceId && row.provider !== 'tier'
          ? `${isTtsProviderId(row.provider) ? row.provider : 'elevenlabs'}:${row.providerVoiceId}`
          : row.providerVoiceId,
      status: row.status as StudioVoiceStatus,
      sampleSeconds: row.sampleSeconds,
      dryRun: row.dryRun,
      isDefault: !!row.isDefault,
      error: row.error,
      consentAt: row.consentAt,
      createdAt: row.createdAt,
    };
  }

  private async row(orgId: string, voiceId: string): Promise<StudioVoiceRow> {
    if (!isUuid(voiceId)) throw new NotFoundException('Voice not found');
    const [row] = await this.db
      .select()
      .from(studioVoices)
      .where(
        and(
          eq(studioVoices.id, voiceId),
          eq(studioVoices.organizationId, orgId),
          isNull(studioVoices.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Voice not found');
    return row;
  }

  private async save(
    id: string,
    set: Partial<typeof studioVoices.$inferInsert>,
  ): Promise<StudioVoiceRow> {
    const [row] = await this.db
      .update(studioVoices)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(studioVoices.id, id))
      .returning();
    return row;
  }

  /**
   * Deletes the voice at the provider, then soft-deletes the row and removes the sample file.
   * `strict`: a provider failure is thrown (the row stays, so it can be retried); otherwise it is
   * logged and the row still goes.
   */
  private async removeRow(
    orgId: string,
    row: StudioVoiceRow,
    strict: boolean,
  ): Promise<void> {
    if (row.providerVoiceId && isTtsProviderId(row.provider)) {
      try {
        await this.tts
          .get(row.provider)
          .deleteVoice(orgId, row.providerVoiceId);
      } catch (err) {
        this.logger.warn(
          `Studio voice ${row.id} not deleted at ${row.provider}: ${(err as Error).message}`,
        );
        if (strict) {
          throw new BadRequestException(
            'The voice could not be deleted at the voice provider. Try again in a moment.',
          );
        }
      }
    }
    // A sample that could not be deleted keeps its key: the daily clean-up tries again.
    const gone = row.sampleKey
      ? await this.deleteFile(orgId, row.sampleKey)
      : true;
    await this.save(row.id, {
      status: 'deleted',
      isDefault: false,
      deletedAt: new Date(),
      ...(gone ? { sampleKey: null } : {}),
    });
  }

  private async deleteFile(orgId: string, key: string): Promise<boolean> {
    if (!isStudioKeyOfOrg(key, orgId)) return true;
    try {
      await this.storage.delete(key);
      return true;
    } catch (err) {
      this.logger.warn(
        `Voice sample ${key} not deleted: ${(err as Error).message}`,
      );
      return false;
    }
  }
}

/** A message the person can read (no provider internals beyond its own short answer). */
function readable(err: unknown): string {
  const text = String((err as Error)?.message || '').trim();
  if (!text) return 'The voice could not be made. Try again.';
  return text.slice(0, 400);
}
