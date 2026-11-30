/**
 * [CURRENT STAGE] block for the reply prompt (§10bc). The lead's pipeline stage and what the owner
 * wants the AI to do there (lead_stages.ai_instructions) — e.g. the closing steps for a
 * "Negotiation" stage. Replaces the retired process engine's closing mode / goal context.
 */
export const MAX_STAGE_INSTRUCTIONS_CHARS = 4000;

export function buildStagePromptBlock(
  stage: { name?: string | null; aiInstructions?: string | null } | null | undefined,
): string {
  const name = (stage?.name || '').trim();
  if (!name) return '';
  const instructions = (stage?.aiInstructions || '').trim().slice(0, MAX_STAGE_INSTRUCTIONS_CHARS);
  return instructions
    ? `[CURRENT STAGE: ${name}]\nWhat to do in this stage:\n${instructions}\n`
    : `[CURRENT STAGE: ${name}]\n`;
}
