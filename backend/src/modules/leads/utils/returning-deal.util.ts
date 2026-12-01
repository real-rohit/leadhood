export type ClosedDealStageKind = 'open' | 'won' | 'lost' | 'future' | null;

/**
 * Deal #N (returning customer) is only for a real customer inbound after
 * Won/Lost. AI/agent outbound (fromMe) and Future/nurture must stay on the
 * same lead — spawning a sibling deal duplicates tasks and confuses agents.
 */
export function shouldSpawnReturningDeal(params: {
  fromMe: boolean;
  priorStageKind?: ClosedDealStageKind;
}): boolean {
  if (params.fromMe) return false;
  return params.priorStageKind === 'won' || params.priorStageKind === 'lost';
}

export function shouldContinueExistingDeal(params: {
  fromMe: boolean;
  hasPriorLead: boolean;
  priorStageKind?: ClosedDealStageKind;
}): boolean {
  if (!params.hasPriorLead) return false;
  return !shouldSpawnReturningDeal({
    fromMe: params.fromMe,
    priorStageKind: params.priorStageKind,
  });
}
