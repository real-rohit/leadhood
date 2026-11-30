import {
  isCustomerOptOutMessage,
  isOptOutOnlyLine,
  isOptOutPause,
} from './customer-opt-out.util.js';

describe('isOptOutOnlyLine', () => {
  it('matches stop / unsubscribe / opt-out variants', () => {
    expect(isOptOutOnlyLine('STOP')).toBe(true);
    expect(isOptOutOnlyLine('unsubscribe')).toBe(true);
    expect(isOptOutOnlyLine('opt out')).toBe(true);
    expect(isOptOutOnlyLine('opt-out')).toBe(true);
    expect(isOptOutOnlyLine('stop stop')).toBe(true);
  });

  it('rejects mixed sentences', () => {
    expect(isOptOutOnlyLine('please stop messaging')).toBe(false);
    expect(isOptOutOnlyLine('stop sending prices')).toBe(false);
  });
});

describe('isOptOutPause', () => {
  it('matches opted-out / CANCEL_REQUEST pause reasons', () => {
    expect(isOptOutPause('Customer opted out.')).toBe(true);
    expect(
      isOptOutPause('Customer requested cancellation / opted out (CANCEL_REQUEST).'),
    ).toBe(true);
    expect(isOptOutPause('lead_closed_lost')).toBe(false);
  });
});

describe('isCustomerOptOutMessage', () => {
  it('matches exact and aggregated STOP bursts', () => {
    expect(isCustomerOptOutMessage('STOP')).toBe(true);
    expect(isCustomerOptOutMessage('STOP\nSTOP\nSTOP')).toBe(true);
    expect(isCustomerOptOutMessage('stop\n\nunsubscribe')).toBe(true);
    expect(isCustomerOptOutMessage('STOP STOP')).toBe(true);
  });

  it('rejects empty or mixed aggregated content', () => {
    expect(isCustomerOptOutMessage('')).toBe(false);
    expect(isCustomerOptOutMessage('STOP\nwhat is the price')).toBe(false);
    expect(isCustomerOptOutMessage('I am angry')).toBe(false);
  });
});
