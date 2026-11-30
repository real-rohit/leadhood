import { OperationsService } from './operations.service.js';

describe('validatePayload units', () => {
  const service = new OperationsService({} as never, {} as never);

  it('keeps the unit of a single-unit number field', () => {
    const out = service.validatePayload(
      [{ key: 'area', label: 'Area', type: 'number', unit: 'sqft' }] as never,
      { area: 12 },
    );
    expect(out).toEqual({ area: 12, area__unit: 'sqft' });
  });

  it('keeps the picked unit of a formula field', () => {
    const out = service.validatePayload(
      [
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'total', label: 'Total', type: 'formula', expression: '{qty} * 2', unit: 'kg, ton' },
      ] as never,
      { qty: 3, total__unit: 'ton' },
      undefined,
      undefined,
      { formula: true },
    );
    expect(out).toEqual({ qty: 3, total: 6, total__unit: 'ton' });
  });

  it('defaults a formula field to its only unit', () => {
    const out = service.validatePayload(
      [
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'total', label: 'Total', type: 'formula', expression: '{qty} * 2', unit: 'kg' },
      ] as never,
      { qty: 3 },
      undefined,
      undefined,
      { formula: true },
    );
    expect(out).toMatchObject({ total: 6, total__unit: 'kg' });
  });
});

describe('validatePayload typed numbers', () => {
  const service = new OperationsService({} as never, {} as never);
  const weight = [
    { key: 'w', label: 'ब्लॉक वज़न', type: 'number', unit: 'ton', min: 0, max: 60 },
  ] as never;
  const reading = [{ key: 'r', label: 'Machine Start Reeding', type: 'number' }] as never;

  it('accepts commas, spaces and Hindi digits', () => {
    expect(service.validatePayload(reading, { r: '12,345' })).toEqual({ r: 12345 });
    expect(service.validatePayload(reading, { r: ' 1 234.5 ' })).toEqual({ r: 1234.5 });
    expect(service.validatePayload(weight, { w: '१९.२४' })).toMatchObject({ w: 19.24 });
  });

  it('says the unit and the limit in words', () => {
    expect(() => service.validatePayload(weight, { w: '19240' })).toThrow(
      '"ब्लॉक वज़न" must be less than or equal to 60 (ton)',
    );
    expect(() => service.validatePayload(weight, { w: '-1' })).toThrow(
      '"ब्लॉक वज़न" must be greater than or equal to 0 (ton)',
    );
    expect(() => service.validatePayload(reading, { r: '12 hrs' })).toThrow(
      '"Machine Start Reeding" must be a number, e.g. 1234.5',
    );
  });

  it('skips the limits when the worker picks another unit (no conversion)', () => {
    const hardner = [
      { key: 'h', label: 'Hardner', type: 'number', unit: 'Kg, Gram', max: 20 },
    ] as never;
    expect(service.validatePayload(hardner, { h: '300', h__unit: 'Gram' })).toEqual({
      h: 300,
      h__unit: 'Gram',
    });
    expect(() => service.validatePayload(hardner, { h: '300', h__unit: 'Kg' })).toThrow(
      '"Hardner" must be less than or equal to 20 (Kg)',
    );
  });

  it('formulas use the cleaned number', () => {
    const out = service.validatePayload(
      [
        { key: 'start', label: 'Start', type: 'number' },
        { key: 'stop', label: 'Stop', type: 'number' },
        { key: 'run', label: 'Run', type: 'formula', expression: '{stop} - {start}' },
      ] as never,
      { start: '12,000', stop: '12,345' },
      undefined,
      undefined,
      { formula: true },
    );
    expect(out).toMatchObject({ start: 12000, stop: 12345, run: 345 });
  });
});
