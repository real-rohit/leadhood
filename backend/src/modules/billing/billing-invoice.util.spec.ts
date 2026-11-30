import {
  cleanBillingDetails,
  financialYear,
  invoiceNumber,
  renderInvoiceHtml,
  rupeesInWords,
  splitGst,
} from './billing-invoice.util.js';

describe('billing-invoice.util', () => {
  it('splits a Rajasthan (same state) payment into CGST + SGST', () => {
    const t = splitGst(825882, '08'); // ₹6,999 + 18%
    expect(t.intraState).toBe(true);
    expect(t.taxablePaise).toBe(699900);
    expect(t.cgstPaise + t.sgstPaise).toBe(125982);
    expect(t.igstPaise).toBe(0);
    expect(t.taxablePaise + t.cgstPaise + t.sgstPaise).toBe(825882);
  });

  it('uses IGST for another state', () => {
    const t = splitGst(353882, '27'); // ₹2,999 + 18%, Maharashtra
    expect(t.intraState).toBe(false);
    expect(t.igstPaise).toBe(353882 - t.taxablePaise);
    expect(t.cgstPaise).toBe(0);
    expect(t.placeOfSupply).toBe('27');
  });

  it("treats an unknown buyer state as the seller's state", () => {
    const t = splitGst(118000, null);
    expect(t.intraState).toBe(true);
    expect(t.placeOfSupply).toBe('08');
    expect(t.taxablePaise).toBe(100000);
  });

  it('numbers invoices by Indian financial year (India time)', () => {
    expect(financialYear(new Date('2026-11-12T10:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T18:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T19:00:00Z'))).toBe('2027-28'); // 00:30 IST on 1 April
    expect(invoiceNumber('2026-27', 7)).toBe('VIQ/2026-27/0007');
  });

  it('writes the amount in words', () => {
    expect(rupeesInWords(825882)).toBe('Eight Thousand Two Hundred Fifty Eight Rupees and Eighty Two Paise Only');
    expect(rupeesInWords(17698800)).toBe('One Lakh Seventy Six Thousand Nine Hundred Eighty Eight Rupees Only');
  });

  it('checks the GSTIN and takes the state from it', () => {
    expect(cleanBillingDetails({ gstin: '08AFJFS3254C1Z1', stateCode: '27' }).details.stateCode).toBe('08');
    expect(cleanBillingDetails({ gstin: '08AFJFS3254C1Z2' }).error).toMatch(/GSTIN/);
    expect(cleanBillingDetails({ email: 'not-an-email' }).error).toMatch(/email/);
    expect(cleanBillingDetails({ stateCode: '9' }).details.stateCode).toBe('09');
  });

  it('renders the invoice with the tax rows and escapes text', () => {
    const html = renderInvoiceHtml({
      number: 'VIQ/2026-27/0001',
      issuedAt: new Date('2026-11-12T10:00:00Z'),
      description: 'Leadhood Growth plan <b>',
      sac: '998314',
      paymentId: 'pay_1',
      seller: { name: 'STONE EXPERT', gstin: '08AFJFS3254C1Z1', stateCode: '08' },
      buyer: { name: 'Shop & Co', stateCode: '27' },
      tax: splitGst(825882, '27'),
    });
    expect(html).toContain('IGST 18%');
    expect(html).toContain('Shop &amp; Co');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('VIQ/2026-27/0001');
  });
});

describe('US dollar invoice (export of services)', () => {
  const u = jest.requireActual('./billing-invoice.util.js');

  it('has no GST lines: the whole amount is the invoice value', () => {
    expect(u.exportTax(10000)).toEqual({
      taxablePaise: 10000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 10000,
      intraState: false,
      placeOfSupply: '',
    });
  });

  it('writes the amount in dollars', () => {
    expect(u.dollarsInWords(10000)).toBe('One Hundred US Dollars Only');
    expect(u.dollarsInWords(499050)).toBe('Four Thousand Nine Hundred Ninety US Dollars and Fifty Cents Only');
  });

  it('prints dollars, no GST rows and the export note', () => {
    const html = u.renderInvoiceHtml({
      number: 'VIQ/2026-27/0042',
      issuedAt: new Date('2026-11-24T06:00:00Z'),
      description: 'Leadhood Starter plan subscription, monthly',
      sac: '998314',
      paymentId: 'pay_1',
      currency: 'USD',
      seller: u.INVOICE_SELLER,
      buyer: { name: 'Acme Stone LLC', address: 'Dubai, UAE', email: 'a@acme.test' },
      tax: u.exportTax(10000),
    });
    expect(html).toContain('$100.00');
    expect(html).toContain('One Hundred US Dollars Only');
    expect(html).toContain('Export of services');
    expect(html).not.toContain('₹');
    expect(html).not.toMatch(/CGST|SGST|IGST/);
    expect(html).not.toContain('GSTIN: Unregistered');
    // The seller still shows its own GSTIN.
    expect(html).toContain(`GSTIN: ${u.INVOICE_SELLER.gstin}`);
  });

  it('keeps the rupee tax invoice as it was', () => {
    const html = u.renderInvoiceHtml({
      number: 'VIQ/2026-27/0043',
      issuedAt: new Date('2026-11-24T06:00:00Z'),
      description: 'Leadhood Starter plan subscription, monthly',
      sac: '998314',
      paymentId: 'pay_2',
      seller: u.INVOICE_SELLER,
      buyer: { name: 'Acme Marbles', stateCode: '08' },
      tax: u.splitGst(353882, '08'),
    });
    expect(html).toContain('Tax Invoice');
    expect(html).toContain('CGST 9%');
    expect(html).toContain('₹3,538.82');
  });
});
