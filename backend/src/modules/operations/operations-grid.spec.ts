import { BadRequestException } from '@nestjs/common';
import { OperationsService } from './operations.service.js';

const service = new OperationsService({} as never, {} as never);
const validate = (fields: unknown[], payload: Record<string, unknown>) =>
  service.validatePayload(fields as never, payload, undefined, undefined, { formula: true });

const grid = {
  key: 'checks',
  label: 'Machine checks',
  type: 'grid',
  required: true,
  gridRows: [
    { key: 'm1', label: 'Machine 1' },
    { key: 'm2', label: 'Machine 2' },
  ],
  gridColumns: [
    { key: 'oil', label: 'Oil ok', type: 'boolean' },
    { key: 'temp', label: 'Temp', type: 'number', required: true, max: 90 },
    { key: 'note', label: 'Note', type: 'text' },
  ],
};

describe('grid question', () => {
  it('saves each cell under its own key, from nested or flat answers', () => {
    const out = validate([grid], {
      checks: { m1: { oil: true, temp: '70' } },
      checks__m2__temp: 65,
    });
    expect(out).toEqual({ checks__m1__oil: true, checks__m1__temp: 70, checks__m2__temp: 65 });
  });

  it('asks for every required column cell and checks column limits', () => {
    expect(() => validate([grid], { checks__m1__temp: 70 })).toThrow(
      'Field "Machine checks · Machine 2 · Temp" is required',
    );
    expect(() => validate([grid], { checks__m1__temp: 95, checks__m2__temp: 60 })).toThrow(
      BadRequestException,
    );
  });

  it('optional grid: required columns stay optional', () => {
    expect(validate([{ ...grid, required: false }], {})).toEqual({});
  });

  it('formulas read one cell and a whole column', () => {
    const fields = [
      grid,
      { key: 'total', label: 'Total', type: 'formula', expression: 'SUM({checks.temp})' },
      { key: 'first', label: 'First', type: 'formula', expression: '{checks__m1__temp} * 2' },
    ];
    const out = validate(fields, { checks__m1__temp: 70, checks__m2__temp: 65 });
    expect(out.total).toBe(135);
    expect(out.first).toBe(140);
    expect(() => service.validateFormulaFields(fields as never)).not.toThrow();
  });

  it('setup check: rows, columns and simple column types', () => {
    expect(() => service.validateFieldTree([{ ...grid, gridRows: [] }] as never, 'form')).toThrow(
      'needs at least one row and one column',
    );
    expect(() =>
      service.validateFieldTree(
        [{ ...grid, gridColumns: [{ key: 'pic', label: 'Pic', type: 'file' }] }] as never,
        'form',
      ),
    ).toThrow('must be one of');
    expect(() =>
      service.validateFieldTree([{ ...grid, gridRows: [{ key: 'a__b', label: 'A' }] }] as never, 'form'),
    ).toThrow('single _');
    expect(() => service.validateFieldTree([grid] as never, 'form')).not.toThrow();
  });
});
