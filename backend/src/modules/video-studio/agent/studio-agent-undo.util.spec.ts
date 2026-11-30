import {
  changedSnapshotKeys,
  lastUndoableMessage,
  studioAgentRestorePatch,
  takeStudioAgentSnapshot,
} from './studio-agent-undo.util.js';

const row = {
  title: 'Marble floors',
  aspect: '9:16',
  language: 'en',
  mode: 'faceless',
  script: { lines: [{ id: 'l1', text: 'Hello' }], language: 'en' },
  settings: {},
  voice: { voiceId: 'v-en' },
  avatar: null,
  timeline: { version: 1, captions: { styleId: 'bold_pop', words: [{ text: 'Hello', startMs: 0, endMs: 400 }] } },
  source: { topic: 'marble' },
  status: 'editing',
};

describe('studio agent: versions and undo', () => {
  it('a snapshot is a deep copy: later edits do not change it', () => {
    const snap = takeStudioAgentSnapshot(row);
    (row.script.lines[0] as { text: string }).text = 'Changed';
    expect((snap.script as { lines: { text: string }[] }).lines[0].text).toBe('Hello');
    (row.script.lines[0] as { text: string }).text = 'Hello';
  });

  it('"Hindi mein kar do" then undo puts script, language and voice back, nothing else', () => {
    const before = takeStudioAgentSnapshot(row);
    const after = takeStudioAgentSnapshot({
      ...row,
      language: 'hi',
      script: { lines: [{ id: 'l1', text: 'नमस्ते' }], language: 'hi' },
      voice: { voiceId: 'v-hi' },
    });
    expect(changedSnapshotKeys(before, after).sort()).toEqual(['language', 'script', 'voice']);
    const patch = studioAgentRestorePatch(before, after);
    expect(patch).toEqual({ language: 'en', script: row.script, voice: { voiceId: 'v-en' } });
  });

  it('key order does not count as a change', () => {
    const a = takeStudioAgentSnapshot(row);
    const b = takeStudioAgentSnapshot({ ...row, source: { topic: 'marble' }, settings: {} });
    expect(changedSnapshotKeys(a, b)).toEqual([]);
  });

  it('undo takes the newest turn that is not undone yet; two undos walk back two turns', () => {
    const msgs = [
      { id: 'm4', role: 'user', snapshot: null, undone: false },
      { id: 'm3', role: 'assistant', snapshot: { x: 2 }, undone: false },
      { id: 'm2', role: 'assistant', snapshot: null, undone: false },
      { id: 'm1', role: 'assistant', snapshot: { x: 1 }, undone: false },
    ];
    expect(lastUndoableMessage(msgs)?.id).toBe('m3');
    msgs[1].undone = true;
    expect(lastUndoableMessage(msgs)?.id).toBe('m1');
    msgs[3].undone = true;
    expect(lastUndoableMessage(msgs)).toBeNull();
  });
});
