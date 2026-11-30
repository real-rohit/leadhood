/**
 * AI Agent workday tools (WS-E): Power Hour sessions and the member's private weekly coaching.
 * Same services and rules as /assistant/power-hour and /assistant/coaching. Any member with the
 * AI Agent on, for their own work only. Dispatched by McpAssistantWorkdayExecutor.
 */
import { CALL_OUTCOMES } from '../assistant/assistant.types.js';
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_ASSISTANT_WORKDAY_TOOLS: McpToolDef[] = [
  tool(
    'start_agent_power_hour',
    'tasks.write',
    'AI Agent Power Hour: start a focused calling run (15–120 min, default 60) for yourself. The server lines up callable leads in queue order (boss instructions → overdue / due tasks → follow-ups due → customers waiting → opportunities) and returns the session plus the first lead. If a session is already running it is returned instead. No AI cost.',
    obj({ minutes: N('Planned minutes, 15–120 (default 60)') }),
    WRITE,
  ),
  tool(
    'get_agent_power_hour',
    'tasks.read',
    'Your running Power Hour (calls, outcomes, streak, leads left) and the next lead to call; session null when none is running. A session older than its plan + 30 min is closed as abandoned.',
    obj({}),
    READ,
  ),
  tool(
    'log_agent_power_hour_call',
    'tasks.write',
    `Log one call inside your running Power Hour and get the next lead. outcome: ${CALL_OUTCOMES.join(' | ')}. skip=true moves past the lead without an outcome. The call itself is logged as usual by the phone / call popup; this only counts it for the session.`,
    obj(
      {
        sessionId: S('Power Hour id from start_agent_power_hour'),
        leadId: S('Lead id (must be in the session)'),
        outcome: { type: 'string', enum: [...CALL_OUTCOMES], description: 'Call outcome' },
        skip: B('Skip this lead instead of logging a call'),
      },
      ['sessionId', 'leadId'],
    ),
    WRITE,
  ),
  tool(
    'end_agent_power_hour',
    'tasks.write',
    'End your Power Hour: returns the summary (calls, interested, call-backs, minutes, best streak) and writes it into your AI Agent thread.',
    obj({ sessionId: S('Power Hour id') }, ['sessionId']),
    WRITE,
  ),
  tool(
    'get_agent_coaching',
    'tasks.read',
    "Your own weekly coaching digest (private — never another member's): calls vs last week, pick-up rate, first-reply speed, follow-ups on time, best hour to call, and one tip. Rule-made from your calls / chats / follow-ups, no AI cost. week = ISO week like 2026-W45 (default: last full week).",
    obj({ week: S('ISO week, e.g. 2026-W45 (optional)') }),
    READ,
  ),
  tool(
    'share_agent_coaching',
    'tasks.write',
    'Share your weekly coaching digest with your manager (reports-to), else the owner / admins. Only your own week; nothing is shared without this call.',
    obj({ week: S('ISO week, e.g. 2026-W45 (optional)') }),
    WRITE,
  ),
];
