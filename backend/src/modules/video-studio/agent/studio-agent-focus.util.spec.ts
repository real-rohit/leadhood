import {
  captionFocusMs,
  cleanFormValues,
  heuristicFormFill,
  musicOffAsk,
  normalizeStudioAgentFocus,
  plainValue,
  studioAgentFocusPrompt,
  voiceSpeedDelta,
} from './studio-agent-focus.util.js';

describe('studio agent: scoped asks (focus)', () => {
  it('accepts the UI shape and the coordinator alias, drops broken ones', () => {
    expect(normalizeStudioAgentFocus({ type: 'line', id: 'l3', label: 'Line 3', value: 'Call us today' })).toEqual({
      type: 'line', id: 'l3', label: 'Line 3', value: 'Call us today',
    });
    expect(normalizeStudioAgentFocus({ type: 'scriptLine', id: 'l2' })).toMatchObject({ type: 'line', id: 'l2', label: 'line' });
    expect(normalizeStudioAgentFocus({ type: 'field', id: 'record:speed', label: 'Voice speed' })).toMatchObject({ field: 'speed' });
    expect(normalizeStudioAgentFocus({ type: 'music' })).toMatchObject({ type: 'music', id: 'music' });
    expect(normalizeStudioAgentFocus({ type: 'scene' })).toBeNull();
    expect(normalizeStudioAgentFocus({ type: 'nope', id: 'x' })).toBeNull();
    expect(normalizeStudioAgentFocus('scene 3')).toBeNull();
  });

  it('tells the model to change only that element', () => {
    const p = studioAgentFocusPrompt({ type: 'scene', id: 's3', label: 'Scene 3', value: 'Showroom' });
    expect(p).toContain('scene "Scene 3" (id s3)');
    expect(p).toContain('Change ONLY that element');
  });

  it('reads caption times, voice speed and music off', () => {
    expect(captionFocusMs({ type: 'caption', id: '4200', label: 'word' })).toBe(4200);
    expect(captionFocusMs({ type: 'caption', id: 'abc', label: 'word' })).toBeNull();
    expect(voiceSpeedDelta('thoda dheere bolo')).toBe(-0.1);
    expect(voiceSpeedDelta('a bit faster')).toBe(0.1);
    expect(voiceSpeedDelta('warmer voice')).toBeNull();
    expect(musicOffAsk('music band karo')).toBe(true);
    expect(musicOffAsk('something calm')).toBe(false);
  });

  it('"set it to X" / "X kar do" → X', () => {
    expect(plainValue('set it to Diwali offer reel')).toBe('Diwali offer reel');
    expect(plainValue('Diwali sale kar do')).toBe('Diwali sale');
    expect(plainValue('"hello"')).toBe('hello');
  });
});

describe('studio agent: fill a form from chat', () => {
  const fields = [
    { id: 'prompt', label: 'What is the video about', type: 'textarea' as const },
    { id: 'seconds', label: 'Length (seconds)', type: 'number' as const, min: 10, max: 120 },
    { id: 'aspect', label: 'Shape', type: 'select' as const, options: [{ value: '9:16', label: 'Reel' }, { value: '16:9', label: 'YouTube' }] },
    { id: 'presenter', label: 'Who is in it', type: 'select' as const, options: [{ value: 'me', label: 'Me' }, { value: 'avatar', label: 'AI avatar' }] },
    { id: 'captions', label: 'Captions', type: 'boolean' as const },
  ];

  it('numbers, options named in the text and yes / no, without a model', () => {
    const out = heuristicFormFill(fields, '45 second YouTube video with an AI avatar, captions on');
    expect(out.values).toMatchObject({ seconds: 45, aspect: '16:9', presenter: 'avatar', captions: true });
    expect(out.values.prompt).toContain('YouTube');
    expect(out.missing).toEqual([]);
  });

  it('clamps numbers and lists what is missing', () => {
    const out = heuristicFormFill(fields.slice(1, 3), '500');
    expect(out.values).toEqual({ seconds: 120 });
    expect(out.missing).toEqual(['aspect']);
  });

  it("keeps the model's answer to the asked fields and types", () => {
    expect(
      cleanFormValues(fields, { seconds: '30', aspect: '4:3', presenter: 'me', captions: 'yes', extra: 'x', prompt: 'Marble' }),
    ).toEqual({ seconds: 30, presenter: 'me', prompt: 'Marble' });
  });
});
