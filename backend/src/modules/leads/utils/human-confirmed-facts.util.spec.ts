import {
  getHumanConfirmedFacts,
  isFactHumanConfirmed,
  stripAiPayloadOfHumanConfirmed,
  restoreHumanConfirmedFacts,
  buildHumanConfirmedFactsPatch,
  HUMAN_CONFIRMED_FACTS_KEY,
} from './human-confirmed-facts.util.js';

describe('human-confirmed-facts.util', () => {
  it('strips AI payload keys locked by human', () => {
    const extracted = {
      contact_name: 'Nilesh',
      [HUMAN_CONFIRMED_FACTS_KEY]: ['contact_name'],
    };
    const stripped = stripAiPayloadOfHumanConfirmed(extracted, {
      contact_name: 'Priyanka',
      location: 'Jaipur',
    });
    expect(stripped.contact_name).toBeUndefined();
    expect(stripped.location).toBe('Jaipur');
  });

  it('treats aliases as confirmed when canonical is locked', () => {
    const extracted = {
      contact_name: 'Nilesh',
      [HUMAN_CONFIRMED_FACTS_KEY]: ['contact_name'],
    };
    expect(isFactHumanConfirmed(extracted, 'customerName')).toBe(true);
    expect(
      stripAiPayloadOfHumanConfirmed(extracted, { customerName: 'Priyanka' })
        .customerName,
    ).toBeUndefined();
  });

  it('restores locked values after AI merge', () => {
    const previous = {
      budget: '50000',
      budget_confidence: 1,
      [HUMAN_CONFIRMED_FACTS_KEY]: ['budget'],
    };
    const merged = restoreHumanConfirmedFacts(previous, {
      budget: '999',
      budget_confidence: 0.2,
      location: 'Delhi',
    });
    expect(merged.budget).toBe('50000');
    expect(merged.budget_confidence).toBe(1);
    expect(merged.location).toBe('Delhi');
    expect(getHumanConfirmedFacts(merged).has('budget')).toBe(true);
  });

  it('builds patch marking facts as human-confirmed', () => {
    const patch = buildHumanConfirmedFactsPatch(
      {},
      { location: 'Kishangarh', budget: '2L' },
      'user-1',
    );
    expect(patch.location).toBe('Kishangarh');
    expect(patch.location_confidence).toBe(1);
    expect(patch.budget).toBe('2L');
    expect(getHumanConfirmedFacts(patch).has('location')).toBe(true);
    expect(patch.human_confirmed_by).toBe('user-1');
  });

  it('clears a fact and removes confirmation', () => {
    const patch = buildHumanConfirmedFactsPatch(
      { [HUMAN_CONFIRMED_FACTS_KEY]: ['timeline'], timeline: 'ASAP' },
      { timeline: null },
    );
    expect(patch.timeline).toBeNull();
    expect(getHumanConfirmedFacts(patch).has('timeline')).toBe(false);
  });
});
