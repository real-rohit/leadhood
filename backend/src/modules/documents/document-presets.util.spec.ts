import { LEGACY_FIRM_ID, normalizeFirm, readOrgSettings } from './document-presets.util.js';
import { formatDocumentNumber } from './proforma-calc.util.js';

describe('seller firms', () => {
  it('reads an old single-seller row as one firm that keeps the old id', () => {
    const org = readOrgSettings({ companyName: 'SHREE RAM STONE', address: 'Kishangarh', identifiers: [], bankAccounts: [] });
    expect(org.defaultFirmId).toBe(LEGACY_FIRM_ID);
    expect(org.firms).toHaveLength(1);
    expect(org.firms[0]).toMatchObject({ id: LEGACY_FIRM_ID, companyName: 'SHREE RAM STONE' });
  });

  it('reads a firms list and fixes a missing default', () => {
    const org = readOrgSettings({
      firms: [
        { id: 'a', companyName: 'A', address: 'x', identifiers: [], bankAccounts: [] },
        { id: 'b', companyName: 'B', address: 'y', identifiers: [], bankAccounts: [] },
      ],
      defaultFirmId: 'gone',
    });
    expect(org.defaultFirmId).toBe('a');
    expect(readOrgSettings(null)).toEqual({ firms: [], defaultFirmId: null });
  });

  it('keeps a firm id and cleans its short code', () => {
    const f = normalizeFirm({ companyName: 'Stone Expert', code: 'se 1!', gstin: '27aapfu0939f1zv' }, undefined);
    expect(f.id).toBeTruthy();
    expect(f.code).toBe('SE1');
    expect(f.gstin).toBe('27AAPFU0939F1ZV');
    expect(f.stateCode).toBe('27');
    const again = normalizeFirm({ address: 'Jaipur' }, f);
    expect(again).toMatchObject({ id: f.id, code: 'SE1', companyName: 'Stone Expert', address: 'Jaipur' });
  });

  it('prints the firm code in the PI number', () => {
    expect(formatDocumentNumber('{FIRM}/PI/{FY}/{SEQ:4}', 7, new Date('2026-10-29T00:00:00Z'), 'SE')).toBe('SE/PI/26-27/0007');
  });
});
