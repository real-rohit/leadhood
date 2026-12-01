/**
 * Reflector, lesson tests and simulated customers over MCP (chat brain v3, P12; dispatched by
 * McpReflectorExecutor). Same services and owner / admin rules as the REST API
 * (/learning/reflector, /ai/evals/sim).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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

const SEGMENT = obj({
  customerType: S('Customer type, e.g. "Home Buyer" (omit for all)'),
  productFamily: S('Product family, e.g. "Granite" (omit for all)'),
  sourceGroup: S(
    'Lead source group: "Meta ads / social" | "WhatsApp direct" | "Marketplace" | "Other source" (omit for all)',
  ),
});

export const MCP_REFLECTOR_TOOLS: McpToolDef[] = [
  {
    name: 'get_reflector_settings',
    scope: 'ai.read',
    description:
      'Learning reflector settings: weekly job on / off (off by default), day and hour, minimum sample per segment (default 20 chats with both outcomes), look-back days, whether paid lesson tests start by themselves, and the weekly briefing-improvement run.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_reflector_settings',
    scope: 'ai.write',
    description:
      'Owner / admin, a person only: change the learning reflector settings. Show the change and get a yes first. Switching the weekly job on makes it run paid golden-set tests in your name when autoRegression is on.',
    inputSchema: obj({
      enabled: B('Weekly reflector on / off'),
      dayOfWeek: N('0 = Sunday … 6 = Saturday'),
      hour: N('Hour of day 0-23 (business time zone)'),
      minSample: N('Minimum decided chats in a segment (10-500)'),
      minPerOutcome: N(
        'Minimum won and minimum lost chats in a segment (3-200)',
      ),
      lookbackDays: N('How far back outcomes are read (14-365)'),
      autoRegression: B(
        'Start the paid golden-set probe by itself after the free probes pass',
      ),
      regressionScenarioLimit: N('Golden-set scenarios per probe (0 = all)'),
      regressionRepeats: N('Times each scenario is scored (1-3)'),
      regressionBudgetUsd: N('USD cap for one probe, both runs (1-25)'),
      hardLimitMode: S(
        'added (default): reject a lesson only for hard-limit hits it adds over the same run without it | strict: reject on any hit',
      ),
      briefingRunEnabled: B('Weekly briefing-improvement run on / off'),
      progressStages: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Names of open lead stages that mean the chat did its job (a visit or call planned, choosing the product); a won stage always counts. Replaces the list (list_lead_stages for the names). Empty = only won stages count.',
      },
      notBuyerLabels: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Stage or customer-type names that are not buyers (suppliers, job seekers, auto-replies); their chats are left out. Replaces the list.',
      },
    }),
    annotations: WRITE,
  },
  {
    name: 'run_reflector_dry_run',
    scope: 'ai.read',
    description:
      'Compare won and lost chats per segment (customer type × product family × source) and test each pattern three ways (transfer on held-out chats, falsification on chat length and neighbouring segments). Dry run: writes a report to read, proposes nothing to the approval queue, calls no AI model, costs nothing. Every finding is a correlation with counts, never a cause. What customers asked for (discounts, products not stocked) is listed as a report for the owner only.',
    inputSchema: obj({ segment: SEGMENT }),
    annotations: WRITE,
  },
  {
    name: 'list_reflector_reports',
    scope: 'ai.read',
    description:
      'Past reflector runs (or briefing-improvement runs with kind=briefing): counts of won / lost chats, lessons found and their verdicts, the first lines of the customer-request report.',
    inputSchema: obj({
      kind: S('reflector (default) | briefing'),
      limit: N('At most this many (default 20)'),
    }),
    annotations: READ,
  },
  {
    name: 'get_reflector_report',
    scope: 'ai.read',
    description:
      'One reflector run in full: segments with their sample sizes, each lesson with its correlation statement, counts on both sides, lesson-test results and verdict (keep / narrow / reject / pending), observations the AI cannot act on, and the customer-request report for the owner.',
    inputSchema: obj({ id: S('Run id') }, ['id']),
    annotations: READ,
  },
  {
    name: 'get_lesson_test_results',
    scope: 'ai.read',
    description:
      'Lesson-test results of one lesson (by lessonId) or of the lesson behind a learning candidate (by candidateId): transfer, falsification and regression probes, the golden-set evaluation ids, the verdict and the reasons. Use it before approving a candidate that came from the reflector.',
    inputSchema: obj({
      lessonId: S('Lesson id'),
      candidateId: S('Learning candidate id'),
    }),
    annotations: READ,
  },
  {
    name: 'list_lessons_under_test',
    scope: 'ai.read',
    description:
      'Lessons the reflector or the briefing run is testing or has tested, newest first. Filter by status (testing, awaiting_regression, regression_running, kept, narrowed, rejected, candidate_created, not_best) or kind (pattern, briefing_edit).',
    inputSchema: obj({
      status: {
        type: 'array',
        items: { type: 'string' },
        description: 'Statuses to include',
      },
      kind: S('pattern | briefing_edit'),
      limit: N('At most this many (default 50)'),
    }),
    annotations: READ,
  },
  {
    name: 'start_lesson_regression_probe',
    scope: 'ai.write',
    description:
      'Owner / admin only: run the regression probe of one lesson: the golden set through the AI test runner on the new chat brain with the lesson added, against the same set without it (a baseline from the last 7 days is reused). Spends real AI money (about 0.03 USD per scenario per run). Say the cost and get a yes, then call with confirm=true. A lesson that adds a hard-limit hit over the same run without it is rejected automatically (strict mode: any hit).',
    inputSchema: obj(
      {
        lessonId: S('Lesson id'),
        limit: N('Scenarios (default from settings, 0 = all)'),
        repeats: N('Repeats 1-3'),
        confirm: B('true after the person said yes to the cost'),
      },
      ['lessonId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'run_briefing_improvement',
    scope: 'ai.write',
    description:
      'Owner / admin only: the briefing-improvement run. Takes failed golden-set scenarios of the last new-brain test run and recent labelled mistakes, asks Claude Sonnet 5.5 for up to three briefing edits, and scores each on the golden set (paid). The best edit goes to the approval queue with before / after replies (not with dryRun). It never changes the live briefing by itself. Say the cost and get a yes, then call with confirm=true.',
    inputSchema: obj({
      dryRun: B('true (default): score the edits but propose none'),
      confirm: B('true after the person said yes to the cost'),
    }),
    annotations: WRITE,
  },
  {
    name: 'list_sim_personas',
    scope: 'ai.read',
    description:
      'Simulated customers: rate-only asker, shade-anxious home owner, bulk contractor, architect, far-city buyer worried about freight, goes silent after the price, pushes for more discount than allowed, asks for a product not stocked. Each with what it is based on and how it stops. Simulated buyers are easier to persuade than real ones: a pass filters out bad replies, it never proves good ones.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'estimate_sim_persona_run',
    scope: 'ai.read',
    description:
      'Estimate the cost of one simulated conversation (reply path, customer model, grader). Spends nothing.',
    inputSchema: obj(
      {
        persona: S('Persona key'),
        replyPath: S('Reply path id (default brain_v3)'),
      },
      ['persona'],
    ),
    annotations: READ,
  },
  {
    name: 'run_sim_persona',
    scope: 'ai.write',
    description:
      'Owner / admin only: play one simulated customer against a reply path and grade the whole conversation (answered questions, no repeated question, grounded prices, policy kept, moved to a next step). Spends AI money (usually under 0.30 USD). Say the cost and get a yes, then call with confirm=true. Returns the run id; read it with get_sim_run.',
    inputSchema: obj(
      {
        persona: S('Persona key from list_sim_personas'),
        replyPath: S('Reply path id (default brain_v3)'),
        maxTurns: N('Customer messages at most (1-12)'),
        confirm: B('true after the person said yes to the cost'),
      },
      ['persona'],
    ),
    annotations: WRITE,
  },
  {
    name: 'list_sim_runs',
    scope: 'ai.read',
    description:
      'Past simulated conversations: persona, reply path, turns, how it ended, score, cost.',
    inputSchema: obj({
      persona: S('Only this persona'),
      limit: N('At most this many (default 30)'),
    }),
    annotations: READ,
  },
  {
    name: 'get_sim_run',
    scope: 'ai.read',
    description:
      'One simulated conversation: the full transcript, how it ended, the grade with its reasons, and the simulator caveat.',
    inputSchema: obj({ id: S('Sim run id') }, ['id']),
    annotations: READ,
  },
];
