import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import type Redis from 'ioredis';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  DEVICE_HELLO_TIMEOUT_MS,
  DEVICE_NUDGE_CHANNEL,
  DEVICE_SOCKET_NAMESPACE,
  DeviceSocketHooksRegistry,
  deviceSocketRoom,
  type DeviceNudgeMessage,
} from './device-socket.hooks.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeviceSocketData {
  deviceId: string;
  nonce: string;
  verified: boolean;
  helloTimer?: ReturnType<typeof setTimeout>;
}

type DeviceSocket = Socket & { data: DeviceSocketData };

/**
 * `/device` namespace for the Capture extension's browser bridge (WS8 plan §2 W2). Nudges only:
 * commands are pulled and results posted over signed HTTP. The bearer token is never sent here.
 *
 * 1. The handshake carries `auth.deviceId` only.
 * 2. On connect the server emits `challenge {nonce}`; the client answers `hello {sig, extVersion,
 *    panelOpen, sessionId}` with `sig` over `device-hello\n<deviceId>\n<nonce>`.
 * 3. No valid answer within 10 s → disconnect. Success → room `device_<deviceId>`, `ready {}`.
 * 4. Nudges from any process arrive on Redis `device:nudge` and go to the local room.
 */
@WebSocketGateway({ namespace: DEVICE_SOCKET_NAMESPACE, cors: { origin: '*' } })
export class DeviceSocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DeviceSocketGateway.name);
  private sub: Redis | null = null;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly hooks: DeviceSocketHooksRegistry,
    @Optional() private readonly redis?: RedisService,
  ) {}

  afterInit(server: Server) {
    server.use((socket, next) => {
      const id = (socket.handshake.auth as Record<string, unknown> | undefined)?.deviceId;
      if (typeof id !== 'string' || !UUID.test(id)) return next(new Error('device_auth'));
      (socket as DeviceSocket).data = { deviceId: id.toLowerCase(), nonce: '', verified: false };
      next();
    });
  }

  async onModuleInit() {
    if (!this.redis || process.env.NODE_ENV === 'test') return;
    try {
      this.sub = this.redis.getClient().duplicate();
      this.sub.on('message', (channel: string, raw: string) => {
        if (channel === DEVICE_NUDGE_CHANNEL) this.deliver(raw);
      });
      await this.sub.subscribe(DEVICE_NUDGE_CHANNEL);
    } catch (err) {
      this.logger.warn(`device nudge subscribe failed: ${String(err)}`);
    }
  }

  async onModuleDestroy() {
    await this.sub?.quit().catch(() => undefined);
    this.sub = null;
  }

  /** A nudge from Redis → the device's room in this process (no-op when it is not connected here). */
  deliver(raw: string): void {
    let msg: DeviceNudgeMessage;
    try {
      msg = JSON.parse(raw) as DeviceNudgeMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg.deviceId !== 'string' || typeof msg.event !== 'string') return;
    this.server?.to(deviceSocketRoom(msg.deviceId)).emit(msg.event, msg.data ?? {});
  }

  handleConnection(client: Socket) {
    const socket = client as DeviceSocket;
    if (!socket.data?.deviceId) {
      socket.disconnect(true);
      return;
    }
    socket.data.nonce = randomBytes(32).toString('base64url');
    socket.data.helloTimer = setTimeout(() => {
      if (!socket.data.verified) socket.disconnect(true);
    }, DEVICE_HELLO_TIMEOUT_MS);
    socket.emit('challenge', { nonce: socket.data.nonce });
  }

  async handleDisconnect(client: Socket) {
    const socket = client as DeviceSocket;
    if (socket.data?.helloTimer) clearTimeout(socket.data.helloTimer);
    if (!socket.data?.verified) return;
    await this.hooks
      .get()
      ?.onOffline({ deviceId: socket.data.deviceId, socketId: socket.id })
      .catch((err) => this.logger.warn(`device offline hook failed: ${String(err)}`));
  }

  @SubscribeMessage('hello')
  async hello(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { sig?: string; extVersion?: string; panelOpen?: boolean; sessionId?: string | null },
  ) {
    const socket = client as DeviceSocket;
    const hooks = this.hooks.get();
    if (!hooks || !socket.data?.nonce || socket.data.verified) {
      if (!socket.data?.verified) socket.disconnect(true);
      return;
    }
    const nonce = socket.data.nonce;
    // One answer per challenge.
    socket.data.nonce = '';
    const result = await hooks
      .verifyHello({
        deviceId: socket.data.deviceId,
        nonce,
        sig: String(body?.sig ?? ''),
        extVersion: typeof body?.extVersion === 'string' ? body.extVersion.slice(0, 20) : undefined,
        panelOpen: body?.panelOpen === true,
        sessionId: typeof body?.sessionId === 'string' ? body.sessionId : null,
      })
      .catch(() => ({ ok: false as const, reason: 'error' }));
    if (!result.ok) {
      // Only a bad key / signature is device_auth ("Reconnect this browser"). Browser hands off or
      // an old extension is not a key problem: device_off {reason}, and the extension waits.
      if (result.reason === 'device_auth' || result.reason === 'error') socket.emit('device_auth', { error: 'device_auth' });
      else socket.emit('device_off', { reason: String(result.reason || 'off').slice(0, 40) });
      socket.disconnect(true);
      return;
    }
    socket.data.verified = true;
    if (socket.data.helloTimer) clearTimeout(socket.data.helloTimer);
    await socket.join(deviceSocketRoom(socket.data.deviceId));
    socket.emit('ready', {});
    await hooks
      .onOnline({
        deviceId: socket.data.deviceId,
        socketId: socket.id,
        extVersion: typeof body?.extVersion === 'string' ? body.extVersion.slice(0, 20) : undefined,
        panelOpen: body?.panelOpen === true,
        sessionId: typeof body?.sessionId === 'string' ? body.sessionId : null,
      })
      .catch((err) => this.logger.warn(`device online hook failed: ${String(err)}`));
  }

  @SubscribeMessage('panel')
  async panel(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { open?: boolean; sessionId?: string | null },
  ) {
    const socket = client as DeviceSocket;
    if (!socket.data?.verified) return;
    await this.hooks
      .get()
      ?.onPanelState({
        deviceId: socket.data.deviceId,
        socketId: socket.id,
        open: body?.open === true,
        sessionId: typeof body?.sessionId === 'string' ? body.sessionId : null,
      })
      .catch((err) => this.logger.warn(`device panel hook failed: ${String(err)}`));
  }
}
