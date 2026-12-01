import { resolveTradingSettings, stepAutonomy, marginPolicyFor } from './trading-settings.util.js';
import { DEFAULT_TRADING_SETTINGS } from './trading.types.js';

describe('trading-settings.util', () => {
  it('fills every default from nothing', () => {
    expect(resolveTradingSettings(undefined)).toEqual(DEFAULT_TRADING_SETTINGS);
    expect(resolveTradingSettings('junk')).toEqual(DEFAULT_TRADING_SETTINGS);
  });

  it('clamps bad numbers and keeps good ones', () => {
    const s = resolveTradingSettings({ rfq: { topN: 99, gapSecondsMin: 60, gapSecondsMax: 10 }, advancePct: 150, approvalValueLimit: '300000' });
    expect(s.rfq.topN).toBe(20);
    expect(s.rfq.gapSecondsMax).toBe(60);
    expect(s.advancePct).toBe(100);
    expect(s.approvalValueLimit).toBe(300000);
  });

  it('per-step autonomy overrides the org level', () => {
    const s = resolveTradingSettings({ autonomy: 'assisted', stepAutonomy: { rfq: 'auto', negotiation: 'nope' } });
    expect(stepAutonomy(s, 'rfq')).toBe('auto');
    expect(stepAutonomy(s, 'negotiation')).toBe('assisted');
  });

  it('margin policy falls back to default and target never below min', () => {
    const s = resolveTradingSettings({ margins: [{ category: 'Italian', minMarginPerUnit: 40, targetMarginPerUnit: 20 }] });
    expect(marginPolicyFor(s, 'italian').targetMarginPerUnit).toBe(40);
    expect(marginPolicyFor(s, 'granite').category).toBe('default');
  });
});
