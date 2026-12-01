import {
  buyerSearchPrompt,
  cleanPeople,
  cleanPhone,
  isTeamRef,
  parseJsonArray,
  peopleLinks,
  peoplePrompt,
  personRef,
  roleMatch,
  teamRef,
  telLinks,
} from './people.util.js';

describe('decision maker rules', () => {
  it('reads leadership and buying pages first, same site only, at most 4', () => {
    const html = `<a href="/about-us">About</a><a href="/contact">Contact us</a><a href="/vendor-registration">Vendor registration</a>
      <a href="https://other.com/team">Team</a><a href="/leadership#top">Our Leadership</a><a href="/blog">Blog</a>
      <a href="/board-of-directors">Board</a><a href="/careers">Careers</a>`;
    expect(peopleLinks(html, 'https://www.acme.in/')).toEqual([
      'https://www.acme.in/leadership',
      'https://www.acme.in/board-of-directors',
      'https://www.acme.in/vendor-registration',
      'https://www.acme.in/contact',
    ]);
  });

  it('keeps the text sent to the AI within its budget, page by page', () => {
    const p = peoplePrompt({ name: 'Acme', domain: 'acme.in' }, [
      { url: 'https://acme.in/a', text: 'q'.repeat(10_000) },
      { url: 'https://acme.in/b', text: 'z'.repeat(10_000) },
    ]);
    expect(p.startsWith('Company: Acme (acme.in)')).toBe(true);
    expect((p.match(/q/g) || []).length + (p.match(/z/g) || []).length).toBe(14_000);
  });

  it('matches titles to the buyer titles: purchase = procurement, owners count a little', () => {
    const buyers = ['Head of Procurement', 'Plant Head', 'VP Operations'];
    expect(roleMatch('Head – Purchase', buyers)).toBe(100);
    expect(roleMatch('Sr. Manager, Procurement', buyers)).toBe(100);
    expect(roleMatch('Vice President - Operations', buyers)).toBe(100);
    expect(roleMatch('Managing Director', buyers)).toBe(40);
    expect(roleMatch('HR Executive', buyers)).toBe(0);
    expect(roleMatch(null, buyers)).toBe(0);
  });

  it('keeps real names once, with their LinkedIn link from the page or the source', () => {
    expect(
      cleanPeople(
        [
          { name: 'Ravi Kumar', title: 'Head Procurement', email: 'Ravi@Acme.in', linkedin: '' },
          { name: 'ravi kumar', title: 'dup' },
          { name: 'Our Team', title: '' },
          { name: 'Procurement Department', title: '' },
          { name: 'Meera S', title: 'Plant Head', source_url: 'https://in.linkedin.com/in/meera-s-12' },
          { name: '12345', title: 'x' },
        ],
        'https://acme.in/leadership',
      ),
    ).toEqual([
      { name: 'Ravi Kumar', title: 'Head Procurement', email: 'ravi@acme.in', profileUrl: null, sourceUrl: 'https://acme.in/leadership' },
      { name: 'Meera S', title: 'Plant Head', email: null, profileUrl: 'https://www.linkedin.com/in/meera-s-12/', sourceUrl: 'https://in.linkedin.com/in/meera-s-12' },
    ]);
  });

  it('asks the web search for named people only, as JSON; reads the array back', () => {
    const p = buyerSearchPrompt({ name: 'Acme Pharma', domain: 'acme.in', city: 'Hyderabad', country: 'India' }, ['Head of Procurement']);
    expect(p).toContain('Who at Acme Pharma (acme.in), Hyderabad, India holds one of these roles: Head of Procurement?');
    expect(p).toContain('never invent anyone');
    expect(parseJsonArray('```json\n[{"name":"A"}]\n```')).toEqual([{ name: 'A' }]);
    expect(parseJsonArray('none found')).toEqual([]);
    expect(personRef('12345678-aaaa', 'Ravi Kumar')).toBe('co:12345678:ravi-kumar');
  });
});

describe('company contacts (R3)', () => {
  it('reads phone numbers from tel: links and keeps sensible ones', () => {
    expect(telLinks('<a href="tel:+91%2040%201234%205678">Call</a> <a href=\'tel:022-2345 6789\'>x</a> <a href="tel:123">no</a>')).toEqual([
      '+91 40 1234 5678',
      '022-2345 6789',
    ]);
    expect(cleanPhone('Phone: +91 (22) 4000 1234')).toBe('+91 (22) 4000 1234');
    expect(cleanPhone('12345')).toBeNull();
    expect(cleanPhone(undefined)).toBeNull();
  });

  it('marks the purchase team row', () => {
    expect(isTeamRef(teamRef('abc'))).toBe(true);
    expect(isTeamRef('co:abc:ravi')).toBe(false);
    expect(isTeamRef(null)).toBe(false);
  });
});
