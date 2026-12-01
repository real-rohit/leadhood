import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, ilike, isNotNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  platformMediaLibrary,
  platformMediaLibraryUses,
  type PlatformMediaLibraryRow,
} from '../../core/database/schema/platform_media_library.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AiPlatformService } from '../ai/services/ai-platform.service.js';
import { AiCreditsService } from '../ai/services/ai-credits.service.js';
import { GeminiProvider } from '../ai/providers/gemini.provider.js';
import { resolveGeminiApiKeyFromEnv } from '../ai/utils/multimodal-embedding.util.js';
import {
  MEDIA_LIBRARY_EMBED_MODEL,
  MEDIA_LIBRARY_EXTRA_SECONDS,
  MEDIA_LIBRARY_PREFIX,
  MEDIA_LIBRARY_SETTING_KEY,
  cleanMediaLibrarySettings,
  libraryEligibility,
  libraryPromptKey,
  libraryReuseCredits,
  normalizeLibraryPrompt,
  pickLibraryMatch,
  vectorLiteral,
  type LibraryClipFacts,
  type MediaLibrarySettings,
} from './platform-media-library.util.js';

const SETTINGS_CACHE_MS = 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface LibrarySaveInput {
  orgId: string;
  projectId: string | null;
  /** The clip's subject text (what it shows), not the full engine prompt. */
  prompt: string;
  aspect: string;
  seconds: number;
  storageKey: string;
  mimeType: string;
  costUsd: number;
  facts: Omit<LibraryClipFacts, 'prompt'>;
  model: string;
}

export interface LibraryMatch {
  item: PlatformMediaLibraryRow;
  similarity: number;
}

/**
 * The platform-wide library of AI clips (Super Admin → Media library). Studio saves each finished
 * text-to-video clip here once; a later slot asking for the same thing reuses the stored file and
 * the org pays the clip's first credits (never less than making it again would cost). Every method
 * a Studio flow calls is best-effort: a library problem never breaks or blocks a clip.
 */
@Injectable()
export class PlatformMediaLibraryService {
  private readonly logger = new Logger(PlatformMediaLibraryService.name);
  private settingsCache: { at: number; value: MediaLibrarySettings } | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Optional() private readonly platform?: AiPlatformService,
    @Optional() private readonly credits?: AiCreditsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings

