/**
 * The AI Agent tool loop is provider-agnostic: it only produces AIMessage turns — a raw member
 * turn, an assistant turn whose tool_calls carry the provider's thinking blocks in
 * providerMetadata, and one tool turn per call paired by tool_call_id. This checks that the
 * exact shape runTurn builds maps to Claude's Messages API turns with the pairing and thinking
 * blocks intact, and that the system prompt's cache split survives.
 */
import type { AIMessage, AIToolCall } from '../ai/providers/ai-provider.interface.js';
import { buildClaudeMessages, buildClaudeSystem, readClaudeContent } from '../ai/providers/claude.provider.js';
import { assistantSystemPrompt } from './assistant-prompt.js';
import { compactForModel } from './assistant-tools.js';

/** What runTurn appends after one model round: the assistant turn and one tool turn per call. */
function loopRound(res: { text: string; toolCalls: AIToolCall[] }, results: Record<string, unknown>): AIMessage[] {
  const out: AIMessage[] = [{ role: 'assistant', content: res.text || null, tool_calls: res.toolCalls }];
  for (const call of res.toolCalls) {
    out.push({
      role: 'tool',
      name: call.function.name,
      tool_call_id: call.id,
      content: compactForModel(results[call.id], 1500),
    });
  }
  return out;
}

describe('AI Agent loop messages on Claude', () => {
  it('pairs tool results by id and never sends thinking blocks back', () => {
    // Round 1: Claude answers with thinking + two tool calls.
    const claudeReply = readClaudeContent([
      { type: 'thinking', thinking: 'need the lead first', signature: 'sig1' },
      { type: 'text', text: 'Checking.' },
      { type: 'tool_use', id: 'toolu_01', name: 'search_leads', input: { q: 'Mahesh' } },
      { type: 'tool_use', id: 'toolu_02', name: 'my_briefing', input: {} },
    ]);
    expect(claudeReply.toolCalls[0].providerMetadata?.claudeThinking).toHaveLength(1);

    const messages: AIMessage[] = [
      { role: 'user', content: 'Mahesh ko kya bolna hai?', raw: true },
      ...loopRound(claudeReply, {
        toolu_01: { leads: [{ id: 'L1', name: 'Mahesh' }] },
        toolu_02: { tasks: [] },
      }),
    ];

    const turns = buildClaudeMessages(messages);
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user']);
    // The member's words go as written, not as a customer message.
    expect(turns[0].content[0].text).toBe('Mahesh ko kya bolna hai?');
    const assistant = turns[1].content;
    expect(assistant.some((b: any) => b.type === 'thinking')).toBe(false);
    expect(assistant.filter((b: any) => b.type === 'tool_use').map((b: any) => b.id)).toEqual(['toolu_01', 'toolu_02']);
    expect(assistant.find((b: any) => b.type === 'tool_use')).toMatchObject({ name: 'search_leads', input: { q: 'Mahesh' } });
    const results = turns[2].content;
    expect(results.map((b: any) => [b.type, b.tool_use_id])).toEqual([
      ['tool_result', 'toolu_01'],
      ['tool_result', 'toolu_02'],
    ]);
    expect(results[0].content).toContain('Mahesh');
  });

  it('keeps older rounds valid when the last round has no tool call (final answer)', () => {
    const round1 = readClaudeContent([
      { type: 'thinking', thinking: 't', signature: 's' },
      { type: 'tool_use', id: 'toolu_a', name: 'find_tools', input: { q: 'proforma' } },
    ]);
    const messages: AIMessage[] = [
      { role: 'user', content: 'PI bana do', raw: true },
      ...loopRound(round1, { toolu_a: { tools: ['create_proforma'] } }),
      { role: 'assistant', content: 'Done. Which firm?' },
      { role: 'user', content: 'Stone eXpert', raw: true },
    ];
    const turns = buildClaudeMessages(messages);
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(turns[1].content[0].type).toBe('tool_use');
    expect(turns[3].content).toEqual([{ type: 'text', text: 'Done. Which firm?' }]);
  });

  it('a history row whose tool result is missing becomes plain text, never an unpaired block', () => {
    const messages: AIMessage[] = [
      { role: 'user', content: 'hi', raw: true },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'toolu_lost', type: 'function', function: { name: 'search_leads', arguments: '{"q":"x"}' } }],
      },
      { role: 'user', content: 'still there?', raw: true },
    ];
    const turns = buildClaudeMessages(messages);
    expect(turns[1].content).toEqual([{ type: 'text', text: '[Called tool search_leads with {"q":"x"}]' }]);
  });

  it('system notes are wrapped once as [SYSTEM_ALERT] turns, as on Gemini', () => {
    const messages: AIMessage[] = [
      { role: 'system', content: 'Member switched focus to lead Sharma' },
      { role: 'system', content: 'Member switched focus to lead Sharma' },
      { role: 'user', content: 'call karna hai', raw: true },
    ];
    const turns = buildClaudeMessages(messages);
    expect(turns).toHaveLength(1);
    const texts = turns[0].content.map((b: any) => b.text);
    expect(texts.filter((t: string) => t.includes('SYSTEM_ALERT'))).toHaveLength(1);
    expect(texts[texts.length - 1]).toBe('call karna hai');
  });

  it('the agent system prompt splits at PROMPT_CACHE_BREAK: static part cached, per-turn part not', () => {
    const system = assistantSystemPrompt({
      userName: 'Ravi',
      role: 'agent',
      language: 'hinglish',
      orgName: 'Stone eXpert',
      now: 'Monday 3 Nov 2026, 10:00',
      voice: false,
      canDirect: false,
      queueInfo: null,
      focus: null,
      memory: null,
      today: null,
      questions: null,
      wroteIn: 'hinglish',
    });
    const blocks = buildClaudeSystem(system, false)!;
    expect(blocks).toHaveLength(2);
    expect(blocks[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(blocks[1].cache_control).toBeUndefined();
    expect(blocks[1].text).toContain('Ravi');
    expect(blocks[0].text).not.toContain('Ravi');
  });
});
