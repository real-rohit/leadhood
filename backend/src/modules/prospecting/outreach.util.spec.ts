import { cleanOpener, linkedinNotes, openerPrompt, openersById } from './outreach.util.js';

describe('opening lines (R4)', () => {
  it('keeps one plain line: no greeting, links or merge braces, at most 300 characters', () => {
    expect(cleanOpener('Hello Anita,  your plant\nin Pune is growing fast.')).toBe('Your plant in Pune is growing fast.');
    expect(cleanOpener('Read https://x.com about it')).toBe('');
    expect(cleanOpener('Hi {{first_name}} there')).toBe('');
    expect(cleanOpener('Too short.')).toBe('');
    const long = cleanOpener(`${'Your plant runs three shifts. '.repeat(15)}`);
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith('.')).toBe(true);
  });

  it('takes only the ids asked, once', () => {
    const m = openersById({ openers: [{ id: 'a', opener: 'Your Pune plant opened a second line.' }, { id: 'a', opener: 'x' }, { id: 'z', opener: 'Other company line here.' }] }, ['a', 'b']);
    expect([...m]).toEqual([['a', 'Your Pune plant opened a second line.']]);
    expect(openersById(null, ['a']).size).toBe(0);
  });

  it('gives the AI the seller, the facts found and the contacts', () => {
    const p = openerPrompt(
      { name: 'AquaPure', description: 'Water filters', goal: 'Sell filters to Indian pharma plants' },
      { name: 'Acme Pharma', industry: 'Pharmaceuticals', city: 'Pune', country: 'India', fitReason: 'New plant', evidence: [{ title: 'Acme opens plant', url: 'https://n.example' }] },
      [{ id: '1', name: 'Purchase team', title: null, team: true }, { id: '2', name: 'Ravi', title: 'Plant Head', team: false }],
    );
    expect(p).toContain('Company: Acme Pharma, Pharmaceuticals, Pune, India');
    expect(p).toContain('- Page: Acme opens plant');
    expect(p).toContain('- id 1: the purchase team (a shared address)');
    expect(p).toContain('- id 2: Ravi, Plant Head');
  });

  it('writes LinkedIn queue notes with why they fit and the line', () => {
    expect(linkedinNotes({ companyDomain: 'acme.in', opener: 'Your plant grew.' }, 'New plant')).toBe('Website: acme.in\nWhy them: New plant\nOpening line: Your plant grew.');
    expect(linkedinNotes({ companyDomain: null, opener: null }, null)).toBeUndefined();
  });
});
