import {
  assignNumbers,
  guessCategory,
  parseWaCommand,
} from './wa-reply.util.js';

describe('parseWaCommand', () => {
  it.each([
    ['2 DONE', { type: 'done', items: [2], proofNumber: null }],
    ['done 2', { type: 'done', items: [2], proofNumber: null }],
    ['2 ho gaya', { type: 'done', items: [2], proofNumber: null }],
    ['2 hogaya', { type: 'done', items: [2], proofNumber: null }],
    ['2 dn', { type: 'done', items: [2], proofNumber: null }],
    ['  3   Done  450 ', { type: 'done', items: [3], proofNumber: 450 }],
    ['1 3 DONE', { type: 'done', items: [1, 3], proofNumber: null }],
    ['1,3 done', { type: 'done', items: [1, 3], proofNumber: null }],
    ['1, 1 done', { type: 'done', items: [1], proofNumber: null }],
  ])('%s → done', (text, expected) => {
    expect(parseWaCommand(text)).toEqual(expected);
  });

  it('understands English, Hinglish and Hindi the same way', () => {
    expect(parseWaCommand('२ हो गया')).toEqual({
      type: 'done',
      items: [2],
      proofNumber: null,
    });
    expect(parseWaCommand('WRONG 2')).toEqual({ type: 'undo', item: 2 });
    expect(parseWaCommand('ग़लत 3')).toEqual({ type: 'undo', item: 3 });
    expect(parseWaCommand('सूची')).toEqual({ type: 'list' });
    expect(parseWaCommand('मदद ४ मशीन ख़राब')).toEqual({
      type: 'help',
      item: 4,
      problem: 'मशीन ख़राब',
    });
    expect(parseWaCommand('madad machine kharab')).toEqual({
      type: 'help',
      item: null,
      problem: 'machine kharab',
    });
  });

  it('LIST / KAAM, UNDO / GALAT n', () => {
    expect(parseWaCommand('LIST')).toEqual({ type: 'list' });
    expect(parseWaCommand('kaam')).toEqual({ type: 'list' });
    expect(parseWaCommand('undo')).toEqual({ type: 'undo', item: null });
    expect(parseWaCommand('GALAT 2')).toEqual({ type: 'undo', item: 2 });
  });

  it('HELP keeps the problem as written', () => {
    expect(parseWaCommand('HELP 4 Resin khatam hai')).toEqual({
      type: 'help',
      item: 4,
      problem: 'Resin khatam hai',
    });
    expect(parseWaCommand('help machine kharab')).toEqual({
      type: 'help',
      item: null,
      problem: 'machine kharab',
    });
  });

  it('a promised time is only a time', () => {
    expect(parseWaCommand('5 baje')).toEqual({ type: 'time', text: '5 baje' });
    expect(parseWaCommand('kal 11')).toEqual({ type: 'time', text: 'kal 11' });
    expect(parseWaCommand('17:30')).toEqual({ type: 'time', text: '17:30' });
    expect(parseWaCommand('shaam 6 baje tak').type).toBe('time');
  });

  it('chit-chat is silent; broken commands ask for the format', () => {
    expect(parseWaCommand('ok')).toEqual({
      type: 'unknown',
      looksLikeCommand: false,
    });
    expect(parseWaCommand('thik hai sir')).toEqual({
      type: 'unknown',
      looksLikeCommand: false,
    });
    expect(parseWaCommand('')).toEqual({
      type: 'unknown',
      looksLikeCommand: false,
    });
    expect(parseWaCommand('5')).toEqual({
      type: 'unknown',
      looksLikeCommand: false,
    });
    expect(parseWaCommand('done')).toEqual({
      type: 'unknown',
      looksLikeCommand: true,
    });
    expect(parseWaCommand('2 done ho gaya kya')).toEqual({
      type: 'unknown',
      looksLikeCommand: true,
    });
    expect(parseWaCommand('1 3 done 450')).toEqual({
      type: 'unknown',
      looksLikeCommand: true,
    });
  });
});

describe('parseWaCommand — questions', () => {
  it('Q <no.> <text> is a question on that task', () => {
    expect(parseWaCommand('Q 3 yeh kis size ka hai?')).toEqual({
      type: 'question',
      item: 3,
      text: 'yeh kis size ka hai?',
    });
    expect(parseWaCommand('sawaal 12 photo dubara bheju')).toEqual({
      type: 'question',
      item: 12,
      text: 'photo dubara bheju',
    });
  });

  it('Q <text> without a number goes to the office', () => {
    expect(parseWaCommand('Q salary slip kab milegi')).toEqual({
      type: 'question',
      item: null,
      text: 'salary slip kab milegi',
    });
    expect(parseWaCommand('q')).toEqual({
      type: 'question',
      item: null,
      text: '',
    });
  });

  it('plain words that only start with q are not questions', () => {
    expect(parseWaCommand('quality ok')).toEqual({
      type: 'unknown',
      looksLikeCommand: false,
    });
    expect(parseWaCommand('3 done')).toMatchObject({ type: 'done' });
  });
});

describe('assignNumbers', () => {
  it('keeps every number and gives new tasks the next one', () => {
    const morning = assignNumbers([], ['a', 'b', 'c']);
    expect(morning).toEqual([
      { n: 1, taskId: 'a' },
      { n: 2, taskId: 'b' },
      { n: 3, taskId: 'c' },
    ]);
    // b done (no longer open), d new: b keeps 2, d gets 4.
    expect(assignNumbers(morning, ['a', 'c', 'd'])).toEqual([
      ...morning,
      { n: 4, taskId: 'd' },
    ]);
    // LIST again with nothing new: unchanged.
    expect(assignNumbers(morning, ['c', 'a'])).toEqual(morning);
  });
});

describe('guessCategory', () => {
  const labels = ['Maal khatam', 'Machine kharab', 'Other'];
  it('matches label words, else "Other", else none', () => {
    expect(guessCategory('resin ka maal khatam ho gaya', labels)).toBe(
      'Maal khatam',
    );
    expect(guessCategory('Machine band, kharab hai', labels)).toBe(
      'Machine kharab',
    );
    expect(guessCategory('labour nahi aaya', labels)).toBe('Other');
    expect(guessCategory('labour nahi aaya', ['Maal khatam'])).toBeNull();
  });
});
