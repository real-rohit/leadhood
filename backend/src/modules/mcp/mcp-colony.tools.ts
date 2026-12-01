/**
 * Colony (housing society) setup tools — same service and permission as the web Colony page.
 * Dispatched by McpColonyExecutor (mcp-colony.executor.ts). Only in orgs with the Colony module on.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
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
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({
  name,
  scope: annotations.readOnlyHint ? 'settings.read' : 'settings.write',
  description,
  inputSchema,
  annotations,
});

const ROLES =
  'resident_owner, resident_tenant, secretary, president, treasurer, collector, staff, vendor';

export const MCP_COLONY_TOOLS: McpToolDef[] = [
  tool(
    'get_colony_setup_status',
    'Colony onboarding checklist: flats, residents linked to flats, committee (secretary, treasurer), bill heads, a handler for every complaint category, WhatsApp number and UPI ID. Use it to see what is still missing.',
    obj({}),
    READ,
  ),
  tool(
    'import_colony_sheet',
    "Import flats and people from the colony's Excel / CSV (one row per person: Tower/Block, Flat, Type, Area, Opening due, Name, Phone, Role, Trade; headers are matched loosely, Hinglish roles like kirayedar / chowkidar work). Give fileData (base64 .xlsx or .csv) with fileName, or rows (a 2D array including the header row). dryRun defaults to true: it shows counts, roles, a sample and row errors. Show that to the user, then call again with dryRun=false to save.",
    obj({
      fileData: S('Base64 .xlsx or .csv'),
      fileName: S('File name, e.g. residents.xlsx'),
      rows: {
        type: 'array',
        items: { type: 'array', items: { type: 'string' } },
        description: 'Rows read from the sheet, header row first',
      },
      dryRun: {
        type: 'boolean',
        description: 'true (default) = preview only; false = save',
      },
    }),
    WRITE,
  ),
  tool(
    'list_colony_units',
    'Flats of the colony with type, area, opening due and how many people are linked. q filters by flat code (e.g. "A-2").',
    obj({ q: S('Part of a flat code') }),
    READ,
  ),
  tool(
    'import_colony_units',
    'Add or update flats (matched by tower + flat). Show the list to the user first.',
    obj(
      {
        units: {
          type: 'array',
          items: obj(
            {
              tower: S('Tower / block / wing (optional)'),
              flat: S('Flat number, e.g. 204 or B-204'),
              unitType: S('e.g. 2BHK'),
              areaSqft: N('Area in sq ft'),
              openingDue: N('What the flat owed at onboarding (₹)'),
              active: { type: 'boolean', description: 'false hides the flat' },
            },
            ['flat'],
          ),
        },
      },
      ['units'],
    ),
    WRITE,
  ),
  tool(
    'list_colony_contacts',
    `People in the colony with their flat, roles (${ROLES}) and trade. Filter by unit (flat code), role or q (name / phone).`,
    obj({
      unit: S('Flat code, e.g. A-204'),
      role: S('One role'),
      q: S('Name or phone'),
    }),
    READ,
  ),
  tool(
    'upsert_colony_contacts',
    `Add people or update them (matched by phone + flat). roles replace the person's roles: ${ROLES}. Vendors and staff usually have no flat and a trade (plumber, electrician, lift…). Show the change to the user first.`,
    obj(
      {
        contacts: {
          type: 'array',
          items: obj(
            {
              name: S('Name'),
              phone: S('Mobile number'),
              unit: S('Flat code (optional for committee, staff, vendors)'),
              roles: {
                type: 'array',
                items: { type: 'string' },
                description: 'Roles',
              },
              trade: S('Trade for vendors / staff'),
              active: {
                type: 'boolean',
                description:
                  'false removes the person from the colony (kept for history)',
              },
            },
            ['phone'],
          ),
        },
      },
      ['contacts'],
    ),
    WRITE,
  ),
  tool(
    'find_colony_contact',
    'Who is this phone number in the colony: name, flats and roles (what the colony bot sees when they message).',
    obj({ phone: S('Mobile number') }, ['phone']),
    READ,
  ),
  tool(
    'get_bill_heads',
    'What each flat is billed every cycle: name, rule (fixed / per_sqft / per_type) and amount.',
    obj({}),
    READ,
  ),
  tool(
    'set_bill_heads',
    'Replace the bill heads with this list (old ones are switched off, not deleted). rule fixed = amount per flat; per_sqft = amount × area; per_type = typeAmounts by flat type, e.g. {"2BHK": 2500, "3BHK": 3200}. Show the list to the user first.',
    obj(
      {
        billHeads: {
          type: 'array',
          items: obj(
            {
              name: S('e.g. Maintenance, Water, Parking, Sinking fund'),
              rule: { type: 'string', enum: ['fixed', 'per_sqft', 'per_type'] },
              amount: N('₹ (fixed) or ₹ per sq ft'),
              typeAmounts: {
                type: 'object',
                additionalProperties: { type: 'number' },
                description: 'Flat type → ₹ (per_type)',
              },
            },
            ['name'],
          ),
        },
      },
      ['billHeads'],
    ),
    WRITE,
  ),
  tool(
    'get_complaint_handlers',
    'Complaint categories with the primary and backup person who gets each job and how many minutes they have to reply (normal and urgent).',
    obj({}),
    READ,
  ),
  tool(
    'set_complaint_handlers',
    'Set who handles complaint categories (only the given categories change; a new category is added to the list). primary / backup = colony contact id or phone (add the person first with upsert_colony_contacts). Show the change to the user first.',
    obj(
      {
        handlers: {
          type: 'array',
          items: obj(
            {
              category: S('e.g. plumbing'),
              primary: S('Contact id or phone'),
              backup: S('Contact id or phone'),
              responseMinutes: N('Minutes to reply (default 120)'),
              urgentResponseMinutes: N('Minutes for urgent jobs (default 30)'),
            },
            ['category'],
          ),
        },
      },
      ['handlers'],
    ),
    WRITE,
  ),
  tool(
    'get_colony_settings',
    'Colony settings: billing cycle and day, due days, late fee, expense approval limit and approvers, vendor number sharing, when vendors get the resident phone, cash hold days, reminder days, quiet hours, defaulter visibility, society UPI ID, complaint categories.',
    obj({}),
    READ,
  ),
  tool(
    'set_colony_settings',
    'Change colony settings; only the keys given change. Keys: billingCycle (monthly|quarterly), billDay (1–28), dueDays, lateFee {enabled, amount}, expenseApprovalLimit, expenseApprovers (secretary|two_members), shareVendorNumbers, shareResidentPhone (after_accept|before_accept), cashHoldDays, reminderDays [days], quietHours {start, end HH:MM}, defaulterVisibility (committee|count_for_residents), upiId, complaintCategories [names]. Show the change first.',
    obj({ settings: { type: 'object', description: 'Keys to change' } }, [
      'settings',
    ]),
    WRITE,
  ),
  tool(
    'remove_colony_contact',
    'Remove a person from the colony (the web Remove on a resident / staff row): they are switched off, not deleted, and stop getting colony messages. Show the person to the user first.',
    obj({ contactId: S('Contact id from list_colony_contacts') }, [
      'contactId',
    ]),
    WRITE,
  ),
];
