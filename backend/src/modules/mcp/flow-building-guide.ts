/**
 * How an owner's AI builds and runs a business flow (forms + chains) over MCP.
 * Returned by get_flow_building_guide. English: the AI reads it.
 */
export const FLOW_BUILDING_GUIDE: { area: string; text: string }[] = [
  {
    area: 'Overview',
    text: `A flow is FORMS (what people fill) + a CHAIN (the steps an item goes through, who does each, and when it is done).
Nothing in Leadhood is made for one business: orders, complaints, production and approvals are all built from the same pieces.
Fastest way: describe the whole flow as ONE blueprint JSON, then preview_flow_blueprint → fix problems → show the owner → apply_flow_blueprint.
Ready-made flows: list_chain_starters, then get_chain_starter_blueprint gives one as a blueprint you can change and apply.`,
  },
  {
    area: 'Pieces',
    text: `Form fields: text, number, integer, phone, boolean, date, datetime, select/multiselect (options), textarea, file, assignee (a team member), group (fields inside), grid, subform, heading/description/divider (layout only).
- autonumber: running number on submit. { autoNumber: { prefix: "ORD-", pad: 4 } }
- lookup: links an entry to another record. To a form: referenceFormId "@ref". To built-in records: referenceKind "lead" (customers), "vendor" or "stock_item".
- rollup: a total over entries of ANOTHER form that link to this entry. { rollup: { formId: "@lots", linkKey: "order", op: "sum"|"count"|"latest"|"min"|"max", valueKey: "qty", filter?: { field, op: "eq", value } } }. The other form must have a lookup field linkKey pointing back at this form.
- formula: { expression: "{qty} - {sent}" } using keys of the same form.
Chain: startFormRef (each entry of it is one item), subjectKeyField (its number/name), infoFields and boardColumns (start-form keys shown on the Records board).
Step: key, name, formRef (the form filled to finish it), next (step key, "@end" closes, "@stop" stops) or nextRules [{ when: { field, op, value } | null, go }].
- people: assigneeMode "anyone" | "load" | "fixed" + assigneeUserIds (list_members); slaHours; proof "form" | "photo" | "none".
- gate ("done when"): { on: true, all: [{ field: "delivered", op: "gte", valueField: "qty" }] } — the step stays open until the start-form answers (rollups included) meet it. Use it for partial work: dispatch many times until all is sent.
- verify: { on: true, roles: ["owner"], userIds: [], notSameAsStepKey: "advance_proof" } — only these people may fill it, never who filled the proof.
childChains on a chain: [{ formRef: "@lots", chainRef: "@lot_check" }] starts the other chain once for EACH linked entry (e.g. sample approval per vendor lot).
Start rule: when the start form is also filled from other places (stock entries, a "+ new" from another form), set update_chain startFromFormIds: [<arrival form id>] so only entries filled inside that form start the chain; the rest stay as records only.
Form ownerFieldKey: an assignee field; salespeople then see only their own records.
Lists that many forms pick from (stone quality, factory, machine, party): keep them in a master (set_ops_form_master, save_ops_master_item), not as dropdown options copied into each form; forms pick with a lookup (referenceFormId = the master, pullAnswerFromKey = its name question) and copy details with lookupFillMap.`
  },
  {
    area: 'Blueprint shape',
    text: `{
  "name": "Service complaints",
  "description": "...",
  "forms": [
    { "ref": "@complaint", "name": "Complaint", "description": "...", "fields": [
      { "key": "no", "label": "Complaint no", "type": "autonumber", "autoNumber": { "prefix": "CMP-", "pad": 4 } },
      { "key": "customer", "label": "Customer", "type": "lookup", "referenceKind": "lead", "required": true },
      { "key": "issue", "label": "Issue", "type": "textarea", "required": true },
      { "key": "visits", "label": "Visits", "type": "rollup", "rollup": { "formId": "@visit", "linkKey": "complaint", "op": "count" } }
    ]},
    { "ref": "@visit", "name": "Visit", "description": "...", "fields": [
      { "key": "complaint", "label": "Complaint", "type": "lookup", "referenceFormId": "@complaint", "required": true },
      { "key": "result", "label": "Result", "type": "select", "options": ["Fixed", "Not fixed"] }
    ]}
  ],
  "chains": [
    { "ref": "@complaints", "name": "Complaints", "startFormRef": "@complaint", "subjectKeyField": "no", "subjectLabel": "Complaint",
      "infoFields": ["customer"], "boardColumns": ["customer", "visits"], "childChains": [],
      "steps": [
        { "key": "visit", "name": "Visit and fix", "formRef": "@visit", "instructions": "Visit the customer and fill the result.",
          "nextRules": [ { "when": { "field": "result", "op": "eq", "value": "Fixed" }, "go": "@end" }, { "when": null, "go": "visit" } ] }
      ] }
  ]
}
Refs start with @. Keys are lower_case. Every reference is checked by preview_flow_blueprint, which lists each problem with its fix.`,
  },
  {
    area: 'Safe way to work',
    text: `1. Ask the owner how the work runs today: who fills what, what must be checked, when an item is finished.
2. Write the blueprint, run preview_flow_blueprint, fix every problem, and SHOW the owner what will be made.
3. apply_flow_blueprint with confirm=true only after the owner agrees. Forms are published; chains stay OFF.
4. get_chain_health on each new chain; set people (update_process_step) and turn it on (update_chain active=true) once the owner checks.
5. Wrong? undo_flow_blueprint with the ids from apply removes it while nothing has been filled.
Later changes: update_ops_form, update_process_step, add_process_step, update_chain. Run their preview / dryRun first when the chain already has items. Watch work on the Records board: get_chain_records, get_chain_record.`,
  },
  {
    area: 'Forms on any task',
    text: `A form is not only for chain steps. Any work can carry one, and its Done is filling that form:
- a delegation: create_delegation tasks [{..., formId, formPrefill}] or update_delegation {taskId, formId};
- a checklist: save_checklist {..., formId, formPrefill} — every day's task carries the form;
- a plan card: save_plan_entry kind "form" with payload.formId — each person gets a task with that form on the day.
formPrefill = {questionKey: answer} the form opens with; those answers stay locked for the doer (e.g. a lookup to the order this work is about).
The doer sees one clean screen everywhere (chain step, task, checklist, button, missing info): the item card, only the questions to fill with "Fill these (n of m)", one Done button and a "Problem?" choice.
The item card of a chain step shows the chain's infoFields plus what the step form's lookup to the item showed; that lookup and the answers it copies are hidden from the form and sent as filled, so a worker cannot pick another item by mistake.`,
  },
  {
    area: 'Buttons',
    text: `Owner buttons put a flow in people's hands: any button, on any screen, doing real work. All set by the owner, nothing fixed.
Where (places, many allowed): tasks (Tasks page top), home (dashboard / app home), records (records board; chainId = one chain), task (inside an open task; chainId / stepKey), lead (lead page), chat (inbox chat), menu (side menu).
What (1-3 actions, in order): open_form (with prefill), start_chain (opens the chain start form), quick_entry (one tap saves an entry, no form screen; on a start form the chain starts), open_page (leads, lead, tasks, task, chat, form, product, records, dashboard), open_link, give_task (to a fixed person or one the presser picks), notify (people in the app / WhatsApp, or a WhatsApp group).
Who: everyone, roles, people or teams. Values may use {{tokens}}: {{today}} {{now}} {{me}}; on a record / task {{record.<start form key>}} {{record.number}}; on a lead / chat {{lead.name}} {{lead.phone}}.
Examples:
- "+ Naya order" on tasks for sales: start_chain {chainId: <orders chain>}.
- "Gaadi aayi" on tasks for the gate man: quick_entry {formId: <arrival form>, answers: {arrived_at: "{{now}}", by: "{{me}}"}} then notify {whatsappGroupId: <dispatch group>, text: "Gaadi aayi {{time}}"}.
- "Aaj ka dispatch" on home for managers: open_page {page: "records", filters: {chainId: <dispatch chain>}}.
- "Kaam do" on lead for managers: give_task {title: "Call {{lead.name}}", dueInHours: 4} (presser picks the person).
- "Sample bhejo" inside the task of step "approval": open_form {formId: <sample form>, prefill: {order: "{{record.id}}"}}.
Work: list_action_buttons → preview_action_button (show the owner what it looks like, where, who sees it, what a press does) → save_action_button. press_action_button runs one for the caller; delete_action_button removes one.`,
  },
];

