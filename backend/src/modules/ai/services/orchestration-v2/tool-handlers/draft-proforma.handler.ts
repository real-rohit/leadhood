/**
 * `draft_proforma` tool (AI setting aiDraftProforma, default off): the chat AI makes a DRAFT proforma
 * invoice for the lead from catalog products, at catalog rates, and gives the lead's owner a task to
 * check and send it. The AI never sends a PI and never sets a price; a PI that is still open is reused.
 */
import type { ProformaService } from '../../../../documents/proforma.service.js';
import type { EscalationTaskService } from '../../../../tasks/escalation-task.service.js';

export interface DraftProformaDeps {
  proformas: Pick<ProformaService, 'createAiDraft'>;
  tasks: Pick<EscalationTaskService, 'createAiInitiatedTask'>;
}

export interface DraftProformaContext {
  organizationId: string;
  leadId: string;
  conversationId?: string | null;
  assignedUserId?: string | null;
  leadName?: string | null;
}

export type DraftProformaResult =
  | { success: true; message: string }
  | { success: false; error: string };

/** Hours the owner gets to check and send the draft. */
const CHECK_WITHIN_HOURS = 2;

export function parseDraftProformaArgs(json: string | undefined): {
  items: Array<{ productId: string; quantity?: number; unit?: string }>;
  note: string;
} {
  const args = JSON.parse(json || '{}');
  const items = Array.isArray(args?.items)
    ? args.items
        .filter((i: any) => i && typeof i.productId === 'string' && i.productId.trim())
        .map((i: any) => ({
          productId: i.productId.trim(),
          quantity: Number(i.quantity) > 0 ? Number(i.quantity) : undefined,
          unit: typeof i.unit === 'string' ? i.unit.trim() || undefined : undefined,
        }))
    : [];
  const note = typeof args?.note === 'string' ? args.note.trim().slice(0, 500) : '';
  return { items, note };
}

export async function executeDraftProforma(
  deps: DraftProformaDeps,
  ctx: DraftProformaContext,
  toolArgumentsJson: string | undefined,
): Promise<DraftProformaResult> {
  try {
    const { items, note } = parseDraftProformaArgs(toolArgumentsJson);
    const pi = await deps.proformas.createAiDraft(ctx.organizationId, ctx.leadId, items);
    const label = pi.number ? `PI ${pi.number}` : 'the PI';
    if (!pi.created) {
      return {
        success: true,
        message: `This customer already has ${label} (${pi.status}). Do not make another. Tell the customer our team has it and will update or send it.`,
      };
    }
    const who = ctx.leadName?.trim() || 'the customer';
    await deps.tasks.createAiInitiatedTask({
      organizationId: ctx.organizationId,
      leadId: ctx.leadId,
      conversationId: ctx.conversationId,
      assignedUserId: ctx.assignedUserId,
      title: `Check and send the draft PI to ${who}`,
      description: [
        `The AI made a draft PI from the chat (${pi.currency} ${pi.grandTotal}, catalog rates). Check items, quantity and rates, then send it from Proformas.`,
        note ? `AI note: ${note}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      dueAt: new Date(Date.now() + CHECK_WITHIN_HOURS * 3_600_000),
    });
    return {
      success: true,
      message:
        'Draft PI made for the team to check. Tell the customer our team will check it and send the PI shortly. Do not say it was sent, and do not give a total.',
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'draft_proforma failed' };
  }
}
