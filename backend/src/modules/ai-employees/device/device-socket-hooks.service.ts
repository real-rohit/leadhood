import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DeviceSocketHooksRegistry,
  type DeviceHelloInput,
  type DeviceHelloResult,
  type DeviceSocketHooks,
} from '../../../infrastructure/realtime/device-socket.hooks.js';
import { DeviceAccessService, versionOk } from './device-access.service.js';
import { helloString, verifySignature } from './device-crypto.util.js';
import { DeviceRegistryService } from './device-registry.service.js';
import { DEVICE_ONLINE_EVENT } from './device.constants.js';

/**
 * Registers the `/device` socket hooks (realtime never imports this module). The hello signature is
 * checked with the device's stored public key; presence lives in Redis `device:on:<id>` (75 s TTL),
 * refreshed by the 20 s panel heartbeat.
 */
@Injectable()
export class DeviceSocketHooksService implements DeviceSocketHooks, OnModuleInit {
  private readonly logger = new Logger(DeviceSocketHooksService.name);

  constructor(
    private readonly registry: DeviceRegistryService,
    private readonly access: DeviceAccessService,
    @Optional() private readonly hooks?: DeviceSocketHooksRegistry,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  onModuleInit() {
    this.hooks?.register(this);
  }

  async verifyHello(input: DeviceHelloInput): Promise<DeviceHelloResult> {
    const device = await this.registry.get(input.deviceId);
    if (!device || device.revokedAt) return { ok: false, reason: 'device_auth' };
    if (!verifySignature(device.publicKey, helloString(device.id, input.nonce), input.sig))
      return { ok: false, reason: 'device_auth' };
    if (!versionOk(input.extVersion ?? device.extVersion)) return { ok: false, reason: 'version_too_old' };
    const state = await this.access.orgState(device.organizationId);
    if (!state.usable) return { ok: false, reason: 'browser_hands_off' };
    const member = await this.access.memberState(device.organizationId, device.userId);
    if (!member.role) {
      await this.registry
        .revoke(device.id, { reason: member.blocked ? 'member_blocked' : 'member_removed' })
        .catch(() => false);
      return { ok: false, reason: 'device_auth' };
    }
    return { ok: true, organizationId: device.organizationId, userId: device.userId };
  }

  async onOnline(input: { deviceId: string; socketId: string; extVersion?: string; panelOpen?: boolean; sessionId?: string | null }) {
    await this.registry.setPresence(input.deviceId, { pid: input.socketId, panel: !!input.panelOpen, sessionId: input.sessionId ?? null });
    await this.registry.touchSeen(input.deviceId, input.extVersion);
    if (input.panelOpen) await this.registry.touchSession(input.deviceId, input.sessionId);
    const device = await this.registry.get(input.deviceId);
    if (device)
      this.events?.emit(DEVICE_ONLINE_EVENT, { organizationId: device.organizationId, userId: device.userId, deviceId: device.id });
  }

  async onOffline(input: { deviceId: string; socketId: string }) {
    await this.registry.clearPresence(input.deviceId, input.socketId);
  }

  async onPanelState(input: { deviceId: string; socketId: string; open: boolean; sessionId?: string | null }) {
    await this.registry.setPresence(input.deviceId, { pid: input.socketId, panel: input.open, sessionId: input.sessionId ?? null });
    if (input.open) await this.registry.touchSession(input.deviceId, input.sessionId);
  }
}
