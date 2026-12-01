import { ClaudeProvider } from '../../ai/providers/claude.provider.js';
import { GRADER_EFFORT, GRADER_MODEL } from './grader.js';
import type { GraderClient } from './runner.js';

/**
 * The grader on Claude Sonnet 5.5 (low effort, structured output) through the app's own Claude
 * provider: same retries, same JSON-schema handling as every other Claude call in the backend.
 */
export function claudeGraderClient(apiKey: string): GraderClient {
  if (!apiKey) throw new Error('No Claude API key for the grader');
  const provider = new ClaudeProvider({
    apiKey,
    model: GRADER_MODEL,
    effort: GRADER_EFFORT,
  });
  return {
    async grade(system, prompt, schema) {
      const res = await provider.generateStructured<unknown>(
        prompt,
        schema as Record<string, any>,
        system,
      );
      return { data: res.data, usage: res.usage };
    },
  };
}
