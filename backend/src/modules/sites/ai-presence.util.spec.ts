import {
  linkFits,
  listingSiteFor,
  napOnPage,
  pageText,
} from './ai-presence.util.js';

describe('G12.6 listings helpers', () => {
  it('knows which listing site a domain or link belongs to', () => {
    expect(listingSiteFor('www.justdial.com')?.key).toBe('justdial');
    expect(listingSiteFor('dir.indiamart.com')?.key).toBe('indiamart');
    expect(listingSiteFor('maps.app.goo.gl')?.key).toBe('google');
    expect(listingSiteFor('stonecatalog.in')).toBeNull();
    expect(
      linkFits('justdial', 'https://www.justdial.com/Jaipur/Stone-Expert'),
    ).toBe(true);
    expect(linkFits('justdial', 'https://www.indiamart.com/stone-expert')).toBe(
      false,
    );
    expect(
      linkFits('stonecatalog.in', 'https://stonecatalog.in/sellers/9'),
    ).toBe(true);
    expect(linkFits('google', 'javascript:alert(1)')).toBe(false);
  });

  it('checks the name, phone and city on a listing page', () => {
    const text = pageText(
      '<html><script>var x="9829012345"</script><h1>Stone Expert Pvt. Ltd.</h1><p>Call +91 98290-12345, MI Road, Jaipur</p></html>',
    );
    expect(
      napOnPage(text, {
        name: 'Stone Expert',
        phones: ['+91 98290 12345'],
        city: 'Jaipur',
      }),
    ).toEqual({ name: true, phone: true, city: true });
    expect(
      napOnPage(text, {
        name: 'Marble Mart',
        phones: ['9800000000'],
        city: 'Udaipur',
      }),
    ).toEqual({ name: false, phone: false, city: false });
    // Nothing to compare: not checked.
    expect(napOnPage(text, { name: null, phones: [], city: null })).toEqual({
      name: null,
      phone: null,
      city: null,
    });
  });
});
