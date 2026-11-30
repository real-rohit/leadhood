import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads } from '../../core/database/schema/index.js';
import { canSeeOrgWide } from '../../core/auth/rbac/scope.util.js';
import {
  MEMORY_BLOCK_LABELS,
  MEMORY_SCOPE_KINDS,
  type MemoryBlockLabel,
  type MemoryFact,
  type MemoryProvenance,
  type MemoryScope,
  type MemoryScopeKind,
} from './contracts.js';
import { MemoryStoreService } from './memory-store.service.js';
import { MemoryRecallService } from './recall/memory-recall.service.js';
import { MemoryEmbedderService } from './memory-embedder.service.js';
import { MemorySettingsService, assertCanManageMemory, type MemorySettingsPatch } from './memory-settings.service.js';
import { MemoryBackfillService } from './memory-backfill.service.js';
import { isMemType, normalizeSlotKey } from './memory-text.util.js';

export type MemoryViewer = { organizationId: string; userId: string; role: string };

const isOwnerAdmin = (role: string) => ['owner', 'admin', 'super_admin'].includes(role);

/**
 * The Brain page and MCP surface of memory v2 (one service, so the web and MCP have the same
 * permissions). Who sees what:
 * - owner / admin: every scope in the org; only they edit org facts, settings and blocks.
 * - everyone: their own member scope (read + edit + delete).
 * - org-wide roles (manager): org facts read-only, any lead.
 * - agents: org facts read-only (trusted only), leads assigned to them.
 * Employee and vendor scopes: owner / admin only.
 */
