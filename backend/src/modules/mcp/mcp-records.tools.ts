/**
 * Chain records board, built-in record lookups, stock held for records and
 * copyable starters. Dispatched by McpRecordsExecutor (mcp-records.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (description: string) => ({
  type: 'array',
  description,
  items: { type: 'string' },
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
const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_RECORDS_TOOLS: McpToolDef[] = [
  tool(
    'get_chain_records',
    'operations.read',
    'Records board of one chain (any chain, e.g. orders): one row per item with the chain\'s board columns (start-form answers, rollup totals), current step, doer, pendingSince, dueAt and nextAction (next step + its people); steps[] = how many items wait at each step. Filters: q (search number or any answer), stepKey, status (running default | done | stopped | all), doerId, limit, offset. Agents get only their own records. Blank values are null (say "Not available").',
    obj(
      {
        templateId: S('Chain UUID (get_task_engine_setup / list chains)'),
        q: S('Search text'),
        stepKey: S('Only items now at this step'),
        status: S('running | done | stopped | all'),
        doerId: S('Only items whose open task is with this user'),
        limit: N('Rows (default 50, max 200)'),
        offset: N('Skip rows'),
      },
      ['templateId'],
    ),
    READ,
  ),
  tool(
    'get_chain_record',
    'operations.read',
    'One record page: its start-form answers, every linked entry of any form (sourcing lots, dispatches, files), step history, the current step\'s "done when" conditions with met true/false, child chains and linked records of other chains, and stock held for it. Use the row id from get_chain_records.',
    obj({ instanceId: S('Record (chain item) id') }, ['instanceId']),
    READ,
  ),
  tool(
    'list_record_lookup_options',
    'operations.read',
    "Choices for a lookup question that picks built-in records (referenceKind vendor | lead | stock_item): id + label. Submit the id as that question's answer with submit_ops_form.",
    obj({ kind: S('vendor | lead | stock_item'), q: S('Search text') }, [
      'kind',
    ]),
    READ,
  ),
  tool(
    'get_free_stock',
    'operations.read',
    'Per stock item: onHand, held (reserved for records such as orders) and free = onHand − held. Use before promising stock on an order.',
    obj({ itemIds: A('Only these stock item UUIDs (default all)') }),
    READ,
  ),
  tool(
    'list_stock_holds',
    'operations.read',
    'Stock held for one record (an order entry): item, qty, status (reserved | released | used).',
    obj(
      {
        recordSubmissionId: S(
          "The record's start-form entry id (record.id from get_chain_record)",
        ),
      },
      ['recordSubmissionId'],
    ),
    READ,
  ),
  tool(
    'hold_stock_for_record',
    'operations.write',
    "Hold (reserve) qty of a stock item for a record so other orders cannot promise it. Refused when more than the free qty. Held stock is let go when the record's chain ends (done = used, stopped = released) or with release_stock_hold. Show the owner item, qty and record first; send confirm=true to save.",
    obj(
      {
        itemId: S('Stock item UUID'),
        recordSubmissionId: S('Record entry id'),
        qty: N("Quantity in the item's unit"),
        note: S('Optional note'),
        confirm: B('true after the owner agreed'),
      },
      ['itemId', 'recordSubmissionId', 'qty'],
    ),
    WRITE,
  ),
  tool(
    'release_stock_hold',
    'operations.write',
    'Let go of held stock: reason dispatched (marks it used) | cancelled | manual. Owner/admin only. Confirm with the owner, then confirm=true.',
    obj(
      {
        reservationId: S('Hold id from list_stock_holds'),
        reason: S('dispatched | cancelled | manual'),
        confirm: B('true after the owner agreed'),
      },
      ['reservationId'],
    ),
    WRITE,
  ),
  tool(
    'list_chain_starters',
    'operations.read',
    'Copyable starters: ready forms + chains made only of generic pieces (e.g. Order to Dispatch: order with autonumber and rollups, sourcing lots with a child sample-approval chain, advance proof + verify step, partial dispatch with "done when", delivery close).',
    obj({}),
    READ,
  ),
  tool(
    'install_chain_starter',
    'operations.write',
    'Install a starter. apply=false (default) shows the forms and chains it would make and any name clashes; apply=true makes them (forms published, chains OFF until the owner checks people and turns them on with update_chain active=true). suffix (e.g. " (copy)") installs next to existing names. Owner/admin only. Always preview first and ask.',
    obj(
      {
        key: S('Starter key from list_chain_starters'),
        apply: B('false = preview, true = install'),
        suffix: S('Added to every name'),
      },
      ['key'],
    ),
    WRITE,
  ),
  tool(
    'get_flow_building_guide',
    'operations.read',
    'START HERE to build or change a business flow (orders, complaints, production, approvals…): the pieces (form fields incl. autonumber, lookup to customers/vendors/stock, rollup, formula; chain steps, people, "done when" gate, verify, child chain per entry), the one-call blueprint shape with an example, and the safe order to work in. Optional area: Overview | Pieces | Blueprint shape | Safe way to work.',
    obj({ area: S('Optional section name') }),
    READ,
  ),
  tool(
    'get_chain_starter_blueprint',
    'operations.read',
    'A starter (key from list_chain_starters) as an editable blueprint JSON. Change names, fields, steps or people to fit the owner, then preview_flow_blueprint and apply_flow_blueprint.',
    obj({ key: S('Starter key') }, ['key']),
    READ,
  ),
  tool(
    'preview_flow_blueprint',
    'operations.read',
    'Check a whole flow (forms + chains) in one call without making anything: every problem with its fix (bad refs, lookup/rollup/formula/gate on missing fields, verify with nobody, unknown next step), name clashes, and what would be made. See get_flow_building_guide for the shape.',
    obj({ blueprint: { type: 'object', description: 'Flow blueprint: { name, description, forms: [...], chains: [...] }' }, suffix: S('Added to every name, e.g. " (copy)"') }, ['blueprint']),
    READ,
  ),
  tool(
    'apply_flow_blueprint',
    'operations.write',
    'Make the whole flow in one call: forms published, chains OFF until the owner checks people and turns them on. All or nothing. Preview first, show the owner, then confirm=true. Returns formIds and chainIds (keep them for undo_flow_blueprint). Owner/admin only.',
    obj({ blueprint: { type: 'object', description: 'Same blueprint as the preview' }, suffix: S('Added to every name'), confirm: B('true after the owner agreed') }, ['blueprint']),
    WRITE,
  ),
  tool(
    'undo_flow_blueprint',
    'operations.write',
    'Remove a flow made by apply_flow_blueprint or install_chain_starter (its formIds and chainIds), only while no entry or item exists in it. Without confirm it shows what would go. Owner/admin only.',
    obj({ formIds: A('Form ids from apply'), chainIds: A('Chain ids from apply'), confirm: B('true after the owner agreed') }),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  ),
];
