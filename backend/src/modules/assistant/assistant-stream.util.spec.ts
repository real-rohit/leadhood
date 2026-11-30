import type { AssistantStreamFrame } from './assistant.types.js';
import {
  frameToSse,
  ResponseTextBuffer,
  savedSteps,
  statusLine,
  stopApplies,
  stopKey,
  TurnStream,
  withStepsBlock,
  isFailedResult,
  splitForFlush,
  takeUsedKeys,
  resultCount,
  sseComment,
  sseEvent,
  stepDetail,
  stepLabel,
  stepTool,
  THINK_TOOL,
} from './assistant-stream.util.js';

/** Minimal SSE reader, the same rules the web / phone parsers follow. */
function parse(wire: string) {
  return wire
    .split('\n\n')
    .filter((f) => f.trim() && !f.startsWith(':'))
    .map((f) => {
      const lines = f.split('\n');
      const event = lines.find((l) => l.startsWith('event: '))?.slice(7) ?? 'message';
      const data = lines
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      return { event, data: JSON.parse(data) };
    });
}

describe('AI Agent SSE encoder', () => {
  it('writes one event per frame with JSON data on one line', () => {
    const frame = sseEvent('step', { id: 'a', label: 'Line 1\nLine 2' });
    expect(frame.endsWith('\n\n')).toBe(true);
    expect(frame.split('\n').filter(Boolean)).toHaveLength(2);
    expect(parse(frame)).toEqual([{ event: 'step', data: { id: 'a', label: 'Line 1\nLine 2' } }]);
  });

  it('round-trips several events and skips comments', () => {
    const wire =
      sseComment('open') +
      sseEvent('step', { id: 'think-0', status: 'running' }) +
      sseComment() +
      sseEvent('message', { messages: [{ id: 'm1', text: 'Hi' }] });
    expect(parse(wire).map((e) => e.event)).toEqual(['step', 'message']);
    expect(parse(wire)[1].data.messages[0].text).toBe('Hi');
  });

  it('keeps comments on one line', () => {
    expect(sseComment('a\nb')).toBe(': a b\n\n');
  });
});

describe('AI Agent step labels', () => {
  it('labels known tools in the member language', () => {
    expect(stepLabel('english', 'search_leads')).toBe('Searching leads…');
    expect(stepLabel('hinglish', 'search_leads')).toBe('Leads dhoondh raha hoon…');
    expect(stepLabel('hindi', 'read_photo')).toBe('फ़ोटो पढ़ रहा हूँ…');
  });

  it('falls back to "Working on it…" for other tools', () => {
    expect(stepLabel('english', 'get_ops_cost_report')).toBe('Working on it…');
    expect(stepLabel('english', 'constructor')).toBe('Working on it…');
  });

  it('first LLM round thinks, later rounds put it together', () => {
    expect(stepLabel('english', THINK_TOOL, 0)).toBe('Thinking…');
    expect(stepLabel('english', THINK_TOOL, 2)).toBe('Putting it together…');
  });

  it('run_tool shows the inner tool', () => {
    expect(stepTool('run_tool', { name: 'list_ops_forms' })).toBe('list_ops_forms');
    expect(stepTool('run_tool', {})).toBe('run_tool');
    expect(stepTool('search_leads', { name: 'x' })).toBe('search_leads');
  });
});

describe('AI Agent step detail', () => {
  it('counts list results', () => {
    expect(resultCount([1, 2])).toBe(2);
    expect(resultCount({ leads: [{}, {}, {}] })).toBe(3);
    expect(resultCount({ total: 12, leads: [{}] })).toBe(12);
    expect(resultCount({ ok: true })).toBeNull();
    expect(resultCount('text')).toBeNull();
    expect(stepDetail('english', { leads: [{}, {}] })).toBe('2 found');
    expect(stepDetail('hinglish', [1])).toBe('1 mile');
  });

  it('says held / empty, and nothing for plain results', () => {
    expect(stepDetail('english', { held: true })).toBe('Waiting for your OK');
    expect(stepDetail('english', { empty: true, note: 'x' })).toBe('0 found');
    expect(stepDetail('english', { ok: true })).toBeUndefined();
    expect(stepDetail('english', null)).toBeUndefined();
  });

  it('spots error results', () => {
    expect(isFailedResult({ error: 'nope' })).toBe(true);
    expect(isFailedResult({ ok: true })).toBe(false);
    expect(isFailedResult(null)).toBe(false);
  });
});

