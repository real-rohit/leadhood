import { detectAgentRefusal, refusalFingerprint } from './agent-refusals.util.js';
import { CORE_MCP_TOOLS, searchTools } from '../assistant/assistant-tools.js';
import { ASSISTANT_STATIC_PROMPT } from '../assistant/assistant-prompt.js';

/** Real replies from prod (17–18 Nov 2026) that the refusal log must catch. */
describe('detectAgentRefusal', () => {
  it('catches "I can\'t" replies in English and Hinglish, with a tool guess', () => {
    const v = detectAgentRefusal({
      ask: 'kl kitne fb se lead aayi or kitne indian marble grantite ki lead aayei',
      reply: "Yesterday's data is only partly reliable. I can't filter by \"less than 2500 sqft\" at all, so that number isn't available from the tools.",
    });
    expect(v).toMatchObject({ category: 'no_capability', missingTool: 'get_lead_source_breakdown' });

    const h = detectAgentRefusal({
      ask: 'Morning edition regenerate karo',
      reply: 'Morning Edition ko abhi regenerate karne ka koi tool mere paas nahi hai, isliye "Done" nahi bol sakta.',
    });
    expect(h?.category).toBe('no_capability');
  });

  it('a "Done"-only turn is no_answer, or round_limit when the rounds ran out', () => {
    expect(detectAgentRefusal({ ask: 'open visit studio', reply: 'Done', emptyAnswer: true })?.category).toBe('no_answer');
    expect(
      detectAgentRefusal({ ask: 'kal kitni lead aayi jise pr bot nhi baat nhi ki', reply: 'Done', emptyAnswer: true, hitRoundCap: true })?.category,
    ).toBe('round_limit');
  });

  it('tool error / refused tool / no tool match take the explicit markers', () => {
    const base = { ask: 'Late follow-ups (73)', reply: 'I can\'t pull a "late follow-ups (73)" list directly.' };
    expect(detectAgentRefusal({ ...base, failedTools: [{ name: 'list_followups', error: 'boom' }] })?.category).toBe('tool_error');
    expect(detectAgentRefusal({ ...base, failedTools: [{ name: 'x', error: 'x is not available to you here.' }] })?.category).toBe('not_allowed');
    expect(detectAgentRefusal({ ...base, noToolMatch: ['late followups'] })?.category).toBe('no_tool_match');
    expect(detectAgentRefusal(base)?.missingTool).toBe('list_followups');
  });

  it('a normal answer is not logged', () => {
    expect(detectAgentRefusal({ ask: 'aaj kitni lead aayi', reply: 'Today 12 leads: WhatsApp 7, Meta form ad 4, IndiaMART 1.' })).toBeNull();
  });

  it('similar asks share one fingerprint (numbers and filler words dropped, order free)', () => {
    expect(refusalFingerprint('Late follow-ups (73)')).toBe(refusalFingerprint('late follow ups 12'));
    expect(refusalFingerprint('mujhe leads kahan se aayi batao')).toBe(refusalFingerprint('leads kahan se aayi'));
  });
});

describe('AI Agent can answer "leads kahan se kitni aayi"', () => {
  it('declares the lead source breakdown as a core tool and tells the model to use it', () => {
    expect(CORE_MCP_TOOLS).toContain('get_lead_source_breakdown');
    expect(ASSISTANT_STATIC_PROMPT).toContain('get_lead_source_breakdown');
    expect(ASSISTANT_STATIC_PROMPT).toMatch(/Never count leads by listing them/);
  });

  it('find_tools understands Hinglish count / source words', () => {
    const defs = [
      { name: 'get_lead_source_breakdown', description: 'How many NEW leads came from where: count per source', scope: 'leads.read' },
      { name: 'list_tasks', description: 'Tasks list', scope: 'tasks.read' },
    ] as any[];
    expect(searchTools('kitni kahan', defs, new Set()).map((t) => t.name)).toEqual(['get_lead_source_breakdown']);
  });
});
