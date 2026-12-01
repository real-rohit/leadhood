import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaBusinessConnections,
  type MetaAssetNames,
  type MetaSelectedAssets,
} from '../../core/database/schema/meta_business_connections.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { instagramInstances } from '../../core/database/schema/instagram.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { decryptToken } from '../social/accounts/social-crypto.util.js';

export type MetaTokenPurpose =
  | 'ads'
  | 'leads'
  | 'catalog'
  | 'dataset'
  | { page: string }
  | { ig: string }
  | { waba: string };

export type MetaTokenSource =
  /** The org's "Connect Meta" login token. */
  | 'unified'
  /** A Page token saved with the "Connect Meta" login. */
  | 'unified_page'
  /** Old sources, kept for orgs that have not reconnected yet. */
  | 'meta_ads'
  | 'messenger'
  | 'instagram'
  | 'whatsapp';

export interface MetaTokenResult {
  token: string;
  source: MetaTokenSource;
}

export const EMPTY_META_ASSETS: MetaSelectedAssets = {
  wabas: [],
  pages: [],
  instagram: [],
  adAccounts: [],
  catalogs: [],
  datasets: [],
};

/** Saved jsonb → a full asset object (old / partial rows never break a reader). */
export function readSelectedAssets(raw: unknown): MetaSelectedAssets {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MetaSelectedAssets>;
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean))] : [];
  return {
    wabas: Array.isArray(r.wabas)
      ? r.wabas
          .filter((w) => w && typeof w === 'object' && String(w.id || '').trim())
          .map((w) => ({ id: String(w.id).trim(), phoneNumberIds: ids(w.phoneNumberIds) }))
      : [],
    pages: ids(r.pages),
    instagram: ids(r.instagram),
    adAccounts: ids(r.adAccounts),
    catalogs: ids(r.catalogs),
    datasets: ids(r.datasets),
  };
}

/**
 * Page tokens kept with the connection. `business` comes from the "Connect Meta business" sign-in
 * (messaging, lead forms, ads); `user` from the "Instagram & Page publishing" sign-in (posts,
 * comments, Instagram). Meta gives the two sign-ins different permissions, so both are kept.
 */
export type MetaPageTokens = Record<string, { business?: string; user?: string }>;

