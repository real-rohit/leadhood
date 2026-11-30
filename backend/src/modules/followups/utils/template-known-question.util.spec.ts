import { hasMoneyFigure, templateAsksKnown } from './template-known-question.util.js';

// Real bodies of two live templates (Hinglish), plus English / Hindi and a furniture business.
const REQ_IMG =
  'Namaste {{customer_name}} ji,\nAapki enquiry ke liye upar ek sample photo share ki gayi hai.\nSahi options aur photo bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye?';
const MISSED_CALL =
  'Namaste {{customer_name}} ji,\nAapki {{product}} enquiry ke liye hamari team ne aapko call kiya tha, par baat nahi ho payi.\nAapko kis time call karein?';
const EN_CITY = 'Hello {{customer_name}}, regarding your {{product}} enquiry, which city is the site in?';
const HI_USE = 'नमस्ते {{customer_name}} जी, सही विकल्प भेजने के लिए बताइए कि सामान किस काम के लिए चाहिए?';
const SOFA = 'Hi {{customer_name}}, which room is the sofa for? We will send matching designs.';

describe('F4 templates never ask what is known', () => {
  it('skips a "which use" template when the use is known (Hinglish)', () => {
    expect(templateAsksKnown({ text: REQ_IMG, known: { use: 'kitchen / stairs' }, rateQuoted: false })).toMatch(/already told us \(use\)/);
  });

  it('skips a first question once the requirement is known or a rate was quoted', () => {
    expect(templateAsksKnown({ text: REQ_IMG, known: { product: 'black', quantity: '2500 sq ft' }, rateQuoted: false })).toMatch(/requirement is known/);
    expect(templateAsksKnown({ text: REQ_IMG, known: {}, rateQuoted: true })).toMatch(/rate was already quoted/);
  });

  it('lets it go when nothing is known yet', () => {
    expect(templateAsksKnown({ text: REQ_IMG, known: {}, rateQuoted: false })).toBeNull();
  });

  it('a non-discovery template (call time) is fine after a quote', () => {
    expect(templateAsksKnown({ text: MISSED_CALL, known: { use: 'floor', product: 'x', quantity: '1' }, rateQuoted: true })).toBeNull();
  });

  it('English and Hindi templates, and a furniture business', () => {
    expect(templateAsksKnown({ text: EN_CITY, known: { city: 'Pune' }, rateQuoted: false })).toMatch(/city/);
    expect(templateAsksKnown({ text: HI_USE, known: { use: 'रसोई' }, rateQuoted: false })).toMatch(/use/);
    expect(templateAsksKnown({ text: SOFA, known: { use: 'living room' }, rateQuoted: false })).toMatch(/use/);
    expect(templateAsksKnown({ text: SOFA, known: {}, rateQuoted: false })).toBeNull();
  });

  it('spots a quoted rate in a team message', () => {
    expect(hasMoneyFigure('Rate ₹245 per sq ft')).toBe(true);
    expect(hasMoneyFigure('Rs. 1,200 per piece')).toBe(true);
    expect(hasMoneyFigure('1200/- final')).toBe(true);
    expect(hasMoneyFigure('2500 sq ft chahiye')).toBe(false);
  });
});
