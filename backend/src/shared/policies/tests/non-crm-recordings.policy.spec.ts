import { canReviewNonCrmRecordings } from '../non-crm-recordings.policy.js';
import { callSyncEnabled, canToggleCallSync } from '../call-sync.policy.js';

describe('non-CRM recordings policy', () => {
  it('only owner and admin review stored recordings', () => {
    expect(canReviewNonCrmRecordings('owner')).toBe(true);
    expect(canReviewNonCrmRecordings('admin')).toBe(true);
    expect(canReviewNonCrmRecordings('manager')).toBe(false);
    expect(canReviewNonCrmRecordings('agent')).toBe(false);
    expect(canReviewNonCrmRecordings(undefined)).toBe(false);
  });
});

describe('call sync policy', () => {
  it('agents always sync and cannot switch it off', () => {
    expect(canToggleCallSync({ role: 'agent' })).toBe(false);
    expect(callSyncEnabled({ role: 'agent', storedCallSync: false })).toBe(true);
    expect(callSyncEnabled({ role: 'agent' })).toBe(true);
  });

  it('off by default for the owner, on for others, and the saved choice wins', () => {
    expect(callSyncEnabled({ role: 'owner' })).toBe(false);
    expect(callSyncEnabled({ role: 'admin' })).toBe(true);
    expect(callSyncEnabled({ role: 'manager' })).toBe(true);
    expect(callSyncEnabled({ role: 'owner', storedCallSync: true })).toBe(true);
    expect(callSyncEnabled({ role: 'manager', storedCallSync: false })).toBe(false);
    expect(
      callSyncEnabled({ role: 'manager', settings: { callSyncEnabled: true }, storedCallSync: false }),
    ).toBe(true);
  });
});
