import { BadRequestException } from '@nestjs/common';
import { OperationsService } from './operations.service.js';
import { validateAutoFillFields } from './forms/auto-fill.util.js';

const service = new OperationsService({} as never, {} as never);
const fields = [
  { key: 'length', label: 'Length', type: 'number', unit: 'inch' },
  { key: 'height', label: 'Height', type: 'number', unit: 'inch' },
  { key: 'total_pieces', label: 'Total Pieces', type: 'integer' },
  {
    key: 'square_feet',
    label: 'Square Feet',
    type: 'number',
    unit: 'sqft',
    emptyFormula: '{length} * {height} * {total_pieces} / 144',
  },
];
const validate = (payload: Record<string, unknown>, opts: Record<string, unknown> = {}) =>
  service.validatePayload(fields as never, payload, undefined, undefined, opts as never);

describe('emptyFormula: a number worked out on save only when left empty', () => {
  it('works it out when empty, rounded to 2 decimals (formula extra off too)', () => {
    expect(validate({ length: 109, height: 39, total_pieces: 43 }).square_feet).toBe(1269.4);
    expect(validate({ length: 109, height: 39, total_pieces: 43 }, { formula: true }).square_feet).toBe(1269.4);
  });

  it('keeps a value that was given (a measured lot)', () => {
    expect(validate({ length: 109, height: 39, total_pieces: 43, square_feet: 1250 }).square_feet).toBe(1250);
  });

  it('stays empty when an input is missing', () => {
    expect(validate({ length: 109, total_pieces: 43 }).square_feet).toBeUndefined();
  });

  it('builder: number questions only, and only questions of this form', () => {
    expect(() => validateAutoFillFields(fields as never)).not.toThrow();
    expect(() => validateAutoFillFields([{ key: 'x', label: 'X', type: 'text', emptyFormula: '{length}' }] as never)).toThrow(BadRequestException);
    expect(() => validateAutoFillFields([...fields, { key: 'y', label: 'Y', type: 'number', emptyFormula: '{nope} * 2' }] as never)).toThrow(BadRequestException);
  });
});
