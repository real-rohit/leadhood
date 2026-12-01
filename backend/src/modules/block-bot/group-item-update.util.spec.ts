import {
  candidateRefs,
  isHoldText,
  matchItems,
} from './group-item-update.util.js';

const item = (
  id: string,
  subjectKey: string | null,
  startPayload: Record<string, unknown> | null = null,
  templateId = 't1',
) => ({
  id,
  templateId,
  subjectKey,
  startPayload,
});

describe('group step updates: finding the item', () => {
  it('takes words with a digit, normalised, and the chain pattern', () => {
    expect(candidateRefs('ORD-12 received, 165, Shree supplier')).toEqual([
      'ord-12',
      '165',
    ]);
    expect(candidateRefs('Block 4512 ready by 8 Nov')).toEqual(['4512', '8']);
    expect(candidateRefs('kal aayega', ['(?:job\\s*)(\\d+)'])).toEqual([]);
    expect(candidateRefs('job 77 done', ['job\\s*(\\d+)'])).toEqual(['77']);
    expect(candidateRefs('x 5', ['(unclosed'])).toEqual(['5']); // a broken pattern is ignored
  });

  it('matches the item number or another key field exactly — never a part of it', () => {
    const items = [
      item('a', 'ord-12', { pi_no: 'PI/24/7' }),
      item('b', 'ord-120'),
      item('c', '4512', null, 't2'),
    ];
    const alt = (t: string) => (t === 't1' ? ['pi_no'] : []);
    expect(
      matchItems(['ord-12', '165'], items, alt).map((m) => m.item.id),
    ).toEqual(['a']);
    expect(
      matchItems(['pi/24/7'], items, alt).map((m) => [m.item.id, m.ref]),
    ).toEqual([['a', 'pi/24/7']]);
    expect(matchItems(['4512'], items, alt).map((m) => m.item.id)).toEqual([
      'c',
    ]); // "Block" chain works the same
    expect(matchItems(['999'], items, alt)).toEqual([]);
  });

  it('caps at five items per message', () => {
    const items = Array.from({ length: 8 }, (_, i) => item(String(i), `${i}0`));
    expect(
      matchItems(
        items.map((i) => i.subjectKey!),
        items,
        () => [],
      ),
    ).toHaveLength(5);
  });

  it('knows help / hold words', () => {
    expect(isHoldText('ORD-12 atka hai, material nahi aaya')).toBe(true);
    expect(isHoldText('help 12 truck nahi mila')).toBe(true);
    expect(isHoldText('ORD-12 received 165')).toBe(false);
  });
});
