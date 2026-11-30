import {
  shouldContinueExistingDeal,
  shouldSpawnReturningDeal,
} from './returning-deal.util.js';

describe('returning-deal.util', () => {
  it('never spawns Deal #N for fromMe / AI outbound', () => {
    expect(
      shouldSpawnReturningDeal({ fromMe: true, priorStageKind: 'future' }),
    ).toBe(false);
    expect(
      shouldSpawnReturningDeal({ fromMe: true, priorStageKind: 'won' }),
    ).toBe(false);
    expect(
      shouldSpawnReturningDeal({ fromMe: true, priorStageKind: 'lost' }),
    ).toBe(false);
  });

  it('does not spawn Deal #N when the prior deal is Future', () => {
    expect(
      shouldSpawnReturningDeal({ fromMe: false, priorStageKind: 'future' }),
    ).toBe(false);
    expect(
      shouldContinueExistingDeal({
        fromMe: false,
        hasPriorLead: true,
        priorStageKind: 'future',
      }),
    ).toBe(true);
  });

  it('spawns Deal #N only on customer inbound after Won/Lost', () => {
    expect(
      shouldSpawnReturningDeal({ fromMe: false, priorStageKind: 'won' }),
    ).toBe(true);
    expect(
      shouldSpawnReturningDeal({ fromMe: false, priorStageKind: 'lost' }),
    ).toBe(true);
    expect(
      shouldContinueExistingDeal({
        fromMe: false,
        hasPriorLead: true,
        priorStageKind: 'won',
      }),
    ).toBe(false);
  });

  it('keeps the thread on the existing lead when there is no prior deal to spawn from', () => {
    expect(
      shouldContinueExistingDeal({
        fromMe: true,
        hasPriorLead: true,
        priorStageKind: null,
      }),
    ).toBe(true);
    expect(
      shouldContinueExistingDeal({
        fromMe: false,
        hasPriorLead: false,
        priorStageKind: 'won',
      }),
    ).toBe(false);
  });
});
