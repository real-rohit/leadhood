import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { mcpApiKeys, mcpOauthClients } from '../../core/database/schema/mcp.js';
import {
  ALLOWED_OAUTH_REDIRECT_HOSTS,
  CAPTURE_ACCESS_TTL_S,
  CAPTURE_CLIENT_TYPE,
  CAPTURE_EXTENSION_IDS_ENV,
  CAPTURE_REFRESH_TTL_S,
  CAPTURE_SCOPES,
  MCP_CLIENTS,
  captureExtensionIds,
  chromiumAppExtensionId,
  MCP_SCOPE_GROUPS,
  inferMcpClientTypeFromOAuth,
} from './mcp.constants.js';
import {
  generateAuthCode,
  generateOauthClientId,
  generateOauthClientSecret,
  hashSecret,
  pkceS256,
  timingSafeEqualHex,
  encryptSecret,
  decryptSecret,
} from './mcp-crypto.util.js';
import { McpKeysService } from './mcp-keys.service.js';

@Injectable()
export class McpOauthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly keys: McpKeysService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Public URLs for OAuth discovery. With `requestHost` set to one of the API
   * domains (the main one or API_PUBLIC_URL_ALIASES, e.g. api.ventaiq.ai while
   * api.ventaiq.in still runs), the URLs follow that domain so a client that
   * connected on either one keeps a matching issuer. Unknown hosts get the main URLs.
   */
  publicUrls(requestHost?: string) {
    const mainApi = (
      this.config.get<string>('API_PUBLIC_URL') ||
      this.config.get<string>('BACKEND_URL') ||
      'http://localhost:4000'
    ).replace(/\/$/, '');
    const mainFrontend = (
      this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000'
    ).replace(/\/$/, '');
    const { api, frontend } = this.resolveAlias(
      mainApi,
      mainFrontend,
      requestHost,
    );
    return {
      apiBase: api,
      frontendBase: frontend,
      mcpUrl: `${api}/api/mcp`,
      authorizeUrl: `${frontend}/mcp/authorize`,
      tokenUrl: `${api}/api/mcp/oauth/token`,
      registerUrl: `${api}/api/mcp/oauth/register`,
      resourceMetadataUrl: `${api}/.well-known/oauth-protected-resource`,
      authorizationServerMetadataUrl: `${api}/.well-known/oauth-authorization-server`,
    };
  }

  /** Alias api.X.si → frontend app.X.si (first label of FRONTEND_URL on the alias's domain). */
  private resolveAlias(
    mainApi: string,
    mainFrontend: string,
    requestHost?: string,
  ): { api: string; frontend: string } {
    const host = (requestHost || '').split(':')[0].trim().toLowerCase();
    if (!host) return { api: mainApi, frontend: mainFrontend };
    const aliases = (this.config.get<string>('API_PUBLIC_URL_ALIASES') || '')
      .split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter(Boolean);
    const match = aliases.find((origin) => {
      try {
        return new URL(origin).hostname.toLowerCase() === host;
      } catch {
        return false;
      }
    });
    if (!match) return { api: mainApi, frontend: mainFrontend };
    try {
      const front = new URL(mainFrontend);
      const label = front.hostname.split('.')[0];
      const domain = host.split('.').slice(1).join('.');
      front.hostname = `${label}.${domain}`;
      return { api: match, frontend: front.origin };
    } catch {
      return { api: match, frontend: mainFrontend };
    }
  }

  protectedResourceMetadata(requestHost?: string) {
    const urls = this.publicUrls(requestHost);
    return {
      resource: urls.mcpUrl,
      authorization_servers: [urls.apiBase],
      bearer_methods_supported: ['header'],
      scopes_supported: MCP_SCOPE_GROUPS.map((s) => s.id),
    };
  }

  authorizationServerMetadata(requestHost?: string) {
    const urls = this.publicUrls(requestHost);
    return {
      issuer: urls.apiBase,
      authorization_endpoint: urls.authorizeUrl,
      token_endpoint: urls.tokenUrl,
      registration_endpoint: urls.registerUrl,
      code_challenge_methods_supported: ['S256'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      response_types_supported: ['code'],
      token_endpoint_auth_methods_supported: [
        'client_secret_post',
        'client_secret_basic',
        'none',
      ],
      scopes_supported: MCP_SCOPE_GROUPS.map((s) => s.id),
    };
  }

  /** Our own Leadhood Capture extension IDs (pinned dev/zip ID + CAPTURE_EXTENSION_IDS). */
  captureExtensionIds(): string[] {
    return captureExtensionIds(
      this.config.get<string>(CAPTURE_EXTENSION_IDS_ENV),
    );
  }

  /** A chrome.identity redirect of our own extension: the sign-in is the Capture extension's. */
  isCaptureRedirect(uri: string): boolean {
    const id = chromiumAppExtensionId(uri);
    return !!id && this.captureExtensionIds().includes(id);
  }

  isAllowedRedirect(uri: string): boolean {
    // Browser extensions: only ours (any other extension could otherwise receive a CRM key).
    if (/\.chromiumapp\.org\.?$/i.test(this.hostOf(uri)))
      return this.isCaptureRedirect(uri);
    try {
      const url = new URL(uri);
      if (
        url.protocol !== 'https:' &&
        url.hostname !== 'localhost' &&
        url.hostname !== '127.0.0.1'
      ) {
        return false;
      }
      return ALLOWED_OAUTH_REDIRECT_HOSTS.some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      );
    } catch {
      return false;
    }
  }

  private hostOf(uri: string): string {
    try {
      return new URL(uri).hostname;
    } catch {
      return '';
    }
  }

  async ensureOrgClient(organizationId: string) {
    const existing = await this.keys.getOrgOauthClient(organizationId);
    if (existing) {
      const clientSecret = decryptSecret(existing.clientSecretEncrypted);
      if (clientSecret) {
        return { ...existing, clientSecret };
      }
      return this.rotateOrgClient(organizationId);
    }
    return this.rotateOrgClient(organizationId);
  }

  async rotateOrgClient(organizationId: string) {
    const clientId = generateOauthClientId();
    const secret = generateOauthClientSecret();
    const encrypted = encryptSecret(secret.raw);
    const existing = await this.keys.getOrgOauthClient(organizationId);
    if (existing) {
      await this.db.db
        .update(mcpOauthClients)
        .set({
          clientId,
          clientSecretHash: secret.hash,
          clientSecretEncrypted: encrypted,
          name: 'Leadhood Live Connect',
        })
        .where(eq(mcpOauthClients.id, existing.id));
    } else {
      await this.db.db.insert(mcpOauthClients).values({
        organizationId,
        clientId,
        clientSecretHash: secret.hash,
        clientSecretEncrypted: encrypted,
        name: 'Leadhood Live Connect',
        redirectUris: [],
      });
    }
    const row = await this.keys.getOrgOauthClient(organizationId);
    return { ...row, clientSecret: secret.raw };
  }

  async registerDynamicClient(body: {
    client_name?: string;
    redirect_uris?: string[];
  }) {
    const redirectUris = (body.redirect_uris || []).filter((u) =>
      this.isAllowedRedirect(u),
    );
    if (redirectUris.length === 0) {
      throw new BadRequestException(
        'redirect_uris must include a supported HTTPS callback',
      );
    }
    const clientId = generateOauthClientId();
    const secret = generateOauthClientSecret();
    await this.db.db.insert(mcpOauthClients).values({
      organizationId: null,
      clientId,
      clientSecretHash: secret.hash,
      name: body.client_name || 'MCP client',
      redirectUris,
    });
    return {
      client_id: clientId,
      client_secret: secret.raw,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'client_secret_post',
    };
  }

  async consent(params: {
    organizationId: string;
    userId: string;
    clientId: string;
    redirectUri: string;
    state?: string;
    codeChallenge?: string;
    scopes?: string[];
    clientType?: string;
  }) {
    if (!this.isAllowedRedirect(params.redirectUri)) {
      throw new BadRequestException('redirect_uri is not allowed');
    }
    const [client] = await this.db.db
      .select()
      .from(mcpOauthClients)
      .where(eq(mcpOauthClients.clientId, params.clientId))
      .limit(1);
    if (!client) throw new BadRequestException('Unknown OAuth client');
    if (
      client.organizationId &&
      client.organizationId !== params.organizationId
    ) {
      throw new BadRequestException(
        'OAuth client belongs to another organization',
      );
    }
    if (
      client.redirectUris?.length &&
      !client.redirectUris.includes(params.redirectUri)
    ) {
      throw new BadRequestException(
        'redirect_uri is not registered for this client',
      );
    }

    // The Capture extension is known by its redirect alone (never by a client_type the caller
    // sends): its key gets only the capture scopes, this org only, and a 24 h life with a refresh token.
    const capture = this.isCaptureRedirect(params.redirectUri);
    const clientType = capture
      ? CAPTURE_CLIENT_TYPE
      : inferMcpClientTypeFromOAuth({
          redirectUri: params.redirectUri,
          clientName: client.name,
          explicitType:
            params.clientType === CAPTURE_CLIENT_TYPE
              ? undefined
              : params.clientType,
        });
    const clientMeta = MCP_CLIENTS.find((c) => c.id === clientType);
    // Name carries the redirect host so a reconnect from the same app replaces its old
    // token (see exchangeToken) while e.g. claude.ai and Claude Code stay separate.
    const label = capture ? 'Leadhood Capture' : clientMeta?.label || 'MCP';
    const keyName = `${label} OAuth · ${new URL(params.redirectUri).host}`;
    const created = capture
      ? await this.keys.createKey(
          params.organizationId,
          params.userId,
          keyName,
          CAPTURE_SCOPES,
          clientType,
          {
            expiresAt: new Date(Date.now() + CAPTURE_ACCESS_TTL_S * 1000),
            allOrganizations: false,
            captureSignIn: true,
          },
        )
      : await this.keys.createKey(
          params.organizationId,
          params.userId,
          keyName,
          params.scopes,
          clientType,
        );
    const code = generateAuthCode();
    await this.redis.set(
      `mcp:oauth:code:${code}`,
      JSON.stringify({
        clientId: params.clientId,
        organizationId: params.organizationId,
        userId: params.userId,
        codeChallenge: params.codeChallenge || null,
        redirectUri: params.redirectUri,
        accessToken: created.secret,
        keyId: created.id,
        keyName,
        capture,
      }),
      180,
    );
    const redirect = new URL(params.redirectUri);
    redirect.searchParams.set('code', code);
    if (params.state) redirect.searchParams.set('state', params.state);
    return { redirectUrl: redirect.toString(), keyPrefix: created.keyPrefix };
  }

  async exchangeToken(body: Record<string, string>) {
    const grant = body.grant_type;
    if (grant === 'refresh_token') return this.refreshToken(body);
    if (grant !== 'authorization_code') {
      throw new BadRequestException('unsupported grant_type');
    }
    const code = body.code;
    const redirectUri = body.redirect_uri;
    const clientId = body.client_id;
    const clientSecret = body.client_secret;
    const verifier = body.code_verifier;
    if (!code || !clientId) {
      throw new BadRequestException('code and client_id are required');
    }
    const raw = await this.redis.get(`mcp:oauth:code:${code}`);
    if (!raw) throw new UnauthorizedException('Invalid or expired code');
    await this.redis.del(`mcp:oauth:code:${code}`);
    const payload = JSON.parse(raw) as {
      clientId: string;
      redirectUri: string;
      codeChallenge: string | null;
      accessToken: string;
      organizationId?: string;
      userId?: string;
      keyId?: string;
      keyName?: string;
      capture?: boolean;
    };
    if (payload.clientId !== clientId) {
      throw new UnauthorizedException('client_id mismatch');
    }
    if (redirectUri && payload.redirectUri !== redirectUri) {
      throw new UnauthorizedException('redirect_uri mismatch');
    }
    const [client] = await this.db.db
      .select()
      .from(mcpOauthClients)
      .where(eq(mcpOauthClients.clientId, clientId))
      .limit(1);
    if (!client) throw new UnauthorizedException('Unknown client');
    this.checkClientSecret(client, clientSecret);
    if (payload.codeChallenge) {
      if (!verifier) throw new UnauthorizedException('code_verifier required');
      if (pkceS256(verifier) !== payload.codeChallenge) {
        throw new UnauthorizedException('PKCE verification failed');
      }
    }
    // Only once the AI actually holds the new token: retire the one it replaces.
    if (
      payload.keyId &&
      payload.keyName &&
      payload.organizationId &&
      payload.userId
    ) {
      await this.keys.revokeReplacedKeys({
        organizationId: payload.organizationId,
        userId: payload.userId,
        name: payload.keyName,
        keepId: payload.keyId,
      });
    }
    if (payload.capture && payload.keyId) {
      const refresh = await this.keys.issueRefreshToken(
        payload.keyId,
        CAPTURE_REFRESH_TTL_S,
      );
      return {
        access_token: payload.accessToken,
        token_type: 'Bearer',
        expires_in: CAPTURE_ACCESS_TTL_S,
        refresh_token: refresh,
        scope: CAPTURE_SCOPES.join(' '),
      };
    }
    return {
      access_token: payload.accessToken,
      token_type: 'Bearer',
      expires_in: 60 * 60 * 24 * 365,
    };
  }

  private checkClientSecret(
    client: { clientSecretHash: string | null },
    clientSecret?: string,
  ) {
    if (client.clientSecretHash && clientSecret) {
      if (
        !timingSafeEqualHex(client.clientSecretHash, hashSecret(clientSecret))
      ) {
        throw new UnauthorizedException('Invalid client_secret');
      }
    }
  }

  /**
   * grant_type=refresh_token: a new access token (24 h) and a new refresh token on the same
   * connection; the old pair stops working at once. A revoked connection cannot refresh.
   */
  private async refreshToken(body: Record<string, string>) {
    const refreshToken = body.refresh_token;
    const clientId = body.client_id;
    if (!refreshToken || !clientId) {
      throw new BadRequestException('refresh_token and client_id are required');
    }
    const [client] = await this.db.db
      .select()
      .from(mcpOauthClients)
      .where(eq(mcpOauthClients.clientId, clientId))
      .limit(1);
    if (!client) throw new UnauthorizedException('Unknown client');
    this.checkClientSecret(client, body.client_secret);
    // Only clients that sign in through our own extension hold refresh tokens.
    if (!(client.redirectUris || []).some((u) => this.isCaptureRedirect(u))) {
      throw new UnauthorizedException('This client cannot refresh tokens');
    }
    const rotated = await this.keys.rotateWithRefreshToken(refreshToken, {
      accessTtlS: CAPTURE_ACCESS_TTL_S,
      refreshTtlS: CAPTURE_REFRESH_TTL_S,
    });
    if (!rotated)
      throw new UnauthorizedException('Invalid or expired refresh_token');
    // The key's own scopes: a token from before browser_bridge does not gain it by refreshing.
    const [key] = await this.db.db
      .select({ scopes: mcpApiKeys.scopes })
      .from(mcpApiKeys)
      .where(eq(mcpApiKeys.id, rotated.keyId))
      .limit(1);
    return {
      access_token: rotated.accessToken,
      token_type: 'Bearer',
      expires_in: CAPTURE_ACCESS_TTL_S,
      refresh_token: rotated.refreshToken,
      scope: ((key?.scopes as string[] | undefined) ?? CAPTURE_SCOPES).join(
        ' ',
      ),
    };
  }
}
