import {
  chooseEmail,
  companyTokens,
  contactLinks,
  domainCandidates,
  extractEmails,
  nameParts,
  pageMatchesCompany,
} from './email-finder.util.js';

describe('free email finder rules', () => {
  it('guesses websites from the company name without legal words', () => {
    expect(companyTokens('Shree Builders Pvt. Ltd.')).toEqual(['shree', 'builders']);
    expect(domainCandidates('Shree Builders Pvt Ltd')).toEqual([
      'shreebuilders.com',
      'shreebuilders.in',
      'shreebuilders.co.in',
      'shree-builders.com',
      'shree-builders.in',
      'shree-builders.co.in',
    ]);
    expect(domainCandidates('Pvt Ltd')).toEqual([]);
  });

  it('accepts a page only when it names the company', () => {
    expect(pageMatchesCompany('Welcome to Shree Builders, Pune', 'Shree Builders Pvt Ltd')).toBe(true);
    expect(pageMatchesCompany('Shree Ganesh Tiles', 'Shree Builders')).toBe(false);
    expect(pageMatchesCompany('anything', 'AB Co')).toBe(false);
  });

  it('reads published addresses, hidden ones too, without junk', () => {
    const html = `<a href="mailto:Sales@ShreeBuilders.in">Mail us</a> rahul [at] shreebuilders [dot] in
      img@2x.png noreply@shreebuilders.in you@example.com purchase&#64;shreebuilders.in.`;
    expect(extractEmails(html).sort()).toEqual(['purchase@shreebuilders.in', 'rahul@shreebuilders.in', 'sales@shreebuilders.in']);
  });

  it('finds contact and about pages on the same site only', () => {
    const html = `<a href="/contact-us">Contact</a><a href="https://other.com/contact">x</a>
      <a href="about.html"><span>About us</span></a><a href="/blog">Blog</a><a href="/reach">Reach us</a>`;
    expect(contactLinks(html, 'https://www.shreebuilders.in/')).toEqual([
      'https://www.shreebuilders.in/contact-us',
      'https://www.shreebuilders.in/about.html',
    ]);
  });

  it('splits names without titles and initials', () => {
    expect(nameParts('Dr. R. K. Sharma')).toEqual({ first: 'sharma', last: '' });
    expect(nameParts('Asha Patel')).toEqual({ first: 'asha', last: 'patel' });
    expect(nameParts('Mr Vikram Singh Rathore')).toEqual({ first: 'vikram', last: 'rathore' });
  });

  it('prefers a published address with the name, else guesses when the domain takes mail', () => {
    const site = ['sales@shreebuilders.in', 'rahul.mehta@shreebuilders.in'];
    expect(chooseEmail({ name: 'Rahul Mehta', domain: 'shreebuilders.in', siteEmails: site, domainTakesMail: true })).toEqual({
      email: 'rahul.mehta@shreebuilders.in',
      source: 'website',
      companyEmail: 'sales@shreebuilders.in',
    });
    expect(chooseEmail({ name: 'Asha Patel', domain: 'shreebuilders.in', siteEmails: site, domainTakesMail: true })).toEqual({
      email: 'asha.patel@shreebuilders.in',
      source: 'guess',
      companyEmail: 'sales@shreebuilders.in',
    });
    expect(chooseEmail({ name: 'Asha', domain: 'shreebuilders.in', siteEmails: [], domainTakesMail: true }).email).toBe('asha@shreebuilders.in');
    // No mail server: no guess.
    expect(chooseEmail({ name: 'Asha Patel', domain: 'shreebuilders.in', siteEmails: [], domainTakesMail: false })).toEqual({
      email: null,
      source: null,
      companyEmail: null,
    });
  });
});
