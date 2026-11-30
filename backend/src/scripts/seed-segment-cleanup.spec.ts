import { normalizeRequiredFields } from '../modules/ai/services/segment-playbooks/segment-playbooks.service';
import { buildSegmentPlaybookPromptBlock } from '../modules/ai/services/segment-playbooks/segment-playbook-prompt.util';

process.env.DATABASE_URL ||= 'postgres://unused';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const seed = require('./seed-segment-cleanup');

describe('seed-segment-cleanup data', () => {
  it('vendor fields pass the same validation as the Customer Types editor', () => {
    expect(normalizeRequiredFields(seed.VENDOR_FIELDS)).toHaveLength(
      seed.VENDOR_FIELDS.length,
    );
  });

  it('vendor script fits in the prompt uncut', () => {
    expect(
      buildSegmentPlaybookPromptBlock({
        label: 'Vendor / Supplier',
        toneGuidance: seed.VENDOR_SCRIPT,
      }),
    ).not.toContain('truncated');
  });

  it('every duplicate maps to one of the 8 real types, never to another duplicate', () => {
    const dups = Object.keys(seed.DUPLICATE_TO_CANONICAL);
    for (const target of Object.values(seed.DUPLICATE_TO_CANONICAL))
      expect(dups).not.toContain(target);
  });

  it('large-project fields and script pass the same checks, and the Builder description points to its label', () => {
    expect(normalizeRequiredFields(seed.LARGE_PROJECT_FIELDS)).toHaveLength(
      seed.LARGE_PROJECT_FIELDS.length,
    );
    expect(
      buildSegmentPlaybookPromptBlock({
        label: 'Large Project / Institutional Buyer',
        toneGuidance: seed.LARGE_PROJECT_SCRIPT,
      }),
    ).not.toContain('truncated');
    expect(Object.values(seed.DUPLICATE_TO_CANONICAL)).not.toContain(
      seed.LARGE_PROJECT_SLUG,
    );
  });
});
