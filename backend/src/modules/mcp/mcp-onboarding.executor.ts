import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { isAgent } from '../../core/auth/rbac/scope.util.js';
import { MCP_ONBOARDING_TOOLS } from './mcp-onboarding.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_ONBOARDING_TOOLS.map((t) => t.name));
const PROVIDERS = new Set(['evolution', 'meta_cloud', 'doubletick']);
/** Baileys shows a new QR about every 20 seconds. */
const QR_LIFETIME_SECONDS = 20;

type InstanceRow = {
  id: string;
  name?: string | null;
  provider?: string | null;
  providerInstanceId?: string | null;
  status?: string | null;
  phoneNumber?: string | null;
  purpose?: string | null;
  aiMode?: string | null;
  metadata?: unknown;
  lastConnectedAt?: Date | string | null;
  createdAt?: Date | string | null;
};

/** Same rule as the app route (assertCanManageWhatsapp): connecting numbers is admin work. */
function assertCanManageWhatsapp(actor: McpActor) {
  if (isAgent(actor.role)) {
    throw new ForbiddenException('Only admins can manage WhatsApp numbers');
  }
}

/** A picture the user can see, or null (Evolution may give the raw QR text instead). */
export function qrDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (/^data:image\/(png|jpeg|svg\+xml);base64,/i.test(v)) return v;
  // Bare PNG base64 (starts with the PNG signature).
  if (v.startsWith('iVBOR') && /^[A-Za-z0-9+/=\r\n]+$/.test(v))
    return `data:image/png;base64,${v.replace(/\s/g, '')}`;
  return null;
}

/** Replace every given secret in a text with [hidden]. */
export function hideSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('[hidden]');
  }
  return out;
}

function iso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The fields MCP may see: never metadata (DoubleTick key, Meta token) or the stored QR. */
function safeInstance(i: InstanceRow) {
  const meta = (
    i.metadata && typeof i.metadata === 'object' ? i.metadata : {}
  ) as Record<string, unknown>;
  const pick = (k: string) => (typeof meta[k] === 'string' ? meta[k] : null);
  return {
    id: i.id,
    name: i.name ?? null,
    provider: i.provider ?? null,
    status: i.status ?? null,
    connected: i.status === 'CONNECTED',
    phoneNumber: i.phoneNumber || null,
    purpose: i.purpose || 'full',
    aiMode: i.aiMode || null,
    // Set when the QR was scanned with a different WhatsApp number than the saved one (Leadhood
    // unlinked it): { expected, linked, at }. Scan again with the phone of `expected`.
    wrongNumber:
      meta.wrongNumber && typeof meta.wrongNumber === 'object' ? meta.wrongNumber : null,
    ...(i.provider === 'meta_cloud'
      ? {
          wabaId: pick('wabaId'),
          connectedVia: pick('connectedVia'),
          verifiedName: pick('verifiedName'),
          qualityRating: pick('qualityRating'),
        }
      : {}),
    lastConnectedAt: iso(i.lastConnectedAt),
    createdAt: iso(i.createdAt),
  };
}

/**
 * WhatsApp onboarding over MCP: same service and the same role rule as
 * organizations/:id/whatsapp-instances (POST /, GET :id/qr, GET :id/status, POST meta-cloud/manual).
 * Services come through ModuleRef so the MCP module needs no new imports.
 */