describe('[used: …] memory marker (addendum B1)', () => {
  it('takeUsedKeys strips the marker and returns the keys once, upper-cased', () => {
    expect(takeUsedKeys('Sharma ji ko Statuario dikhao. [used: M2, m5,M2]')).toEqual({ text: 'Sharma ji ko Statuario dikhao.', keys: ['M2', 'M5'] });
    expect(takeUsedKeys('No marker')).toEqual({ text: 'No marker', keys: [] });
    expect(takeUsedKeys('Ok [USED: X1, M3]\nOptions: Call | Skip')).toEqual({ text: 'Ok\nOptions: Call | Skip', keys: ['M3'] });
  });

  it('splitForFlush holds back a marker still being written and strips finished ones', () => {
    expect(splitForFlush('Call him now [us')).toEqual({ flush: 'Call him now', keep: ' [us' });
    expect(splitForFlush('Call him now [used: M')).toEqual({ flush: 'Call him now', keep: ' [used: M' });
    expect(splitForFlush('Done [used: M1] and more')).toEqual({ flush: 'Done and more', keep: '' });
    expect(splitForFlush('Price [Call now]')).toEqual({ flush: 'Price [Call now]', keep: '' });
    expect(splitForFlush('Open [')).toEqual({ flush: 'Open', keep: ' [' });
  });
});

describe('AI Agent turn stream frames', () => {
  function harness() {
    const frames: AssistantStreamFrame[] = [];
    const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
    let now = 1000;
    const stream = new TurnStream((f) => frames.push(f), {
      lang: 'english',
      setTimer: (fn, ms) => {
        const t = { fn, ms, live: true };
        timers.push(t);
        return t as any;
      },
      clearTimer: (t: any) => {
        t.live = false;
      },
      now: () => now,
    });
    const fire = () => timers.filter((t) => t.live).forEach((t) => ((t.live = false), t.fn()));
    return { frames, stream, fire, tick: (ms: number) => (now += ms) };
  }

  it('buffers text per response and drops it when the response ends in tool_use', () => {
    const { frames, stream } = harness();
    stream.textDelta('Let me check ');
    stream.textDelta('the leads.');
    stream.endResponse(true);
    expect(frames.filter((f) => f.event === 'text')).toEqual([]);
    stream.textDelta('Two leads ');
    stream.textDelta('waiting.');
    stream.endResponse(false);
    expect(frames.filter((f) => f.event === 'text').map((f) => (f.data as any).delta)).toEqual(['Two leads ', 'waiting.']);
    expect(stream.sentText).toBe('Two leads waiting.');
  });

  it('sends a whole non-streamed reply as one text frame', () => {
    const { frames, stream } = harness();
    stream.wholeText('All done.');
    stream.wholeText('');
    expect(frames).toEqual([{ event: 'text', data: { delta: 'All done.' } }]);
  });

  it('sends blocks at once, never the steps block', () => {
    const { frames, stream } = harness();
    stream.blocks([{ type: 'done', ok: true, text: 'Sent' }, { type: 'steps', steps: [], tookMs: 0 } as any]);
    stream.blocks([]);
    expect(frames).toEqual([{ event: 'blocks', data: { blocks: [{ type: 'done', ok: true, text: 'Sent' }] } }]);
  });

  it('says a status line after 3 s without a step, once per gap', () => {
    const { frames, stream, fire } = harness();
    stream.step({ id: 'tool-0-0', tool: 'search_leads', label: 'Searching leads…', status: 'running' });
    fire();
    fire();
    const status = frames.filter((f) => f.event === 'status');
    expect(status).toEqual([{ event: 'status', data: { text: 'Still on it — Searching leads…' } }]);
    stream.step({ id: 'tool-0-0', tool: 'search_leads', label: 'Searching leads…', status: 'done' });
    fire();
    expect(frames.filter((f) => f.event === 'status')[1]).toEqual({ event: 'status', data: { text: 'Still working on it…' } });
  });

  it('keeps steps merged by id and marks running ones Stopped', () => {
    const { stream, frames } = harness();
    stream.step({ id: 'think-0', tool: 'think', label: 'Thinking…', status: 'running' });
    stream.step({ id: 'think-0', tool: 'think', label: 'Thinking…', status: 'done' });
    stream.step({ id: 'tool-0-0', tool: 'search_leads', label: 'Searching leads…', status: 'running' });
    stream.stopRunning();
    expect(stream.steps.map((s) => [s.id, s.status, s.detail])).toEqual([
      ['think-0', 'done', undefined],
      ['tool-0-0', 'failed', 'Stopped'],
    ]);
    expect(frames.filter((f) => f.event === 'step')).toHaveLength(4);
  });

  it('never throws from a broken sink and stays quiet after close', () => {
    const stream = new TurnStream(
      () => {
        throw new Error('socket closed');
      },
      { lang: 'english' },
    );
    expect(() => stream.step({ id: 'a', tool: 'think', label: 'x', status: 'running' })).not.toThrow();
    stream.close();
    const quiet = new TurnStream(undefined, { lang: 'english' });
    expect(() => quiet.wholeText('x')).not.toThrow();
  });

  it('measures the turn', () => {
    const { stream, tick } = harness();
    tick(2500);
    expect(stream.tookMs()).toBe(2500);
  });

  it('encodes typed frames', () => {
    expect(frameToSse({ event: 'status', data: { text: 'Hi' } })).toBe('event: status\ndata: {"text":"Hi"}\n\n');
  });

  it('the text buffer resets after each response', () => {
    const b = new ResponseTextBuffer();
    b.push('a');
    b.push(null);
    expect(b.end(false)).toEqual(['a']);
    expect(b.end(false)).toEqual([]);
  });

  it('status line in the member language', () => {
    expect(statusLine('hinglish', null)).toBe('Abhi kaam chal raha hai…');
    expect(statusLine('english', '  ')).toBe('Still working on it…');
  });
});

