/**
 * Fixed agent lines. Each has an i18n key (`webOnboarding.agent.line.*`, entries live in
 * frontend/src/i18n/app) and the English text used as the fallback and in MCP replies.
 * Model replies (help text, a clarifying question) follow the writer's language and carry no key.
 */
export const AGENT_LINES = {
  welcome:
    "Hi! I'll help you set up Leadhood. We are on {step}. Answer in your own words, or pick a step.",
  movedTo: "Okay, let's look at {step}.",
  unknownStep: 'I could not find that step. Pick one from the list.',
  saved: 'Saved {field}: "{value}".',
  savedReview: 'Saved {field}: "{value}". You may want to check {steps} too.',
  savedMany: 'Saved {count} answers: {fields}.',
  confirmChange: '{field} is "{before}" now. Change it to "{after}"?',
  changed: 'Changed {field} to "{value}".',
  changedReview:
    'Changed {field} to "{value}". You may want to check {steps} too.',
  cancelled: 'Okay, I kept it as it was.',
  nothingToConfirm: 'There is nothing waiting for your yes.',
  alreadySaved: '{field} is already "{value}".',
  invalidValue: '{field}: {error}.',
  notEditableHere:
    '{step} is set up on its own page. I can take you there, or we can skip it.',
  ownerOnly: 'Only an owner or admin can change setup answers.',
  clarify: 'I did not get that. What would you like to do?',
  skipped: 'Skipped {step}.',
  undone: 'Undid the change: {field} is "{value}" again.',
  undoneEmpty: 'Undid the change: {field} is empty again.',
  nothingToUndo: 'There is no change to undo.',
  status: '{done} of {total} steps done. Next: {next}.',
  allDone: 'All steps are done.',
  help: 'Tell me your answers in your own words. You can say "go back to …", "change … to …", "undo" or "skip".',
  noKeysInChat:
    "Please don't paste keys or passwords in chat. Type them in the key field on the page; I opened that step for you.",
  aiUnavailable:
    "I can't read messages right now. Use the buttons or the forms on the page.",
  writeFailed: 'Could not save {field}: {error}',
  oneAtATime:
    'One change at a time: answer this first, then tell me the next one.',
  'option.goto': 'Go to {step}',
  'option.continue': 'Continue with {step}',
  'option.skip': 'Skip {step}',
  'option.confirm': 'Yes, change it',
  'option.cancel': 'No, keep it',
  'option.undo': 'Undo',
} as const;

export type AgentLineKey = keyof typeof AGENT_LINES;

export const AGENT_LINE_I18N_PREFIX = 'webOnboarding.agent.line.';

export type AgentOption = {
  label: string;
  labelKey?: string;
  params?: Record<string, string>;
  action: {
    type: 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip';
    step?: string;
  };
};

/** reply in OnboardingAgentView; `key` / `params` let the apps show the reader's language. */
export type AgentReply = {
  text: string;
  key?: string;
  params?: Record<string, string>;
  options?: AgentOption[];
};

export function fill(
  template: string,
  params: Record<string, string> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? params[k] : m,
  );
}

export function line(
  key: AgentLineKey,
  params: Record<string, string> = {},
  options?: AgentOption[],
): AgentReply {
  return {
    text: fill(AGENT_LINES[key], params),
    key: AGENT_LINE_I18N_PREFIX + key,
    ...(Object.keys(params).length ? { params } : {}),
    ...(options?.length ? { options } : {}),
  };
}

export function option(
  key: Extract<AgentLineKey, `option.${string}`>,
  action: AgentOption['action'],
  params: Record<string, string> = {},
): AgentOption {
  return {
    label: fill(AGENT_LINES[key], params),
    labelKey: AGENT_LINE_I18N_PREFIX + key,
    ...(Object.keys(params).length ? { params } : {}),
    action,
  };
}

/** Every i18n key the backend uses (the web/app i18n entries must cover these). */
export const AGENT_I18N_KEYS = Object.keys(AGENT_LINES).map(
  (k) => AGENT_LINE_I18N_PREFIX + k,
);
