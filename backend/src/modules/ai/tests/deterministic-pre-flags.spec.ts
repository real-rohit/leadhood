import { DeterministicPreFlagsService } from '../services/escalation-arbiter/deterministic-pre-flags.service.js';

describe('DeterministicPreFlagsService', () => {
  const service = new DeterministicPreFlagsService();

  it('flags ENUM_MISMATCH when customer said marble but field is Undecided', () => {
    const flags = service.computePreFlags({
      leadState: {
        extractedData: {
          productTypeInterest: 'Undecided',
          property_type: '2300 sqft marbles',
        },
      },
      customerMessages: ['Hello sir I need 2300 fit marbles'],
    });

    expect(flags.some((f) => f.code === 'ENUM_MISMATCH')).toBe(true);
  });

  it('flags DUPLICATE_HOLDING_MSG when last outbound was holding', () => {
    const flags = service.computePreFlags({
      leadState: { extractedData: {} },
      customerMessages: [],
      lastOutboundIsHolding: true,
    });

    expect(flags.some((f) => f.code === 'DUPLICATE_HOLDING_MSG')).toBe(true);
  });

  it('returns no flags for a clean state', () => {
    const flags = service.computePreFlags({
      leadState: { extractedData: { productTypeInterest: 'Marble' } },
      customerMessages: ['need marble'],
    });

    expect(flags).toEqual([]);
  });
});
