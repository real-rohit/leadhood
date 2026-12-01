import type { BrainV3TurnContext } from './brain-v3.service.js';

/** Token for the reply-path hook (BrainV3Service provides it in AiModule). */
export const BRAIN_V3_TURN = Symbol('BRAIN_V3_TURN');

export interface BrainV3TurnPort {
  handleTurn(ctx: BrainV3TurnContext): Promise<{ handled: boolean }>;
}

/**
 * The one call AiAgentService makes. Resolves the v3 service lazily (no constructor change, no
 * import cycle) and returns true only when v3 answered this turn in live mode. Missing service,
 * flag off or any error → false, and the old path runs exactly as before.
 */
export async function brainV3Handles(
  moduleRef:
    { get: (token: any, opts?: { strict: boolean }) => any } | undefined,
  ctx: BrainV3TurnContext,
): Promise<boolean> {
  if (!moduleRef) return false;
  try {
    const port = moduleRef.get(BRAIN_V3_TURN, { strict: false }) as
      BrainV3TurnPort | undefined;
    if (!port) return false;
    return (await port.handleTurn(ctx))?.handled === true;
  } catch {
    return false;
  }
}
