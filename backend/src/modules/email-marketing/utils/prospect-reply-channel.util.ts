/**
 * A reply to a cold email sent to a Prospecting list: Prospecting turns the person into a lead
 * (R4, docs/ai-prospect-research-plan.md). Prospecting sets the handler at start; email
 * marketing calls it, so neither module imports the other.
 */
export interface ProspectReply {
  organizationId: string;
  prospectListId: string;
  email: string;
  campaignName: string;
  snippet: string;
}

/** Returns the lead id the reply now belongs to, or null when no prospect matched. */
type Handler = (reply: ProspectReply) => Promise<string | null>;

let handler: Handler | null = null;

export const prospectReplyChannel = {
  set(h: Handler | null) {
    handler = h;
  },
  async emit(reply: ProspectReply): Promise<string | null> {
    return handler ? handler(reply) : null;
  },
};
