/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.linkedin.com/search/results/people/?keywords=purchase%20head"}
 *
 * sites/linkedin-search.js on a hand-made copy of a LinkedIn people-search page: one person per
 * profile link, name / headline / place / current role, LinkedIn's buttons and labels left out,
 * hidden "LinkedIn Member" cards and non-people links skipped. LinkedIn changes its markup often:
 * check the reader on a live search page after LinkedIn redesigns.
 */
const fs = require('fs');
const path = require('path');
const { EXT } = require('./helpers');

let LS;
beforeAll(() => {
  document.open();
  document.write(fs.readFileSync(path.join(EXT, 'test/fixtures/linkedin/people-search.html'), 'utf8'));
  document.close();
  require(path.join(EXT, 'sites/linkedin-search.js'));
  LS = globalThis.VentaiqLinkedinSearch;
});

test('knows a people-search page', () => {
  expect(LS.isSearchPage(location)).toBe(true);
  expect(LS.isSearchPage({ pathname: '/in/asha-patel-12/' })).toBe(false);
  expect(LS.isSearchPage({ pathname: '/feed/' })).toBe(false);
});

test('reads each person once, in page order, without LinkedIn buttons and labels', () => {
  expect(LS.read(document)).toEqual([
    {
      name: 'Asha Patel',
      headline: 'Head of Purchase at Shree Builders',
      location: 'Pune, Maharashtra, India',
      title: 'Head of Purchase',
      company: 'Shree Builders Pvt Ltd',
      profileUrl: 'https://www.linkedin.com/in/asha-patel-12/',
    },
    {
      name: 'Ravi Shah',
      headline: 'Director @ Acme Stones – marble and granite',
      location: 'Jaipur, Rajasthan',
      profileUrl: 'https://www.linkedin.com/in/ravi-shah-77/',
    },
  ]);
});

test('leaves out the signed-in member outside the results', () => {
  expect(LS.read(document).some((p) => p.profileUrl.includes('me-myself'))).toBe(false);
});

describe('Contact info window', () => {
  beforeAll(() => {
    document.open();
    document.write(fs.readFileSync(path.join(EXT, 'test/fixtures/linkedin/contact-info.html'), 'utf8'));
    document.close();
  });

  test('knows the open Contact info window and whose it is', () => {
    expect(LS.contactInfoSlug({ pathname: '/in/Meera-K/overlay/contact-info/' })).toBe('meera-k');
    expect(LS.contactInfoSlug({ pathname: '/in/meera-k/' })).toBeNull();
  });

  test('reads the shared email and phone, only from the window', () => {
    expect(LS.readContactInfo(document)).toEqual({ emails: ['meera@kulkarniinfra.in'], phones: ['+91 98765 43210'] });
  });
});
