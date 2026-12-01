import {
  hasAgentCustomerTurns,
  swapSpeakerLabels,
  transcriptionPrompt,
} from '../services/transcription-prompt.util.js';

describe('transcription speaker labels', () => {
  it('swaps Agent and Customer turn labels only at the start of a line', () => {
    const text =
      'Agent: Hello.\nCustomer: Sir, main Stone Expert se Priya, agent ka kaam hai.\n**Agent:** Haan.\nCUSTOMER: ok';
    expect(swapSpeakerLabels(text)).toBe(
      'Customer: Hello.\nAgent: Sir, main Stone Expert se Priya, agent ka kaam hai.\n**Customer:** Haan.\nAGENT: ok',
    );
  });

  it('needs both labels before checking roles', () => {
    expect(hasAgentCustomerTurns('Agent: hi\nCustomer: hello')).toBe(true);
    expect(hasAgentCustomerTurns('Speaker 1: hi\nSpeaker 2: hello')).toBe(false);
    expect(hasAgentCustomerTurns('Agent: only one voice')).toBe(false);
  });

  it('names the business and says roles do not follow who speaks first', () => {
    const p = transcriptionPrompt({ businessName: 'Acme Tiles', extra: 'Voice note.' });
    expect(p.startsWith('Voice note. ')).toBe(true);
    expect(p).toContain('our business (Acme Tiles)');
    expect(p).toContain('Do not decide by who speaks first');
    expect(p).toContain('never translate');
  });
});