export function flowGuideText(area?: string): string {
  const parts = area
    ? FLOW_BUILDING_GUIDE.filter((p) => p.area.toLowerCase() === area.trim().toLowerCase())
    : FLOW_BUILDING_GUIDE;
  const use = parts.length ? parts : FLOW_BUILDING_GUIDE;
  return use.map((p) => `## ${p.area}\n${p.text}`).join('\n\n');
}

/** MCP prompts (prompts/list): ready requests the owner can pick in their AI client. */
export const MCP_FLOW_PROMPTS: {
  name: string;
  description: string;
  arguments: { name: string; description: string; required: boolean }[];
  text: (a: Record<string, string>) => string;
}[] = [
  {
    name: 'build_flow',
    description: 'Build a business flow (forms + chain) from a plain description',
    arguments: [{ name: 'description', description: 'How the work runs today', required: true }],
    text: (a) =>
      `Build this flow in Leadhood: ${a.description ?? '<how the work runs>'}\n` +
      'Read get_flow_building_guide first. Ask me what is unclear (who does each step, what must be checked, when it is finished). ' +
      'Write one blueprint, run preview_flow_blueprint and fix every problem, then show me the forms and steps before you apply_flow_blueprint.',
  },
  {
    name: 'adapt_starter',
    description: 'Start from a ready flow and change it to fit',
    arguments: [{ name: 'changes', description: 'What should be different', required: false }],
    text: (a) =>
      'Show me list_chain_starters. For the one I pick, get_chain_starter_blueprint, change it like this: ' +
      `${a.changes ?? '<changes>'}. Preview it, show me what will be made, and apply only after I agree.`,
  },
  {
    name: 'check_flow',
    description: 'Check a flow and fix what is broken',
    arguments: [{ name: 'chain', description: 'Chain name', required: false }],
    text: (a) =>
      `Run get_chain_health on ${a.chain ?? 'all my chains'} and get_task_engine_setup. Explain each problem in plain words and the fix; change nothing until I say yes.`,
  },
];
