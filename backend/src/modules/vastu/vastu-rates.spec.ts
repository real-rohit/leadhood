import { extractJsonObject, parseLocalRates, placeFromGeocode, rateNumber, ratesCacheKey } from './vastu-rates.js';

describe('vastu local rates', () => {
  it('reads numbers from strings, ranges as midpoint, rejects junk', () => {
    expect(rateNumber('₹ 1,250')).toBe(1250);
    expect(rateNumber('380-420')).toBe(400);
    expect(rateNumber(395)).toBe(395);
    expect(rateNumber('n/a')).toBeNull();
    expect(rateNumber(NaN)).toBeNull();
    expect(rateNumber({})).toBeNull();
  });

  it('pulls JSON out of fenced or chatty text', () => {
    expect(extractJsonObject('Here:\n```json\n{"cement": 410}\n```')).toEqual({ cement: 410 });
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('[1,2]')).toBeNull();
  });

  it('keeps in-range rates in Rates units, drops the rest, converts brass / ton', () => {
    const p = parseLocalRates(
      '```json\n{"cement":"₹390","cement_brand":"UltraTech","steel":2000,"sand":null,"sand_per_brass":5660,' +
      '"aggregate_per_ton":1000,"brick":"8-10","labour":"350","plaster":40,"paint":30,"tile":55,"wire":1800,' +
      '"turnkey_basic":1600,"turnkey_standard":"2,100","turnkey_premium":50000}\n```',
    );
    expect(p).not.toBeNull();
    expect(p!.rates).toEqual({ cement: 390, brick: 9, labour: 350, plaster: 40, paint: 30, sand: 2000, aggregate: 1600 });
    expect(p!.rates.steel).toBeUndefined();
    expect(p!.extras).toEqual({ tile: 55, wire: 1800 });
    expect(p!.perSqft).toEqual({ basic: 1600, standard: 2100, premium: null });
    expect(p!.cementBrand).toBe('UltraTech');
  });

  it('returns null without JSON', () => {
    expect(parseLocalRates('Sorry, I could not find prices.')).toBeNull();
  });

  it('turns geocode components into city / district / state', () => {
    const results = [
      { address_components: [{ long_name: 'Ajmer', types: ['administrative_area_level_2', 'political'] }, { long_name: 'Rajasthan', types: ['administrative_area_level_1'] }] },
      { address_components: [{ long_name: 'Kishangarh', types: ['locality', 'political'] }, { long_name: 'India', types: ['country'] }] },
    ];
    const p = placeFromGeocode(results);
    expect(p).toEqual({ city: 'Kishangarh', district: 'Ajmer', state: 'Rajasthan', country: 'India' });
    expect(ratesCacheKey(p!)).toBe('vastu:rates:v1:india:rajasthan:ajmer:kishangarh');
    expect(placeFromGeocode([])).toBeNull();
    expect(placeFromGeocode('x')).toBeNull();
  });
});