/** Decrypts the saved page-token blob (also reads the first, flat { pageId: token } shape). */
export function readPageTokens(enc: string | null | undefined): MetaPageTokens {
  try {
    const parsed = JSON.parse(decryptToken(enc) || '{}') as Record<string, unknown>;
    const out: MetaPageTokens = {};
    for (const [pageId, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v) out[pageId] = { business: v };
      else if (v && typeof v === 'object') {
        const o = v as { business?: unknown; user?: unknown };
        const entry: { business?: string; user?: string } = {};
        if (typeof o.business === 'string' && o.business) entry.business = o.business;
        if (typeof o.user === 'string' && o.user) entry.user = o.user;
        if (entry.business || entry.user) out[pageId] = entry;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** The decrypted unified connection, only when it can still be used. */
export interface UsableMetaConnection {
  /** Business sign-in token; null when only the Instagram / publishing sign-in was done. */
  token: string | null;
  /** Permissions of the business sign-in (empty when unknown). */
  scopes: string[];
  pageTokens: MetaPageTokens;
  assets: MetaSelectedAssets;
  names: MetaAssetNames;
}

/** Pure: is this row usable right now, and with which tokens? (null = fall back to old sources) */
export function usableConnection(
  row:
    | {
        status: string;
        expiresAt: Date | null;
        accessTokenEnc: string | null;
        pageTokensEnc: string | null;
        selectedAssets: unknown;
        assetNames: unknown;
        grantedScopes?: string[] | null;
      }
    | null
    | undefined,
  now = new Date(),
): UsableMetaConnection | null {
  if (!row) return null;
  if (row.status !== 'connected' && row.status !== 'expiring') return null;
  const expired = Boolean(row.expiresAt && row.expiresAt.getTime() <= now.getTime());
  const token = expired ? null : decryptToken(row.accessTokenEnc);
  const pageTokens = readPageTokens(row.pageTokensEnc);
  if (!token && !Object.keys(pageTokens).length) return null;
  return {
    token,
    scopes: Array.isArray(row.grantedScopes) ? row.grantedScopes : [],
    pageTokens,
    assets: readSelectedAssets(row.selectedAssets),
    names: (row.assetNames && typeof row.assetNames === 'object' ? row.assetNames : {}) as MetaAssetNames,
  };
}

/**
 * Pure: the token the unified connection gives for a purpose, or null when that asset was not
 * ticked in the wizard (then the old per-feature token is used, so nothing breaks).
 */
export function unifiedTokenFor(
  conn: UsableMetaConnection | null,
  purpose: MetaTokenPurpose,
): MetaTokenResult | null {
  if (!conn) return null;
  const a = conn.assets;
  if (typeof purpose === 'string') {
    const covered =
      purpose === 'ads'
        ? a.adAccounts.length > 0
        : purpose === 'leads'
          ? a.adAccounts.length > 0 || a.pages.length > 0
          : purpose === 'catalog'
            ? a.catalogs.length > 0 || a.adAccounts.length > 0
            : a.datasets.length > 0 || a.adAccounts.length > 0;
    return covered && conn.token ? { token: conn.token, source: 'unified' } : null;
  }
  if ('page' in purpose) {
    // Messaging, lead forms and ads: the business sign-in's Page token carries those permissions.
    const entry = conn.pageTokens[String(purpose.page)];
    const t = entry?.business || entry?.user;
    return t ? { token: t, source: 'unified_page' } : null;
  }
  if ('ig' in purpose) {
    // The business Page token only when that sign-in was granted Instagram messaging;
    // otherwise the Page token of the older Instagram / publishing sign-in.
    const igId = String(purpose.ig);
    if (!a.instagram.includes(igId)) return null;
    const pageId = conn.names.instagram?.[igId]?.pageId;
    const entry = pageId ? conn.pageTokens[pageId] : undefined;
    const businessOk = conn.scopes.includes('instagram_manage_messages');
    const t = (businessOk ? entry?.business : undefined) || entry?.user;
    return t ? { token: t, source: 'unified_page' } : null;
  }
  const wabaId = String(purpose.waba);
  return conn.token && a.wabas.some((w) => w.id === wabaId)
    ? { token: conn.token, source: 'unified' }
    : null;
}

const CACHE_MS = 30_000;

/**
 * One place that answers "which Meta token do I use for this?" (Meta 360, WS1).
 * Order: the org's "Connect Meta" connection first, then the older per-feature token
 * (Meta Ads settings, Messenger / Instagram account, WhatsApp number) for orgs that have not
 * reconnected yet. Tokens are never logged or returned to the browser.
 */
@Injectable()
export class MetaTokenService {
  private readonly cache = new Map<string, { at: number; conn: UsableMetaConnection | null }>();

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** Call after the connection row changes (save, check, disconnect). */
  forget(organizationId: string) {
    this.cache.delete(organizationId);
  }

  /** The org's usable unified connection (decrypted), cached for a few seconds. */
  async unified(organizationId: string): Promise<UsableMetaConnection | null> {
    const hit = this.cache.get(organizationId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.conn;
    const [row] = await this.db
      .select({
        status: metaBusinessConnections.status,
        expiresAt: metaBusinessConnections.expiresAt,
        accessTokenEnc: metaBusinessConnections.accessTokenEnc,
        pageTokensEnc: metaBusinessConnections.pageTokensEnc,
        selectedAssets: metaBusinessConnections.selectedAssets,
        assetNames: metaBusinessConnections.assetNames,
        grantedScopes: metaBusinessConnections.grantedScopes,
      })
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    const conn = usableConnection(row);
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(organizationId, { at: Date.now(), conn });
    return conn;
  }

  /** Best token for a purpose, with where it came from; null when the org has none. */
  async get(organizationId: string, purpose: MetaTokenPurpose): Promise<MetaTokenResult | null> {
    // A broken unified row must never take the old sources down with it.
    const conn = await this.unified(organizationId).catch(() => null);
    return unifiedTokenFor(conn, purpose) ?? (await this.legacy(organizationId, purpose));
  }

  /** Shorthand for readers that already hold their old token: unified first, else `fallback`. */
  async tokenOr(
    organizationId: string,
    purpose: MetaTokenPurpose,
    fallback: string | null | undefined,
  ): Promise<string | null> {
    const conn = await this.unified(organizationId).catch(() => null);
    return unifiedTokenFor(conn, purpose)?.token ?? (fallback || null);
  }

  private async legacy(
    organizationId: string,
    purpose: MetaTokenPurpose,
  ): Promise<MetaTokenResult | null> {
    if (typeof purpose === 'string') {
      const [c] = await this.db
        .select({ token: metaAdsConnections.accessToken })
        .from(metaAdsConnections)
        .where(eq(metaAdsConnections.organizationId, organizationId))
        .limit(1);
      return c?.token ? { token: c.token, source: 'meta_ads' } : null;
    }
    if ('page' in purpose) {
      const pageId = String(purpose.page);
      const [m] = await this.db
        .select({ token: messengerInstances.pageAccessToken })
        .from(messengerInstances)
        .where(
          and(
            eq(messengerInstances.organizationId, organizationId),
            eq(messengerInstances.pageId, pageId),
          ),
        )
        .limit(1);
      if (m?.token) return { token: m.token, source: 'messenger' };
      const [i] = await this.db
        .select({ token: instagramInstances.pageAccessToken })
        .from(instagramInstances)
        .where(
          and(
            eq(instagramInstances.organizationId, organizationId),
            eq(instagramInstances.pageId, pageId),
          ),
        )
        .limit(1);
      return i?.token ? { token: i.token, source: 'instagram' } : null;
    }
    if ('ig' in purpose) {
      const [i] = await this.db
        .select({ token: instagramInstances.pageAccessToken })
        .from(instagramInstances)
        .where(
          and(
            eq(instagramInstances.organizationId, organizationId),
            eq(instagramInstances.instagramAccountId, String(purpose.ig)),
          ),
        )
        .limit(1);
      return i?.token ? { token: i.token, source: 'instagram' } : null;
    }
    const [w] = await this.db
      .select({ metadata: whatsappInstances.metadata })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, 'meta_cloud'),
          sql`${whatsappInstances.metadata}->>'wabaId' = ${String(purpose.waba)}`,
        ),
      )
      .limit(1);
    const token = (w?.metadata as Record<string, unknown> | null)?.accessToken;
    return typeof token === 'string' && token ? { token, source: 'whatsapp' } : null;
  }
}
