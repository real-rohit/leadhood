/**
 * Shared Phase 3A note → AI bridge.
 * Writes runtimeContext.adminHints.agent_note so the next AI turn sees agent context.
 */
export async function bridgeAgentNoteToAdminHints(
  runtimeStateService: {
    loadRuntimeState: (leadId: string) => Promise<{ leadState: any }>;
    saveLeadState: (leadId: string, leadState: any) => Promise<unknown>;
  },
  leadId: string,
  content: string,
): Promise<void> {
  const trimmed = content?.trim();
  if (!trimmed || !leadId) return;

  const { leadState } = await runtimeStateService.loadRuntimeState(leadId);
  if (!leadState) return;

  if (!leadState.runtimeContext) {
    leadState.runtimeContext = {};
  }
  if (!leadState.runtimeContext.adminHints) {
    leadState.runtimeContext.adminHints = {};
  }
  const stamp = new Date().toISOString();
  leadState.runtimeContext.adminHints.agent_note = `[${stamp}] ${trimmed}`;
  await runtimeStateService.saveLeadState(leadId, leadState);
}
