import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaBusinessConnections,
  type MetaAssetNames,
  type MetaSelectedAssets,
} from '../../core/database/schema/meta_business_connections.js';
import { encryptToken } from '../social/accounts/social-crypto.util.js';
import {
  MetaTokenService,
  readPageTokens,
  readSelectedAssets,
  type MetaPageTokens,
} from './meta-token.service.js';

/** Assets one of the Meta sign-ins just connected; merged into the org's connection row. */
export interface MetaAssetPatch {
  /** Pages with the token of the sign-in that produced them. */
  pages?: Array<{ id: string; name?: string | null; businessToken?: string; userToken?: string }>;
  instagram?: Array<{ id: string; name?: string | null; pageId: string }>;
  wabas?: Array<{
    id: string;
    name?: string | null;
    phoneNumbers?: Array<{ id: string; name?: string | null }>;
  }>;
}

/** Pure: selected assets + names + page tokens after adding `patch` (nothing is ever removed). */
export function mergeAssetPatch(
  current: { assets: MetaSelectedAssets; names: MetaAssetNames; pageTokens: MetaPageTokens },
  patch: MetaAssetPatch,
) {
  const assets: MetaSelectedAssets = {
    ...current.assets,
    wabas: current.assets.wabas.map((w) => ({ id: w.id, phoneNumberIds: [...w.phoneNumberIds] })),
    pages: [...current.assets.pages],
    instagram: [...current.assets.instagram],
  };
  const names: MetaAssetNames = {
    ...current.names,
    pages: { ...(current.names.pages ?? {}) },
    instagram: { ...(current.names.instagram ?? {}) },
    wabas: { ...(current.names.wabas ?? {}) },
    phoneNumbers: { ...(current.names.phoneNumbers ?? {}) },
  };
  const pageTokens: MetaPageTokens = { ...current.pageTokens };

  for (const p of patch.pages ?? []) {
    const id = String(p.id || '').trim();
    if (!id) continue;
    if (!assets.pages.includes(id)) assets.pages.push(id);
    if (p.name) names.pages![id] = p.name;
    const entry = { ...(pageTokens[id] ?? {}) };
    if (p.businessToken) entry.business = p.businessToken;
    if (p.userToken) entry.user = p.userToken;
    if (entry.business || entry.user) pageTokens[id] = entry;
  }
  for (const ig of patch.instagram ?? []) {
    const id = String(ig.id || '').trim();
    if (!id || !ig.pageId) continue;
    if (!assets.instagram.includes(id)) assets.instagram.push(id);
    names.instagram![id] = { name: ig.name || names.instagram![id]?.name || id, pageId: ig.pageId };
  }
  for (const w of patch.wabas ?? []) {
    const id = String(w.id || '').trim();
    if (!id) continue;
    let row = assets.wabas.find((x) => x.id === id);
    if (!row) {
      row = { id, phoneNumberIds: [] };
      assets.wabas.push(row);
    }
    if (w.name) names.wabas![id] = w.name;
    for (const n of w.phoneNumbers ?? []) {
      const pid = String(n.id || '').trim();
      if (!pid) continue;
      if (!row.phoneNumberIds.includes(pid)) row.phoneNumberIds.push(pid);
      if (n.name) names.phoneNumbers![pid] = n.name;
    }
  }
  return { assets, names, pageTokens };
}

/**
 * Writes to the org's one Meta connection row from any of the sign-ins (business sign-in,
 * Instagram / publishing sign-in, WhatsApp Embedded Signup), so they all land in the same place.
 * Database only: safe to inject anywhere without import cycles.
 */
@Injectable()
export class MetaConnectionStore {
  constructor(
    private readonly database: DatabaseService,
    private readonly tokens: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async row(organizationId: string) {
    const [row] = await this.db
      .select()
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    return row ?? null;
  }

  /**
   * Adds assets to the connection (creating the row when this is the org's first Meta sign-in).
   * A row made here has no business token yet, so its status stays as it is / starts "connected"
   * only for the Page tokens it holds.
   */
  async addAssets(
    organizationId: string,
    patch: MetaAssetPatch,
    extra: { metaUserId?: string | null; userName?: string | null; connectedByUserId?: string | null } = {},
  ) {
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(metaBusinessConnections)
        .where(eq(metaBusinessConnections.organizationId, organizationId))
        .for('update')
        .limit(1);
      const merged = mergeAssetPatch(
        {
          assets: readSelectedAssets(existing?.selectedAssets),
          names: (existing?.assetNames ?? {}) as MetaAssetNames,
          pageTokens: readPageTokens(existing?.pageTokensEnc),
        },
        patch,
      );
      if (extra.userName && !merged.names.userName) merged.names.userName = extra.userName;
      const values = {
        selectedAssets: merged.assets,
        assetNames: merged.names,
        pageTokensEnc: Object.keys(merged.pageTokens).length
          ? encryptToken(JSON.stringify(merged.pageTokens))
          : null,
        updatedAt: new Date(),
      };
      if (existing) {
        await tx
          .update(metaBusinessConnections)
          .set({
            ...values,
            // A disconnected row comes back to life when a sign-in adds assets to it.
            ...(existing.status === 'disconnected' ? { status: 'connected' as const, lastError: null } : {}),
            ...(existing.metaUserId || !extra.metaUserId ? {} : { metaUserId: extra.metaUserId }),
          })
          .where(eq(metaBusinessConnections.id, existing.id));
      } else {
        await tx.insert(metaBusinessConnections).values({
          organizationId,
          ...values,
          status: 'connected',
          metaUserId: extra.metaUserId ?? null,
          connectedByUserId: extra.connectedByUserId ?? null,
        });
      }
    });
    this.tokens.forget(organizationId);
  }
}
