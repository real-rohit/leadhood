import {
  displayLength,
  lengthInText,
  lengthMm,
  normaliseThicknessInText,
  parseLength,
  resolveLengthUnitRule,
  resolveUnitSettings,
} from './length-units.util.js';

/** A catalogue that writes "18" for 18 mm and "2" for 2 cm (the owner sets this once). */
const MIXED = resolveLengthUnitRule({ defaultUnit: 'mm', smallBelow: 5, smallUnit: 'cm' });
const CM = resolveLengthUnitRule({ defaultUnit: 'cm' });
const NONE = resolveLengthUnitRule(undefined);

describe('F4 length units', () => {
  it('reads written units in English, Hindi and Hinglish', () => {
    expect(lengthMm('18 mm')).toBe(18);
    expect(lengthMm('2cm')).toBe(20);
    expect(lengthMm('3/4 inch')).toBe(19);
    expect(lengthMm('17-18mm')).toBe(18);
    expect(lengthMm('2 सेमी')).toBe(20);
    expect(lengthMm('18 मिमी')).toBe(18);
    expect(lengthMm('1 1/2 inch')).toBe(38.1);
  });

  it('a bare number takes the business default, never a guess', () => {
    expect(lengthMm('2', CM)).toBe(20);
    expect(lengthMm('18', MIXED)).toBe(18);
    expect(lengthMm('2', MIXED)).toBe(20);
    expect(lengthMm('2', NONE)).toBeNull();
    expect(parseLength('2', NONE)?.unit).toBeNull();
  });

  it('2 with default cm equals 20 mm, 2 cm and about 3/4 inch', () => {
    const two = lengthMm('2', CM)!;
    expect(two).toBe(lengthMm('20 mm'));
    expect(two).toBe(lengthMm('2 cm'));
    expect(Math.abs(two - lengthMm('3/4 inch')!)).toBeLessThan(1.3);
  });

  it('shows the unit to the AI, or says it is not stated', () => {
    expect(displayLength('2', CM)).toBe('2 cm (20 mm)');
    expect(displayLength('18', MIXED)).toBe('18 mm');
    expect(displayLength('3/4 inch')).toBe('3/4 inch (19 mm)');
    expect(displayLength('2', NONE)).toBe('2 (unit not stated)');
  });

  it('rewrites thickness lines of a product text', () => {
    expect(normaliseThicknessInText('Finish: Polished\nThickness: 2\nSlabs: 12', MIXED)).toBe(
      'Finish: Polished\nThickness: 2 cm (20 mm)\nSlabs: 12',
    );
    expect(normaliseThicknessInText('Thickness: 18 mm', MIXED)).toBe('Thickness: 18 mm');
    expect(normaliseThicknessInText('मोटाई: 2', CM)).toBe('मोटाई: 2 cm (20 mm)');
    expect(normaliseThicknessInText('Thickness: 2', NONE)).toBe('Thickness: 2 (unit not stated)');
  });

  it('matches a size in any unit (the stock check)', () => {
    const facts = normaliseThicknessInText('Thickness: 2', CM);
    expect(lengthInText(20, 'mm', facts)).toBe(true);
    expect(lengthInText(2, 'cm', facts)).toBe(true);
    expect(lengthInText(0.75, 'inch', facts)).toBe(true);
    expect(lengthInText(18, 'mm', facts)).toBe(false);
    // A sofa business: cushion thickness in inches.
    expect(lengthInText(4, 'inch', 'Cushion thickness: 4 inch (101.6 mm)')).toBe(true);
    expect(lengthInText(10.16, 'cm', 'Cushion thickness: 4 inch')).toBe(true);
  });

  it('drops bad settings', () => {
    expect(resolveUnitSettings({ thickness: { defaultUnit: 'km', smallBelow: -2, smallUnit: 'cm' } })).toEqual({
      thickness: { defaultUnit: null, smallBelow: null, smallUnit: null },
    });
  });
});