describe('AI Agent persisted steps', () => {
  const tool = { id: 'tool-0-0', tool: 'search_leads', label: 'Searching leads…', status: 'done' as const, detail: '2 found' };
  const think = { id: 'think-0', tool: 'think', label: 'Thinking…', status: 'done' as const };

  it('adds one steps block when a tool ran', () => {
    const out = withStepsBlock([{ type: 'done', ok: true, text: 'x' }], [think, tool], 3210.4);
    expect(out).toEqual([
      { type: 'done', ok: true, text: 'x' },
      { type: 'steps', steps: [think, tool], tookMs: 3210 },
    ]);
    expect(savedSteps(out)).toEqual([think, tool]);
  });

  it('saves nothing for a thinking-only turn and replaces an older steps block', () => {
    expect(withStepsBlock([], [think], 100)).toEqual([]);
    const again = withStepsBlock([{ type: 'steps', steps: [think], tookMs: 1 } as any], [tool], 5);
    expect(again.filter((b) => b.type === 'steps')).toHaveLength(1);
  });

  it('never saves a step as still running, caps the list', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...tool, id: `t${i}`, status: 'running' as const }));
    const [b] = withStepsBlock([], many, 1) as any[];
    expect(b.steps).toHaveLength(24);
    expect(b.steps.every((s: any) => s.status === 'failed')).toBe(true);
  });

  it('no saved steps → undefined', () => {
    expect(savedSteps([])).toBeUndefined();
    expect(savedSteps(null)).toBeUndefined();
  });
});

describe('AI Agent stop', () => {
  it('key per member', () => {
    expect(stopKey('o', 'u')).toBe('assistant:stop:o:u');
  });

  it('a Stop pressed after the turn started applies; an older one does not', () => {
    expect(stopApplies('2000', 1000)).toBe(true);
    expect(stopApplies(1000, 1000)).toBe(true);
    expect(stopApplies(999, 1000)).toBe(false);
    expect(stopApplies(null, 1000)).toBe(false);
    expect(stopApplies('nope', 1000)).toBe(false);
  });
});
