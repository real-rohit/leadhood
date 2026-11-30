/**
 * Customer file over MCP (chat brain v3 P5; docs/ai/chat-brain-v3-implementation-plan.md): read a
 * lead's customer file, buyer-mind state and deal memory; correct facts and buyer-mind fields; owner
 * import of business facts. Same rules as the REST API (CustomerFileService → MemoryService scope
 * checks). Dispatched by McpCustomerFileExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};
const FACT_ID = { factId: S('Memory fact id', { format: 'uuid' }) };

export const MCP_CUSTOMER_FILE_TOOLS: McpToolDef[] = [
  {
    name: 'get_customer_file',
    scope: 'leads.read',
    description:
      "One lead's customer file: facts by section (who they are, project, taste, shown, objections, promises, personal, last state) with source and standing (customer said / AI guess / checked), the buyer-mind state (need, taste, budget signal, decision maker, timeline, live objections, hidden concern, temperature, trust, next small yes — each stated / inferred / confirmed), the deal so far (prices quoted with dates, lots shown, validity, open promises) and the exact text the reply AI reads.",
    inputSchema: obj({ leadId: S('Lead id', { format: 'uuid' }) }, ['leadId']),
    annotations: READ,
  },
  {
    name: 'correct_customer_file_fact',
    scope: 'leads.write',
    description:
      "Fix one fact in a lead's customer file: action edit (new text, kept as a new version and marked checked), confirm (mark it checked by the team) or wrong (remove it; the reason stays on record). Optional topic moves it to another section; reviewAt sets a re-check date. Show the user the fact and the change first, and wait for yes.",
    inputSchema: obj(
      {
        leadId: S('Lead id', { format: 'uuid' }),
        ...FACT_ID,
        action: S('What to do', { enum: ['edit', 'confirm', 'wrong'] }),
        text: S('New text (action edit)'),
        topic: S('Section (optional)', {
          enum: [
            'identity',
            'project',
            'taste',
            'shown',
            'objection',
            'promise',
            'relationship',
            'state',
            'other',
          ],
        }),
        reviewAt: S('ISO date to check it again, or empty to clear (optional)'),
      },
      ['leadId', 'factId', 'action'],
    ),
    annotations: WRITE,
  },
  {
    name: 'add_customer_file_fact',
    scope: 'leads.write',
    description:
      "Add a fact to a lead's customer file as checked by the team (e.g. 'Architect is Mr Rao', 'Prefers calls after 6 pm' under personal). Show the user the text and section first.",
    inputSchema: obj(
      {
        leadId: S('Lead id', { format: 'uuid' }),
        text: S('The fact, one sentence'),
        topic: S('Section', {
          enum: [
            'identity',
            'project',
            'taste',
            'shown',
            'objection',
            'promise',
            'relationship',
            'state',
            'other',
          ],
        }),
        slotKey: S('Stable slot, e.g. relationship.call_time (optional)'),
      },
      ['leadId', 'text'],
    ),
    annotations: WRITE,
  },
  {
    name: 'correct_buyer_mind',
    scope: 'leads.write',
    description:
      "Correct one buyer-mind field of a lead: verdict confirm (optionally with a new value; it becomes 'checked by team' and the AI job never changes it) or wrong (removed, and that value is never proposed again). Show the user the field and the change first.",
    inputSchema: obj(
      {
        leadId: S('Lead id', { format: 'uuid' }),
        field: S('Field', {
          enum: [
            'need',
            'taste',
            'budgetSignal',
            'decisionMaker',
            'timeline',
            'liveObjections',
            'hiddenConcern',
            'temperature',
            'trust',
            'nextSmallYes',
          ],
        }),
        verdict: S('confirm or wrong', { enum: ['confirm', 'wrong'] }),
        value: S('New value (confirm only, optional)'),
      },
      ['leadId', 'field', 'verdict'],
    ),
    annotations: WRITE,
  },
  {
    name: 'refresh_buyer_mind',
    scope: 'leads.write',
    description:
      'Read the chat of a lead again now and update its buyer-mind state (one small AI call; needs the customer file switched on in AI memory settings). Tell the user it uses AI budget.',
    inputSchema: obj({ leadId: S('Lead id', { format: 'uuid' }) }, ['leadId']),
    annotations: WRITE,
  },
  {
    name: 'import_business_facts',
    scope: 'team.write',
    description:
      'Owner / admin: load business facts (what we sell, prices, freight, address, thresholds) as trusted facts the AI may state. file = { facts: [{ key, value, needs_owner_check }] } (the business-facts.json shape). Each key becomes slot business.<key>, so importing again replaces old values. Facts marked needs_owner_check are skipped unless includeUnchecked. Run with dryRun true first, show the user the list, and import only after yes.',
    inputSchema: obj(
      {
        file: {
          type: 'object',
          description: '{ facts: [{ key, value, needs_owner_check }] }',
        },
        dryRun: { type: 'boolean', description: 'Report only, write nothing' },
        includeUnchecked: {
          type: 'boolean',
          description:
            'Also import facts marked needs_owner_check (with a re-check date of today)',
        },
      },
      ['file'],
    ),
    annotations: WRITE,
  },
];
