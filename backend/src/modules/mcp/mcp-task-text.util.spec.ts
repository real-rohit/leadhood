import { sanitizeMcpTaskText } from './mcp-task-text.util.js';

describe('sanitizeMcpTaskText', () => {
  it('keeps a clean human instruction', () => {
    expect(
      sanitizeMcpTaskText('Confirm budget and buying date for Italian marble', 2000),
    ).toBe('Confirm budget and buying date for Italian marble');
  });

  it('strips Source UUID and Idempotency junk', () => {
    const raw =
      'Source bcbb83d6-388a-4a88-9eb3-261aeeb0b86b: confirm application, colour/pattern, budget and exact buying date for 2000–3000 sq.ft Italian Marble home project in Indore. Idempotency: bcbb83d6-388a-4a88-9eb3-261aeeb0b86b:lead_action';
    expect(sanitizeMcpTaskText(raw, 2000)).toBe(
      'Confirm application, colour/pattern, budget and exact buying date for 2000–3000 sq.ft Italian Marble home project in Indore.',
    );
  });

  it('returns empty when only machine text remains', () => {
    expect(
      sanitizeMcpTaskText(
        'Idempotency: 21a7cdcc-d947-43c3-ab57-1b1935f5a0ab:lead_action',
        2000,
      ),
    ).toBe('');
  });
});
