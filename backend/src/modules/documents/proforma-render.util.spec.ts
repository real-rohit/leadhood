import { presetConfig } from './document-presets.util.js';
import { computePackingTotals, computeProformaTotals } from './proforma-calc.util.js';
import { renderPackingHtml, renderProformaHtml } from './proforma-render.util.js';
import type { ProformaData, ProformaSnapshot } from './document.types.js';

const seller = {
  companyName: 'SHREE RAM STONE AND COMPANY',
  address: 'Kishangarh',
  gstin: '08ADDFS3266J1ZS',
  stateCode: '08',
  identifiers: [{ label: 'PAN', value: 'ABCDE1234F' }, { label: 'IEC', value: '' }],
  bankAccounts: [{ id: 'b1', label: 'Domestic', accountName: 'SRS', bankName: 'PNB', accountNumber: '4511', ifsc: 'PUNB0451100' }],
};

describe('proforma render', () => {
  it('prints seller, custom columns, tax lines, terms and the bank', () => {
    const cfg = presetConfig('domestic_gst');
    cfg.columns = [{ key: 'finish', label: 'Thickness / Finish', type: 'text' }];
    cfg.terms = '1. {{advancePct}}% advance <b>now</b>';
    const data: ProformaData = {
      buyer: { name: 'ELDECO <Infra>', gstin: '06AAGCE7978J1Z0' },
      blocks: { shipTo: { name: 'Site', address: 'Sonipat', priceBasis: 'FOR Site' } },
      placeOfSupplyStateCode: '06',
      items: [{ id: 'a', description: 'Egypt Pyramid', hsn: '68029100', qty: 50000, unit: 'SQFT', rate: 175, extra: { finish: '16–18 mm' } }],
      charges: [],
      terms: { advancePct: 30, tolerancePct: 10, deliveryDays: 15, validityDays: 7 },
    };
    const snapshot: ProformaSnapshot = { seller, template: cfg, templateName: 'Domestic', bank: seller.bankAccounts[0] };
    const html = renderProformaHtml({
      number: 'SRS/PI/26-27/0096',
      status: 'approved',
      issueDate: '2026-10-29',
      validUntil: '2026-11-05',
      data,
      totals: computeProformaTotals(data, cfg, '08'),
      snapshot,
    });
    expect(html).toContain('SRS/PI/26-27/0096');
    expect(html).toContain('ELDECO &lt;Infra&gt;');
    expect(html).toContain('Thickness / Finish');
    expect(html).toContain('16–18 mm');
    expect(html).toContain('IGST @ 18%');
    expect(html).toContain('Rupees One Crore Three Lakh Twenty-Five Thousand Only');
    expect(html).toContain('30% advance &lt;b&gt;now&lt;/b&gt;');
    expect(html).toContain('PUNB0451100');
    expect(html).toContain('PAN: ABCDE1234F');
    expect(html).not.toContain('IEC:');
    expect(html).not.toContain('class="draft"');
    expect(html).toContain('Haryana (06)');
  });

  it('marks drafts and renders a packing list', () => {
    const cfg = presetConfig('packing_list');
    const data: ProformaData = {
      buyer: { name: 'Buyer' },
      blocks: {},
      items: [],
      charges: [],
      terms: { advancePct: 0, tolerancePct: 0, deliveryDays: 0, validityDays: 0 },
      packingRows: [{ id: 'r1', lot: 'LOT-18', length: 120, width: 72, less: [{ length: 12, width: 12 }] }],
    };
    const html = renderPackingHtml({
      number: null,
      status: 'draft',
      issueDate: '2026-10-29',
      validUntil: null,
      data,
      totals: computePackingTotals(data.packingRows!, cfg.packing!),
      snapshot: { seller, template: cfg, templateName: 'Packing', bank: null },
      sourceNumber: 'SRS/PI/26-27/0096',
    });
    expect(html).toContain('LOT-18');
    expect(html).toContain('59.00');
    expect(html).toContain('Against PI');
    expect(html).toContain('DRAFT');
  });
});

describe('renderPackingCsv', () => {
  it('writes header, rows with less cuts and totals, quoting commas', () => {
    const { renderPackingCsv } = require('./proforma-render.util.js');
    const csv: string = renderPackingCsv({
      number: 'PL/26-27/0001',
      issueDate: '2026-10-31',
      data: { buyer: { name: 'Ram, Sons' }, packingHeader: { 'Stone No.': '6/2183' }, packingRows: [{ id: 'a', lot: 'L1', length: 103, width: 60, pieces: 1, less: [{ length: 11, width: 3 }] }] } as any,
      totals: { pieces: 1, gross: 42.92, less: 0.23, net: 42.69, lots: [], rows: [{ id: 'a', gross: 42.92, less: 0.23, net: 42.69 }] },
      packing: { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 2, columns: [] },
    });
    expect(csv.startsWith('\uFEFFPacking list,PL/26-27/0001')).toBe(true);
    expect(csv).toContain('Consignee,"Ram, Sons"');
    expect(csv).toContain('Sl,Lot,Pcs,L (inch),W (inch),Gross SQFT,Less 1 (L x W),Less 2 (L x W),Net SQFT');
    expect(csv).toContain('1,L1,1,103,60,42.92,11 x 3,,42.69');
    expect(csv).toContain('Net SQFT,42.69');
  });
});
