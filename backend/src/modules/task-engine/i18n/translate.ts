import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { TaskEngineLanguage } from '../../../core/database/schema/task_engine.js';
import { MESSAGES, type MessageKey } from './messages.js';
import { translateEnglish } from '../../../shared/i18n/app-languages.js';

export type { MessageKey } from './messages.js';
export type MessageParams = Record<
  string,
  | string
  | number
  | null
  | undefined
  /** Text that itself depends on the language (e.g. a list of other messages). */
  | ((lang: TaskEngineLanguage) => string)
>;

/**
 * Task Engine text in the reader's language (English / Hinglish / Hindi by
 * hand, the other app languages from their locale file).
 * `{name}` in a message is replaced by `params.name`. A missing Hindi or
 * Hinglish text falls back to English, never to an empty string.
 */
export function tr(
  lang: TaskEngineLanguage | null | undefined,
  key: MessageKey,
  params: MessageParams = {},
): string {
  const entry = MESSAGES[key];
  const text =
    (lang === 'hindi'
      ? entry.hindi
      : lang === 'hinglish'
        ? entry.hinglish
        : translateEnglish(lang, entry.english)) || entry.english;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params[name];
    if (typeof v === 'function') return v(lang ?? 'english');
    return v === null || v === undefined ? '' : String(v);
  });
}

/** "5 hours" / "1 day" / "3 days" — lateness, in the reader's language. */
export function lateLabelIn(
  lang: TaskEngineLanguage | null | undefined,
  hoursLate: number,
): string {
  if (hoursLate < 24) {
    const n = Math.max(0, Math.floor(hoursLate));
    return tr(lang, n === 1 ? 'time.hour' : 'time.hours', { n });
  }
  const n = Math.floor(hoursLate / 24);
  return tr(lang, n === 1 ? 'time.day' : 'time.days', { n });
}

/** Lines joined for one WhatsApp / bell message, capped with "…and N more". */
export function joinLinesIn(
  lang: TaskEngineLanguage | null | undefined,
  lines: string[],
  max = 5,
): string {
  const shown = lines.slice(0, max);
  const rest = lines.length - shown.length;
  return (
    shown.join('\n') +
    (rest > 0 ? `\n${tr(lang, 'common.andMore', { n: rest })}` : '')
  );
}

type ErrorKind = 'bad' | 'forbidden' | 'notFound' | 'unavailable';

const BUILD: Record<ErrorKind, (m: string) => HttpException> = {
  bad: (m) => new BadRequestException(m),
  forbidden: (m) => new ForbiddenException(m),
  notFound: (m) => new NotFoundException(m),
  unavailable: (m) => new ServiceUnavailableException(m),
};

/**
 * A user-facing Task Engine error. Its message is English (MCP and logs read
 * that); TaskEngineI18nInterceptor rewrites it into the caller's language.
 */
export class TeError extends HttpException {
  constructor(
    readonly key: MessageKey,
    readonly params: MessageParams = {},
    readonly kind: ErrorKind = 'bad',
  ) {
    const base = BUILD[kind](tr('english', key, params));
    super(base.getResponse(), base.getStatus());
  }

  /** The same error with its text in `lang`. */
  translated(lang: TaskEngineLanguage): HttpException {
    return BUILD[this.kind](tr(lang, this.key, this.params));
  }
}
