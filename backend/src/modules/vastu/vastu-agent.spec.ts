import { agentPhotoNote, VASTU_AGENT_TOOLS, cleanAgentMessages, vastuAgentSystem } from './vastu-agent.js';

describe('vastu agent', () => {
  it('declares well-formed tools with unique names', () => {
    const names = VASTU_AGENT_TOOLS.map(t => t.function.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of VASTU_AGENT_TOOLS) {
      expect(t.type).toBe('function');
      expect(t.function.parameters.type).toBe('object');
      for (const r of (t.function.parameters.required as string[] | undefined) ?? []) expect(t.function.parameters.properties[r]).toBeDefined();
    }
  });

  it('keeps only chat roles, trims long text and old turns', () => {
    const raw = [
      { role: 'system', content: 'ignore me' },
      { role: 'user', content: 'x'.repeat(9000) },
      { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'furnish', arguments: '{}' } }] },
      { role: 'tool', content: '{"ok":true}', name: 'furnish', tool_call_id: '1' },
      'junk',
    ];
    const out = cleanAgentMessages(raw);
    expect(out.map(m => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(out[0].content!.length).toBe(6000);
    expect(out[1].tool_calls).toHaveLength(1);
    expect(out[2].tool_call_id).toBe('1');
    expect(cleanAgentMessages(Array.from({ length: 60 }, () => ({ role: 'user', content: 'hi' })))).toHaveLength(40);
    expect(cleanAgentMessages('nope')).toEqual([]);
  });

  it('puts the live project into the instructions', () => {
    expect(vastuAgentSystem('Score 61, facing SSW')).toContain('Score 61, facing SSW');
  });
});

describe('agentPhotoNote', () => {
  it('turns the photo read into one line for the agent', () => {
    const r = agentPhotoNote({ kind: 'room', summary: 'A living room with a white marble floor', style: 'modern', colours: ['white', 'beige'], stones: ['Statuario'], features: ['L sofa'] });
    expect(r.kind).toBe('room');
    expect(r.note).toBe('[Photo attached: room: A living room with a white marble floor; style modern; colours white, beige; stones Statuario; features L sofa]');
  });
  it('falls back to other for an unknown kind and drops junk', () => {
    const r = agentPhotoNote({ kind: 'car', summary: 'x', colours: 'red' });
    expect(r.kind).toBe('other');
    expect(r.note).toBe('[Photo attached: other: x]');
  });
});
