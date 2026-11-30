import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { randomBytes } from 'crypto';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  metaBusinessConnections,
  type MetaAssetNames,
  type MetaSelectedAssets,
} from '../../../core/database/schema/meta_business_connections.js';
import { metaAdsConnections } from '../../../core/database/schema/meta_ads.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { organizationMemberships } from '../../../core/database/schema/index.js';
import {
  metaAppId,
  metaAppSecret,
  metaGraphBaseUrl,
  metaGraphVersion,
} from '../../evolution/providers/meta-cloud-env.js';
import { WhatsappInstancesService } from '../../evolution/services/whatsapp-instances.service.js';
import { MessengerInstancesService } from '../../messenger/services/messenger-instances.service.js';
import { InstagramInstancesService } from '../../instagram/services/instagram-instances.service.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { graphApiErrorMessage } from '../../instagram/utils/instagram-token.util.js';
import {
  setConnectionMetaKey,
  setConnectionMetaSubKey,
} from '../../meta-ads/meta-ads-metadata.util.js';
import {
  EMPTY_META_ASSETS,
  MetaTokenService,
  readPageTokens,
  readSelectedAssets,
  type MetaPageTokens,
} from '../../meta-connection/meta-token.service.js';
import {
  cleanSelection,
  healthStatus,
  mergeById,
  missingScopes,
  missingTargets,
  normalizeActId,
  parseAdAccounts,
  parseDebugToken,
  parseNamed,
  parsePages,
  parseWabas,
  type MetaDiscovery,
  type MetaSelectionInput,
  type TokenInfo,
} from '../../meta-connection/meta-discovery.util.js';
import { META_PAGE_MESSAGING_SUBSCRIBED_FIELDS } from '../../../shared/utils/meta-webhook-messaging.util.js';
import { isSocialApprover } from '../social.util.js';
import { decryptToken, encryptToken } from './social-crypto.util.js';

const SESSION_TTL_SECONDS = 15 * 60;
const MAX_BUSINESSES = 10;
const MAX_PAGES_PER_LIST = 200;
const TICK_MS = 6 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 20 * 60 * 60 * 1000;
const SETTINGS_PATH = '/dashboard/social?tab=settings';

const PAGE_FIELDS =
  'id,name,access_token,picture{url},instagram_business_account{id,username,name}';
const AD_ACCOUNT_FIELDS = 'id,account_id,name,currency,account_status,business{id,name}';
const WABA_FIELDS = 'id,name,phone_numbers{id,display_phone_number,verified_name}';

interface ConnectSession {
  organizationId: string;
  userId: string | null;
  token: string;
  info: Omit<TokenInfo, 'expiresAt'> & { expiresAt: string | null };
  metaUser: { id: string | null; name: string | null };
  discovery: MetaDiscovery;
  /** WhatsApp Embedded Signup session info, when the same popup created a number. */
  whatsappSignup: { wabaId: string; phoneNumberId: string; businessId: string | null } | null;
}

type Actor = { userId: string | null; role: string };

/**
 * "Connect Meta business" (Meta 360, WS1): one Facebook Login for Business sign-in gives a
 * long-lived business token; the owner ticks the Pages, ad account, WhatsApp numbers, catalog and
 * dataset to use and every feature is set up from that. The token is stored encrypted and never
 * leaves the server. The older Page + Instagram sign-in (MetaConnectService) and WhatsApp
 * Embedded Signup (a brand-new number) write to the same row.
 */