@Injectable()
export class McpOnboardingExecutor {
  private readonly logger = new Logger(McpOnboardingExecutor.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  private get whatsapp(): WhatsappInstancesService {
    return this.moduleRef.get(WhatsappInstancesService, { strict: false });
  }

  private get onboarding(): OnboardingService {
    return this.moduleRef.get(OnboardingService, { strict: false });
  }

  private get evolutionApi(): EvolutionApiClient {
    return this.moduleRef.get(EvolutionApiClient, { strict: false });
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    switch (name) {
      case 'create_whatsapp_instance': {
        assertCanManageWhatsapp(actor);
        const label = need('name');
        if (label.length > 80)
          throw new BadRequestException('name must be 80 characters or fewer');
        const provider = str('provider') || 'evolution';
        if (provider !== 'evolution') {
          throw new BadRequestException(
            'Only WhatsApp Web (QR) numbers can be added with this tool. For WhatsApp Cloud API use connect_meta_cloud_manual or the Meta panel in Settings → WhatsApp.',
          );
        }
        const purpose = str('purpose') || 'full';
        if (purpose !== 'full' && purpose !== 'status_only') {
          throw new BadRequestException(
            "purpose must be 'full' or 'status_only'",
          );
        }
        const row = (await this.whatsapp.createInstance(
          org,
          label,
          'evolution',
          undefined,
          undefined,
          purpose,
        )) as InstanceRow;
        return {
          instance: safeInstance(row),
          next: 'Call get_whatsapp_qr with this instance id and show the QR to the user to scan.',
        };
      }

      case 'get_whatsapp_qr': {
        assertCanManageWhatsapp(actor);
        const id = need('instanceId');
        const number = str('number') || undefined;
        const res = await this.whatsapp.getQrCode(org, id, number);
        const status = res?.status ?? null;
        if (status === 'CONNECTED') {
          return {
            ready: false,
            connected: true,
            status,
            image: null,
            pairingCode: null,
            message: 'This number is already connected. Nothing to scan.',
          };
        }
        if (number) {
          if (res?.pairingCode) {
            return {
              ready: true,
              connected: false,
              status,
              image: null,
              pairingCode: res.pairingCode,
              expiresInSeconds: 60,
              message:
                'On the phone: WhatsApp → Linked devices → Link a device → Link with phone number instead, then type this code.',
            };
          }
          return this.notReady(
            status,
            'The pairing code is not ready yet. Wait a few seconds and call get_whatsapp_qr again.',
          );
        }
        let image = qrDataUrl(res?.qrcode);
        if (!image && res?.qrcode) image = await this.fetchQrImage(org, id);
        if (image) {
          return {
            ready: true,
            connected: false,
            status,
            image,
            pairingCode: null,
            expiresInSeconds: QR_LIFETIME_SECONDS,
            message:
              'Scan on the phone: WhatsApp → Linked devices → Link a device. If it expires, call get_whatsapp_qr again.',
          };
        }
        return this.notReady(
          status,
          'The QR code is not ready yet. Wait a few seconds and call get_whatsapp_qr again. If it stays empty, open Settings → WhatsApp in Leadhood and press Connect on this number.',
        );
      }

      case 'connect_meta_cloud_manual': {
        assertCanManageWhatsapp(actor);
        const wabaId = need('wabaId');
        const phoneNumberId = need('phoneNumberId');
        const accessToken = need('accessToken');
        const label = str('name') || undefined;
        const secrets = [
          accessToken,
          typeof args.accessToken === 'string' ? args.accessToken : '',
        ];
        try {
          const row = (await this.whatsapp.connectMetaCloudManual(org, {
            wabaId,
            phoneNumberId,
            accessToken,
            name: label,
          })) as InstanceRow;
          const out = {
            connected: row?.status === 'CONNECTED',
            instance: safeInstance(row),
          };
          // Belt and braces: the answer is built from safe fields, but never let the token out.
          if (JSON.stringify(out).includes(accessToken)) {
            throw new Error(
              'The connection was saved, but its answer could not be shown',
            );
          }
          return out;
        } catch (error) {
          throw this.withoutSecrets(error, secrets);
        }
      }

      case 'get_setup_checklist': {
        // Same read as GET /onboarding/status (the Setup page), minus the per-user tour state.
        const st = await this.onboarding.getStatus(
          actor.userId,
          org,
          actor.role,
        );
        const { userOnboarding: _u, orgOnboarding: _o, ...rest } = st;
        return rest;
      }

      case 'get_whatsapp_connect_status': {
        const instanceId = str('instanceId');
        const provider = str('provider');
        if (provider && !PROVIDERS.has(provider)) {
          throw new BadRequestException(
            'provider must be evolution, meta_cloud or doubletick',
          );
        }
        const sinceRaw = str('since');
        const since = sinceRaw ? new Date(sinceRaw) : null;
        if (since && Number.isNaN(since.getTime()))
          throw new BadRequestException('since must be an ISO time');

        // Same list the app shows this member (agents: own + allowed numbers).
        const rows = ((await this.whatsapp.getInstances(org, {
          userId: actor.userId,
          role: actor.role,
        })) || []) as InstanceRow[];

        if (instanceId) {
          const row = rows.find((r) => r.id === instanceId);
          if (!row) throw new NotFoundException('WhatsApp number not found');
          const live = await this.whatsapp.getConnectionStatus(org, instanceId);
          const instance = safeInstance({
            ...row,
            status: live?.status ?? row.status,
          });
          return { connected: instance.connected, instance };
        }

        const after = (v: Date | string | null | undefined) => {
          const t = iso(v);
          return !!t && !!since && new Date(t).getTime() > since.getTime();
        };
        const items = rows
          .filter((r) => !provider || r.provider === provider)
          .filter(
            (r) => !since || after(r.createdAt) || after(r.lastConnectedAt),
          )
          .map(safeInstance)
          .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        return {
          items,
          total: items.length,
          connectedCount: items.filter((i) => i.connected).length,
        };
      }

      default:
        return { error: `Unhandled tool: ${name}` };
    }
  }

  private notReady(status: string | null, message: string) {
    return {
      ready: false,
      connected: false,
      status,
      image: null,
      pairingCode: null,
      message,
    };
  }

  /**
   * Evolution's /instance/connect answers with both the raw QR text and a PNG; the service keeps
   * the text. While the number is connecting, asking again returns the same code, so take its PNG.
   */
  private async fetchQrImage(org: string, id: string): Promise<string | null> {
    try {
      const rows = ((await this.whatsapp.getInstances(org)) ||
        []) as InstanceRow[];
      const providerInstanceId = rows.find(
        (r) => r.id === id,
      )?.providerInstanceId;
      if (!providerInstanceId) return null;
      const raw: any = await this.evolutionApi.getQrCode(providerInstanceId);
      const nested =
        raw?.qrcode && typeof raw.qrcode === 'object' ? raw.qrcode : null;
      return (
        qrDataUrl(raw?.base64) ||
        qrDataUrl(nested?.base64) ||
        qrDataUrl(raw?.qrcode)
      );
    } catch (error) {
      this.logger.warn(
        `QR picture for ${id}: ${(error as Error)?.message || error}`,
      );
      return null;
    }
  }

  /** The same error, with the token removed from its message and body. */
  private withoutSecrets(error: unknown, secrets: string[]): unknown {
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const clean =
        typeof body === 'string'
          ? hideSecrets(body, secrets)
          : (JSON.parse(
              hideSecrets(
                JSON.stringify(body),
                secrets.map((s) => JSON.stringify(s).slice(1, -1)),
              ),
            ) as object);
      return new HttpException(clean, error.getStatus());
    }
    const message = hideSecrets(
      String((error as Error)?.message || error),
      secrets,
    );
    return new BadRequestException(
      message || 'Could not connect this WhatsApp number',
    );
  }
}
