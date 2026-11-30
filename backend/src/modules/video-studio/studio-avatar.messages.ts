/**
 * The saved-avatar errors people see, as fixed English sentences. Web and app translate server
 * errors by their exact text, so this file is in SYSTEM_PATHS of scripts/i18n/site-text.mjs and
 * every sentence here has its translations in frontend/public/i18n/*.json. No `${…}` inside.
 */
export const AVATAR_ERRORS = {
  kind: 'Pick the kind of avatar: a stock presenter, a selfie or a 3D model.',
  stockId: 'Pick one of the stock presenters.',
  name: 'Give the avatar a name.',
  consent: 'Tick the consent box: only save a face or model you have the right to use.',
  face: 'Mark the eyes and the mouth on the photo first.',
  stockFile: 'A stock avatar has no file.',
  noFile: 'The file did not arrive. Choose it again and save.',
  photoType: 'This file type cannot be used. Choose a PNG, JPEG or WebP photo.',
  vrmType: 'This file type cannot be used. Choose a .vrm model file.',
  photoSize: 'The photo is too big. Choose a photo of 10 MB or less.',
  vrmSize: 'The model is too big. Choose a VRM file of 40 MB or less.',
  notPhoto: 'This file is not a PNG, JPEG or WebP photo.',
  notVrm: 'This file is not a VRM model.',
  projectNone: 'Pick an avatar for this video.',
  projectBoth: 'Pick only one avatar for this video.',
  projectId: 'This avatar was not found. Pick another avatar.',
  nameEmpty: 'The name cannot be empty.',
  defaultFalse: 'To change the default, set another one as the default.',
  patchEmpty: 'Send a new name, or make it the default.',
} as const;