@Injectable()
export class MetaBusinessConnectionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaBusinessConnectionService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly http: HttpService,
    private readonly messenger: MessengerInstancesService,
    private readonly instagram: InstagramInstancesService,
    private readonly notifications: NotificationsService,
    private readonly tokens: MetaTokenService,
    @Optional()
    @Inject(forwardRef(() => WhatsappInstancesService))
    private readonly whatsapp?: WhatsappInstancesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private assertApprover(role: string) {
    if (!isSocialApprover(role)) {
      throw new ForbiddenException('Only the owner or an admin can manage the Meta connection');
    }
  }

  /** Config id of the business sign-in; the older Page login config is the fallback. */
  private configId(): string | null {
    return (
      process.env.META_UNIFIED_CONFIG_ID?.trim() ||
      process.env.META_LOGIN_CONFIG_ID?.trim() ||
      null
    );
  }

  // ── Graph helpers (tokens go in params, never in logs) ───────────────

  private async graphGet<T>(path: string, params: Record<string, string | number>): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.get(`${metaGraphBaseUrl()}${path}`, { params, timeout: 30000 }),
      );
      return res.data as T;
    } catch (err) {
      throw new BadRequestException(`Facebook said: ${graphApiErrorMessage(err)}`);
    }
  }

  /** A list endpoint the token may not be allowed to read: empty instead of failing the wizard. */
  private async list(path: string, token: string, fields: string, max = 200): Promise<any[]> {
    const out: any[] = [];
    let after: string | undefined;
    try {
      for (let i = 0; i < 8 && out.length < max; i += 1) {
        const res = await this.graphGet<{
          data?: any[];
          paging?: { cursors?: { after?: string }; next?: string };
        }>(path, { access_token: token, fields, limit: 50, ...(after ? { after } : {}) });
        out.push(...(res.data ?? []));
        after = res.paging?.next ? res.paging.cursors?.after : undefined;
        if (!after) break;
      }
    } catch (err) {
      this.logger.debug(`Meta list ${path} skipped: ${(err as Error).message}`);
    }
    return out;
  }

  private async one(path: string, token: string, fields: string): Promise<any | null> {
    try {
      return await this.graphGet<any>(path, { access_token: token, fields });
    } catch {
      return null;
    }
  }

  private async debugToken(token: string): Promise<TokenInfo> {
    const appId = metaAppId();
    const secret = metaAppSecret();
    if (!appId || !secret) {
      throw new BadRequestException('Facebook login is not set up on this server yet');
    }
    const res = await this.graphGet<unknown>('/debug_token', {
      input_token: token,
      access_token: `${appId}|${secret}`,
    });
    return parseDebugToken(res);
  }

  /** Login code → business token (already long-lived for a system-user config). */
  private async exchange(login: { code?: string; accessToken?: string }): Promise<string> {
    const clientId = metaAppId();
    const clientSecret = metaAppSecret();
    if (!clientId || !clientSecret) {
      throw new BadRequestException('Facebook login is not set up on this server yet');
    }
    if (!login.code && !login.accessToken) {
      throw new BadRequestException('Facebook sign-in did not complete');
    }
    let token = login.accessToken || '';
    if (login.code) {
      const res = await this.graphGet<{ access_token?: string }>('/oauth/access_token', {
        client_id: clientId,
        client_secret: clientSecret,
        code: login.code,
      });
      token = res.access_token || '';
    }
    if (!token) throw new BadRequestException('Facebook did not return a sign-in token');
    return token;
  }

  /** A user token lasts about an hour until it is exchanged; business tokens need nothing. */
  private async longLived(token: string, info: TokenInfo): Promise<string> {
    if (info.type === 'SYSTEM_USER' || !info.expiresAt) return token;
    try {
      const long = await this.graphGet<{ access_token?: string }>('/oauth/access_token', {
        grant_type: 'fb_exchange_token',
        client_id: metaAppId()!,
        client_secret: metaAppSecret()!,
        fb_exchange_token: token,
      });
      return long.access_token || token;
    } catch (err) {
      this.logger.warn(`Long-lived token exchange failed: ${(err as Error).message}`);
      return token;
    }
  }

  /** Everything the sign-in can reach. Meta's own list of granted asset ids fills any gaps. */
  private async discoverAssets(token: string, info: TokenInfo): Promise<MetaDiscovery> {
    const [bizList, pageList, adList, assignedCatalogs] = await Promise.all([
      this.list('/me/businesses', token, 'id,name', 50),
      this.list('/me/accounts', token, PAGE_FIELDS, MAX_PAGES_PER_LIST),
      this.list('/me/adaccounts', token, AD_ACCOUNT_FIELDS),
      // A system user (business token) lists no businesses, but sees the catalogs shared with it.
      this.list('/me/assigned_product_catalogs', token, 'id,name'),
    ]);
    let businesses = parseNamed(bizList).map((b) => ({ id: b.id, name: b.name }));
    for (const id of missingTargets(info.targets.businesses, businesses).slice(0, MAX_BUSINESSES)) {
      const b = await this.one(`/${id}`, token, 'id,name');
      if (b?.id) businesses.push({ id: String(b.id), name: String(b.name || b.id) });
    }
    businesses = businesses.slice(0, MAX_BUSINESSES);
    // A system-user token often cannot read /{business}; the ad accounts carry the business name.
    const bizNames = new Map<string, string>();
    for (const a of adList as any[]) {
      if (a?.business?.id && a?.business?.name) bizNames.set(String(a.business.id), String(a.business.name));
    }
    // A business token has no business targets either: take the businesses its ad accounts belong to.
    const bizTargets = [...new Set([...info.targets.businesses, ...bizNames.keys()])];
    for (const id of missingTargets(bizTargets, businesses)) {
      if (bizNames.has(id)) businesses.push({ id, name: bizNames.get(id)! });
    }
    businesses = businesses.slice(0, MAX_BUSINESSES);
    businesses = businesses.map((b) => (b.name === b.id && bizNames.has(b.id) ? { ...b, name: bizNames.get(b.id)! } : b));

    let pages = parsePages(pageList);
    let adAccounts = parseAdAccounts(adList);
    let wabas = parseWabas([]);
    let catalogs = parseNamed(assignedCatalogs);
    let datasets = parseNamed([]);

    for (const b of businesses) {
      const [ownedAds, clientAds, ownedWabas, clientWabas, ownedCatalogs, clientCatalogs, pixels, ownedPixels] =
        await Promise.all([
          this.list(`/${b.id}/owned_ad_accounts`, token, AD_ACCOUNT_FIELDS),
          this.list(`/${b.id}/client_ad_accounts`, token, AD_ACCOUNT_FIELDS),
          this.list(`/${b.id}/owned_whatsapp_business_accounts`, token, WABA_FIELDS),
          this.list(`/${b.id}/client_whatsapp_business_accounts`, token, WABA_FIELDS),
          this.list(`/${b.id}/owned_product_catalogs`, token, 'id,name'),
          this.list(`/${b.id}/client_product_catalogs`, token, 'id,name'),
          this.list(`/${b.id}/adspixels`, token, 'id,name'),
          this.list(`/${b.id}/owned_pixels`, token, 'id,name'),
        ]);
      adAccounts = mergeById(
        adAccounts,
        parseAdAccounts([...ownedAds, ...clientAds]).map((a) => ({
          ...a,
          businessId: a.businessId ?? b.id,
        })),
      );
      wabas = mergeById(wabas, parseWabas([...ownedWabas, ...clientWabas], b.id));
      catalogs = mergeById(catalogs, parseNamed([...ownedCatalogs, ...clientCatalogs], b.id));
      datasets = mergeById(datasets, parseNamed([...pixels, ...ownedPixels], b.id));
    }

    // Assets Meta lists on the token itself (granular scopes) but no list endpoint returned.
    for (const id of missingTargets(info.targets.pages, pages).slice(0, 50)) {
      const p = await this.one(`/${id}`, token, PAGE_FIELDS);
      if (p) pages = mergeById(pages, parsePages([p]));
    }
    for (const id of missingTargets(info.targets.adAccounts, adAccounts).slice(0, 50)) {
      const a = await this.one(`/${id}`, token, AD_ACCOUNT_FIELDS);
      if (a) adAccounts = mergeById(adAccounts, parseAdAccounts([a]));
    }
    for (const id of missingTargets(info.targets.wabas, wabas).slice(0, 20)) {
      const w = await this.one(`/${id}`, token, WABA_FIELDS);
      if (w) wabas = mergeById(wabas, parseWabas([w]));
    }
    for (const id of missingTargets(info.targets.catalogs, catalogs).slice(0, 20)) {
      const c = await this.one(`/${id}`, token, 'id,name');
      if (c) catalogs = mergeById(catalogs, parseNamed([c]));
    }
    // Datasets (pixels) also hang off each ad account.
    for (const a of adAccounts.slice(0, 10)) {
      datasets = mergeById(
        datasets,
        parseNamed(await this.list(`/${a.id}/adspixels`, token, 'id,name'), a.businessId),
      );
    }
    return { businesses, pages, adAccounts, wabas, catalogs, datasets };
  }

  // ── Public status (no tokens) ────────────────────────────────────────

  private namedAssets(assets: MetaSelectedAssets, names: MetaAssetNames) {
    const label = (map: Record<string, string> | undefined, id: string) => map?.[id] || id;
    return {
      pages: assets.pages.map((id) => ({ id, name: label(names.pages, id) })),
      instagram: assets.instagram.map((id) => ({
        id,
        name: names.instagram?.[id]?.name || id,
        pageId: names.instagram?.[id]?.pageId || null,
      })),
      adAccounts: assets.adAccounts.map((id) => ({ id, name: label(names.adAccounts, id) })),
      whatsappAccounts: assets.wabas.map((w) => ({
        id: w.id,
        name: label(names.wabas, w.id),
        phoneNumbers: w.phoneNumberIds.map((id) => ({ id, name: label(names.phoneNumbers, id) })),
      })),
      catalogs: assets.catalogs.map((id) => ({ id, name: label(names.catalogs, id) })),
      datasets: assets.datasets.map((id) => ({ id, name: label(names.datasets, id) })),
    };
  }

  /** What the web card and MCP show: status, permissions and chosen assets. Never a token. */
  async status(organizationId: string) {
    const appId = metaAppId();
    const setup = {
      configured: Boolean(appId && metaAppSecret() && this.configId()),
      appId: appId ?? null,
      configId: this.configId(),
      graphVersion: metaGraphVersion(),
    };
    const [row] = await this.db
      .select()
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    if (!row) {
      return {
        ...setup,
        exists: false as const,
        connected: false,
        status: 'not_connected' as const,
        needsReconnect: false,
        assets: this.namedAssets(EMPTY_META_ASSETS, {}),
      };
    }
    const hasBusinessToken = Boolean(row.accessTokenEnc) && row.status !== 'disconnected';
    const daysLeft = row.expiresAt
      ? Math.floor((row.expiresAt.getTime() - Date.now()) / 86400000)
      : null;
    const expired = daysLeft !== null && daysLeft < 0;
    const status = !hasBusinessToken
      ? ('not_connected' as const)
      : expired
        ? ('invalid' as const)
        : row.status;
    const names = (row.assetNames ?? {}) as MetaAssetNames;
    return {
      ...setup,
      exists: true as const,
      connected: status === 'connected' || status === 'expiring',
      status,
      // The banner: sign in again when the token is invalid or has 7 days or less left.
      needsReconnect: status === 'invalid' || status === 'expiring',
      tokenType: hasBusinessToken ? row.tokenType : null,
      expiresAt: hasBusinessToken ? row.expiresAt : null,
      daysLeft: hasBusinessToken ? daysLeft : null,
      business: row.metaBusinessId
        ? { id: row.metaBusinessId, name: names.businessName || row.metaBusinessId }
        : null,
      signedInAs: names.userName || null,
      grantedScopes: row.grantedScopes ?? [],
      missingScopes: hasBusinessToken ? missingScopes(row.grantedScopes ?? []) : [],
      assets: this.namedAssets(readSelectedAssets(row.selectedAssets), names),
      lastCheckedAt: row.lastCheckedAt,
      lastError: row.lastError,
      updatedAt: row.updatedAt,
    };
  }

  // ── Step 1: sign-in → what can be connected ──────────────────────────

  async discover(
    organizationId: string,
    actor: Actor,
    login: {
      code?: string;
      accessToken?: string;
      whatsappSignup?: { wabaId?: string; phoneNumberId?: string; businessId?: string } | null;
    },
  ) {
    this.assertApprover(actor.role);
    let token = await this.exchange(login);
    let info = await this.debugToken(token);
    if (!info.valid) {
      throw new BadRequestException(info.error || 'Facebook did not accept this sign-in');
    }
    const long = await this.longLived(token, info);
    if (long !== token) {
      token = long;
      info = await this.debugToken(token).catch(() => info);
    }
    const [me, discovery] = await Promise.all([
      this.one('/me', token, 'id,name'),
      this.discoverAssets(token, info),
    ]);

    const signup =
      login.whatsappSignup &&
      /^\d+$/.test(String(login.whatsappSignup.wabaId || '')) &&
      /^\d+$/.test(String(login.whatsappSignup.phoneNumberId || ''))
        ? {
            wabaId: String(login.whatsappSignup.wabaId),
            phoneNumberId: String(login.whatsappSignup.phoneNumberId),
            businessId: /^\d+$/.test(String(login.whatsappSignup.businessId || ''))
              ? String(login.whatsappSignup.businessId)
              : null,
          }
        : null;
    // A number made in this popup may not be listed under a business yet: read it directly.
    if (signup && !discovery.wabas.some((w) => w.phoneNumbers.some((n) => n.id === signup.phoneNumberId))) {
      const w = await this.one(`/${signup.wabaId}`, token, WABA_FIELDS);
      if (w) {
        discovery.wabas = mergeById(
          parseWabas([w], signup.businessId),
          discovery.wabas.filter((x) => x.id !== signup.wabaId),
        );
      }
    }

    const sessionId = randomBytes(24).toString('hex');
    const session: ConnectSession = {
      organizationId,
      userId: actor.userId,
      token,
      info: { ...info, expiresAt: info.expiresAt ? info.expiresAt.toISOString() : null },
      metaUser: { id: me?.id ? String(me.id) : info.userId, name: me?.name ? String(me.name) : null },
      discovery,
      whatsappSignup: signup,
    };
    await this.redis.set(
      `social:meta:business:${sessionId}`,
      encryptToken(JSON.stringify(session)),
      SESSION_TTL_SECONDS,
    );

    const [row] = await this.db
      .select({ selectedAssets: metaBusinessConnections.selectedAssets })
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    const current = readSelectedAssets(row?.selectedAssets);
    const numbers = await this.db
      .select({ id: whatsappInstances.providerInstanceId })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, 'meta_cloud'),
        ),
      );
    const connectedNumbers = new Set(numbers.map((n) => n.id));
    const igRows = await this.db
      .select({ id: instagramInstances.instagramAccountId })
      .from(instagramInstances)
      .where(eq(instagramInstances.organizationId, organizationId));
    const connectedIg = new Set(igRows.map((r) => r.id).filter(Boolean));

    return {
      sessionId,
      signedInAs: session.metaUser.name,
      tokenType: info.type === 'SYSTEM_USER' ? 'business_integration' : 'user',
      expiresAt: info.expiresAt,
      missingScopes: missingScopes(info.scopes),
      businesses: discovery.businesses,
      pages: discovery.pages.map((p) => ({
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        instagram: p.instagram
          ? { ...p.instagram, connected: connectedIg.has(p.instagram.id) }
          : null,
        selected: current.pages.includes(p.id),
      })),
      adAccounts: discovery.adAccounts.map((a) => ({
        ...a,
        selected: current.adAccounts.includes(a.id),
      })),
      whatsappAccounts: discovery.wabas.map((w) => ({
        id: w.id,
        name: w.name,
        phoneNumbers: w.phoneNumbers.map((n) => ({
          ...n,
          connected: connectedNumbers.has(n.id),
          justCreated: signup?.phoneNumberId === n.id,
        })),
      })),
      catalogs: discovery.catalogs.map((c) => ({ ...c, selected: current.catalogs.includes(c.id) })),
      datasets: discovery.datasets.map((d) => ({ ...d, selected: current.datasets.includes(d.id) })),
    };
  }

  // ── Step 2: save the ticks and set every feature up ─────────────────

  /** Page webhooks incl. lead forms; without lead permissions Meta refuses `leadgen`, so retry. */
  private async subscribePage(pageId: string, pageToken: string): Promise<{ leadgen: boolean }> {
    const post = (fields: string[]) =>
      lastValueFrom(
        this.http.post(`${metaGraphBaseUrl()}/${pageId}/subscribed_apps`, null, {
          params: { access_token: pageToken, subscribed_fields: fields.join(',') },
          timeout: 30000,
        }),
      );
    const base = [...META_PAGE_MESSAGING_SUBSCRIBED_FIELDS] as string[];
    try {
      await post([...new Set([...base, 'feed', 'leadgen'])]);
      return { leadgen: true };
    } catch (err) {
      this.logger.warn(
        `Page ${pageId}: lead form webhook not subscribed (${graphApiErrorMessage(err)}); keeping messages and comments`,
      );
    }
    try {
      await post(base);
    } catch (err) {
      this.logger.warn(`Page ${pageId}: webhook subscribe failed (${graphApiErrorMessage(err)})`);
    }
    return { leadgen: false };
  }

  /** Meta Ads row: ad account + page from the wizard; the token comes from MetaTokenService. */
  private async applyAdsSettings(
    organizationId: string,
    connectionId: string,
    assets: MetaSelectedAssets,
  ) {
    if (!assets.adAccounts.length && !assets.catalogs.length && !assets.datasets.length) return;
    const [existing] = await this.db
      .select()
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const adAccountId = assets.adAccounts[0] ?? existing?.adAccountId ?? null;
    const pageId =
      existing?.pageId && assets.pages.includes(existing.pageId)
        ? existing.pageId
        : (assets.pages[0] ?? existing?.pageId ?? null);
    if (existing) {
      await this.db
        .update(metaAdsConnections)
        .set({
          adAccountId,
          pageId,
          ...(assets.adAccounts.length ? { enabled: true, status: 'connected' } : {}),
          updatedAt: new Date(),
        })
        .where(eq(metaAdsConnections.id, existing.id));
    } else {
      await this.db.insert(metaAdsConnections).values({
        organizationId,
        adAccountId,
        pageId,
        enabled: assets.adAccounts.length > 0,
        status: assets.adAccounts.length ? 'connected' : 'disconnected',
      });
    }
    await setConnectionMetaKey(this.db, organizationId, 'metaLogin', {
      connectionId,
      adAccountIds: assets.adAccounts,
      datasetIds: assets.datasets,
      wabaIds: assets.wabas.map((w) => w.id),
      catalogIds: assets.catalogs,
    });
    const meta = (existing?.metadata ?? {}) as Record<string, any>;
    // Fill empty settings only: what the owner typed in Meta Ads settings stays.
    if (assets.datasets[0] && !meta.capi?.datasetId) {
      await setConnectionMetaSubKey(this.db, organizationId, 'capi', 'datasetId', assets.datasets[0]);
    }
    if (assets.wabas[0] && !meta.capi?.wabaId) {
      await setConnectionMetaSubKey(this.db, organizationId, 'capi', 'wabaId', assets.wabas[0].id);
    }
    if (assets.catalogs[0] && meta.catalog?.catalogId !== assets.catalogs[0]) {
      await setConnectionMetaSubKey(this.db, organizationId, 'catalog', 'catalogId', assets.catalogs[0]);
    }
  }

  async save(organizationId: string, actor: Actor, sessionId: string, input: MetaSelectionInput) {
    this.assertApprover(actor.role);
    const key = `social:meta:business:${sessionId}`;
    const raw = await this.redis.get(key);
    const session: ConnectSession | null = raw
      ? (JSON.parse(decryptToken(raw) || 'null') as ConnectSession | null)
      : null;
    if (!session || session.organizationId !== organizationId) {
      throw new BadRequestException('This sign-in has expired. Click Connect Meta and sign in again.');
    }
    const picked = cleanSelection(session.discovery, input);
    const warnings: string[] = [];

    const [existing] = await this.db
      .select()
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    const before = readSelectedAssets(existing?.selectedAssets);
    const beforeNames = (existing?.assetNames ?? {}) as MetaAssetNames;
    const beforeTokens = readPageTokens(existing?.pageTokensEnc);

    // Page tokens: the business token's for ticked Pages; the publishing sign-in's are kept.
    const pageTokens: MetaPageTokens = {};
    for (const [pageId, entry] of Object.entries(beforeTokens)) {
      if (entry.user) pageTokens[pageId] = { user: entry.user };
    }
    // An Instagram account is served by its Page's token, so that Page's token is kept too.
    for (const p of [...picked.pages, ...picked.instagram]) {
      pageTokens[p.id] = { ...pageTokens[p.id], business: p.token };
    }

    // WhatsApp numbers first: a failed one is reported and left out, the rest still saves.
    const wabas: MetaSelectedAssets['wabas'] = [];
    const phoneNames: Record<string, string> = {};
    let whatsappNumbers = 0;
    for (const { waba, number } of picked.whatsappNumbers) {
      if (!this.whatsapp) {
        warnings.push(`WhatsApp number ${number.displayPhone} could not be added on this server`);
        continue;
      }
      try {
        await this.whatsapp.connectMetaCloudWithToken(organizationId, {
          wabaId: waba.id,
          phoneNumberId: number.id,
          accessToken: session.token,
          businessId: waba.businessId ?? session.whatsappSignup?.businessId ?? undefined,
          name: number.verifiedName || undefined,
          // Only a number the popup just created is registered; a live one is left as it is.
          register: session.whatsappSignup?.phoneNumberId === number.id,
        });
      } catch (err) {
        warnings.push(`WhatsApp ${number.displayPhone}: ${(err as Error).message}`);
        continue;
      }
      let row = wabas.find((w) => w.id === waba.id);
      if (!row) {
        row = { id: waba.id, phoneNumberIds: [] };
        wabas.push(row);
      }
      row.phoneNumberIds.push(number.id);
      phoneNames[number.id] = number.verifiedName
        ? `${number.verifiedName} (${number.displayPhone})`
        : number.displayPhone;
      whatsappNumbers += 1;
    }
    // Numbers connected earlier (Embedded Signup) stay on the connection.
    for (const w of before.wabas) {
      const row = wabas.find((x) => x.id === w.id);
      if (!row) wabas.push({ id: w.id, phoneNumberIds: [...w.phoneNumberIds] });
      else row.phoneNumberIds = [...new Set([...row.phoneNumberIds, ...w.phoneNumberIds])];
    }

    const assets: MetaSelectedAssets = {
      wabas,
      // Pages of the publishing sign-in stay; the wizard's ticks are added.
      pages: [
        ...new Set([
          ...before.pages.filter((id) => beforeTokens[id]?.user),
          ...picked.pages.map((p) => p.id),
        ]),
      ],
      instagram: [...new Set([...before.instagram, ...picked.instagram.map((p) => p.instagram!.id)])],
      adAccounts: picked.adAccounts.map((a) => a.id),
      catalogs: picked.catalogs.map((c) => c.id),
      datasets: picked.datasets.map((d) => d.id),
    };
    const byId = <T extends { id: string; name: string }>(list: T[]) =>
      Object.fromEntries(list.map((x) => [x.id, x.name]));
    const business = session.discovery.businesses.find((b) => b.id === picked.businessId);
    const names: MetaAssetNames = {
      ...beforeNames,
      businessName: business?.name ?? beforeNames.businessName ?? null,
      userName: session.metaUser.name ?? beforeNames.userName ?? null,
      pages: { ...(beforeNames.pages ?? {}), ...byId(session.discovery.pages) },
      instagram: {
        ...(beforeNames.instagram ?? {}),
        ...Object.fromEntries(
          picked.instagram.map((p) => [p.instagram!.id, { name: p.instagram!.name, pageId: p.id }]),
        ),
      },
      // Every discovered asset keeps its name, so the choice can be changed later without a new sign-in.
      adAccounts: byId(session.discovery.adAccounts),
      catalogs: byId(session.discovery.catalogs),
      datasets: byId(session.discovery.datasets),
      wabas: { ...(beforeNames.wabas ?? {}), ...byId(session.discovery.wabas) },
      phoneNumbers: { ...(beforeNames.phoneNumbers ?? {}), ...phoneNames },
    };

    const info = session.info;
    const expiresAt = info.expiresAt ? new Date(info.expiresAt) : null;
    const values = {
      metaBusinessId: picked.businessId,
      metaUserId: session.metaUser.id,
      accessTokenEnc: encryptToken(session.token),
      tokenType: info.type === 'SYSTEM_USER' ? 'business_integration' : 'user',
      expiresAt,
      pageTokensEnc: Object.keys(pageTokens).length ? encryptToken(JSON.stringify(pageTokens)) : null,
      grantedScopes: info.scopes,
      status: healthStatus({ valid: true, expiresAt }),
      selectedAssets: assets,
      assetNames: names,
      connectedByUserId: actor.userId,
      lastCheckedAt: new Date(),
      lastError: null,
      lastWarnedOn: null,
      updatedAt: new Date(),
    };
    const [saved] = await this.db
      .insert(metaBusinessConnections)
      .values({ organizationId, ...values })
      .onConflictDoUpdate({ target: metaBusinessConnections.organizationId, set: values })
      .returning({ id: metaBusinessConnections.id });
    this.tokens.forget(organizationId);

    // Pages: Connect Meta fills only Pages whose inbox has no token yet. A working inbox token is
    // kept: until App Review grants Advanced Access, the Connect Meta app can message app testers
    // only, so swapping tokens would stop replies to real customers.
    const have = await this.db
      .select({ pageId: messengerInstances.pageId, token: messengerInstances.pageAccessToken })
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId));
    const havePages = new Set(have.map((h) => h.pageId));
    const keepPages = new Set(have.filter((h) => h.token).map((h) => h.pageId));
    let pagesAdded = 0;
    let leadWebhooks = 0;
    for (const p of picked.pages) {
      try {
        if (!keepPages.has(p.id)) {
          await this.messenger.createOrUpdateInstance(
            organizationId,
            p.name,
            metaAppId() ?? '',
            '',
            p.id,
            p.token,
          );
          if (!havePages.has(p.id)) pagesAdded += 1;
        }
        if ((await this.subscribePage(p.id, p.token)).leadgen) leadWebhooks += 1;
        else warnings.push(`${p.name}: lead form alerts are not on yet (lead permissions missing)`);
      } catch (err) {
        warnings.push(`${p.name}: ${(err as Error).message}`);
      }
    }

    // Instagram accounts (many per org), with their Page's token.
    let instagramSaved = 0;
    if (picked.instagram.length && !info.scopes.includes('instagram_manage_messages')) {
      warnings.push('Instagram was not added: this Meta sign-in has no Instagram permissions');
    } else {
      const haveIg = await this.db
        .select({ igId: instagramInstances.instagramAccountId, token: instagramInstances.pageAccessToken })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId));
      const keepIg = new Set(haveIg.filter((h) => h.token && h.igId).map((h) => String(h.igId)));
      for (const p of picked.instagram) {
        try {
          if (!keepIg.has(p.instagram!.id)) await this.instagram.createOrUpdateInstance(
            organizationId,
            p.instagram!.name,
            metaAppId() ?? '',
            '',
            p.id,
            p.instagram!.id,
            p.token,
            { additional: true },
          );
          // The Page behind an Instagram account must send its events even when the Page itself was not ticked.
          if (!picked.pages.some((x) => x.id === p.id)) await this.subscribePage(p.id, p.token);
          instagramSaved += 1;
        } catch (err) {
          warnings.push(`${p.instagram!.name}: ${(err as Error).message}`);
        }
      }
    }

    try {
      await this.applyAdsSettings(organizationId, saved.id, assets);
    } catch (err) {
      warnings.push(`Meta Ads settings: ${(err as Error).message}`);
    }
    await this.redis.del(key);

    return {
      saved: {
        pages: picked.pages.length,
        pagesAdded,
        leadWebhooks,
        instagram: instagramSaved,
        adAccounts: assets.adAccounts.length,
        whatsappNumbers,
        catalogs: assets.catalogs.length,
        datasets: assets.datasets.length,
      },
      warnings,
      connection: await this.status(organizationId),
    };
  }

  // ── Change the choice later (web + MCP), no new sign-in ──────────────

  /**
   * Picks among assets the last sign-in already found (ad accounts, catalogs, datasets), or
   * removes Pages / WhatsApp accounts from the connection. Adding a new Page or number needs
   * the sign-in again, because only it can hand out their tokens.
   */
  async updateAssets(
    organizationId: string,
    actor: Actor,
    patch: {
      adAccounts?: string[];
      catalogs?: string[];
      datasets?: string[];
      removePages?: string[];
      removeWhatsappAccounts?: string[];
    },
  ) {
    this.assertApprover(actor.role);
    const [row] = await this.db
      .select()
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    if (!row || row.status === 'disconnected') {
      throw new BadRequestException('Meta is not connected yet. Use Connect Meta in Social Media → Settings.');
    }
    const assets = readSelectedAssets(row.selectedAssets);
    const names = (row.assetNames ?? {}) as MetaAssetNames;
    const choose = (
      label: string,
      known: Record<string, string> | undefined,
      ids: string[] | undefined,
      norm: (v: unknown) => string,
    ) => {
      if (ids === undefined) return undefined;
      if (!Array.isArray(ids)) throw new BadRequestException(`${label} must be a list of ids`);
      const clean = [...new Set(ids.map((x) => norm(x)).filter(Boolean))];
      const unknown = clean.filter((id) => !known?.[id]);
      if (unknown.length) {
        throw new BadRequestException(
          `${label}: ${unknown.join(', ')} not found in the last Meta sign-in. Sign in again with Connect Meta to add it.`,
        );
      }
      return clean;
    };
    const plain = (v: unknown) => String(v ?? '').trim();
    const adAccounts = choose('adAccounts', names.adAccounts, patch.adAccounts, normalizeActId);
    const catalogs = choose('catalogs', names.catalogs, patch.catalogs, plain);
    const datasets = choose('datasets', names.datasets, patch.datasets, plain);
    if (adAccounts !== undefined) assets.adAccounts = adAccounts;
    if (catalogs !== undefined) assets.catalogs = catalogs;
    if (datasets !== undefined) assets.datasets = datasets;

    let pageTokensEnc = row.pageTokensEnc;
    if (Array.isArray(patch.removePages) && patch.removePages.length) {
      const drop = new Set(patch.removePages.map(plain));
      assets.pages = assets.pages.filter((id) => !drop.has(id));
      assets.instagram = assets.instagram.filter((id) => !drop.has(names.instagram?.[id]?.pageId ?? ''));
      const tokens = readPageTokens(row.pageTokensEnc);
      for (const id of drop) delete tokens[id];
      pageTokensEnc = Object.keys(tokens).length ? encryptToken(JSON.stringify(tokens)) : null;
    }
    if (Array.isArray(patch.removeWhatsappAccounts) && patch.removeWhatsappAccounts.length) {
      const drop = new Set(patch.removeWhatsappAccounts.map(plain));
      assets.wabas = assets.wabas.filter((w) => !drop.has(w.id));
    }
    await this.db
      .update(metaBusinessConnections)
      .set({ selectedAssets: assets, pageTokensEnc, updatedAt: new Date() })
      .where(eq(metaBusinessConnections.id, row.id));
    this.tokens.forget(organizationId);
    await this.applyAdsSettings(organizationId, row.id, assets);
    return this.status(organizationId);
  }

  // ── Health ───────────────────────────────────────────────────────────

  /** Asks Meta whether the saved sign-in still works and stores the answer. */
  private async checkRow(row: typeof metaBusinessConnections.$inferSelect) {
    const token = decryptToken(row.accessTokenEnc);
    let status: 'connected' | 'expiring' | 'invalid';
    let expiresAt = row.expiresAt;
    let scopes = row.grantedScopes ?? [];
    let lastError: string | null = null;
    if (!token) {
      status = 'invalid';
      lastError = 'The saved Meta sign-in cannot be read. Connect Meta again.';
    } else {
      try {
        const info = await this.debugToken(token);
        status = healthStatus(info);
        if (info.valid) {
          expiresAt = info.expiresAt;
          if (info.scopes.length) scopes = info.scopes;
        } else {
          lastError = info.error;
        }
      } catch (err) {
        // Meta unreachable is not "invalid": keep the last known status and note the error.
        await this.db
          .update(metaBusinessConnections)
          .set({ lastCheckedAt: new Date(), lastError: (err as Error).message.slice(0, 500) })
          .where(eq(metaBusinessConnections.id, row.id));
        return row.status;
      }
    }
    await this.db
      .update(metaBusinessConnections)
      .set({
        status,
        expiresAt,
        grantedScopes: scopes,
        lastCheckedAt: new Date(),
        lastError,
        updatedAt: new Date(),
      })
      .where(eq(metaBusinessConnections.id, row.id));
    this.tokens.forget(row.organizationId);
    return status;
  }

  /** "Check now" (web + MCP). Read-only at Meta. */
  async check(organizationId: string, actor: { role: string }) {
    this.assertApprover(actor.role);
    const [row] = await this.db
      .select()
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    if (!row || !row.accessTokenEnc || row.status === 'disconnected') {
      throw new BadRequestException('Meta is not connected yet. Use Connect Meta in Social Media → Settings.');
    }
    await this.checkRow(row);
    return this.status(organizationId);
  }

  private async warnOwners(row: typeof metaBusinessConnections.$inferSelect, status: string) {
    const today = new Date().toISOString().slice(0, 10);
    if (row.lastWarnedOn === today) return;
    const daysLeft = row.expiresAt
      ? Math.max(0, Math.floor((row.expiresAt.getTime() - Date.now()) / 86400000))
      : null;
    const title = status === 'invalid' ? 'Reconnect Meta' : 'Meta sign-in expires soon';
    const text =
      status === 'invalid'
        ? 'Your Meta connection stopped working. Ads, lead forms, Page messages and WhatsApp on it are paused until you sign in again: Social Media → Settings → Connect Meta.'
        : `Your Meta connection expires in ${daysLeft ?? 'a few'} day(s). Sign in again before then so ads, lead forms and messages keep working: Social Media → Settings → Connect Meta.`;
    const people = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, row.organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    for (const p of people) {
      await this.notifications
        .createNotification(row.organizationId, p.userId, title, text, 'workflow_alert', {
          href: SETTINGS_PATH,
          event: 'meta.connection_reconnect',
        })
        .catch(() => undefined);
    }
    await this.db
      .update(metaBusinessConnections)
      .set({ lastWarnedOn: today })
      .where(eq(metaBusinessConnections.id, row.id));
  }

  /** Daily health check of every connection (one server claims each round). */
  private async tick() {
    const claimed = await this.redis
      .setIfNotExists('meta:connection:tick', String(process.pid), TICK_MS / 1000 - 60)
      .catch(() => false);
    if (!claimed) return;
    try {
      const due = await this.db
        .select()
        .from(metaBusinessConnections)
        .where(
          and(
            isNotNull(metaBusinessConnections.accessTokenEnc),
            sql`${metaBusinessConnections.status} <> 'disconnected'`,
            sql`(${metaBusinessConnections.lastCheckedAt} is null or ${metaBusinessConnections.lastCheckedAt} < ${new Date(Date.now() - CHECK_EVERY_MS).toISOString()}::timestamptz)`,
          ),
        )
        .limit(500);
      for (const row of due) {
        try {
          const status = await this.checkRow(row);
          if (status === 'invalid' || status === 'expiring') {
            const [fresh] = await this.db
              .select()
              .from(metaBusinessConnections)
              .where(eq(metaBusinessConnections.id, row.id))
              .limit(1);
            if (fresh) await this.warnOwners(fresh, status);
          }
        } catch (err) {
          this.logger.warn(`Meta connection check failed for org ${row.organizationId}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Meta connection check round failed: ${(err as Error).message}`);
    }
  }

  // ── Disconnect ───────────────────────────────────────────────────────

  /**
   * Forgets the business sign-in: its token and Page tokens are deleted and features go back to
   * their own saved tokens (or stop when they have none). Channels stay listed in their own
   * settings; nothing is removed at Meta.
   */
  async disconnect(organizationId: string, actor: { role: string }) {
    this.assertApprover(actor.role);
    const [row] = await this.db
      .select({ id: metaBusinessConnections.id, pageTokensEnc: metaBusinessConnections.pageTokensEnc })
      .from(metaBusinessConnections)
      .where(eq(metaBusinessConnections.organizationId, organizationId))
      .limit(1);
    if (!row) return { ok: true as const, wasConnected: false };
    await this.db
      .update(metaBusinessConnections)
      .set({
        accessTokenEnc: null,
        pageTokensEnc: null,
        expiresAt: null,
        grantedScopes: [],
        status: 'disconnected',
        selectedAssets: EMPTY_META_ASSETS,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(metaBusinessConnections.id, row.id));
    this.tokens.forget(organizationId);
    return { ok: true as const, wasConnected: true };
  }
}
