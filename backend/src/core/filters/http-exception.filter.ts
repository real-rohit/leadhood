import { isCreditsError } from '../../modules/ai/utils/ai-spend-cap.util.js';
import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import { FastifyReply, FastifyRequest } from 'fastify';
import { isPgTimeoutError } from '../database/pg-timeout.util.js';

/** Framework default text (Nest/Fastify), not a reason a person can act on. */
const DEFAULT_TEXT =
  /^(error|unauthorized|forbidden( resource)?|not found|bad request|conflict|internal server error|bad gateway|service unavailable|gateway timeout|payload too large|request entity too large|too many requests|unprocessable entity|throttlerexception.*|cannot (get|post|put|patch|delete) .*|route .* not found)$/i;

/** Keys the filter sets itself, or that never go to a client. */
const RESERVED_ERROR_KEYS = new Set([
  'statusCode', 'timestamp', 'path', 'method', 'error', 'message', 'errors', 'code', 'state',
  'stack', 'cause', 'response', 'options',
]);
const MAX_ERROR_DETAIL_JSON = 4096;

/**
 * The extra fields an exception was thrown with on purpose for the client (e.g. Studio's
 * {code: 'studio_cost_confirm_needed', estimateUsd} that the app turns into "Confirm the cost?",
 * a translation `quote`, `triesLeft`). Before 2026-11-19 only `code` / `state` got through, so
 * every cost confirm lost its price and showed the raw error instead. Plain values and small
 * plain JSON only; reserved keys stay out.
 */
export function clientErrorDetails(details: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(details)) {
    if (RESERVED_ERROR_KEYS.has(key) || value === undefined || value === null) continue;
    if (typeof value === 'number') {
      if (Number.isFinite(value)) out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'string') {
      if (value.length <= 500) out[key] = value;
    } else if (typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) continue;
      try {
        const json = JSON.stringify(value);
        if (json && json.length <= MAX_ERROR_DETAIL_JSON) out[key] = JSON.parse(json);
      } catch {
        // Not plain JSON: left out.
      }
    }
  }
  return out;
}

/** One plain sentence per status, for errors thrown without a real message. */
export function plainErrorMessage(status: number): string {
  if (status === 400 || status === 422) {
    return 'Some details are not right. Please check them and try again.';
  }
  if (status === 401) return 'Your session has ended. Please sign in again.';
  if (status === 403) return "You don't have permission to do this.";
  if (status === 404) {
    return "We couldn't find this. It may have been deleted or moved.";
  }
  if (status === 409) {
    return 'Someone else changed this at the same time. Refresh and try again.';
  }
  if (status === 413) return 'This file is too large to upload.';
  if (status === 429) {
    return 'Too many tries. Please wait a minute and try again.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'The server is busy or restarting. Please try again in a minute.';
  }
  if (status >= 500) {
    return 'Something went wrong on our side. Please try again in a moment.';
  }
  return 'Something went wrong. Please try again.';
}

/** The thrown message when a person can act on it, else the plain sentence. */
export function readableErrorMessage(message: unknown, status: number): unknown {
  if (Array.isArray(message)) {
    const parts = message.filter((m) => typeof m === 'string' && m.trim());
    return parts.length ? parts : plainErrorMessage(status);
  }
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || DEFAULT_TEXT.test(text)) return plainErrorMessage(status);
  return text;
}

const NOT_ENOUGH_CREDITS_MESSAGE =
  'This needs more AI credits than are left. Try a shorter clip or a 5 s test, or buy credits in Settings → Plan & Billing.';

/** Credits are left, but fewer than this job needs. */
function notEnoughForThisJob(e: unknown): boolean {
  const err = e as { creditsLeft?: unknown; creditsNeeded?: unknown } | null;
  const left = Number(err?.creditsLeft);
  const needed = Number(err?.creditsNeeded);
  return Number.isFinite(left) && Number.isFinite(needed) && left > 0 && needed > left;
}

