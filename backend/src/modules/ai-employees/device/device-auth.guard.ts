import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { mcpApiKeys } from '../../../core/database/schema/mcp.js';
import type { BrowserDevice } from '../../../core/database/schema/browser_hands.js';
import { DeviceAccessService } from './device-access.service.js';
import { canonicalRequest, tsWithinSkew, verifySignature } from './device-crypto.util.js';
import { DeviceRegistryService } from './device-registry.service.js';
// Pure constants file (no Nest, no imports): this guard still stays off the mcp module.
import { BROWSER_BRIDGE_SCOPE, CAPTURE_CLIENT_TYPE, hasMcpScope } from '../../mcp/mcp.constants.js';

export const DEVICE_PAIRING_KEY = 'browser_device_pairing';
/** The pairing route: bearer + a proof signature with the new key, no device id yet. */
export const DevicePairing = () => SetMetadata(DEVICE_PAIRING_KEY, true);

/** What the guard puts on the request. */
export interface DeviceRequestContext {
  organizationId: string;
  userId: string;
  /** Live membership role. */
  role: string;
  apiKeyId: string | null;
  /** Absent on the pairing route. */
  device?: BrowserDevice;
  /** Pairing route only. */
  pairProof?: { sig: string; ts: string };
}

/** The part of McpAuthService.authenticate the guard needs (resolved at run time: no import of the mcp module). */
export interface BearerActor {
  organizationId: string;
  userId: string;
  role: string;
  apiKeyId?: string;
  clientType?: string;
  scopes?: string[];
}
export interface BearerAuthenticator {
  authenticate(headers: Record<string, unknown>): Promise<BearerActor | null>;
}
export const BEARER_AUTHENTICATOR = 'BROWSER_HANDS_BEARER_AUTHENTICATOR';

interface FastifyLikeRequest {
  method: string;
  url: string;
  headers: Record<string, unknown>;
  body?: unknown;
  rawBody?: Buffer | string;
  deviceAuth?: DeviceRequestContext;
}

const header = (h: Record<string, unknown>, name: string): string => {
  const v = h[name] ?? h[name.toLowerCase()];
  return Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '';
};

/**
 * device_auth: the device key / signature is wrong ("Reconnect this browser", the key stays).
 * token_invalid: the sign-in (bearer) is not accepted, so the extension refreshes once, then signs out.
 */
const fail = (error: 'device_auth' | 'device_revoked' | 'token_invalid' = 'device_auth'): never => {
  throw new UnauthorizedException({ error });
};

/** The exact bytes the extension signed: raw JSON body, a raw upload buffer, or empty. */
export function signedBodyOf(req: FastifyLikeRequest): Buffer | string {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.rawBody !== undefined && req.rawBody !== null) return req.rawBody;
  return '';
}

/**
 * Guards `/api/device/*` (WS8 plan §4):
 * 1. Bearer through McpAuthService.authenticate; the key must be a capture key (client type
 *    `capture`, not a legacy name-only key) whose own row holds scope `browser_bridge` (R7: only
 *    keys made by the extension's OAuth sign-in get it; an older token gets it by signing in again),
 *    and its member must still be in the org.
 * 2. Pairing route: the proof is checked by DeviceRegistryService.pair.
 * 3. Every other route: `x-viq-device` is the key member's own device, not revoked; `x-viq-ts` within
 *    ±120 s; `x-viq-sig` verifies over `${METHOD}\n${path}\n${ts}\n${sha256hex(body)}`; the signature
 *    was never seen before (Redis NX, 5 min).
 * Failures: 401 {error:'token_invalid'} for the bearer (key, scope, member), {error:'device_auth'}
 * for the device and signature, {error:'device_revoked'} for a revoked device.
 */
@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
    private readonly database: DatabaseService,
    private readonly registry: DeviceRegistryService,
    private readonly access: DeviceAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<FastifyLikeRequest>();
    const pairing = this.reflector.getAllAndOverride<boolean>(DEVICE_PAIRING_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    req.deviceAuth = await this.authenticate(req, !!pairing);
    return true;
  }

  async authenticate(req: FastifyLikeRequest, pairing: boolean): Promise<DeviceRequestContext> {
    const authn = await this.bearer();
    const actor = authn ? await authn.authenticate(req.headers).catch(() => null) : null;
    if (!actor || actor.clientType !== CAPTURE_CLIENT_TYPE || !actor.apiKeyId) return fail('token_invalid');
    if (!(await this.bridgeKey(actor.apiKeyId))) return fail('token_invalid');
    const member = await this.access.memberState(actor.organizationId, actor.userId);
    const role = member.role;
    if (!role) {
      // Member removed or blocked: their devices go (sweeper does the same).
      await this.registry
        .revokeAllForUser(actor.organizationId, actor.userId, member.blocked ? 'member_blocked' : 'member_removed')
        .catch(() => 0);
      return fail('token_invalid');
    }
    const ts = header(req.headers, 'x-viq-ts');
    const base = { organizationId: actor.organizationId, userId: actor.userId, role, apiKeyId: actor.apiKeyId };
    if (pairing) {
      const sig = header(req.headers, 'x-viq-pair-sig');
      if (!sig || !ts) return fail();
      return { ...base, pairProof: { sig, ts } };
    }
    const device = await this.registry.get(header(req.headers, 'x-viq-device'));
    if (!device || device.userId !== actor.userId || device.organizationId !== actor.organizationId) return fail();
    if (device.revokedAt) return fail('device_revoked');
    if (!tsWithinSkew(ts)) return fail();
    const sig = header(req.headers, 'x-viq-sig');
    const data = canonicalRequest(req.method, String(req.url || '').split('?')[0], ts, signedBodyOf(req));
    if (!sig || !verifySignature(device.publicKey, data, sig)) return fail();
    if (!(await this.registry.claimSignature(sig))) return fail();
    return { ...base, device };
  }

  /**
   * capture client type (never a legacy key) and scope browser_bridge on the key's own row: the
   * actor's scopes are the capture defaults for every capture key, so they prove nothing here.
   */
  private async bridgeKey(apiKeyId: string): Promise<boolean> {
    const [key] = await this.database.db
      .select({ clientType: mcpApiKeys.clientType, scopes: mcpApiKeys.scopes, revokedAt: mcpApiKeys.revokedAt })
      .from(mcpApiKeys)
      .where(eq(mcpApiKeys.id, apiKeyId))
      .limit(1);
    if (!key || key.revokedAt || key.clientType !== CAPTURE_CLIENT_TYPE) return false;
    return hasMcpScope(Array.isArray(key.scopes) ? key.scopes : [], BROWSER_BRIDGE_SCOPE);
  }

  private async bearer(): Promise<BearerAuthenticator | null> {
    try {
      return this.moduleRef.get<BearerAuthenticator>(BEARER_AUTHENTICATOR, { strict: false });
    } catch {
      /* not overridden */
    }
    try {
      const { McpAuthService } = await import('../../mcp/mcp-auth.service.js');
      return this.moduleRef.get(McpAuthService, { strict: false }) as unknown as BearerAuthenticator;
    } catch {
      return null;
    }
  }
}
