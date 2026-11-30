import { AsyncLocalStorage } from 'node:async_hooks';
import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import { tr, type MessageKey, type MessageParams } from '../task-engine/i18n/translate.js';
import { languagePromptName } from '../../shared/i18n/app-languages.js';

/**
 * The language of the group bot's replies for the job being handled. Set once per job
 * (group setting, else the org default) so every reply in that job — including pure
 * helpers — reads it without passing it through each call. No job = English.
 */
const store = new AsyncLocalStorage<TaskEngineLanguage>();

export function runInBotLang<T>(lang: TaskEngineLanguage, fn: () => T): T {
  return store.run(lang, fn);
}

export function botLang(): TaskEngineLanguage {
  return store.getStore() ?? 'english';
}

/** A group bot text in the current job's language. */
export function bt(key: MessageKey, params: MessageParams = {}): string {
  return tr(botLang(), key, params);
}

/** How AI prompts name the reply language ("Answer in short {this}"). */
export function botLangName(): string {
  const lang = botLang();
  return lang === 'english' ? 'English' : lang === 'hinglish' ? 'Hinglish' : languagePromptName(lang);
}
