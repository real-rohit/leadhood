import { HUMAN_CONFIRMED_FACTS_KEY } from './human-confirmed-facts.util.js';
import {
  buildImportExtractedData,
  cleanImportText,
  mapLeadTypeToCustomerSegment,
  mergeUnmappedImportFields,
} from './import-extracted-facts.util.js';

describe('import-extracted-facts.util', () => {
  it('strips NA / Pata Nhi placeholders', () => {
    expect(cleanImportText('NA')).toBeNull();
    expect(cleanImportText('Pata Nhi')).toBeNull();
    expect(cleanImportText('  Kishangarh  ')).toBe('Kishangarh');
  });

  it('maps lead types onto the customer_segment enum', () => {
    expect(mapLeadTypeToCustomerSegment('Personal Use')).toBe('Home buyer');
    expect(mapLeadTypeToCustomerSegment('Builder')).toBe(
      'Builder / Project client',
    );
    expect(mapLeadTypeToCustomerSegment('Dukandar')).toBe(
      'Marble Dealer / Reseller',
    );
    expect(mapLeadTypeToCustomerSegment('Italian Marble Dukandar')).toBe(
      'Marble Dealer / Reseller',
    );
    expect(mapLeadTypeToCustomerSegment('Exporter')).toBe('Export (Indian)');
    expect(mapLeadTypeToCustomerSegment('Importer')).toBe('Export (Indian)');
    expect(mapLeadTypeToCustomerSegment('kishangarh(suppliers)')).toBe(
      'unclassified',
    );
    expect(mapLeadTypeToCustomerSegment('Factory owner')).toBe('unclassified');
  });

  it('builds canonical extractedData and locks facts', () => {
    const extracted = buildImportExtractedData({
      name: 'Kamal ji',
      city: 'Kishangarh',
      state: 'Rajasthan (RJ)',
      product: 'Alaska Pink',
      leadType: 'Dukandar',
      businessType: 'Alaska Granite',
    });

    expect(extracted).toMatchObject({
      contact_name: 'Kamal ji',
      city: 'Kishangarh',
      state: 'Rajasthan (RJ)',
      location: 'Kishangarh, Rajasthan (RJ)',
      productTypeInterest: 'Alaska Pink',
      business_type: 'Alaska Granite',
      customerSegment: 'Marble Dealer / Reseller',
    });
    expect(extracted).not.toHaveProperty('lead_type');

    const confirmed = extracted![HUMAN_CONFIRMED_FACTS_KEY] as string[];
    expect(confirmed).toEqual(
      expect.arrayContaining([
        'contact_name',
        'location',
        'city',
        'state',
        'productTypeInterest',
        'business_type',
        'customerSegment',
      ]),
    );
    expect(confirmed).not.toContain('lead_type');
  });

  it('returns null when every extra field is empty/NA', () => {
    expect(
      buildImportExtractedData({
        name: 'NA',
        city: 'NA',
        state: '-',
        product: 'Pata Nhi',
        leadType: 'Default',
        businessType: 'NA',
      }),
    ).toBeNull();
  });

  it('does not persist lead_type JSON; maps onto customerSegment only', () => {
    const extracted = buildImportExtractedData({
      leadType: 'kishangarh(suppliers)',
    });
    expect(extracted?.lead_type).toBeUndefined();
    expect(extracted?.customerSegment).toBe('unclassified');
  });

  it('stores leftover CSV columns under unmapped without clobbering facts', () => {
    const extracted = buildImportExtractedData({
      city: 'Jaipur',
      leadType: 'Dukandar',
    });
    const merged = mergeUnmappedImportFields(extracted, {
      GSTIN: '08ABCDE1234F1Z5',
      Source: 'IndiaMart',
      city: 'should-not-overwrite-canonical',
    });
    expect(merged?.city).toBe('Jaipur');
    expect(merged?.unmapped).toEqual({
      GSTIN: '08ABCDE1234F1Z5',
      Source: 'IndiaMart',
      city: 'should-not-overwrite-canonical',
    });
    expect(merged?.[HUMAN_CONFIRMED_FACTS_KEY]).toEqual(
      expect.arrayContaining(['unmapped', 'city', 'customerSegment']),
    );
  });

  it('returns extras-only extracted data when no canonical facts exist', () => {
    expect(
      mergeUnmappedImportFields(null, { Notes: 'Call after 5pm' }),
    ).toMatchObject({
      unmapped: { Notes: 'Call after 5pm' },
    });
  });
});
