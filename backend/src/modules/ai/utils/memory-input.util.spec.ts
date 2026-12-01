import {
  boundMemoryInput,
  buildMemoryInput,
  callText,
  classifyMessage,
  MAX_MEMORY_INPUT_CHARS,
  MAX_MEMORY_INPUT_LINES,
  messageText,
  type MemoryLine,
} from './memory-input.util';

describe('memory input (§10ba)', () => {
  it('classifies senders: customer, AI, human agent, internal note, call recording, system event', () => {
    expect(classifyMessage({ senderType: 'customer' })).toBe('customer');
    expect(
      classifyMessage({
        senderType: 'user',
        metadata: { sentBy: 'system_agent' },
      }),
    ).toBe('ai');
    expect(
      classifyMessage({ senderType: 'user', metadata: { decisionTrace: {} } }),
    ).toBe('ai');
    expect(
      classifyMessage({ senderType: 'user', metadata: { sentBy: 'uuid-1' } }),
    ).toBe('agent');
    expect(classifyMessage({ senderType: 'user', isInternal: true })).toBe(
      'internal_note',
    );
    expect(
      classifyMessage({
        senderType: 'user',
        isInternal: true,
        metadata: { isCallRecording: true },
      }),
    ).toBe('call_recording');
    expect(classifyMessage({ senderType: 'system' })).toBe('system_event');
  });

  it('unwraps JSON replies and attaches voice-note transcripts', () => {
    expect(messageText('{"message":"Rate ₹245","images":[]}', {})).toBe(
      'Rate ₹245',
    );
    expect(
      messageText('[Audio]', { transcript: 'mujhe 2000 sqft chahiye' }),
    ).toBe('[voice note: "mujhe 2000 sqft chahiye"]');
  });

  it('merges messages and call logs in time order and drops a call log duplicated by its recording', () => {
    const lines = buildMemoryInput(
      [
        {
          senderType: 'customer',
          content: 'Hi',
          createdAt: '2026-09-27T10:00:00Z',
        },
        {
          senderType: 'user',
          isInternal: true,
          content: 'Call recording',
          metadata: {
            isCallRecording: true,
            fileName: 'rec1.m4a',
            transcript: 'Agreed ₹230 for 2000 sqft',
          },
          createdAt: '2026-09-27T12:00:00Z',
        },
      ],
      [
        {
          description: 'Phone call recording: rec1.m4a',
          metadata: { fileName: 'rec1.m4a' },
          createdAt: '2026-09-27T12:00:01Z',
        },
        {
          description: 'Phone call — asked for samples',
          metadata: {
            summary: 'asked for samples',
            callDirection: 'outbound',
            durationSeconds: 180,
          },
          createdAt: '2026-09-27T11:00:00Z',
        },
      ],
    );
    expect(lines.map((l) => l.role)).toEqual([
      'customer',
      'call_log',
      'call_recording',
    ]);
    expect(lines[1].content).toBe(
      'Phone call (outbound, 3 min): asked for samples',
    );
    expect(lines[2].content).toBe(
      'Call recording transcript: Agreed ₹230 for 2000 sqft',
    );
  });

  it('includes lead-page notes as internal notes in time order', () => {
    const lines = buildMemoryInput(
      [
        {
          senderType: 'customer',
          content: 'Hi',
          createdAt: '2026-09-27T10:00:00Z',
        },
      ],
      [],
      [
        {
          content: 'Prefers Italian marble, budget flexible',
          createdAt: '2026-09-27T09:00:00Z',
        },
      ],
    );
    expect(lines).toEqual([
      {
        role: 'internal_note',
        content: 'Prefers Italian marble, budget flexible',
        at: '2026-09-27T09:00:00Z',
      },
      { role: 'customer', content: 'Hi', at: '2026-09-27T10:00:00Z' },
    ]);
  });

  it('callText: the agent note and the transcript once, even when call-report appended it into content', () => {
    expect(
      callText('Customer wants 2000 sqft\n\nTranscript:\nAgreed ₹230', { isCallRecording: true, transcript: 'Agreed ₹230' }),
    ).toEqual({ note: 'Customer wants 2000 sqft', transcript: 'Agreed ₹230' });
    expect(callText('[Audio]', { isCallRecording: true, transcript: 'hello' })).toEqual({ note: '', transcript: 'hello' });
    expect(
      callText('📞 Call recording\n\nNotes: wants samples\n\nTranscript:\nAgreed ₹230', { isCallRecording: true, transcript: 'Agreed ₹230' }),
    ).toEqual({ note: 'wants samples', transcript: 'Agreed ₹230' });
    expect(callText('📞 Call recording', { isCallRecording: true })).toEqual({ note: '', transcript: '' });
    expect(callText('Phone call recording: rec1.m4a', { isCallRecording: true })).toEqual({ note: '', transcript: '' });
    expect(callText('note\nTranscript:\nfrom content', { isCallRecording: true })).toEqual({
      note: 'note',
      transcript: 'from content',
    });
  });

  it('call log: summary first, then the transcript; recording: note + transcript', () => {
    const lines = buildMemoryInput(
      [
        {
          senderType: 'user',
          isInternal: true,
          content: 'Customer wants 2000 sqft',
          metadata: { isCallRecording: true, fileName: 'r2.m4a', transcript: 'Agreed ₹230' },
          createdAt: '2026-09-27T12:00:00Z',
        },
      ],
      [
        {
          description: 'Phone call — asked for samples',
          metadata: { summary: 'asked for samples', transcript: 'Agreed ₹230 on the call', callDirection: 'outbound', durationSeconds: 180 },
          createdAt: '2026-09-27T11:00:00Z',
        },
      ],
    );
    expect(lines[0].content).toBe(
      'Phone call (outbound, 3 min): asked for samples | Transcript: Agreed ₹230 on the call',
    );
    expect(lines[1].content).toBe('Call recording (agent note: Customer wants 2000 sqft) transcript: Agreed ₹230');
  });

  it('task remarks land between the messages by time, as internal notes', () => {
    const lines = buildMemoryInput(
      [
        { senderType: 'customer', content: 'Hi', createdAt: '2026-09-27T10:00:00Z' },
        { senderType: 'customer', content: 'Rate?', createdAt: '2026-09-27T12:00:00Z' },
      ],
      [],
      [],
      [
        { title: 'Call back', remark: 'wants rate after site measurement', kind: 'remark', at: '2026-09-27T11:00:00Z' },
        { title: 'Send rate', remark: 'sent ₹230', kind: 'completion', at: '2026-09-27T13:00:00Z' },
      ],
    );
    expect(lines.map((l) => `${l.role}: ${l.content}`)).toEqual([
      'customer: Hi',
      'internal_note: Task "Call back" remark: wants rate after site measurement',
      'customer: Rate?',
      'internal_note: Task "Send rate" completed — remark: sent ₹230',
    ]);
  });
});

