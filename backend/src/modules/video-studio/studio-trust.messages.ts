/**
 * Video Studio trust errors people see (PRD v2.1: consent FR-29, look-alike block FR-30, AI label
 * FR-28, platform presenter FR-24), as fixed English sentences. Web and app translate server errors
 * by their exact text, so this file is in SYSTEM_PATHS of scripts/i18n/site-text.mjs and every
 * sentence here has its translations in frontend/public/i18n/*.json. No `${…}` inside.
 */
export const CONSENT_ERRORS = {
  personName: 'Write the name of the person who agreed.',
  purpose: 'Write what the avatar will be used for.',
  kind: 'The consent is for an avatar, a digital twin or a voice.',
  needed:
    'Record the consent of the person in this avatar first: their name, what it is for, and a photo, video or voice note of them agreeing.',
  notFound: 'This consent record was not found.',
  noFile: 'Add the consent photo, video or voice note first.',
  revoked: 'This consent was withdrawn. Record a new one.',
  fileType: 'The consent file must be a photo, PDF, video or voice note.',
  fileSize: 'The consent file can be up to 25 MB.',
  fileEmpty: 'The consent file is empty.',
} as const;

export const STUDIO_TRUST_ERRORS = {
  /** FR-30: nothing is charged when it is thrown. */
  impersonation:
    'AI videos cannot show, copy the voice of, or speak as a real celebrity or politician. Remove the name and try again. Nothing was charged.',
  /** FR-24: the provider is never named to customers. */
  platformPresenter:
    'The real-looking presenter could not be made right now. Nothing was charged. Try again in a few minutes or pick the free Studio presenter.',
  platformLooks:
    'The real-looking presenters could not be listed. Try again in a minute.',
  platformConfirm:
    'A real-looking presenter clip uses Leadhood credits. Send confirm=true to make it.',
  platformLabel: 'Real-looking presenter (Leadhood)',
  /** FR-28: an AI video never leaves without its label. */
  aiLabel:
    'The AI label could not be added to this video, so it was not saved. Try the render again.',
} as const;
