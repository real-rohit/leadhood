import {
  META_DM_BLOCKED_AUTOMATED,
  META_DM_BLOCKED_EXPIRED,
  metaDmTagFields,
  metaDmWindow,
} from './meta-dm-window.util.js';

const now = new Date('2026-11-11T12:00:00Z');
const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000);

describe('metaDmWindow', () => {
  it('lets anyone reply inside 24 hours', () => {
    expect(metaDmWindow({ lastInboundAt: ago(2), isHuman: false, now })).toEqual({ mode: 'standard' });
    expect(metaDmWindow({ lastInboundAt: ago(23.9), isHuman: true, now })).toEqual({ mode: 'standard' });
  });

  it('uses the Human Agent tag for a person between 24 hours and 7 days', () => {
    expect(metaDmWindow({ lastInboundAt: ago(25), isHuman: true, now })).toEqual({ mode: 'human_agent' });
    expect(metaDmWindow({ lastInboundAt: ago(24 * 7 - 1), isHuman: true, now })).toEqual({ mode: 'human_agent' });
  });

  it('blocks the AI and automatic messages after 24 hours', () => {
    expect(metaDmWindow({ lastInboundAt: ago(25), isHuman: false, now })).toEqual({
      mode: 'blocked',
      reason: META_DM_BLOCKED_AUTOMATED,
    });
  });

  it('blocks everyone after 7 days', () => {
    for (const isHuman of [true, false]) {
      expect(metaDmWindow({ lastInboundAt: ago(24 * 7 + 1), isHuman, now })).toEqual({
        mode: 'blocked',
        reason: META_DM_BLOCKED_EXPIRED,
      });
    }
  });

  it('does not guess when the last customer message is unknown', () => {
    expect(metaDmWindow({ lastInboundAt: null, isHuman: false, now })).toEqual({ mode: 'standard' });
  });

  it('builds the tag fields only for the Human Agent window', () => {
    expect(metaDmTagFields(true)).toEqual({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' });
    expect(metaDmTagFields(false)).toEqual({});
    expect(metaDmTagFields(undefined)).toEqual({});
  });
});