describe('boundMemoryInput (one summariser run stays bounded)', () => {
  const line = (role: MemoryLine['role'], content: string): MemoryLine => ({ role, content });

  it('leaves a normal backlog alone', () => {
    const lines = [line('customer', 'rate?'), line('ai', '₹85'), line('customer', 'ok')];
    expect(boundMemoryInput(lines)).toEqual({ lines, dropped: 0 });
    expect(MAX_MEMORY_INPUT_LINES).toBe(150);
    expect(MAX_MEMORY_INPUT_CHARS).toBe(40_000);
  });

  it('drops the OLDEST lines past the line cap', () => {
    const lines = Array.from({ length: 200 }, (_, i) => line(i % 2 ? 'ai' : 'customer', `m${i}`));
    const out = boundMemoryInput(lines);
    expect(out.dropped).toBe(50);
    expect(out.lines).toHaveLength(150);
    expect(out.lines[0].content).toBe('m50');
    expect(out.lines.at(-1)!.content).toBe('m199');
  });

  it('drops the oldest lines past the char cap but keeps the newest call transcript whole', () => {
    const big = 'c'.repeat(6000);
    const lines = [
      line('call_recording', `Call recording transcript: old ${big}`),
      ...Array.from({ length: 10 }, (_, i) => line('customer', `${i} ${'x'.repeat(3000)}`)),
      line('call_log', `Phone call: newest ${big}`),
      line('customer', 'last question'),
    ];
    const out = boundMemoryInput(lines, { maxChars: 20_000 });
    expect(out.lines.some((l) => l.content.startsWith('Phone call: newest'))).toBe(true);
    expect(out.lines.at(-1)!.content).toBe('last question');
    expect(out.lines.some((l) => l.content.startsWith('Call recording transcript: old'))).toBe(false);
    expect(out.lines.reduce((n, l) => n + l.content.length + 1, 0)).toBeLessThanOrEqual(20_000);
    expect(out.dropped).toBe(lines.length - out.lines.length);
  });

  it('the newest call is never dropped even when it alone is over the cap', () => {
    const lines = [line('customer', 'old'), line('call_log', `Phone call: ${'c'.repeat(50_000)}`), line('customer', 'new')];
    const out = boundMemoryInput(lines, { maxChars: 1000 });
    expect(out.lines.map((l) => l.role)).toEqual(['call_log']);
    expect(out.dropped).toBe(2);
  });
});
