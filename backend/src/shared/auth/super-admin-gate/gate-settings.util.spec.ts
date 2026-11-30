import {
  DEFAULT_GATE_SETTINGS,
  clampSessionMinutes,
  hashOtp,
  hashPin,
  lockMinutes,
  methodNeedsOtp,
  methodNeedsPin,
  normalizePhone,
  parseGateSettings,
  pinProblem,
  shouldAuditRequest,
  verifyPin,
} from './gate-settings.util.js';

describe('Super Admin gate rules', () => {
  it('defaults: on, PIN, owner/admin, 30 minutes, Leadhood org, no PIN yet', () => {
    const s = parseGateSettings(null);
    expect(s).toEqual(DEFAULT_GATE_SETTINGS);
    expect(s.method).toBe('pin');
    expect(s.roles).toEqual(['owner', 'admin']);
    expect(s.sessionMinutes).toBe(30);
    expect(s.organizationId).toBeNull();
    expect(s.pinHash).toBeNull();
  });

  it('drops unknown methods and roles, keeps the session length in 5–240', () => {
    const s = parseGateSettings({ method: 'magic', roles: ['agent', 'owner'], sessionMinutes: 9999 });
    expect(s.method).toBe('pin');
    expect(s.roles).toEqual(['owner']);
    expect(s.sessionMinutes).toBe(240);
    expect(clampSessionMinutes(1)).toBe(5);
    expect(clampSessionMinutes('abc')).toBe(30);
  });

  it('knows what each method needs', () => {
    expect([methodNeedsPin('pin'), methodNeedsOtp('pin')]).toEqual([true, false]);
    expect([methodNeedsPin('otp'), methodNeedsOtp('otp')]).toEqual([false, true]);
    expect([methodNeedsPin('pin_otp'), methodNeedsOtp('pin_otp')]).toEqual([true, true]);
  });

  it('accepts only real 4-digit PINs that are not trivial', () => {
    expect(pinProblem('4827')).toBeNull();
    expect(pinProblem('123')).toMatch(/4 digits/);
    expect(pinProblem('12a4')).toMatch(/4 digits/);
    expect(pinProblem('7777')).toMatch(/repeated/);
    expect(pinProblem('1234')).toMatch(/sequence/);
    expect(pinProblem('9876')).toMatch(/sequence/);
  });

  it('stores the PIN hashed (salted) and checks it', () => {
    const a = hashPin('4827');
    const b = hashPin('4827');
    expect(a).not.toContain('4827');
    expect(a).not.toBe(b);
    expect(verifyPin('4827', a)).toBe(true);
    expect(verifyPin('4828', a)).toBe(false);
    expect(verifyPin('4827', null)).toBe(false);
    expect(verifyPin('4827', 'garbage')).toBe(false);
  });

  it('binds an OTP hash to the user', () => {
    expect(hashOtp('u1', '123456')).not.toBe(hashOtp('u2', '123456'));
    expect(hashOtp('u1', '123456')).toBe(hashOtp('u1', '123456'));
  });

  it('makes every lockout longer: 5, 10, 20 … minutes, at most a day', () => {
    expect([1, 2, 3, 4].map(lockMinutes)).toEqual([5, 10, 20, 40]);
    expect(lockMinutes(20)).toBe(24 * 60);
  });

  it('normalizes phone numbers to digits with the country code', () => {
    expect(normalizePhone('98290 12345')).toBe('919829012345');
    expect(normalizePhone('+91 98290-12345')).toBe('919829012345');
    expect(normalizePhone('12')).toBeNull();
  });

  it('audits every change and every console read while unlocked, not the status poll', () => {
    expect(shouldAuditRequest('POST', '/api/leads')).toBe(true);
    expect(shouldAuditRequest('DELETE', '/api/admin/organizations/x/members/y')).toBe(true);
    expect(shouldAuditRequest('GET', '/api/admin/organizations')).toBe(true);
    expect(shouldAuditRequest('GET', '/api/leads')).toBe(false);
    expect(shouldAuditRequest('GET', '/api/admin/escalations')).toBe(false);
    expect(shouldAuditRequest('GET', '/api/super-admin-gate/status')).toBe(false);
  });
});
