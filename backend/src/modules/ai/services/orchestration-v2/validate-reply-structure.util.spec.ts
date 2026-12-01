import { validateReplyStructure } from './validate-reply-structure.util.js';

describe('validateReplyStructure', () => {
  it('accepts a normal reply', () => {
    expect(validateReplyStructure('Sure, we have that in stock. Would you like a sample?')).toEqual({
      valid: true,
    });
  });

  it('rejects an empty reply', () => {
    expect(validateReplyStructure('')).toEqual({
      valid: false,
      reason: expect.stringContaining('empty'),
    });
  });

  it('rejects a whitespace-only reply', () => {
    expect(validateReplyStructure('   \n\t ')).toEqual({
      valid: false,
      reason: expect.stringContaining('empty'),
    });
  });

  it('rejects a literal error artifact', () => {
    expect(validateReplyStructure('undefined').valid).toBe(false);
    expect(validateReplyStructure('null').valid).toBe(false);
    expect(validateReplyStructure('[object Object]').valid).toBe(false);
  });

  it('rejects an unresolved template placeholder', () => {
    const result = validateReplyStructure('Hi {{customerName}}, thanks for reaching out!');
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('placeholder');
  });

  it('does not false-positive on legitimate curly braces in normal text', () => {
    expect(validateReplyStructure('The size is 10x10 {approx}').valid).toBe(true);
  });
});
