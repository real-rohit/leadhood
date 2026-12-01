import { cleanStudioAgentChoices, stripLinks } from './studio-agent-choices.util';

describe('studio agent choices', () => {
  it('keeps clean options, one recommendation, https pictures only', () => {
    const c = cleanStudioAgentChoices({
      question: 'Which look?',
      kind: 'avatar',
      why: 'Formal suits a showroom video',
      options: [
        { label: 'Black polo', imageUrl: 'https://cdn.example.com/a.jpg', reply: 'Use Ankit in black polo' },
        { label: 'Black blazer', imageUrl: 'javascript:alert(1)', recommended: true },
        { label: 'black blazer', recommended: true },
        { label: 'Warehouse', recommended: true, previewUrl: 'https://cdn.example.com/w.mp4' },
      ],
    });
    expect(c?.kind).toBe('avatar');
    expect(c?.options.map((o) => [o.id, o.label, o.imageUrl ?? null, !!o.recommended, o.reply])).toEqual([
      ['c1', 'Black polo', 'https://cdn.example.com/a.jpg', false, 'Use Ankit in black polo'],
      ['c2', 'Black blazer', null, true, 'Black blazer'],
      ['c3', 'Warehouse', null, false, 'Warehouse'],
    ]);
    expect(c?.why).toBe('Formal suits a showroom video');
  });

  it('needs two options and an object', () => {
    expect(cleanStudioAgentChoices({ options: [{ label: 'Only one' }] })).toBeNull();
    expect(cleanStudioAgentChoices('x')).toBeNull();
  });

  it('takes long links out of the reply text', () => {
    expect(stripLinks('Look 1 (https://x.r2.cloudflarestorage.com/a/b.jpg?X-Amz-Signature=abc123) is casual.')).toBe('Look 1 is casual.');
    expect(stripLinks('See https://ventaiq.ai/pricing for plans.')).toBe('See https://ventaiq.ai/pricing for plans.');
    expect(stripLinks('See https://ventaiq.ai/pricing/plans-and-credits for plans.', true)).toBe('See for plans.');
  });
});