  async settings(): Promise<MediaLibrarySettings> {
    if (this.settingsCache && Date.now() - this.settingsCache.at < SETTINGS_CACHE_MS) {
      return this.settingsCache.value;
    }
    let raw: unknown = null;
    try {
      const [row] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, MEDIA_LIBRARY_SETTING_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch {
      raw = null;
    }
    const value = cleanMediaLibrarySettings(raw);
    this.settingsCache = { at: Date.now(), value };
    return value;
  }

  async saveSettings(patch: Partial<MediaLibrarySettings>, userId?: string | null): Promise<MediaLibrarySettings> {
    const current = await this.settings();
    const next = cleanMediaLibrarySettings({
      ...current,
      ...(typeof patch?.saveEnabled === 'boolean' ? { saveEnabled: patch.saveEnabled } : {}),
      ...(typeof patch?.reuseEnabled === 'boolean' ? { reuseEnabled: patch.reuseEnabled } : {}),
      ...(patch?.threshold !== undefined ? { threshold: patch.threshold } : {}),
    });
    await this.db
      .insert(platformSettings)
      .values({ key: MEDIA_LIBRARY_SETTING_KEY, value: { ...next }, updatedBy: userId ?? null })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: { ...next }, updatedBy: userId ?? null, updatedAt: new Date() },
      });
    this.settingsCache = { at: Date.now(), value: next };
    return next;
  }

  // ---------------------------------------------------------------- embedding (fixed model)

  /** Leadhood's own Gemini key (platform settings, else the server env). */
  private async geminiKey(): Promise<string | null> {
    try {
      const p: any = this.platform ? await this.platform.platform() : null;
      const ai = p?.ai || {};
      const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');
      const key =
        (ai.provider === 'gemini' ? text(ai.apiKey) : '') ||
        text(ai.providerKeys?.gemini) ||
        (ai.fallbackProvider === 'gemini' ? text(ai.fallbackApiKey) : '');
      return key || resolveGeminiApiKeyFromEnv();
    } catch {
      return resolveGeminiApiKeyFromEnv();
    }
  }

  /** The library vector of a subject text, always with the same model; null when it cannot be made. */
  private async embed(text: string): Promise<number[] | null> {
    const clean = normalizeLibraryPrompt(text);
    if (!clean) return null;
    const apiKey = await this.geminiKey();
    if (!apiKey) return null;
    try {
      const v = await new GeminiProvider({ apiKey, model: '' } as any).generateEmbedding(clean, MEDIA_LIBRARY_EMBED_MODEL);
      return Array.isArray(v) && v.length === 3072 ? v : null;
    } catch (err) {
      this.logger.warn(`Media library embedding failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  // ---------------------------------------------------------------- save

  /** Keeps a finished clip in the library (a platform copy of the file). Never throws. */
  async saveClip(input: LibrarySaveInput): Promise<PlatformMediaLibraryRow | null> {
    try {
      const facts = { ...input.facts, prompt: input.prompt };
      const ok = libraryEligibility(facts);
      if (!ok.ok) return null;
      if (!(await this.settings()).saveEnabled) return null;
      const seconds = num(input.seconds);
      if (!input.storageKey || seconds <= 0) return null;
      const promptKey = libraryPromptKey(input.prompt, input.aspect);
      // The same request (subject, aspect, engine, length) is kept once.
      const [dupe] = await this.db
        .select({ id: platformMediaLibrary.id })
        .from(platformMediaLibrary)
        .where(
          and(
            eq(platformMediaLibrary.promptKey, promptKey),
            eq(platformMediaLibrary.provider, String(input.facts.provider)),
            eq(platformMediaLibrary.model, input.model),
            sql`abs(${platformMediaLibrary.seconds} - ${seconds}) < 0.5`,
          ),
        )
        .limit(1);
      if (dupe) return null;

      const id = randomUUID();
      const ext = /webm/i.test(input.mimeType) ? 'webm' : 'mp4';
      const fileKey = `${MEDIA_LIBRARY_PREFIX}/${id}.${ext}`;
      const sizeBytes = await this.copyFile(input.storageKey, fileKey, input.mimeType);
      const costUsd = Math.max(0, num(input.costUsd));
      const credits = this.credits ? await this.credits.creditsFor(costUsd, 'platform').catch(() => 0) : 0;
      const embedding = await this.embed(input.prompt);
      const [row] = await this.db
        .insert(platformMediaLibrary)
        .values({
          id,
          kind: 'video_clip',
          status: 'active',
          sourceOrgId: input.orgId,
          sourceProjectId: input.projectId && UUID.test(input.projectId) ? input.projectId : null,
          source: 'studio_broll',
          provider: String(input.facts.provider),
          model: input.model,
          prompt: String(input.prompt).slice(0, 2000),
          promptKey,
          aspect: input.aspect,
          seconds: String(seconds),
          fileKey,
          mimeType: input.mimeType || 'video/mp4',
          sizeBytes,
          embedding: embedding as any,
          costUsd: costUsd.toFixed(4),
          credits: credits.toFixed(4),
        })
        .returning();
      this.logger.log(`Media library: saved clip ${id} (${input.facts.provider}/${input.model}, ${seconds}s) from org ${input.orgId}`);
      return row ?? null;
    } catch (err) {
      this.logger.warn(`Media library: clip not saved: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  /** Copies a stored object to another key through a temp file (clips are never held in memory). */
  private async copyFile(fromKey: string, toKey: string, mimeType: string): Promise<number | null> {
    const dir = await mkdtemp(join(tmpdir(), 'media-lib-'));
    try {
      const file = join(dir, 'clip');
      const ok = await this.storage.downloadToFile(fromKey, file);
      if (!ok) throw new Error(`stored file ${fromKey} could not be read`);
      const size = (await stat(file)).size;
      await this.storage.uploadFile(toKey, file, mimeType || 'video/mp4');
      return size;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------- reuse

  /** The library clip for this request, or null (off, nothing close enough, or any error). */
  async findMatch(input: {
    prompt: string;
    aspect: string;
    seconds: number;
    facts: Omit<LibraryClipFacts, 'prompt'>;
  }): Promise<LibraryMatch | null> {
    try {
      if (!libraryEligibility({ ...input.facts, prompt: input.prompt }).ok) return null;
      const settings = await this.settings();
      if (!settings.reuseEnabled) return null;
      const need = num(input.seconds);
      if (need <= 0) return null;
      const promptKey = libraryPromptKey(input.prompt, input.aspect);
      const base = and(
        eq(platformMediaLibrary.status, 'active'),
        eq(platformMediaLibrary.kind, 'video_clip'),
        eq(platformMediaLibrary.aspect, input.aspect),
        sql`${platformMediaLibrary.seconds} >= ${need - 0.25}`,
        sql`${platformMediaLibrary.seconds} <= ${need + MEDIA_LIBRARY_EXTRA_SECONDS}`,
      );
      const exact = await this.db
        .select()
        .from(platformMediaLibrary)
        .where(and(base, eq(platformMediaLibrary.promptKey, promptKey)))
        .orderBy(desc(platformMediaLibrary.useCount))
        .limit(5);
      const byId = new Map<string, PlatformMediaLibraryRow>(exact.map((r) => [r.id, r]));
      const candidates = exact.map((r) => ({ id: r.id, seconds: num(r.seconds), similarity: 1, keyMatch: true }));
      if (!candidates.length) {
        const vec = await this.embed(input.prompt);
        if (vec) {
          const lit = vectorLiteral(vec);
          const near = await this.db
            .select({
              row: platformMediaLibrary,
              similarity: sql<number>`1 - (${platformMediaLibrary.embedding} <=> ${lit}::vector)`,
            })
            .from(platformMediaLibrary)
            .where(and(base, isNotNull(platformMediaLibrary.embedding)))
            .orderBy(sql`${platformMediaLibrary.embedding} <=> ${lit}::vector`)
            .limit(8);
          for (const n of near) {
            byId.set(n.row.id, n.row);
            candidates.push({ id: n.row.id, seconds: num(n.row.seconds), similarity: num(n.similarity), keyMatch: false });
          }
        }
      }
      const best = pickLibraryMatch(candidates, need, settings.threshold);
      if (!best) return null;
      const item = byId.get(best.id);
      return item ? { item, similarity: best.similarity } : null;
    } catch (err) {
      this.logger.warn(`Media library lookup failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  /** Copies a library clip to a project's storage key; returns the size in bytes. Throws on failure. */
  async copyInto(item: PlatformMediaLibraryRow, toKey: string): Promise<number | null> {
    return this.copyFile(item.fileKey, toKey, item.mimeType);
  }

  /** The credits a reuse is charged: the first price, never under today's quote for making it. */
  async reuseCredits(item: PlatformMediaLibraryRow, quoteUsd: number): Promise<number> {
    const quote = this.credits ? await this.credits.creditsFor(Math.max(0, num(quoteUsd)), 'platform').catch(() => 0) : 0;
    return libraryReuseCredits(num(item.credits), quote);
  }

  /** One reuse is recorded on the item and in the uses log. Never throws. */
  async recordUse(input: {
    item: PlatformMediaLibraryRow;
    orgId: string;
    projectId: string | null;
    prompt: string;
    similarity: number;
    credits: number;
  }): Promise<void> {
    try {
      await this.db.insert(platformMediaLibraryUses).values({
        itemId: input.item.id,
        organizationId: input.orgId,
        projectId: input.projectId && UUID.test(input.projectId) ? input.projectId : null,
        prompt: String(input.prompt || '').slice(0, 2000),
        similarity: input.similarity.toFixed(4),
        credits: input.credits.toFixed(4),
      });
      await this.db
        .update(platformMediaLibrary)
        .set({
          useCount: sql`${platformMediaLibrary.useCount} + 1`,
          creditsEarned: sql`${platformMediaLibrary.creditsEarned} + ${input.credits.toFixed(4)}::numeric`,
          lastUsedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(platformMediaLibrary.id, input.item.id));
    } catch (err) {
      this.logger.warn(`Media library: use of ${input.item.id} not recorded: ${(err as Error)?.message || err}`);
    }
  }

  // ---------------------------------------------------------------- Super Admin

  async list(query: { status?: string; q?: string; limit?: number; offset?: number }) {
    const limit = Math.min(100, Math.max(1, Math.floor(num(query.limit) || 40)));
    const offset = Math.max(0, Math.floor(num(query.offset)));
    const status = query.status === 'hidden' || query.status === 'active' ? query.status : null;
    const q = String(query.q || '').trim().slice(0, 100);
    const where = and(
      status ? eq(platformMediaLibrary.status, status) : undefined,
      q
        ? or(
            ilike(platformMediaLibrary.prompt, `%${q}%`),
            ilike(platformMediaLibrary.model, `%${q}%`),
            ilike(platformMediaLibrary.provider, `%${q}%`),
          )
        : undefined,
    );
    const rows = await this.db
      .select({
        item: platformMediaLibrary,
        sourceOrgName: sql<string | null>`coalesce(${organizations.settings}->>'name', ${organizations.settings}->>'businessName', ${organizations.slug})`,
      })
      .from(platformMediaLibrary)
      .leftJoin(organizations, eq(organizations.id, platformMediaLibrary.sourceOrgId))
      .where(where)
      .orderBy(desc(platformMediaLibrary.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(platformMediaLibrary)
      .where(where);
    const items = await Promise.all(
      rows.map(async ({ item, sourceOrgName }) => ({
        id: item.id,
        status: item.status,
        prompt: item.prompt,
        provider: item.provider,
        model: item.model,
        aspect: item.aspect,
        seconds: num(item.seconds),
        costUsd: num(item.costUsd),
        credits: num(item.credits),
        useCount: item.useCount,
        creditsEarned: num(item.creditsEarned),
        sourceOrgId: item.sourceOrgId,
        sourceOrgName: sourceOrgName ?? null,
        lastUsedAt: item.lastUsedAt,
        createdAt: item.createdAt,
        sizeBytes: item.sizeBytes,
        url: await this.storage
          .signedDownloadUrl(item.fileKey, { fileName: `${item.id}.mp4`, contentType: item.mimeType, expiresInSeconds: 3600 })
          .catch(() => null),
      })),
    );
    return { items, total: Number(total) || 0, limit, offset };
  }

  async stats() {
    const [a] = await this.db
      .select({
        items: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${platformMediaLibrary.status} = 'active')::int`,
        reuses: sql<number>`coalesce(sum(${platformMediaLibrary.useCount}), 0)::int`,
        creditsEarned: sql<number>`coalesce(sum(${platformMediaLibrary.creditsEarned}), 0)::float8`,
        vendorUsdSaved: sql<number>`coalesce(sum(${platformMediaLibrary.costUsd} * ${platformMediaLibrary.useCount}), 0)::float8`,
        vendorUsdSpent: sql<number>`coalesce(sum(${platformMediaLibrary.costUsd}), 0)::float8`,
      })
      .from(platformMediaLibrary);
    return {
      items: Number(a?.items) || 0,
      active: Number(a?.active) || 0,
      reuses: Number(a?.reuses) || 0,
      creditsEarned: Math.round((Number(a?.creditsEarned) || 0) * 100) / 100,
      vendorUsdSaved: Math.round((Number(a?.vendorUsdSaved) || 0) * 100) / 100,
      vendorUsdSpent: Math.round((Number(a?.vendorUsdSpent) || 0) * 100) / 100,
      settings: await this.settings(),
    };
  }

  async setStatus(id: string, status: unknown) {
    if (!UUID.test(String(id))) throw new BadRequestException('The clip id is not valid.');
    if (status !== 'active' && status !== 'hidden') throw new BadRequestException('Status must be active or hidden.');
    const [row] = await this.db
      .update(platformMediaLibrary)
      .set({ status, updatedAt: new Date() })
      .where(eq(platformMediaLibrary.id, id))
      .returning({ id: platformMediaLibrary.id, status: platformMediaLibrary.status });
    if (!row) throw new NotFoundException('Library clip not found.');
    return row;
  }

  /** Deletes a clip and its platform file (projects that reused it keep their own copy). */
  async remove(id: string) {
    if (!UUID.test(String(id))) throw new BadRequestException('The clip id is not valid.');
    const [row] = await this.db
      .delete(platformMediaLibrary)
      .where(eq(platformMediaLibrary.id, id))
      .returning({ id: platformMediaLibrary.id, fileKey: platformMediaLibrary.fileKey });
    if (!row) throw new NotFoundException('Library clip not found.');
    await this.storage.delete(row.fileKey).catch((err) =>
      this.logger.warn(`Media library: file ${row.fileKey} not deleted: ${(err as Error)?.message || err}`),
    );
    return { id: row.id, deleted: true };
  }
}
