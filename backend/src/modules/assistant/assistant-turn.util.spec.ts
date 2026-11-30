import type { AIMessage } from '../ai/providers/ai-provider.interface.js';
import { estimateTokens, fitHistory, maxToolRounds } from './assistant-turn.util.js';

const row = (role: AIMessage['role'], chars: number, extra: Partial<AIMessage> = {}): AIMessage => ({ role, content: 'x'.repeat(chars), ...extra });

describe('AI Agent turn helpers', () => {
  it('estimates ~4 chars per token', () => {
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens(null)).toBe(0);
  });

  it('keeps everything under the budget', () => {
    const history = [row('user', 40), row('assistant', 40)];
    const out = fitHistory('system', [], history, row('user', 4), 1000);
    expect(out.history).toHaveLength(2);
    expect(out.dropped).toBe(0);
  });

  it('drops the oldest rows first, never the latest message or the system prompt', () => {
    const history = [row('user', 4000), row('assistant', 4000), row('user', 400), row('assistant', 400)];
    const out = fitHistory('s'.repeat(400), [], history, row('user', 40), 500);
    expect(out.dropped).toBe(2);
    expect(out.history).toEqual(history.slice(2));
    expect(out.estimate).toBeLessThanOrEqual(500);
  });

  it('never leaves a tool result without the call that asked for it', () => {
    const call = row('assistant', 4000, { tool_calls: [{ id: 't1', type: 'function', function: { name: 'search_leads', arguments: '{}' } }] as never });
    const history = [call, row('tool', 400, { tool_call_id: 't1', name: 'search_leads' }), row('user', 40), row('assistant', 40)];
    const out = fitHistory('', [], history, row('user', 4), 200);
    expect(out.history[0].role).not.toBe('tool');
    expect(out.dropped).toBe(2);
  });

  it('gives 6 rounds only when the member asks for a change', () => {
    expect(maxToolRounds('send the catalogue to Sharma ji')).toBe(6);
    expect(maxToolRounds('Sharma ji ko rate bhejo')).toBe(6);
    expect(maxToolRounds('नया लीड बनाओ')).toBe(6);
    expect(maxToolRounds('who should I call first?')).toBe(4);
  });
});
