import {
  parseRoles,
  planColonyImport,
  unitCode,
} from './colony-import.util.js';

describe('colony import', () => {
  it('normalizes flat codes', () => {
    expect(unitCode('a', '204')).toBe('A-204');
    expect(unitCode('Tower B', '1101')).toBe('B-1101');
    expect(unitCode(null, 'c - 101')).toBe('C-101');
    expect(unitCode('A', 'A-204')).toBe('A-204');
  });

  it('reads roles in English and Hinglish', () => {
    expect(parseRoles('', true).roles).toEqual(['resident_owner']);
    expect(parseRoles('Kirayedar', true).roles).toEqual(['resident_tenant']);
    expect(parseRoles('Owner, Treasurer', true).roles).toEqual([
      'resident_owner',
      'treasurer',
    ]);
    expect(parseRoles('Plumber', false)).toEqual({
      roles: ['vendor'],
      trade: 'plumber',
    });
    expect(parseRoles('Guard', false)).toEqual({
      roles: ['staff'],
      trade: 'guard',
    });
    expect(parseRoles('', false).roles).toEqual([]);
  });

  it('plans units and contacts from a loose sheet', () => {
    const plan = planColonyImport([
      ['Green Park residents list'],
      [
        'Block',
        'Flat No.',
        'Type',
        'Area (sq ft)',
        'Opening Due',
        'Name',
        'Mobile No',
        'Role',
      ],
      [
        'A',
        '204',
        '2BHK',
        '1050',
        '₹3,500',
        'Sharma',
        '+91 98765 43210',
        'Owner',
      ],
      ['A', '204', '', '', '', 'Verma', '9876500000', 'tenant'],
      ['B', '101', '3BHK', '1400', '0', '', '', ''],
      ['', '', '', '', '', 'Ramesh', '09811122233', 'Plumber'],
      ['', '', '', '', '', 'Bad', '123', 'Owner'],
      ['', '', '', '', '', 'Nobody', '9811100000', ''],
    ]);
    expect(plan.units.map((u) => [u.code, u.areaSqft, u.openingDue])).toEqual([
      ['A-204', 1050, 3500],
      ['B-101', 1400, 0],
    ]);
    expect(
      plan.contacts.map((c) => [
        c.name,
        c.phone,
        c.roles.join('+'),
        c.unitCode,
        c.trade,
      ]),
    ).toEqual([
      ['Sharma', '9876543210', 'resident_owner', 'A-204', null],
      ['Verma', '9876500000', 'resident_tenant', 'A-204', null],
      ['Ramesh', '9811122233', 'vendor', null, 'plumber'],
    ]);
    expect(plan.errors.map((e) => e.row)).toEqual([7, 8]);
  });

  it('asks for a header when none is found', () => {
    expect(planColonyImport([['x', 'y']]).errors[0].message).toMatch(/header/);
  });
});
