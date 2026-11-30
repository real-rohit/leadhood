export const PROSPECTING_QUEUE = 'prospecting';

/** One job = one step of one list (a search page, an enrichment batch or a check batch). */
export type ProspectingJob = { organizationId: string; listId: string; runId: string };

/**
 * Fixed English sentences shown on a list when it stops (translated on web and app; no values inside).
 */
export const PROSPECTING_ERRORS = {
  noApolloKey: 'Add your Apollo API key in Prospecting settings, then start the list again.',
  noVerifierKey: 'Add your email checker API key in Prospecting settings, then start the list again.',
  apolloBadKey: 'Apollo refused the API key. Check it in Prospecting settings, then resume the list.',
  apolloNoCredits: 'Apollo has no credits left. Add credits in Apollo, then resume the list.',
  verifierBadKey: 'The email checker refused the API key. Check it in Prospecting settings, then resume the list.',
  verifierNoCredits: 'The email checker has no credits left. Add credits, then resume the list.',
  providerDown: 'The data provider did not answer after several tries. Resume the list later.',
  noChecker: 'Choose an email checker (ZeroBounce or Hunter) and save its API key in Prospecting settings first.',
  nothingToCheck: 'Nothing to check: this list has no unchecked emails.',
  openersFailed: 'The AI could not write the opening lines. Check AI settings and AI credits, then press Write opening lines again.',
  researchFailed: 'The AI web search did not work. Check AI settings (web search needs a Gemini key) and AI credits, then resume the list.',
} as const;
