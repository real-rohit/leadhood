/**
 * Meta engine over MCP (package M4, modules/meta-engine). Same service and roles as REST
 * (meta-ads/engine/*): reads for owner / admin / manager, runs, settings and decisions for owner /
 * admin. Approving a proposal, undoing a change and changing the settings are a person's decision
 * (an AI employee is refused). Dispatched by McpMetaEngineExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

export const MCP_META_ENGINE_TOOLS: McpToolDef[] = [
  {
    name: 'get_meta_engine_report',
    scope: 'meta.read',
    description:
      "The Meta engine owner page in one call: settings (mode off / propose / apply, kill switch, daily budget ceiling, hands-off campaigns, pause rules) with the caps in force, the latest run (yesterday's and the window's money picture: spend → leads → qualified → visits → sales → sale value with the cost of each, sales from the sales ledger on ad leads; every decision with outcome apply / propose / skip and the rule or cap behind it, the change id when applied; notes on what it could not do and why), open proposals and the recent change log with undo. Owner, admin or manager.",
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'list_meta_engine_runs',
    scope: 'meta.read',
    description: 'Past runs of the Meta engine (daily, by hand, from an AI client, dry runs) with counts applied / proposed / skipped. get_meta_engine_run gives one run in full.',
    inputSchema: obj({ limit: N('1-100, default 20') }),
    annotations: READ,
  },
  {
    name: 'get_meta_engine_run',
    scope: 'meta.read',
    description: 'One Meta engine run in full: money picture, every decision with before / after, reason, evidence numbers (spend, leads, qualified, visits, sales, sale value, cost per each, the account cost per qualified lead), outcome and the cap that stopped it, notes.',
    inputSchema: obj({ runId: S('Run id from list_meta_engine_runs') }, ['runId']),
    annotations: READ,
  },
  {
    name: 'list_meta_engine_proposals',
    scope: 'meta.read',
    description:
      'Open proposals waiting for the owner: pause an ad, raise or lower a daily budget (at most 20% per change, once a day per ad set), or make a new creative for a tired ad, each with the reason, the evidence numbers and why it was not applied automatically (blockedBy: mode_propose, kill_switch, no_ceiling, too_young, learning, learning_limited, min_spend, min_sample, cpq_not_far_above, has_sales, last_running_ad, run_limit, needs_person).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'approve_meta_engine_proposal',
    scope: 'meta.write',
    description:
      "Owner/admin: apply one proposal on Meta (pause, or set the daily budget). The owner caps still apply (ceiling, 20% step, one budget change per ad set per day). Logged in the change log: undo_meta_engine_change puts it back. Show the proposal with its numbers to the owner first and call with confirm true only after they say yes. A new-creative proposal cannot be approved here: make a campaign draft.",
    inputSchema: obj({ proposalId: S('Proposal id'), confirm: B('Must be true') }, ['proposalId', 'confirm']),
    annotations: WRITE,
  },
  {
    name: 'reject_meta_engine_proposal',
    scope: 'meta.write',
    description: 'Owner/admin: reject one proposal (nothing changes on Meta; the engine does not apply it again today).',
    inputSchema: obj({ proposalId: S('Proposal id'), note: S('Why (optional)') }, ['proposalId']),
    annotations: WRITE,
  },
  {
    name: 'get_meta_engine_settings',
    scope: 'meta.read',
    description: 'Meta engine settings with the caps in force (owner caps made no looser than the hard caps in code: 20% per change, one budget change per ad set per day, 10 automatic changes per run) and whether apply mode can apply now (needs mode apply, kill switch off and a daily budget ceiling).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_meta_engine_settings',
    scope: 'meta.write',
    description:
      "Owner/admin: change the Meta engine settings. Only the fields given change. mode: off (nothing runs), propose (daily proposals only), apply (applies pauses and budget moves inside the caps; without a daily budget ceiling it only proposes). killSwitch true stops every automatic change at once. Show the change to the owner before you save it; switch to apply only when the owner asks.",
    inputSchema: obj({
      mode: { type: 'string', enum: ['off', 'propose', 'apply'] },
      killSwitch: B('Stop all automatic changes'),
      dailyBudgetCeiling: N('Total daily budget of everything running never goes above this (ad account currency, at least 100); null clears it (then nothing is applied)'),
      handsOffCampaignIds: { type: 'array', items: { type: 'string' }, description: 'Meta campaign ids the engine never touches (list_meta_campaigns)' },
      windowDays: N('Days of results the decisions read: 3, 7, 14 or 30'),
      minSpendForPause: N('An ad is paused automatically only after spending at least this'),
      minLeadsForPause: N('… and bringing at least this many leads (3-1000)'),
      pauseCpqMultiple: N("… and costing at least this many times the account's cost per qualified lead (1.5-10)"),
      learningDays: N('Nothing younger than this many days is changed automatically (3-30)'),
      runHour: N('Hour of the day the daily loop runs, 0-23 (org time zone)'),
      notifyOwner: B('Daily summary to owners and admins'),
    }),
    annotations: WRITE,
  },
  {
    name: 'run_meta_engine',
    scope: 'meta.write',
    description:
      'Owner/admin: run the Meta engine now. dryRun true (default) decides and records the run but saves no proposal and changes nothing on Meta: use it to show the owner what the engine would do. dryRun false runs the real loop (needs mode propose or apply; apply mode changes Meta inside the caps) and only after the owner says so.',
    inputSchema: obj({ dryRun: B('Default true') }),
    annotations: WRITE,
  },
  {
    name: 'undo_meta_engine_change',
    scope: 'meta.write',
    description: 'Owner/admin: undo one change from the change log (pause or budget), putting back the value from before. Show the change first; call with confirm true after the owner says yes.',
    inputSchema: obj({ changeId: S('Change id from get_meta_engine_report → changes'), confirm: B('Must be true') }, ['changeId', 'confirm']),
    annotations: WRITE,
  },
];
