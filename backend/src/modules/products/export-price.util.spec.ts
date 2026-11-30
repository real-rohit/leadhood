import {
  findHomeCurrencyFigures,
  isExportPhone,
  resolveExportPricing,
  stripHomeCurrencyFromCaption,
  stripPriceLines,
  toExportPrice,
  followupTextForExportBuyer,
  withoutHomePrices,
} from './export-price.util.js';
import { resolveProductSharingSettings } from './product-sharing-settings.util.js';

describe('export pricing', () => {
  const fob = {
    addPerUnit: 45,
    unitFactor: 10.76,
    exchangeRate: 90,
    currency: 'USD',
  };

  it('applies (basePrice + add) × factor ÷ rate, 2 decimals', () => {
    expect(toExportPrice('188', fob)).toBe(27.86);
    expect(toExportPrice(185, fob)).toBe(27.5);
    expect(toExportPrice('0.00', fob)).toBeNull();
    expect(toExportPrice(undefined, fob)).toBeNull();
    expect(toExportPrice('Price on Request', fob)).toBeNull();
    // Already priced in another currency: never converted a second time.
    expect(toExportPrice('188', fob, 'INR')).toBe(27.86);
    expect(toExportPrice('32.5', fob, 'USD')).toBe(32.5);
    expect(toExportPrice('30', fob, 'EUR')).toBeNull();
  });

  it('treats only clearly foreign numbers as export', () => {
    expect(isExportPhone('250786238007', '91')).toBe(true); // Rwanda
    expect(isExportPhone('+971 50 123 4567', '91')).toBe(true); // UAE
    expect(isExportPhone('00971501234567', '91')).toBe(true);
    expect(isExportPhone('918118861668', '91')).toBe(false);
    expect(isExportPhone('+91 98290 12345', '91')).toBe(false);
    expect(isExportPhone('9829012345', '91')).toBe(false); // local 10-digit
    expect(isExportPhone('+65 9123 4567', '91')).toBe(true); // Singapore, 10 digits with "+"
    expect(isExportPhone('6591234567', '91')).toBe(false); // bare 10 digits: could be Indian
    expect(isExportPhone('', '91')).toBe(false);
    expect(isExportPhone(null, '91')).toBe(false);
  });

  it('is off by default and keeps its fields through the sharing settings', () => {
    expect(
      resolveExportPricing(resolveProductSharingSettings(undefined)).enabled,
    ).toBe(false);
    const s = resolveProductSharingSettings({
      exportPricingEnabled: true,
      exportPriceAddPerUnit: 45,
      exportPriceUnitFactor: 10.76,
      exportPriceExchangeRate: 90,
    });
    expect(resolveExportPricing(s, '+91')).toMatchObject({
      enabled: true,
      homeCountryCode: '91',
      addPerUnit: 45,
      unitFactor: 10.76,
      exchangeRate: 90,
      currency: 'USD',
      unit: 'sqm',
      term: 'FOB',
    });
  });

  it('takes the home country from the org defaultCountryCode, never from productSharing', () => {
    expect(resolveExportPricing({ exportPriceHomeCountryCode: '971' }).homeCountryCode).toBe('91');
    expect(resolveExportPricing({}, '971').homeCountryCode).toBe('971');
    expect(resolveExportPricing({}, 'abc').homeCountryCode).toBe('91');
  });

  it('finds and strips home-currency prices', () => {
    expect(findHomeCurrencyFigures('Rate ₹185/sqft, or Rs. 90')).toEqual([
      '₹185/sqft',
      'Rs. 90',
    ]);
    expect(findHomeCurrencyFigures('FOB 27.50 USD/sqm')).toEqual([]);
    expect(
      stripHomeCurrencyFromCaption(
        'South Black Granite (Block SRS R 4) - ₹185/sqft',
      ),
    ).toBe('South Black Granite (Block SRS R 4)');
    expect(stripHomeCurrencyFromCaption('₹80/sqft')).toBe('');
    expect(stripHomeCurrencyFromCaption('Markino Black (Block 63b)')).toBe(
      'Markino Black (Block 63b)',
    );
    expect(stripPriceLines('Thickness: 2\nPrice: Price on Request')).toBe(
      'Thickness: 2',
    );
    expect(
      withoutHomePrices(
        'Dense granite. Price range: ₹60–450/sqft. Good for tops.',
      ),
    ).toBe('Dense granite. Good for tops.');
    expect(
      withoutHomePrices(
        'Size 16 mm, 105 slabs.\nRegular ₹295/sqft, offer ₹245/sqft.\n\nReply BOOK to hold.',
      ),
    ).toBe('Size 16 mm, 105 slabs.\n\nReply BOOK to hold.');
  });

  it('drops ₹ sentences from a follow-up for an export buyer, else the fallback', () => {
    expect(
      followupTextForExportBuyer(
        'Hi! Statuario is still in stock. Rate ₹345/sqft only.',
        'NUDGE',
      ),
    ).toBe('Hi! Statuario is still in stock.');
    expect(followupTextForExportBuyer('Rate ₹345/sqft.', 'NUDGE')).toBe(
      'NUDGE',
    );
    expect(followupTextForExportBuyer('Any update?', 'NUDGE')).toBe(
      'Any update?',
    );
  });
});
