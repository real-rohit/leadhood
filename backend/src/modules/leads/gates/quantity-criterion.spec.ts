import { checkStageExitCriteria } from './propose-stage-change.gate.js';
import {
  buildLeadProfile,
  profileAsFacts,
} from '../utils/lead-profile.util.js';

/** §10bs: "Quantity (sqft) known" is met whether the AI, the Meta form or an agent recorded it. */
describe('quantity_sqft stage criterion', () => {
  const criteria = [
    { key: 'quantity_sqft', label: 'Quantity needed (sqft) known' },
  ];
  const check = (stores: Parameters<typeof buildLeadProfile>[0]) =>
    checkStageExitCriteria(criteria, profileAsFacts(buildLeadProfile(stores)))
      .allowed;

  it('blocks while quantity is unknown', () => {
    expect(check({ facts: { timeline: 'next month' } })).toBe(false);
  });
  it('passes with the standard key (form answer / AI)', () => {
    expect(check({ facts: { quantity_sqft: '2000–3000 sq.ft' } })).toBe(true);
  });
  it('passes with an older AI key', () => {
    expect(check({ facts: { requiredSqft: '1500' } })).toBe(true);
  });
  it('passes with an agent correction stored in extractedData', () => {
    expect(check({ extractedData: { quantity_sqft: '2500' } })).toBe(true);
  });
});
