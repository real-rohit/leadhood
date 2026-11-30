import {
  emailCustomerId,
  isAutomatedMail,
  isValidMailboxLocalPart,
  normalizeEmailAddress,
  normalizeSubject,
  replySubject,
  stripPlusTag,
  stripQuotedReply,
  textToHtml,
} from '../utils/email-address.util';
import { isPlatformSenderId } from '../../leads/utils/phone.util';

describe('email-address.util', () => {
  it('normalizes and rejects addresses', () => {
    expect(normalizeEmailAddress('  Ravi@Customer.Test ')).toBe(
      'ravi@customer.test',
    );
    expect(normalizeEmailAddress('<a@b.co>')).toBe('a@b.co');
    expect(normalizeEmailAddress('not an email')).toBeNull();
    expect(normalizeEmailAddress('a@b')).toBeNull();
  });

  it('plus-addressing delivers to the base mailbox', () => {
    expect(stripPlusTag('rahul+quotes@ventaiq.si')).toBe('rahul@ventaiq.si');
    expect(stripPlusTag('rahul@ventaiq.si')).toBe('rahul@ventaiq.si');
  });

  it('email contact ids fit the 50-char column and are not phones', () => {
    expect(emailCustomerId('ravi@customer.test')).toBe(
      'email:ravi@customer.test',
    );
    const long = `${'x'.repeat(60)}@example.com`;
    const id = emailCustomerId(long);
    expect(id.length).toBeLessThanOrEqual(50);
    expect(id).toBe(emailCustomerId(long));
    expect(isPlatformSenderId(id)).toBe(true);
    expect(isPlatformSenderId('email:ravi@customer.test')).toBe(true);
  });

  it('subjects: Re/Fwd prefixes', () => {
    expect(normalizeSubject('Re: RE: Fwd: Price')).toBe('Price');
    expect(replySubject('Re: Price')).toBe('Re: Price');
    expect(replySubject('')).toBe('Re: your message');
  });

  it('keeps only the new part of a reply', () => {
    const text =
      'Yes please send samples.\n\nOn Tue, 28 Oct 2026, Sales <s@v.si> wrote:\n> old text\n> more';
    expect(stripQuotedReply(text)).toBe('Yes please send samples.');
    const outlook =
      'Ok done\n\nFrom: Sales\nSent: Monday\nTo: me\nSubject: x\n\nold';
    expect(stripQuotedReply(outlook)).toBe('Ok done');
    expect(stripQuotedReply('Line one\n> quoted\nLine two')).toBe(
      'Line one\nLine two',
    );
  });

  it('usernames', () => {
    expect(isValidMailboxLocalPart('rahul.sharma')).toBe(true);
    expect(isValidMailboxLocalPart('a')).toBe(false);
    expect(isValidMailboxLocalPart('.rahul')).toBe(false);
    expect(isValidMailboxLocalPart('ra..hul')).toBe(false);
    expect(isValidMailboxLocalPart('Rahul')).toBe(false);
  });

  it('spots mail no person typed', () => {
    expect(isAutomatedMail({ mailFrom: '', fromAddress: 'x@y.z' })).toBe(true); // bounce
    expect(
      isAutomatedMail({ mailFrom: 'a@b.c', fromAddress: 'no-reply@shop.test' }),
    ).toBe(true);
    expect(
      isAutomatedMail({
        mailFrom: 'a@b.c',
        fromAddress: 'a@b.c',
        headers: { 'list-id': 'x' },
      }),
    ).toBe(true);
    expect(
      isAutomatedMail({
        mailFrom: 'a@b.c',
        fromAddress: 'a@b.c',
        headers: { 'auto-submitted': 'auto-replied' },
      }),
    ).toBe(true);
    expect(
      isAutomatedMail({
        mailFrom: 'a@b.c',
        fromAddress: 'a@b.c',
        headers: { 'auto-submitted': 'no' },
      }),
    ).toBe(false);
    expect(
      isAutomatedMail({
        mailFrom: 'ravi@customer.test',
        fromAddress: 'ravi@customer.test',
      }),
    ).toBe(false);
  });

  it('text → html escapes', () => {
    expect(textToHtml('<b>hi</b>\nthere', 'Sales')).toContain(
      '&lt;b&gt;hi&lt;/b&gt;<br>there',
    );
  });
});
