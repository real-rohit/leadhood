/**
 * Chat brain v3 over MCP (P4): read / change the mode and share of chats, read recent v3 turns with
 * their decision trace. Same rules as the REST API (ai/brain-v3/brain-v3.controller.ts): org from the
 * connection, changes and turn traces owner / admin only. Dispatched by McpBrainV3Executor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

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

export const MCP_BRAIN_V3_TOOLS: McpToolDef[] = [
  {
    name: 'get_chat_brain_v3_settings',
    scope: 'reports.read',
    description:
      'Chat brain v3 (the new reply AI: one Claude Sonnet 5.5 loop that reads the whole chat, a one-page briefing and a handbook) for this organization: moduleOn (Super Admin switch), mode (off / shadow = drafts saved beside the real replies and never sent / live = v3 answers customers, old reply AI as fallback), rolloutPercent (share of chats, by a stable hash of the chat), model, effort, the briefing config (version, handbook topics) and the last 7 days (turns by status, average cost and time).',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'update_chat_brain_v3_settings',
    scope: 'team.write',
    description:
      'Change chat brain v3 (owner / admin). Only the fields given change. Live mode means the new AI answers real customers in that share of chats: show the user the current and new values and ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['off', 'shadow', 'live'],
          description: 'off, shadow (never sends) or live',
        },
        rolloutPercent: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Share of chats v3 takes, 0-100',
        },
        model: {
          type: 'string',
          enum: ['claude-sonnet-5-5', 'claude-opus-5-5'],
          description: 'Reply model',
        },
        effort: {
          type: 'string',
          enum: ['low', 'medium', 'high'],
          description: 'How much the model thinks',
        },
        rateRequests: {
          type: 'boolean',
          description:
            'Rate on request: when a lot has no price, the AI sends photos and facts, says the team shares the rate, and raises a rate request task (the AI keeps the chat) instead of handing over. Default on',
        },
        showRateRanges: {
          type: 'boolean',
          description:
            "The AI may say the business's own range for such a lot (other lots of its family / the category range), marked as a range. Default off",
        },
        rateRequestGroupId: {
          type: 'string',
          description:
            'WhatsApp group id (list_whatsapp_groups) that also gets a line per rate request; empty = none',
        },
        oldAiFallback: {
          type: 'boolean',
          description:
            'Old AI fallback when the new AI fails: on (default) = a turn the new AI could not answer (an error) is answered by the old AI; off = the old AI never answers, the chat goes to a person with a task instead',
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'list_chat_brain_v3_turns',
    scope: 'reports.read',
    description:
      "Recent chat brain v3 turns, newest first (owner / admin): mode, status (drafted / sent / handover / blocked / error / aborted), the draft (messages, private stage and move, photo product ids), the real reply's message id in shadow mode, and the decision trace (prompt sizes, cache hits, tools called, guard results, model rounds, version id, cost).",
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: {
          type: 'string',
          description: 'Only this conversation (optional)',
        },
        mode: {
          type: 'string',
          enum: ['shadow', 'live'],
          description: 'Only this mode (optional)',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Max turns (default 20)',
        },
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'list_chat_brain_v3_pairs',
    scope: 'reports.read',
    description:
      "Blind review pairs (owner / admin / manager): for one customer turn, the reply today's AI (or a person) sent and the chat brain v3 draft, as `left` and `right` in an order fixed for you and NOT labelled. Each pair has the customer's message, the last chat lines (`context`), failure `patterns` (skipped_question, form_question, repeat_reply, language_flip, price_negotiation, not_stocked, photo, staff_takeover, handoff, other), and your vote. Which side was v3 (`reveal`) shows only after you voted. Pairs come from shadow turns, local replays of real chats and the AI sandbox.",
    inputSchema: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          enum: ['todo', 'voted', 'all'],
          description: 'todo = not voted by you yet (default)',
        },
        pattern: {
          type: 'string',
          description: 'Only pairs with this failure pattern (optional)',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Max pairs (default 20)',
        },
        offset: { type: 'integer', minimum: 0, description: 'Skip this many' },
      },
      required: [],
    },
    annotations: READ,
  },
  {
    name: 'vote_chat_brain_v3_pair',
    scope: 'reports.read',
    description:
      'Record your blind vote on one pair (owner / admin / manager): left, right, both_fine or both_bad, with an optional note. Voting again replaces your earlier vote. Show the user both replies and ask which is better before you vote; never vote on your own judgment.',
    inputSchema: {
      type: 'object',
      properties: {
        pairId: { type: 'string', description: 'Pair id' },
        choice: {
          type: 'string',
          enum: ['left', 'right', 'both_fine', 'both_bad'],
          description: 'Which reply is better, as shown in the pair',
        },
        note: {
          type: 'string',
          description: 'Why (optional, up to 1,000 characters)',
        },
      },
      required: ['pairId', 'choice'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_chat_brain_v3_vote_tally',
    scope: 'reports.read',
    description:
      "Blind review result (owner / admin / manager): per failure pattern and for all pairs, how many pairs, votes, v3 wins, today's-reply wins, both fine, both bad, and v3Edge (v3 wins minus old wins over decided votes, -100 to 100), plus how many people voted.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'get_new_ai_setup',
    scope: 'reports.read',
    description:
      "The new AI's setup for this workspace (owner / admin): the waiting draft made from the workspace's own data (briefing, handbook topics, business facts each with the source rows they came from, facts the checks rejected, hard-limit summary, team contacts, how the old AI rules were placed, warnings, what it changes against today), the live version, the cost estimate of a new draft, the current chat brain v3 mode and share of chats, and the platform defaults for new workspaces.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'draft_new_ai_setup',
    scope: 'team.write',
    description:
      "Draft the new AI's setup from this workspace's own data (owner / admin): business profile, sign-up answers, AI persona and purpose (sales or support), old AI rules, playbooks, catalogue and prices, own WhatsApp numbers and members, a few of its best real chats. One model call per section on the workspace's AI key (about 25 US cents, see estimateUsd in get_new_ai_setup). Saves a DRAFT only: nothing changes for customers. Replaces an earlier unapproved draft. Tell the user the estimate and ask first.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: WRITE,
  },
  {
    name: 'edit_new_ai_setup',
    scope: 'team.write',
    description:
      'Edit the waiting draft before it is approved (owner / admin): replace the briefing text and / or the whole handbook topic list. Show the user the change first.',
    inputSchema: {
      type: 'object',
      properties: {
        briefing: {
          type: 'string',
          description: 'The whole briefing (200-12,000 characters)',
        },
        handbook: {
          type: 'array',
          description:
            'The whole handbook (at most 30 topics); omit to keep it',
          items: {
            type: 'object',
            properties: {
              topic: {
                type: 'string',
                description: 'Short name, lowercase-with-dashes',
              },
              title: { type: 'string' },
              body: { type: 'string' },
            },
            required: ['topic', 'title', 'body'],
          },
        },
      },
      required: [],
    },
    annotations: WRITE,
  },
  {
    name: 'go_live_new_ai_setup',
    scope: 'team.write',
    description:
      "Approve the waiting draft (it becomes the live AI version and the new AI's settings) and set chat brain v3's mode and share of chats (owner / admin, a person must decide). mode shadow = drafts saved beside the real replies, never sent; live = the new AI answers customers in that share of chats. replace = swap an existing live version. Show the user the draft, the warnings and the mode first, and ask.",
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['shadow', 'live'],
          description: 'shadow (never sends) or live',
        },
        rolloutPercent: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Share of chats, 1-100',
        },
        replace: {
          type: 'boolean',
          description: 'Swap an existing live version (default false)',
        },
      },
      required: ['mode', 'rolloutPercent'],
    },
    annotations: WRITE,
  },
  {
    name: 'update_new_ai_platform_settings',
    scope: 'team.write',
    description:
      'Leadhood super admin only: what happens to NEW workspaces after onboarding. autoDraft (default on) drafts their new AI setup; autoGoLive (default off) also approves it and sets autoGoLiveMode (shadow / live) at autoGoLivePercent without the owner pressing Go live. Ask first.',
    inputSchema: {
      type: 'object',
      properties: {
        autoDraft: { type: 'boolean' },
        autoGoLive: { type: 'boolean' },
        autoGoLiveMode: { type: 'string', enum: ['shadow', 'live'] },
        autoGoLivePercent: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: [],
    },
    annotations: WRITE,
  },
];