@Injectable()
export class MemoryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly store: MemoryStoreService,
    private readonly recallSvc: MemoryRecallService,
    private readonly embedder: MemoryEmbedderService,
    private readonly settingsSvc: MemorySettingsService,
    private readonly backfillSvc: MemoryBackfillService,
  ) {}

  parseScope(v: MemoryViewer, kind: unknown, id: unknown): MemoryScope {
    const k = String(kind || 'member') as MemoryScopeKind;
    if (!(MEMORY_SCOPE_KINDS as readonly string[]).includes(k)) throw new BadRequestException('Unknown memory scope');
    if (k === 'org') return { kind: 'org', id: v.organizationId };
    const sid = String(id || (k === 'member' ? v.userId : ''));
    if (!/^[0-9a-f-]{36}$/i.test(sid)) throw new BadRequestException('scopeId is required');
    return { kind: k, id: sid };
  }

  /** Throws when the viewer may not read (or write) this scope. */
  async assertScope(v: MemoryViewer, scope: MemoryScope, write: boolean): Promise<void> {
    if (isOwnerAdmin(v.role)) return;
    if (scope.kind === 'member' && scope.id === v.userId) return;
    if (scope.kind === 'org' && !write) return;
    if (scope.kind === 'lead') {
      if (canSeeOrgWide(v.role)) return;
      const [lead] = await this.database.db
        .select({ assignedUserId: leads.assignedUserId })
        .from(leads)
        .where(and(eq(leads.organizationId, v.organizationId), eq(leads.id, scope.id)))
        .limit(1);
      if (lead && lead.assignedUserId === v.userId) return;
    }
    throw new ForbiddenException('You cannot see this memory');
  }

  private async ensureOn(v: MemoryViewer) {
    const s = await this.settingsSvc.state(v.organizationId);
    if (!s.enabled) throw new ForbiddenException('Agent memory v2 is off for this organization');
    return s;
  }

  private async factInOrg(v: MemoryViewer, id: string, write: boolean): Promise<MemoryFact> {
    const f = await this.store.get(v.organizationId, id);
    if (!f) throw new NotFoundException('Memory not found');
    await this.assertScope(v, f.scope, write);
    return f;
  }

  async settings(v: MemoryViewer) {
    return this.settingsSvc.state(v.organizationId);
  }

  async updateSettings(v: MemoryViewer, patch: MemorySettingsPatch) {
    await this.ensureOn(v);
    return this.settingsSvc.update(v.organizationId, v.role, patch);
  }

  /** Search (hybrid recall) or list a scope. */
  async search(v: MemoryViewer, input: { scopeKind?: string; scopeId?: string; q?: string; asOf?: string; limit?: number }) {
    await this.ensureOn(v);
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, false);
    const orgTrustedOnly = scope.kind === 'org' && !isOwnerAdmin(v.role) && !canSeeOrgWide(v.role);
    const asOf = input.asOf && !Number.isNaN(Date.parse(input.asOf)) ? new Date(input.asOf) : null;
    if (input.q?.trim() || asOf) {
      const r = await this.recallSvc.recall({
        organizationId: v.organizationId,
        scopes: [scope],
        query: input.q?.trim() || '',
        tokenBudget: 2000,
        asOf,
        orgTrustedOnly,
      });
      return { scope, counts: await this.store.counts(v.organizationId, scope), facts: r.facts, blocks: r.blocks };
    }
    const facts = await this.store.listLive(v.organizationId, [scope], {
      limit: Math.min(Number(input.limit) || 200, 500),
      trustedOnly: orgTrustedOnly,
    });
    const blocks = await this.store.blocks(v.organizationId, [scope]);
    return { scope, counts: await this.store.counts(v.organizationId, scope), facts, blocks };
  }

  async timeline(v: MemoryViewer, input: { factId?: string; scopeKind?: string; scopeId?: string; slotKey?: string }) {
    await this.ensureOn(v);
    if (input.factId) {
      const f = await this.factInOrg(v, input.factId, false);
      const chain = await this.store.timeline(v.organizationId, f.scope, { factId: f.id });
      const versions = await this.store.versions(v.organizationId, f.id);
      return { scope: f.scope, facts: chain, versions: versions.map((x) => ({ version: x.version, text: x.text, change: x.change, at: x.createdAt.toISOString(), by: x.changedBy })) };
    }
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, false);
    if (!input.slotKey) throw new BadRequestException('factId or slotKey is required');
    return { scope, facts: await this.store.timeline(v.organizationId, scope, { slotKey: input.slotKey }), versions: [] };
  }

  async add(v: MemoryViewer, input: { scopeKind?: string; scopeId?: string; text: string; memType?: string; slotKey?: string; pinned?: boolean }) {
    await this.ensureOn(v);
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, true);
    if (!input.text?.trim()) throw new BadRequestException('text is required');
    const provenance: MemoryProvenance = isOwnerAdmin(v.role) ? 'owner' : 'staff';
    const embedding = await this.embedder.embed(v.organizationId, input.text);
    return this.store.add(
      v.organizationId,
      {
        scope,
        text: input.text,
        memType: isMemType(input.memType) ? (input.memType as MemoryFact['memType']) : 'semantic',
        slotKey: normalizeSlotKey(input.slotKey ?? null),
        provenance,
        pinned: !!input.pinned,
        importance: 0.8,
        sourceRefs: [{ kind: 'manual' }],
        createdBy: v.userId,
      },
      embedding,
    );
  }

  async edit(v: MemoryViewer, id: string, patch: { text?: string; pinned?: boolean }) {
    await this.ensureOn(v);
    const f = await this.factInOrg(v, id, true);
    if (f.validTo) throw new BadRequestException('This fact was replaced; edit the newer one');
    const embedding = patch.text !== undefined ? await this.embedder.embed(v.organizationId, patch.text) : null;
    return this.store.editText(v.organizationId, id, { text: patch.text, pinned: patch.pinned }, v.userId, embedding);
  }

  async remove(v: MemoryViewer, id: string) {
    await this.ensureOn(v);
    await this.factInOrg(v, id, true);
    return this.store.remove(v.organizationId, id, v.userId);
  }

  async restore(v: MemoryViewer, id: string) {
    await this.ensureOn(v);
    await this.factInOrg(v, id, true);
    return this.store.restore(v.organizationId, id, v.userId);
  }

  /** "Forget everything about X" in one scope (soft delete, restorable one by one). */
  async forgetAbout(v: MemoryViewer, input: { scopeKind?: string; scopeId?: string; text?: string }) {
    await this.ensureOn(v);
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, true);
    const text = String(input.text || '').trim();
    if (!text && !isOwnerAdmin(v.role) && scope.kind !== 'member') throw new ForbiddenException('Only an owner or admin can clear a whole scope');
    return { removed: await this.store.forgetMatching(v.organizationId, scope, text || null, v.userId) };
  }

  async blocks(v: MemoryViewer, input: { scopeKind?: string; scopeId?: string }) {
    await this.ensureOn(v);
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, false);
    return this.store.blocks(v.organizationId, [scope]);
  }

  async updateBlock(v: MemoryViewer, input: { scopeKind?: string; scopeId?: string; label: string; text: string }) {
    await this.ensureOn(v);
    const scope = this.parseScope(v, input.scopeKind, input.scopeId);
    await this.assertScope(v, scope, true);
    if (!(MEMORY_BLOCK_LABELS as readonly string[]).includes(input.label)) throw new BadRequestException('Unknown block');
    if (scope.kind === 'org') assertCanManageMemory(v.role);
    return this.store.upsertBlock(v.organizationId, scope, input.label as MemoryBlockLabel, String(input.text ?? ''), v.userId);
  }

  async backfill(v: MemoryViewer) {
    await this.ensureOn(v);
    assertCanManageMemory(v.role);
    return this.backfillSvc.backfillOrg(v.organizationId);
  }
}
