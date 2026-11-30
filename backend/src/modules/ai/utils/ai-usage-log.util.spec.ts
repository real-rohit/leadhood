import {
  FULL_PROMPT_OPERATIONS,
  PROMPT_HEAD_BYTES,
  pct,
  promptForLog,
  responseForLog,
  sha256Hex,
  toolNamesOf,
  toolsHashOf,
} from './ai-usage-log.util.js';

const tools = [
  { type: 'function', function: { name: 'search_products', description: 'long text', parameters: {} } },
  { type: 'function', function: { name: 'escalate_to_human', description: 'x', parameters: {} } },
];

describe('toolsHashOf', () => {
  it('hashes the tool names in order and ignores descriptions', () => {
    const a = toolsHashOf(tools);
    const b = toolsHashOf(tools.map((t) => ({ ...t, function: { ...t.function, description: 'other' } })));
    expect(a).toHaveLength(16);
    expect(a).toBe(b);
  });
  it('changes when the order changes, and is null without tools', () => {
    expect(toolsHashOf([tools[1], tools[0]])).not.toBe(toolsHashOf(tools));
    expect(toolsHashOf(undefined)).toBeNull();
    expect(toolsHashOf([])).toBeNull();
  });
  it('lists names for the metadata', () => {
    expect(toolNamesOf(tools)).toEqual(['search_products', 'escalate_to_human']);
    expect(toolNamesOf(null)).toBeUndefined();
  });
});

describe('promptForLog', () => {
  const prompt = { prompt: 'x'.repeat(5000), systemPrompt: 'sys', tools, forceJson: true };

  it('keeps the full text for operations read back later, with tools replaced by names', () => {
    const out = promptForLog('general_chat', prompt) as any;
    expect(FULL_PROMPT_OPERATIONS.has('general_chat')).toBe(true);
    expect(out.prompt).toHaveLength(5000);
    expect(out.tools).toBeUndefined();
    expect(out.toolNames).toEqual(['search_products', 'escalate_to_human']);
    expect(out.forceJson).toBe(true);
  });

  it('stores a sha256 hash and a 2 KB head for every other operation', () => {
    const out = promptForLog('deterministic_extraction', prompt) as any;
    expect(out.trimmed).toBe(true);
    expect(out.head).toHaveLength(PROMPT_HEAD_BYTES);
    expect(out.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(out.length).toBeGreaterThan(PROMPT_HEAD_BYTES);
    // The hash is of the serialised prompt (with tool names, without definitions).
    const { tools: _t, ...rest } = prompt;
    expect(out.hash).toBe(sha256Hex(JSON.stringify({ ...rest, toolNames: ['search_products', 'escalate_to_human'] })));
  });

  it('passes through nothing when there is no prompt data', () => {
    expect(promptForLog('embedding', undefined)).toBeUndefined();
  });
});

describe('responseForLog', () => {
  it('keeps small responses whole and trims large ones for non-full operations', () => {
    const small = { text: 'ok' };
    expect(responseForLog('rule_tagging', small)).toBe(small);
    const big = { text: 'y'.repeat(10_000) };
    expect((responseForLog('rule_tagging', big) as any).trimmed).toBe(true);
    expect(responseForLog('validate_reply', big)).toBe(big);
  });
});

describe('pct', () => {
  it('gives one decimal and null for an empty denominator', () => {
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(0, 0)).toBeNull();
    expect(pct(null, 10)).toBe(0);
  });
});
