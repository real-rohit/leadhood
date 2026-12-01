import { RedirectCookieJar } from './safe-fetch.util.js';

describe('RedirectCookieJar', () => {
  it('sends a session cookie back to the host that set it on the next hop', () => {
    const jar = new RedirectCookieJar();
    jar.take(
      ['ASP.NET_SessionId=abc; path=/; HttpOnly; Secure'],
      new URL('https://cpwd.gov.in/a.aspx'),
    );
    expect(jar.header(new URL('https://cpwd.gov.in/a.aspx'))).toBe(
      'ASP.NET_SessionId=abc',
    );
    expect(jar.header(new URL('https://cems.cpwd.gov.in/'))).toBeUndefined();
    expect(jar.header(new URL('https://other.example/'))).toBeUndefined();
  });

  it('sends a Domain= cookie to subdomains, and drops one whose Domain= does not cover the host', () => {
    const jar = new RedirectCookieJar();
    const from = new URL('https://cpwd.gov.in/');
    jar.take(
      [
        'ST01=x1; Path=/; Domain=.cpwd.gov.in; Secure',
        'evil=1; Domain=example.com',
      ],
      from,
    );
    expect(jar.header(new URL('https://cems.cpwd.gov.in/'))).toBe('ST01=x1');
    expect(jar.header(new URL('https://cpwd.gov.in/'))).toBe('ST01=x1');
    expect(jar.header(new URL('https://example.com/'))).toBeUndefined();
  });
});
