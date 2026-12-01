import {
  buildLeadProfile,
  canonicalFieldKey,
  displayProfileValue,
  profileAsFacts,
  profileHas,
  profileLeadColumnMappings,
  leadRecordUpdatesFromSavedInfo,
} from './lead-profile.util';
import { checkStageExitCriteria } from '../gates/propose-stage-change.gate';

describe('lead profile (§10ba)', () => {
  it('maps prod aliases to one standard field', () => {
    expect(canonicalFieldKey('customerName')).toBe('name');
    expect(canonicalFieldKey('contact_name')).toBe('name');
    expect(canonicalFieldKey('location')).toBe('city');
    expect(canonicalFieldKey('customerCity')).toBe('city');
    expect(canonicalFieldKey('requiredSqft')).toBe('quantity_sqft');
    expect(canonicalFieldKey('marble_type')).toBe('material');
    expect(canonicalFieldKey('hasLayoutDrawing')).toBe('hasLayoutDrawing');
  });

  it('merges old extracted data, IndiaMART import, facts and the lead record by priority', () => {
    const p = buildLeadProfile({
      record: { name: '+91 98765 43210', email: 'a@b.com' },
      customerData: {
        city: 'Kishangarh',
        state: 'Rajasthan',
        pincode: '305801',
      },
      extractedData: {
        contact_name: 'Rahul',
        location: 'Jaipur',
        requirementSqft: '2000',
        budget_confidence: 0.4,
        last_updated: 'x',
        intent: 'PRICE_ASK',
        unmapped: 'junk',
      },
      facts: {
        customerCity: 'Ajmer',
        hasLayoutDrawing: false,
        colourPreference: '__DECLINED__',
      },
    });
    const v = (k: string) => p.get(k)?.value;
    expect(v('name')).toBe('Rahul'); // phone-number lead name is ignored
    expect(v('email')).toBe('a@b.com');
    expect(v('city')).toBe('Ajmer'); // facts > extracted > import
    expect(p.get('city')?.source).toBe('ai');
    expect(v('state')).toBe('Rajasthan');
    expect(v('quantity_sqft')).toBe('2000');
    expect([...p.keys()]).not.toEqual(
      expect.arrayContaining(['intent', 'unmapped', 'last_updated']),
    );
    expect(displayProfileValue(v('colour'))).toBe(
      'Declined to share',
    );
    expect(displayProfileValue(v('hasLayoutDrawing'))).toBe('No');
  });

  it('a value a person confirmed on the lead page wins over AI facts', () => {
    const p = buildLeadProfile({
      extractedData: {
        location: 'Udaipur',
        human_confirmed_facts: ['location'],
      },
      facts: { customerCity: 'Ajmer' },
    });
    expect(p.get('city')).toMatchObject({ value: 'Udaipur', source: 'human' });
  });

  it('profileHas / gate: any alias counts, declined counts, false does not', () => {
    const p = buildLeadProfile({
      extractedData: { location: 'Jaipur' },
      facts: { photosShared: false, budget: '__DECLINED__' },
    });
    expect(profileHas(p, 'customerCity')).toBe(true);
    expect(profileHas(p, 'budgetRange')).toBe(true);
    expect(profileHas(p, 'photosShared')).toBe(false);
    const gate = checkStageExitCriteria(
      [
        { key: 'customerCity', label: 'City' },
        { key: 'photosShared', label: 'Photos shared' },
      ],
      profileAsFacts(p),
    );
    expect(gate.allowed).toBe(false);
    expect(gate.missingCriteria?.map((c) => c.key)).toEqual(['photosShared']);
  });

  it('lead-column mappings cover every alias of name / phone / email / company', () => {
    const m = profileLeadColumnMappings();
    expect(m.get('customerName')).toBe('name');
    expect(m.get('mobileNumber')).toBe('phone');
    expect(m.get('companyName')).toBe('company');
    expect(m.get('location')).toBeUndefined();
  });
});

describe('leadRecordUpdatesFromSavedInfo (§10ba)', () => {
  it('fills a placeholder name, an empty email and an empty company', () => {
    expect(
      leadRecordUpdatesFromSavedInfo(
        {
          customerName: 'Rahul Sharma',
          email: 'rahul@example.com',
          companyName: 'RS Builders',
        },
        { name: '919876543210', email: null, company: '' },
      ),
    ).toEqual({
      name: 'Rahul Sharma',
      email: 'rahul@example.com',
      company: 'RS Builders',
    });
  });

  it('never overwrites a real name, email or company a person set', () => {
    expect(
      leadRecordUpdatesFromSavedInfo(
        { customerName: 'Rahul', email: 'x@y.com', companyName: 'Other' },
        { name: 'Rakesh Kumar', email: 'rk@firm.com', company: 'RK Marble' },
      ),
    ).toEqual({});
  });

  it('ignores an invalid email and non-mapped keys like city', () => {
    expect(
      leadRecordUpdatesFromSavedInfo(
        { email: 'not-an-email', customerCity: 'Jaipur' },
        {},
      ),
    ).toEqual({});
  });
});
