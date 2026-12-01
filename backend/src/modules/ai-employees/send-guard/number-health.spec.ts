import {
  numberHealth,
  pickNumber,
  type NumberRow,
} from './number-health.service.js';

const row = (over: Partial<NumberRow>): NumberRow => ({
  id: 'wa-1',
  name: 'Sales 1',
  phoneNumber: '+919800000001',
  provider: 'evolution',
  providerInstanceId: 'evo-1',
  status: 'CONNECTED',
  purpose: 'full',
  isDefault: false,
  isDefaultAgentNotifier: false,
  metadata: {},
  ...over,
});

describe('number health', () => {
  it('connected full numbers are healthy', () => {
    expect(numberHealth(row({}))).toEqual({ ok: true });
  });

  it.each([
    [{ purpose: 'status_only' }, 'status_only'],
    [{ metadata: { hidden: true } }, 'hidden'],
    [{ status: 'DISCONNECTED' }, 'disconnected'],
    [{ status: 'QR_REQUIRED' }, 'disconnected'],
    [{ metadata: { aiSendPause: { at: 'x', reason: 'flagged' } } }, 'paused'],
    [{ metadata: { qualityRating: 'RED' } }, 'flagged'],
    [{ metadata: { flagged: true } }, 'flagged'],
    [{ metadata: { qualityRating: 'YELLOW' } }, 'quality_drop'],
  ] as Array<[Partial<NumberRow>, string]>)('%j → %s', (over, reason) => {
    expect(numberHealth(row(over))).toEqual({ ok: false, reason });
  });
});

describe('number choice', () => {
  const statusOnly = row({
    id: 'wa-s',
    providerInstanceId: 'evo-s',
    purpose: 'status_only',
  });
  const chatNumber = row({ id: 'wa-c', providerInstanceId: 'evo-c' });
  const notifier = row({
    id: 'wa-n',
    providerInstanceId: 'evo-n',
    isDefaultAgentNotifier: true,
  });

  it('the chat’s last-used number first', () => {
    expect(
      pickNumber([notifier, chatNumber], { lastUsedProviderId: 'evo-c' })
        .instanceId,
    ).toBe('wa-c');
  });

  it('never a status_only number: falls back to the default notifier', () => {
    const r = pickNumber([statusOnly, notifier], {
      lastUsedProviderId: 'evo-s',
    });
    expect(r.instanceId).toBe('wa-n');
  });

  it('a requested number that is down → another one, marked switched', () => {
    const down = row({
      id: 'wa-d',
      providerInstanceId: 'evo-d',
      status: 'DISCONNECTED',
      name: 'Down',
    });
    const r = pickNumber([down, notifier], { requestedId: 'wa-d' });
    expect(r).toMatchObject({
      instanceId: 'wa-n',
      switched: true,
      rejectedLabel: '+919800000001',
    });
  });

  it('an unknown requested number is refused', () => {
    expect(
      pickNumber([notifier], { requestedId: 'nope' }).instanceId,
    ).toBeNull();
  });

  it('a quality drop pauses the number and is skipped', () => {
    const dropped = row({
      id: 'wa-q',
      providerInstanceId: 'evo-q',
      metadata: { qualityRating: 'YELLOW' },
    });
    const paused: string[] = [];
    const r = pickNumber(
      [dropped, notifier],
      { lastUsedProviderId: 'evo-q' },
      (n, reason) => paused.push(`${n.id}:${reason}`),
    );
    expect(paused).toEqual(['wa-q:quality_drop']);
    expect(r.instanceId).toBe('wa-n');
  });

  it('nothing usable → no number', () => {
    expect(pickNumber([statusOnly], {}).instanceId).toBeNull();
  });
});