/** A spend-cap stop that is not a credits error and not a preflight refusal (those have their own text). */
function isSpendCapStop(e: unknown): boolean {
  const err = e as { name?: string; preflight?: boolean } | null;
  return !!err && !(e instanceof HttpException) && err.name === 'AiSpendCapExceededError' && err.preflight !== true;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    // AI credits used up / own AI key missing: a readable 403 with a code the apps act on
    // (upsell), not a 500. Never 402: the web and phone apps lock the whole workspace on 402
    // (trial ended), and only AI is off here. The error keeps the spend-cap name for job paths.
    if (isCreditsError(exception)) {
      exception = new HttpException(
        exception.scope === 'byok_key'
          ? { message: 'AI is off: this workspace must add its own AI key (Settings → AI).', code: 'ai_key_missing', error: 'AI Off' }
          : notEnoughForThisJob(exception)
            ? // Credits are left, only not enough for this one job (e.g. a long presenter clip):
              // never say "used up" next to a balance of thousands.
              { message: NOT_ENOUGH_CREDITS_MESSAGE, code: 'ai_credits_not_enough', error: 'Not Enough Credits' }
            : { message: 'AI credits are used up. Upgrade the plan or buy credits in Settings → Plan & Billing.', code: 'ai_credits_used_up', error: 'AI Off' },
        HttpStatus.FORBIDDEN,
      );
    } else if (isSpendCapStop(exception)) {
      // The workspace's own credit limit (day / month / one service): a readable 403 in credits.
      const scope = (exception as { scope?: string }).scope;
      exception = new HttpException(
        {
          message:
            scope === 'day'
              ? "Today's AI credit limit is used up. AI is paused until an owner resumes it in AI Orchestration → Cost Controls."
              : scope === 'month'
                ? "This month's AI credit limit is used up. AI is paused until an owner resumes it in AI Orchestration → Cost Controls."
                : "Today's AI credit limit for this kind of job is used up. It starts again tomorrow, or raise the limit in AI Orchestration → Cost Controls.",
          code: 'ai_spend_cap_reached',
          error: 'AI Limit Reached',
        },
        HttpStatus.FORBIDDEN,
      );
    }
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    const timedOut = isPgTimeoutError(exception);
    const status = timedOut
      ? HttpStatus.GATEWAY_TIMEOUT
      : exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException
        ? exception.getResponse()
        : timedOut
          ? 'This request took too long and was cancelled so the server stays available. Please retry.'
          : 'Internal server error';

    let errorDetails: {
      message?: unknown;
      error?: string;
      errors?: any[];
      code?: unknown;
      state?: unknown;
    } = {};
    if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
      errorDetails = exceptionResponse;
    } else {
      errorDetails = { message: exceptionResponse };
    }

    const errorBody = {
      // Extra fields the exception carries for the client (estimateUsd, quote, …); the fixed
      // fields below always win.
      ...clientErrorDetails(errorDetails as Record<string, unknown>),
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      method: request.method,
      error:
        errorDetails.error ||
        (timedOut
          ? 'Gateway Timeout'
          : status === 500
            ? 'Internal Server Error'
            : 'Error'),
      message: readableErrorMessage(
        errorDetails.message || exceptionResponse,
        status,
      ),
      ...(errorDetails.errors && { errors: errorDetails.errors }),
      // A short machine code / state a client acts on (e.g. browser_hands_off {code}, a late
      // command result {state}); strings only, never objects.
      ...(typeof errorDetails.code === 'string' &&
        errorDetails.code.length <= 64 && { code: errorDetails.code }),
      ...(typeof errorDetails.state === 'string' &&
        errorDetails.state.length <= 64 && { state: errorDetails.state }),
    };

    // Structured logging for the exception
    const logMsg = `${request.method} ${request.url} - Status: ${status} - Error: ${JSON.stringify(errorBody.message)}`;
    if (status >= 500) {
      this.logger.error(
        logMsg,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(logMsg);
    }

    response.status(status).send(errorBody);
  }
}
