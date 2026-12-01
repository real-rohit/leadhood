/**
 * Task Engine (factory FMS) tools — docs/task-engine-plan.md §8b.
 * Dispatched by McpTaskEngineExecutor (mcp-task-engine.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LIST_MERGE_SCHEMA } from './mcp-list-merge.util.js';
import { APP_LANGUAGES } from '../../shared/i18n/app-languages.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (
  description: string,
  items: Record<string, unknown> = { type: 'string' },
) => ({
  type: 'array',
  description,
  items,
});
const O = (description: string) => ({
  type: 'object',
  description,
  additionalProperties: true,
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

const RULE = obj(
  {
    when: {
      type: ['object', 'null'],
      description:
        'null = default rule (always add one last). {formId} = this form was submitted. {field, op, value} = an answer on the submitted form (op eq | in | neq | truthy | falsy; formId optional on a two-form step).',
      properties: {
        formId: S('Ops form UUID'),
        field: S('Question key on that form'),
        op: S('eq | in | neq | truthy | falsy'),
        value: { description: 'Answer (string) or list of answers for op=in' },
      },
    },
    go: S(
      'Next step key, or "@end" (chain done, block sold) or "@stop" (chain halts, e.g. went to another factory)',
    ),
  },
  ['when', 'go'],
);

const DECISION = {
  type: ['object', 'null'],
  description:
    'Decision at this step — a chosen person picks the next step instead of the rules (null = off). The rules still mark one choice as Suggested.',
  properties: {
    on: B('true = decision on'),
    mode: S(
      'after_form (default: worker fills the form, then the decider picks) | instead_of_form (no form; the decision is the work)',
    ),
    deciderUserIds: A('Who decides (user UUIDs); empty = the step people'),
    options: A(
      'Step keys (and "@end" / "@stop") the decider may pick; empty = every active step + @end',
    ),
    slaHours: {
      type: ['number', 'null'],
      description: 'Hours to decide (default 4); null = no deadline',
    },
    autoAfterHours: {
      type: ['number', 'null'],
      description:
        'Take the Suggested step after this many hours; null (default) = never — the late ladder escalates instead',
    },
    allowBackward: B('May send back to an earlier step (rework); default true'),
  },
};
const PLANNING = {
  type: ['object', 'null'],
  description:
    'Plan before the next step starts (null = off). After this step\'s form the item waits in a "to be planned" list — no task, no deadline, nobody told — until a planner picks the next step, the day and optionally who (plan_items). For work whose timing is decided later (e.g. blocks in gantry stock waiting for a cutting plan).',
  properties: {
    on: B('true = planning on'),
    mode: S(
      'after_form (default: the step form is filled, then the item waits) | instead_of_form (the item waits as soon as it reaches the step — nobody gets a task for it; planning replaces the form, e.g. blocks in gantry stock; the form still moves it on if someone fills it)',
    ),
    plannerUserIds: A(
      'Who plans (user UUIDs); empty = the step people. Owner / admin / manager can always plan.',
    ),
    options: A(
      'Next step keys (and "@end" / "@stop") the planner may pick; empty = every other active step + @end',
    ),
    pickPerson: B(
      'Planner may choose who does the next step (default true; else the step people)',
    ),
    shifts: A(
      'Shift names offered when planning (e.g. ["Day","Night"]); empty = no shift',
    ),
    remindAfterDays: {
      type: ['number', 'null'],
      description:
        'Remind the planners once a day when an item waits this many days; null = never',
    },
  },
};
const APPLY = O(
  'Owner choices per effect from dryRun: {deadline: new_only|open_too, form_removed: keep_old|remaining_only, people_removed: hand_over|leave, step_off: finish_here|<stepId>}. Left out = the default choice.',
);

export const MCP_TASK_ENGINE_TOOLS: McpToolDef[] = [
  // ── Read ───────────────────────────────────────────────────────────────────────────────────────
  tool(
    'get_task_engine_setup',
    'operations.read',
    'Task Engine — CALL FIRST before changing anything. Returns every chain the owner made (templateId, name, on/off, start form, itemNumberField, groupIds, unlinkedForms = step forms that cannot say which item they are about) with every step: key, name, forms (id + name), people (id + name), how work is shared (anyone = everyone listed sees it, first submitter owns it | load | fixed), days, how the deadline counts (chain_start = from block arrival | prev_done | step_done after given steps), proof, taiyari list and routing rules; the org\'s WhatsApp numbers (ids for notifierInstanceId); the owner\'s groups (id, name, path, parent); plus owner settings (late ladder, WhatsApp number, digest times, help-slip route, reasons, holidays, leave), team members (id, name, role, WhatsApp number or "Number not available"), and warnings (steps without people or form). Everything is counts — no money anywhere.',
    obj({}),
    READ,
  ),
  tool(
    'get_production_board',
    'operations.read',
    'Production board (owner / admin / manager): blocks per stage with late and blocked counts, the stuck list (late or blocked, worst first, with who holds it), per-person open / late / blocked plus this week\'s done, % done late and skips, and totals (running blocks, late, help slips, done this week). Use for "what is late today", "who is behind", "how many blocks are at Tenex". One chain at a time: templateId picks it (default the first); the reply lists every chain.',
    obj({
      templateId: S('Chain UUID (default: the first chain)'),
      groupId: S(
        'Group board: every chain of this owner group (and its sub-groups), one lane each — instead of templateId',
      ),
    }),
    READ,
  ),
  tool(
    'search_blocks',
    'operations.read',
    'Find factory blocks the Task Engine follows by block number (partial, e.g. "9/24"). Returns instanceId for get_block_journey. Blocks from before go-live that were never taken over are not listed.',
    obj({ q: S('Block number or part of it') }, ['q']),
    READ,
  ),
  tool(
    'get_block_journey',
    'operations.read',
    'One block\'s journey: arrival, every step with who did it, when, due date, late or on time, skipped steps with the reason, "Blocked" with its reason, the step it is at now, and the steps ahead with their people and how each deadline counts; buy-to-sale days once sold. A Dressing piece also shows its parent block\'s earlier steps. Pass instanceId (from search_blocks / board) or blockNumber.',
    obj({
      instanceId: S('Process instance UUID'),
      blockNumber: S('Exact or partial block number (first match)'),
    }),
    READ,
  ),
  tool(
    'list_factory_tasks',
    'operations.read',
    'Open factory tasks (Task Engine), newest-late first. filter: late (past deadline), blocked ("Blocked"), help_slips (open help slips for the PC), decisions (blocks waiting for someone to choose the next step — answer with decide_next_step), open (all open, default). Optional assignedToId (includes shared "open to everyone" tasks) and stepKey (e.g. tenex). Each row: task id, title "Step · Block", block number, status, due, delay hours, holder.',
    obj({
      filter: S('open | late | blocked | help_slips | decisions'),
      assignedToId: S('User UUID'),
      stepKey: S('Step key from get_task_engine_setup'),
      groupId: S(
        'Owner group id (list_work_groups) — includes its sub-groups; "none" = in no group',
      ),
      limit: N('Max rows (default 50, max 200)'),
    }),
    READ,
  ),
  tool(
    'go_live_report',
    'operations.read',
    'Go-live dry run — changes nothing. For every block in BLOCK FORM: the last step its forms reached, the next step, its people and due date (from today), and a status: start | continue | done (sold) | stopped (other factory) | split (cut into pieces) | stale (quiet longer than staleDays, left out) | no_next | has_chain (already followed). Show the owner the table before go_live_apply. Owner / admin only.',
    obj({
      staleDays: N(
        'Leave out blocks with no entry for this many days (e.g. 60); omit = keep all',
      ),
      excludeBlockIds: A('BLOCK FORM submission ids to leave out'),
    }),
    READ,
  ),

  // ── Chain and settings (owner / admin) ─────────────────────────────────────────────────────────
  tool(
    'create_chain',
    'operations.write',
    "Make a new chain — an org can run as many as it likes (e.g. a 10-form factory chain and a 5-form dispatch chain). It starts empty and switched OFF. Then: add_process_step for each step (with formIds and people), point each step's nextRules at the next step key, check get_task_engine_setup for warnings, and set_chain_active. startFormId = the form whose every new entry is a new item of this chain. itemNumberField = the start-form question that names the item (e.g. order_no); step forms find their item through a lookup into the start form or a question with this same key.",
    obj(
      {
        name: S('Chain name (unique in the org)'),
        startFormId: S('Ops form UUID whose entries start the chain'),
        itemNumberField: S('Start-form question key that names the item'),
        subjectLabel: S('What one item is called (e.g. Order, Job, Block)'),
        infoFields: A('Start-form question keys to show on tasks'),
        groupIds: A('Owner group ids (list_work_groups)'),
      },
      ['name'],
    ),
    WRITE,
  ),
  tool(
    'delete_chain',
    'operations.write',
    'Delete a chain. Refused while it is ON or still has running items (switch it off and let them finish first). Done history stays. Requires confirm=true.',
    obj({ templateId: S('Chain UUID'), confirm: B('Must be true') }, [
      'templateId',
      'confirm',
    ]),
    WRITE,
  ),
  tool(
    'list_work_groups',
    'operations.read',
    'The owner\'s groups for sorting chains and checklists. A group means whatever the owner wants — department, plant, branch, customer, product line. Each: id, name, path ("Factory › Cutting"), color, parentId, and how many chains / checklists are in it.',
    obj({}),
    READ,
  ),
  tool(
    'save_work_group',
    'operations.write',
    'Create a group (no id) or change one (id; send only what changes): name, color (Mantine colour name, e.g. blue, teal, orange), parentId (null = top level; a sub-group cannot sit inside itself or its own sub-group), sortOrder. Put chains in groups with update_chain groupIds and checklists with save_checklist groupIds.',
    obj({
      id: S('Group id to change; leave out to create'),
      name: S('Group name'),
      color: S('Colour name'),
      parentId: {
        type: ['string', 'null'],
        description: 'Parent group id or null',
      },
      sortOrder: N('Display order'),
    }),
    WRITE,
  ),
  tool(
    'delete_work_group',
    'operations.write',
    'Delete a group. No work is deleted: it is taken out of every chain and checklist, and its sub-groups move up a level. Requires confirm=true.',
    obj({ id: S('Group id'), confirm: B('Must be true') }, ['id', 'confirm']),
    WRITE,
  ),
  tool(
    'set_chain_active',
    'operations.write',
    'Switch the factory chain on or off. ON: every new form slip moves its block to the next task. OFF: no new tasks (open ones stay). Before the first ON, run go_live_report / go_live_apply so blocks already in the factory are included, and run go_live_apply once more after switching on.',
    obj(
      {
        active: B('true = on, false = off'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
      },
      ['active'],
    ),
    WRITE,
  ),
  tool(
    'update_process_step',
    'operations.write',
    'Change one step of the factory chain. Identify it by stepKey (e.g. "cutting") from get_task_engine_setup. Send only what changes: name, formIds, assigneeUserIds (replace list) or addAssigneeUserIds / removeAssigneeUserIds, assigneeMode (anyone | load | fixed), slaDays (e.g. 2, 0.5) or noDeadline=true, slaFrom (chain_start | prev_done | step_done) with slaAnchorStepKeys for step_done, proof (form | photo | none), skipMode (allowed | confirm_first | off — what "Not required" does here), kittingItems (merged by text; listRemove {"kittingItems": [items]} removes, listReplace ["kittingItems"] replaces), nextRules (replace list, first match wins, keep a default rule last), active, decision (a person picks the next step here — see the field). When the step has open tasks, call with dryRun=true first: it returns what the change does to them (new deadline for open tasks or not, a removed form still closing old tasks, tasks of removed people, tasks on a step switched off) with choices — ask the owner, then call again with confirm=true and apply. A change that hits open tasks is not saved without confirm=true (or apply): it returns the same preview instead. Invalid rules are refused with the reason.',
    obj(
      {
        stepKey: S('Step key'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        newKey: S(
          'Rename the key (rules and deadlines that point at it follow)',
        ),
        name: S('Step name'),
        formIds: A('Ops form UUIDs that complete the step'),
        assigneeUserIds: A('Replace the people list (user UUIDs)'),
        addAssigneeUserIds: A('Add these people'),
        removeAssigneeUserIds: A('Remove these people'),
        assigneeMode: S('anyone | load | fixed'),
        slaDays: N('Days to finish'),
        noDeadline: B('true = no deadline (e.g. Dispatch)'),
        slaFrom: S('chain_start | prev_done | step_done'),
        slaAnchorStepKeys: A(
          'For step_done: count from the latest of these steps',
        ),
        proof: S('form | photo | none'),
        skipMode: S(
          '"Not required" on this step: allowed | confirm_first (chain waits for PC) | off',
        ),
        kittingItems: A(
          'Taiyari checklist items to add (merged by text; listRemove / listReplace)',
        ),
        ...LIST_MERGE_SCHEMA,
        nextRules: {
          type: 'array',
          description: 'Routing rules (replace list)',
          items: RULE,
        },
        active: B(
          'Step on/off; an off step is passed through by its default rule',
        ),
        gate: {
          type: ['object', 'null'],
          additionalProperties: true,
          description:
            '"Done when": the step task stays open (its form can be filled many times, e.g. partial dispatch) until every condition holds on the item\'s own start-form entry, rollups and formulas included. { on: true, all: [{ field, op: gte | gt | lte | lt | eq | neq | truthy | falsy, value? | valueField? (compare with another answer) }] }, e.g. { on: true, all: [{ field: "dispatched", op: "gte", valueField: "qty" }] }. null = off.',
        },
        verify: {
          type: ['object', 'null'],
          additionalProperties: true,
          description:
            'Verify step: { on: true, userIds: [], roles: ["owner","admin","manager","agent"], notSameAsStepKey: "advance_proof" | null (null = the step before) }. Only those people/roles may fill this step (none chosen = owner/admin) and never the person who filled the checked step. null = off.',
        },
        pickUp: {
          type: ['object', 'null'],
          additionalProperties: true,
          description:
            'Pick-up step: its people take a waiting item themselves from these steps (e.g. Dressing picks a block lying at Gantry). { on: true, fromStepKeys: ["gantry"], userIds: [], roles: [] } (none chosen = the step\'s own people). null = off.',
        },
        decision: DECISION,
        planning: PLANNING,
        dailyLimit: {
          type: ['number', 'null'],
          description:
            'Most items planners should put on this step per day (machine capacity); null = no limit',
        },
        claimHours: {
          type: ['number', 'null'],
          description:
            '"I\'m doing it" on shared tasks: a worker takes the task for this many hours (others are told and cannot fill it); null = off',
        },
        instructions: {
          type: ['string', 'null'],
          description:
            '"How to do it" for the worker, in plain words (max 2000 characters); shown on the worker\'s card for this step. null or empty = none',
        },
        doerRules: {
          type: 'array',
          description:
            "Who handles which blocks at this step (replace list; [] = everyone sees every block). Each rule: { person: name or user UUID (must be one of the step's people), when: [{ field: start-form question key or label, op: in | eq | neq (default in), values: [option, ...] }] } — all conditions of a rule must match. Several people may match one block; they all see it. Fields and their options come from get_step_doer_rules. Call preview_step_doer_rules first to show the owner the split.",
          items: {
            type: 'object',
            properties: {
              person: { type: 'string' },
              when: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    op: { type: 'string' },
                    values: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['field', 'values'],
                },
              },
            },
            required: ['person', 'when'],
          },
        },
        doerRulesMode: S(
          'show = rules only decide who sees a block (they still claim it) | assign = the matched person gets it straight away',
        ),
        unmatchedTo: S(
          'Blocks no rule matches: everyone (all step people) | managers | a person (name or user UUID)',
        ),
        dryRun: B('true = only report the effect on open tasks; nothing saved'),
        apply: APPLY,
      },
      ['stepKey'],
    ),
    WRITE,
  ),
  tool(
    'get_step_doer_rules',
    'operations.read',
    "Per-person block filters of one step: its people, saved rules (who handles which blocks), mode, where unmatched blocks go, and the fields the owner can filter on — every question of the chain's start form with its options (or the values seen so far). Use before update_process_step doerRules.",
    obj(
      {
        stepKey: S('Step key'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
      },
      ['stepKey'],
    ),
    READ,
  ),
  tool(
    'preview_step_doer_rules',
    'operations.read',
    'Dry run: how many open blocks on the step each person would see with these doerRules (same shape as update_process_step; omit to preview the saved rules), and how many no rule matches. Writes nothing.',
    obj(
      {
        stepKey: S('Step key'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        doerRules: {
          type: 'array',
          description: 'Draft rules, same shape as update_process_step',
          items: { type: 'object' },
        },
      },
      ['stepKey'],
    ),
    READ,
  ),
  tool(
    'add_process_step',
    'operations.write',
    'Add a step to the factory chain (e.g. "Edge polish"). Starts with 2 days and a default rule to "@end"; then set forms and people with update_process_step, and point the previous step\'s rule at the new key so blocks reach it.',
    obj(
      {
        name: S('Step name'),
        key: S(
          'Optional key (lowercase, digits, _); made from the name if omitted',
        ),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        formIds: A('Ops form UUIDs'),
        assigneeUserIds: A('People (user UUIDs)'),
        slaDays: N('Days to finish (default 2)'),
        gate: {
          type: ['object', 'null'],
          additionalProperties: true,
          description:
            '"Done when": the step task stays open (its form can be filled many times, e.g. partial dispatch) until every condition holds on the item\'s own start-form entry, rollups and formulas included. { on: true, all: [{ field, op: gte | gt | lte | lt | eq | neq | truthy | falsy, value? | valueField? (compare with another answer) }] }, e.g. { on: true, all: [{ field: "dispatched", op: "gte", valueField: "qty" }] }. null = off.',
        },
        verify: {
          type: ['object', 'null'],
          additionalProperties: true,
          description:
            'Verify step: { on: true, userIds: [], roles: ["owner","admin","manager","agent"], notSameAsStepKey: "advance_proof" | null (null = the step before) }. Only those people/roles may fill this step (none chosen = owner/admin) and never the person who filled the checked step. null = off.',
        },
        decision: DECISION,
      },
      ['name'],
    ),
    WRITE,
  ),
  tool(
    'update_task_engine_settings',
    'operations.write',
    'Change owner settings — send only what changes. language (org default for app screens, errors and WhatsApp: english | hindi | hinglish | russian | chinese | vietnamese | arabic | turkish | spanish | portuguese | french | indonesian; each person can still pick their own), escalationLadder ([{afterHours, notify: ["assignee"|"users"], userIds, channels: ["inapp"|"whatsapp"]}], merged by afterHours), helpSlip {reasons (merged by text), routeToUserIds, escalateAfterHours, escalateToUserIds}, skipReasons (merged by text), notifierInstanceId (WhatsApp number id, null = org default), alerts {morningDigestAt "HH:MM", eveningSummaryAt, maxPerUserPerDay, newTask, late, helpSlip, exemptFromDailyLimit} — with groupId / templateId only the switches newTask / late / helpSlip / exemptFromDailyLimit (true = on, false = off there, whatever the org or group says; clear ["alerts.late"] = inherit again; digest times and maxPerUserPerDay are org only and give an error), workingDays [0=Sunday..6], holidays [{date "YYYY-MM-DD", label}] (merged by date), leaves [{userId, from, to, backupUserId}] (merged by userId + from). Lists marked "merged" only add / update by key: remove items with listRemove {"<list>": [keys]} (nested lists by path, e.g. {"holidays": ["2026-11-01"], "helpSlip.reasons": ["No material"], "hold.reasons": [id]}); listReplace ["<list>"] saves the sent list as the whole list (old behaviour; [] clears). With groupId / templateId they merge into that current list of that group or chain. Rules setup (each a merged object; defaults pending owner confirm): roles {pcUserIds}; score {kinds {fms, checklist, delegation, material, lead: on/off}, weekStartsOn 0-6, thresholds {greenMin, yellowMin} (negative %), graceMinutes}; notRequired {needsConfirm, confirmUserIds, whilePending open_next|wait, noReplyAfterHours, noReplyAction auto_approve|escalate, escalateToUserIds}; proof {cameraOnly}; delegation {yellowAfterChanges, redAfterChanges, overdueIsRed, freezeOnDone}; checklist {expireDaily}; commitment {lockOnSign, editorUserIds, reasonRequired}; whatsappReplies {enabled (off by default), testUserIds (only these members while testing), undoMinutes, photoWindowMinutes, failReplyCooldownMinutes}; helpSlip also takes categories [{label, solverUserIds, answerWithinHours, fallbackUserIds}] (merged by label), digestTimes ["HH:MM"] (merged), requireSolutions. questions (worker sawaal, merged; every option is set by the owner): {enabled, askModes ["route","pick"] (one or both), pickFrom {anyone, roles [owner|admin|manager|pc], userIds}, routeOrder [{kind: assigner|pc|owner|users, userIds}] (replace list, first reachable gets it), allowGeneralInquiry, inquiryTargets [{kind: pc|owner|users, userIds}], inquiryDelivery all|worker_picks|sequence, askChannels [app|web|whatsapp] (any mix), answerChannels / alertChannels [inapp|whatsapp], allowPhoto, allowVoice, answerWithinHours, fallbackChain [same shape as routeOrder], remindPcWhenTaskLate, autoCloseAfterDays (0 = never)}; questions can also differ per group / chain. workerButtons {labels, hidden, newDate, pinTop} — the worker\'s buttons on chain tasks, usually per chain. Returns the saved settings.',
    obj({
      language: {
        type: 'string',
        enum: [...APP_LANGUAGES],
        description: 'Org default language (english by default)',
      },
      escalationLadder: A(
        'Late ladder rows (merged by afterHours; listRemove / listReplace)',
        {
          type: 'object',
          additionalProperties: true,
        },
      ),
      helpSlip: O(
        'Help slip settings (merged); its lists reasons (by text), categories (by label), digestTimes merge too — listRemove / listReplace with "helpSlip.reasons" etc.',
      ),
      skipReasons: A(
        '"Not needed" reasons (merged by text; listRemove / listReplace)',
      ),
      notifierInstanceId: {
        type: ['string', 'null'],
        description: 'WhatsApp instance UUID or null',
      },
      alerts: O(
        'Alert settings (merged). Per group / chain: only newTask, late, helpSlip, exemptFromDailyLimit',
      ),
      workingDays: A('Working weekdays 0-6', { type: 'number' }),
      holidays: A('Holidays (merged by date; listRemove / listReplace)', {
        type: 'object',
        additionalProperties: true,
      }),
      leaves: A(
        'Leave rows (merged by userId + from; listRemove keys "<userId>|<from>")',
        {
          type: 'object',
          additionalProperties: true,
        },
      ),
      roles: O(
        'Who is PC {pcUserIds} and which team members are test accounts {testUserIds} — test accounts are left out of search, holders and "entered by" (merged)',
      ),
      talkMessage: O(
        '"What to tell them" box in a person\'s drawer {template (text with {name} {late} {today} {lateList} {todayList} {target}; null = built-in), targetDivisor, targetMin} — today\'s target = max(targetMin, ceil(late / targetDivisor)) (merged)',
      ),
      missingEstimates: A(
        'Missing-info guesses (merged by formId + field; listRemove keys "<formId>|<field>"): [{formId, field (question key), formula (form formula language, e.g. {parent.total} * {size} / sum({rows.size}))}] — get_missing_info then shows an estimate next to that blank; it is never saved',
        { type: 'object', additionalProperties: true },
      ),
      itemGroupings: A(
        'Owner groupings of a chain\'s items (merged by id; listRemove / listReplace) — e.g. quality → category. Each {id, templateId, name, field (start-form question key), groups: [{name, contains: [words; answer containing any (any case) goes here, first group wins]}], otherName (everything else; null = not grouped)}. Blank answers show as "—". get_production_board then gives each block its group and the board can filter by it.',
        { type: 'object', additionalProperties: true },
      ),
      score: O('Scoreboard rules (merged)'),
      notRequired: O('"Not required" rules (merged)'),
      proof: O('Proof rules (merged)'),
      delegation: O('Delegation colour rules (merged)'),
      checklist: O('Checklist rules (merged)'),
      commitment: O('Weekly commitment rules (merged)'),
      whatsappReplies: O(
        'Doer WhatsApp replies (merged) — keep testUserIds to one person for a first test',
      ),
      hold: O(
        'Hold & Release {reasons: [{id, label, group customer|material|machine|owner|other, pausesClock (stop the deadline while held), holdBy {roles [owner|admin|manager|pc], userIds}, releaseBy {roles, userIds}, remindAfterDays, noteRequired, active}]} — reasons merge by id (label when no id); listRemove {"hold.reasons": [ids]}, listReplace ["hold.reasons"]',
      ),
      questions: O(
        'Worker questions rules (merged) — see the tool description for every option',
      ),
      moveBlock: O(
        'Send a block to another step by hand {reasons: [text] (merged by text; listRemove / listReplace "moveBlock.reasons"), by: {roles [owner|admin|manager|pc], userIds, everyone (true = every member)}} — the owner always may; roles [] + userIds [] = only the owner',
      ),
      stepData: O(
        'Fill a step\'s missing form or fix a filled one from an item\'s journey {by: {roles [owner|admin|manager|pc], userIds, everyone (true = every member)}, stepDoers (true = each step\'s own people may too)} — the owner always may; per group / chain too',
      ),
      workHistory: O(
        'History settings (merged): {cardKeys {"<formId>": [up to 3 question keys]} (answers a History card shows), editAlertDays (tell the owner when a slip older than this many days is changed; null = off)}. Org only.',
      ),
      slipPrint: O(
        'Slip printing on a pocket Bluetooth printer from the Android app (merged): {enabled (Print button on tasks, slips and History; default true), showBusinessName (default true), headerLine (owner\'s line under the name, max 120 chars; "" = none), footerLine (same, at the bottom), showQr (QR to the item\'s journey; default true), allAnswers (true = every filled answer; false = only the History card answers from workHistory.cardKeys)}. Org only.',
      ),
      workerButtons: O(
        'Worker buttons on chain-step tasks (merged): {labels {done, notRequired, helpSlip, ask, newDate} (the owner\'s own button names, max 40 chars; "" = built-in name in the reader\'s language), hidden [notRequired|helpSlip|ask|newDate] (whole list; "done" always shows), newDate (true = the doer may ask for a new deadline with a reason; the PC / a delegation manager says yes or no, each yes is counted), pinTop (true = this chain\'s tasks come first in the worker\'s list), listGroupBy (how the team\'s Tasks list is grouped by default: step | person | late | chain | none; null = built-in; a chain\'s own value applies while that chain is picked)}. Usually set per chain with templateId.',
      ),
      groupId: S(
        'Override for this owner group (and its sub-groups) instead of the org — only workingDays, holidays, escalationLadder, roles, notifierInstanceId, hold, skipReasons, moveBlock, stepData, notRequired, helpSlip, questions, workerButtons can differ',
      ),
      templateId: S(
        'Override for this one chain instead of the org (same keys as groupId)',
      ),
      clear: A('With groupId / templateId: keys to send back to inherited'),
      ...LIST_MERGE_SCHEMA,
    }),
    WRITE,
  ),
  tool(
    'go_live_apply',
    'operations.write',
    "Take over the blocks already in the factory: start each block's chain and open its next task due FROM TODAY (nothing turns red on day one). Always show go_live_report to the owner first. Re-running only adds blocks that are new since. Requires confirm=true.",
    obj(
      {
        staleDays: N('Same as in go_live_report'),
        excludeBlockIds: A('BLOCK FORM submission ids to leave out'),
        confirm: B('Must be true'),
      },
      ['confirm'],
    ),
    WRITE,
  ),

  tool(
    'list_entry_points',
    'operations.read',
    'Older Tasks-page form buttons (chain entry points); new buttons are action buttons (list_action_buttons / save_action_button: any place, start a chain, one-tap entry, give a task, notify). Default: the buttons the CALLER gets (each { formId, formName, label, canStart, showMine, scope: own|all }) — a custom dashboard calls this to draw the same buttons for whoever is viewing, then window.ventaiq.open("form", { formId, fill: true }) opens the form for a new entry and list_ops_form_submissions lists the entries (scope all = every entry of the form, not just the viewer\'s own). setup=true (owner / whoever may edit chains): every chain\'s entry points as configured, with why one is not active (chain off, form not published, people the form\'s audience keeps out = needsAudience).',
    obj({
      setup: B(
        "true = the owner view of every chain's entry points, with warnings",
      ),
      templateId: S('With setup=true: only this chain'),
    }),
    READ,
  ),
  tool(
    'set_entry_points',
    'operations.write',
    'Older way to add Tasks-page form buttons: prefer save_action_button (any place, any action). Add or change a chain\'s entry points (buttons on the Tasks page) — sent ones merge into the saved list by formId (others stay); listRemove {"entryPoints": [formIds]} removes, listReplace ["entryPoints"] saves the sent list as the whole list ([] then removes all). Each: formId (any ops form), label (button name; empty = the form\'s name), canStart (show a "new entry" button, default true), showMine (show today\'s entries, default true), audience ({mode:"all"} | {mode:"roles",roles:["agent"|"manager"]} | {mode:"users",userIds:[…]}; omit = the form\'s own audience), entriesScope ("own" | "all": "all" lets those people open and fix EVERY entry of that form, whoever made it — tell the owner what that allows). A person must also be in the form\'s audience to see the button: the reply lists those who are not (needsAudience); ask the owner, then call again with addToAudience=true to add them to the form\'s audience (only possible when the form audience is a list of people or of roles). Only active chains give buttons and rights. Undo with undo_chain_change.',
    obj(
      {
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        entryPoints: A('Entry points to add or change (merged by formId)', {
          type: 'object',
          additionalProperties: true,
        }),
        addToAudience: B(
          "Also add the people / roles that needsAudience listed to each form's audience",
        ),
        ...LIST_MERGE_SCHEMA,
      },
      [],
    ),
    WRITE,
  ),
  tool(
    'list_action_buttons',
    'operations.read',
    'Owner buttons ("action buttons"): any button the owner made, on any screen. Default (owner / whoever may edit chains): every button with its setup and problems (why it does not show: form not published, chain off, people outside the form audience …), press count and last press. Filter with place (tasks | home | records | task | lead | chat | menu) and/or chainId. deleted=true lists deleted ones (bring one back with save_action_button {id, restore: true}). mine=true instead returns the buttons the CALLER gets on that place (any member can call it), with tokens filled — pass recordId / taskId / leadId / conversationId for what is open. Start here before changing buttons.',
    obj({
      place: S('tasks | home | records | task | lead | chat | menu'),
      chainId: S('Only buttons of / for this chain'),
      deleted: B('true = the deleted buttons'),
      mine: B("true = the caller's own buttons on that place"),
      recordId: S('With mine: the open chain item (process instance id)'),
      taskId: S('With mine: the open task'),
      leadId: S('With mine: the open lead'),
      conversationId: S('With mine: the open chat'),
    }),
    READ,
  ),
  tool(
    'preview_action_button',
    'operations.read',
    'Check a button WITHOUT saving: returns the cleaned button, every problem at once (unknown form / chain / person, form not published, missing start form …), unknown {{tokens}}, how many people will see it (and names), and whether pressing runs on the server. Send the same fields as save_action_button (with id to check a change). ALWAYS preview, show the owner in plain words what the button will look like, where it shows, who sees it and what a press does, then save.',
    obj(
      {
        id: S('Existing button to check a change of (only sent fields change)'),
        label: S('Button text, up to 40 letters, e.g. "+ Naya order"'),
        icon: S('plus | form | play | bolt | truck | box | cart | check | clock | calendar | user | users | bell | message | phone | camera | list | chart | link | flag | star | tool | money | home'),
        color: S('blue | green | orange | red | violet | teal | gray'),
        places: A('Where it shows: [{place, chainId?, stepKey?}] — place tasks (Tasks page top) | home (web dashboard / app home) | records (records board; chainId = only that chain) | task (inside an open task; chainId / stepKey = only that chain / step) | lead (lead page) | chat (inbox chat) | menu (side menu). Many allowed.', { type: 'object', additionalProperties: true }),
        audience: O('Who sees it: {mode:"all"} (default) | {mode:"roles", roles:["owner"|"admin"|"manager"|"agent"]} | {mode:"users", userIds:[…]} | {mode:"teams", teamIds:[…]} (list_teams)'),
        actions: A(
          'What a press does, 1-3 in order. open_form {formId, prefill?{questionKey: value}, canStart? (false = only entries), showEntries? none|today|week|all, entriesScope? own|all (all = they may open and fix EVERY entry of that form — tell the owner)} · start_chain {chainId, prefill?} (opens the chain start form; saving it starts the chain) · quick_entry {formId, answers{questionKey: value}} (one tap saves the entry with no form screen; on a start form the chain starts; if a required answer is missing the form opens instead) · open_page {page: leads|lead|tasks|task|chat|form|product|records|dashboard, filters{…}} (records {chainId, recordId?}, dashboard {dashboardId}, form {formId, fill?}, tasks {view, segment, assignedToId}, leads {stageId, assignedUserId, priority, tag}) · open_link {url https} · give_task {title, description?, assigneeId? (empty = presser picks), dueInHours? (24), priority?} · notify {text, userIds?, channels? [inapp|whatsapp], whatsappGroupId? (list_whatsapp_groups)}. Values may use tokens: {{today}} {{now}} {{time}} {{me}} {{me.name}}; on a record / task {{record.id}} {{record.number}} {{record.<start form question key>}} {{task.id}} {{chain.name}}; on a lead / chat {{lead.id}} {{lead.name}} {{lead.phone}}; after a quick_entry {{entry.id}}.',
          { type: 'object', additionalProperties: true },
        ),
        confirmText: S('"Are you sure?" text before it runs (notify and quick_entry always ask)'),
        chainId: S('Show it under this chain in the chain editor; it hides while the chain is off'),
        active: B('false = switched off'),
        sortOrder: N('Position among buttons (lower first)'),
      },
      [],
    ),
    READ,
  ),
  tool(
    'save_action_button',
    'operations.write',
    'Make a new button (no id) or change one (id; only the sent fields change, lists you send replace that list). Same fields as preview_action_button — preview first and get the owner\'s yes. restore=true with id brings back a deleted button. Returns the saved button with any problems still stopping it.',
    obj(
      {
        id: S('Button to change; omit to make a new one'),
        restore: B('With id: bring a deleted button back'),
        label: S('Button text (up to 40 letters)'),
        icon: S('Icon name (see preview_action_button)'),
        color: S('blue | green | orange | red | violet | teal | gray'),
        places: A('Where it shows (see preview_action_button)', { type: 'object', additionalProperties: true }),
        audience: O('Who sees it (see preview_action_button)'),
        actions: A('What a press does, 1-3 (see preview_action_button)', { type: 'object', additionalProperties: true }),
        confirmText: S('"Are you sure?" text'),
        chainId: S('Chain it belongs to (editor grouping; hides while the chain is off)'),
        active: B('false = switched off'),
        sortOrder: N('Position (lower first)'),
      },
      [],
    ),
    WRITE,
  ),
  tool(
    'delete_action_button',
    'operations.write',
    'Delete a button (it stops showing for everyone; save_action_button {id, restore:true} brings it back). Ask the owner first. Requires confirm=true.',
    obj({ id: S('Button id'), confirm: B('Must be true') }, ['id', 'confirm']),
    WRITE,
  ),
  tool(
    'reorder_action_buttons',
    'operations.write',
    'Put buttons in this order (ids, first = first on screen). Ids not sent keep their place after these.',
    obj({ ids: A('Button ids in the new order') }, ['ids']),
    WRITE,
  ),
  tool(
    'press_action_button',
    'operations.write',
    'Press a button as the caller would (same checks as a tap): runs its quick_entry / give_task / notify parts and returns what happened plus what the screen would open next (then). Pass the same context as the screen (recordId / taskId / leadId / conversationId) so {{tokens}} fill; assigneeId when the button lets the presser pick who gets the task. Tell the owner what it will do and get a yes first. Requires confirm=true.',
    obj(
      {
        id: S('Button id'),
        recordId: S('Open chain item (process instance id)'),
        taskId: S('Open task'),
        leadId: S('Open lead'),
        conversationId: S('Open chat'),
        assigneeId: S('For give_task without a fixed person'),
        confirm: B('Must be true'),
      },
      ['id', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'update_chain',
    'operations.write',
    "Edit the chain itself: name, startFormId (the form whose every new entry is a new item of the chain), itemNumberField (start-form question key that names the item), subjectLabel (what one item is called on screens, e.g. Block / Order), altKeyFields (other start-form question keys that also name an item, e.g. a PI number; replace list; used when a WhatsApp group moves items forward), referencePattern (optional regex that finds the item number in a group message; null = any word with a digit), infoFields (start-form question keys shown on each task, e.g. block_quality, marka, mines_number, weight), groupIds (replace list; list_work_groups), childChains ([{ formId, templateId }]: each entry of formId that links to an item of this chain starts chain templateId as that item's child, e.g. one sample approval per sourced lot; replace list), boardColumns (start-form question keys shown as columns on the records board; get_chain_records), startFromFormIds (start rule: form UUIDs; when set, a start-form entry starts an item only if it was filled inside an entry of one of these forms, e.g. blocks typed in a Block Arrival form start the chain but blocks added from a stock or slab form do not; [] = every start-form entry starts an item; replace list), active. Send only what changes.",
    obj({
      templateId: S(
        'Chain UUID — required once the org has more than one chain',
      ),
      name: S('Chain name'),
      altKeyFields: A('Other start-form question keys that also name an item', {
        type: 'string',
      }),
      referencePattern: S(
        'Regex that finds the item number in a message (null / "" = word match)',
      ),
      startFormId: S('Ops form UUID'),
      itemNumberField: S('Start-form question key that names the item'),
      groupIds: A('Owner group ids (replace list)'),
      primaryGroupId: S(
        'The group whose settings this chain follows when it is in several groups (one of groupIds; null = its first)',
      ),
      subjectLabel: S('What one item is called (e.g. Block, Order)'),
      infoFields: A('Start-form question keys to show on tasks'),
      childChains: A(
        'Child chain per linked entry: [{ formId, templateId }] (replace list)',
        {
          type: 'object',
          additionalProperties: true,
        },
      ),
      boardColumns: A('Records board columns (start-form question keys)'),
      startFromFormIds: A(
        'Start rule: only start-form entries filled inside an entry of these forms start an item ([] = all)',
      ),
      active: B('Chain on/off'),
    }),
    WRITE,
  ),
  tool(
    'reorder_process_steps',
    'operations.write',
    'Set the display order of the chain\'s steps ("Step 2 / 11"). Pass every step key in the new order. Order does not change routing — rules do.',
    obj(
      {
        stepKeys: A('All step keys, in the new order'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
      },
      ['stepKeys'],
    ),
    WRITE,
  ),
  tool(
    'delete_process_step',
    'operations.write',
    "Delete a step. Refused while another step's rule or deadline points at it (the error names them) — usually switch it off with update_process_step active=false instead. If the step still has open tasks, pass moveTasksToStepKey (another step of the chain) — they move there with their deadline; without it the delete is refused with the count. dryRun=true (or no confirm) only returns the preview: open task count, steps still pointing at it, where tasks would move and whether the delete can go through — show the owner, then call again with confirm=true.",
    obj(
      {
        stepKey: S('Step key'),
        moveTasksToStepKey: S(
          "Step key that takes over this step's open tasks",
        ),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        dryRun: B('true = only show the impact; nothing deleted'),
        confirm: B('true = delete (after showing the owner the preview)'),
      },
      ['stepKey'],
    ),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  ),
  tool(
    'move_orphan_tasks',
    'operations.write',
    'Open tasks left on a step that was already deleted (get_task_engine_setup warns "N open tasks on deleted step X") — move them to a live step of the same chain. They keep their deadline; title, form and people follow the new step. Workers could not open them before.',
    obj(
      {
        fromStepKey: S("The deleted step's old key, as in the warning"),
        toStepKey: S('Live step key that takes the tasks'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
      },
      ['fromStepKey', 'toStepKey'],
    ),
    WRITE,
  ),
  tool(
    'list_setup_changes',
    'operations.read',
    'Setup history of the whole Task Engine, newest first: chain steps, chains, groups, settings (org / group / chain), checklists, bulk on/off, moves and copies — who (web / Claude), what before → after, and the effect on open work. groupId = everything about that group, its sub-groups and their chains and checklists ("what changed in Plant 2 yesterday?" → groupId + since). canUndo marks what undo_setup_change can reverse.',
    obj({
      groupId: S('Owner group id'),
      templateId: S('Chain UUID'),
      scope: S('chain | group | settings | checklist | bulk'),
      since: S('ISO date — only after it'),
      limit: N('Max rows (default 30, max 200)'),
    }),
    READ,
  ),
  tool(
    'undo_setup_change',
    'operations.write',
    'Undo one setup change — only the latest of its thing (step, chain, group, settings level, checklist, bulk action, copy). Chain steps undo as undo_chain_change; settings go back to their old values; a group switch-off / move is reversed; a copy is removed only while it is off and never ran. Task moves and deadline changes are not undone. Ask the owner first. Requires confirm=true.',
    obj(
      {
        changeId: S('changeId from list_setup_changes'),
        confirm: B('Must be true'),
      },
      ['changeId', 'confirm'],
    ),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  ),
  tool(
    'bulk_group_action',
    'operations.write',
    'Switch every chain of an owner group (and its sub-groups) on or off. Default dryRun=true: returns the chains that would change with their running items and open tasks — show the owner, then call with dryRun=false. Off stops new items only; running items go on to the end.',
    obj(
      {
        groupId: S('Owner group id'),
        action: S('chains_on | chains_off'),
        dryRun: B('true (default) = only show the effect'),
      },
      ['groupId', 'action'],
    ),
    WRITE,
  ),
  tool(
    'move_chains',
    'operations.write',
    'Put chains in / take them out of owner groups: templateIds (or fromGroupId = every chain directly in that group), addGroupIds, removeGroupIds. A primary group the chain leaves is cleared.',
    obj({
      templateIds: A('Chain UUIDs'),
      fromGroupId: S('Every chain directly in this group'),
      addGroupIds: A('Groups to add'),
      removeGroupIds: A('Groups to take away'),
    }),
    WRITE,
  ),
  tool(
    'get_copy_people',
    'operations.read',
    "Before copy_chain / copy_group: everyone the chain (templateId) or the group (groupId: its chains' steps, deciders and checklist doers) uses, and where. Ask the owner who takes each place in the copy; build peopleMap {oldUserId: newUserId | null (choose later)}.",
    obj({ templateId: S('Chain UUID'), groupId: S('Owner group id') }),
    READ,
  ),
  tool(
    'copy_chain',
    'operations.write',
    'Copy a chain: steps, rules, decisions, deadlines and its own settings; same forms. peopleMap swaps people (null = choose later). The copy starts OFF — check get_chain_health, then set_chain_active.',
    obj(
      {
        templateId: S('Chain to copy'),
        name: S('New name (default "<name> (copy)")'),
        groupIds: A('Groups of the copy (default: the same)'),
        peopleMap: O('{oldUserId: newUserId | null}'),
      },
      ['templateId'],
    ),
    WRITE,
  ),
  tool(
    'copy_group',
    'operations.write',
    '"Make Plant 2 like Plant 1": copy a group with its sub-groups and their settings, every chain in them and every checklist — all OFF; one peopleMap for all. Default dryRun=true lists what would be copied and the people to map.',
    obj(
      {
        groupId: S('Group to copy'),
        name: S('Name of the new group'),
        parentId: S(
          'Put the copy under this group (default: next to the original)',
        ),
        peopleMap: O('{oldUserId: newUserId | null}'),
        dryRun: B('true (default) = only show what would be copied'),
      },
      ['groupId'],
    ),
    WRITE,
  ),
  tool(
    'get_missing_info',
    'operations.read',
    "Missing-info follow-up. Returns the owner's rules (rules: where it is on / off — whole org, owner group, chain, chain step or one form; the most specific wins) and, for forms that are ON, the submissions where any question was left blank (required or not): totalSubmissions and the same list grouped byUser (their forms and questions), byForm and byQuestion. Empty until a rule is on. Owner / admin / manager.",
    obj({
      formId: S('Only this form'),
      userId: S("Only this person's submissions"),
      mine: B('true = only MY slips with blank questions (what I still have to fill in); anyone may ask for their own'),
    }),
    READ,
  ),
  tool(
    'get_work_history',
    'operations.read',
    "History (Tasks → History): done work of a person, their team or everyone, by kind and day. Without kind: only the summary (counts per kind / stage / form / person for the dates, and the people you may pick). With kind (stage = slips of forms used by a chain step, form = other forms, checklist, delegation, help_slip): one page of items — what, item / block no., stage, time, late or on time, key answers, edited or not, formId + submissionId to open the slip (get_ops_form_submission) or fix it (update_ops_form_submission; a worker may fix their own any time). Own History needs the owner's 'history' permission; everyone needs 'historyAll'.",
    obj({
      kind: S('stage | form | checklist | delegation | help_slip; omit = summary only'),
      from: S('First day YYYY-MM-DD (org time); default 6 days before to'),
      to: S('Last day YYYY-MM-DD; default today'),
      who: S('me (default) | team | all | a user id'),
      q: S('Search: item / block no., form name or any answer'),
      sort: S('new (default) | old | late | item'),
      stepId: S('Stage tab: only this chain step'),
      formId: S('Only this form'),
      page: N('Page, from 1'),
      limit: N('Per page (max 100, default 30)'),
    }),
    READ,
  ),
  tool(
    'get_slip_print',
    'operations.read',
    "A slip as it prints on a worker's pocket Bluetooth printer (Android app, 58 / 80 mm): business name, the owner's header line, step / form, item or block no., every filled answer (or only the History card answers, as the owner set in slipPrint), who filled it and when, slip number, QR to the item's journey, footer. Returns lines (title / text / small / rule / kv / rows / qr) and the same slip as plain text to show or share. Give submissionId (from get_work_history or a journey) or taskId (its slip, or the task card when nothing is filled yet). Printing itself happens in the app; this never prints. The owner changes what prints with update_task_engine_settings slipPrint.",
    obj({
      submissionId: S('Slip (form submission) id'),
      taskId: S('Task id: its filled slip, else the task card'),
    }),
    READ,
  ),
  tool(
    'list_slip_edits',
    'operations.read',
    "Slips changed after they were submitted, newest first: who changed it, when, how many hours after submit, whose slip, the item / block no. and old → new per answer. Owner / historyAll see everyone (who=all or a user id); a team lead sees their team. Nothing is ever blocked — this is the log.",
    obj({
      from: S('First day YYYY-MM-DD; default 6 days before to'),
      to: S('Last day YYYY-MM-DD; default today'),
      who: S('all | team | a user id (whose changes)'),
      formId: S('Only this form'),
      q: S('Search: item / block no., form name or any answer'),
      page: N('Page, from 1'),
      limit: N('Per page (max 100, default 30)'),
    }),
    READ,
  ),
  tool(
    'set_missing_info_rule',
    'operations.write',
    'Owner only: turn missing-info follow-up on / off at one level. scope = org | group | chain | step | form (targetId = that group / chain / step / form id; none for org). mode: auto (tasks appear on their own) or manual (owner picks from the list). assigneeUserIds: who gets the tasks — empty (default) = routed: the step\'s per-block rules pick the person (e.g. granite blocks → one worker), else whoever submitted the form (an owner / admin / manager\'s slip goes to the step\'s worker). Questions the form shows only to some people go to one of them. dueHours: time to fill the gap (default 24). questionKeys: only these questions count as missing (the form field keys, e.g. the block lookup; get them from the form fields) — leave empty for every blank question; on a form-level rule the keys are checked against that form, on a wider level they match any form that has a question with that key. To make one question trigger tasks: set the rule on that form with questionKeys=[thatKey]. In auto mode the tasks for what is already missing are made at once and every new slip gets its own; in manual mode nothing is made until create_missing_info_tasks. Use dryRun first to show the owner what it would find.',
    obj(
      {
        scope: S('org | group | chain | step | form'),
        targetId: S('Id of the group / chain / step / form; omit for org'),
        enabled: B('true = on, false = off at this level'),
        mode: S('auto | manual'),
        assigneeUserIds: A('Who gets the tasks; empty = the submitter'),
        dueHours: N('Hours to fill the gap'),
        questionKeys: A(
          'Form question keys that count; empty = every blank question',
        ),
        dryRun: B(
          'true = only show what turning it on would find; saves nothing',
        ),
      },
      ['scope'],
    ),
    WRITE,
  ),
  tool(
    'create_missing_info_tasks',
    'operations.write',
    'Make tasks from the missing-info list (owner / admin / manager): submissionIds (from get_missing_info items), or a whole formId / userId, or all=true. assignTo = one person gets every task (e.g. the owner takes them all). Omit it and each slip is routed: a step-form slip on a step with per-block rules (update_process_step doerRules, e.g. granite blocks → one worker) goes to the person that block belongs to; else the rule\'s assigneeUserIds; else the worker who filled it — a slip an owner / admin / manager filled (e.g. through MCP) goes to the step\'s worker instead. Blanks of questions the form shows only to some people (field visibleTo) go to one of them, so one slip can become one task per person. A submission that already has a task is skipped, so it is safe to repeat; reroute=true first closes the open tasks of the picked slips and hands them out again by today\'s rules (show the owner get_missing_info first).',
    obj({
      submissionIds: A('Submission ids from get_missing_info items'),
      formId: S('Every listed submission of this form'),
      userId: S('Every listed submission by this person'),
      all: B('true = every listed submission'),
      assignTo: S('User id who takes all of them; omit = routed (see above)'),
      reroute: B('true = close the open tasks of these slips and hand them out again'),
    }),
    WRITE,
  ),
  tool(
    'get_resolved_settings',
    'operations.read',
    'Settings ladder (org → group → chain): what one owner group or one chain runs on, which keys it overrides itself (overrides), and for each overridden key where it comes from (sources: group or chain name). Change an override with update_task_engine_settings + groupId / templateId; clear = back to inherited. A chain in several groups follows its primary group (update_chain primaryGroupId).',
    obj({
      groupId: S('Owner group id'),
      templateId: S('Chain UUID'),
    }),
    READ,
  ),
  tool(
    'get_group_overview',
    'operations.read',
    "Group Overview — the owner's groups (department, plant, branch… whatever they named) with their work. Without groupId: every group as a tree (parentId) with chains (on), items running, open / late / blocked / held work, decisions waiting, Chain Health blockers / warnings and this week's not-done % and late % (negative); a parent includes its sub-groups and a task in two sub-groups counts once; noGroup = work in no group. With groupId (or \"none\"): that group's sub-groups, chains, open tasks (oldest due first) and the people holding them. Owner / admin / manager / PC.",
    obj({
      groupId: S(
        'Group id from list_work_groups, or "none"; omit for all groups',
      ),
    }),
    READ,
  ),
  tool(
    'get_chain_health',
    'operations.read',
    'Chain Health — every problem in a chain that can strand or slow work: open tasks on a deleted step (workers cannot open them), open tasks on a step that is off, waiting tasks with people no longer on the step or team, steps without people or form, decision steps without deciders, archived forms on steps, steps nothing leads to, entries of a removed form that closed nothing, step slips of the last 14 days that reached no block (sample lists each slip), open tasks on blocks that already ended. Each check has a checkId and, when the system can fix it, fix.kind (move_tasks with step options, resync_people, keep_old_form, replay_slips, close_tasks). Show the owner, then fix_chain_health.',
    obj({
      templateId: S(
        'Chain UUID — required once the org has more than one chain',
      ),
    }),
    READ,
  ),
  tool(
    'fix_chain_health',
    'operations.write',
    "Run the fix of one Chain Health check. move_tasks needs option = the step (key or id) the tasks go to; they keep their deadline and get that step's people. resync_people gives waiting tasks to the step's people. keep_old_form lets a removed form close tasks opened before it left. replay_slips runs the missed slips through the chain again. close_tasks closes open tasks on ended blocks as skipped.",
    obj(
      {
        checkId: S('checkId from get_chain_health'),
        option: S('For move_tasks: target step key or id'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
      },
      ['checkId'],
    ),
    WRITE,
  ),
  tool(
    'replay_chain_slips',
    'operations.write',
    'Run form slips that never reached the chain (form put on a step later, block added with "+ new", block number fixed after) as if just submitted, oldest first; deadlines count from each slip\'s time. Slips already handled are skipped; a slip for a step the block already passed is only logged. dryRun=true lists what would run. Each result names its blockNumbers.',
    obj(
      {
        submissionIds: A('Slip (submission) UUIDs, max 200'),
        dryRun: B('Only list which slips would run'),
      },
      ['submissionIds'],
    ),
    WRITE,
  ),
  tool(
    'list_chain_changes',
    'operations.read',
    'Chain history, newest first: who changed what (step settings before → after, steps added / deleted / reordered, tasks moved) and what it did to open work. canUndo marks the changes undo_chain_change can reverse.',
    obj({
      templateId: S(
        'Chain UUID — required once the org has more than one chain',
      ),
      stepKey: S('Only this step'),
      since: S('ISO date — only changes after it'),
      limit: N('Max rows (default 30, max 200)'),
    }),
    READ,
  ),
  tool(
    'undo_chain_change',
    'operations.write',
    'Undo one chain change (only the latest one of its step, or the latest reorder / chain edit). A step edit goes back to its old settings; a deleted step comes back and its moved tasks that are still open return to it; an added step is removed. Deadlines changed and tasks moved by a step edit are not undone. Ask the owner first. Requires confirm=true.',
    obj(
      {
        changeId: S('changeId from list_chain_changes'),
        templateId: S(
          'Chain UUID — required once the org has more than one chain',
        ),
        apply: APPLY,
        confirm: B('Must be true'),
      },
      ['changeId', 'confirm'],
    ),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  ),
  tool(
    'list_planning',
    'operations.read',
    "Planning — waiting lists the caller may plan (open=true: the open work not yet planned for a day instead) (every chain, every step with planning on): count and oldest wait. With stepId: that list's items (number, info answers, days waiting, Suggested next step), the choices (next steps with their people, daily limit and how many are already planned per day for 2 weeks), pickPerson and shifts. Then plan_items.",
    obj(
      {
        stepId: S('Planning step UUID (from the list) to see its items'),
        open: B('true = open work already given out that is not planned for a day yet (the "Open" tab), to plan with plan_open_tasks'),
      },
      [],
    ),
    READ,
  ),
  tool(
    'plan_items',
    'operations.write',
    "Plan waiting items from ONE list (list_planning stepId): their next step (toStepKey), the day (YYYY-MM-DD, today or later, org time zone) and optionally who (assigneeUserIds: one = theirs, several = shared, first to fill wins; empty = the step people). The list order is the order in that day. batch = a lot name shown to workers; shift = one of the step's shifts; note for the workers. Work for today opens at once; a later day stays hidden until that morning (deadline counts from then). Over the step's daily limit it returns needsConfirm — ask the owner, then call again with force=true. Many items at once: spread=true fills days from date up to the next step's daily limit (working days only; the rest go to later days, not late) — call with dryRun=true first and show the owner items per day.",
    obj(
      {
        taskIds: A('Waiting item task UUIDs (from list_planning items)'),
        toStepKey: S('Next step key (or "@end" / "@stop")'),
        date: S('YYYY-MM-DD'),
        assigneeUserIds: A('Who does it (optional)'),
        batch: S('Lot / batch name (optional)'),
        shift: S('Shift (optional, one of the step shifts)'),
        note: S('Note for the workers (optional)'),
        force: B('Plan even over the daily limit'),
        spread: B('Auto-plan: fill days from date up to the daily limit'),
        dryRun: B('true = only show items per day'),
      },
      ['taskIds', 'toStepKey', 'date'],
    ),
    WRITE,
  ),
  tool(
    'plan_open_tasks',
    'operations.write',
    "Plan work that is already open at ANY step of any chain (factory tasks not started: todo, not taken, not planned — from list_factory_tasks): the day it should be done and optionally who. A later day hides it until that morning (not late meanwhile); today keeps it open. spread=true fills days from date up to each step's daily limit (working days only). Call with dryRun=true first and show the owner items per step and day. unplan_task puts one back on the open list.",
    obj(
      {
        taskIds: A('Open factory task UUIDs (any steps, max 500)'),
        date: S('YYYY-MM-DD, first day'),
        spread: B('Auto-plan by daily limit'),
        assigneeUserIds: A('Who does it (optional; replaces)'),
        note: S('Note for the workers (optional)'),
        dryRun: B('true = only show items per step and day'),
      },
      ['taskIds', 'date'],
    ),
    WRITE,
  ),
  tool(
    'list_teams',
    'operations.read',
    'Teams: named sets of people (not groups — groups sort chains / checklists). Each: id, name, color, lead, members. Use a teamId when planning work for many people at once.',
    obj({}),
    READ,
  ),
  tool(
    'get_teams_overview',
    'operations.read',
    'Teams today: per team its people, lead, what it looks after (steps, checklists, forms), open / late / done today, on-time % over 4 weeks, shift and daily capacity; per person open / late / done today and leave + backup; and the people in no team.',
    obj({}),
    READ,
  ),
  tool(
    'save_team_role',
    'operations.write',
    "Roles inside teams (org-wide list; built-in worker, supervisor, pc, manager). Create (no id) or change (id): name, getsWork (gets the team's work: steps, plan cards, forms), toldWhenLate (one message a day with the team's late work), canEditTeam (may change the team), seesTeamWork (sees the team's work on Tasks), canReassign (may give the team's work to another member), canDecide (may skip / mark not required / hold / answer questions on the team's work), canFillForTeam (may fill a step's form for a member). remove=true with id deletes an owner-made role (its people become workers).",
    obj({
      id: S('Role id to change'),
      name: S('Role name'),
      getsWork: B('Gets the team work'),
      toldWhenLate: B('Hears about late work'),
      canEditTeam: B('May change the team'),
      seesTeamWork: B("Sees the team's work on Tasks"),
      canReassign: B("May reassign the team's work within the team"),
      canDecide: B(
        "May skip / not required / hold / answer questions on the team's work",
      ),
      canFillForTeam: B("May fill a step's form for a team member"),
      remove: B('true = delete this role'),
    }),
    WRITE,
  ),
  tool(
    'get_team_work',
    'operations.read',
    "One team's open work (FMS, checklists, jobs, help slips; late first, who has it) and its weekly on-time % plus each person's.",
    obj({ id: S('Team id') }, ['id']),
    READ,
  ),
  tool(
    'save_team',
    'operations.write',
    'Create a team (no id) or change one (id; send only what changes): name, color, leadUserId, memberUserIds (replace list), note. Owner / admin / manager.',
    obj({
      id: S('Team id to change; leave out to create'),
      name: S('Team name'),
      color: S('Color name'),
      leadUserId: S('Team lead member id'),
      memberUserIds: A('Member ids (replace list)'),
      note: S('Note'),
      handles: O(
        'What it looks after: {stepIds, checklistIds, formIds} (replace). Steps get the team as their people; checklists get the lead as doer.',
      ),
      dailyCapacity: N('Jobs per day the team can take (null = no limit)'),
      shift: S('Shift text, e.g. "9–6"'),
      memberRoles: O(
        'Role of each member in this team: {userId: roleKey} (worker when left out; keys from get_teams_overview.roles)',
      ),
    }),
    WRITE,
  ),
  tool(
    'delete_team',
    'operations.write',
    'Remove a team (plans that named it keep their people). Requires confirm=true.',
    obj({ id: S('Team id'), confirm: B('Must be true') }, ['id', 'confirm']),
    WRITE,
  ),
  tool(
    'list_plan_entries',
    'operations.read',
    'Plan cards on days from..to (YYYY-MM-DD): forms to fill, one-off jobs, checklist changes and routes the owner put on the plan calendar (repeats shown on each day). Chain items planned on days are in get_plan_calendar.',
    obj({ from: S('YYYY-MM-DD'), to: S('YYYY-MM-DD') }, ['from', 'to']),
    READ,
  ),
  tool(
    'save_plan_entry',
    'operations.write',
    'Put a card on the plan calendar (no id) or change one (id). kind: form (payload.formId — each person gets a task on the day whose Done is that form, due payload.time "HH:MM"), task (a one-off job, payload.proofType none | photo | number), checklist (payload.checklistId + checklistAction start | pause | stop | handover; pause runs through endDate; handover gives it to the first person), route (chain items through your own path: payload.taskIds + payload.stages [{stepKey, date, userIds}] — each stage plans itself when the item reaches it; applies at once). Who: teamId and / or userIds. title, note, date (YYYY-MM-DD), repeat {every: daily | weekly, weekdays [0-6], until}. Show the owner what will happen first.',
    obj(
      {
        id: S('Card id to change; leave out to create'),
        kind: S('form | task | checklist | route'),
        title: S('What it is'),
        note: S('Note for the people'),
        date: S('YYYY-MM-DD'),
        endDate: S('checklist pause: through this day'),
        teamId: S('Team id'),
        userIds: A('Member ids'),
        payload: O(
          'formId | checklistId + checklistAction | taskIds + stages | proofType | time',
        ),
        repeat: O('{every, weekdays, until} or null'),
      },
      [],
    ),
    WRITE,
  ),
  tool(
    'delete_plan_entry',
    'operations.write',
    'Take a card off the plan calendar (work already made stays).',
    obj({ id: S('Card id') }, ['id']),
    WRITE,
  ),
  tool(
    'get_plan_calendar',
    'operations.read',
    'Planned work by day (from..to, max 6 weeks; default this week): item, step, people, order in the day, batch, shift, started / done, and canChange. Use replan_task / unplan_task to change.',
    obj(
      {
        from: S('YYYY-MM-DD (default today)'),
        to: S('YYYY-MM-DD (default from + 6 days)'),
        templateId: S('Only this chain'),
      },
      [],
    ),
    READ,
  ),
  tool(
    'replan_task',
    'operations.write',
    'Change a planned task that has not started: day (date), people (assigneeUserIds, replaces), order in the day. Over the daily limit it returns needsConfirm — then force=true.',
    obj(
      {
        taskId: S('Planned task UUID'),
        date: S('YYYY-MM-DD'),
        assigneeUserIds: A('Replace people'),
        order: N('Place in the day (1 = first)'),
        force: B('Even over the daily limit'),
      },
      ['taskId'],
    ),
    WRITE,
  ),
  tool(
    'unplan_task',
    'operations.write',
    'Take a planned task (not started) off its day: back in its waiting list, or (planned with plan_open_tasks) back on the open list.',
    obj({ taskId: S('Planned task UUID'), note: S('Why (optional)') }, [
      'taskId',
    ]),
    WRITE,
  ),
  tool(
    'take_open_into_planning',
    'operations.write',
    'After switching planning on for a step (stepId of that step): its next-step tasks that nobody started (todo, not taken, not planned, and whose last closed step is this one) go back to its waiting list, keeping when they were opened. Call with dryRun=true first and show the owner the count per step, then confirm=true. Owner / admin only. Undo = plan them again.',
    obj(
      {
        stepId: S('The planning step UUID'),
        dryRun: B('true = only count'),
        confirm: B('Must be true to move'),
      },
      ['stepId'],
    ),
    WRITE,
  ),
  tool(
    'claim_factory_task',
    'operations.write',
    '"I\'m doing it" on a shared factory task (step with claimHours): the caller takes it for those hours; others see who and cannot fill it meanwhile. release=true gives it back.',
    obj({ taskId: S('Factory task UUID'), release: B('true = give it back') }, [
      'taskId',
    ]),
    WRITE,
  ),
  tool(
    'decide_next_step',
    'operations.write',
    'Answer a decision task (list_factory_tasks filter=decisions; get_factory_task shows its choices and the Suggested one): send the block to the chosen step. Only the decider, or the owner / a manager, may.',
    obj(
      {
        taskId: S('Decision task UUID'),
        toStepKey: S(
          'One of the task\'s choices (a step key, "@end" or "@stop")',
        ),
        note: S('Optional note'),
      },
      ['taskId', 'toStepKey'],
    ),
    WRITE,
  ),
  tool(
    'move_block_to_step',
    'operations.write',
    "Send a block to any step of its chain by hand (rework, an order change, a wrong step earlier). Closes its open task as moved, opens the target step with that step's people and deadline, and logs who and why. Only people the owner allowed in settings.moveBlock (default owner, admin, PC). reason should be one of settings.moveBlock.reasons.",
    obj(
      {
        blockNumber: S('Block / item number (or give instanceId)'),
        instanceId: S('Item UUID from search_blocks'),
        toStepKey: S('Target step key, or "@end" / "@stop"'),
        reason: S('Why'),
        note: S('Optional note'),
      },
      ['toStepKey', 'reason'],
    ),
    WRITE,
  ),
  tool(
    'request_block_split',
    'operations.write',
    "Ask for a piece (e.g. \"11/2020-B\") of a block that is not cut yet: the block goes to its chain's split step (the step whose form cuts it into pieces), with the piece in the note. Anyone who works the chain may ask. search_blocks gives the instanceId; show the owner first.",
    obj(
      {
        blockNumber: S('Block / item number of the whole block (or give instanceId)'),
        instanceId: S('Item UUID from search_blocks'),
        piece: S('The piece wanted, e.g. "11/2020-B"'),
        note: S('Optional note'),
      },
      [],
    ),
    WRITE,
  ),
  tool(
    'list_pick_up_blocks',
    'operations.read',
    'Pick-up steps this person may use (a step whose people take a waiting item themselves, e.g. Dressing picks a block lying at Gantry), each with the items waiting on the steps it picks from: instanceId, number, where it waits, since when. Optional q (number search). The owner turns a step into a pick-up step with update_process_step pickUp.',
    obj({ q: S('Part of the item number'), limit: N('Most items per step (default 50)') }),
    READ,
  ),
  tool(
    'pick_up_block',
    'operations.write',
    'Take a waiting item for a pick-up step: it leaves the step it waits on (e.g. Gantry), comes to this step (e.g. Dressing) and the task is yours. Returns taskId to fill its form with submit_task_form. Show the owner the item and step first.',
    obj(
      {
        stepKey: S('Pick-up step key (from list_pick_up_blocks)'),
        instanceId: S('Item UUID (from list_pick_up_blocks / search_blocks)'),
        blockNumber: S('Or the exact item number'),
      },
      ['stepKey'],
    ),
    WRITE,
  ),
  tool(
    'get_block_step_forms',
    'operations.read',
    "One item's steps with their forms, the slips filled for it on each step (with how many times each was edited), which steps were passed without a slip (missing), and whether you may fill / edit each. Use before fill_block_step / edit_block_step_slip.",
    obj({
      instanceId: S('Item UUID'),
      blockNumber: S('Or the exact item number'),
    }),
    READ,
  ),
  tool(
    'fill_block_step',
    'operations.write',
    "Fill a step's form for an item from its journey (a skipped or missed step, or a step ahead). dryRun=true (default) returns the form, the answers already filled from the item and which are locked; then send payload with dryRun=false. A step behind the item is recorded only (the item stays); a step ahead moves the item there and on. Show the owner the answers first.",
    obj(
      {
        instanceId: S('Item UUID'),
        blockNumber: S('Or the exact item number'),
        stepKey: S('Step key'),
        formId: S("Form UUID on that step (get_block_step_forms)"),
        payload: O('Answers by question key'),
        dryRun: B('true = only show the form and prefill (default true)'),
      },
      ['stepKey', 'formId'],
    ),
    WRITE,
  ),
  tool(
    'edit_block_step_slip',
    'operations.write',
    "Fix a filled slip of an item's step. dryRun=true (default) returns its current answers; then send only the answers to change in payload with dryRun=false. The old answers stay in its history (get_slip_changes). Allowed by the chain's stepData setting (managers + the step's doers by default). Show the owner the change first.",
    obj(
      {
        instanceId: S('Item UUID'),
        blockNumber: S('Or the exact item number'),
        stepKey: S('Step key'),
        submissionId: S('Slip UUID (get_block_step_forms)'),
        payload: O('Answers to change, by question key'),
        dryRun: B('true = only show the current answers (default true)'),
      },
      ['stepKey', 'submissionId'],
    ),
    WRITE,
  ),
  tool(
    'get_slip_changes',
    'operations.read',
    "Who changed which answer of an item's slip, from what to what, and when (oldest edit first).",
    obj(
      {
        instanceId: S('Item UUID'),
        blockNumber: S('Or the exact item number'),
        submissionId: S('Slip UUID'),
      },
      ['submissionId'],
    ),
    READ,
  ),
  tool(
    'get_factory_task',
    'operations.read',
    "One open factory task as the worker sees it: block details from the start form, step n of N, deadline / late, taiyari list and what is ticked, the step's form(s) with prefill (the values that put this block into the form — pass them inside payload when calling submit_ops_form on the worker's behalf), and who gets the next task. Also the skip / help reasons to use with skip_factory_task / block_factory_task.",
    obj({ taskId: S('Factory task UUID') }, ['taskId']),
    READ,
  ),
  tool(
    'set_task_kitting',
    'operations.write',
    'Tick the preparation (kitting) checklist on a factory task. Pass the full list of ticked items (unknown items are ignored). The worker\'s "Done" stays off until every item is ticked.',
    obj(
      {
        taskId: S('Factory task UUID'),
        done: A("Ticked items, exactly as in the step's kitting list"),
      },
      ['taskId', 'done'],
    ),
    WRITE,
  ),
  tool(
    'reassign_factory_task',
    'operations.write',
    'Give an open factory task (or help slip) to one person — the "Reassign?" action from the late alerts. The deadline stays as it was; the new person gets a bell. Owner / admin / manager only.',
    obj(
      {
        taskId: S('Factory task or help slip UUID'),
        toUserId: S('Member user UUID'),
        note: S('Optional note for the new person'),
      },
      ['taskId', 'toUserId'],
    ),
    WRITE,
  ),
  tool(
    'bulk_reassign_factory_tasks',
    'operations.write',
    'Give many open factory tasks (or help slips) to one person in one go, e.g. every task of a step that has no one. Find them with list_tasks (tab fms, assignedToId "nobody" = no person and shared with no one, or a stepId). Show the owner the count and the person first; needs confirm=true. Each task keeps its deadline and gets its own history line; the person gets a bell per task. Returns moved and the tasks that failed with the reason. At most 200 a call.',
    obj(
      {
        taskIds: A('Factory task or help slip UUIDs (max 200)'),
        toUserId: S('Member user UUID'),
        note: S('Optional note for the new person'),
        confirm: B('true after the owner said yes'),
      },
      ['taskIds', 'toUserId', 'confirm'],
    ),
    WRITE,
  ),

  // ── Worker / PC actions ────────────────────────────────────────────────────────────────────────
  tool(
    'skip_factory_task',
    'operations.write',
    '"Not required" on a factory task, with a reason. What happens follows Rules setup and the step\'s notRequired mode: skipped at once; skipped now and the PC confirms later; or the chain waits for the PC (confirm_first). A step set to off refuses. Allowed for the task\'s people or owner / admin / manager. Use a reason from settings skipReasons when it fits.',
    obj(
      {
        taskId: S('Factory task UUID'),
        reason: S('Why it is not needed'),
        note: S('Optional detail'),
      },
      ['taskId', 'reason'],
    ),
    WRITE,
  ),
  tool(
    'decide_not_required',
    'operations.write',
    'PC answers a pending "Not required" (list_factory_tasks shows notRequired status). approve=true: a waiting chain moves on now. approve=false: the step goes back to the doer — if the chain already moved on, it comes back as a side task and the running step continues. Only the Rules setup confirm list / PC, or owner / admin / manager.',
    obj(
      {
        taskId: S('Factory task UUID'),
        approve: B('true = OK, false = it is required'),
        note: S('Optional note to the doer'),
      },
      ['taskId', 'approve'],
    ),
    WRITE,
  ),
  tool(
    'hold_factory_task',
    'operations.write',
    "Put an open chain step (a block at its step) on hold with one of the owner's hold reasons (get_task_engine_setup → settings.hold.reasons). It leaves every worker list; the deadline stops only for a reason with pausesClock and only if the work is not late yet (late stays late). Who may: the reason's holdBy (the owner always). until = optional date to remind the holder.",
    obj(
      {
        taskId: S('Factory task UUID'),
        reasonId: S('Hold reason id'),
        note: S('Why (required when the reason says so)'),
        until: S('Optional ISO date to look at it again'),
      },
      ['taskId', 'reasonId'],
    ),
    WRITE,
  ),
  tool(
    'release_held_task',
    'operations.write',
    "Release a held chain step: back on the worker's list with the time that was left (or its old deadline when the clock did not stop). Who may: the reason's releaseBy (the owner always).",
    obj({ taskId: S('Held factory task UUID'), note: S('Optional note') }, [
      'taskId',
    ]),
    WRITE,
  ),
  tool(
    'list_held_tasks',
    'operations.read',
    'Every held chain step, oldest first: block, step, chain, reason, who held it, days held, the "until" date, whether the caller may release it.',
    obj({}),
    READ,
  ),
  tool(
    'block_factory_task',
    'operations.write',
    'OLD reason-only form — refused while Rules setup requires solutions (default); use raise_help_slip. "Blocked" on a factory task: the task is marked blocked (still counted late) and a help slip goes to the PC set in settings, with bell + WhatsApp. reason from settings helpSlip.reasons; need = what is needed and the worker\'s own fix; etaDays = days to finish once sorted.',
    obj(
      {
        taskId: S('Factory task UUID'),
        reason: S('What is stuck'),
        need: S('What is needed'),
        etaDays: N('Days to finish after it is sorted (0-60)'),
      },
      ['taskId', 'reason'],
    ),
    WRITE,
  ),
  tool(
    'resolve_help_slip',
    'operations.write',
    'PC closes a help slip ("Resolved"): the blocked task opens again and its people are told. Use list_factory_tasks filter=help_slips to find slip ids.',
    obj(
      {
        helpSlipId: S('Help slip task UUID'),
        note: S('What was done, e.g. "material arrives tomorrow morning"'),
      },
      ['helpSlipId'],
    ),
    WRITE,
  ),
  // ── Checklist Master (Phase 2 S2) ──────────────────────────────────────────────
  tool(
    'list_checklists',
    'operations.read',
    'Checklist Master: repeating work (daily / weekly / fortnightly / monthly / quarterly / yearly) the system creates by the calendar. Each row: id, title, department, groupIds (owner groups), doer, frequency {kind, weekdays 0=Sun..6, monthDays, months, time "HH:MM"}, proof (none | photo | number), grace minutes, holiday rule, startsOn, active, locked (started — only owner / PC change it now), status (active | paused | stopped), pausedUntil, endsOn, skipDates, escalateTo, remindBeforeMinutes, nextDue, and lastFourWeeksPct (% not done, negative).',
    obj({
      groupId: S(
        'Owner group id (list_work_groups) — includes its sub-groups; "none" = in no group',
      ),
    }),
    READ,
  ),
  tool(
    'save_checklist',
    'operations.write',
    'Create a checklist (no id) or change one (id; send only what changes). Fields: title, department, groupIds (owner group ids, replace list), doerUserId, frequency {kind: daily | weekly | fortnightly | monthly | quarterly | yearly, weekdays [0-6] (daily: which days, default all; weekly: the day, default Monday), monthDays [1-31] (31 = last day of a short month; fortnightly default 1 and 15), months [1-12] (quarterly default Jan/Apr/Jul/Oct), time "HH:MM"}, proofType none | photo | number, formId / formPrefill (Done = fill that Ops Form each time; the doer gets the same form screen as a chain step), graceMinutes (null = org rule), holidayRule next_working_day | previous_working_day | skip, startsOn "YYYY-MM-DD", active. Changes apply from the next occurrence. Only owner / admin / PC (or a manager before it starts).',
    obj({
      id: S('Checklist id to change; leave out to create'),
      title: S('What to do'),
      department: S('Department'),
      groupIds: A('Owner group ids (replace list)'),
      doerUserId: S('Who does it (member id)'),
      frequency: O('How often (see description)'),
      proofType: S('none | photo | number'),
      graceMinutes: N('Minutes after the time still counted on time'),
      holidayRule: S('next_working_day | previous_working_day | skip'),
      startsOn: S('First day, YYYY-MM-DD'),
      active: B('On / off'),
      endsOn: S('Last day it runs, YYYY-MM-DD (null = no end)'),
      escalateTo: A('Member ids told when it is missed (replace list)'),
      remindBeforeMinutes: N(
        'Remind the doer this many minutes before (5–1440; null = off)',
      ),
      formId: S(
        'Done = fill this Ops Form each time (list_ops_forms); null takes it off',
      ),
      formPrefill: O(
        'Answers the form opens with, {questionKey: answer}; locked for the doer',
      ),
    }),
    WRITE,
  ),
  tool(
    'get_checklist',
    'operations.read',
    'One checklist in full: settings, status, the next 10 days it runs (holiday shift, pauses and skips applied), every occurrence of the last `days` (default 90) with outcome on_time | late | missed | skipped | overdue | upcoming, doer and proof, done-on-time % per week, and the change log (who changed what).',
    obj({ id: S('Checklist id'), days: N('History days (7–365)') }, ['id']),
    READ,
  ),
  tool(
    'checklist_action',
    'operations.write',
    'Owner control on checklists (one id or many ids): pause (date = through that day, runs again after; no date = until resumed), resume, stop (date = last day, default today), skip (one day, default the next one; that task goes if not started), handover (toUserId from date, default today — open tasks from that day move too), duplicate (a paused copy), groups (groupIds replace), delete (needs confirm=true). Show the owner what will change first.',
    obj(
      {
        action: S(
          'pause | resume | stop | skip | handover | duplicate | groups | delete',
        ),
        id: S('One checklist id'),
        ids: A('Many checklist ids (bulk; not for skip / duplicate)'),
        date: S('YYYY-MM-DD (pause / stop / skip / handover)'),
        toUserId: S('handover: new doer member id'),
        groupIds: A('groups: owner group ids'),
        confirm: B('delete: must be true'),
      },
      ['action'],
    ),
    WRITE,
  ),
  tool(
    'delete_checklist',
    'operations.write',
    'Stop and remove a checklist: no new occurrences; open ones not yet due are removed (done / missed history stays). Requires confirm=true.',
    obj({ id: S('Checklist id'), confirm: B('Must be true') }, [
      'id',
      'confirm',
    ]),
    WRITE,
  ),
  // ── Delegation + PC follow-up (Phase 2 S3) ─────────────────────────────────────
  tool(
    'create_delegation',
    'operations.write',
    'Give work to the team ("Assign work"). Read what the owner said yourself (any language): one task per person per job, short title in their words, deadline only if they said one (if Rules setup → delegation → date required is on, ask the owner for one), photo proof only if they asked. Get each assigneeUserId from list_members — if a name is unknown or matches more than one person, ask the owner, never guess. Show the tasks to the owner, then send tasks = [{title, assigneeUserId, dueAt (ISO or null), proofType none|photo|number, priority low|medium|high|urgent (default medium; urgent only if the owner said so), groupIds (owner group ids, optional), formId (optional: Done = fill this Ops Form — get it from list_ops_forms; the doer gets the same form screen as a chain step and the task closes when the form is sent), formPrefill (optional {questionKey: answer} the form opens with; those answers stay locked for the doer)}] with confirm=true (+ whatsapp=true to also WhatsApp each doer) → creates them. Owner / admin / manager / PC only.',
    obj({
      tasks: A('Tasks the owner checked', {
        type: 'object',
        additionalProperties: true,
      }),
      whatsapp: B('Also WhatsApp each doer'),
      confirm: B('true = create the tasks'),
    }),
    WRITE,
  ),
  tool(
    'change_task_due',
    'operations.write',
    'Move a task\'s due date ("nayi commitment date" after a call). Each move is counted: per Rules setup, 1 move = Yellow, 2 = Red for delegations. Allowed for who gave the task, the PC, or a manager. Late alerts start again from the new date.',
    obj(
      {
        taskId: S('Task UUID'),
        dueAt: S('New due date-time, ISO 8601'),
        note: S('Why (shown to the doer)'),
      },
      ['taskId', 'dueAt'],
    ),
    WRITE,
  ),
  tool(
    'get_follow_up',
    'operations.read',
    "PC's follow-up board: counts (overdue, delegations Red, help slips open, Not required waiting), the overdue list to phone (doer, phone or null, how late, date moves), and the delegation sheet (Red first, with who gave it and how many times the date moved). PC / manager only.",
    obj({
      groupId: S(
        'Owner group id (list_work_groups) — includes its sub-groups; "none" = in no group',
      ),
    }),
    READ,
  ),
  tool(
    'list_delegations',
    'operations.read',
    'Delegation register — done and open work given with "Assign work" (and owner Office tasks), any period. Use for "how many tasks did Saurabh assign this month, and how many were on time", "Palak ke poore hue kaam", "kaunse kaam 2 baar date badli". Filters: doerUserId, givenByUserId (ids from list_members), status open | done | all (default), timing on_time | late (done work only), colour red | yellow | green, dateField given (default) | done | due with from / to "YYYY-MM-DD" (org time zone, both days included), q (words in the title), limit (default 50, max 200). needs=waiting lists only work waiting on the giver side (a Done to check, or more time asked). Returns tally over every match (total, open, done, doneOnTime, doneLate, red, yellow, green) and rows: title, status, colour, doer, givenBy, givenAt, dueAt, firstDueAt, dueChangeCount, doneAt, doneLate, proofType, remark (what the doer wrote on Done), check (pending | ok | sent_back), timeAsk {dueAt, reason} when waiting, lastUpdate {note, at}, followUpOf / nextTaskId; more=true when rows were cut. Owner / manager / PC see all; others only work given by or to them.',
    obj({
      doerUserId: S('Who does it'),
      givenByUserId: S('Who gave it'),
      status: S('open | done | all'),
      timing: S('Done work only: on_time | late'),
      colour: S('red | yellow | green'),
      dateField: S('given | done | due — which date from / to filter'),
      from: S('First day, YYYY-MM-DD'),
      to: S('Last day, YYYY-MM-DD'),
      q: S('Words in the title'),
      needs: S('waiting = a Done to check or more time asked'),
      groupId: S(
        'Owner group id (list_work_groups) — includes its sub-groups; "none" = in no group',
      ),
      limit: N('Max rows (default 50, max 200)'),
    }),
    READ,
  ),
  tool(
    'remind_overdue',
    'operations.write',
    'Remind every late doer at once: one bell + WhatsApp each (from the Task Engine notifier number) listing their overdue checklists, delegations, chain steps and material tasks, in their language. FIRST call without send → preview: per person the tasks and whether WhatsApp reaches them (ready | no_phone | no_notifier | daily_cap | test_mode). Show that to the owner; only after they say yes call again with send=true. userIds limits it to some people. Shared "open to everyone" tasks are left out (sharedLeftOut). Counts toward the per-person daily WhatsApp cap. Owner / manager / PC only. No Leadhood AI is used.',
    obj({
      userIds: A('Only these people (default: everyone who is late)'),
      send: B('true = send now (after the owner saw the preview)'),
    }),
    WRITE,
  ),
  tool(
    'update_delegation',
    'operations.write',
    'Change an open delegation: title, description, assigneeUserId (give it to someone else — they get "New task", the old doer is told), proofType none | photo | number, priority low | medium | high | urgent, formId / formPrefill (Done = fill that Ops Form; null takes it off). Send only what changes. The due date is NOT changed here: use change_task_due, which counts each move. whatsapp=true also WhatsApps the doer. Allowed for who gave it, the PC or a manager.',
    obj(
      {
        taskId: S(
          'Delegation task UUID (from list_delegations / get_follow_up)',
        ),
        title: S('What to do'),
        description: S('More detail'),
        assigneeUserId: S('New doer (member id)'),
        groupIds: A('Owner group ids (replace list)'),
        proofType: S('none | photo | number'),
        priority: S('low | medium | high | urgent'),
        formId: S(
          'Done = fill this Ops Form (list_ops_forms); null takes the form off',
        ),
        formPrefill: O(
          'Answers the form opens with, {questionKey: answer}; locked for the doer',
        ),
        whatsapp: B('Also WhatsApp the doer'),
      },
      ['taskId'],
    ),
    WRITE,
  ),
  tool(
    'cancel_delegation',
    'operations.write',
    "Call off an open delegation that is no longer needed or went to the wrong person: it leaves the doer's list and does not count in anyone's score; the doer gets a bell with the reason. Done work cannot be cancelled. Confirm with the owner first, then send confirm=true. Allowed for who gave it, the PC or a manager.",
    obj(
      {
        taskId: S('Delegation task UUID'),
        reason: S('Why (shown to the doer)'),
        confirm: B('Must be true'),
      },
      ['taskId', 'confirm'],
    ),
    {
      openWorldHint: false,
      readOnlyHint: false,
      destructiveHint: true,
    },
  ),
  tool(
    'check_delegation',
    'operations.write',
    "Check a Done delegation that waits for the giver (Rules setup → delegation → giver check; find them with list_delegations needs=waiting, check=pending). ok=true closes it as OK; ok=false sends it back to the doer as open work — note (why) is required and the doer gets a bell with it. Show the doer's remark to the owner and ask before sending back. Allowed for who gave it, the PC or a manager.",
    obj(
      {
        taskId: S('Delegation task UUID'),
        ok: B('true = OK, false = send back'),
        note: S('Why it goes back (required when ok=false)'),
      },
      ['taskId', 'ok'],
    ),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'decide_delegation_time',
    'operations.write',
    "Answer a doer's ask for more time on a delegation (list_delegations needs=waiting shows timeAsk {dueAt, reason}). ok=true moves the due date to the asked date (counted as a date change for the colour, like change_task_due); ok=false keeps the date and tells the doer, with note. Ask the owner first. Allowed for who gave it, the PC or a manager.",
    obj(
      {
        taskId: S('Delegation task UUID'),
        ok: B('true = give the time, false = no'),
        note: S('Optional note to the doer'),
      },
      ['taskId', 'ok'],
    ),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  ),
  // ── Help Slip v2 (Phase 2 S4) ──────────────────────────────────────────────────
  tool(
    'raise_help_slip',
    'operations.write',
    'Help Slip on any open task (chain step, checklist, delegation): problem + the doer\'s own solutions (as many as Rules setup requires, default 3, all different), optional category (from Rules setup → routes to its solver) or routeToUserId. The task becomes "atka" (still counts late) until the solver answers. Solvers see it in the app now and in the WhatsApp digest at the digest times.',
    obj(
      {
        taskId: S('Task the doer is stuck on'),
        problem: S('What is wrong'),
        solutions: A("The doer's own solutions"),
        category: S('Category label from Rules setup'),
        routeToUserId: S('Send to this member instead'),
        noIdea: B('Doer has no solution ("No idea") — allowed per Rules setup'),
      },
      ['taskId', 'problem'],
    ),
    WRITE,
  ),
  tool(
    'answer_help_slip',
    'operations.write',
    "Answer a Help Slip: chosen = the solution number (1..n) to go with, or 0 with note for your own answer. The doer is told on WhatsApp and the task opens again. Only the slip's solvers (or a manager).",
    obj(
      {
        slipId: S('Help slip task UUID'),
        chosen: N('Solution number, 0 = own answer in note'),
        note: S('Extra words for the doer'),
      },
      ['slipId'],
    ),
    WRITE,
  ),
  // ── Worker questions (docs/task-engine-questions-plan.md Q6) ────────────────────
  tool(
    'list_questions',
    'operations.read',
    'Worker questions (sawaal) on a task or to the office. scope: forMe (waiting for my answer, default) | mine (I asked) | all (needs the questions permission — owner always). Optional status open | answered | closed, taskId. Each row: id, kind (question | inquiry), status, taskId, taskTitle, openedByName, lastMessage, unread. Never affects any score.',
    obj({
      scope: S('forMe | mine | all', { enum: ['forMe', 'mine', 'all'] }),
      status: S('open | answered | closed', {
        enum: ['open', 'answered', 'closed'],
      }),
      taskId: S('Only the questions of this task'),
    }),
    READ,
  ),
  tool(
    'get_question',
    'operations.read',
    'One question thread with every message (author, text, photo / voice storage key, time). Only the asker, whoever it is with now, or someone with the questions permission.',
    obj({ threadId: S('Question thread UUID') }, ['threadId']),
    READ,
  ),
  tool(
    'answer_question',
    'operations.write',
    'Answer (or add a message to) a worker question. The asker is told by bell / WhatsApp as the owner set in questions.answerChannels. Only the asker, whoever it is with now, or someone with the questions permission.',
    obj(
      {
        threadId: S('Question thread UUID'),
        body: S('The answer, up to 1000 characters'),
      },
      ['threadId', 'body'],
    ),
    WRITE,
  ),
  tool(
    'close_question',
    'operations.write',
    'Close a worker question thread (no more messages). Same people as answer_question.',
    obj({ threadId: S('Question thread UUID') }, ['threadId']),
    WRITE,
  ),
  // ── Scoreboard (Phase 2 S6) ────────────────────────────────────────────────────
  tool(
    'get_scoreboard',
    'operations.read',
    "Weekly scoreboard. team=true → the team (owner / admin / PC; a manager gets their team), worst first: planned, done, late, % not done, % late (negative, with Green/Yellow/Red from Rules setup) and this week's signed target or none (pending). Otherwise one person (userId, default yourself; others only for owner / manager / PC): the week, by kind of work, a 4-week trend, last week's promise kept or not, and this week's promise. week = \"YYYY-MM-DD\" (its first day); default = the last closed week. Use it to run the Monday meeting.",
    obj({
      team: B('Team view'),
      userId: S('One person (default: you)'),
      week: S('Week start, YYYY-MM-DD (default: last closed week)'),
      groupId: S(
        'Owner group id (list_work_groups) — includes its sub-groups; "none" = in no group',
      ),
    }),
    READ,
  ),
  tool(
    'sign_commitment',
    'operations.write',
    "Sign this week's promise for yourself (or, as owner / PC, for userId): notDonePct and/or latePct as negative % (5 means −5%). Once signed it is locked (Rules setup); owner / PC can still change it with a reason, and the change is logged.",
    obj({
      userId: S('Whose promise (default: you)'),
      notDonePct: N('% not done target, e.g. -10'),
      latePct: N('% late target, e.g. -5'),
      reason: S('Why it changed (needed when changing a signed one)'),
    }),
    WRITE,
  ),
  tool(
    'get_my_work',
    'operations.read',
    "A person's open work, the way they see it on My Work: checklists, delegations, chain steps (FMS) and material tasks with due time, lateness and proof needed; their open help slips and slips waiting on them; this week's score; and \"Not required\" requests waiting for them. userId = whose (default: you; others only for owner / manager / PC). Labels come in that person's language.",
    obj({ userId: S('Whose work (default: you)') }),
    READ,
  ),
  tool(
    'list_help_slips',
    'operations.read',
    'Help slips a person raised (problem, their solutions, who must answer, answered or not, the answer). userId = whose (default: you; others only for owner / manager / PC). For slips waiting on someone to answer, use get_my_work (helpSlips).',
    obj({ userId: S('Whose slips (default: you)') }),
    READ,
  ),
  tool(
    'set_task_engine_language',
    'operations.write',
    "Language for app screens (web + phone app), errors and WhatsApp messages: english (default), hindi (Devanagari), hinglish, russian, chinese, vietnamese, arabic, turkish, spanish, portuguese, french or indonesian. When the owner sets their own language it also becomes the org default. With userId: that person's own choice (default = follow the org default); a person may set their own, owner / admin / manager anyone's. Without userId: the org default (owner / admin / manager). Typed text (task titles, problems) is never translated.",
    obj(
      {
        language: {
          type: 'string',
          enum: [...APP_LANGUAGES, 'default'],
          description:
            'One of the app languages; default = the person follows the org default',
        },
        userId: S('A person (omit for the org default)'),
      },
      ['language'],
    ),
    WRITE,
  ),
  tool(
    'get_task_engine_language',
    'operations.read',
    'The Task Engine language of the caller: language (the one in use), mine (their own choice, null = follows the org) and orgDefault. Change it with set_task_engine_language.',
    obj({}),
    READ,
  ),
  tool(
    'get_task_engine_status',
    'operations.read',
    'Does this org run a Task Engine chain (an active chain with steps)? The web shows "My work" only then.',
    obj({}),
    READ,
  ),
  tool(
    'search_task_engine',
    'operations.read',
    'Search the factory work (the Tasks page search): item / block numbers, info answers, task titles and people. Returns the items and tasks that match, with their step, status and who has them. Only what the caller may see.',
    obj(
      {
        q: S(
          'Words to search, e.g. a block number or a customer name (max 100 characters)',
        ),
      },
      ['q'],
    ),
    READ,
  ),
  tool(
    'get_task_overview',
    'operations.read',
    "One task's overview (the task drawer header): the item, where it is in the chain (steps done, this step, what comes next), who did each step and when, and the latest slips. Use get_factory_task for the forms and kitting of the task.",
    obj({ taskId: S('Task UUID') }, ['taskId']),
    READ,
  ),
  tool(
    'submit_task_form',
    'operations.write',
    "Fill a form that is on a task (the task drawer's form button): formId must be one of the task's forms (get_factory_task). payload = answers by field key (get_ops_form for the keys); the item / block of the task is filled in for you. When the form closes the step, the chain moves on. Show the answers to the user before sending. onBehalfOf (a member the task belongs to): the step stays that member's task and counts in their score, and the record says you did it for them — owner / admin / manager, or a team role that may fill for its team.",
    obj(
      {
        taskId: S('Task UUID'),
        formId: S('Form UUID from the task'),
        payload: O('Answers keyed by form field key'),
        clientSubmissionId: S(
          'Optional 8-64 letters/digits/-/_ so a retry does not save twice',
        ),
        onBehalfOf: S('Member user UUID the step is done for (it stays their task)'),
      },
      ['taskId', 'formId', 'payload'],
    ),
    WRITE,
  ),
  tool(
    'set_task_urgent',
    'operations.write',
    "Mark items as urgent (or not) from Planning: urgent items go to the top of their step's list and of the doers' work. taskIds = the planning / open task ids (list_planning). Allowed for who may plan that step.",
    obj(
      {
        taskIds: A('Task UUIDs (max 200)'),
        urgent: B('true = urgent, false = normal again'),
      },
      ['taskIds', 'urgent'],
    ),
    WRITE,
  ),
  tool(
    'get_my_task_access',
    'operations.read',
    "What the caller may do in the Task Engine (owner Settings → Permissions): each area (chains, groups, settings, health, reassign, questions, history…) with true / false, plus whether they are a PC. Use it before setup changes to explain a 'not allowed'.",
    obj({}),
    READ,
  ),
  tool(
    'mark_delegation_done',
    'operations.write',
    'Doer: mark a delegation (work given to me) as Done. remark = what was done; proof = files / number when the giver asked for proof (Rules setup → delegation proof). next = {dueAt, note} for a repeat with a new date when the delegation allows it. If the giver checks Done work it waits for their OK (check_delegation). Only the person who has the delegation.',
    obj(
      {
        taskId: S('Delegation task UUID (list_delegations or get_my_work)'),
        remark: S('What was done'),
        proof: O(
          'Proof when asked: {files: [uploaded file URLs], number: "..."}',
        ),
        next: O('Optional follow-up: {dueAt: ISO date-time, note}'),
      },
      ['taskId'],
    ),
    WRITE,
  ),
  tool(
    'ask_delegation_time',
    'operations.write',
    'Doer: ask the giver for more time on a delegation. dueAt = the new date asked for (ISO), reason = why. The giver says yes or no (decide_delegation_time). Only when the owner allows doers to ask, one ask at a time.',
    obj(
      {
        taskId: S('Delegation task UUID'),
        dueAt: S('New due date-time asked for (ISO)'),
        reason: S('Why more time is needed'),
      },
      ['taskId', 'dueAt'],
    ),
    WRITE,
  ),
  tool(
    'add_delegation_progress',
    'operations.write',
    'Doer: send a progress update on a delegation (shown to the giver, no score change). Only when progress updates are on in the delegation rules.',
    obj(
      {
        taskId: S('Delegation task UUID'),
        note: S('The update (max 1000 characters)'),
      },
      ['taskId', 'note'],
    ),
    WRITE,
  ),
  tool(
    'get_question_options',
    'operations.read',
    'Before ask_question: whether questions are on, who a question goes to (the route the owner set, or the people the asker may pick), whether files can be attached and limits. taskId = for a question on that task; omit for a general inquiry.',
    obj({ taskId: S('Task UUID (omit for a general inquiry)') }),
    READ,
  ),
  tool(
    'ask_question',
    'operations.write',
    'Ask a question (sawaal) on a task, or a general inquiry to the office without taskId. It goes to the people the owner set (or pickUserId when get_question_options allows picking) and shows in their list_questions. Never scored and never blocks the task (that is raise_help_slip). Show the question to the user before sending.',
    obj(
      {
        taskId: S('Task UUID (omit for a general inquiry)'),
        body: S('The question'),
        pickUserId: S(
          'Who to ask, when picking is allowed (get_question_options)',
        ),
      },
      ['body'],
    ),
    WRITE,
  ),
];
