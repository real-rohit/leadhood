import { BadRequestException } from '@nestjs/common';
import { OperationsService } from './operations.service.js';

const service = new OperationsService({} as never, {} as never);
const on = { formula: true } as const;
const validate = (fields: unknown[], payload: Record<string, unknown>, opts: Record<string, unknown> = {}) =>
  service.validatePayload(fields as never, payload, undefined, undefined, { ...on, ...opts });

describe('validatePayload formulas v2', () => {
  describe('subform rows with a parent share (acceptance)', () => {
    const child = [
      { key: 'length', label: 'Length', type: 'number' },
      { key: 'width', label: 'Width', type: 'number' },
      { key: 'height', label: 'Height', type: 'number' },
      { key: 'volume', label: 'Volume', type: 'formula', expression: '{length}*{width}*{height}' },
      {
        key: 'weight',
        label: 'Weight',
        type: 'formula',
        required: true,
        expression: '{parent.net_weight} * {volume} / {parent.total_volume}',
      },
    ];
    const parent = [
      { key: 'net_weight', label: 'Net weight', type: 'number' },
      { key: 'blocks', label: 'Blocks', type: 'subform', referenceFormId: 'child-form' },
      { key: 'total_volume', label: 'Total volume', type: 'formula', expression: 'SUM({blocks.volume})' },
    ];
    const rows = [
      { length: 2, width: 1.5, height: 2 },
      { length: 2, width: 2, height: 1.5 },
      { length: 1.2, width: 1.5, height: 2 },
    ];

    it('splits the parent weight over the rows by volume', () => {
      // (a) rows' own formulas; the parent share cannot calculate yet and does not fail.
      const firstPass = rows.map((r) => validate(child, r, { formulaLenient: true }));
      expect(firstPass.map((r) => r.volume)).toEqual([6, 6, expect.closeTo(3.6, 9)]);
      expect(firstPass[0].weight).toBeUndefined();

      // (b) parent formulas total the rows.
      const cleaned = validate(parent, { net_weight: 40.67 }, {
        subformRows: { blocks: firstPass },
        subformFields: { blocks: child },
      });
      expect(cleaned.total_volume).toBeCloseTo(15.6, 9);

      // (c) rows again with {parent.*}.
      const saved = rows.map((r) => validate(child, r, { parent: cleaned, parentFields: parent }));
      const weights = saved.map((r) => r.weight as number);
      expect(weights[0]).toBeCloseTo((40.67 * 6) / 15.6, 9);
      expect(weights[2]).toBeCloseTo((40.67 * 3.6) / 15.6, 9);
      expect(weights.reduce((s, w) => s + w, 0)).toBeCloseTo(40.67, 9);
    });

    it('fails a required parent share without a parent outside the first pass', () => {
      expect(() => validate(child, rows[0])).toThrow(BadRequestException);
    });
  });

  describe('repeat groups', () => {
    const fields = [
      { key: 'pieces', label: 'Pieces', type: 'integer' },
      {
        key: 'piece',
        label: 'Piece',
        type: 'group',
        repeatFromField: 'pieces',
        fields: [
          { key: 'length', label: 'Length', type: 'number' },
          { key: 'width', label: 'Width', type: 'number' },
          { key: 'area', label: 'Area', type: 'formula', expression: '{length} * {width}' },
          { key: 'share', label: 'Share', type: 'formula', expression: '{area} / {total_area}' },
        ],
      },
      { key: 'total_area', label: 'Total area', type: 'formula', expression: 'SUM({piece.area})' },
    ];

    it('evaluates row formulas in row scope and totals them', () => {
      const out = validate(fields, { pieces: 2, length_1: 2, width_1: 3, length_2: 1, width_2: 2 });
      expect(out).toMatchObject({ area_1: 6, area_2: 2, total_area: 8, share_1: 0.75, share_2: 0.25 });
    });

    it('keeps the template slot naming', () => {
      const out = validate(
        [
          {
            key: 'g',
            label: 'G',
            type: 'group',
            repeatMode: 'manual',
            fields: [
              { key: 'qty__n__', label: 'Qty', type: 'number' },
              { key: 'double__n__', label: 'Double', type: 'formula', expression: '{qty__n__} * 2' },
            ],
          },
          { key: 'total', label: 'Total', type: 'formula', expression: 'SUM({g.double__n__})' },
        ],
        { __repeat_g: 2, qty1: 3, qty2: 4 },
      );
      expect(out).toMatchObject({ double1: 6, double2: 8, total: 14 });
    });
  });

  it('converts a saved unit with the org catalog', () => {
    const out = validate(
      [
        { key: 'w', label: 'W', type: 'number', unit: 'Kg,Gram' },
        { key: 'double', label: 'Double', type: 'formula', expression: '{w} * 2' },
      ],
      { w: 500, w__unit: 'gram' },
      { unitCatalog: { kg: { family: 'mass', factor: 1 }, gram: { family: 'mass', factor: 0.001 } } },
    );
    expect(out).toMatchObject({ w: 500, w__unit: 'Gram', double: 1 });
  });
});

describe('validateFormulaFields', () => {
  const ok = (fields: unknown[], sub: Record<string, unknown[]> = {}) =>
    service.validateFormulaFields(fields as never, sub as never);

  it('accepts repeat siblings, slot keys, list refs, subform lists and parent refs', () => {
    expect(() =>
      ok(
        [
          {
            key: 'piece',
            label: 'Piece',
            type: 'group',
            repeatMode: 'manual',
            fields: [
              { key: 'length', label: 'L', type: 'number' },
              { key: 'area', label: 'A', type: 'formula', expression: '{length} * 2' },
            ],
          },
          { key: 'blocks', label: 'Blocks', type: 'subform', referenceFormId: 'x' },
          {
            key: 'total',
            label: 'Total',
            type: 'formula',
            expression: 'SUM({piece.area}) + {length_1} + SUM({blocks.volume}) + {parent.rate}',
          },
        ],
        { blocks: [{ key: 'volume', label: 'V', type: 'formula', expression: '1' }] },
      ),
    ).not.toThrow();
  });

  it('rejects an unknown key', () => {
    expect(() =>
      ok([{ key: 'total', label: 'Total', type: 'formula', expression: '{nope} * 2' }]),
    ).toThrow(/\{nope\}/);
  });

  it('rejects a subform list ref to a question the subform does not have', () => {
    expect(() =>
      ok(
        [
          { key: 'blocks', label: 'Blocks', type: 'subform', referenceFormId: 'x' },
          { key: 't', label: 'T', type: 'formula', expression: 'SUM({blocks.weight})' },
        ],
        { blocks: [{ key: 'volume', label: 'V', type: 'number' }] },
      ),
    ).toThrow(/blocks\.weight/);
  });

  it('rejects a list ref outside an aggregate', () => {
    expect(() =>
      ok([
        { key: 'g', label: 'G', type: 'group', repeatMode: 'manual', fields: [{ key: 'x', label: 'X', type: 'number' }] },
        { key: 't', label: 'T', type: 'formula', expression: '{g.x} + 1' },
      ]),
    ).toThrow(/SUM, AVG, MIN, MAX or COUNT/);
  });

  it('rejects bad syntax but allows a blank draft', () => {
    expect(() => ok([{ key: 't', label: 'T', type: 'formula', expression: '1 +' }])).toThrow(
      /formula for .* is invalid/,
    );
    expect(() => ok([{ key: 't', label: 'T', type: 'formula', expression: '' }])).not.toThrow();
  });
});
