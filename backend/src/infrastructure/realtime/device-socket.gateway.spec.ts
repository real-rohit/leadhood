import { DeviceSocketGateway } from './device-socket.gateway.js';
import {
  DEVICE_HELLO_TIMEOUT_MS,
  DEVICE_NUDGE_CHANNEL,
  DeviceSocketHooksRegistry,
  deviceSocketRoom,
  type DeviceSocketHooks,
} from './device-socket.hooks.js';
import {
  DEVICE_NUDGE_CHANNEL as DEVICE_SIDE_CHANNEL,
  HELLO_TIMEOUT_MS,
  deviceRoom,
} from '../../modules/ai-employees/device/device.constants.js';

const DEVICE_ID = '44444444-4444-4444-4444-444444444444';

function fakeSocket(deviceId: string | null = DEVICE_ID) {
  const emitted: Array<[string, unknown]> = [];
  const socket = {
    id: 'sock-1',
    handshake: { auth: deviceId ? { deviceId } : {} },
    data: undefined as unknown as Record<string, unknown>,
    emit: jest.fn((e: string, d: unknown) => emitted.push([e, d])),
    join: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn(),
  };
  return { socket, emitted };
}

function gatewayWith(hooks: Partial<DeviceSocketHooks> | null) {
  const registry = new DeviceSocketHooksRegistry();
  if (hooks)
    registry.register({
      verifyHello: jest.fn().mockResolvedValue({ ok: true, organizationId: 'o1', userId: 'u1' }),
      onOnline: jest.fn().mockResolvedValue(undefined),
      onOffline: jest.fn().mockResolvedValue(undefined),
      onPanelState: jest.fn().mockResolvedValue(undefined),
      ...hooks,
    } as DeviceSocketHooks);
  const gw = new DeviceSocketGateway(registry);
  const middleware: Array<(s: unknown, next: (e?: Error) => void) => void> = [];
  const roomEmits: Array<[string, string, unknown]> = [];
  gw.server = {
    use: (fn: (s: unknown, next: (e?: Error) => void) => void) => middleware.push(fn),
    to: (room: string) => ({ emit: (e: string, d: unknown) => roomEmits.push([room, e, d]) }),
  } as never;
  gw.afterInit(gw.server);
  return { gw, registry, middleware, roomEmits };
}

const handshake = (mw: Array<(s: unknown, next: (e?: Error) => void) => void>, socket: unknown) =>
  new Promise<Error | undefined>((resolve) => mw[0](socket, (e) => resolve(e)));

describe('DeviceSocketGateway', () => {
  afterEach(() => jest.useRealTimers());

  it('the realtime copies of the channel, room and timeout match the device module', () => {
    expect(DEVICE_NUDGE_CHANNEL).toBe(DEVICE_SIDE_CHANNEL);
    expect(deviceSocketRoom(DEVICE_ID)).toBe(deviceRoom(DEVICE_ID));
    expect(DEVICE_HELLO_TIMEOUT_MS).toBe(HELLO_TIMEOUT_MS);
  });

  it('the handshake needs auth.deviceId (a uuid) only', async () => {
    const { middleware } = gatewayWith({});
    expect(await handshake(middleware, fakeSocket(null).socket)).toBeInstanceOf(Error);
    expect(await handshake(middleware, fakeSocket('not-a-uuid').socket)).toBeInstanceOf(Error);
    expect(await handshake(middleware, fakeSocket().socket)).toBeUndefined();
  });

  it('challenge → hello with a good signature joins the room and calls onOnline', async () => {
    const onOnline = jest.fn().mockResolvedValue(undefined);
    const verifyHello = jest.fn().mockResolvedValue({ ok: true, organizationId: 'o1', userId: 'u1' });
    const { gw, middleware } = gatewayWith({ onOnline, verifyHello });
    const { socket, emitted } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    const [event, payload] = emitted[0] as [string, { nonce: string }];
    expect(event).toBe('challenge');
    expect(payload.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await gw.hello(socket as never, { sig: 'good', extVersion: '1.8.0', panelOpen: true, sessionId: 's1' });
    expect(verifyHello).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE_ID, nonce: payload.nonce, sig: 'good' }));
    expect(socket.join).toHaveBeenCalledWith(`device_${DEVICE_ID}`);
    expect(emitted.some(([e]) => e === 'ready')).toBe(true);
    expect(onOnline).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE_ID, socketId: 'sock-1', panelOpen: true, sessionId: 's1' }));
    // One answer per challenge: a second hello does nothing.
    await gw.hello(socket as never, { sig: 'good' });
    expect(verifyHello).toHaveBeenCalledTimes(1);
    await gw.handleDisconnect(socket as never);
  });

  it('browser hands off / old version: device_off with the reason, not device_auth', async () => {
    const { gw, middleware } = gatewayWith({ verifyHello: jest.fn().mockResolvedValue({ ok: false, reason: 'browser_hands_off' }) });
    const { socket } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    await gw.hello(socket as never, { sig: 'good' });
    expect(socket.emit).toHaveBeenCalledWith('device_off', { reason: 'browser_hands_off' });
    expect(socket.emit).not.toHaveBeenCalledWith('device_auth', expect.anything());
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    await gw.handleDisconnect(socket as never);
  });

  it('a bad signature disconnects', async () => {
    const { gw, middleware } = gatewayWith({ verifyHello: jest.fn().mockResolvedValue({ ok: false, reason: 'device_auth' }) });
    const { socket } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    await gw.hello(socket as never, { sig: 'bad' });
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
    await gw.handleDisconnect(socket as never);
  });

  it('no hello within 10 s disconnects', async () => {
    jest.useFakeTimers();
    const { gw, middleware } = gatewayWith({});
    const { socket } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    jest.advanceTimersByTime(DEVICE_HELLO_TIMEOUT_MS + 1);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('without registered hooks every hello is refused', async () => {
    const { gw, middleware } = gatewayWith(null);
    const { socket } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    await gw.hello(socket as never, { sig: 'x' });
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    await gw.handleDisconnect(socket as never);
  });

  it('panel heartbeats reach onPanelState only after hello; disconnect calls onOffline', async () => {
    const onPanelState = jest.fn().mockResolvedValue(undefined);
    const onOffline = jest.fn().mockResolvedValue(undefined);
    const { gw, middleware } = gatewayWith({ onPanelState, onOffline });
    const { socket } = fakeSocket();
    await handshake(middleware, socket);
    gw.handleConnection(socket as never);
    await gw.panel(socket as never, { open: true, sessionId: 's1' });
    expect(onPanelState).not.toHaveBeenCalled();
    await gw.hello(socket as never, { sig: 'good' });
    await gw.panel(socket as never, { open: true, sessionId: 's1' });
    expect(onPanelState).toHaveBeenCalledWith({ deviceId: DEVICE_ID, socketId: 'sock-1', open: true, sessionId: 's1' });
    await gw.handleDisconnect(socket as never);
    expect(onOffline).toHaveBeenCalledWith({ deviceId: DEVICE_ID, socketId: 'sock-1' });
  });

  it('a Redis nudge goes to the device room; junk is ignored', () => {
    const { gw, roomEmits } = gatewayWith({});
    gw.deliver(JSON.stringify({ deviceId: DEVICE_ID, event: 'cmd', data: { n: 1 } }));
    gw.deliver('not json');
    gw.deliver(JSON.stringify({ event: 'cmd' }));
    expect(roomEmits).toEqual([[`device_${DEVICE_ID}`, 'cmd', { n: 1 }]]);
  });
});
