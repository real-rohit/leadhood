import { Injectable } from '@nestjs/common';

/**
 * The `/device` socket (WS8 browser hands) only nudges; everything it learns goes through these
 * hooks. The device module (modules/ai-employees/device) registers them on init, so realtime never
 * imports ai-employees (no Nest import cycle; boot-test rule).
 *
 * The strings below must stay equal to modules/ai-employees/device/device.constants.ts
 * (device-socket.gateway.spec.ts checks it).
 */
export const DEVICE_SOCKET_NAMESPACE = '/device';
export const DEVICE_NUDGE_CHANNEL = 'device:nudge';
export const deviceSocketRoom = (deviceId: string) => `device_${deviceId}`;
export const DEVICE_HELLO_TIMEOUT_MS = 10_000;

export interface DeviceHelloInput {
  deviceId: string;
  /** The nonce the server sent in `challenge`. */
  nonce: string;
  /** base64url ECDSA over `device-hello\n<deviceId>\n<nonce>`. */
  sig: string;
  extVersion?: string;
  panelOpen?: boolean;
  sessionId?: string | null;
}

export type DeviceHelloResult =
  | { ok: true; organizationId: string; userId: string }
  | { ok: false; reason: string };

export interface DeviceSocketHooks {
  verifyHello(input: DeviceHelloInput): Promise<DeviceHelloResult>;
  onOnline(input: {
    deviceId: string;
    socketId: string;
    extVersion?: string;
    panelOpen?: boolean;
    sessionId?: string | null;
  }): Promise<void>;
  onOffline(input: { deviceId: string; socketId: string }): Promise<void>;
  /** The panel heartbeat (every 20 s): {open, sessionId}. */
  onPanelState(input: {
    deviceId: string;
    socketId: string;
    open: boolean;
    sessionId?: string | null;
  }): Promise<void>;
}

/** A nudge published on DEVICE_NUDGE_CHANNEL by any process. */
export interface DeviceNudgeMessage {
  deviceId: string;
  event: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class DeviceSocketHooksRegistry {
  private hooks: DeviceSocketHooks | null = null;

  register(hooks: DeviceSocketHooks): void {
    this.hooks = hooks;
  }

  get(): DeviceSocketHooks | null {
    return this.hooks;
  }
}
