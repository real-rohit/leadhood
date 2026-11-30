import { isBoughtBuyleadQueryType } from './indiamart-ingest.service.js';
import {
  classifyWelcomeFailure,
  IndiamartWelcomeService,
  welcomeProductName,
} from './indiamart-welcome.service.js';

describe('IndiaMART welcome helpers', () => {
  it('treats B and BIZ as bought BuyLeads', () => {
    expect(isBoughtBuyleadQueryType('B')).toBe(true);
    expect(isBoughtBuyleadQueryType('BIZ')).toBe(true);
    expect(isBoughtBuyleadQueryType(' biz ')).toBe(true);
    expect(isBoughtBuyleadQueryType('W')).toBe(false);
    expect(isBoughtBuyleadQueryType('P')).toBe(false);
    expect(isBoughtBuyleadQueryType(null)).toBe(false);
  });

  it('uses the IndiaMART category when a Buyer Call has no product name', () => {
    const buyerCall = {
      name: 'Nadeem',
      productName: null,
      customerData: { productName: null, mcatName: 'Alaska White Granite', subject: 'Buyer Call' },
    };
    expect(welcomeProductName(buyerCall)).toBe('Alaska White Granite');

    const svc = new IndiamartWelcomeService({} as any, {} as any, {} as any);
    expect(
      svc.applyPlaceholders('Hi {{name}}, aapne {{product}} ke liye enquiry ki thi', buyerCall),
    ).toBe('Hi Nadeem, aapne Alaska White Granite ke liye enquiry ki thi');
  });

  it('sorts welcome send errors into retry / second number / hand to a person', () => {
    expect(classifyWelcomeFailure('Request failed with status code 502')).toBe('transient');
    expect(classifyWelcomeFailure('connect ETIMEDOUT 3.108.181.251:443')).toBe('transient');
    expect(classifyWelcomeFailure('socket hang up')).toBe('transient');
    expect(classifyWelcomeFailure('Number does not exist on WhatsApp')).toBe('not_on_whatsapp');
    expect(classifyWelcomeFailure('number not registered on WhatsApp')).toBe('not_on_whatsapp');
    expect(classifyWelcomeFailure('Send aborted: instance AI mode is passive')).toBe('other');
    expect(classifyWelcomeFailure(null)).toBe('other');
  });

  it('keeps the product name first and the generic fallback last', () => {
    expect(
      welcomeProductName({ name: 'A', productName: 'Bottochino Classico Marble', customerData: { mcatName: 'Botticino Marble' } }),
    ).toBe('Bottochino Classico Marble');
    expect(welcomeProductName({ name: 'A', productName: '  ', customerData: {} })).toBe('your enquiry');
  });
});
