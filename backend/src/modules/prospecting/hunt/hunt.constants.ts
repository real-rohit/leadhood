export const HUNT_QUEUE = 'leadhood-hunts';

/** run = one hunt run; tick = start due monitors (repeats every few minutes). */
export type HuntRunJob = { type: 'run'; organizationId: string; listId: string; runId: string; monitor: boolean };
export type HuntJob = HuntRunJob | { type: 'tick' };

/** Fixed English sentences shown on a hunt when it stops (translated on web; no values inside). */
export const HUNT_ERRORS = {
  noScrapingdogKey: 'Add your Scrapingdog API key in Prospecting settings, then start the hunt again.',
  scrapingdogBadKey: 'Scrapingdog refused the API key. Check it in Prospecting settings, then run the hunt again.',
  scrapingdogNoCredits: 'Scrapingdog has no credits left. Add credits in Scrapingdog, then run the hunt again.',
  noAiKey: 'The AI model refused its API key. Check GEMINI_API_KEY or ANTHROPIC_API_KEY on the server.',
  draftNeedsAi: 'Hunt suggestions need an AI model: set GEMINI_API_KEY or ANTHROPIC_API_KEY on the server.',
  scrapingdogDown: 'Scrapingdog could not be reached three times in a row, so the hunt stopped. Check the server can reach api.scrapingdog.com (behind a proxy, Node needs NODE_USE_ENV_PROXY=1), then run it again.',
  demoMiss: 'Demo mode: this hunt asked for something that was not recorded. Re-run one of the pre-cached demo hunts, or turn demo mode off.',
  failed: 'The hunt stopped on an error. Run it again; what it found so far is kept.',
} as const;
